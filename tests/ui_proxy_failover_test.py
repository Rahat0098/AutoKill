import json, urllib.request, time
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page',pid); assert pid,r
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed: '+str(rr)+' :: '+js[:200])
    return rr.get('result')
fails=[]
def check(name,cond,detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+(' — '+str(detail) if detail else ''))
    if not cond: fails.append(name)
def wait_bool(expr, timeout=45, step=0.5):
    t0=time.time()
    while time.time()-t0<timeout:
        try:
            if ev('JSON.stringify(!!('+expr+'))')=='true': return True
        except Exception: pass
        time.sleep(step)
    return False
now=int(time.time()*1000)
DEAD={'name':'Dead proxy','protocol':'socks5','host':'127.0.0.1','port':9,'username':'','password':'','country':'US','enabled':True}
GOOD={'name':'Good proxy','protocol':'socks5','host':'127.0.0.1','port':18099,'username':'tuser','password':'tpass','country':'NL','enabled':True}
cfg={'tabCount':1,'refreshSec':120,'scrollSec':60,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':False,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'300','optional':False}]}
tab={'tabId':'tFail1','sessionId':'sFail','tabIndex':0,'url':'http://ok-proxy.test/','targetUrl':'http://ok-proxy.test/','status':'IDLE','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':now,
 'device':{'name':'Google Pixel 7','w':412,'h':915,'ua':'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'},'userAgent':'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
 'proxyHost':'127.0.0.1:9','proxyCountry':'US','proxy':{'protocol':'socks5','host':'127.0.0.1','port':9,'username':'','password':'','name':'Dead proxy'},
 'exitIp':'127.0.0.1','html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':0,'history':['http://ok-proxy.test/'],'histIdx':0,'closed':False}
sess={'id':'sFail','profileId':'default','userId':'demo','url':'http://ok-proxy.test/','extraUrls':[],'status':'STOPPED','createdAt':now,'updatedAt':now,'lastHeartbeat':0,
 'config':cfg,'tabs':[tab],'logs':[]}
state={'onboarding_complete':True,'user':{'uid':'demo','name':'T','email':'t@e.com'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},'sessions':[sess],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'P','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[DEAD,GOOD],'pdUrl':''}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=failover#home'; true")
time.sleep(3.2)
ev("(()=>{monitorId='sFail'; activeTabId='tFail1'; view='monitor'; render(); return true;})()")
time.sleep(0.5)
ev("(()=>{const b=document.querySelector('#main [data-act=\"start-session\"][data-id=\"sFail\"]'); if(b){b.click(); return true;} return false;})()")
ok=wait_bool("(()=>{const s=S.sessions.find(x=>x.id==='sFail'); const t=s.tabs[0]; return t.proxyHost==='127.0.0.1:18099' && t.status==='LOADED';})()", 60, 0.5)
d=json.loads(ev("JSON.stringify((()=>{const s=S.sessions.find(x=>x.id==='sFail'); const t=s.tabs[0]; return {host:t.proxyHost,status:t.status,http:t.httpStatus,err:t.chrError||'',rot:t._autoRotateCount||0,logs:s.logs.map(l=>l.label+': '+l.message).slice(-10),dead:S.myProxies.find(p=>p.port===9),good:S.myProxies.find(p=>p.port===18099),url:t.url};})())"))
print('state:',json.dumps({k:d[k] for k in ['host','status','http','err','rot','url']}))
check('dead proxy fails over to good proxy and page loads', ok and d['host']=='127.0.0.1:18099' and d['status']=='LOADED' and d['http']==200, (d['host'],d['status'],d['http']))
check('failover logged', any('switched to' in l for l in d['logs']), d['logs'])
check('dead proxy marked failed in vault', bool(d['dead'] and d['dead'].get('testedError')), d['dead'])
check('working proxy untouched', bool(d['good'] and not d['good'].get('testedError')), d['good'])
# stop session
ev("(()=>{const b=document.querySelector('#main [data-act=\"stop-session\"]'); if(b){b.click(); return true;} return false;})()")
time.sleep(1)
print('\nRESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
