import json, urllib.request, time
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page', pid)
try:
    def E(js, quiet=True):
        rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
        if not rr.get('ok'):
            if not quiet: print('EVAL ERR', rr)
            return None
        return rr.get('result')
    sid='sess_recover'
    state={'onboarding_complete':True,'user':{'uid':'tester'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':3,'preferredProxyCountry':'NL','notifications':True},'vpn':{},
      'sessions':[{'id':sid,'profileId':'default','userId':'tester','url':'https://example.com/','extraUrls':[],'status':'STOPPED','createdAt':int(time.time()*1000),'updatedAt':int(time.time()*1000),'lastHeartbeat':0,
        'config':{'tabCount':1,'refreshSec':30,'scrollSec':3,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':True,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'120','optional':False}]},'tabs':[],'logs':[]}],
      'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':''}
    E("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); true")
    E("location.href='http://127.0.0.1:8787/?t=rec1#sessions'; true")
    time.sleep(3.2)
    E("(()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); view='monitor'; monitorId=s.id; render(); startEngine(s); return true;})()", False)
    pageId=None
    for i in range(25):
        time.sleep(1)
        raw=E("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); const t=s.tabs[0]||{}; return {pid:t.chrPageId||null,ticks:t.tickCount||0,turl:t.url||'',logs:s.logs.slice(-4).map(l=>l.label+': '+l.message)};})())", False)
        if not raw: continue
        d=json.loads(raw)
        if d['pid'] and d['ticks']>=1: pageId=d['pid']; break
    print('OPENED', pageId, d)
    assert pageId, 'page did not open'
    # force navigation to a connection-refused URL -> chrome-error page
    rr=post('/v1/chromium/navigate',{'pageId':pageId,'url':'http://127.0.0.1:1/'})
    print('forced nav:', rr)
    time.sleep(1.2)
    cur0=E("(async()=>{})()", False) # noop
    ev=post('/v1/chromium/action',{'pageId':pageId,'action':'eval','js':'location.href'})
    print('forced page href:', ev.get('result'))
    # wait for automated recovery tick
    recovered=False
    for i in range(12):
        time.sleep(1.5)
        raw=E("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); const t=s.tabs[0]||{}; return {turl:t.url||'',ticks:t.tickCount||0,logs:s.logs.slice(-8).map(l=>l.label+': '+l.message)};})())", False)
        if not raw: continue
        d2=json.loads(raw)
        cur=post('/v1/chromium/action',{'pageId':pageId,'action':'eval','js':'location.href'}).get('result')
        print('T+%.1f'%((i+1)*1.5), 'href=',cur, 't.url=',d2['turl'], 'lastlog=', d2['logs'][-1] if d2['logs'] else '')
        if cur and str(cur).startswith('https://example.com') and any('Recover:' in l for l in d2['logs']):
            recovered=True; break
    print('RECOVERED', recovered)
    print('LOGS:', json.dumps(d2['logs'], ensure_ascii=False))
    E("(()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); s.status='STOPPED'; stopEngine(s); return true;})()", False)
    assert recovered, 'error page was not recovered'
    print('RECOVER TEST PASSED')
finally:
    post('/v1/chromium/close',{'pageId':pid})
