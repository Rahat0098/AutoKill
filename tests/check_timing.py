import json, urllib.request, time
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); assert pid, r
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed: '+str(rr)+' :: '+js[:200])
    return rr.get('result')
now=int(time.time()*1000)
cfg={'tabCount':1,'refreshSec':6,'scrollSec':3,'browserMode':'MOBILE','desktopMode':False,'randomizeIntervals':False,'enableSpoofing':False,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[{'id':'w1','action':'SMART_SCROLL','target':'','value':'300','optional':False}]}
sess={'id':'sTiming','profileId':'default','userId':'demo','url':'http://example.com/','extraUrls':[],'status':'STOPPED','createdAt':now,'updatedAt':now,'lastHeartbeat':0,
 'config':cfg,'tabs':[{'tabId':'tTiming1','sessionId':'sTiming','tabIndex':0,'url':'http://example.com/','targetUrl':'http://example.com/','status':'LOADED','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':now,
   'device':{'name':'Google Pixel 7'},'userAgent':'x','proxy':None,'proxyHost':None,'exitIp':None,'html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':200,'history':['http://example.com/'],'histIdx':0,'closed':False,'chrPageId':'fake_page','chrReadyAt':now}],
 'logs':[]}
state={'onboarding_complete':True,'user':{'uid':'demo','name':'T','email':'t@e.com'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},'sessions':[sess],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'P','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':''}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=timing#home'; true")
time.sleep(3.2)
# stub chrPost: instant success, record timestamps
ev("""(function(){const s=S.sessions.find(x=>x.id==='sTiming'); s.status='RUNNING'; s._chrMode=true;
window.__ev=[]; const t0=Date.now(); window.__t0=t0;
window.chrPost=function(path,obj){
  const ts=Date.now()-t0;
  if(path==='/v1/chromium/navigate') window.__ev.push({k:'refresh',ts:ts});
  if(path==='/v1/chromium/action'){ const js=String((obj||{}).js||''); if(/scrollTo|scrollBy|scrollingElement/.test(js)) window.__ev.push({k:'scroll',ts:ts}); }
  return Promise.resolve({j:{ok:true,httpStatus:200,finalUrl:(obj&&obj.url)||'http://example.com/'},base:''});
};
const t=s.tabs[0]; t.status='LOADED'; t.chrPageId='fake_page'; t._schedActive=false;
armTabSchedule(s,t); return true;})()""")
time.sleep(20)
ev("(()=>{const s=S.sessions.find(x=>x.id==='sTiming'); resetTabSchedule(s,t=s.tabs[0]); return true;})()")
d=json.loads(ev("JSON.stringify(window.__ev)"))
print('events:',d)
ref=[e['ts'] for e in d if e['k']=='refresh']
scr=[e['ts'] for e in d if e['k']=='scroll']
print('refresh at ms:',ref)
print('scroll at ms:',scr)
print('refresh gaps:',[b-a for a,b in zip(ref,ref[1:])])
print('scroll gaps:',[b-a for a,b in zip(scr,scr[1:])])
early=[g for g in [b-a for a,b in zip(ref,ref[1:])] if g<5800]
print('EARLY REFRESH (<5800ms):',early if early else 'none')
post('/v1/chromium/close',{'pageId':pid})
