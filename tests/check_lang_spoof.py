import json, urllib.request
B='http://127.0.0.1:8787'
def post(path,obj,timeout=120):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8791/200','viewport':{'w':412,'h':900},
  'fingerprint':{'lang':'en-US','timezone':'America/New_York','seed':5,'model':'Pixel 7','os':'Android 13','chrome':'120.0','dpr':2.6,'mobile':True,
                 'w':412,'h':915,'platform':'Linux armv8l','vendor':'Google Inc.','cores':8,'memory':8,'touch':5,'colorDepth':24}})
pid=r.get('pageId'); print('page',pid); assert pid,r
def ev(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError(str(rr))
    return rr.get('result')
d=json.loads(ev("JSON.stringify({lang:navigator.language, langs:navigator.languages, intl:Intl.DateTimeFormat().resolvedOptions().locale, tz:Intl.DateTimeFormat().resolvedOptions().timeZone, ds:new Date(1234567890123).toLocaleString(), dsbn:new Date(1234567890123).toLocaleDateString(), num:(1234.5).toLocaleString(), nf:Intl.NumberFormat().resolvedOptions().locale, cmp:'a'.localeCompare('b')})"))
print(json.dumps(d, ensure_ascii=False))
fails=[]
if d['lang']!='en-US': fails.append('navigator.language')
if d['intl']!='en-US': fails.append('Intl locale')
if d['nf']!='en-US': fails.append('NumberFormat locale')
if d['tz']!='America/New_York': fails.append('timezone')
if any(ord(ch)>0x900 for ch in d['ds']): fails.append('Date toLocaleString non-latin')
if any(ord(ch)>0x900 for ch in d['num']): fails.append('Number toLocaleString non-latin')
print('RESULT:', 'FAILED: '+', '.join(fails) if fails else 'ALL PASSED')
post('/v1/chromium/close',{'pageId':pid})
