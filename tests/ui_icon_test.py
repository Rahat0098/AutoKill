import json, urllib.request, time, re
B='http://127.0.0.1:8787'
def post(path,obj,timeout=150):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); assert pid, r
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed: '+str(rr))
    return rr.get('result')
fails=[]
def check(name,cond,detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+(' — '+str(detail) if detail else ''))
    if not cond: fails.append(name)
EMO=re.compile(r'[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\u2705\u274C\u26A0\u26D4\u23F8\u23F3\u25B6\u2191\u2193]')
now=int(time.time()*1000)
# gate
ev("localStorage.clear(); localStorage.setItem('autopilot_clone_v1', JSON.stringify({onboarding_complete:false,user:null,settings:{theme:'dark'},vpn:{},sessions:[],schedules:[],servers:[],proxies:[],profiles:[],myProxies:[]})); true")
ev("location.href='http://127.0.0.1:8787/?t=icons#home'; true")
time.sleep(3.2)
def view_state(v):
    return json.loads(ev(f"JSON.stringify((()=>{{view='{v}'; render(); const m=document.getElementById('main'); return {{body:m.innerText, svgs:m.querySelectorAll('svg.lucide').length, errs:(window.__errs||[]).slice()}};}})())"))
ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")
for v in ['gate','login']:
    d=view_state(v)
    emo=[m.group(0) for m in EMO.finditer(d['body'])]
    check(v+': renders Lucide SVGs and no emoji icons', d['svgs']>0 and not emo and d['errs']==[], {'svgs':d['svgs'],'emoji':emo,'errs':d['errs']})
# logged-in state for the remaining views
state={'onboarding_complete':True,'user':{'uid':'t','name':'T','email':'t@e.com'},'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'P','status':'running'}],'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[{'name':'X','protocol':'socks5','host':'1.2.3.4','port':1080,'username':'u','password':'p','country':'US','exitIp':'1.2.3.4','latencyMs':10,'detectState':'detected','detectSnippet':'proxy'}],'pdUrl':'', 'pdLast':{'detected':1,'clean':2,'blocked':3,'error':4,'url':'http://x'}, '_pxBackup':{'ts':now,'list':[]}}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=icons2#home'; true")
time.sleep(3.2)
ev("window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); true")
for v in ['home','profiles','tests','proxies','profile','devices','vpn','schedules','editor']:
    d=view_state(v)
    emo=[m.group(0) for m in EMO.finditer(d['body'])]
    check(v+': renders Lucide SVGs and no emoji icons', d['svgs']>0 and not emo and d['errs']==[], {'svgs':d['svgs'],'emoji':emo,'errs':d['errs']})
print('\nRESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
