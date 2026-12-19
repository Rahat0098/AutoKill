import json, urllib.request, time, sys
B='http://127.0.0.1:8787'
def post(path,obj,timeout=120):
    req=urllib.request.Request(B+path,data=json.dumps(obj).encode(),headers={'Content-Type':'application/json'})
    return json.loads(urllib.request.urlopen(req,timeout=timeout).read())
r=post('/v1/chromium/open',{'url':'http://127.0.0.1:8787/','viewport':{'w':412,'h':900}})
pid=r.get('pageId'); print('app page', pid); assert pid
def E(js):
    rr=post('/v1/chromium/action',{'pageId':pid,'action':'eval','js':js})
    if not rr.get('ok'): raise RuntimeError('eval failed '+str(rr))
    return rr.get('result')
def wait(sec): time.sleep(sec)
fails=[]
def check(name, cond, detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+(' — '+str(detail) if detail else ''))
    if not cond: fails.append(name)
try:
    state={'onboarding_complete':True,'user':{'uid':'tester','name':'Tester','email':'t@example.com'},
      'settings':{'theme':'dark','defaultTabs':2,'defaultRefreshSec':30,'defaultScrollSec':10,'preferredProxyCountry':'NL','notifications':True},
      'sessions':[],'schedules':[],'servers':[],'proxies':[],'profiles':[{'id':'default','name':'QA-Profile-01','status':'running'}],
      'activeProfileId':'default','profileProxies':{},'tests':[],'myProxies':[],'pdUrl':'','_schema':2,
      'vpn':{'mode':'Auto','country':'NL','status':'Off','maxLatencyMs':300,'autoFailover':True,'autoConnect':True,'server':None,'customWg':''}}
    E("localStorage.setItem('autopilot_clone_v1', "+json.dumps(json.dumps(state))+"); localStorage.removeItem('autopilot_clone_token'); true")
    E("location.href='http://127.0.0.1:8787/?t=ui1#home'; true")
    wait(3.4)
    E("document.querySelector('#main [data-act=\"new-session\"]').click(); true"); wait(0.4)
    info=json.loads(E("""JSON.stringify((()=>{
      const step=document.querySelector('.tabs-stepper');
      const btns=step?[...step.querySelectorAll('button')].map(b=>({t:b.textContent.trim(),a:b.dataset.act||''})):[];
      const sel=id=>{const s=document.getElementById(id); const g=s&&s.nextElementSibling; return {val:s?s.value:null,opts:s?[...s.options].map(o=>o.textContent):[],selText:s&&s.selectedOptions[0]?s.selectedOptions[0].textContent:null,glide:!!(g&&g.classList.contains('glide-select')),label:g&&g.querySelector('.glide-select__label')?g.querySelector('.glide-select__label').textContent:null};};
      return {btns, hasAdd:!!document.querySelector('[data-act="add-tab"]'), refresh:sel('f-refresh'), scroll:sel('f-scroll'),
        hasRandomize:!!document.getElementById('f-randomizeIntervals'), stepperClass:step?step.className:''};
    })())"""))
    print('editor:', json.dumps(info, ensure_ascii=False))
    check('only two tab buttons in Tabs & Timing', [b['a'] for b in info['btns']]==['tabs-minus','tabs-plus'] and len(info['btns'])==2, info['btns'])
    check('Add Tab button removed from editor', info['hasAdd'] is False)
    check('tabs stepper uses custom styling', info['stepperClass']=='tabs-stepper', info['stepperClass'])
    check('refresh preset options 10s..120s', info['refresh']['opts']==[f'{x}s' for x in [10,15,20,30,45,60,90,120]], info['refresh']['opts'])
    check('scroll preset options 5s..60s', info['scroll']['opts']==[f'{x}s' for x in [5,10,15,20,30,45,60]], info['scroll']['opts'])
    check('defaults 30s refresh / 10s scroll', info['refresh']['val']=='30' and info['scroll']['val']=='10' and info['refresh']['label']=='30s' and info['scroll']['label']=='10s', (info['refresh']['val'],info['scroll']['val'],info['refresh']['label'],info['scroll']['label']))
    check('randomize intervals toggle removed', info['hasRandomize'] is False)
    # plus/minus
    tcount=json.loads(E("""JSON.stringify((()=>{const n=document.getElementById('tabcount');
      document.querySelector('[data-act="tabs-plus"]').click(); document.querySelector('[data-act="tabs-plus"]').click(); const a=n.textContent;
      document.querySelector('[data-act="tabs-minus"]').click(); const b=n.textContent;
      document.querySelector('[data-act="tabs-minus"]').click(); document.querySelector('[data-act="tabs-minus"]').click(); document.querySelector('[data-act="tabs-minus"]').click(); const c=n.textContent;
      document.querySelector('[data-act="tabs-plus"]').click(); document.querySelector('[data-act="tabs-plus"]').click();
      return {afterPlus:a, afterMinus:b, floor:c, final:n.textContent};})())"""))
    print('stepper:', tcount)
    check('tabs plus/minus counts with min 1', tcount=={'afterPlus':'4','afterMinus':'3','floor':'1','final':'3'}, tcount)
    # pick GlideSelect options via UI: refresh 45s, scroll 15s
    E("document.getElementById('f-url').value='http://127.0.0.1:8787/__timing_fixture.html'; true")
    E("""(()=>{const g=document.getElementById('f-refresh').nextElementSibling; g.querySelector('.glide-select__trigger').click(); return true})()""")
    wait(0.35)
    pick1=json.loads(E("""JSON.stringify((()=>{const g=document.getElementById('f-refresh').nextElementSibling; const open=g.querySelector('.glide-select__menu').dataset.state;
      const row=[...g.querySelectorAll('.glide-select__option')].find(r=>r.textContent.trim()==='45s'); row.click(); return {openBefore:open, val:document.getElementById('f-refresh').value, label:g.querySelector('.glide-select__label').textContent};})())"""))
    print('pick refresh:', pick1)
    check('GlideSelect pick sets refresh 45s', pick1['val']=='45' and pick1['label']=='45s', pick1)
    E("""(()=>{const g=document.getElementById('f-scroll').nextElementSibling; g.querySelector('.glide-select__trigger').click(); return true})()""")
    wait(0.35)
    pick2=json.loads(E("""JSON.stringify((()=>{const g=document.getElementById('f-scroll').nextElementSibling; const open=g.querySelector('.glide-select__menu').dataset.state;
      const row=[...g.querySelectorAll('.glide-select__option')].find(r=>r.textContent.trim()==='15s'); row.click(); return {openBefore:open, val:document.getElementById('f-scroll').value, label:g.querySelector('.glide-select__label').textContent};})())"""))
    print('pick scroll:', pick2)
    check('GlideSelect pick sets scroll 15s', pick2['val']=='15' and pick2['label']=='15s', pick2)
    # save
    E("document.querySelector('[data-act=\"save-session\"]').click(); true"); wait(0.8)
    cfg=json.loads(E("JSON.stringify(S.sessions[0]&&S.sessions[0].config)"))
    print('saved cfg:', json.dumps(cfg))
    check('saved config tabCount 3 / refresh 45 / scroll 15', cfg.get('tabCount')==3 and cfg.get('refreshSec')==45 and cfg.get('scrollSec')==15 and cfg.get('randomizeIntervals') is False, cfg)
    # edit again and verify selected values/labels
    E("view='home'; render(); true"); wait(0.4)
    ed=json.loads(E("""JSON.stringify((()=>{const btn=document.querySelector('#main [data-act="edit-session"]'); if(!btn) return {err:'no edit btn'}; btn.click(); return {ok:1};})())"""))
    wait(0.5)
    re=json.loads(E("""JSON.stringify((()=>{const sel=id=>{const s=document.getElementById(id); const g=s&&s.nextElementSibling; return {val:s?s.value:null, opts:s?[...s.options].map(o=>o.value):[], label:g&&g.querySelector('.glide-select__label')?g.querySelector('.glide-select__label').textContent:null};};
      return {count:document.getElementById('tabcount')?.textContent, refresh:sel('f-refresh'), scroll:sel('f-scroll')};})())"""))
    print('reopen editor:', re)
    check('reopened editor shows saved 45s/15s and 3 tabs', re['count']=='3' and re['refresh']['val']=='45' and re['refresh']['label']=='45s' and re['scroll']['val']=='15' and re['scroll']['label']=='15s', re)
    # schedules view selects
    E("view='schedules'; render(); true"); wait(0.5)
    sc=json.loads(E("""JSON.stringify((()=>{const s=id=>{const e=document.getElementById(id); const g=e&&e.nextElementSibling; return e?{val:e.value,opts:[...e.options].map(o=>o.textContent),label:g&&g.querySelector('.glide-select__label')?g.querySelector('.glide-select__label').textContent:null}:null;};
      return {r:s('sc-refresh'), c:s('sc-scroll'), random:!!document.getElementById('sc-random')};})())"""))
    print('schedule editor:', sc)
    check('schedule editor uses same presets 30s/10s', sc['r'] and sc['c'] and sc['r']['val']=='30' and sc['r']['label']=='30s' and sc['c']['val']=='10' and sc['c']['label']=='10s' and sc['random'] is False, sc)
    # profile settings view selects
    E("view='profile'; render(); true"); wait(0.45)
    pr=json.loads(E("""JSON.stringify((()=>{const s=id=>{const e=document.getElementById(id); const g=e&&e.nextElementSibling; return e?{val:e.value,opts:[...e.options].map(o=>o.textContent),label:g&&g.querySelector('.glide-select__label')?g.querySelector('.glide-select__label').textContent:null}:null;};
      return {r:s('pf-refresh'), c:s('pf-scroll')};})())"""))
    print('profile settings:', pr)
    check('profile settings uses same presets 30s/10s', pr['r'] and pr['c'] and pr['r']['val']=='30' and pr['r']['label']=='30s' and pr['c']['val']=='10' and pr['c']['label']=='10s', pr)
finally:
    try: E("(()=>{for(const s of S.sessions||[]) stopEngine(s,false); return true})()")
    except Exception as ex: print('cleanup', ex)
    try: post('/v1/chromium/close',{'pageId':pid})
    except Exception as ex: print('close app', ex)
print('RESULT', 'ALL PASS' if not fails else 'FAILED: '+str(fails))
sys.exit(1 if fails else 0)
