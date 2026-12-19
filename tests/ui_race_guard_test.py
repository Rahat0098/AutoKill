import json, urllib.request, time, re, sys
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
def getj(path,timeout=20):
    return json.loads(urllib.request.urlopen(B+path,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page', pid); assert pid, r
fails=[]
def check(name, cond, detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+(' — '+str(detail) if detail!='' else ''))
    if not cond: fails.append(name)
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed: '+str(rr)+' :: '+js[:200])
    return rr.get('result')
def evj(js): return json.loads(ev(js))
def wait_bool(expr, timeout=14, step=0.2):
    t0=time.time()
    while time.time()-t0<timeout:
        try:
            if ev('JSON.stringify(!!('+expr+'))')=='true': return True
        except Exception: pass
        time.sleep(step)
    return False
def sstate(sid):
    return evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='%s'); if(!s)return null; const t=s.tabs[0]||{}; return {status:s.status,
      tab:{tid:t.tabId,status:t.status,pid:t.chrPageId||null,err:t.chrError||'',errText:t.chrErrorText||'',http:t.httpStatus||0,retries:t._chrRetries||0,retryAt:t.retryAt||0,
        sched:!!t._schedActive,retryTimer:!!t._retryTimer,schedTimer:!!t._schedTimer,opening:!!t._chrOpening,ready:t.chrReadyAt||0},
      logs:s.logs.map(l=>l.label+': '+l.message)};})())""" % sid)
def other_pages():
    return [p for p in getj('/v1/chromium/status').get('pages',[]) if p!=pid]
def setup_session(sid, url, refresh=30, scroll=30):
    ev("""(()=>{const now=Date.now(); const s={id:'%s',profileId:'default',userId:'tester',url:'%s',extraUrls:[],status:'STOPPED',createdAt:now,updatedAt:now,lastHeartbeat:0,
      config:{tabCount:1,refreshSec:%d,scrollSec:%d,browserMode:'MOBILE',desktopMode:false,randomizeIntervals:false,enableSpoofing:true,enableProxy:false,autoClick:false,autoPauseLowMemory:true,customJs:'',customJsAutoReload:false,
        workflow:[{id:'w',action:'SMART_SCROLL',target:'',value:'300',optional:false}]},tabs:[],logs:[]};
      S.sessions=S.sessions.filter(x=>x.id!=='%s'); S.sessions.unshift(s); return 1;})()""" % (sid, url, refresh, scroll, sid))
    ev("(()=>{const s=S.sessions.find(x=>x.id==='%s'); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()" % sid)
try:
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'NL','notifications':True},
      'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],
      'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':'','_schema':2,
      'vpn':{'mode':'Auto','country':'NL','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''}}
    ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    ev("location.href='http://127.0.0.1:8787/?t=racefix#home'; true")
    time.sleep(3.2)
    ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")
    ev("""window.__origChrPost=window.chrPost; window.__holdMode=null; window.__releaseHold=null; window.__holdOpen=false; window.__releaseOpen=null;
      window.chrPost=async function(path,obj){
        if(window.__holdMode && path==='/v1/chromium/navigate'){
          const mode=window.__holdMode;
          await new Promise(r=>{ window.__releaseHold=r; });
          window.__holdMode=null;
          if(mode==='fail') return {j:{ok:false,error:'Access denied by the site (HTTP 403) — net::ERR_HTTP_RESPONSE_CODE_FAILURE',errorText:'net::ERR_HTTP_RESPONSE_CODE_FAILURE',httpStatus:403,errorPage:true},base:''};
          if(mode==='ok') return {j:{ok:true,httpStatus:200,finalUrl:'http://127.0.0.1:8791/200',title:'OK'},base:''};
        }
        if(window.__holdOpen && path==='/v1/chromium/open'){
          window.__holdOpen=false;
          await new Promise(r=>{ window.__releaseOpen=r; });
          return window.__origChrPost(path,obj);
        }
        return window.__origChrPost(path,obj);
      }; true""")

    # ---------- R1: Stop while a refresh navigate is in flight (late failure ignored) ----------
    print('\n=== R1: stop during in-flight refresh (late 403 failure must not resurrect tab) ===')
    setup_session('sR1','http://127.0.0.1:8791/200')
    ok=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sR1'); const t=s.tabs[0]||{}; return s.status==='RUNNING'&&t.status==='LOADED'&&!!t.chrPageId;})()", 20)
    st0=sstate('sR1'); t0=st0['tab']
    check('R1 session loads via Chromium before race', ok and t0['status']=='LOADED' and bool(t0['pid']), (st0['status'],t0['status']))
    pid1=t0['pid']; nlog0=len(st0['logs'])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR1'); const t=s.tabs[0]; window.__holdMode='fail'; window.__navResult='pending'; window.__navPromise=chrRefreshTab(s,t).then(v=>{window.__navResult=v;}); return 1;})()")
    held=wait_bool("window.__releaseHold!==null", 6, 0.05)
    check('refresh navigate entered in-flight state', held, held)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR1'); s.status='STOPPED'; log(s,'Info','Session stopped'); stopEngine(s); save(); return 1;})()")
    stStop=sstate('sR1')
    check('Stop immediately cancels timers and closes page', stStop['status']=='STOPPED' and stStop['tab']['status']=='LOADED' and stStop['tab']['pid'] is None and not stStop['tab']['sched'] and not stStop['tab']['retryTimer'] and not stStop['tab']['schedTimer'], stStop['tab'])
    ev("window.__releaseHold(); true")
    okrel=wait_bool("window.__navResult!=='pending'", 6, 0.05)
    time.sleep(0.5)
    st1=sstate('sR1'); t1=st1['tab']
    check('late failed navigate resolves harmlessly (False) after Stop', okrel and ev("window.__navResult") is False, ev("window.__navResult"))
    check('stopped tab is not BLOCKED/ERROR, has no retry or schedule armed, and keeps no live page', st1['status']=='STOPPED' and t1['status']=='LOADED' and t1['err']=='' and t1['retryAt']==0 and t1['retries']==0 and t1['pid'] is None and not t1['sched'] and not t1['retryTimer'] and not t1['schedTimer'], t1)
    newlogs=st1['logs'][nlog0:]
    check('no late blocked/failure log written after Stop', not any('blocked:' in l or 'Retry' in l or 'retrying' in l for l in newlogs), newlogs)
    check('no orphaned Chromium page left from cancelled refresh', other_pages()==[], other_pages())

    # ---------- R2: Stop while a refresh navigate is in flight (late success ignored) ----------
    print('\n=== R2: stop during in-flight refresh (late success must not show LOADED) ===')
    setup_session('sR2','http://127.0.0.1:8791/200')
    ok=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sR2'); const t=s.tabs[0]||{}; return s.status==='RUNNING'&&t.status==='LOADED'&&!!t.chrPageId;})()", 20)
    st0=sstate('sR2'); nlog0=len(st0['logs'])
    check('R2 session loads before race', ok and st0['tab']['status']=='LOADED', st0['tab']['status'])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR2'); const t=s.tabs[0]; window.__holdMode='ok'; window.__navResult='pending'; window.__navPromise=chrRefreshTab(s,t).then(v=>{window.__navResult=v;}); return 1;})()")
    held=wait_bool("window.__releaseHold!==null", 6, 0.05)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR2'); s.status='STOPPED'; log(s,'Info','Session stopped'); stopEngine(s); save(); return 1;})()")
    ev("window.__releaseHold(); true")
    okrel=wait_bool("window.__navResult!=='pending'", 6, 0.05)
    time.sleep(0.5)
    st2=sstate('sR2'); t2=st2['tab']
    check('late success ignored after Stop (resolves False)', held and okrel and ev("window.__navResult") is False, ev("window.__navResult"))
    check('stopped tab has no timers, no live page and stays STOPPED', st2['status']=='STOPPED' and t2['status']=='LOADED' and t2['pid'] is None and not t2['sched'] and not t2['schedTimer'] and t2['ready']==0, t2)
    newlogs=st2['logs'][nlog0:]
    check('no page refreshed log after Stop', not any('page refreshed' in l or 'page loaded' in l or 'page opened' in l for l in newlogs), newlogs)
    check('no orphaned Chromium page from late open/success', other_pages()==[], other_pages())

    # ---------- R3: Stop while error-page recovery navigate is in flight ----------
    print('\n=== R3: stop during in-flight error recovery (late failure ignored) ===')
    setup_session('sR3','http://127.0.0.1:8791/403empty')
    ok=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); const t=s.tabs[0]||{}; return s.status==='RUNNING'&&t.status==='BLOCKED'&&!!t.chrPageId;})()", 16)
    st0=sstate('sR3'); t0=st0['tab']
    check('R3 error tab reaches BLOCKED before race', ok and t0['status']=='BLOCKED' and t0['http']==403 and bool(t0['pid']), (t0['status'],t0['http']))
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); const t=s.tabs[0]; resetTabSchedule(s,t); window.__holdMode='fail'; window.__recResult='pending'; window.__recPromise=recoverChrErrorTab(s,t).then(v=>{window.__recResult=v;}); return 1;})()")
    held=wait_bool("window.__releaseHold!==null", 6, 0.05)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); s.status='STOPPED'; log(s,'Info','Session stopped'); stopEngine(s); save(); return 1;})()")
    nlog_stop=len(sstate('sR3')['logs'])
    ev("window.__releaseHold(); true")
    okrel=wait_bool("window.__recResult!=='pending'", 6, 0.05)
    time.sleep(0.5)
    st3=sstate('sR3'); t3=st3['tab']
    check('late recovery failure ignored after Stop (resolves False)', held and okrel and ev("window.__recResult") is False, ev("window.__recResult"))
    check('stopped error tab becomes IDLE with cleared errors, no retry, no page', st3['status']=='STOPPED' and t3['status']=='IDLE' and t3['pid'] is None and t3['err']=='' and t3['http']==0 and t3['retryAt']==0 and t3['retries']==0 and not t3['sched'] and not t3['retryTimer'], t3)
    newlogs=st3['logs'][nlog_stop:]
    check('no extra failure/retry log appended after Stop', not any('blocked:' in l or 'retrying' in l or 'page recovered' in l for l in newlogs), newlogs)
    check('no orphaned Chromium page after cancelled recovery', other_pages()==[], other_pages())

    # ---------- R4: manual Open from a stopped tab shows Opening/LOADING immediately, then LOADED ----------
    print('\n=== R4: Open button on stopped session shows Opening in Ns while pending, then opens page ===')
    st3=sstate('sR3'); tid3=st3['tab']['tid']
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); s.tabs[0].url='http://127.0.0.1:8791/200'; activeTabId='%s'; view='tabdetail'; render(); window.__holdOpen=true; window.__releaseOpen=null; return 1;})()" % tid3)
    clicked=ev("(()=>{const b=document.querySelector('#main [data-act=\"chr-open\"]'); if(!b) return 'nobtn'; b.click(); return 'clicked';})()")
    held=wait_bool("window.__releaseOpen!==null", 5, 0.05)
    time.sleep(0.15)
    mid=evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='sR3'); const t=s.tabs[0]; const q=x=>document.getElementById(x); return {status:t.status,readyAt:t.chrReadyAt||0,pid:t.chrPageId||null,
      body:document.getElementById('main').innerText, chip:(q('tab-status-'+t.tabId)||{}).textContent||'', br:(q('cd-browser-'+t.tabId)||{}).textContent||'', next:(q('cd-next-'+t.tabId)||{}).textContent||''};})())""")
    check('Open click immediately enters LOADING (UI rerenders with LOADING chip while pending)', clicked=='clicked' and held and mid['status']=='LOADING' and mid['readyAt']>0 and 'LOADING' in mid['body'] and 'Not opened yet' in mid['body'], (clicked,held,mid['status'],mid['readyAt']))
    ev("window.__releaseOpen(); true")
    okload=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId&&!t.chrError;})()", 20)
    time.sleep(0.4)
    st4=sstate('sR3'); t4=st4['tab']
    check('manual Open completes to LOADED with live page while session stays STOPPED', okload and t4['status']=='LOADED' and bool(t4['pid']) and st4['status']=='STOPPED' and not t4['sched'] and not t4['opening'], (st4['status'],t4['status'],t4['pid'],t4['sched']))
    check('manual Open logs page opened', any('page opened' in l for l in st4['logs']), [l for l in st4['logs'] if 'page opened' in l][-2:])
    check('no JS errors during race scenarios', evj("JSON.stringify(window.__errs)")==[], evj("JSON.stringify(window.__errs)"))
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sR3'); s.status='STOPPED'; log(s,'Info','Session stopped'); stopEngine(s); save(); return 1;})()")
    time.sleep(0.7)
    check('manual page closed on Stop (no leaked pages)', other_pages()==[], other_pages())
finally:
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as e: print('close app page err', e)
print('\nRESULT:', 'ALL PASSED' if not fails else ('FAILED: '+', '.join(fails)))
sys.exit(1 if fails else 0)
