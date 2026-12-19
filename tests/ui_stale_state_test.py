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
def wait_bool(expr, timeout=15, step=0.25):
    t0=time.time()
    while time.time()-t0<timeout:
        try:
            if ev('JSON.stringify(!!('+expr+'))')=='true': return True
        except Exception: pass
        time.sleep(step)
    return False
try:
    now=int(time.time()*1000)
    UA='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
    URL='https://asiafilm.org/4/f34b94cbea5bda5d9dc3c350c51d87f8'
    dev={'name':'Your real device','ua':UA,'platform':'Linux armv8l','vendor':'Google Inc.','lang':'en-US','w':424,'h':949,'cores':8,'memory':8,'touch':5,'colorDepth':24}
    def mk_tab(i, sid):
        return {'tabId':'staleT%d'%(i+1),'sessionId':sid,'tabIndex':i,'url':URL if sid=='sess_stale' else 'https://example.com/','status':'LOADING','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':now-60000,
          'device':dev,'userAgent':UA,'proxyHost':None,'proxyCountry':'','proxy':None,'exitIp':'local (no proxy)','html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':0,'chrErrAt':0,
          'history':[URL if sid=='sess_stale' else 'https://example.com/'],'histIdx':0,'closed':False,'chrReadyAt':now-30000,
          '_chrOpening':True,'_chrOpenQueued':False,'_schedTimer':12345,'_retryTimer':67890,'_shotBusy':True,'_schedActive':False,'nextAt':123,'retryAt':0}
    cfg={'tabCount':4,'refreshSec':60,'scrollSec':20,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':True,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,
      'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'600','optional':False}]}
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':4,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'NL','notifications':True},
      'sessions':[
        {'id':'sess_stale','profileId':'default','userId':'tester','url':URL,'extraUrls':[],'status':'RUNNING','createdAt':now-60000,'updatedAt':now-1000,'lastHeartbeat':now-3000,
          'engineStartedAt':now-60000,'_runBase':0,'engineLastMs':0,'_proxyState':{'phase':'syncing','label':'Syncing proxies…','startedAt':now-5000},
          'config':cfg,'tabs':[mk_tab(i,'sess_stale') for i in range(4)],
          'logs':[{'ts':now-60000,'label':'Info','message':'Opening 4 tab(s)…'}]+[{'ts':now-60000,'label':'Tab','message':'Creating Tab %d: Your real device · direct/local IP'%(i+1)} for i in range(4)]},
        {'id':'sess_stopped_stale','profileId':'default','userId':'tester','url':'https://example.com/','extraUrls':[],'status':'STOPPED','createdAt':now-60000,'updatedAt':now-1000,'lastHeartbeat':now-3000,
          'config':dict(cfg,tabCount=1),'tabs':[mk_tab(0,'sess_stopped_stale')],
          'logs':[{'ts':now-60000,'label':'Info','message':'Opening 1 tab(s)…'}]},
      ],
      'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],
      'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':'','pdLast':None,'_schema':2,
      'vpn':{'mode':'Auto','country':'NL','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''}}
    ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    ev("location.href='http://127.0.0.1:8787/?t=stale#home'; true")
    time.sleep(3.2)
    ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")

    print('\n=== S1: reload with stale RUNNING/LOADING session + persisted runtime flags ===')
    st=evj("""JSON.stringify((()=>{const a=S.sessions.find(x=>x.id==='sess_stale'); const b=S.sessions.find(x=>x.id==='sess_stopped_stale');
      return {a:{status:a.status,stopReq:a._stopReq,engineStartedAt:a.engineStartedAt,engineLastMs:a.engineLastMs,px:a._proxyState,
          lastLog:a.logs[a.logs.length-1].message, tabs:a.tabs.map(t=>({tid:t.tabId,status:t.status,op:t._chrOpening,oq:t._chrOpenQueued,st:t._schedTimer,rt:t._retryTimer,sb:t._shotBusy,ra:t.retryAt,ready:t.chrReadyAt}))},
        b:{status:b.status,tabs:b.tabs.map(t=>({status:t.status,op:t._chrOpening,st:t._schedTimer,ready:t.chrReadyAt}))},
        view:view, errs:window.__errs};})())""")
    a=st['a']
    check('stale RUNNING session sanitized to STOPPED on reload', a['status']=='STOPPED' and a['stopReq'] is True, a['status'])
    check('all 4 stale LOADING tabs become IDLE (no page) and runtime flags cleared', all(t['status']=='IDLE' and t['op'] is False and t['oq'] is False and t['st'] is None and t['rt'] is None and t['sb'] is False and t['ra']==0 and t['ready']==0 for t in a['tabs']), a['tabs'])
    check('stale engine clock frozen + interrupted log recorded', a['engineStartedAt'] is None and a['engineLastMs']>=55000 and 'App restarted' in a['lastLog'], (a['engineStartedAt'],a['engineLastMs'],a['lastLog']))
    check('interrupted proxy sync not left as forever Syncing', a['px']['phase']=='failed' and a['px'].get('finishedAt',0)>0 and 'Interrupted' in a['px']['label'], a['px'])
    b=st['b']
    check('stale Tabs LOADING in a STOPPED session also sanitized to IDLE', b['status']=='STOPPED' and b['tabs'][0]['status']=='IDLE' and b['tabs'][0]['op'] is False and b['tabs'][0]['st'] is None, b)
    home=evj("JSON.stringify({body:document.getElementById('main').innerText, errs:window.__errs})")
    check('home renders without Opening in 0s / Browser 0s', 'Opening in 0s' not in home['body'] and 'Browser 0s' not in home['body'] and home['errs']==[], home['errs'])

    # open monitor for the stale session
    ev("(()=>{monitorId='sess_stale'; activeTabId=null; view='monitor'; render(); return 1;})()")
    time.sleep(0.5)
    d=evj("""JSON.stringify((()=>{const q=x=>document.getElementById(x); const s=S.sessions.find(x=>x.id==='sess_stale');
      return {body:document.getElementById('main').innerText, startBtn:!!document.querySelector('#main [data-act="start-session"][data-id="sess_stale"]'), pauseBtn:!!document.querySelector('#main [data-act="pause-session"]'),
        next:s.tabs.map(t=>(q('cd-next-'+t.tabId)||{}).textContent||''), bd:s.tabs.map(t=>(q('bd-'+t.tabId)||{}).textContent||''), br:s.tabs.map(t=>(q('cd-browser-'+t.tabId)||{}).textContent||''),
        open0:s.tabs.map(t=>(q('cd-open-'+t.tabId)||{}).textContent||''), errs:window.__errs};})())""")
    check('monitor offers Start (not Pause/Stop) for the sanitized session', d['startBtn'] and not d['pauseBtn'], (d['startBtn'],d['pauseBtn']))
    check('monitor shows Stopped + IDLE + Not opened — never Opening in 0s', all(x=='Stopped' for x in d['next']) and all(x=='Stopped' for x in d['bd']) and all('Not opened' in x for x in d['br']) and 'Opening in 0s' not in d['body'] and '0s' not in ''.join(d['open0']), (d['next'],d['bd'],d['br']))

    print('\n=== S2: click Start -> 4 tabs with real UA/viewport leave LOADING quickly, clear BLOCKED ===')
    click=ev("(()=>{const b=document.querySelector('#main [data-act=\"start-session\"][data-id=\"sess_stale\"]'); if(!b) return 'nobtn'; b.click(); return 'clicked';})()")
    check('Start button clickable', click=='clicked', click)
    t0=time.time()
    ok=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sess_stale'); return s.status==='RUNNING'&&s.tabs.length===4&&s.tabs.every(t=>t.status!=='LOADING'&&t.status!=='IDLE'&&!!t.chrPageId&&!!t.chrError);})()", 20, 0.3)
    elapsed=time.time()-t0
    st=evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='sess_stale'); return {status:s.status, chrMode:s._chrMode, elapsed:Math.round((Date.now()-NOWMS)/1000),
      tabs:s.tabs.map(t=>({tid:t.tabId,tab:t.tabIndex+1,status:t.status,pid:t.chrPageId||null,err:t.chrError||'',errText:t.chrErrorText||'',http:t.httpStatus||0,retries:t._chrRetries||0,retryAt:t.retryAt||0,sched:!!t._schedActive,proxy:t.proxyHost||null,ua:t.userAgent||'',ready:t.chrReadyAt||0})),
      logs:s.logs.slice(-18).map(l=>l.label+': '+l.message)};})())""".replace('NOWMS', str(int(time.time()*1000))))
    tabs=st['tabs']
    check('all 4 tabs left LOADING within 20s after Start (not stuck)', ok and st['status']=='RUNNING' and len(tabs)==4 and all(t['status'] in ('BLOCKED','ERROR') for t in tabs), {'elapsed':round(elapsed,1),'statuses':[t['status'] for t in tabs],'status':st['status']})
    check('all 4 tabs show HTTP 403 BLOCKED with clear error + retained error page', all(t['status']=='BLOCKED' and t['http']==403 and 'HTTP 403' in t['err'] and t['errText']=='net::ERR_HTTP_RESPONSE_CODE_FAILURE' and t['pid'] for t in tabs), [(t['status'],t['http'],t['err'][:48]) for t in tabs])
    check('all 4 tabs armed for auto-retry (retryAt set, normal schedule not active)', all(t['retries']==1 and t['retryAt']>0 and t['sched'] is False for t in tabs), [(t['retries'],t['retryAt'],t['sched']) for t in tabs])
    check('tabs kept real device UA (424x949 fallback) and direct (no proxy)', all(t['proxy'] is None and 'Chrome/139' in t['ua'] for t in tabs), tabs[0]['ua'][:50])
    badproxy=[l for l in st['logs'] if l.startswith('Proxy:')]
    blocked_logs=[l for l in st['logs'] if re.match(r'^Tab: Tab \d+: direct — blocked: Access denied by the site \(HTTP 403\)', l)]
    check('direct failures logged under Tab label with direct wording (no Proxy label)', len(blocked_logs)==4 and not any('direct — blocked' in l for l in badproxy[:0]) and not any(l.startswith('Proxy:') and 'proxy' in l for l in st['logs']), [l for l in st['logs'] if 'blocked:' in l])
    time.sleep(0.6)
    dom=evj("""JSON.stringify((()=>{const q=x=>document.getElementById(x); const s=S.sessions.find(x=>x.id==='sess_stale');
      return {body:document.getElementById('main').innerText, errs:window.__errs, retryBtns:document.querySelectorAll('#main [data-act="tab-retry"]').length,
        chips:s.tabs.map(t=>(q('tab-status-'+t.tabId)||{}).textContent||''), next:s.tabs.map(t=>(q('cd-next-'+t.tabId)||{}).textContent||''),
        bd:s.tabs.map(t=>(q('bd-'+t.tabId)||{}).textContent||''), br:s.tabs.map(t=>(q('cd-browser-'+t.tabId)||{}).textContent||''),
        notes:s.tabs.map(t=>(q('retry-note-'+t.tabId)||{}).textContent||'')};})())""")
    check('monitor DOM: 4 BLOCKED chips, 4 Error page rows, 4 Retry buttons, Retry in Ns countdowns', dom['chips']==['BLOCKED']*4 and all('Error page' in x for x in dom['br']) and dom['retryBtns']==4 and all(re.match(r'Retry in \d+s', x) for x in dom['next']) and all(re.match(r'Retry in \d+s', x) for x in dom['notes']), (dom['chips'],dom['br'],dom['retryBtns'],dom['next']))
    check('monitor never shows Opening in 0s / Browser 0s / infinite loader', 'Opening in 0s' not in dom['body'] and 'Browser 0s' not in dom['body'] and 'Loader' not in dom['body'] and dom['errs']==[], dom['errs'])
    shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+tabs[0]['pid'],timeout=20).read()
    check('retained asiafilm 403 error page screenshot is live JPEG', len(shot)>5000 and shot[:2]==b'\xff\xd8', len(shot))
    pg=getj('/v1/chromium/status').get('pages',[])
    check('backend holds exactly the 4 tab pages (+ app test page)', len([p for p in pg if p!=pid])==4, pg)

    # Retry one tab with a working URL -> LOADED while the other 3 stay BLOCKED
    ev("(()=>{const s=S.sessions.find(x=>x.id==='sess_stale'); s.tabs[0].url='http://127.0.0.1:8791/200'; document.querySelector('#main [data-act=\"tab-retry\"][data-id=\"'+s.tabs[0].tabId+'\"]').click(); return 1;})()")
    ok1=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sess_stale'); const t=s.tabs[0]; return t.status==='LOADED'&&!!t.chrPageId&&!t.chrError&&!!t._schedActive;})()", 12, 0.25)
    st1=evj("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='sess_stale'); return {tabs:s.tabs.map(t=>({tab:t.tabIndex+1,status:t.status,pid:t.chrPageId||null,http:t.httpStatus||0,err:t.chrError||'',sched:!!t._schedActive,retries:t._chrRetries||0,retryAt:t.retryAt||0})), logs:s.logs.slice(-8).map(l=>l.label+': '+l.message)};})())""")
    t1=st1['tabs'][0]
    check('Retry on Tab 1 recovers only Tab 1 to LOADED with schedule armed', ok1 and t1['status']=='LOADED' and t1['http']==200 and t1['sched'] is True and t1['retries']==0, t1)
    check('other 3 tabs remain BLOCKED awaiting auto-retry', all(t['status']=='BLOCKED' and t['http']==403 for t in st1['tabs'][1:]), [t['status'] for t in st1['tabs'][1:]])
    hp=evj("JSON.stringify({href:(()=>{try{return S.sessions.find(x=>x.id==='sess_stale').tabs[0].url}catch(e){return ''}})(), logs:S.sessions.find(x=>x.id==='sess_stale').logs.slice(-4).map(l=>l.label+': '+l.message)})")
    check('retry logged page loaded/recovered', any('page loaded' in l or 'recovered' in l or 'retrying' in l for l in hp['logs']), hp['logs'])

    print('\n=== S3: Stop closes pages and leaves no stuck loader (also legacy STOPPED LOADING tab) ===')
    ev("(()=>{const b=document.querySelector('#main [data-act=\"stop-session\"][data-id=\"sess_stale\"]'); if(!b) return 'nobtn'; b.click(); return 'clicked';})()")
    time.sleep(0.9)
    st2=evj("""JSON.stringify((()=>{const q=x=>document.getElementById(x); const s=S.sessions.find(x=>x.id==='sess_stale');
      const b=S.sessions.find(x=>x.id==='sess_stopped_stale'); monitorId='sess_stopped_stale'; activeTabId=null; view='monitor'; render();
      return {st:s.status, open0:s.tabs.every(t=>!t.chrPageId&&!t._schedActive&&!t.retryAt), bBody:document.getElementById('main').innerText, bNext:(q('cd-next-staleT1')||{}).textContent||'', bBr:(q('cd-browser-staleT1')||{}).textContent||'', errs:window.__errs};})())""")
    check('Stop marks session STOPPED and clears pages/timers/retries', st2['st']=='STOPPED' and st2['open0'], (st2['st'],st2['open0']))
    check('legacy STOPPED session with LOADING tab shows Stopped + Not opened (never Opening in 0s)', st2['bNext']=='Stopped' and 'Not opened' in st2['bBr'] and 'Opening in 0s' not in st2['bBody'], (st2['bNext'],st2['bBr']))
    check('no page JS errors during stale-state scenarios', st2['errs']==[], st2['errs'])
    pg=getj('/v1/chromium/status').get('pages',[])
    leftover=[p for p in pg if p!=pid]
    check('all tab Chromium pages closed after Stop', len(leftover)==0, pg)
finally:
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as e: print('close app page err', e)
print('\nRESULT:', 'ALL PASSED' if not fails else ('FAILED: '+', '.join(fails)))
sys.exit(1 if fails else 0)
