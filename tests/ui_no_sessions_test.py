import json, urllib.request, time
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page', pid)
assert pid, r
def E(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed: '+str(rr))
    return rr.get('result')
try:
    now=int(time.time()*1000)
    sess=[]
    names=['s0','s1','s2','s3','s4','s5']
    for i,nm in enumerate(names):
        sess.append({'id':nm,'profileId':'default','userId':'tester','url':f'https://example.com/?s={nm}','extraUrls':[],'status':'STOPPED','createdAt':now-i*1000,'updatedAt':now-i*1000,'lastHeartbeat':0,
          'config':{'tabCount':1,'refreshSec':30,'scrollSec':8,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':False,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'300','optional':False}]},
          'tabs':[],'logs':[{'ts':now, 'label':'Info','message':'Session created'}]})
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':8,'preferredProxyCountry':'GB','notifications':True},
      'vpn':{'mode':'Auto','country':'GB','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''},
      'sessions':sess,'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':''}
    E("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    E("location.href='http://127.0.0.1:8787/?t=ns1#home'; true")
    time.sleep(3.4)
    d=json.loads(E("JSON.stringify({view, head:document.querySelector('#main h2')?.innerText||'', cards:document.querySelectorAll('#main [data-act=\\\"open-monitor\\\"]').length, nav:[...document.querySelectorAll('#tabbar button')].map(b=>b.dataset.nav), hasFind:document.body.innerText.includes('Find & Manage'), hash:location.hash})"))
    print('HOME:', d); assert d['view']=='home' and d['head']=='Home' and d['cards']==6 and 'sessions' not in d['nav'] and not d['hasFind'], d
    # editor back -> home
    E("document.querySelector('[data-act=\\\"new-session\\\"]').click(); true"); time.sleep(0.3)
    assert E('view')=='editor', E('view')
    E("document.querySelector('#main header.top [data-act=\\\"goto\\\"]').click(); true"); time.sleep(0.3)
    print('after editor back:', E('JSON.stringify({view, head:document.querySelector(\'#main h2\')?.innerText})'))
    assert E('view')=='home'
    # monitor back -> home
    E("document.querySelector('#main [data-act=\\\"open-monitor\\\"][data-id=\\\"s0\\\"]').click(); true"); time.sleep(0.3)
    assert E('view')=='monitor'
    E("document.querySelector('#main header.top [data-act=\\\"goto\\\"]').click(); true"); time.sleep(0.3)
    print('after monitor back:', E('JSON.stringify({view, head:document.querySelector(\'#main h2\')?.innerText})'))
    assert E('view')=='home'
    # legacy hash #sessions -> home
    E("location.hash='#sessions'; true"); time.sleep(0.4)
    print('#sessions ->', E('JSON.stringify({view, head:document.querySelector(\'#main h2\')?.innerText})'))
    assert E('view')=='home'
    E("location.href='http://127.0.0.1:8787/?t=ns2#sessions'; true"); time.sleep(3.4)
    d=json.loads(E("JSON.stringify({view, head:document.querySelector('#main h2')?.innerText||'', hasFind:document.body.innerText.includes('Find & Manage')})"))
    print('reload #sessions:', d); assert d['view']=='home' and d['head']=='Home' and not d['hasFind'], d
    # Start automation from home -> monitor -> start
    E("document.querySelector('#main [data-act=\\\"open-monitor\\\"][data-id=\\\"s0\\\"]').click(); true"); time.sleep(0.3)
    E("document.querySelector('#main [data-act=\\\"start-session\\\"]').click(); true")
    opened=None
    for i in range(28):
        time.sleep(1)
        raw=E("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='s0'); const t=s.tabs[0]||{}; return {view, st:s.status, pid:t.chrPageId||null, ticks:t.tickCount||0, logs:s.logs.slice(-3).map(l=>l.label+': '+l.message)};})())")
        d=json.loads(raw); opened=d
        if d['pid'] and d['ticks']>=1: break
    print('AUTOMATION:', opened); assert opened['pid'] and opened['ticks']>=1 and opened['st']=='RUNNING'
    # tabdetail -> fullscreen -> exit -> back to monitor
    E("document.querySelector('#main [data-act=\\\"pick-tab\\\"]').click(); true"); time.sleep(0.4)
    assert E('view')=='tabdetail', E('view')
    E("document.querySelector('#main [data-act=\\\"fs-open\\\"]').click(); true"); time.sleep(1.2)
    fs=json.loads(E("JSON.stringify({view, ov:!document.getElementById('fs-overlay').classList.contains('hidden'), img:(()=>{const im=document.getElementById('chr-fs-img');return im?{w:im.naturalWidth,h:im.naturalHeight}:null})()})"))
    print('FS OPEN:', fs); assert fs['ov'] and fs['view']=='tabdetail'
    E("document.querySelector('#fs-overlay [data-act=\\\"fs-close\\\"]').click(); true"); time.sleep(0.3)
    assert json.loads(E("JSON.stringify({ov:!document.getElementById('fs-overlay').classList.contains('hidden')})"))['ov']==False
    E("document.querySelector('#main header.top [data-act=\\\"goto-monitor\\\"]').click(); true"); time.sleep(0.3)
    assert E('view')=='monitor'
    # Stop automation, then back -> Home (never Sessions)
    E("document.querySelector('#main [data-act=\\\"stop-session\\\"]').click(); true"); time.sleep(0.8)
    d=json.loads(E("JSON.stringify({view, st:S.sessions.find(x=>x.id==='s0').status, head:document.querySelector('#main h2')?.innerText||''})"))
    print('AFTER STOP:', d); assert d['view']=='monitor' and d['st']=='STOPPED' and d['head']=='Live Monitor'
    E("document.querySelector('#main header.top [data-act=\\\"goto\\\"]').click(); true"); time.sleep(0.4)
    d=json.loads(E("JSON.stringify({view, head:document.querySelector('#main h2')?.innerText||'', cards:document.querySelectorAll('#main [data-act=\\\"open-monitor\\\"]').length, hasFind:document.body.innerText.includes('Find & Manage')})"))
    print('EXIT AFTER STOP ->', d); assert d['view']=='home' and d['head']=='Home' and d['cards']==6 and not d['hasFind'], d
    # close the only tab from tab detail -> lands Home
    E("document.querySelector('#main [data-act=\\\"open-monitor\\\"][data-id=\\\"s0\\\"]').click(); true"); time.sleep(0.3)
    E("document.querySelector('#main [data-act=\\\"pick-tab\\\"]').click(); true"); time.sleep(0.3)
    E("(()=>{const t=S.sessions.find(x=>x.id==='s0').tabs[0]; document.querySelector('#main [data-act=\\\"close-tab\\\"][data-id=\\\"'+t.tabId+'\\\"]').click(); return true;})()"); time.sleep(0.5)
    d=json.loads(E("JSON.stringify({view, head:document.querySelector('#main h2')?.innerText||'', n:S.sessions.find(x=>x.id==='s0').tabs.length})"))
    print('CLOSE LAST TAB ->', d); assert d['view']=='home' and d['head']=='Home' and d['n']==0, d
    print('NO-SESSIONS UI TEST PASSED')
finally:
    try: E("(()=>{const s=S.sessions?.find(x=>x.id==='s0'); if(s){ stopEngine(s,false); } return true;})()")
    except Exception as ex: print('cleanup:', ex)
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as ex: print('close app page:', ex)
