import json, urllib.request, time, os
B='http://127.0.0.1:8787'
U=os.environ['PXU']; P=os.environ['PXP']
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page', pid)
if not pid: print(r); raise SystemExit(1)
try:
    def E(js, quiet=True):
        rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
        if not rr.get('ok'):
            if not quiet: print('EVAL ERR', rr)
            return None
        return rr.get('result')
    URL='https://asiafilm.org/4/f34b94cbea5bda5d9dc3c350c51d87f8'
    sid='sess_auto_check'
    state={
      'onboarding_complete':True,'user':{'uid':'tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':4,'defaultRefreshSec':30,'defaultScrollSec':8,'preferredProxyCountry':'GB','notifications':True},
      'vpn':{'mode':'Auto','country':'GB','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''},
      'sessions':[{'id':sid,'profileId':'default','userId':'tester','url':URL,'extraUrls':[],'status':'STOPPED','createdAt':int(time.time()*1000),'updatedAt':int(time.time()*1000),'lastHeartbeat':0,
        'config':{'tabCount':4,'refreshSec':30,'scrollSec':8,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':True,'enableProxy':True,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,
          'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'600','optional':False}]},'tabs':[],'logs':[]}],
      'schedules':[],'servers':[],'proxies':[],
      'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],
      'myProxies':[{'name':'GB Webshare','protocol':'socks5','host':'45.38.107.97','port':6014,'username':U,'password':P,'enabled':True,'exitIp':'45.38.107.97','country':'GB'}],
      'pdUrl':'','pdLast':None
    }
    E("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); true")
    E("location.href='http://127.0.0.1:8787/?t=auto1#sessions'; true")
    time.sleep(3.2)
    print('loaded:', E("JSON.stringify({n:S.sessions.length, px:S.myProxies.length, view})", False))
    print('start:', E("(()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); view='monitor'; monitorId=s.id; activeTabId=null; render(); startEngine(s); return 'started';})()", False))
    last=None
    t0=time.time()
    for i in range(26):
        time.sleep(3)
        raw=E("""JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='"""+sid+"""'); const t=s.tabs[2]||s.tabs[0]||{}; const t4=s.tabs[3]||{};
          return {status:s.status, chrMode:s._chrMode, uptime:Math.round((Date.now()-"""+str(int(t0*1000))+""")/1000),
            tabs:s.tabs.map(x=>({tab:x.tabIndex+1, pid:!!x.chrPageId, st:x.status, ticks:x.tickCount, scrolls:x.scrollCount, px:x.proxyHost, exit:x.exitIp, dev:x.device&&x.device.name, err:x.error||'', blk:!!x.proxyBlocked, label:x.nextLabel||''})),
            host3:(()=>{try{return new URL(t.url).host}catch{return t.url}})(), host4:(()=>{try{return new URL(t4.url).host}catch{return t4.url}})(),
            logs:s.logs.slice(-12).map(l=>l.label+': '+l.message),
            fs:(()=>{const o=document.getElementById('fs-overlay'); return o&&!o.classList.contains('hidden')})()
          };})())""", False)
        if not raw: continue
        last=json.loads(raw)
        print('T+%ds'%last['uptime'], json.dumps({k:last[k] for k in ('status','chrMode','tabs')}, ensure_ascii=False))
        if last['status']!='RUNNING': break
    print('FINAL LOGS:')
    for l in (last or {}).get('logs',[]): print('  ', l)
    # page-level state for each tab
    print('PAGE STATES:')
    tids=E("JSON.stringify(S.sessions.find(x=>x.id==='"+sid+"').tabs.map(t=>t.chrPageId))", False)
    try: pids=json.loads(tids or '[]')
    except: pids=[]
    for k,pid2 in enumerate(pids):
        if not pid2: print(' tab',k+1,'NO PAGE'); continue
        rr=post('/v1/chromium/action',{'pageId':pid2,'action':'eval','js':"JSON.stringify({url:location.href,title:document.title,ready:document.readyState,textLen:(document.body&&document.body.innerText||'').length,text:(document.body&&document.body.innerText||'').replace(/\\s+/g,' ').slice(0,160)})"})
        print(' tab',k+1, str(rr.get('result'))[:500])
        try:
            shot=urllib.request.urlopen(B+'/v1/chromium/screenshot?pageId='+pid2,timeout=30).read()
            print('      shot bytes', len(shot))
        except Exception as e: print('      shot err', e)
    # fullscreen live view check via UI
    E("(()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); const tb=s.tabs.find(x=>x.chrPageId)||s.tabs[0]; view='monitor'; monitorId=s.id; activeTabId=tb.tabId; view='tabdetail'; render(); document.querySelector('[data-act=\"fs-open\"]')?.click(); return true;})()", False)
    time.sleep(2.2)
    fs1=E("JSON.stringify({fs:(()=>{const o=document.getElementById('fs-overlay');return !!o&&!o.classList.contains('hidden')})(), head:document.querySelector('#fs-overlay .fs-head')?.innerText?.replace(/\\n+/g,' | ')||'', img:(()=>{const im=document.getElementById('chr-fs-img');return im?{src:im.src,nw:im.naturalWidth,nh:im.naturalHeight,hidden:im.classList.contains('hidden')}:null})(), note:document.getElementById('chr-note')?.innerText||''})", False)
    print('FS VIEW:', fs1)
    # switch next tab via UI and re-check
    E("document.querySelector('#fs-overlay [data-act=\"fs-next\"]')?.click(); true", False)
    time.sleep(2.2)
    fs2=E("JSON.stringify({head:document.querySelector('#fs-overlay .fs-head')?.innerText?.replace(/\\n+/g,' | ')||'', img:(()=>{const im=document.getElementById('chr-fs-img');return im?{src:im.src,nw:im.naturalWidth,nh:im.naturalHeight,hidden:im.classList.contains('hidden')}:null})()})", False)
    print('FS NEXT:', fs2)
    # wait 8 more seconds, final ticks
    time.sleep(8)
    final=E("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); return {status:s.status, tabs:s.tabs.map(x=>({tab:x.tabIndex+1, ticks:x.tickCount, scrolls:x.scrollCount, st:x.status, pid:!!x.chrPageId, url:x.url.slice(0,100)})), logs:s.logs.slice(-8).map(l=>l.label+': '+l.message)};})())", False)
    print('AFTER 8s:', final)
    # stop engine & close tabs via app
    E("(()=>{const s=S.sessions.find(x=>x.id==='"+sid+"'); s.status='STOPPED'; stopEngine(s); return true;})()", False)
    time.sleep(1)
finally:
    post('/v1/chromium/close',{'pageId':pid})
