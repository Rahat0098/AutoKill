import json, urllib.request, time
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); assert pid
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError(str(rr))
    return rr.get('result')
fails=[]
def check(name,cond,detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+(' — '+str(detail) if detail else ''))
    if not cond: fails.append(name)
now=int(time.time()*1000)
sess={'id':'sChk','profileId':'default','userId':'t','url':'http://example.com/','extraUrls':[],'status':'STOPPED','createdAt':now,'updatedAt':now,'lastHeartbeat':0,
 'config':{'tabCount':1,'refreshSec':30,'scrollSec':10,'browserMode':'MOBILE','desktopMode':False,'enableSpoofing':False,'enableProxy':False,'autoClick':False,'autoPauseLowMemory':True,'customJs':'','customJsAutoReload':False,'workflow':[]},
 'tabs':[{'tabId':'tChk','sessionId':'sChk','tabIndex':0,'url':'http://example.com/','targetUrl':'http://example.com/','status':'IDLE','refreshCount':0,'scrollCount':0,'tickCount':0,'stepIdx':0,'lastRefresh':0,'startedAt':now,'device':{'name':'D'},'userAgent':'x','proxy':None,'proxyHost':None,'exitIp':None,'html':None,'direct':False,'error':'','chrError':'','chrErrorText':'','httpStatus':0,'history':['http://example.com/'],'histIdx':0,'closed':False}],
 'logs':[{'ts':now,'label':'Proxy','message':'✅ 3 proxies ready'},{'ts':now,'label':'Tab','message':'Tab 1: page loaded'}]}
state={'onboarding_complete':True,'user':{'uid':'t','name':'T','email':'t@e.com'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},'sessions':[sess],'schedules':[],'servers':[],'proxies':[],'profiles':[],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':'','webshareLast':'✅ 5 proxies from Webshare'}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=chk#proxies'; true")
time.sleep(3.2)
d=json.loads(ev("JSON.stringify((()=>{const m=document.getElementById('main'); const wr=document.getElementById('ws-result'); return {ws:wr?wr.innerHTML:'', wsTxt:wr?wr.textContent:'', svg:wr?wr.querySelectorAll('svg.lucide-check').length:0};})())"))
check('Webshare result shows Lucide check icon, no ✅ text', d['svg']>=1 and '✅' not in d['wsTxt'], d)
ev("(()=>{monitorId='sChk'; activeTabId='tChk'; view='monitor'; render(); return true;})()")
time.sleep(0.6)
d2=json.loads(ev("JSON.stringify((()=>{const lg=document.getElementById('activity-log'); return {html:lg?lg.innerHTML:'', txt:lg?lg.innerText:''};})())"))
check('activity log renders ✅ as Lucide check SVG', ('✅' not in d2['txt']) and ('lucide-check' in d2['html']), {'checkSvg':'lucide-check' in d2['html'], 'hasEmoji':'✅' in d2['txt']})
print('\nRESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
