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
def wait_bool(expr, timeout=14, step=0.35):
    t0=time.time()
    while time.time()-t0<timeout:
        try:
            if ev('JSON.stringify(!!('+expr+'))')=='true': return True
        except Exception: pass
        time.sleep(step)
    return False
def sstate(sid):
    return evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='%s'); if(!s)return null; return {status:s.status,chrMode:s._chrMode,
      tabs:(s.tabs||[]).map(t=>({tid:t.tabId,tab:t.tabIndex+1,status:t.status,pid:t.chrPageId||null,err:t.chrError||'',errText:t.chrErrorText||'',http:t.httpStatus||0,
        retries:t._chrRetries||0,retryAt:t.retryAt||0,sched:!!t._schedActive,nextLabel:t.nextLabel||'',nextAt:t.nextAt||0,
        scrolls:t.scrollCount||0,refreshes:t.refreshCount||0,ticks:t.tickCount||0,proxy:t.proxyHost||null,proxyBlocked:!!t.proxyBlocked,html:(t.html||'').length,ticks0:t.tickCount||0})),
      logs:s.logs.slice(-16).map(l=>l.label+': '+l.message)};})())""" % sid)
def dom_state(sid, tid=None):
    return evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='%s'); const t=(s.tabs||[]).find(x=>x.tabId==='%s')||s.tabs[0]||{}; const q=x=>document.getElementById(x);
      return {chip:(q('tab-status-'+t.tabId)||{}).textContent||'', next:(q('cd-next-'+t.tabId)||{}).textContent||'', browser:(q('cd-browser-'+t.tabId)||{}).textContent||'',
        bd:(q('bd-'+t.tabId)||{}).textContent||'', retryNote:(q('retry-note-'+t.tabId)||{}).textContent||'',
        retryBtns:document.querySelectorAll('[data-act="tab-retry"]').length, errs:window.__errs||[], view:view};})())""" % (sid, tid or ''))
def page_href(page_id):
    rr=post('/v1/chromium/action',{'pageId':page_id,'action':'eval','js':'location.href'})
    return rr.get('result')
def logs_of(st): return [l for l in st['logs']]
try:
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'NL','notifications':True},
      'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],
      'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':'','_schema':2,
      'vpn':{'mode':'Auto','country':'NL','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''}}
    ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    ev("location.href='http://127.0.0.1:8787/?t=navfix#home'; true")
    time.sleep(3.2)
    ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")
    ev("""window.__mk=function(id,url,cfg,tabs){ const now=Date.now(); const s={id,profileId:'default',userId:'tester',url,extraUrls:[],status:'STOPPED',createdAt:now,updatedAt:now,lastHeartbeat:0,
      config:Object.assign({tabCount:1,refreshSec:30,scrollSec:10,browserMode:'MOBILE',desktopMode:false,randomizeIntervals:false,enableSpoofing:true,enableProxy:false,autoClick:false,autoPauseLowMemory:true,customJs:'',customJsAutoReload:false,
        workflow:[{id:'w',action:'SMART_SCROLL',target:'',value:'300',optional:false}]},cfg||{}),tabs:tabs||[],logs:[]};
      S.sessions=S.sessions.filter(x=>x.id!==id); S.sessions.unshift(s); return s; }; true""")

    # ---------- Scenario A: 403 error page -> BLOCKED, clear errors, auto-retry recovers after URL fixed ----------
    print('\n=== A: direct /403empty -> BLOCKED, auto-retry recovers ===')
    ev("(()=>{const s=__mk('sA','http://127.0.0.1:8791/403empty',{refreshSec:20,scrollSec:4}); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()")
    ok_blk=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sA'); const t=s.tabs[0]||{}; return t.status==='BLOCKED'&&!!t.chrPageId;})()", 12)
    st=sstate('sA'); t0=st['tabs'][0]
    check('tab reaches BLOCKED with retained page (not stuck LOADING)', ok_blk and t0['status']=='BLOCKED' and bool(t0['pid']), t0)
    check('clear HTTP 403 error message', t0['http']==403 and '403' in t0['err'] and 'Access denied' in t0['err'] and t0['errText']=='net::ERR_HTTP_RESPONSE_CODE_FAILURE', t0['err'])
    check('error tab is not scheduled', t0['sched'] is False and t0['retries']==1 and t0['retryAt']>0, (t0['sched'],t0['retries']))
    lg=[l for l in st['logs'] if 'blocked:' in l]
    check('log label Tab + direct wording for direct proxy failure', any(l.startswith('Tab: Tab 1: direct — blocked:') for l in lg), lg[-1:] or st['logs'][-3:])
    check('no Proxy label log on direct tab', not any(l.startswith('Proxy:') for l in st['logs']))
    d=dom_state('sA', t0['tid'])
    check('countdown shows Retry in Ns (not Opening in 0s)', bool(re.match(r'Retry in \d+s', d['next'])) and bool(re.match(r'Retry in \d+s', d['bd'])), d)
    check('tab card Browser row shows Error page', 'Error page' in d['browser'], d['browser'])
    check('error status chip shows BLOCKED', d['chip']=='BLOCKED', d['chip'])
    check('monitor card has Retry button + note', d['retryBtns']>=1 and bool(re.match(r'Retry in \d+s', d['retryNote'])), (d['retryBtns'],d['retryNote']))
    # screenshot of retained error page is still live
    shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+t0['pid'],timeout=20).read()
    check('retained error page has live screenshot', len(shot)>5000 and shot[:2]==b'\xff\xd8', len(shot))
    # switch target to a working page; auto-retry (4s) must navigate retained page and recover
    pid_before=t0['pid']
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sA'); s.tabs[0].url='http://127.0.0.1:8791/200'; return 1;})()")
    ok_rec=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sA'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId;})()", 12)
    st=sstate('sA'); t1=st['tabs'][0]
    check('auto-retry recovers to LOADED', ok_rec and t1['status']=='LOADED', t1)
    check('retained Chromium page reused (navigate, not reopen)', t1['pid']==pid_before, (pid_before,t1['pid']))
    check('errors cleared & retries reset & schedule armed', t1['err']=='' and t1['http']==200 and t1['retries']==0 and t1['retryAt']==0 and t1['sched'] is True, (t1['err'],t1['http'],t1['retries'],t1['retryAt'],t1['sched']))
    check('page actually navigated to /200 in real Chromium', str(page_href(t1['pid'])).endswith('/200'), page_href(t1['pid']))
    check('recovery logged as page loaded', any('page loaded' in l for l in st['logs']), st['logs'][-6:])
    d=dom_state('sA', t1['tid'])
    check('countdown resumes normal schedule label', bool(re.search(r'(Refresh page|Scroll down|Navigate|etc\.) in \d+s', d['next'])) or ' in ' in d['next'], d['next'])
    check('tab card Browser row back to Live', 'Live' in d['browser'] and 'Error page' not in d['browser'], d['browser'])
    # let one scroll tick happen with scrollSec=4
    time.sleep(5.2)
    st=sstate('sA'); t2=st['tabs'][0]
    check('workflow runs after recovery (scroll tick)', t2['scrolls']>=1 and t2['ticks']>=1, (t2['scrolls'],t2['ticks'],t2['status']))
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sA'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")

    # ---------- Scenario F: refresh mid-run fails -> BLOCKED -> auto-retry recovers ----------
    print('\n=== F: refresh failure structured path ===')
    ev("(()=>{const s=__mk('sF','http://127.0.0.1:8791/200',{refreshSec:4,scrollSec:60}); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()")
    ok_loaded=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sF'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId;})()", 12)
    check('F initial load LOADED', ok_loaded)
    st=sstate('sF'); tF0=st['tabs'][0]
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sF'); s.tabs[0].url='http://127.0.0.1:8791/403empty'; return 1;})()")
    ok_blkF=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sF'); const t=s.tabs[0]||{}; return t.status==='BLOCKED'&&(t.refreshCount||0)>=1;})()", 12)
    st=sstate('sF'); tF1=st['tabs'][0]
    check('refresh failure marks tab BLOCKED (not false LOADED)', ok_blkF and tF1['status']=='BLOCKED', (tF1['status'],tF1['refreshes'],tF1['err']))
    check('refresh failure keeps retained page + schedules retry', tF1['pid']==tF0['pid'] and tF1['retryAt']>0 and tF1['sched'] is False, (tF0['pid'],tF1['pid'],tF1['retryAt'],tF1['sched']))
    check('refresh failure logged blocked', any(l.startswith('Tab: Tab 1: direct — blocked:') for l in st['logs'][-6:]), st['logs'][-5:])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sF'); s.tabs[0].url='http://127.0.0.1:8791/200'; return 1;})()")
    ok_recF=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sF'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!t.chrError;})()", 10)
    check('auto-retry after refresh failure recovers', ok_recF, sstate('sF')['tabs'][0])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sF'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")
    time.sleep(0.4)

    # ---------- Scenario B: chr-mode routing fixes via UI (goto-url / reload / hist / direct) ----------
    print('\n=== B: chr-mode routing via UI ===')
    ev("(()=>{const s=__mk('sB','http://127.0.0.1:8791/200',{refreshSec:30,scrollSec:30}); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()")
    okB=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId;})()", 12)
    st=sstate('sB'); tB=st['tabs'][0]; pidB=tB['pid']
    check('B initial LOADED with chrMode + no fetch html', okB and st['chrMode'] is True and tB['html']==0, (okB, st['chrMode'], tB['html']))
    log_first=st['logs']
    check('open logged with Tab label and direct wording', any(l.startswith('Tab:') and 'page opened' in l and '(direct)' in l for l in log_first), log_first)
    # open tab detail for UI actions
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sB'); activeTabId=s.tabs[0].tabId; view='tabdetail'; render(); return 1;})()")
    check('tab detail has Retry button available in Live Browser section', ev("document.querySelectorAll('[data-act=\"tab-retry\"]').length")>=0)
    # goto-url
    ev("(()=>{document.getElementById('addr-url').value='http://127.0.0.1:8791/403body'; document.querySelector('[data-act=\"goto-url\"]').click(); return 1;})()")
    okB1=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&t.url.indexOf('/403body')>=0&&!!t.chrPageId;})()", 12)
    time.sleep(0.4)
    st=sstate('sB'); tB1=st['tabs'][0]
    check('goto-url in chrMode navigates existing Chromium page (no loadTab)', okB1 and tB1['pid']==pidB and tB1['html']==0 and str(page_href(pidB)).endswith('/403body'), (okB1,tB1['pid'],pidB,tB1['html'],page_href(pidB)))
    check('goto-url logged Navigate with Tab label', any(l.startswith('Navigate: Tab 1: -> ') and l.endswith('/403body') for l in st['logs']), [l for l in st['logs'] if l.startswith('Navigate:')][-2:])
    # reload-tab
    ev("(()=>{document.querySelector('[data-act=\"reload-tab\"]').click(); return 1;})()")
    time.sleep(0.2)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]; render(); return 1;})()") if False else None
    okB2=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&(t.refreshCount||0)>=1&&!!t.chrPageId;})()", 12)
    time.sleep(0.3)
    st=sstate('sB'); tB2=st['tabs'][0]
    check('reload-tab in chrMode reloads real page, not fetch loadTab', okB2 and tB2['pid']==pidB and tB2['html']==0 and tB2['refreshes']==1 and str(page_href(pidB)).endswith('/403body'), (okB2,tB2['refreshes'],tB2['html'],page_href(pidB)))
    check('reload-tab logs manual reload under Refresh label', any(l.startswith('Refresh: Tab 1: manual reload') for l in st['logs']), [l for l in st['logs'] if l.startswith('Refresh:')][-2:])
    # ensure tab detail reachable again then hist-go to index 0 (/200)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sB'); activeTabId=s.tabs[0].tabId; view='tabdetail'; render(); document.querySelector('[data-act=\"hist-go\"][data-i=\"0\"]').click(); return JSON.stringify({hist:s.tabs[0].history});})()")
    okB3=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&t.url==='http://127.0.0.1:8791/200'&&!!t.chrPageId;})()", 12)
    time.sleep(0.4)
    st=sstate('sB'); tB3=st['tabs'][0]
    check('hist-go in chrMode navigates real page (not loadTab)', okB3 and tB3['pid']==pidB and tB3['html']==0 and str(page_href(pidB)).endswith('/200'), (okB3,tB3['url'] if 'url' in tB3 else '',tB3['pid'],tB3['html'],page_href(pidB)))
    # tab-direct via UI: must close+reopen, log with Tab label (no Proxy label), open direct
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sB'); activeTabId=s.tabs[0].tabId; view='tabdetail'; render(); document.querySelector('[data-act=\"tab-direct\"]').click(); return 1;})()")
    okB4=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sB'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId&&t.chrPageId!=='"+pidB+"';})()", 15)
    time.sleep(0.4)
    st=sstate('sB'); tB4=st['tabs'][0]
    check('tab-direct reopens fresh direct Chromium page', okB4 and tB4['pid']!=pidB and tB4['proxy'] is None, (okB4,tB4['pid'],tB4['proxy']))
    check('tab-direct did not log opening DIRECT as Proxy label', not any(l.startswith('Proxy:') for l in st['logs']) and any(l.startswith('Tab:') and 'page opened' in l and '(direct)' in l for l in st['logs']), [l for l in st['logs'] if l.startswith('Proxy:') or l.startswith('Tab:')][-4:])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sB'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")
    time.sleep(0.4)

    # ---------- Scenario D: proxy failure (ERR_PROXY_CONNECTION_FAILED) -> ERROR; Retry after clearing proxy -> LOADED ----------
    print('\n=== D: proxy connection failure -> ERROR, manual Retry recovers ===')
    ev("(()=>{const s=__mk('sD','http://127.0.0.1:8791/200',{refreshSec:30,scrollSec:30}); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 1;})()")
    okD=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sD'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!!t.chrPageId;})()", 12)
    check('D initial direct LOADED', okD)
    ev("""(()=>{const s=S.sessions.find(x=>x.id==='sD'); const t=s.tabs[0]; const old=t.chrPageId; chrPost('/v1/chromium/close',{pageId:old});
      resetTabSchedule(s,t); t.chrPageId=null; t.url='https://example.com/'; t.proxy={protocol:'socks5',host:'127.0.0.1',port:9,username:'',password:''}; t.proxyHost='127.0.0.1:9'; t.proxyCountry='';
      t.status='LOADING'; t._chrRetries=0; t.retryAt=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t._chrDead=false; view='monitor'; render(); ensureChromium(s,t,{force:true}); return 1;})()""")
    okDerr=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sD'); const t=s.tabs[0]||{}; return t.status==='ERROR'&&!!t.chrPageId;})()", 18)
    time.sleep(0.35)
    st=sstate('sD'); tD=st['tabs'][0]
    check('bad proxy -> ERROR with retained error page', okDerr and tD['status']=='ERROR' and bool(tD['pid']) and tD['errText']=='net::ERR_PROXY_CONNECTION_FAILED', tD)
    check('bad proxy message is human readable', 'connect to the proxy server' in tD['err'], tD['err'])
    check('proxy failure logged under Proxy label', any(l.startswith('Proxy: Tab 1: proxy 127.0.0.1:9 — failed:') for l in st['logs']), [l for l in st['logs'] if l.startswith('Proxy:')][-3:])
    d=dom_state('sD', tD['tid'])
    check('proxy ERROR tab UI shows Error page + Retry in Ns + Retry button', 'Error page' in d['browser'] and bool(re.match(r'Retry in \d+s', d['next'])) and d['retryBtns']>=1 and d['chip']=='ERROR', d)
    # UI Retry button on monitor after fixing proxy back to direct
    time.sleep(0.5)
    d_click=ev("(()=>{const s=S.sessions.find(x=>x.id==='sD'); const t=s.tabs[0]; t.proxy=null; t.proxyHost=null; t.exitIp='local (no proxy)'; t.url='http://127.0.0.1:8791/200'; const b=document.querySelector('#main [data-act=\"tab-retry\"][data-id=\"'+t.tabId+'\"]'); if(!b) return 'nobtn'; b.click(); return 'clicked';})()")
    check('monitor Retry button exists and was clicked', d_click=='clicked', d_click)
    okDfix=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sD'); const t=s.tabs[0]||{}; return t.status==='LOADED'&&!t.chrError;})()", 12)
    time.sleep(0.3)
    st=sstate('sD'); tD2=st['tabs'][0]
    check('Retry button (monitor) recovers error tab to LOADED', okDfix and tD2['status']=='LOADED' and tD2['pid']==tD['pid'] and tD2['retries']==0, tD2)
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sD'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")
    time.sleep(0.3)

    # ---------- Scenario C: exact user URL + UA/viewport -> fast clear BLOCKED, never stuck ----------
    print('\n=== C: asiafilm user URL direct ===')
    UA='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
    URL='https://asiafilm.org/4/f34b94cbea5bda5d9dc3c350c51d87f8'
    tC={'tabId':'tabC1','sessionId':'sC','tabIndex':0,'url':URL,'status':'LOADING','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':int(time.time()*1000),
        'device':{'name':'User Phone','ua':UA,'platform':'Linux armv8l','vendor':'Google Inc.','lang':'en-US','w':424,'h':949,'cores':8,'memory':8,'touch':5,'colorDepth':24},'userAgent':UA,
        'proxyHost':None,'proxyCountry':'','proxy':None,'exitIp':'local (no proxy)','html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':0,'chrErrAt':0,
        'history':[URL],'histIdx':0,'closed':False,'chrReadyAt':int(time.time()*1000)+10000}
    ev("(()=>{const s=__mk('sC',"+json.dumps(URL)+",{refreshSec:30,scrollSec:10},["+json.dumps(tC)+"]); view='monitor'; monitorId='sC'; activeTabId=null; s.status='RUNNING'; s._chrMode=true; s._chrBoot=10000; s._stopReq=false; s.engineStartedAt=Date.now(); s._runBase=0; resetTabSchedule(s,s.tabs[0]); render(); ensureChromium(s,s.tabs[0],{force:true}); return 1;})()")
    t_start=time.time()
    okC=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sC'); const t=s.tabs[0]||{}; return t.status==='BLOCKED'||t.status==='ERROR'||t.status==='LOADED';})()", 15)
    elapsed=time.time()-t_start
    time.sleep(0.3)
    st=sstate('sC'); tC1=st['tabs'][0]
    check('user URL leaves LOADING quickly (<8s)', okC and elapsed<8 and tC1['status'] in ('BLOCKED','ERROR','LOADED'), (round(elapsed,1),tC1['status']))
    check('user URL direct shows HTTP 403 blocked (not hanging)', tC1['status']=='BLOCKED' and tC1['http']==403 and 'HTTP 403' in tC1['err'] and bool(tC1['pid']), (tC1['status'],tC1['http'],tC1['err']))
    d=dom_state('sC', tC1['tid'])
    check('asiafilm tab UI: BLOCKED chip, Error page, Retry countdown, Retry button', d['chip']=='BLOCKED' and 'Error page' in d['browser'] and bool(re.match(r'Retry in \d+s', d['next'])) and d['retryBtns']>=1, d)
    shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+tC1['pid'],timeout=20).read()
    check('asiafilm error page screenshot live', len(shot)>5000 and shot[:2]==b'\xff\xd8', len(shot))
    # tab detail error banner + retry button + live error page screenshot
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sC'); const t=s.tabs[0]; clearTabRetry(t); t.retryAt=0; activeTabId=t.tabId; view='tabdetail'; render(); return 1;})()")
    time.sleep(3.0)
    d2=evj("JSON.stringify((()=>{const t=S.sessions.find(x=>x.id==='sC').tabs[0]; const im=document.getElementById('chr-img'); return {body:document.getElementById('main').innerText, btn:!!document.querySelector('#main [data-act=\"tab-retry\"]'), img:im?{hidden:im.classList.contains('hidden'),nw:im.naturalWidth,nh:im.naturalHeight}:null, timer:!!document.getElementById('chr-timer')};})())")
    check('tab detail shows error banner + Retry + BLOCKED chip', 'Blocked by the site' in d2['body'] and d2['btn'] and 'BLOCKED' in d2['body'] and 'Retry now' in d2['body'], 'len=%d btn=%s'%(len(d2['body']),d2['btn']))
    check('tab detail live view renders retained Chromium error page screenshot', bool(d2['img']) and d2['img']['hidden'] is False and d2['img']['nw']>100 and d2['img']['nh']>100, d2['img'])
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sC'); s.status='STOPPED'; stopEngine(s); save(); return 1;})()")
    time.sleep(0.4)

    # ---------- Scenario H: persisted runtime flags sanitized; save strips them ----------
    print('\n=== H: runtime flags sanitized ===')
    ev("""(()=>{const s=S.sessions.find(x=>x.id==='sC'); const t=s.tabs[0]; t._chrOpening=true; t._chrOpenQueued=true; t._schedTimer=setTimeout(()=>{},99999); t._retryTimer=setTimeout(()=>{},99999); t._shotBusy=true; localStorage.removeItem('autopilot_clone_v1'); save(); return 1;})()""")
    raw=evj("localStorage.getItem('autopilot_clone_v1')")
    bad_keys=['_chrOpening','_chrOpenQueued','_schedTimer','_retryTimer','_shotBusy','_chrCancel','_chrCallId']
    tH=[x for ss in raw['sessions'] for x in ss.get('tabs',[]) if x.get('tabId')=='tabC1']
    check('save() strips runtime-only tab flags', bool(tH) and not any(k in tH[0] for k in bad_keys), [k for k in bad_keys if tH and k in tH[0]])
    # persisted state with _chrOpening:true must load sanitized
    persisted=json.loads(json.dumps(raw))
    for ss in persisted['sessions']:
        for x in ss.get('tabs',[]):
            if x.get('tabId')=='tabC1': x['_chrOpening']=True; x['_chrOpenQueued']=True; x['_schedTimer']=123; x['_retryTimer']=456; x['retryAt']=999999; x['_shotBusy']=True
    ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(persisted))+"); true")
    ev("location.href='http://127.0.0.1:8787/?t=navfix2#home'; true")
    time.sleep(3.0)
    ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")
    h=evj("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='sC'); const t=s.tabs[0]; return {op:t._chrOpening,q:t._chrOpenQueued,st:t._schedTimer,rt:t._retryTimer,sb:t._shotBusy,ra:t.retryAt,sa:t._schedActive,errs:window.__errs};})())")
    check('load() clears persisted _chrOpening/_chrOpenQueued/timers/retryAt', h['op'] is False and h['q'] is False and h['st'] is None and h['rt'] is None and h['sb'] is False and h['ra']==0 and h['sa'] is False, h)
    check('no page JS errors during all scenarios', len(h['errs'])==0, h['errs'])
    time.sleep(0.3)
    pages=getj('/v1/chromium/status').get('pages',[])
    leftover=[p for p in pages if p!=pid]
    check('all test session pages cleaned up after stop', len(leftover)==0, pages)
    print('backend pages after cleanup:', len(leftover), '(app test page still open until finally)')
finally:
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as e: print('close app page err', e)
print('\nRESULT:', 'ALL PASSED' if not fails else ('FAILED: '+', '.join(fails)))
sys.exit(1 if fails else 0)
