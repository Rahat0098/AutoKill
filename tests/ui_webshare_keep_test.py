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
# test-only identities
old={'name':'Working old','protocol':'socks5','host':'45.38.107.97','port':6014,'username':'olduser','password':'oldpassTEST','country':'US','exitIp':'45.38.107.97','latencyMs':100,'detectState':'clean'}
new={'host':'45.38.107.97','port':6014,'username':'newuser','password':'newpassTEST','country':'US'}
state={'onboarding_complete':True,'user':{'uid':'t','name':'T','email':'t@e.com'},
 'settings':{'theme':'dark','defaultTabs':1,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'','notifications':True},
 'vpn':{'mode':'Off','country':'','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':False,'server':None,'customWg':''},
 'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'P','status':'running'}],
 'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[old],'_pxBackup':{'ts':int(time.time()*1000),'list':[dict(old)]},
 'webshareToken':'TEST_TOKEN','pdUrl':''}
ev("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
ev("location.href='http://127.0.0.1:8787/?t=wskeep#proxies'; true")
time.sleep(3.2)
# mock Webshare API + probe (test-only)
mock="""(function(){const of=window.fetch.bind(window);
window.fetch=function(u,o){const s=String(u&&u.url||u||'');
 if(s.indexOf('/v1/proxies/webshare')>=0) return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({ok:true,list:[NEWPROXY]})});
 if(s.indexOf('/v1/proxies/probe')>=0) return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve([])});
 return of(u,o);};
window.__fetchMocked=true; true})()""".replace('NEWPROXY',json.dumps(new))
ev(mock)
check('fetch mock installed',ev('!!window.__fetchMocked'))
# set token field and click Fetch
ev("(function(){const e=document.querySelector('#ws-token'); if(e)e.value='TEST_TOKEN'; return true;})()")
ev("(function(){document.querySelector('[data-act=\"ws-fetch\"]').click(); return true;})()")
time.sleep(3.0)
d=json.loads(ev("JSON.stringify({list:S.myProxies.map(p=>({name:p.name,host:p.host,port:p.port,u:p.username,pw:p.password,ip:p.exitIp,det:p.detectState,ws:p.wsId})), last:S.webshareLast})"))
print('after fetch:',json.dumps(d))
check('old working login retained',any(p['host']=='45.38.107.97' and p['u']=='olduser' and p['ip']=='45.38.107.97' and p['det']=='clean' for p in d['list']),d['list'])
check('new login added separately',any(p['host']=='45.38.107.97' and p['u']=='newuser' for p in d['list']),d['list'])
check('no credentials overwritten',len([p for p in d['list'] if p['host']=='45.38.107.97'])==2,d['list'])
# Now simulate the old entry being gone; restore from backup with same IP/different login present
ev("JSON.stringify((()=>{S.myProxies=S.myProxies.filter(p=>p.username!=='olduser'); save(); render(); return S.myProxies.length;})())")
time.sleep(0.4)
ev("(function(){document.querySelector('[data-act=\"px-restore\"]').click(); return true;})()")
time.sleep(0.6)
d2=json.loads(ev("JSON.stringify({list:S.myProxies.map(p=>({name:p.name,host:p.host,port:p.port,u:p.username,pw:p.password,ip:p.exitIp,det:p.detectState})), last:S.webshareLast})"))
print('after restore:',json.dumps(d2))
check('backup restores working login at same IP',any(p['u']=='olduser' and p['ip']=='45.38.107.97' and p['det']=='clean' and 'restored' in p['name'] for p in d2['list']),d2['list'])
check('current new login not removed',any(p['u']=='newuser' for p in d2['list']),d2['list'])
print('\nRESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
