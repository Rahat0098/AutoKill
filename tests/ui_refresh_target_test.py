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
TARGET='http://127.0.0.1:8799/smart'
LANDED='http://127.0.0.1:8799/landing'
now=int(time.time()*1000)
sess={'id':'sTarget','profileId':'default','userId':'demo','url':TARGET,'extraUrls':[],'status':'STOPPED','createdAt':now,'updatedAt':now,'lastHeartbeat':0,
 'config':{'tabCount':1,'refreshSec':3,'scrollSec':2,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':False,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[]},
 'tabs':[{'tabId':'tTarget1','sessionId':'sTarget','tabIndex':0,'url':LANDED,'targetUrl':TARGET,'status':'LOADED','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':now,
   'device':{'name':'Google Pixel 7'},'userAgent':'x','proxy':None,'proxyHost':None,'exitIp':None,'html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':200,'history':[TARGET,LANDED],'histIdx':1,'closed':False,'chrPageId':'fake_page','chrReadyAt':now}],
 'logs':[]}
state={'onboarding_complete':True,'user':{'uid':'demo','name':'T','email':'t@e.com'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},'sessions':[sess],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'P','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':''}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=rtarget#home'; true")
time.sleep(3.2)
stub="""(function(){const s=S.sessions.find(x=>x.id==='sTarget'); s.status='RUNNING';
window.__calls=[]; window.chrPost=function(path,obj){window.__calls.push({path:path,url:obj&&obj.url}); return Promise.resolve({j:{ok:true,httpStatus:200,finalUrl:obj&&obj.url},base:''});};
window.__res='pending'; chrRefreshTab(s,s.tabs[0]).then(r=>{window.__res=JSON.stringify({ok:r,calls:window.__calls,url:s.tabs[0].url,target:s.tabs[0].targetUrl,refresh:s.tabs[0].refreshCount,logs:s.logs.slice(-2)});}); return true;})()"""
ev(stub)
time.sleep(1.0)
raw=ev("window.__res")
print('refresh result:',raw)
d=json.loads(raw)
navs=[c['url'] for c in d['calls'] if c['path']=='/v1/chromium/navigate']
check('refresh navigates to configured target',navs==[TARGET],navs)
check('tab url updated to target',d['url']==TARGET,d['url'])
check('target preserved',d['target']==TARGET,d['target'])
check('log says target URL re-opened',any('target URL re-opened' in l.get('message','') for l in d['logs']),d['logs'])
# explicit manual navigation must update target
ev("(function(){const s=S.sessions.find(x=>x.id==='sTarget'); window.__apHandleNav('tTarget1','http://127.0.0.1:8799/newtarget'); return true;})()")
time.sleep(0.4)
d2=json.loads(ev("JSON.stringify((()=>{const t=S.sessions.find(x=>x.id==='sTarget').tabs[0];return {url:t.url,target:t.targetUrl};})())"))
check('manual link click updates target',d2['target']=='http://127.0.0.1:8799/newtarget',d2)
print('\nRESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
