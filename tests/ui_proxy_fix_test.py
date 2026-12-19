import json, urllib.request, time, re, sys, os
B='http://127.0.0.1:8787'
FIXLOG='/data/user/0/ai.antigem/files/usr/tmp/opencode/auth_socks_real.log'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
def getj(path,timeout=20):
    return json.loads(urllib.request.urlopen(B+path,timeout=timeout).read())
def fixlines():
    try: return open(FIXLOG).read().splitlines()
    except Exception: return []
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
def wait_bool(expr, timeout=14, step=0.25):
    t0=time.time()
    while time.time()-t0<timeout:
        try:
            if ev('JSON.stringify(!!('+expr+'))')=='true': return True
        except Exception: pass
        time.sleep(step)
    return False
SID='sP'
def sstate():
    return evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='%s'); if(!s)return null; const t=s.tabs[0]||{}; return {status:s.status,chrMode:s._chrMode,pxState:s._proxyState||null,
      tab:{tid:t.tabId,status:t.status,pid:t.chrPageId||null,proxy:t.proxyHost||null,exitIp:t.exitIp||'',proxyObj:t.proxy?{host:t.proxy.host,port:t.proxy.port,hasUser:!!t.proxy.username}:null,
        err:t.chrError||'',errText:t.chrErrorText||'',http:t.httpStatus||0,retries:t._chrRetries||0,retryAt:t.retryAt||0,sched:!!t._schedActive,
        nextAt:t.nextAt||0,nextScrollAt:t.nextScrollAt||0,nextRefreshAt:t.nextRefreshAt||0,anchor:t._schedAnchor||0,nextLabel:t.nextLabel||'',
        scrolls:t.scrollCount||0,refreshes:t.refreshCount||0,ticks:t.tickCount||0,url:t.url||''},
      logs:s.logs.slice(-22).map(l=>l.label+': '+l.message)};})())""" % SID)
def dom_state():
    return evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='%s'); const t=s.tabs[0]||{}; const q=x=>document.getElementById(x);
      return {view:view, body:(document.getElementById('main')||{}).innerText||'', chip:(q('tab-status-'+t.tabId)||{}).textContent||'',
        next:(q('cd-next-'+t.tabId)||{}).textContent||'', bd:(q('bd-'+t.tabId)||{}).textContent||'', bd2:(q('bd-'+t.tabId)||{}).textContent||'',
        errs:window.__errs||[]};})())""" % SID)
def page_eval(page_id, js):
    rr=post('/v1/chromium/action',{'pageId':page_id,'action':'eval','js':js})
    return rr.get('result') if rr.get('ok') else None
try:
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'NL','notifications':True},
      'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],
      'activeProfileId':'default','profileProxies':{},'tests':[],
      'myProxies':[{'name':'Local Auth SOCKS','protocol':'socks5','host':'127.0.0.1','port':18099,'username':'tuser','password':'tpass','enabled':True}],
      'pdUrl':'','pdLast':None,'_schema':2,
      'vpn':{'mode':'Auto','country':'NL','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''}}
    ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    ev("location.href='http://127.0.0.1:8787/?t=pxfix#home'; true")
    time.sleep(3.2)
    ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")

    # ---------- Scenario P1: authenticated SOCKS5 proxy + exact timing (refresh 7s / scroll 3s) ----------
    print('\n=== P1: start with authenticated SOCKS5 (local real relay) + exact timers ===')
    t_start=time.time()
    ev("""(()=>{const now=Date.now(); const s={id:'sP',profileId:'default',userId:'tester',url:'https://example.com/',extraUrls:[],status:'STOPPED',createdAt:now,updatedAt:now,lastHeartbeat:0,
      config:{tabCount:1,refreshSec:7,scrollSec:3,browserMode:'MOBILE',desktopMode:false,randomizeIntervals:false,enableSpoofing:true,enableProxy:true,autoClick:false,autoPauseLowMemory:true,customJs:'',customJsAutoReload:false,
        workflow:[{id:'w1',action:'SMART_SCROLL',target:'',value:'300',optional:false}]},tabs:[],logs:[]};
      S.sessions.unshift(s); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()""")
    okP=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sP'); const t=s.tabs[0]||{}; return s.status==='RUNNING'&&t.status==='LOADED'&&!!t.chrPageId&&!!t.proxyHost;})()", 25, 0.3)
    t_loaded=time.time()
    st=sstate(); tP=st['tab']
    check('proxy session reaches RUNNING + LOADED with authenticated SOCKS5', okP and st['status']=='RUNNING' and tP['status']=='LOADED', {'status':st['status'],'tab':tP,'secs':round(t_loaded-t_start,1)})
    check('tab assigned the vault proxy 127.0.0.1:18099 with exit IP', tP['proxy']=='127.0.0.1:18099' and bool(tP['exitIp']) and tP['proxyObj'] and tP['proxyObj']['hasUser'] and tP['proxyObj']['port']==18099, (tP['proxy'],tP['exitIp'],tP['proxyObj']))
    check('proxy probe + page opened logs', any(l.startswith('Proxy: Verified Local Auth SOCKS') for l in st['logs']) and any(l.startswith('Tab: Tab 1: page opened — example.com via proxy 127.0.0.1:18099') for l in st['logs']), [l for l in st['logs'] if l.startswith('Proxy:') or 'page opened' in l])
    pidP=tP['pid']
    href0=page_eval(pidP,'location.href'); title0=page_eval(pidP,'document.title')
    check('real Chromium page loaded example.com over HTTPS via authenticated SOCKS', href0=='https://example.com/' and title0=='Example Domain', (href0,title0))
    fl=fixlines(); auth_ok=[l for l in fl if 'auth ok user=tuser' in l]
    check('fixture saw SOCKS5 username/password auth from relay', len(auth_ok)>=1 and not any('auth FAIL' in l for l in fl), (len(auth_ok), [l for l in fl if 'auth ' in l][-3:]))

    # exact timer anchors
    check('refresh/scroll countdowns anchored exactly to loaded time (7s / 3s)',
          tP['anchor']>0 and tP['nextScrollAt']-tP['anchor']>=3000 and tP['nextRefreshAt']-tP['anchor']>=7000 and tP['nextRefreshAt']-tP['anchor']<7600 and tP['sched'] is True,
          {'anchorDeltaScroll':tP['nextScrollAt']-tP['anchor'],'anchorDeltaRefresh':tP['nextRefreshAt']-tP['anchor'],'nextScrollAt':tP['nextScrollAt'],'nextRefreshAt':tP['nextRefreshAt']})
    sched_ref=tP['nextRefreshAt']; sched_scr=tP['nextScrollAt']; sc0=tP['scrolls']; rf0=tP['refreshes']; anchor=tP['anchor']
    # in-page observer (25ms) records when scroll/refresh counts change
    ev("""(()=>{const t=S.sessions.find(x=>x.id==='sP').tabs[0]; window.__obs={scrollAt:0,refreshAt:0,scrolls0:t.scrollCount||0,refreshes0:t.refreshCount||0,started:Date.now()};
      if(window.__obsT) clearInterval(window.__obsT);
      window.__obsT=setInterval(()=>{const tb=S.sessions.find(x=>x.id==='sP').tabs[0]; const o=window.__obs;
        if(!o.scrollAt && (tb.scrollCount||0)>o.scrolls0) o.scrollAt=Date.now();
        if(!o.refreshAt && (tb.refreshCount||0)>o.refreshes0) o.refreshAt=Date.now();},25); return 1;})()""")
    ok_ev=wait_bool("(()=>{const o=window.__obs; return o.scrollAt>0 && o.refreshAt>0;})()", 14, 0.2)
    obs=evj("JSON.stringify(window.__obs)")
    ev("clearInterval(window.__obsT); true")
    wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sP'); return s.logs.some(l=>l.label==='Refresh'&&l.message.indexOf('page refreshed')>=0);})()", 5, 0.2)
    time.sleep(0.35)
    st=sstate(); tP2=st['tab']
    dur_scr=(obs['scrollAt']-sched_scr) if obs['scrollAt'] else None; dur_rf=(obs['refreshAt']-sched_ref) if obs['refreshAt'] else None
    check('scroll and refresh both fired', ok_ev and tP2['scrolls']>sc0 and tP2['refreshes']>rf0, {'obs':obs,'scrolls':tP2['scrolls'],'refreshes':tP2['refreshes'],'dScrollMs':dur_scr,'dRefreshMs':dur_rf})
    check('no scroll before its 3s timer (not early)', obs['scrollAt']>=sched_scr and (dur_scr is not None and dur_scr<=2500), {'dScrollMs':dur_scr})
    check('no refresh before its 7s timer (not early)', obs['refreshAt']>=sched_ref and (dur_rf is not None and dur_rf<=2500), {'dRefreshMs':dur_rf})
    check('first scroll fired ~3s after load, refresh ~7s after load', 3000<=obs['scrollAt']-anchor<5500 and 7000<=obs['refreshAt']-anchor<9000, {'scrollAfterLoad':obs['scrollAt']-anchor,'refreshAfterLoad':obs['refreshAt']-anchor})
    check('refresh reused the same Chromium page and stayed LOADED', tP2['status']=='LOADED' and tP2['pid']==pidP and page_eval(pidP,'location.href')=='https://example.com/', (tP2['status'],tP2['pid'],pidP))
    check('refresh + scroll workflow logs present', any(l.startswith('Refresh: Tab 1: target URL re-opened (#1)') for l in st['logs']) and any(l.startswith('Scroll: Tab 1: Scrolled +300px') for l in st['logs']), [l for l in st['logs'] if l.startswith('Refresh:') or l.startswith('Scroll:')][-4:])
    d=dom_state()
    check('monitor UI shows Live browser + schedule countdown (no errors)', d['errs']==[] and 'Live' in d['body'] and ('Refresh page in' in d['next'] or 'Scroll down in' in d['next']), {'next':d['next'],'bd':d['bd'],'errs':d['errs']})
    shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+pidP,timeout=20).read()
    check('screenshot via proxy page is live JPEG', len(shot)>5000 and shot[:2]==b'\xff\xd8', len(shot))

    # ---------- Scenario P2: blocked empty-403 through proxy -> BLOCKED + auto-retry recovery via proxy ----------
    print('\n=== P2: /403empty via proxy -> BLOCKED under Proxy label, auto-retry recovers ===')
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sP'); const t=s.tabs[0]; activeTabId=t.tabId; view='tabdetail'; render(); document.getElementById('addr-url').value='http://blocked-proxy.test/'; document.querySelector('[data-act=\"goto-url\"]').click(); return 1;})()")
    ok_blk=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sP'); const t=s.tabs[0]||{}; return t.status==='BLOCKED'&&!!t.chrPageId;})()", 12, 0.25)
    st=sstate(); t1=st['tab']
    check('proxy 403 tab reaches BLOCKED with retained error page', ok_blk and t1['status']=='BLOCKED' and t1['pid']==pidP and t1['http']==403, t1)
    check('clear 403 error + proxy assignment retained', 'HTTP 403' in t1['err'] and t1['errText']=='net::ERR_HTTP_RESPONSE_CODE_FAILURE' and t1['proxy']=='127.0.0.1:18099', (t1['err'],t1['proxy']))
    check('error tab unscheduled, auto-retry armed (4s)', t1['sched'] is False and t1['retries']==1 and t1['retryAt']>0, (t1['sched'],t1['retries'],t1['retryAt']))
    plog=[l for l in st['logs'] if re.match(r'^Proxy: Tab 1: proxy 127\.0\.0\.1:18099(?: \[vault\])? — blocked:', l)]
    check('proxy failure logged under Proxy label with proxy wording', len(plog)>=1 and 'HTTP 403' in plog[-1] and 'retrying in 4s' in plog[-1], plog[-2:] or st['logs'][-6:])
    check('proxy failure log masks proxy credentials ([vault])', any('[vault]' in l for l in plog), plog[-1:])
    check('no direct wording in that failure log', not any('direct —' in l for l in plog), plog[-1:])
    d=dom_state()
    check('tab detail shows BLOCKED chip + Blocked banner + Retry now + Retry countdown', 'BLOCKED' in d['body'] and 'Blocked by the site' in d['body'] and 'Retry now' in d['body'] and bool(re.search(r'Retry in \d+s', d['body'])) and d['errs']==[], (d['chip'],d['next'],d['errs'],d['body'][:0]))
    shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+pidP,timeout=20).read()
    check('retained error page screenshot live (via proxy page)', len(shot)>5000 and shot[:2]==b'\xff\xd8', len(shot))
    # switch target to a working page; let the auto-retry (4s) navigate the SAME retained page via the proxy
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sP'); s.tabs[0].url='http://ok-proxy.test/'; s.tabs[0].targetUrl='http://ok-proxy.test/'; return 1;})()")
    ok_rec=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sP'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId&&!t.chrError;})()", 14, 0.3)
    st=sstate(); t2=st['tab']
    check('auto-retry recovers to LOADED via proxy on retained page', ok_rec and t2['status']=='LOADED' and t2['pid']==pidP and t2['proxy']=='127.0.0.1:18099', (t2['status'],t2['pid'],t2['proxy'],t2['retries']))
    check('errors cleared, retries reset, schedule re-armed', t2['err']=='' and t2['http']==200 and t2['retries']==0 and t2['retryAt']==0 and t2['sched'] is True, (t2['err'],t2['http'],t2['retries'],t2['retryAt'],t2['sched']))
    h2=page_eval(pidP,'location.href'); ti2=page_eval(pidP,'document.title'); tx2=page_eval(pidP,'(document.body.innerText||"").slice(0,40)')
    check('real Chromium page now at ok-proxy.test with content served via proxy', h2=='http://ok-proxy.test/' and ti2=='Proxy OK' and 'Proxy OK' in str(tx2), (h2,ti2,tx2))
    check('recovery logged page loaded via proxy', any(l.startswith('Tab: Tab 1: page loaded — ok-proxy.test via proxy 127.0.0.1:18099') for l in st['logs']), [l for l in st['logs'] if 'page loaded' in l][-2:])
    # scroll tick resumes after recovery
    time.sleep(4.2)
    st=sstate(); t3=st['tab']
    check('workflow scroll resumes after recovery through proxy', t3['status']=='LOADED' and t3['scrolls']>t2['scrolls'] and t3['pid']==pidP and page_eval(pidP,'location.href')=='http://ok-proxy.test/', (t2['scrolls'],t3['scrolls'],t3['status']))
    check('no page JS errors across proxy scenarios', dom_state()['errs']==[], dom_state()['errs'])
    fl2=fixlines(); ok_auth2=[l for l in fl2 if 'auth ok user=tuser' in l]
    check('fixture served both test hosts ONLY after authenticated SOCKS5 auth', not any('auth FAIL' in l for l in fl2) and len(ok_auth2)>len(auth_ok) and any('connect blocked-proxy.test:80 (fixture-http)' in l for l in fl2) and any('connect ok-proxy.test:80 (fixture-http)' in l for l in fl2), (len(auth_ok),len(ok_auth2),[l for l in fl2 if 'fixture-http' in l][-4:]))
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sP'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")
    time.sleep(0.7)
    pages=getj('/v1/chromium/status').get('pages',[]); leftover=[p for p in pages if p!=pid]
    check('session Chromium page closed on stop', len(leftover)==0, pages)
finally:
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as e: print('close app page err', e)
print('\nRESULT:', 'ALL PASSED' if not fails else ('FAILED: '+', '.join(fails)))
sys.exit(1 if fails else 0)
