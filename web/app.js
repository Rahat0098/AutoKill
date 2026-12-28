/* AutoPilot clone - web prototype (clean-room reimplementation from recon spec).
   Browser equivalent of the Android app's UI/workflow/data model.
   Real Android VpnService / WebView automation / Shizuku-root are native-only
   (see ../docs/NATIVE-PORT.md) and are simulated here. */
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const learnMore = (html,label='Learn more…') => `<details class="learn-more"><summary>${esc(label)}</summary><div class="learn-more-body">${html}</div></details>`;
const uid = () => Math.random().toString(36).slice(2,10) + Date.now().toString(36);
const now = () => Date.now();

const WORKFLOW_ACTIONS = [
  ['NAVIGATE','Go to URL',1,0,'https://example.com/next',''],
  ['CLICK','Click Element',1,0,'#submit, //button, or text:Next',''],
  ['INPUT_TEXT','Type Text',1,1,'input[name=q] or placeholder','Text to type'],
  ['PRESS_ENTER','Press Enter',1,0,'input selector (optional)',''],
  ['WAIT_TIME','Wait',0,1,'','Seconds (e.g. 5)'],
  ['WAIT_SELECTOR','Wait Element',1,0,'#id, .btn, or text:Accept',''],
  ['SMART_SCROLL','Scroll Page',0,1,'','Pixels (450), 50%, top, or bottom'],
  ['DISMISS_POPUPS','Dismiss Popups',0,0,'',''],
  ['EXTRACT_TEXT','Extract Text',1,0,'CSS, XPath, or h1',''],
  ['RUN_JS','Run JS',0,1,'','JavaScript snippet'],
];
const WORKFLOW_MODES=['Manual step','AI automation','URL Killer'];
const STAY_PRESETS=[5,8,10,12,15,20,30,45,60];
// Timing presets from the reference app (Refresh 30s / Scroll 10s defaults).
const REFRESH_PRESETS=[10,15,20,30,45,60,90,120];
const SCROLL_PRESETS=[5,10,15,20,30,45,60];
function secSelectHtml(presets,cur,def){
  const v=Math.max(1, Number(cur)||def);
  const vals=[...new Set([...presets,v])].sort((a,b)=>a-b);
  return vals.map(n=>`<option value="${n}"${n===v?' selected':''}>${n}s</option>`).join('');
}
const SAMPLE_GATEWAYS = [
  ['NL','Netherlands','203.0.113.10',1194,'udp',48],['NL','Netherlands','203.0.113.11',443,'tcp',72],
  ['US','United States','203.0.114.20',1194,'udp',110],['DE','Germany','203.0.115.30',443,'tcp',65],
  ['JP','Japan','203.0.116.40',1194,'udp',180],['SG','Singapore','203.0.117.50',443,'tcp',150],
  ['GB','United Kingdom','203.0.118.60',1194,'udp',88],['FR','France','203.0.119.70',443,'tcp',79],
].map(([country,city,ip,port,proto,latencyMs],i)=>({id:'sample:'+ip,host:'sample-'+country.toLowerCase()+'.example.net',ip,port,proto,country,city,source:'sample',latencyMs,isAlive:true,score:100-i*4}));
const SAMPLE_PROXIES = SAMPLE_GATEWAYS.map((g,i)=>({host:g.ip,port:1080+(i%3),country:g.country,protocol:'SOCKS5',latencyMs:g.latencyMs+15,isAlive:i%3!==2}));

let S;
function seed(){
  const t = now();
  return {
    onboarding_complete:false, user:null,
    settings:{theme:'dark',defaultTabs:2,defaultRefreshSec:30,defaultScrollSec:10,notifications:true},
    vpn:{mode:'Auto',country:'NL',status:'Off',maxLatencyMs:300,autoFailover:true,autoConnect:true,server:null,customWg:''},
    sessions:[
      {id:uid(),userId:'demo',url:'https://example.com',extraUrls:[],status:'STOPPED',createdAt:t-86400e3,updatedAt:t-86400e3,lastHeartbeat:t-86400e3,
        config:{tabCount:2,refreshSec:30,scrollSec:10,browserMode:'MOBILE',desktopMode:false,randomizeIntervals:false,enableSpoofing:false,enableProxy:false,rotateProxy:false,autoClick:true,autoPauseLowMemory:true,customJs:'',customJsAutoReload:false,workflow:[{id:uid(),action:'SMART_SCROLL',target:'',value:'600',optional:false}]},
       tabs:[],logs:[{ts:t-86400e3,label:'Info',message:'Session created'}]},
    ],
    schedules:[
      {id:uid(),url:'https://example.com',extraUrls:[],tabCount:1,refreshSec:30,scrollSec:10,hour:9,minute:0,repeat:'Daily',daysOfWeek:[1,2,3,4,5],enabled:true,createdAt:t,lastRunAt:0,
        workflow:[{id:uid(),action:'DISMISS_POPUPS',target:'',value:'',optional:false}],browserMode:'MOBILE',autoClick:false,enableProxy:false,rotateProxy:false,enableSpoofing:false,customJs:'',randomizeIntervals:false},
    ],
    servers:SAMPLE_GATEWAYS, proxies:SAMPLE_PROXIES,
    profiles:[{id:'default',name:'QA-Profile-01',status:'running'}], activeProfileId:'default', profileProxies:{}, tests:[],
  };
}
let _saveT=null;
function saveSoon(){ if(_saveT) return; _saveT=setTimeout(()=>{_saveT=null; save();},700); } // coalesce engine-tick writes
function save(){ try{ const copy={...S,sessions:S.sessions.map(s=>({...s,tabs:(s.tabs||[]).map(({html,_schedTimer,_retryTimer,_chrOpening,_chrOpenQueued,_shotBusy,_chrCancel,_chrCallId,...x})=>x)}))}; localStorage.setItem('autopilot_clone_v1', JSON.stringify(copy)); }catch{ /* quota: skip persist */ } }
function load(){ try{ S = JSON.parse(localStorage.getItem('autopilot_clone_v1')) || seed(); }catch{ S = seed(); }
  if(!S.profiles?.length) S.profiles=[{id:'default',name:'QA-Profile-01',status:'running'}];
  if(!S.activeProfileId) S.activeProfileId='default';
  if(!S.profileProxies) S.profileProxies={};
  if(!S.tests) S.tests=[];
  (S.sessions||[]).forEach(s=>{ if(!s.profileId) s.profileId='default';
    // A session that was RUNNING/PAUSED when the app/webview reloaded has no
    // engine or timers anymore: mark it STOPPED so Start is available and stale
    // "LOADING" tabs can never sit on "Opening in 0s" forever.
    const wasActive=s.status==='RUNNING' || s.status==='PAUSED';
    if(wasActive){
      if(s.engineStartedAt){ s.engineLastMs=(s._runBase||0)+Math.max(0,Date.now()-s.engineStartedAt); s.engineStartedAt=null; }
      s.status='STOPPED'; s._stopReq=true;
      if(s._proxyState && !s._proxyState.finishedAt){ s._proxyState.phase='failed'; s._proxyState.label='Interrupted — app restarted'; s._proxyState.finishedAt=Date.now(); }
      s.logs=s.logs||[]; s.logs.push({ts:Date.now(),label:'Info',message:'App restarted while this session was active — press Start to run again'});
      if(s.logs.length>200) s.logs.splice(0,s.logs.length-200);
    }
    // Runtime-only flags must never survive a page reload: a persisted
    // "_chrOpening:true" would block ensureChromium forever, and saved timer ids
    // are meaningless in the new page. Timers are re-armed after boot.
    (s.tabs||[]).forEach(t=>{ t._chrOpening=false; t._chrOpenQueued=false; t._schedTimer=null; t._retryTimer=null; t._shotBusy=false; t._schedActive=false; t.nextAt=null; t.nextScrollAt=0; t.nextRefreshAt=0; t.nextLabel=null; t._chrCancel=0; t._chrCallId=0; if(t.retryAt) t.retryAt=0; t._chrDead=false; t.chrReadyAt=0;
      if(t.status==='LOADING') t.status=t.chrPageId?'LOADED':'IDLE'; });
  });
  // Migration v2: reference-app timing defaults (Refresh 30s / Scroll 10s).
  // Old builds randomized intervals by default (±30%, firing early) — turn it
  // off for saved sessions/schedules so timers use the exact configured times.
  if((S._schema||0) < 2){
    if(!S.settings) S.settings={};
    if(!(S.settings.defaultRefreshSec>=5)) S.settings.defaultRefreshSec=30;
    if(!(S.settings.defaultScrollSec>=2) || S.settings.defaultScrollSec===8) S.settings.defaultScrollSec=10;
    (S.sessions||[]).forEach(s=>{ if(s.config) s.config.randomizeIntervals=false; });
    (S.schedules||[]).forEach(sc=>{ sc.randomizeIntervals=false; });
    S._schema=2;
    try{ save(); }catch{}
  }
  boot(); }
function toast(m){ const t=$('#toast'); t.textContent=m; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2600); }
function notifStatusText(){
  if(!S?.settings || S.settings.notifications===false) return 'Alerts are off — no notifications will be sent.';
  if(typeof Notification==='undefined') return 'In-app alerts on (system notifications unavailable here).';
  if(Notification.permission==='granted') return 'System + in-app notifications are enabled.';
  if(Notification.permission==='denied') return 'In-app alerts on — system notifications blocked in browser/site settings.';
  return 'In-app alerts on — tap Save Settings to allow system notifications.';
}
async function requestNotifPermission(){
  if(typeof Notification==='undefined' || Notification.permission!=='default') return;
  try{ await Notification.requestPermission(); }catch{}
  const e=$('#pf-notif-status'); if(e) e.textContent=notifStatusText();
}
function notify(title,body){
  if(!S?.settings || S.settings.notifications===false) return;
  toast(title+(body?': '+body:''));
  if(typeof Notification==='undefined' || Notification.permission!=='granted') return;
  try{ new Notification(title,{body:body||'',tag:'autopilot-clone'}); }catch{}
}
async function api(path, opts={}){
  // Works when served by ../backend (same origin). In standalone preview it
  // falls back to built-in sample data, mirroring the same shapes.
  try{
    const r = await fetch(path, {headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(3500), ...opts});
    if(!r.ok) throw new Error('http '+r.status);
    return await r.json();
  }catch{ return null; }
}
const statusChip = st => ({RUNNING:'green',PAUSED:'amber',STOPPED:'grey',ERROR:'red',BLOCKED:'red',IDLE:'',FALLBACK:'amber',LOADING:'amber'}[st]||'grey');

/* ---------------- screens ---------------- */
let view='gate', editing=null, monitorId=null, activeTabId=null, editorSteps=[], editorMode='Manual step', editorMainUrl='';
function show(){ document.body.classList.toggle('dark', S.settings.theme==='dark'); render(); }

function moveNavPill(){
  const bar=document.getElementById('tabbar'), pill=document.getElementById('nav-pill');
  if(!bar||!pill) return;
  const act=bar.querySelector('button.active');
  if(!act || bar.classList.contains('hidden')){ pill.style.opacity='0'; return; }
  pill.style.opacity='1';
  pill.style.width=act.offsetWidth+'px';
  pill.style.transform=`translateX(${act.offsetLeft}px)`;
}
window.addEventListener('resize',()=>moveNavPill());
function specBtn(label,act,attrs='',size='md',cls=''){
  return `<button type="button" class="specular-button specular-button--${size}${cls?' '+cls:''}" data-act="${act}" ${attrs}><span class="specular-button__label">${label}</span></button>`;
}
const WP=(sz=20)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-waypoints" aria-hidden="true"><path d="m10.586 5.414-5.172 5.172"/><path d="m18.586 13.414-5.172 5.172"/><path d="M6 12h12"/><circle cx="12" cy="20" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="20" cy="12" r="2"/><circle cx="4" cy="12" r="2"/></svg>`;
const VAULT=(sz=12)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-lock-keyhole" style="vertical-align:-2px" aria-hidden="true"><circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/></svg>`;
const CHK=(sz=14)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check" style="vertical-align:-2px" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
const LUCIDE_PATHS={
 'refresh-ccw':'<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
 'circle-chevrons-down':'<path d="m9 14 3 3 3-3"/><path d="m9 8 3 3 3-3"/><circle cx="12" cy="12" r="10"/>',
 'sport-shoe':'<path d="m15 10.42 4.8-5.07"/><path d="M19 18h3"/><path d="M9.5 22 21.414 9.415A2 2 0 0 0 21.2 6.4l-5.61-4.208A1 1 0 0 0 14 3v2a2 2 0 0 1-1.394 1.906L8.677 8.053A1 1 0 0 0 8 9c-.155 6.393-2.082 9-4 9a2 2 0 0 0 0 4h14"/>',
 'shield-ellipsis':'<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/>',
 'hourglass-cog':'<path d="m14.305 19.53.923-.382"/><path d="m15.228 16.852-.923-.383"/><path d="m16.852 15.228-.383-.923"/><path d="m16.852 20.772-.383.924"/><path d="M17 2v4.172a2 2 0 0 1-.586 1.414l-8.828 8.828A2 2 0 0 0 7 17.828V22"/><path d="m19.148 15.228.383-.923"/><path d="m19.53 21.696-.382-.924"/><path d="m20.772 16.852.924-.383"/><path d="m20.772 19.148.924.383"/><path d="M5 22h6.159"/><path d="M5 2h14"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414l5.188 5.188"/><circle cx="18" cy="18" r="3"/>',
 'app-window-mac':'<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01"/><path d="M10 8h.01"/><path d="M14 8h.01"/>',
 'circle-chevron-right':'<circle cx="12" cy="12" r="10"/><path d="m10 8 4 4-4 4"/>',
 globe:'<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
 loader:'<path d="M12 2v4"/><path d="m16.2 7.8 2.9-2.9"/><path d="M18 12h4"/><path d="m16.2 16.2 2.9 2.9"/><path d="M12 18v4"/><path d="m4.9 19.1 2.9-2.9"/><path d="M2 12h4"/><path d="m4.9 4.9 2.9 2.9"/>',
 radio:'<path d="M16.247 7.761a6 6 0 0 1 0 8.478"/><path d="M19.075 4.933a10 10 0 0 1 0 14.134"/><path d="M4.925 19.067a10 10 0 0 1 0-14.134"/><path d="M7.753 16.239a6 6 0 0 1 0-8.478"/><circle cx="12" cy="12" r="2"/>',
 'x':'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
 'rotate-cw-clock':'<path d="M12 7v5l4 2"/><path d="M16 8h5V3"/><path d="m21 8-2.3-2.3A9.7 9.7 0 0 0 12 3a9 9 0 1 0 9 9"/>',
 'circle-chevrons-up':'<path d="m15 10-3-3-3 3"/><path d="m15 16-3-3-3 3"/><circle cx="12" cy="12" r="10"/>',
 'chevron-right':'<path d="m9 18 6-6-6-6"/>',
 'shield-lock':'<path d="M20 9.807V6a1 1 0 0 0-1-1c-2 0-4.49-1.19-6.24-2.72a1.17 1.17 0 0 0-1.52 0C9.5 3.8 7 5 5 5a1 1 0 0 0-1 1v7c0 3.88 2.107 6.254 5 7.796"/><path d="M19 17v-2a2 2 0 0 0-4 0v2"/><rect x="13" y="17" width="8" height="5" rx="1"/>',
 'tv-minimal-play':'<path d="M15.033 9.44a.647.647 0 0 1 0 1.12l-4.065 2.352a.645.645 0 0 1-.968-.56V7.648a.645.645 0 0 1 .967-.56z"/><path d="M7 21h10"/><rect width="20" height="14" x="2" y="3" rx="2"/>',};
const LI=(name,sz=14)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-${name}" style="vertical-align:-2px" aria-hidden="true">${LUCIDE_PATHS[name]||CHIP_ICONS[name]}</svg>`;
const scrubChr=(txt)=>String(txt||'').replace(/Chromium\s*/g,'');
const scrubLabel=(txt)=>String(txt||'').replace(/Chromium/g,'Tab');
const fmtLive=(txt)=>esc(scrubChr(txt)).replace(/\[vault\]/g, VAULT(12)).replace(/🔒/g, VAULT(12)).replace(/✅/g, CHK(12));
const WPI=(sz=14)=>WP(sz).replace('class="lucide lucide-waypoints"', 'class="lucide lucide-waypoints" style="vertical-align:-2px"');
const CHIP_ICONS={
  green:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-dot" aria-hidden="true"><circle cx="12" cy="12" r="3"/></svg>',
  amber:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-circle-pause" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="10" x2="10" y1="15" y2="9"/><line x1="14" x2="14" y1="15" y2="9"/></svg>',
  grey:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ban" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M4.929 4.929 19.07 19.071"/></svg>',
  red:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search-exclamation-point" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 7v4"/><path d="M11 15h.01"/></svg>',
 'shield-check':'<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
 'battery':'<path d="M22 14v-4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
 'bell':'<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
 'zap':'<path d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z"/>',
 'plane':'<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2"/>',
 'user':'<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
 'settings':'<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
 'link':'<path d="m11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13"/><path d="m13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11"/><path d="m9 15 6-6"/>',
 'arrow-up':'<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
 'arrow-down':'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
 'trash-2':'<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
 'pause':'<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
 'play':'<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
 'maximize':'<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
 'plus':'<path d="M5 12h14"/><path d="M12 5v14"/>',
 'ban':'<circle cx="12" cy="12" r="10"/><path d="M4.929 4.929 19.07 19.071"/>',
 'triangle-alert':'<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
 'octagon-alert':'<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
 'flask-conical':'<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
 'folder-open':'<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
 'database':'<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
 'download':'<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
 'search':'<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
 'lock':'<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
 'lock-open':'<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'
};
function decorateChips(root){
  (root||document).querySelectorAll('.chip').forEach(c=>{
    if(c.dataset.iconed || c.classList.contains('auth')) return;
    const key=['green','amber','grey','red'].find(k=>c.classList.contains(k));
    if(!key) return;
    c.dataset.iconed='1';
    const ic=document.createElement('span'); ic.className='chip-ic'; ic.innerHTML=CHIP_ICONS[key];
    c.prepend(ic);
  });
}
function render(){
  const m = $('#main'), bar = $('#tabbar');
  const shell = ['home','profiles','tests','schedules','proxies','profile','devices'].includes(view);
  bar.classList.toggle('hidden', !shell);
  bar.querySelectorAll('button').forEach(b=>b.classList.toggle('active', b.dataset.nav===view));
  moveNavPill();
  ({gate:vGate,login:vLogin,home:vHome,profiles:vProfiles,editor:vEditor,monitor:vMonitor,tabdetail:vTabDetail,schedules:vSchedules,tests:vTests,proxies:vProxies,profile:vProfile,devices:vDevices}[view]||vHome)(m);
  if(window.mountSpecularButtons) mountSpecularButtons(m); // glass light effect on action buttons
  decorateChips(m); // status chips get their Lucide glyph
}
function vGate(m){
  m.innerHTML = `<header class="top"><div><h2>Welcome to AutoPilot</h2><div class="muted">Set up background automation</div></div></header>
  <div class="section"><div class="section-head"><div class="ic">${LI('shield-check',20)}</div><div><h3>Permissions Checklist</h3><p>Everything this device needs before running</p></div></div>
    <div class="section-body"><div class="toggle-group" style="margin-top:8px">
      <div class="toggle"><div><b>${WPI(14)} VPN permission</b><div class="muted">Required for the L3 tunnel</div></div><button class="btn secondary" data-act="grant-vpn">${S.vpn.granted?'Granted '+CHK(14):'Tap to authorize L3 VPN'}</button></div>
      <div class="toggle"><div><b>${LI('battery',14)} Battery exemption</b><div class="muted">Grant permission for non-root background immunity</div></div><button class="btn secondary" data-act="grant-batt">${S.vpn.battery?'Granted '+CHK(14):'Grant'}</button></div>
      <div class="toggle"><div><b>${LI('bell',14)} Notifications</b><div class="muted">Session &amp; proxy alerts</div></div><input type="checkbox" data-set="notifications" ${S.settings.notifications?'checked':''}></div>
      <div class="toggle"><div><b>${LI('zap',14)} Root / Shizuku</b><div class="muted">Not available in web prototype — native build uses Shizuku v13.6.0 / root. Spoofing skipped: neither Root nor Shizuku active.</div></div><span class="chip amber">Native only</span></div>
    </div>
    <button class="btn full" data-act="onboard-done">Continue</button>
    <p class="muted" style="text-align:center">Google Auth only · Saved on device</p></div></div>`;
}
function vLogin(m, err=''){
  m.innerHTML = `<div style="text-align:center;margin-top:8vh"><div class="splash-logo" style="margin:auto">${LI('plane',28)}</div><h2>Welcome to AutoPilot</h2><p class="muted">Continue with Google</p></div>
  ${err?`<div class="card"><span class="chip red">${esc(err)}</span></div>`:''}
  <div class="section"><div class="section-head"><div class="ic">${LI('user',20)}</div><div><h3>Sign In</h3><p>Google Auth only · Saved on device</p></div></div>
    <div class="section-body">
      <label>Display name</label><input id="li-name" value="Demo User">
      <label>Email</label><input id="li-email" value="demo.user@example.com">
      <button class="btn full" data-act="google-signin">Continue with Google</button>
      <button class="btn secondary full" data-act="browser-signin">Use Browser Sign-In</button>
      <p class="muted">Prototype: creates a local account (backend verifies when reachable).</p>
    </div></div>`;
}
function vHome(m){
  const active = S.sessions.filter(s=>s.status==='RUNNING').length;
  const tabs = S.sessions.reduce((a,s)=>a+(s.tabs?.length||s.config.tabCount||0),0);
  m.innerHTML = `<header class="top"><div><div class="muted">Good day <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ghost" style="vertical-align:-3px;margin-left:2px" aria-hidden="true"><path d="M15 10v1"/><path d="M7.528 20.472a1.6 1.6 0 0 1 2.277 0l1.057 1.056a1.6 1.6 0 0 0 2.276 0l1.057-1.056a1.6 1.6 0 0 1 2.277 0l1.114 1.114a1.4 1.4 0 0 0 2.414-1V10a8 8 0 0 0-16 0v10.586a1.4 1.4 0 0 0 2.414 1z"/><path d="M9 10v1"/></svg></div><h2>Home</h2></div></header>
  <!-- grouped sections below: Overview / Protection / Quick Actions / Recent -->
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-layout-grid" aria-hidden="true"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg></div><div><h3>Overview</h3><p>Your automation activity at a glance</p></div></div>
    <div class="section-body"><div class="stats-grouped">
      <div class="stat"><b>${active}</b><span class="muted">Active sessions</span></div>
      <div class="stat"><b>${S.sessions.length}</b><span class="muted">Total automations</span></div>
      <div class="stat"><b>${tabs}</b><span class="muted">Total tabs</span></div>
      <div class="stat"><b>${S.user?1:0}</b><span class="muted">Local accounts</span></div>
    </div>
    <div class="kv"><span class="muted">Total Profiles</span><b>${S.profiles.length}</b></div>
    <div class="kv"><span class="muted">Active Profiles</span><b>${S.profiles.filter(p=>p.status==='running').length}</b></div>
    <div class="kv"><span class="muted">QA Tests</span><b>${S.tests.length} run · ${S.tests.filter(t=>t.status==='passed').length} passed</b></div>
    <div class="kv"><span class="muted">Network / Backend</span><b>${window._backendOk?'connected '+CHK(14):'not reachable (preview mode)'}</b></div>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-bot" aria-hidden="true"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg></div><div><h3>Quick Actions</h3><p>Start something new</p></div></div>
    <div class="section-body"><div class="btn-row">
      <button class="btn" data-act="new-session">+ New Automation</button>
      <button class="btn secondary" data-act="goto" data-to="schedules"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-rotate-cw-clock" style="vertical-align:-3px;margin-right:4px" aria-hidden="true"><path d="M12 7v5l4 2"/><path d="M16 8h5V3"/><path d="m21 8-2.3-2.3A9.7 9.7 0 0 0 12 3a9 9 0 1 0 9 9"/></svg>New Schedule</button>
    </div></div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-menu" aria-hidden="true"><path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/></svg></div><div><h3>Recent Sessions</h3><p>Latest automations</p></div></div>
    <div class="section-body">${S.sessions.map(s=>sessionCard(s)).join('') || '<p class="muted">No sessions yet.</p>'}</div></div>`;
}
function sessionCard(s){
  return `<div class="nested"><div class="row between"><b style="word-break:break-all">${esc(s.url)}</b><span class="chip ${statusChip(s.status)}">${esc(s.status)}</span></div>
  <p class="muted">${s.config.tabCount} tab(s) · Refresh ${s.config.refreshSec}s · Scroll ${s.config.scrollSec}s · ${s.config.browserMode} · ${new Date(s.createdAt).toLocaleDateString()}</p>
  <div class="row"><button class="btn secondary" data-act="open-monitor" data-id="${s.id}">${s.status==='RUNNING'?'Live Monitor':'Open'}</button>
  <button class="btn secondary" data-act="edit-session" data-id="${s.id}">Edit</button>
  <button class="btn danger" data-act="delete-session" data-id="${s.id}">Delete</button></div></div>`;
}
function stepRow(st,i){
  const a = WORKFLOW_ACTIONS.find(x=>x[0]===st.action)||WORKFLOW_ACTIONS[0];
  return `<div class="step-row"><b>${i+1}</b>
    <select data-step="${i}" data-field="action">${WORKFLOW_ACTIONS.map(x=>`<option value="${x[0]}" ${x[0]===st.action?'selected':''}>${x[1]}</option>`).join('')}</select>
    ${a[2]?`<input data-step="${i}" data-field="target" placeholder="${esc(a[4])}" value="${esc(st.target)}">`:''}
    ${a[3]?`<input data-step="${i}" data-field="value" placeholder="${esc(a[5])}" value="${esc(st.value)}">`:''}
    <button class="icon-btn" data-act="step-up" data-i="${i}">${LI('arrow-up',14)}</button><button class="icon-btn" data-act="step-down" data-i="${i}">${LI('arrow-down',14)}</button>
    <button class="icon-btn" data-act="step-del" data-i="${i}">${LI('trash-2',14)}</button></div>`;
}
function vEditor(m){
  const s = editing?.id ? S.sessions.find(x=>x.id===editing.id) : null;
  const c = s?.config || {tabCount:S.settings.defaultTabs,refreshSec:S.settings.defaultRefreshSec||30,scrollSec:S.settings.defaultScrollSec||10,mode:editorMode,mainUrl:'',staySec:10,browserMode:'MOBILE',desktopMode:false,randomizeIntervals:false,enableSpoofing:false,enableProxy:false,rotateProxy:false,autoClick:true,autoPauseLowMemory:true,customJs:'',customJsAutoReload:false};
  const mode = c.mode||'Manual step';
  m.innerHTML = `<header class="top"><button class="icon-btn" data-act="goto" data-to="home" aria-label="Back to Home"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-left" style="vertical-align:-3px" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><h2>${s?'Edit Automation':'New Automation'}</h2><span></span></header>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-earth" aria-hidden="true"><path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3 2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2 2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/></svg></div><div><h3>Target</h3><p>Where the automation runs</p></div></div>
    <div class="section-body">
      <label>Target URL</label>
      <input id="f-url" inputmode="url" autocomplete="off" spellcheck="false" value="${esc(s?.url||'')}" placeholder="https://example.com">
      <p class="muted" style="margin-top:6px">Every tab opens this same URL.</p>
      ${learnMore('One target URL — the site where the automation runs. <code>https://</code> is added automatically if you omit the protocol.', 'Learn more…')}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-app-window" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M14 4v4"/><path d="M18 4v4"/><path d="M2 8h20"/></svg></div><div><h3>Tabs &amp; Timing</h3><p>How many tabs, how often they refresh and scroll</p></div></div>
    <div class="section-body">
      <label>Tabs</label>
      <div class="tabs-stepper" role="group" aria-label="Number of tabs">
        <button type="button" class="icon-btn tabs-step" data-act="tabs-minus" aria-label="Fewer tabs">− Fewer tabs</button>
        <span class="tabs-count" id="tabcount" aria-live="polite">${c.tabCount}</span>
        <button type="button" class="icon-btn tabs-step" data-act="tabs-plus" aria-label="More tabs">+ More tabs</button>
      </div>
      <div class="field-grid">
        <div><label for="f-refresh">Refresh (s)</label><select id="f-refresh" aria-label="Refresh interval (seconds)" data-gwidth="150">${secSelectHtml(REFRESH_PRESETS,c.refreshSec,30)}</select></div>
        <div><label for="f-scroll">Scroll (s)</label><select id="f-scroll" aria-label="Scroll interval (seconds)" data-gwidth="150">${secSelectHtml(SCROLL_PRESETS,c.scrollSec,10)}</select></div>
      </div>
      <label>Browser Mode</label><select id="f-mode"><option ${c.browserMode==='MOBILE'?'selected':''}>MOBILE</option><option ${c.browserMode==='DESKTOP'?'selected':''}>DESKTOP</option></select>
      <p class="muted">Alternate Mobile &amp; Desktop across tabs</p>
      ${learnMore('Android Chrome layout &amp; UA (native) for each mode.', 'Learn more…')}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chart-network preview-icon"><path d="m13.11 7.664 1.78 2.672"/><path d="m14.162 12.788-3.324 1.424"/><path d="m20 4-6.06 1.515"/><path d="M3 3v16a2 2 0 0 0 2 2h16"/><circle cx="12" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="15" r="2"/></svg></div><div><h3>Behaviour</h3><p>Optional automation features</p></div></div>
    <div class="section-body"><div class="toggle-group">
    ${[['enableSpoofing','Device Spoofing'],['enableProxy','Per-tab proxy'],['rotateProxy','Rotate proxy on'],['autoPauseLowMemory','Low-Memory Pause']].map(([k,l])=>`<div class="toggle"><span>${l}</span><input type="checkbox" id="f-${k}" ${c[k]?'checked':''}></div>`).join('')}
    <p class="muted" style="margin-top:8px">Each tab gets its own device &amp; proxy.</p>
    ${learnMore('<p><b>Device Spoofing:</b> Tab 1 = Pixel 7, Tab 2 = Galaxy S24, Tab 3 = Nothing Phone (2), Tab 4 = iPhone 15 Pro… (30 mobile + 3 desktop profiles — see Devices).</p><p><b>Per-tab proxy:</b> each tab receives its own verified proxy and exit IP.</p><p><b>Rotate proxy on:</b> when proxy detection reaches the configured threshold, the detected proxy is closed and replaced with a clean proxy.</p><p><b>Low-Memory Pause:</b> if the device hangs or a tab stays stuck too long, the automation pauses automatically.</p>','Learn more…')}
    </div></div></div>
  <div class="section"><div class="section-head"><div class="ic">&lt;/&gt;</div><div><h3>Custom JS</h3><p>Run your own scripts</p></div></div>
    <div class="section-body">
      <textarea id="f-customjs" rows="3" placeholder="// JavaScript snippet">${esc(c.customJs)}</textarea>
      <div class="toggle-group" style="margin-top:10px"><div class="toggle"><span>Custom JS auto-reload</span><input type="checkbox" id="f-customjsauto" ${c.customJsAutoReload?'checked':''}></div></div>
      ${learnMore('Scripts run inside the page context (WebView/Chromium). Use auto-reload to re-run on every tick. Keep OFF if your script manages its own timers or persistent DOM elements.', 'Learn more…')}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('link',20)}</div><div><h3>Workflow</h3><p>Choose how every tab behaves</p></div></div>
    <div class="section-body">
      <label>Mode</label><select id="f-preset">${WORKFLOW_MODES.map(m=>`<option value="${esc(m)}"${m===mode?' selected':''}>${esc(m)}</option>`).join('')}</select>
      ${mode==='Manual step'?`
      <div class="subhead">Steps</div>
      <div id="steps">${editorSteps.map(stepRow).join('') || '<p class="muted">No built-in steps — tap + Add Step to build your own sequence.</p>'}</div>
      <div class="btn-row"><button class="btn secondary" data-act="step-add">+ Add Step</button></div>`
      :mode==='AI automation'?`
      <p class="muted">Human-like browsing & automatic ad handling.</p>
      ${learnMore('Scans the page, closes pop-up ads, scrolls/waits naturally, and clicks download buttons. ~8s before refresh, it clicks any visible ad to simulate genuine interest.', 'Learn more…')}`
      :`
      <label>Main URL (the real destination)</label>
      <input id="f-mainurl" inputmode="url" autocomplete="off" spellcheck="false" value="${esc(editorMainUrl||c.mainUrl||'')}" placeholder="https://the-real-site.com/page">
      <label for="f-staysec">Stay on Main URL (s)</label>
      <select id="f-staysec" aria-label="Seconds to stay on Main URL">${secSelectHtml(STAY_PRESETS,c.staySec||10,10)}</select>
      <p class="muted" style="margin-top:8px">Killer agent for shorteners & ad-chains.</p>
      ${learnMore('Target URL = shortener link. The agent follows the path, blocks ads/popups, and waits for countdowns to reach the Main URL. Once reached, it stays for the selected time then restarts.', 'Learn more…')}
      <details style="margin-top:8px"><summary class="muted">Advanced agent options</summary>
        <div class="toggle-group" style="margin-top:8px">
          <div class="toggle"><span>Block &amp; remove ad overlays</span><input type="checkbox" id="f-uk-adblock" ${c.ukAdblock!==false?'checked':''}></div>
          <div class="toggle"><span>Follow pop-up / new-tab links</span><input type="checkbox" id="f-uk-popups" ${c.ukPopups!==false?'checked':''}></div>
          <div class="toggle"><span>Click download / file buttons</span><input type="checkbox" id="f-uk-downloads" ${c.ukDownloads!==false?'checked':''}></div>
        </div>
        <label for="f-uk-stuck" style="margin-top:8px">Stuck recovery (s)</label>
        <select id="f-uk-stuck">${secSelectHtml([10,15,20,30,45],c.ukStuckSec||20,20)}</select>
         ${learnMore('If a chain loops without progress, the agent opens the Main URL directly after this time, stays for the selected duration, then restarts the chain.', 'How stuck recovery works…')}
      </details>`}
    </div></div>
  <button type="button" class="specular-button specular-button--lg full" data-act="save-session"><span class="specular-button__label">${s?'Save Automation':'Create Automation'}</span></button>`;
  $('#f-preset').addEventListener('change',e=>{ editorMode=e.target.value; editorMainUrl=$('#f-mainurl')?.value||editorMainUrl; editorSteps=[]; render(); });
}
function vMonitor(m){
  const s=S.sessions.find(x=>x.id===monitorId);
  if(!s){ m.innerHTML='<div class="card"><p class="muted" style="margin:0 0 10px">Session not found</p><button class="btn secondary" data-act="goto" data-to="home">Back to Home</button></div>'; return; }
  const t=s.tabs.find(x=>x.tabId===activeTabId)||s.tabs[0];
  const vias=[...new Set(s.tabs.map(x=>x.via).filter(Boolean))];
  const modeLine = s._chrMode ? 'Target URL opens per tab (isolated contexts)' : s.tabs.some(x=>x.direct) ? (LI('triangle-alert',14)+' Direct-iframe fallback on some tabs') : vias.length ? ('Fetched via: '+vias.join(', ')) : 'Fetching…';
  m.innerHTML = `<header class="top"><button class="icon-btn" data-act="goto" data-to="home" aria-label="Back to Home"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-left" style="vertical-align:-3px" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><h2>Live Monitor</h2><span class="chip ${statusChip(s.status)}">${esc(s.status)}</span></header>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-earth" aria-hidden="true"><path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3 2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2 2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/></svg></div><div style="min-width:0"><h3 style="word-break:break-all">${esc(s.url)}</h3><p>Session controls &amp; tabs</p></div></div>
    <div class="section-body">
      <div class="btn-row">
        ${s.status==='RUNNING'?`<button class="btn secondary" data-act="pause-session" data-id="${s.id}">${LI('pause',14)} Pause</button><button class="btn danger" data-act="stop-session" data-id="${s.id}">Stop</button>`:s.status==='PAUSED'?specBtn(LI('play',14)+' Resume','start-session',`data-id="${s.id}"`):specBtn(LI('play',14)+' Start','start-session',`data-id="${s.id}"`)}
      </div>
      <div class="btn-row">
        <button class="btn secondary" data-act="mon-add-tab">＋ Add Tab</button>
        <button class="btn secondary" data-act="mon-remove-tab">− Remove Tab</button>
        <button class="btn secondary" data-act="mon-scroll-all">${LI('circle-chevrons-down')} Scroll All Tabs</button>
      </div>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('tv-minimal-play',20)}</div><div><h3>Live Statistics</h3><p>${s.status==='RUNNING'?'Running now':'Session stopped'} · updated every second</p></div></div>
    <div class="section-body">
      <div class="kv"><span>${LI('refresh-ccw')} Total refreshes</span><b id="st-refresh">${s.tabs.reduce((a,x)=>a+(x.refreshCount||0),0)}</b></div>
      <div class="kv"><span>${LI('circle-chevrons-down')} Total scrolls</span><b id="st-scroll">${s.tabs.reduce((a,x)=>a+(x.scrollCount||0),0)}</b></div>
      <div class="kv"><span>${LI('sport-shoe')} Automation running for</span><b id="st-runtime">${fmtDur(s.engineStartedAt?(s._runBase||0)+(Date.now()-s.engineStartedAt):(s.engineLastMs||0))}</b></div>
      <div class="kv"><span>${LI('shield-ellipsis')} Standby IPs (for new tabs)</span><b id="st-standby">${(s._standby||[]).length}</b></div>
    </div></div>
  ${s._proxyState?`<div class="section"><div class="section-head"><div class="ic">${WP(20)}</div><div><h3>Proxy Connection</h3><p>${fmtLive(s._proxyState.label)}</p></div></div><div class="section-body"><div class="kv"><span>Status</span><b>${s._proxyState.phase==='done'?CHK(14)+' Ready':s._proxyState.phase==='failed'?LI('x',14)+' Failed':LI('loader',14)+' Connecting…'}</b></div><div class="kv"><span>Elapsed</span><b><span id="px-live-elapsed">0</span>s</b></div>${s._proxyState.total?`<div class="kv"><span>Working</span><b>${s._proxyState.done||0}/${s._proxyState.total}</b></div>`:''}</div></div>`:''}
  <div class="section"><div class="section-head"><div class="ic">${LI('hourglass-cog',20)}</div><div><h3>Countdown Board</h3><p>Opening &amp; next action per tab — live</p></div></div>
    <div class="section-body">
    ${s.tabs.map((x,i)=>`<div class="kv"><span>Tab ${i+1} · ${esc((x.device?.name||'—').replace(/\s*\(.*\)$/,''))}</span><b id="bd-${x.tabId}">${esc(tabStatusText(s,x))}</b></div>`).join('')||'<p class="muted">No tabs yet — press Start</p>'}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('app-window-mac',20)}</div><div><h3>Tabs — Device &amp; IP per Tab</h3><p>${esc(modeLine)}</p></div></div>
    <div class="section-body">
    ${s.tabs.map((x,i)=>`<div class="nested" style="padding:8px 10px">
      <div class="row between"><b style="font-size:13.5px">Tab ${i+1} · ${esc(x.device?.name||'—')}</b><span class="chip ${statusChip(x.status)}" id="tab-status-${x.tabId}">${esc(x.status)}</span></div>
      <div class="muted" style="font-size:11px;line-height:1.45;margin:2px 0">
        ${x.device?.w||'—'}×${x.device?.h||'—'} · ${LI('refresh-ccw',12)}${x.refreshCount} ${LI('circle-chevrons-down',12)}${x.scrollCount}
        · ${x.proxyHost?esc(x.proxyHost)+(x.proxyCountry?` (${esc(x.proxyCountry)})`:'')+(x.proxy?.username?' '+VAULT(12):''):'direct'}
        · IP <b>${esc(x.exitIp||'—')}</b>
      </div>
      <div class="kv" style="border:0;padding:1px 0;font-size:12px"><span class="muted">${LI('circle-chevron-right',12)} Next</span><b id="cd-next-${x.tabId}">${esc(tabStatusText(s,x))}</b></div>
      <div class="kv" style="border:0;padding:1px 0;font-size:12px"><span class="muted">${LI('globe',12)} Browser</span><b id="cd-browser-${x.tabId}">${CHR_ERR_STATUS.includes(x.status)?`<span style="color:var(--red)">${LI('triangle-alert',12)} Error page</span>`:(x.status==='LOADING'&&s.status==='RUNNING'?`${LI('loader',12)} ${x.chrPageId?'Retrying…':`Opening in <span id="cd-open-${x.tabId}">${Math.max(1,Math.ceil(((x.chrReadyAt||Date.now())-Date.now())/1000))}</span>s`}`:(x.chrPageId?CHK(12)+' Live':'Not opened'))}</b></div>
      ${CHR_ERR_STATUS.includes(x.status)?`<div class="nested" style="border-color:var(--red);margin:4px 0;padding:6px 8px">
        <b style="color:var(--red);font-size:11.5px">${x.status==='BLOCKED'?LI('octagon-alert',12)+' Blocked by site (HTTP error)':LI('triangle-alert',12)+' Page failed to load'}</b>
        <div class="muted" style="font-size:11px;margin:3px 0;word-break:break-word">${esc(x.chrError||'Page did not load')}</div>
        <div class="row between"><span class="muted" id="retry-note-${x.tabId}" style="font-size:11px">${esc(tabStatusText(s,x))}</span>
        <button class="btn" style="padding:3px 10px;font-size:11.5px" data-act="tab-retry" data-id="${x.tabId}">${LI('refresh-ccw',12)} Retry</button></div></div>`:''}
      ${x.proxyBlocked?`<div class="row between" style="margin:4px 0;padding:4px 8px;border:1px solid var(--red);border-radius:8px">
        <b style="color:var(--red);font-size:11.5px">${LI('ban',12)} Proxy detected / blocked</b>
        <button class="btn danger" style="padding:3px 10px;font-size:11.5px" data-act="tab-rotate" data-id="${x.tabId}">${LI('refresh-ccw',12)} Rotate Proxy</button></div>`:''}
      <div class="btn-row" style="margin-top:4px">
        <button class="btn secondary" style="padding:6px 8px;font-size:12px" data-act="pick-tab" data-id="${x.tabId}">Live Preview</button>
        <button class="btn secondary" style="padding:6px 8px;font-size:12px" data-act="tab-translate" data-id="${x.tabId}">${LI('globe',12)} Translate</button>
        <button class="btn danger" style="padding:6px 8px;font-size:12px" data-act="close-tab" data-id="${x.tabId}">Close</button>
      </div>
    </div>`).join('')||'<p class="muted">Initializing tabs… press Start</p>'}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('radio',20)}</div><div><h3>Live Activity</h3><p>${s.logs.length} events</p></div></div>
    <div class="section-body"><div class="log" id="activity-log">${[...s.logs].reverse().slice(0,40).map(l=>`<div><span class="muted">${new Date(l.ts).toLocaleTimeString()}</span> ${esc(scrubLabel(l.label))}: ${fmtLive(l.message)}</div>`).join('')}</div></div></div>`;
}
function vTabDetail(m){
  const s=S.sessions.find(x=>x.id===monitorId), t=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
  if(!s||!t){ m.innerHTML='<div class="card"><p class="muted" style="margin:0 0 10px">Tab not found</p><button class="btn secondary" data-act="goto" data-to="home">Back to Home</button></div>'; return; }
  const errSt=CHR_ERR_STATUS.includes(t.status);
  m.innerHTML=`<header class="top"><button class="icon-btn" data-act="goto-monitor"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-left" style="vertical-align:-3px" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><h2>Browser Tabs</h2><span></span></header>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-earth" aria-hidden="true"><path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3 2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2 2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/></svg></div><div style="min-width:0"><h3 style="word-break:break-all">${esc(t.url)}</h3><p>Tab detail &amp; preview</p></div><span style="margin-left:auto" class="chip ${statusChip(t.status)}">${esc(t.status)}</span></div>
    <div class="section-body">
      <div class="kv"><span class="muted">Device</span><b>${esc(t.device?.name||'—')}</b></div>
      <div class="kv"><span class="muted">Viewport</span><b>${t.device?.w||'—'}×${t.device?.h||'—'} · ${esc(t.device?.platform||'')}</b></div>
      <div class="kv"><span class="muted">Proxy</span><b>${t.proxyHost?esc(t.proxyHost)+' ('+esc(t.proxyCountry||'')+')':'direct'}</b></div>
      ${t.proxyBlocked?`<div class="nested" style="border-color:var(--red)"><b style="color:var(--red)">${LI('triangle-alert',12)} This site / proxy server says: "Anonymous Proxy detected"</b><p class="muted" style="margin:6px 0">That means the site does not accept the proxy IP. Options: <b>${LI('refresh-ccw')} Rotate Proxy</b> (another IP) or <b>${LI('shield-lock')} Direct</b> (opens with your own IP, no proxy). A residential/mobile proxy helps too.</p></div>`:''}
      <div class="kv"><span class="muted">Exit IP</span><b>${esc(t.exitIp||'—')}</b></div>
      <div class="kv"><span class="muted">Fetched via</span><b>${esc(t.via||(t.direct?'direct iframe (may be blocked)':'—'))}</b></div>
      <div class="kv"><span class="muted">Refreshes</span><b id="tab-count-${t.tabId}">${LI('refresh-ccw',12)}${t.refreshCount} ${LI('circle-chevrons-down',12)}${t.scrollCount}</b></div>
      <div class="kv"><span class="muted">User-agent</span><b style="font-weight:400;font-size:12.5px;text-align:right">${esc(t.userAgent||'—')}</b></div>
      ${s._chrMode===false && (s.status==='RUNNING'||s.status==='PAUSED')?`<div class="subhead">Preview (fetch mode)</div><iframe class="preview" id="frame-${t.tabId}" ${t.direct?`src="${esc(t.url)}"`:t.html?`srcdoc="${esc(t.html)}"`:`src="about:blank"`}></iframe>`:''}
      ${t.error?`<p class="muted">Backend fetch: ${esc(t.error)} — showing direct iframe (site may block embedding)</p>`:''}
      ${errSt?`<div class="nested" style="border-color:var(--red)"><b style="color:var(--red)">${t.status==='BLOCKED'?'⛔ Blocked by the site (HTTP error)':LI('triangle-alert',12)+' Page failed to load'}</b><p class="muted" style="margin:6px 0;word-break:break-word">${esc(t.chrError||'Navigation failed')}</p><div class="row between"><span class="muted" id="retry-note-${t.tabId}">${esc(tabStatusText(s,t))}</span><button class="btn" data-act="tab-retry" data-id="${t.tabId}">${LI('refresh-ccw',14)} Retry now</button></div></div>`:''}
      <div class="subhead">Live Browser (arm64)</div>
      <div class="nested">
        <div class="row between"><span class="muted">${errSt?'Error page — the target could not be loaded in the live browser.':t.chrPageId?'Live — tap the screenshot to click inside the real browser.':'Not opened yet.'}</span><span class="chip ${errSt?'red':t.chrPageId?'green':'grey'}">${errSt?(t.status==='BLOCKED'?'BLOCKED':'ERROR'):t.chrPageId?'LIVE':'off'}</span></div>
        <img id="chr-img" class="hidden" style="width:100%;border:1px solid var(--line);border-radius:12px;background:#fff;margin-top:8px" alt="live view">
        <p class="muted" id="chr-note" style="margin:6px 0 0">${t.chrPageId?(errSt?'Error page shown in the live view below.':'Loading live view…'):'Not opened yet'}</p>
        <div class="row" style="margin-top:8px"><input id="chr-type" class="grow" placeholder="Type here → keystrokes go to the tab"><button class="btn secondary" data-act="chr-type">Send ⏎</button></div>
        <div class="btn-row"><button class="btn" data-act="chr-open">Open</button><button class="btn secondary" data-act="chr-close">Close</button></div>
        <p class="muted" style="margin-top:6px">Google sometimes shows a captcha from carrier/datacenter IPs — Bing, DuckDuckGo and most sites render fully. One page per tab; closing the tab closes it.</p>
      </div>
      <div class="subhead">Tab Translator</div>
      <div class="nested">
        <p class="muted" style="margin:0 0 8px">Read &amp; translate what is written on this tab — page text, buttons and wait messages — so you know the next step.</p>
        <div class="row"><select id="tab-translate-lang" style="max-width:150px"><option value="bn"${(t._translation?.target||'bn')==='bn'?' selected':''}>Bengali (বাংলা)</option><option value="en"${t._translation?.target==='en'?' selected':''}>English</option></select><button class="btn" data-act="tab-translate" data-id="${t.tabId}">${LI('globe',14)} Translate Page</button></div>
        <div id="tab-translate-result" style="margin-top:8px"></div>
      </div>
      <div class="subhead">Address Bar</div>
      <div class="row"><button class="icon-btn" data-act="go-back" title="Back"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-left" style="vertical-align:-3px" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><button class="icon-btn" data-act="go-fwd" title="Forward">${LI('chevron-right',18)}</button><input id="addr-url" class="grow" value="${esc(t.url)}" placeholder="https://… or search text"><button class="btn" data-act="goto-url">Go</button></div>
      <div class="subhead">Actions</div>
      <div class="btn-row"><button class="btn secondary" data-act="copy-url">Copy URL</button><button class="btn secondary" data-act="reload-tab">${LI('refresh-ccw')} Reload</button><button class="btn secondary" data-act="scroll-up">${LI('circle-chevrons-up')} Scroll Up</button><button class="btn secondary" data-act="scroll-tab">${LI('circle-chevrons-down')} Scroll Down</button><button class="btn secondary" data-act="tab-rotate">${LI('refresh-ccw')} Rotate Proxy</button><button class="btn secondary" data-act="tab-direct">${LI('shield-lock')} Direct</button><button class="btn" data-act="fs-open">${LI('maximize',14)} Fullscreen</button><button class="btn secondary" data-act="clear-site">Clear Site Data</button><button class="btn danger" data-act="close-tab" data-id="${t.tabId}">Close Tab</button></div>
      <div class="subhead">History</div>
      ${(t.history||[]).length? t.history.map((h,i)=>`<div class="row between" style="padding:4px 0"><button class="icon-btn" data-act="hist-go" data-i="${i}" style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis">${i===t.histIdx?'● ':''}${esc(h)}</button></div>`).join('') : '<p class="muted">No history yet</p>'}
      <div class="btn-row"><button class="btn secondary" data-act="clear-history">Clear History</button></div>
    </div></div>
    <div id="fs-overlay" class="fs-overlay hidden">
      <div class="fs-head">
        <div class="fs-top">
          <button class="fs-exit" data-act="fs-close">${LI('x',14)} Exit</button>
          <div class="fs-urlbox">
            <div class="url">${esc(t.url)}</div>
            <div class="sub">
              <span class="fs-meta"><b>Tab ${t.tabIndex+1}</b></span>
              <span class="fs-meta">${LI('globe',12)} ${esc(t.device?.name||'device')}</span>
              <span class="fs-meta">${t.proxyHost?LI('shield-lock',12)+' '+esc(t.proxyHost)+(t.proxy?.username?' '+VAULT(11):''):LI('shield-lock',12)+' direct'}</span>
              <span class="fs-meta">IP ${esc(t.exitIp||'local')}</span>
            </div>
          </div>
        </div>
        <div class="fs-actions">
          <button class="icon-btn" data-act="fs-prev" title="Previous tab">‹ Tab</button>
          <button class="icon-btn" data-act="fs-next" title="Next tab">Tab ›</button>
          <span class="fs-sep" aria-hidden="true"></span>
          <button class="icon-btn" data-act="reload-tab" title="Reload">${LI('refresh-ccw',16)}</button>
          <button class="icon-btn" data-act="scroll-up" title="Scroll up">${LI('circle-chevrons-up',16)}</button>
          <button class="icon-btn" data-act="scroll-tab" title="Scroll down">${LI('circle-chevrons-down',16)}</button>
          <button class="icon-btn" data-act="tab-rotate" title="Another proxy IP">${LI('refresh-ccw',16)}</button>
          <button class="icon-btn" data-act="tab-direct" title="No proxy">${LI('shield-lock',16)}</button>
        </div>
      </div>
      <iframe id="frame-fs-${t.tabId}" src="about:blank" title="fullscreen tab" style="flex:1"></iframe>
      <img id="chr-fs-img" class="hidden" style="flex:1;width:100%;object-fit:contain;background:#fff" alt="fullscreen view">
      <div class="fs-typebar">
        <input id="chr-fs-type" class="grow" placeholder="Type here → Send">
        <button class="btn secondary" data-act="chr-type-fs">Send ⏎</button>
      </div>
    </div>`;
  renderTranslateBox(t);
}
function vProfiles(m){
  m.innerHTML=`<header class="top"><div><h2>Browser Profiles</h2><div class="muted">Independent QA workspaces — sessions, tabs, history & proxy per profile</div></div></header>
  <div class="section"><div class="section-head"><div class="ic">${LI('plus',20)}</div><div><h3>New Profile</h3><p>Create an isolated testing workspace</p></div></div>
    <div class="section-body">
      <div class="field-grid">
        <div><label>Profile Name</label><input id="pf-name" placeholder="QA-Profile-02"></div>
        <div><label>Proxy (optional) — ip:port or user:pass@ip:port</label><input id="pf-proxy" placeholder="1.2.3.4:1080 or user:pass@1.2.3.4:1080"></div>
      </div>
      <button type="button" class="specular-button specular-button--lg full" data-act="profile-create"><span class="specular-button__label">Create Profile</span></button>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('folder-open',20)}</div><div><h3>Your Profiles</h3><p>${S.profiles.length} profile(s) · ${window._backendOk?'backend synced (SQLite)':'local only — open via backend for sync'}</p></div></div>
    <div class="section-body">
    ${S.profiles.map(pf=>{ const mine=S.sessions.filter(s=>(s.profileId||'default')===pf.id); const running=mine.filter(s=>s.status==='RUNNING').length;
      return `<div class="nested">
      <div class="row between"><b>${esc(pf.name)}</b><span><span class="chip ${pf.status==='running'?'green':'grey'}">${esc(pf.status||'stopped')}</span> ${S.activeProfileId===pf.id?'<span class="chip">ACTIVE</span>':''}</span></div>
      <div class="kv"><span class="muted">Sessions</span><b>${mine.length} (${running} running)</b></div>
      <div class="kv"><span class="muted">Proxy</span><b>${esc(pf.proxyRef||'direct')}</b></div>
      <div class="kv"><span class="muted">Engine</span><b>web-fetch (Playwright host: docs/QA-UPGRADE.md)</b></div>
      <label>Proxy for this profile (ip:port or user:pass@ip:port, one per line)</label>
      <textarea id="pp-${pf.id}" rows="2" placeholder="1.2.3.4:1080">${esc((S.profileProxies?.[pf.id]||[]).map(x=>x.host+':'+x.port).join('\n'))}</textarea>
      <div class="btn-row">
        <button class="btn" data-act="profile-start" data-id="${pf.id}">${LI('play',14)} Start / Set Active</button>
        <button class="btn secondary" data-act="profile-stop" data-id="${pf.id}">Stop</button>
        <button class="btn secondary" data-act="profile-restart" data-id="${pf.id}">Restart</button>
        <button class="btn secondary" data-act="profile-rename" data-id="${pf.id}">Rename</button>
        <button class="btn secondary" data-act="profile-proxy" data-id="${pf.id}">Save Proxy</button>
        <button class="btn secondary" data-act="profile-reset" data-id="${pf.id}">Reset Data</button>
        <button class="btn danger" data-act="profile-delete" data-id="${pf.id}">Delete</button>
      </div></div>`; }).join('')}
      <p class="muted">Isolation: sessions/tabs/history/proxy/tests are partitioned per profile (backend SQLite + local store). Full cookie/storage isolation needs a native host engine.</p>
    </div></div>`;
}
function vTests(m){
  const prof=S.profiles.find(p=>p.id===S.activeProfileId)||S.profiles[0];
  m.innerHTML=`<header class="top"><div><h2>Test Center</h2><div class="muted">QA navigation tests · profile: ${esc(prof?.name||'—')}</div></div></header>
  <div class="section"><div class="section-head"><div class="ic">${LI('play',20)}</div><div><h3>Create &amp; Run Test</h3><p>Fetches the target URL, measures status/latency/size/title, stores the result</p></div></div>
    <div class="section-body">
      <div class="field-grid">
        <div><label>Test Name</label><input id="tt-name" placeholder="Homepage smoke test"></div>
        <div><label>Target URL</label><input id="tt-url" placeholder="https://example.com/"></div>
      </div>
      <button class="btn full" data-act="test-run">${LI('play',14)} Run Test</button>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('flask-conical',20)}</div><div><h3>Test Results</h3><p>${S.tests.length} test(s)</p></div></div>
    <div class="section-body">
    ${S.tests.map(ts=>`<div class="nested">
      <div class="row between"><b>${esc(ts.name||ts.test_name||'Test')}</b><span class="chip ${ts.status==='passed'?'green':ts.status==='failed'?'red':ts.status==='running'?'amber':'grey'}">${esc(ts.status||'pending')}</span></div>
      <p class="muted" style="margin:4px 0">${esc(ts.url||ts.target_url||'')}${ts.startedAt?` · ${new Date(ts.startedAt).toLocaleString()}`:''}<br>${esc(ts.result||ts.error||'')}</p>
      ${ts.log?`<details><summary class="muted">Execution log</summary><pre style="white-space:pre-wrap;font-size:11.5px">${esc(fmtLog(ts.log))}</pre></details>`:''}
      <div class="btn-row"><button class="btn danger" data-act="test-delete" data-id="${ts.id}">Delete Test</button></div>
    </div>`).join('')||'<p class="muted">No tests yet — create one above.</p>'}
    </div></div>`;
}
function vSchedules(m){
  const c={tabCount:S.settings.defaultTabs,refreshSec:S.settings.defaultRefreshSec||30,scrollSec:S.settings.defaultScrollSec||10};
  const timeVal=$('#sc-time')?.value||'09:00';
  const fmt12=(v)=>{ const [h,mi]=String(v).split(':').map(Number); return `${String((h%12)||12).padStart(2,'0')}:${String(mi).padStart(2,'0')} ${h>=12?'PM':'AM'}`; };
  m.innerHTML=`<header class="top"><div><h2>Schedules</h2></div></header>
  <div class="section"><div class="section-head"><div class="ic">${LI('rotate-cw-clock',20)}</div><div><h3>New Schedule</h3><p>Run an automation at a set time</p></div></div>
    <div class="section-body">
      <label>URL</label><input id="sc-url" value="https://example.com">
      <label>Repeat</label><select id="sc-repeat"><option>Daily</option><option>Weekdays</option><option>Weekends</option><option>Once</option></select>
      <label>Time</label>
      <button type="button" class="icon-btn" id="sc-time-btn" data-act="open-time-modal" style="min-width:168px;justify-content:flex-start;gap:8px">${LI('hourglass-cog',14)} <span id="sc-time-label">${fmt12(timeVal)}</span></button>
      <input id="sc-time" type="hidden" value="${timeVal}">
      <div class="field-grid">
        <div><label>Tabs</label><div class="stepper"><button class="icon-btn" data-act="sc-tabs-minus">−</button><span class="count" id="sc-tabs">${c.tabCount}</span><button class="icon-btn" data-act="sc-tabs-plus">+</button></div></div>
        <div><label>Run duration (minutes · 0 = unlimited)</label><input id="sc-duration" type="number" min="0" value="0"></div>
      </div>
      <div class="field-grid">
        <div><label for="sc-refresh">Refresh (s)</label><select id="sc-refresh" aria-label="Refresh interval (seconds)" data-gwidth="140">${secSelectHtml(REFRESH_PRESETS,c.refreshSec,30)}</select></div>
        <div><label for="sc-scroll">Scroll (s)</label><select id="sc-scroll" aria-label="Scroll interval (seconds)" data-gwidth="140">${secSelectHtml(SCROLL_PRESETS,c.scrollSec,10)}</select></div>
      </div>
      <label>Browser mode</label><select id="sc-mode"><option>MOBILE</option><option>DESKTOP</option></select>
      <div class="toggle-group" style="margin-top:12px">
        <div class="toggle"><span>Device spoofing (different device per tab)</span><input type="checkbox" id="sc-spoof"></div>
        <div class="toggle"><span>Per-tab proxy</span><input type="checkbox" id="sc-proxy"></div>
        <div class="toggle"><span>Rotate proxy on</span><input type="checkbox" id="sc-rotate-proxy"></div>
      </div>
      <label>Workflow mode</label><select id="sc-preset">${WORKFLOW_MODES.map(m=>`<option value="${esc(m)}"${m==='Manual step'?' selected':''}>${esc(m)}</option>`).join('')}</select>
      <label>Main URL (URL Killer only)</label><input id="sc-mainurl" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://the-real-site.com/page">
      <button type="button" class="specular-button specular-button--lg full" data-act="save-schedule"><span class="specular-button__label">Create Schedule</span></button>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('rotate-cw-clock',20)}</div><div><h3>Your Schedules</h3><p>${S.schedules.length} schedule(s)</p></div></div>
    <div class="section-body">
    ${S.schedules.map(sc=>`<div class="nested"><div class="row between"><b>${LI('rotate-cw-clock',12)} ${String(sc.hour).padStart(2,'0')}:${String(sc.minute).padStart(2,'0')} — ${esc(sc.url)}</b><span class="chip ${sc.enabled?'green':'grey'}">${sc.enabled?'Enabled':'Disabled'}</span></div>
      <p class="muted">${esc(sc.repeat)} · ${sc.tabCount||1} tab(s)${sc.runMinutes?` · runs ${sc.runMinutes} min`:''} · ${esc(sc.browserMode||'MOBILE')}${sc.enableProxy?' · proxy':''}${sc.enableSpoofing?' · spoofing':''}${sc.lastRunAt?` · Last run ${new Date(sc.lastRunAt).toLocaleString()}`:''}</p>
      <div class="row"><button class="btn secondary" data-act="toggle-schedule" data-id="${sc.id}">${sc.enabled?'Disable':'Enable'}</button><button class="btn danger" data-act="delete-schedule" data-id="${sc.id}">Delete Schedule?</button></div></div>`).join('')||'<p class="muted">No schedules</p>'}
    </div></div>
  <div id="sc-time-modal" class="modal-back" aria-hidden="true"><div class="modal-card">
    <div id="sc-time-wheel"></div>
    <button type="button" class="specular-button specular-button--md full" data-act="close-time-modal"><span class="specular-button__label">Done</span></button>
  </div></div>`;
  const twEl=$('#sc-time-wheel');
  if(twEl && window.TimeWheel && !twEl.dataset.mounted){
    twEl.dataset.mounted='1';
    new TimeWheel(twEl,{ defaultValue:$('#sc-time')?.value||'09:00', format:'12h', surfaceColor:'rgba(255,255,255,.07)', selectionColor:'rgba(255,255,255,.14)', inkColor:'#ffffff',
      onChange:v=>{ const inp=$('#sc-time'); if(inp) inp.value=v; const lb=$('#sc-time-label'); if(lb) lb.textContent=fmt12(v); } });
  }
}
function vProxies(m){
  window._pxEditIdx=-1;
  const all=S.myProxies||[];
  const enabled=all.filter(p=>p.enabled!==false);
  const workingN=all.filter(p=>p.exitIp).length;
  const tabN=S.settings.defaultTabs||2;
  const cards=all.map((p,i)=>proxyCardHtml(p,i)).join('');
  const detProxies=all.filter(p=>p.detectState==='detected');
  const detList=(S.pdLast||detProxies.length)?`<div class="nested"><b>Detected proxies (${detProxies.length})</b>${detProxies.length?`<p class="muted" style="line-height:1.6">${detProxies.map(p=>`${LI('ban',12)} <b>${esc(p.name||p.host)}</b> · ${esc(p.host)}:${p.port}${p.detectSnippet?` <span class="muted">— “${esc(p.detectSnippet.slice(0,90))}”</span>`:''}`).join('<br>')}</p>`:'<p class="muted">No checked proxy showed a detection message.</p>'}</div>`:'';
  const verified=enabled.filter(p=>p.exitIp&&!p.testedError);
  const untested=enabled.filter(p=>!p.exitIp&&!p.testedError);
  const failed=enabled.filter(p=>p.testedError);
  const pool=[...verified,...untested];
  const assign=pool.length?Array.from({length:tabN},(_,i)=>{const p=pool[i%pool.length];
      return `${p.exitIp?CHK(12):LI('loader',12)} Tab ${i+1} → ${esc(p.name||('Proxy '+(all.indexOf(p)+1)))} (${esc(p.host)}:${p.port})${i>=pool.length?' <span class="muted">(share)</span>':''}`;
    }).join('<br>'):'';
  m.innerHTML=`<header class="top"><div><h2>Proxy Vault</h2><div class="muted">Your proxy store — every tab takes its IP from here</div></div></header>
  <div class="section"><div class="section-head"><div class="ic">${WP(20)}</div><div><h3>How it works</h3><p>In plain words</p></div></div>
    <div class="section-body">
      <p style="margin:4px 0">1) Keep all your proxies here — 5, 10, 18, as many as you like (with username/password).</p>
      <p style="margin:4px 0">2) In a session, turn <b>Per-tab Proxy ON</b> and press Start: each tab takes one proxy from this list: <b>Tab 1 → Proxy 1, Tab 2 → Proxy 2…</b> meaning a <b>different IP for every tab</b>.</p>
      <p style="margin:4px 0">3) If there are more tabs than proxies (say 5 tabs, 2 proxies): proxies are <b>shared</b> (Tab 3 gets Proxy 1 again), and the rest may fall back to <b>free public proxies</b>. A dead proxy is skipped and the next one is tried; if all fail, a tab uses your own IP — the Exit IP is shown clearly in the Monitor.</p>
      <p class="muted" style="margin:4px 0">Saved: <b>${all.length}</b> · Enabled: <b>${enabled.length}</b> · Working (last test): <b>${workingN}</b> · Detected: <b>${detProxies.length}</b></p>
      <button class="btn secondary full" data-act="px-test-all">${CHK(14)} Test All Proxies</button>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${LI('globe',20)}</div><div><h3>Proxy detection test</h3><p>Open your link through EVERY saved proxy — see which ones get flagged</p></div></div>
    <div class="section-body">
      <label>Page link to check</label>
      <input id="pd-url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://example.com/page" value="${esc(S.pdUrl||'')}">
      <p class="muted" style="margin:6px 0">Every saved proxy (enabled or disabled) opens this page one by one with a real mobile device identity — same as automation tabs. If the page shows “proxy detected” / “VPN detected” or a block page, that proxy is marked ${LI('ban',12)} in the Vault below, and automation tries clean proxies first and auto-switches away from flagged IPs. A detected proxy shows only <b>Delete Proxy</b> and <b>Stay Proxy</b>; pressing Stay brings back the normal 4 buttons, while the DETECTED mark stays until a clean check clears it. The Test All Proxies button above stays exactly as it is.</p>
      <div class="btn-row">
        <button class="btn secondary" data-act="pd-run" ${_pdRunning?'disabled':''}>${CHK(14)} ${_pdRunning?'Checking…':'Check all saved proxies'}</button>
        <button class="btn danger" data-act="pd-stop" id="pd-stop-btn" style="${_pdRunning?'':'display:none'}">Stop</button>
      </div>
      <div id="pd-result" class="muted" style="margin:8px 0">${_pdRunning?'Check in progress — keep this page open.':(S.pdLast?`Last check: ${LI('ban',12)} ${S.pdLast.detected||0} detected · ${CHK(12)} ${S.pdLast.clean||0} clean · ${LI('triangle-alert',12)} ${S.pdLast.blocked||0} blocked · ${LI('x',12)} ${S.pdLast.error||0} failed — ${esc(S.pdLast.url||'')}`:'')}</div>
      ${detList}
    </div></div>
  <div class="section"><div class="section-head"><div class="ic">${WP(20)}</div><div><h3>Add a Proxy</h3><p>A form like Super Proxy</p></div></div>
    <div class="section-body">
      <label>Profile name</label><input id="px-name" placeholder="e.g. US Proxy 1">
      <label>Protocol</label><select id="px-proto"><option value="socks5">SOCKS5</option><option value="http">HTTP</option></select>
      <label>Server (IP or hostname)</label><input id="px-host" placeholder="203.0.113.9">
      <label>Port</label><input id="px-port" type="number" placeholder="1080">
      <label>Authentication method</label><select id="px-auth"><option value="none">None</option><option value="userpass" selected>Username / Password</option></select>
      <div class="px-authrow"><label>Username</label><input id="px-user" placeholder="your-username" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"></div>
      <div class="px-authrow"><label>Password</label><input id="px-pass" type="password" placeholder="your-password" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"><label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-size:13px"><input type="checkbox" id="px-showpass" style="width:auto;margin:0" onchange="var e=document.getElementById('px-pass'); if(e) e.type=this.checked?'text':'password'"> Show password</label></div>
      <label>DNS resolution</label><select id="px-dns"><option value="proxy" selected>Proxy — the proxy server resolves the website name (recommended)</option><option value="direct">Direct</option></select>
      <div id="px-test-result" class="muted" style="margin:8px 0"></div>
      <div class="btn-row"><button class="btn secondary" data-act="px-test">${CHK(14)} Test Connection</button><button type="button" class="specular-button specular-button--md" data-act="px-save"><span class="specular-button__label">＋ Save Proxy</span></button></div>
      <details style="margin-top:10px"><summary class="muted">Same username &amp; password for all saved proxies?</summary>
        <p class="muted">Type your working Username and Password in the two fields above, then press this — it applies that login to every saved proxy (an automatic backup is taken first) and tests all of them right away.</p>
        <button class="btn secondary full" data-act="px-apply-all">Apply this login to all saved proxies &amp; test all</button>
      </details>
    </div></div>
  ${(S._pxBackup&&S._pxBackup.list?.length)?`<div class="section"><div class="section-head"><div class="ic">${LI('refresh-ccw',20)}</div><div><h3>Proxy Backup</h3><p>${S._pxBackup.list.length} prox${S._pxBackup.list.length===1?'y':'ies'} saved ${new Date(S._pxBackup.ts).toLocaleString()}</p></div></div>
    <div class="section-body"><p class="muted">Automatic snapshot taken before the last bulk change. Restoring merges the missing entries back (nothing current is removed). Same IP with a different login is added as a separate entry.</p>
    <button class="btn secondary" data-act="px-restore">Restore backup</button></div></div>`:''}
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-save-check" aria-hidden="true"><path d="M12.5 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h10.2a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4v4.35"/><path d="m16 19 2 2 4-4"/><path d="M17 15.13V14a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/></svg></div><div><h3>Saved Proxies (${all.length})</h3><p>Disabled proxies are not assigned to tabs</p></div></div>
    <div class="section-body">
      ${cards||'<p class="muted">No proxies yet — fill the form above to add your first proxy (use bulk import below to add many at once).</p>'}
      <div class="nested"><b>Tab assignment preview</b> <span class="muted">(based on the ${tabN} tabs in Settings — at most ${tabN} proxies are used)</span><br>
        <span class="muted">${CHK(12)} Verified ${verified.length} · ${LI('loader',12)} Untested ${untested.length} · ${LI('x',12)} Failed ${failed.length} (not assigned — Test again to bring them back)</span><br>${assign||'<span class="muted">No usable proxy</span>'}</div>
      <details style="margin-top:10px"><summary class="muted">Advanced: bulk import (10/18 proxies at once)</summary>
        <p class="muted">One proxy per line. Format: <code>ip:port</code> · <code>user:pass@ip:port</code> · <code>ip:port:user:pass</code> · <code>socks5://user:pass@ip:port</code></p>
        <textarea id="my-proxies" rows="6" placeholder="1.2.3.4:1080&#10;user:pass@5.6.7.8:1080">${esc(all.map(p=>(proxyCanonical(p)||'').replace(/^[a-z]+:\/\//i,'')).join('\n'))}</textarea>
        <button class="btn secondary full" data-act="save-my-proxies">Import &amp; Replace All</button></details>
    </div></div>`;
}
function vDevices(m){
  const all=[...MOBILE_DEVICES,...DESKTOP_DEVICES];
  const isMobile=d=>d.platform==='Linux armv8l'||d.platform==='iPhone';
  const devCard=(d)=>`<div class="card"><b>${esc(d.name)}</b><div class="muted">Model: ${esc(d.model||'')} · OS: ${esc(d.os||'')} · Chrome: ${esc(d.chrome||'')}</div>
    <div class="kv"><span>Chipset</span><b>${esc(d.chipset||'')}</b></div>
    <div class="kv"><span>Viewport</span><b>${d.w}×${d.h} (DPR ${d.dpr})</b></div>
    <div class="kv"><span>Physical resolution</span><b>${d.resW}×${d.resH}</b></div>
    <div class="kv"><span>CPU</span><b>${d.cores} cores · RAM ${d.ram} GB</b></div>
    <div class="kv"><span>GPU</span><b>${esc(d.gpuV)} · ${esc(d.gpuR)}</b></div>
    <div class="kv"><span>Platform / vendor / language</span><b>${esc(d.platform||'')} · ${esc(d.vendor||'')} · ${esc(d.lang||'')}</b></div>
    <div class="kv"><span>User agent</span><b style="word-break:break-all">${esc(d.ua||'')}</b></div></div>`;
  const sec=(title,items,ic)=>`<div class="section"><div class="section-head"><div class="ic">${ic}</div><div><h3>${title} (${items.length})</h3><p>Real device details used for per-tab spoofing</p></div></div>
    <div class="section-body">${items.map(devCard).join('')}</div></div>`;
  const mobIco='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-smartphone" aria-hidden="true"><path d="M17 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/><path d="M15 9H9"/><path d="M15 13H9"/><path d="M9 17h6"/></svg>';
  const deskIco='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-monitor" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/></svg>';
  const nMob=all.filter(isMobile).length;
  m.innerHTML=`<header class="top"><div><h2>Device Catalogue</h2><div class="muted">${all.length} real device profiles (${nMob} mobile + ${all.length-nMob} desktop)</div></div></header>
  ${sec('Mobile devices',all.filter(isMobile),mobIco)}
  ${sec('Desktop devices',all.filter(d=>!isMobile(d)),deskIco)}
  <p class="muted">Each tab uses one device profile: UA, viewport, DPR, platform, language and JS-level navigator spoof match the profile. The “Your real device (no spoofing)” mode is separate.</p>`;
}
function vProfile(m){
  const u=S.user;
  const life={sessions:S.sessions.length, tabs:S.sessions.reduce((a,s)=>a+(s.tabs?.length||0),0)};
  m.innerHTML=`<header class="top"><div><h2>Profile</h2></div></header>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-circle-user-round preview-icon"><path d="M17.925 20.056a6 6 0 0 0-11.851.001"/><circle cx="12" cy="11" r="4"/><circle cx="12" cy="12" r="10"/></svg></div><div><h3>Account</h3><p>Signed-in local profile</p></div></div>
    <div class="section-body">
      <div class="row" style="margin-top:8px"><div class="avatar">${esc((u?.name||'?')[0])}</div><div><b>${esc(u?.name||'')}</b><div class="muted">${esc(u?.email||'')}</div></div></div>
      <div class="kv" style="margin-top:10px"><span class="muted">Sessions created</span><b>${life.sessions}</b></div>
      <div class="kv"><span class="muted">Tabs run</span><b>${life.tabs}</b></div>
      <div class="kv"><span class="muted">Local accounts</span><b>1</b></div>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns-3-cog preview-icon"><path d="M10.6 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5.6"/><path d="m14.305 19.53.923-.382"/><path d="M15 3v7.6"/><path d="m15.229 16.852-.924-.383"/><path d="m16.852 15.228-.383-.923"/><path d="m16.852 20.772-.383.924"/><path d="m19.148 15.228.383-.923"/><path d="m19.53 21.696-.382-.924"/><path d="m20.773 16.852.922-.383"/><path d="m20.773 19.148.922.383"/><path d="M9 3v18"/><circle cx="18" cy="18" r="3"/></svg></div><div><h3>Preferences</h3><p>Defaults for new automations &amp; appearance</p></div></div>
    <div class="section-body">
      <div class="field-grid">
        <div><label>Default Tabs</label><input id="pf-tabs" type="number" value="${S.settings.defaultTabs}"></div>
        <div><label for="pf-refresh">Default Refresh (s)</label><select id="pf-refresh" aria-label="Default refresh interval (seconds)" data-gwidth="140">${secSelectHtml(REFRESH_PRESETS,S.settings.defaultRefreshSec||30,30)}</select></div>
        <div><label for="pf-scroll">Default Scroll (s)</label><select id="pf-scroll" aria-label="Default scroll interval (seconds)" data-gwidth="140">${secSelectHtml(SCROLL_PRESETS,S.settings.defaultScrollSec||10,10)}</select></div>
      </div>
      <div class="toggle-group" style="margin-top:12px"><div class="toggle"><span>${LI('bell',14)} Notifications</span><input type="checkbox" id="pf-notif" ${S.settings.notifications?'checked':''}></div></div>
      <p id="pf-notif-status" class="muted" style="margin:6px 0">${notifStatusText()}</p>
      <button class="btn full" data-act="save-profile">Save Settings</button>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-box preview-icon"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg></div><div><h3>Storage &amp; Backup</h3><p>Export everything as autopilot-backup.json</p></div></div>
    <div class="section-body">
      <div class="kv"><span class="muted">Included</span><b>Sessions · Schedules · Settings</b></div>
      <div class="kv"><span class="muted">Advanced (native only)</span><b>Fingerprint · Shizuku/root · Real tunnels</b></div>
      <div class="btn-row"><button class="btn secondary" data-act="export-backup">${LI('download',14)} Export Backup</button></div>
    </div></div>
  <div class="section"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-loader preview-icon"><path d="M12 2v4"/><path d="m16.2 7.8 2.9-2.9"/><path d="M18 12h4"/><path d="m16.2 16.2 2.9 2.9"/><path d="M12 18v4"/><path d="m4.9 19.1 2.9-2.9"/><path d="M2 12h4"/><path d="m4.9 4.9 2.9 2.9"/></svg></div><div><h3>Diagnostics</h3><p>Live self-test — backend, fetch, iframe automation, devices, proxy</p></div></div>
    <div class="section-body"><button class="btn secondary full" data-act="selftest">${LI('play',14)} Run Self-Test (all functions)</button><div id="selftest-result" style="margin-top:10px"></div></div></div>
  <div class="section danger"><div class="section-head"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-square-arrow-right-exit preview-icon"><path d="M11 12h10"/><path d="m17 16 4-4-4-4"/><path d="M21 6.33V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-1.33"/></svg></div><div><h3>Sign Out</h3><p>Stops any active automation first</p></div></div>
    <div class="section-body"><button class="btn danger full" data-act="sign-out">Sign Out</button></div></div>`;
}

/* ---------------- real per-tab automation engine ----------------
   Each tab: own device profile (UA/viewport/platform/lang + JS-level
   navigator spoof) and, when proxy is enabled, own SOCKS5 proxy fetched
   + verified through the backend => distinct exit IP per tab where a
   working proxy is available. Pages are fetched server-side (backend
   /v1/fetch) so X-Frame-Options/CORS don't block them, then driven the
   same way the original drives WebViews: scroll / click / extract / JS. */
const timers={}; // sessionId -> [timeoutId]
function log(s,label,message){ s.logs.push({ts:now(),label,message}); if(s.logs.length>200)s.logs.splice(0,s.logs.length-200); s.lastHeartbeat=now(); }
const MOBILE_DEVICES =[
  {"name":"Google Pixel 7", "chipset":"Google Tensor G2", "ua":"Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"Pixel 7", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G710 MC10, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy S24", "chipset":"Qualcomm Snapdragon 8 Gen 3", "ua":"Mozilla/5.0 (Linux; Android 14; SM-S928) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-S928", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":891, "dpr":3.5, "resW":1440, "resH":3120, "cores":8, "ram":12, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Xclipse 940, OpenGL ES 3.2)"},
  {"name":"Nothing Phone (2)", "chipset":"Qualcomm Snapdragon 740G", "ua":"Mozilla/5.0 (Linux; Android 13; A065) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Mobile Safari/537.36", "model":"A065", "os":"Android 13", "chrome":"119.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-GB", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":12, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno (TM) 740, OpenGL ES 3.2)"},
  {"name":"Apple iPhone 15 Pro", "chipset":"Apple A17 Pro", "ua":"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "model":"iPhone15,2", "os":"iOS 17", "chrome":"17.0", "platform":"iPhone", "vendor":"Apple Computer, Inc.", "lang":"en-US", "w":393, "h":852, "dpr":3, "resW":1179, "resH":2556, "cores":6, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Apple Inc.", "gpuR":"Apple GPU"},
  {"name":"Xiaomi 14", "chipset":"Qualcomm Snapdragon 8 Gen 3", "ua":"Mozilla/5.0 (Linux; Android 14; 23127PN0CC) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"23127PN0CC", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":12, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno (TM) 750, OpenGL ES 3.2)"},
  {"name":"OnePlus 12", "chipset":"Qualcomm Snapdragon 8 Gen 3", "ua":"Mozilla/5.0 (Linux; Android 14; CPH2581) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"CPH2581", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":891, "dpr":3.5, "resW":1440, "resH":3120, "cores":8, "ram":16, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno (TM) 750, OpenGL ES 3.2)"},
  {"name":"Walton NexG N73 (yours)", "chipset":"Unverified (Walton NexG N73)", "ua":"Mozilla/5.0 (Linux; Android 13; NexG N73) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0 Mobile Safari/537.36", "model":"NexG N73", "os":"Android 13", "chrome":"118.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":360, "h":800, "dpr":2, "resW":720, "resH":1600, "cores":8, "ram":4, "memory":4, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)"},
  {"name":"Google Pixel 8", "chipset":"Google Tensor G3", "ua":"Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Mobile Safari/537.36", "model":"Pixel 8", "os":"Android 14", "chrome":"121.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":9, "ram":16, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Immortalis-G715s MC10, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A55 5G", "chipset":"Samsung Exynos 1480", "ua":"Mozilla/5.0 (Linux; Android 14; SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A556E", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Xclipse 530, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A15 5G", "chipset":"MediaTek Dimensity 6100 Plus", "ua":"Mozilla/5.0 (Linux; Android 14; SM-A156E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A156E", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A05s", "chipset":"Qualcomm Snapdragon 680", "ua":"Mozilla/5.0 (Linux; Android 13; SM-A057F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A057F", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":4, "memory":4, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno 610, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy S24 Ultra", "chipset":"Qualcomm Snapdragon 8 Gen 3", "ua":"Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-S928B", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":891, "dpr":3.5, "resW":1440, "resH":3120, "cores":8, "ram":12, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno 750, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A25 5G", "chipset":"Samsung Exynos 1280", "ua":"Mozilla/5.0 (Linux; Android 14; SM-A256E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A256E", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G68, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A56 5G", "chipset":"Samsung Exynos 1580", "ua":"Mozilla/5.0 (Linux; Android 15; SM-A566E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A566E", "os":"Android 15", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Xclipse 540, OpenGL ES 3.2)"},
  {"name":"Samsung Galaxy A16 5G", "chipset":"Samsung Exynos 1330", "ua":"Mozilla/5.0 (Linux; Android 14; SM-A166E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"SM-A166E", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":384, "h":832, "dpr":2.8125, "resW":1080, "resH":2340, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G68 MC2, OpenGL ES 3.2)"},
  {"name":"Redmi Note 13 5G", "chipset":"MediaTek Dimensity 6080", "ua":"Mozilla/5.0 (Linux; Android 13; 2312DRAABG) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"2312DRAABG", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)"},
  {"name":"Redmi Note 13 Pro 5G", "chipset":"Qualcomm Snapdragon 7S Gen 2", "ua":"Mozilla/5.0 (Linux; Android 13; 2312DRA50G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"2312DRA50G", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":407, "h":904, "dpr":3, "resW":1220, "resH":2712, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno 710, OpenGL ES 3.2)"},
  {"name":"Redmi 13C", "chipset":"MediaTek Helio G85", "ua":"Mozilla/5.0 (Linux; Android 13; 23106RN0DA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"23106RN0DA", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":360, "h":800, "dpr":2, "resW":720, "resH":1600, "cores":8, "ram":4, "memory":4, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)"},
  {"name":"POCO X6 Pro", "chipset":"MediaTek Dimensity 8300 Ultra", "ua":"Mozilla/5.0 (Linux; Android 14; 2311DRK48G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"2311DRK48G", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":407, "h":904, "dpr":3, "resW":1220, "resH":2712, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G615 MC6, OpenGL ES 3.2)"},
  {"name":"Redmi Note 14", "chipset":"MediaTek Helio G99 Ultra", "ua":"Mozilla/5.0 (Linux; Android 14; 24117RN76G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"24117RN76G", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)"},
  {"name":"Redmi 14C", "chipset":"MediaTek Helio G81-Ultra", "ua":"Mozilla/5.0 (Linux; Android 14; 2409BRN2CA) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"2409BRN2CA", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":360, "h":820, "dpr":2, "resW":720, "resH":1640, "cores":8, "ram":4, "memory":4, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)"},
  {"name":"Realme C55", "chipset":"MediaTek Helio G88", "ua":"Mozilla/5.0 (Linux; Android 13; RMX3710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"RMX3710", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)"},
  {"name":"Realme C63", "chipset":"Unisoc Tiger T612", "ua":"Mozilla/5.0 (Linux; Android 14; RMX3939) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"RMX3939", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":360, "h":800, "dpr":2, "resW":720, "resH":1600, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57, OpenGL ES 3.2)"},
  {"name":"Realme 12 5G", "chipset":"MediaTek Dimensity 6100 Plus", "ua":"Mozilla/5.0 (Linux; Android 14; RMX3999) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"RMX3999", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G57 MC2, OpenGL ES 3.2)"},
  {"name":"Vivo Y28", "chipset":"MediaTek Helio G85", "ua":"Mozilla/5.0 (Linux; Android 14; V2352) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"V2352", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":360, "h":804, "dpr":2, "resW":720, "resH":1608, "cores":8, "ram":6, "memory":6, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)"},
  {"name":"Vivo V30", "chipset":"Qualcomm Snapdragon 7 Gen 3", "ua":"Mozilla/5.0 (Linux; Android 14; V2318) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"V2318", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":420, "h":933, "dpr":3, "resW":1260, "resH":2800, "cores":8, "ram":12, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno 720, OpenGL ES 3.2)"},
  {"name":"OPPO A18", "chipset":"MediaTek Helio G85", "ua":"Mozilla/5.0 (Linux; Android 13; CPH2591) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"CPH2591", "os":"Android 13", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-IN", "w":360, "h":806, "dpr":2, "resW":720, "resH":1612, "cores":8, "ram":4, "memory":4, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G52 MC2, OpenGL ES 3.2)"},
  {"name":"OnePlus Nord CE4 Lite", "chipset":"Qualcomm Snapdragon 695 5G", "ua":"Mozilla/5.0 (Linux; Android 14; CPH2619) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"CPH2619", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Adreno 619, OpenGL ES 3.2)"},
  {"name":"Nothing Phone (2a)", "chipset":"MediaTek Dimensity 7200 Pro", "ua":"Mozilla/5.0 (Linux; Android 14; A142) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"A142", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-GB", "w":413, "h":919, "dpr":2.625, "resW":1084, "resH":2412, "cores":8, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Mali-G610 MC4, OpenGL ES 3.2)"},
  {"name":"Google Pixel 8a", "chipset":"Google Tensor G3", "ua":"Mozilla/5.0 (Linux; Android 14; G8HNN) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36", "model":"G8HNN", "os":"Android 14", "chrome":"120.0", "platform":"Linux armv8l", "vendor":"Google Inc.", "lang":"en-US", "w":411, "h":914, "dpr":2.625, "resW":1080, "resH":2400, "cores":9, "ram":8, "memory":8, "touch":5, "colorDepth":24, "gpuV":"Google Inc. (ARM)", "gpuR":"ANGLE (ARM, Immortalis-G715s MC10, OpenGL ES 3.2)"}
];
const DESKTOP_DEVICES =[
  {"name":"Windows 11 \u00b7 Chrome", "chipset":"Windows 11", "ua":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", "model":"Windows 11 \u00b7 Chrome", "os":"Windows 11", "chrome":"120.0", "platform":"Win32", "vendor":"Google Inc.", "lang":"en-US", "w":1920, "h":1080, "dpr":1, "resW":1920, "resH":1080, "cores":12, "ram":16, "memory":8, "touch":0, "colorDepth":24, "gpuV":"Google Inc. (NVIDIA)", "gpuR":"ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"},
  {"name":"macOS \u00b7 Safari", "chipset":"macOS 14", "ua":"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "model":"macOS \u00b7 Safari", "os":"macOS 14", "chrome":"17.0", "platform":"MacIntel", "vendor":"Apple Computer, Inc.", "lang":"en-US", "w":1440, "h":900, "dpr":2, "resW":1440, "resH":900, "cores":10, "ram":16, "memory":8, "touch":0, "colorDepth":30, "gpuV":"Apple Inc.", "gpuR":"Apple M2"},
  {"name":"Linux \u00b7 Chrome", "chipset":"Linux", "ua":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36", "model":"Linux \u00b7 Chrome", "os":"Linux", "chrome":"120.0", "platform":"Linux x86_64", "vendor":"Google Inc.", "lang":"en-GB", "w":1366, "h":768, "dpr":1, "resW":1366, "resH":768, "cores":8, "ram":8, "memory":8, "touch":0, "colorDepth":24, "gpuV":"Google Inc. (Intel)", "gpuR":"ANGLE (Intel, Mesa Intel(R) UHD Graphics 620, OpenGL 4.6)"}
];
const COUNTRY_TZ={US:'America/New_York',CA:'America/Toronto',MX:'America/Mexico_City',BR:'America/Sao_Paulo',AR:'America/Argentina/Buenos_Aires',
 GB:'Europe/London',DE:'Europe/Berlin',FR:'Europe/Paris',NL:'Europe/Amsterdam',ES:'Europe/Madrid',IT:'Europe/Rome',PL:'Europe/Warsaw',RU:'Europe/Moscow',TR:'Europe/Istanbul',
 BD:'Asia/Dhaka',IN:'Asia/Kolkata',PK:'Asia/Karachi',JP:'Asia/Tokyo',KR:'Asia/Seoul',CN:'Asia/Shanghai',HK:'Asia/Hong_Kong',SG:'Asia/Singapore',TH:'Asia/Bangkok',VN:'Asia/Ho_Chi_Minh',
 ID:'Asia/Jakarta',MY:'Asia/Kuala_Lumpur',PH:'Asia/Manila',AE:'Asia/Dubai',SA:'Asia/Riyadh',IL:'Asia/Jerusalem',IR:'Asia/Tehran',
 AU:'Australia/Sydney',NZ:'Pacific/Auckland',ZA:'Africa/Johannesburg',NG:'Africa/Lagos',EG:'Africa/Cairo',KE:'Africa/Nairobi'};
function proxyTz(p){ if(!p) return null; return p.tz || COUNTRY_TZ[String(p.country||'').toUpperCase()] || null; }
function tabSeed(tabId){ let h=0; for(const ch of String(tabId)) h=(h*31+ch.charCodeAt(0))>>>0; return (h%997)+1; }
function snapshotPx(){
  // Keep a union of the current list AND older backup entries so a working
  // login isn't lost from backup history after several bulk changes.
  const prev=(S._pxBackup&&S._pxBackup.list)||[];
  const cur=JSON.parse(JSON.stringify(S.myProxies||[]));
  const id=p=>`${p.host}:${p.port}|${p.username||''}|${p.password||''}`;
  const have=new Set(cur.map(id));
  for(const px of prev){ const k=id(px); if(!have.has(k)){ cur.push(px); have.add(k); } }
  S._pxBackup={ts:Date.now(), list:cur};
}
function fingerprintFor(t){
  const d=t?.device; if(!d || /^Your real device/.test(d.name||'')) return null;
  return { ...d, seed: tabSeed(t.tabId), timezone: t.proxy ? proxyTz(t.proxy) : null }; // no proxy -> keep the phone's real timezone
}
function deviceFor(i,cfg){
  if(!cfg.enableSpoofing) return {name:'Your real device (no spoofing)',ua:navigator.userAgent,platform:navigator.platform||'',vendor:'',lang:navigator.language||'en-US',w:screen.width,h:screen.height};
  const pool = cfg.browserMode==='DESKTOP'||cfg.desktopMode ? DESKTOP_DEVICES : MOBILE_DEVICES;
  return pool[i%pool.length];
}
async function apiLong(path,opts={},ms=25000){
  try{ const r=await fetch(path,{headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(ms),...opts}); if(!r.ok) return null; return await r.json(); }catch{ return null; }
}
async function getWorkingProxies(country,need,s){
  // User's own proxies first (with username/password) — distinct exit IPs.
  // Probe = REAL handshake + REAL exit-IP check on the backend, one by one
  // for own proxies so the Monitor screen shows live progress.
  const profileMine=(s&&S.profileProxies&&s.profileId&&S.profileProxies[s.profileId])||[];
  const mineAll=[...profileMine,...(S.myProxies||[])].filter(p=>p&&p.host&&p.port&&p.enabled!==false);
  // ✅ last test passed first, then untested; ❌ failed ones are skipped (retest brings them back).
  // Proxies flagged as detected/blocked for this session's site go LAST, so clean
  // IPs fill the tabs first and a flagged IP is only used if nothing clean is left.
  const sessionUrl=(s&&(s.url||(s.tabs||[])[0]?.url))||'';
  const cleanMine=mineAll.filter(p=>!proxyBadForUrl(p,sessionUrl));
  const flaggedMine=mineAll.filter(p=>proxyBadForUrl(p,sessionUrl));
  if(flaggedMine.length&&s) log(s,'Proxy',`${flaggedMine.length} proxy(ies) marked detected/blocked for ${urlHost(sessionUrl)} — trying clean proxies first`);
  const mine=[...cleanMine.filter(p=>p.exitIp&&!p.testedError), ...cleanMine.filter(p=>!p.exitIp&&!p.testedError), ...cleanMine.filter(p=>p.testedError),
    ...flaggedMine.filter(p=>p.exitIp&&!p.testedError), ...flaggedMine.filter(p=>!p.exitIp&&!p.testedError), ...flaggedMine.filter(p=>p.testedError)];
  const working=[]; const seenIp=new Set(); const seenKey=new Set();
  const setPxState=(phase,label,extra)=>{
    if(!s) return;
    s._proxyState={phase,label,startedAt:(s._proxyState&&s._proxyState.startedAt)||Date.now(),...(extra||{})};
    if(view==='monitor'&&monitorId===s.id) render();
  };
  const absorb=(x,cand)=>{
    if(!x||!x.ok||!x.ip||!cand) return false;
    const key=proxyCanonical(cand); if(seenKey.has(key)||seenIp.has(x.ip)) return false;
    seenKey.add(key); seenIp.add(x.ip);
    const creds=x.noAuth?{username:'',password:'',ipAuth:true}:{};
    working.push({...cand,...creds,protocol:x.protocol||cand.protocol,ip:x.ip,latencyMs:x.latencyMs,country:x.country||cand.country||'ZZ',tz:x.tz||cand.tz||null,proxy:key});
    if(s) log(s,'Proxy',`Verified ${cand.name?cand.name+' ':''}${cand.host}:${cand.port}${cand.username?' [vault]':''} → exit ${x.ip}${x.latencyMs?' ('+x.latencyMs+'ms)':''}`);
    return true;
  };
  const probeOne=async p=>{
    setPxState('testing',`Connecting ${p.name?p.name+' · ':''}${p.protocol||'socks5'}://${p.host}:${p.port}${p.username?' [vault] auth':''} …`,{done:working.length,total:mine.length});
    const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:[{protocol:p.protocol||'socks5',host:p.host,port:p.port,username:p.username||'',password:p.password||'',country:p.country||'MY'}]})},20000);
    const x=(ok||[])[0];
    if(absorb(x,p)) return true;
    if(s) log(s,'Proxy',`✗ ${p.host}:${p.port} failed: ${(x&&x.error)||'no response'}`);
    return false;
  };
  const probeBatch=async cands=>{
    setPxState('testing',`Testing free proxies (${cands.length} candidates) …`,{done:working.length,total:mine.length});
    const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:cands.map(p=>({protocol:p.protocol||'socks5',host:p.host,port:p.port,username:p.username||'',password:p.password||'',country:p.country||'MY'}))})},40000);
    const byKey={}; cands.forEach(p=>{ byKey[`${p.host}:${p.port}|${p.username||''}`]=p; });
    (ok||[]).forEach(x=>absorb(x,byKey[`${x.host}:${x.port}|${x.username||''}`]));
  };
  if(s){ s._proxyState={phase:'syncing',label:'Syncing proxies…',startedAt:Date.now()}; if(view==='monitor'&&monitorId===s.id) render(); }
  if(mine.length){
    if(s) log(s,'Proxy',`Verifying your ${mine.length} saved prox${mine.length===1?'y':'ies'} (real exit-IP check)…`);
    for(const p of mine){ if(s&&s._stopReq) break; if(working.length>=(need||1)) break;
      if(p.testedError){ if(s) log(s,'Proxy',`Skipping ${p.host}:${p.port} (last test failed — press Test to retry)`); continue; }
      await probeOne(p); }
  }
  if(!working.length && !(s&&s._stopReq)){
    // Public free list ONLY when none of your own proxies works: tabs must start
    // promptly, and with fewer proxies than tabs the working ones are shared.
    const live=await apiLong('/v1/proxies/live?country='+(country||''),{},25000);
    const pubs=((live&&live.length?live:S.proxies)||[]).filter(p=>p&&p.host&&!seenKey.has(proxyCanonical(p)));
    if(s) log(s,'Proxy',`No working own proxy — falling back to free public list (${pubs.length} candidates)…`);
    if(pubs.length && !(s&&s._stopReq)) await probeBatch(pubs.slice(0,12)); // one batch only: tabs must start promptly
  }
  if(s) setPxState(working.length?'done':'failed', working.length?`✅ ${working.length} proxy ready — tabs starting…`:'❌ No proxy is working — tabs will use your own IP', {finishedAt:Date.now()});
  return working;
}
function searchTransform(url){ return url; } // DDG routing REMOVED by user request: real Google/Bing via Chromium engine
function isSearchEngineUrl(u){ try{ const x=new URL(u); return /google\.[a-z.]+$/i.test(x.hostname)||/(^|\.)bing\.com$/i.test(x.hostname)||/(^|\.)duckduckgo\.com$/i.test(x.hostname)||/(^|\.)yandex\./i.test(x.hostname)||/search\.yahoo\.com$/i.test(x.hostname); }catch{ return false; } }
function spoofInject(html,dev,tabId){
  // Strip page scripts/refresh/nested frames: inside an iframe they navigate the
  // frame to the origin domain, which X-Frame-Options blocks ("refused to connect"
  // e.g. google.com). Our automation drives the DOM from the parent instead, and
  // link/form navigation is intercepted below and loaded through the fetch chain.
  let h = String(html||'');
  h = h.replace(/<script[\s\S]*?<\/script\s*>/gi,'<!--scripts stripped for preview-->')
       .replace(/<script[^>]*>/gi,'')
       .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*>/gi,'')
       .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi,'')
       .replace(/<iframe[\s\S]*?<\/iframe\s*>/gi,'<div style="border:1px dashed #999;padding:8px;font-size:12px">[embedded frame — shown as placeholder in preview]</div>')
       .replace(/<iframe[^>]*>/gi,'')
       .replace(/<object[\s\S]*?<\/object\s*>/gi,'')
       .replace(/<embed[^>]*>/gi,'');
  const guard = `<script>try{window.__apTabId=${JSON.stringify(tabId||'')};
  function __apGo(href){window.__apNav=href;try{if(window.parent&&parent.__apHandleNav)parent.__apHandleNav(window.__apTabId,href);}catch(_){}}
  document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;
    if(a){var href=a.href||''; if(/^https?:\\/\\//i.test(href)){e.preventDefault();__apGo(href);}}},true);
  document.addEventListener('submit',function(e){try{var f=e.target;var u=new URL(f.action||location.href,location.href);
    if((f.method||'get').toLowerCase()==='get'){u.search=new URLSearchParams(new FormData(f)).toString();}
    __apGo(u.toString());}catch(_){} e.preventDefault();},true);
  }catch(_){}<\/script>`;
  const script = `<script>try{var d=${JSON.stringify(dev)};
  function __apDef(o,p,v){try{Object.defineProperty(o,p,{get:()=>v,configurable:true});}catch(_){}}
  __apDef(navigator,'userAgent',d.ua);__apDef(navigator,'platform',d.platform);
  __apDef(navigator,'vendor',d.vendor||'');__apDef(navigator,'webdriver',undefined);
  try{Object.defineProperty(navigator,'languages',{get:()=>[d.lang||'en','en']});}catch(e){}
  try{Object.defineProperty(screen,'width',{get:()=>d.w});Object.defineProperty(screen,'height',{get:()=>d.h});Object.defineProperty(screen,'colorDepth',{get:()=>d.colorDepth||24});}catch(e){}
  try{__apDef(navigator,'hardwareConcurrency',d.cores||8);__apDef(navigator,'deviceMemory',d.memory||8);__apDef(navigator,'maxTouchPoints',d.touch||5);}catch(e){}
  try{__apDef(window,'devicePixelRatio',d.dpr||2);}catch(e){}
  try{var __maj=String(d.chrome||'').split('.')[0];var __platMap={'Win32':'Win32','MacIntel':'MacIntel','Linux x86_64':'Linux x86_64','Linux armv8l':'Android','iPhone':'iPhone'}[d.platform||'Android']||d.platform||'Android';var __uaD={brands:[{brand:'Chromium',version:__maj},{brand:'Google Chrome',version:__maj}],mobile:!!(d.touch&&d.touch>0),platform:__platMap,getHighEntropyValues:async()=>({platform:__platMap,platformVersion:String(d.os||'').replace(/^[A-Za-z]+\\s*/,''),architecture:d.platform&&d.platform.indexOf('arm')>=0?'arm':'x64',model:d.model||'',uaFullVersion:String(d.chrome||''),bitness:'',wow64:false})};
    Object.defineProperty(navigator,'userAgentData',{get:()=>__uaD,configurable:true});}catch(e){}
  }catch(e){}<\/script>` + guard +
  `<style>.__ap_banner{background:#1565C0;color:#fff;font:12px system-ui;padding:6px 10px;border-radius:0 0 8px 8px;margin:0 0 8px}</style>`;
  const banner = `<div class="__ap_banner">Live preview — page scripts disabled (they cause blocked iframe navigation). Links/forms are intercepted &amp; loaded by the automation engine, like a real browser tab.</div>`;
  let out = /<head[^>]*>/i.test(h) ? h.replace(/<head[^>]*>/i,m=>m+script) : script+h;
  out = /<body[^>]*>/i.test(out) ? out.replace(/<body[^>]*>/i,m=>m+banner) : banner+out;
  return out;
}
function frameWin(tabId){
  try{
    const fs=document.getElementById('frame-fs-'+tabId);
    if(fs && fs.offsetParent!==null) return fs.contentWindow||null; // fullscreen wins while open
    const el=document.getElementById('frame-'+tabId); return el?.contentWindow||null;
  }catch{ return null; }
}
function openFullscreen(tabId){
  const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===tabId);
  if(!t) return;
  activeTabId=tabId;
  if(view!=='tabdetail'){ view='tabdetail'; render(); }
  setTimeout(()=>{
    const ov=document.getElementById('fs-overlay'); if(!ov) return;
    ov.classList.remove('hidden');
    const f=document.getElementById('frame-fs-'+tabId);
    if(f){ if(t.direct) f.src=t.url; else if(t.html) loadIntoFrame(f,t.html,t.url); }
    document.body.style.overflow='hidden';
    ensureChromium(s,t); // real Chromium (Google/Bing/any JS site) inside fullscreen
    setTimeout(()=>{ if(t.chrPageId) chrStartPoll(t); else chrRefreshImgs(t); if(t.chrPageId){ const fr=document.getElementById('frame-fs-'+tabId); if(fr) fr.style.display='none'; } },400);
    try{ ov.requestFullscreen?.().catch?.(()=>{}); }catch{}
  },60);
}
function closeFullscreen(){
  const ov=document.getElementById('fs-overlay'); if(ov) ov.classList.add('hidden');
  document.body.style.overflow='';
  if(document.fullscreenElement) document.exitFullscreen?.().catch?.(()=>{});
}
document.addEventListener('keydown',e=>{ if(e.key==='Escape') closeFullscreen(); });
async function fetchPageChain(url,dev,proxyHost){
  // 1) our backend (relative when served by it; absolute localhost bases otherwise)
  const bases = location.port==='8787' ? [''] : ['http://127.0.0.1:8787','http://localhost:8787',''];
  let lastErr='backend unreachable';
  for(const base of bases){
    try{
      const r=await fetch(base+'/v1/fetch',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),body:JSON.stringify({url,ua:dev.ua,lang:dev.lang,proxy:proxyHost||null})});
      const j=await r.json().catch(()=>null);
      if(j?.ok&&j.html) return {html:j.html,finalUrl:j.finalUrl||url,via:'backend'+(base||' (same origin)')};
      lastErr=j?.error||('HTTP '+r.status);
    }catch(e){ lastErr=String(e.message||e); }
  }
  // 2) public CORS proxies over HTTPS (works inside chat preview WebView,
  //    which cannot reach the localhost backend). corsfix verified live:
  //    real GitHub/Google/DDG HTML with browser Origin. Tested 2026-12-15.
  for(const [name,mk] of [['corsfix',u=>`https://proxy.corsfix.com/?${u}`],
                          ['codetabs',u=>`https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(u)}`],
                          ['allorigins',u=>`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`]]){
    try{
      const r=await fetch(mk(url),{signal:AbortSignal.timeout(20000)});
      if(r.ok){ const html=await r.text(); if(html&&html.length>50&&/<(html|!doctype|head|body)[\s>]/i.test(html)&& !/error code: 5\d\d/i.test(html.slice(0,80))) return {html,finalUrl:url,via:name}; lastErr=name+' returned non-HTML ('+html.slice(0,60)+')'; }
      else lastErr=name+' HTTP '+r.status;
    }catch(e){ lastErr=name+': '+String(e.message||e); }
  }
  return {error:lastErr};
}
function parseProxyLine(line){
  let s=String(line||'').trim(); if(!s) return null;
  let protocol='socks5';
  if(/^[a-z][a-z0-9+.-]*:\/\//i.test(s)){
    try{ const u=new URL(s); protocol=u.protocol.toLowerCase().startsWith('http')?'http':'socks5';
      return {name:'',protocol,host:u.hostname,port:parseInt(u.port||(protocol==='http'?80:1080),10),username:decodeURIComponent(u.username||''),password:decodeURIComponent(u.password||''),country:'MY'};
    }catch{ return null; }
  }
  let username='',password='';
  const at=s.match(/^([^@\s]+)@(.+)$/);
  if(at){ const ci=at[1].indexOf(':'); username=ci>=0?at[1].slice(0,ci):at[1]; password=ci>=0?at[1].slice(ci+1):''; s=at[2]; }
  else {
    const parts=s.split(':'); if(parts.length>=4&&/^\d+$/.test(parts[1])&&!/\s/.test(parts[0])) return {name:'',protocol,host:parts[0].trim(),port:+parts[1],username:parts[2].trim(),password:parts.slice(3).join(':'),country:'MY'};
    const ws=s.split(/[\t ]+/).filter(Boolean); // copied straight from a table: host port user pass
    if(ws.length>=4&&/^\d+$/.test(ws[1])&&/^[\d.]+$/.test(ws[0])) return {name:'',protocol,host:ws[0],port:+ws[1],username:ws[2],password:ws.slice(3).join(' '),country:'MY'};
  }
  const hm=s.match(/^(.+):(\d+)$/); if(!hm) return null;
  return {name:'',protocol,host:hm[1].trim(),port:+hm[2],username:username.trim(),password:password,country:'MY'};
}
function parseProxies(txt){ return String(txt||'').split(/\r?\n/).map(parseProxyLine).filter(Boolean); }
function proxyCanonical(p){
  if(!p||!p.host) return null;
  const creds=p.username?encodeURIComponent(p.username)+(p.password?':'+encodeURIComponent(p.password):'')+'@':'';
  return `${p.protocol||'socks5'}://${creds}${p.host}:${p.port}`;
}
function proxyKeyHostPort(p){ return p&&p.host?`${String(p.host).toLowerCase()}:${+p.port}`:''; }
// True for errors that mean the PROXY itself could not be reached/authenticated
// (as opposed to the target site refusing us).
function isProxyConnErr(errText,msg){
  return /ERR_(SOCKS|PROXY|TUNNEL)_|ERR_SOCKS5_/i.test(String(errText||'')+' '+String(msg||''));
}
// Connection-level errors that may come from either the proxy or the target.
// With a proxy in use we only treat them as proxy failures after a second try.
function isConnLevelErr(errText,msg){
  return /ERR_(CONNECTION_(REFUSED|RESET|CLOSED|ABORTED)|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|TIMED_OUT|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED)/i.test(String(errText||'')+' '+String(msg||''));
}
// Move a tab to another proxy (used by detection failover and by dead-proxy
// failover). Returns false when the rotation cap is reached.
function switchTabProxy(s,t,next,reason){
  if(!s||!t||!next) return false;
  if((t._autoRotateCount=(t._autoRotateCount||0)+1)>25) return false;
  const oldKey=t.proxy?proxyCanonical(t.proxy):'';
  const oldPage=t.chrPageId;
  t._detectSeq=(t._detectSeq||0)+1; t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false; t._chrOpenQueued=false;
  resetTabSchedule(s,t);
  if(oldPage){ chrPost('/v1/chromium/close',{pageId:oldPage}).catch(()=>{}); if(t.chrPageId===oldPage) t.chrPageId=null; }
  if(oldKey) s._workingProxies=(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==oldKey);
  t.proxy={protocol:String(next.protocol||'socks5').toLowerCase(),host:next.host,port:+next.port,username:next.username||'',password:next.password||'',name:next.name||'',country:next.country||'',tz:next.tz||null};
  t.proxyHost=`${next.host}:${next.port}`; t.exitIp=next.ip||next.exitIp||null; t.proxyBlocked=false; t._chrDead=false; t.status='LOADING';
  t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t.retryAt=0;
  t.chrReadyAt=Date.now()+Math.max(s._chrBoot||10000,25000);
  s._workingProxies=[...(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==oldKey),{...t.proxy,ip:t.exitIp}];
  log(s,'Proxy',`Tab ${t.tabIndex+1}: ${reason} ${t.proxyHost}${t.exitIp?' (exit '+t.exitIp+')':''}`);
  save();
  setTimeout(()=>ensureChromium(s,t,{force:true}),60);
  return true;
}
/* Proxy/VPN detection shared by the Vault detection test and the live engine.
   Keep in sync with the server's /v1/proxies/detect rules. */
const PAGE_DETECT_RULES = [
  ['proxy detected', /\bproxy\b[^\n]{0,40}\bdetect(?:ed|ion|or|ing)\b/i],
  ['detected as proxy/vpn', /\bdetect(?:ed|ion)?\b[^\n]{0,30}\b(?:as\s+)?(?:a\s+)?(?:proxy|vpn)\b/i],
  ['vpn detected', /\bvpn\b[^\n]{0,30}\bdetect(?:ed|ion)\b/i],
  ['proxy/vpn not allowed', /\b(?:proxy|vpn)\b[^\n]{0,30}\b(?:not\s+allowed|not\s+permitted|not\s+supported|blocked|forbidden|denied|restricted|prohibited|banned)\b/i],
  ['using a proxy/vpn', /\b(?:you(?:'re| are)?|your\s+(?:connection|browser|ip|traffic|network))\b[^\n]{0,40}\b(?:using|via|through|detected\s+as|behind)\b[^\n]{0,20}\b(?:a\s+)?(?:proxy|vpn)\b/i],
  ['anonymous proxy', /\b(?:anonymous|open|public|transparent)\s+(?:proxy|vpn|proxies)\b/i],
  ['proxy connection detected', /\bproxy\s+(?:connection|server|network|traffic|usage|access|ip)\b[^\n]{0,30}\b(?:detected|blocked|not\s+allowed|denied|forbidden|restricted|prohibited|rejected)\b/i],
  ['proxy/vpn detected or blocked', /\b(?:proxy|vpn)\s*(?:\/|or|&|\+)\s*(?:proxy|vpn)\b[^\n]{0,30}\b(?:detect(?:ed|ion)|block(?:ed)?|not\s+allowed|forbidden|denied|restricted|prohibited|banned)\b/i],
  ['proxy check failed', /\bproxy\s+(?:check|test|detection)\b[^\n]{0,20}\b(?:failed|blocked|denied|positive)\b/i],
  ['disable proxy/vpn', /\b(?:disable|turn\s+off|remove|switch\s+off|stop\s+using)\s+(?:your\s+)?(?:proxy|vpn)\b/i],
  ['access via proxy/vpn denied', /\b(?:access|request|connection)\b[^\n]{0,25}\b(?:via|through|using|from)\s+(?:a\s+|an\s+)?(?:proxy|vpn)\b[^\n]{0,25}\b(?:denied|blocked|forbidden|rejected|not\s+allowed)\b/i],
];
const PAGE_BLOCK_RE = /access\s+denied|403\s+forbidden|request\s+blocked|blocked\s+(?:by|due\s+to)|unusual\s+traffic|automated\s+(?:queries|traffic|requests)|verify\s+(?:you\s+are|that\s+you\s+are)\s+(?:a\s+)?human|are\s+you\s+a\s+robot|checking\s+your\s+browser|just\s+a\s+moment|attention\s+required|captcha|security\s+check|ddos\s+protection|enable\s+javascript\s+and\s+cookies|bot\s+detection/i;
const PAGE_SCAN_JS = `(()=>{try{const parts=[document.body?.innerText||'',document.title||''];for(const f of document.querySelectorAll('iframe')){try{const d=f.contentDocument;if(d)parts.push(d.body?.innerText||'',d.title||'');}catch(e){}}let st=0;try{const n=performance.getEntriesByType('navigation');if(n&&n[0])st=n[0].responseStatus||0;}catch(e){}return {text:parts.join('\\n').slice(0,40000),title:document.title||'',url:location.href,status:st,ready:document.readyState||''};}catch(e){return {text:'',title:'',url:'',status:0,ready:''};}})()`;
function detectPageText(text,status){
  const t=String(text||'');
  const matched=PAGE_DETECT_RULES.filter(([,re])=>re.test(t)).map(([l])=>l);
  const blocked=[403,407,429,451,503].includes(+status)||PAGE_BLOCK_RE.test(t);
  return {matched,detected:matched.length>0,blocked,clean:!matched.length&&!blocked};
}
function sameSite(a,b){
  try{ const ha=new URL(normalizeUrl(a)).hostname.toLowerCase().replace(/^www\./,''), hb=new URL(normalizeUrl(b)).hostname.toLowerCase().replace(/^www\./,'');
    return ha===hb||ha.endsWith('.'+hb)||hb.endsWith('.'+ha); }catch{ return String(a||'')===String(b||''); }
}
function proxyBadForUrl(p,url){
  if(!p||!url||!p.detectUrl||(p.detectState!=='detected'&&p.detectState!=='blocked')) return false;
  return sameSite(p.detectUrl,url);
}
function isProxyFlaggedForUrl(q,url){
  if(!q||!url) return false;
  if((q.detectState==='detected'||q.detectState==='blocked')&&q.detectUrl&&sameSite(q.detectUrl,url)) return true;
  if(q.host){ const v=(S.myProxies||[]).find(x=>x&&proxyKeyHostPort(x)===proxyKeyHostPort(q)); if(proxyBadForUrl(v,url)) return true; }
  return false;
}
function markVaultProxyDetected(px,url,info){
  if(!px||!px.host||!S.myProxies) return null;
  const p=S.myProxies.find(x=>x&&proxyKeyHostPort(x)===proxyKeyHostPort(px));
  if(!p) return null;
  const st=info&&info.detected?'detected':(info&&info.blocked?'blocked':'');
  if(!st) return p;
  p.detectState=st; p.detectUrl=url; p.detectedAt=Date.now();
  p.detectTitle=(info&&info.title)||''; p.detectSnippet=String((info&&info.snippet)||'').slice(0,280);
  p.detectMatched=(info&&info.matched)||[]; delete p.detectError;
  return p;
}
function pickCleanProxyForTab(s,t){
  const url=t.url||s.url||'';
  const cur=proxyKeyHostPort(t.proxy);
  t._badProxies=t._badProxies||{}; t._badProxies[cur]=true;
  const otherUsed=new Set((s.tabs||[]).filter(x=>x!==t&&x.proxy).map(x=>proxyKeyHostPort(x.proxy)));
  const cleanProxy=q=>q&&q.host&&q.enabled!==false&&!q.testedError&&!t._badProxies[proxyKeyHostPort(q)]&&!proxyBadForUrl(q,url);
  // 1) verified standby pool first
  const sb=(s._standby||[]);
  const sbIdx=sb.findIndex(q=>q&&q.host&&!t._badProxies[proxyKeyHostPort(q)]&&!isProxyFlaggedForUrl(q,url));
  if(sbIdx>=0){
    const q=sb.splice(sbIdx,1)[0];
    return {protocol:String(q.protocol||'socks5').toLowerCase(),host:q.host,port:+q.port,username:q.username||'',password:q.password||'',name:q.name||'',country:q.country||'',tz:q.tz||proxyTz(q),ip:q.ip||q.exitIp||null};
  }
  // 2) any unused clean proxy from the Vault (verified first, then untested)
  const vault=(S.myProxies||[]).filter(cleanProxy).sort((a,b)=>{
    const au=otherUsed.has(proxyKeyHostPort(a))?1:0, bu=otherUsed.has(proxyKeyHostPort(b))?1:0; if(au!==bu) return au-bu;
    return (a.exitIp?0:1)-(b.exitIp?0:1);
  });
  const p=vault[0]; if(!p) return null;
  return {protocol:String(p.protocol||'socks5').toLowerCase(),host:p.host,port:+p.port,username:p.username||'',password:p.password||'',name:p.name||'',country:p.country||'',tz:proxyTz(p),ip:p.exitIp||null};
}
function proxyCardHtml(p,i){
  const en=p.enabled!==false;
  // A proxy flagged by the detection test shows only "Delete Proxy" and
  // "Stay Proxy". Pressing Stay (detectAck) brings back the normal 4 buttons
  // but keeps the DETECTED chip + "Proxy detected" line until a clean check
  // clears detectState. Non-detected proxies are unchanged.
  const restricted=p.detectState==='detected' && !p.detectAck;
  const actions=restricted
    ? `<div class="btn-row"><button class="btn danger" data-act="px-delete" data-i="${i}">Delete Proxy</button><button class="btn secondary" data-act="px-stay" data-i="${i}">Stay Proxy</button></div>`
    : `<div class="btn-row"><button class="btn secondary" data-act="px-test-one" data-i="${i}">${CHK(14)} Test</button><button class="btn secondary" data-act="px-edit" data-i="${i}">Edit</button><button class="btn secondary" data-act="px-toggle" data-i="${i}">${en?'Disable':'Enable'}</button><button class="btn danger" data-act="px-delete" data-i="${i}">Delete</button></div>`;
  return `<div class="nested" style="${en?'':'opacity:.55'}"><div class="row between"><b>${esc(p.name||('Proxy '+(i+1)))}</b><span class="chip auth">${esc((p.protocol||'socks5').toUpperCase())}${p.username?' '+VAULT(12)+' Auth':''}${en?'':' · Disabled'}${p.detectState==='detected'?' · DETECTED':p.detectState==='blocked'?' · BLOCKED':''}</span></div><p class="muted" style="line-height:1.5"><b>${esc(p.host)}:${p.port}</b>${p.username?` · ${LI('user',12)} ${esc(p.username)} · ${p.password?`${LI('lock',12)} password set (${String(p.password).length} chars)`:`<b>${LI('triangle-alert',12)} password missing</b>`}`:(p.ipAuth?' · '+LI('lock-open',12)+' IP-authorized (no password needed)':'')}<br>${p.exitIp?`Exit IP: <b>${esc(p.exitIp)}</b> · ${p.latencyMs||0} ms${p.testedAt?` · checked ${new Date(p.testedAt).toLocaleTimeString()}`:''}`:p.testedError?`${LI('x',12)} Last test failed: ${esc(p.testedError)}${p.testedHint?`<br><span class="muted">${LI('search',12)} ${esc(p.testedHint)}</span>`:''}`:'Not tested yet — tap '+CHK(12)+' Test'}${p.detectState?`<br><span class="muted">${p.detectState==='detected'?LI('ban',12)+' Proxy detected':p.detectState==='clean'?CHK(12)+' Clean (no proxy detection)':p.detectState==='blocked'?LI('triangle-alert',12)+' Blocked page':LI('x',12)+' Detection check failed'}${p.detectUrl?' · '+esc(urlHost(p.detectUrl)):''}${p.detectState==='detected'&&p.detectSnippet?' · “'+esc(p.detectSnippet.slice(0,80))+'”':''}${p.detectState==='error'&&p.detectError?' · '+esc(p.detectError):''}</span>`:''}</p>${actions}</div>`;
}
let _pxLastTest=null;
let _pdRunning=false; // proxy-detection run in progress (not persisted)
function applyProbeOk(p,x){
  if(!p||!x||!x.ok||!x.ip) return false;
  p.exitIp=x.ip; p.latencyMs=x.latencyMs||0; p.testedAt=Date.now(); delete p.testedError; delete p.testedHint;
  if(x.protocol) p.protocol=x.protocol;
  if(x.noAuth){ p.username=''; p.password=''; p.ipAuth=true; } // IP-authorized (no password needed)
  return true;
}
function gatherPxForm(){
  const host=($('#px-host')?.value||'').trim(); const port=parseInt($('#px-port')?.value||'',10);
  if(!host||!port) return null;
  const auth=$('#px-auth')?.value||'none';
  return { name:($('#px-name')?.value||'').trim(), protocol:$('#px-proto')?.value||'socks5', host, port,
    username: auth==='userpass'?($('#px-user')?.value||'').trim():'',
    password: auth==='userpass'?($('#px-pass')?.value||''):'' , // never trim passwords
    dns:$('#px-dns')?.value||'proxy', country:'MY' };
}
async function testProxyList(list){
  let okN=0;
  for(let off=0; off<list.length; off+=12){
    const chunk=list.slice(off,off+12);
    const res=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:chunk.map(p=>({protocol:p.protocol,host:p.host,port:p.port,username:p.username||'',password:p.password||''}))})},45000);
    chunk.forEach((p,i)=>{ const x=(res||[])[i]; if(!x||x.host!==p.host) return;
      if(applyProbeOk(p,x)) okN++;
      else { p.testedError=(x&&x.error)||'failed'; p.exitIp=null; p.testedAt=Date.now(); delete p.testedHint; }
    });
    save();
  }
  return {okN,total:list.length};
}
function fmtLog(log){ if(!log) return ''; try{ const a=JSON.parse(log); return Array.isArray(a)?a.join('\n'):String(log); }catch{ return String(log); } }
function urlHost(u){ try{ return new URL(u).hostname; }catch{ return String(u||'').slice(0,40); } }
function normalizeUrl(u){
  u=String(u||'').trim(); if(!u) return u;
  if(/^https?:\/\//i.test(u)) return u;
  if(/\s/.test(u) || !/^[^\s]+\.[^\s]+/.test(u)) return 'https://www.google.com/search?q='+encodeURIComponent(u);
  return 'https://'+u;
}
// The URL the USER configured for this tab. A smart link may redirect the live
// page to an ad/app URL — that redirected URL is stored in t.url for display,
// but Refresh / Retry / reopen must ALWAYS go back to this fixed target.
function tabTarget(t,s){
  // Return the tab's fixed targetUrl first; if not set, fall back to the
  // tab's own t.url (which the user may have updated, e.g. via address bar
  // or Retry), then to the session extraUrl, then to the session url.
  if(t?.targetUrl) return t.targetUrl;
  if(t?.url) return searchTransform(normalizeUrl(t.url));
  return searchTransform(normalizeUrl((s?.extraUrls&&s.extraUrls[t?.tabIndex])||s?.url||''));
}
window.__apHandleNav = function(tabId,url){
  // manual browsing inside a tab (link click / search submit) - instant, even when paused
  if(!tabId||!url) return;
  for(const s of S.sessions){ const t=(s.tabs||[]).find(x=>x.tabId===tabId);
    if(t){ try{ const w=frameWin(tabId); if(w) w.__apNav=null; }catch{}
      const target=searchTransform(normalizeUrl(url));
      if(target!==t.url) log(s,'Navigate',`Tab ${t.tabIndex+1} manual -> ${target}`);
      t.url=target; t.targetUrl=target; pushHist(t,target); t._badProxyUrl=target; t._badProxies={}; t._autoRotateCount=0; t.chrReadyAt=Date.now()+(s._chrBoot||10000);
      if(t.chrPageId||s._chrMode){
        resetTabSchedule(s,t); t._chrRetries=0; t._chrDead=false; t._chrErrAt=0; t.status='LOADING';
        save(); if(!isFsOpen()&&(view==='monitor'||view==='tabdetail')) render();
        ensureChromium(s,t,{force:true});
      } else loadTab(s,t);
      return; } }
};
async function loadTab(s,t,opts={}){
  const before=t.url;
  t.url=searchTransform(normalizeUrl(t.url));
  if(opts.push!==false){
    t.history=t.history||[]; if(!t.history.length){ t.history=[t.url]; t.histIdx=0; }
    else if(t.history[t.histIdx??t.history.length-1]!==t.url){ t.history=t.history.slice(0,(t.histIdx??t.history.length-1)+1); t.history.push(t.url); t.histIdx=t.history.length-1; }
  }
  if(isSearchEngineUrl(t.url)) setTimeout(()=>ensureChromium(s,t),50);
  t.status='LOADING'; patchTab(s,t);
  const r = await fetchPageChain(t.url,t.device,t.proxy?proxyCanonical(t.proxy):t.proxyHost);
  if(r.html){
    t.html = spoofInject(r.html,t.device,t.tabId); t.direct=false; t.finalUrl=r.finalUrl; t.via=r.via; t.error='';
    t.status='RUNNING';
    log(s,'Tab',`Tab ${t.tabIndex+1} loaded ${t.finalUrl} as ${t.device.name} via ${r.via}${t.proxyHost?` · proxy ${t.proxyHost}`:''}`);
  } else {
    t.html=null; t.direct=true; t.error=r.error||'fetch failed';
    t.status='FALLBACK';
    log(s,'Warn',`Tab ${t.tabIndex+1}: page fetch failed (${t.error}) — direct iframe fallback (many sites block this with X-Frame-Options; open http://localhost:8787 in your browser for the backend)`);
  }
  t.lastRefresh=now(); patchTab(s,t); save();
  if(s.status==='RUNNING' && !s._chrMode && !t._schedActive) armTabSchedule(s,t);
}
function loadIntoFrame(el,html,url){
  // document.write works in real browsers AND jsdom (srcdoc is not implemented in jsdom)
  if(!el) return false;
  try{ const w=el.contentWindow; if(w && w.document){ const d=w.document; d.open(); d.write(html); d.close(); return true; } }catch(e){}
  try{ if(html) el.srcdoc=html; else if(url) el.src=url; }catch(e){}
  return false;
}
function patchTab(s,t){
  // update DOM in place (no full re-render: that would reload iframes)
  const el=document.getElementById('frame-'+t.tabId);
  if(el){ if(t.direct) el.src=t.url; else if(t.html){ const injected=loadIntoFrame(el,t.html,t.url);
    if(injected && s.config.customJs){ try{ el.contentWindow?.eval(s.config.customJs); log(s,'JS',`Tab ${t.tabIndex+1}: Custom JS executed`); }catch(e){ log(s,'JS','Custom JS error: '+e.message); } } } }
  const fsEl=document.getElementById('frame-fs-'+t.tabId);
  if(fsEl && document.getElementById('fs-overlay') && !document.getElementById('fs-overlay').classList.contains('hidden')){
    if(t.direct) fsEl.src=t.url; else if(t.html) loadIntoFrame(fsEl,t.html,t.url);
  }
  const c=document.getElementById('tab-count-'+t.tabId); if(c) c.textContent=`Refresh ${t.refreshCount} · Scroll ${t.scrollCount}`;
  const st=document.getElementById('tab-status-'+t.tabId); if(st) st.textContent=t.status;
  if(view==='monitor'&&monitorId===s.id){ const lg=$('#activity-log'); /* log append handled in tick */ }
  if(!el && view==='monitor' && monitorId===s.id) render();
}
function safeClick(el){ const tx=(el.innerText||el.value||el.getAttribute('aria-label')||'').toLowerCase();
  return !/logout|delete|checkout|purchase|buy now|pay now|sign out|adsterra|doubleclick|googlesyndication/.test(tx); }
function findByTarget(doc,target){
  if(!doc||!target) return null;
  if(target.startsWith('text:')){ const needle=target.slice(5).toLowerCase();
    return [...doc.querySelectorAll('a,button,[role="button"],input[type=submit]')].find(e=>(e.innerText||'').toLowerCase().includes(needle))||null; }
  try{ return doc.querySelector(target); }catch{ return null; }
}
function execStep(s,t,step){
  const win=frameWin(t.tabId); let doc=null; try{ doc=win?.document||null; }catch{ doc=null; }
  const L=(label,msg)=>log(s,label,`Tab ${t.tabIndex+1}: ${msg}`);
  if(!doc){ L('Workflow',`${step.action} skipped — page not scriptable (direct-iframe fallback)`); return; }
  try{
    switch(step.action){
      case 'DISMISS_POPUPS': { const b=[...doc.querySelectorAll('button,a,[role="button"]')].find(e=>/accept|got it|allow|agree|close|×|dismiss|consent/i.test(e.innerText||'')&&safeClick(e)); if(b){b.click(); L('Workflow','Dismissed: '+(b.innerText||'').trim().slice(0,60));} else L('Workflow','Dismissed: nothing'); break; }
      case 'SMART_SCROLL': { const v=step.value||'450'; const h=doc.documentElement?.scrollHeight||800;
        if(v==='bottom') win.scrollTo(0,h); else if(v==='top') win.scrollTo(0,0);
        else if(v.includes('%')) win.scrollBy(0,(h*parseFloat(v))/100); else win.scrollBy(0,parseInt(v)||450);
        t.scrollCount++; L('Scroll',`Scrolled (${v})`); break; }
      case 'AUTO_CLICK': { const c=[...doc.querySelectorAll('a,button,[role="button"]')].filter(e=>e.offsetParent!==null&&safeClick(e));
        if(c.length){ const el=c[Math.floor(Math.random()*Math.min(c.length,5))]; el.click(); L('Click','Auto-clicked: '+((el.innerText||el.href||'').trim().slice(0,70))); } else L('Click','No safe clickable found'); break; }
      case 'CLICK': { const el=findByTarget(doc,step.target); if(el){el.click(); L('Click','Clicked '+step.target);} else L('Click','Not found: '+step.target); break; }
      case 'INPUT_TEXT': { const el=findByTarget(doc,step.target)||doc.querySelector('input:not([type=hidden]):not([type=submit]),textarea');
        if(el){ el.focus(); el.value=step.value||''; el.dispatchEvent(new win.Event('input',{bubbles:true})); el.dispatchEvent(new win.Event('change',{bubbles:true})); L('Input','Typed into '+(step.target||'first input')); } else L('Input','No input found'); break; }
      case 'PRESS_ENTER': { const el=findByTarget(doc,step.target)||doc.activeElement||doc.querySelector('input');
        if(el){ el.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true})); el.form?.requestSubmit?.(); L('Input','Pressed Enter'); } break; }
      case 'WAIT_SELECTOR': { const el=findByTarget(doc,step.target); L('Wait',el?('Found '+step.target):('Not found yet: '+step.target)); break; }
      case 'WAIT_TIME': L('Wait','Waited '+(step.value||'3')+'s (virtual tick)'); break;
      case 'EXTRACT_TEXT': { const el=findByTarget(doc,step.target)||doc.querySelector('h1'); const txt=((el?.innerText||el?.textContent)||doc.body?.innerText||doc.body?.textContent||'').trim().replace(/\s+/g,' ').slice(0,140);
        L('Extract','Extracted: '+txt); break; }
      case 'NAVIGATE': if(step.target){ t.url=normalizeUrl(step.target); loadTab(s,t); } break;
      case 'RUN_JS': { try{ win.eval(step.value||''); L('JS','Custom JS executed'); }catch(e){ L('JS','Custom JS error: '+e.message); } break; }
      default: L('Workflow',step.action+' done');
    }
  }catch(e){ L('Error',step.action+' failed: '+e.message); }
}
function stepLabel(step){
  return {NAVIGATE:'Navigate',CLICK:'Click',INPUT_TEXT:'Type text',PRESS_ENTER:'Press Enter',WAIT_TIME:'Wait',WAIT_SELECTOR:'Wait element',SMART_SCROLL:'Scroll down',AUTO_CLICK:'Auto-click',DISMISS_POPUPS:'Dismiss popups',EXTRACT_TEXT:'Extract text',RUN_JS:'Run JS'}[step.action]||step.action;
}
async function chrGet(path){
  for(const base of chrBases()){ try{ const r=await fetch(base+path,{signal:AbortSignal.timeout(8000)}); if(r.ok) return await r.json(); }catch{} }
  return null;
}
async function chrAvailable(){ const s=await chrGet('/v1/chromium/status'); return !!(s&&s.available); }
async function execStepChr(s,t,step){
  if(!t.chrPageId){ log(s,'Tab',`Tab ${t.tabIndex+1}: waiting for the page to open…`); return; }
  const L=(label,msg)=>log(s,label,`Tab ${t.tabIndex+1}: ${msg}`);
  const ev=async js=>{ const r=await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js}); if(r.j?.error) throw new Error(r.j.error); return r.j?.result; };
  try{
    if(await recoverChrErrorTab(s,t)) return;
    switch(step.action){
      case 'DISMISS_POPUPS': { const tx=await ev(`(()=>{const b=[...document.querySelectorAll('button,a,[role="button"]')].find(e=>/accept|got it|allow|agree|close|dismiss|consent/i.test(e.innerText||'')&&!/logout|delete|checkout|buy|pay/i.test(e.innerText||'')); if(b){b.click();return (b.innerText||'').trim().slice(0,60);} return '';})()`); L('Workflow',tx?('Dismissed: '+tx):'Dismissed: nothing'); break; }
      case 'SMART_SCROLL': { // value = pixels to add downward (or 'bottom' / 'top' / '50%')
        const y=await ev(`(()=>{const raw=${JSON.stringify(String(step.value||'450'))};const se=document.scrollingElement||document.documentElement;let target;
          if(raw==='bottom')target=se.scrollHeight; else if(raw==='top')target=0; else if(raw.includes('%'))target=scrollY+se.scrollHeight*parseFloat(raw)/100; else target=scrollY+(parseInt(raw)||450);
          const before=scrollY; scrollTo(0,target); let after=scrollY;
          if(Math.abs(after-before)<Math.abs(target-before)*0.5){const els=[...document.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+40&&/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY));els.sort((a,b)=>b.scrollHeight-a.scrollHeight);if(els[0]){els[0].scrollTop=raw==='bottom'?els[0].scrollHeight:raw==='top'?0:els[0].scrollTop+(parseInt(raw)||450);after=els[0].scrollTop;}}
          return Math.round(after);})()`); t.scrollCount++; L('Scroll',`Scrolled +${step.value||'450'}px → y=${y}`); break; }
      case 'AUTO_CLICK': { const tx=await ev(`(()=>{const c=[...document.querySelectorAll('a,button,[role="button"]')].filter(e=>e.offsetParent!==null&&!/logout|delete|checkout|purchase|buy now|pay now|sign out/i.test(e.innerText||'')); if(!c.length)return ''; const el=c[Math.floor(Math.random()*Math.min(c.length,5))]; const tx2=(el.innerText||el.href||'').trim().slice(0,70); el.click(); return tx2;})()`); L('Click',tx?('Auto-clicked: '+tx):'No safe clickable found'); break; }
      case 'CLICK': { const tx=await ev(`(()=>{const tg=${JSON.stringify(step.target||'')}; let el=null; try{ el=tg.startsWith('text:')?[...document.querySelectorAll('a,button,[role="button"],input[type=submit]')].find(e=>(e.innerText||'').toLowerCase().includes(tg.slice(5).toLowerCase())):document.querySelector(tg);}catch(e){} if(el){el.click();return (el.innerText||tg).trim().slice(0,70);} return '';})()`); L('Click',tx?('Clicked '+step.target+': '+tx):('Not found: '+step.target)); break; }
      case 'INPUT_TEXT': { const okF=await ev(`(()=>{const tg=${JSON.stringify(step.target||'')}; let el=null; try{el=tg?document.querySelector(tg):null;}catch(e){} el=el||document.querySelector('input:not([type=hidden]):not([type=submit]),textarea'); if(el){el.focus(); return true;} return false;})()`);
        if(okF){ await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'type',text:step.value||''}); L('Input','Typed into '+(step.target||'first input')); } else L('Input','No input found'); break; }
      case 'PRESS_ENTER': await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'key',key:'Enter'}); L('Input','Pressed Enter'); break;
      case 'WAIT_SELECTOR': { const found=await ev(`(()=>{const tg=${JSON.stringify(step.target||'')}; try{return !!document.querySelector(tg);}catch(e){return false;}})()`); L('Wait',found?('Found '+step.target):('Not found yet: '+step.target)); break; }
      case 'WAIT_TIME': L('Wait','Waited '+(step.value||'3')+'s (virtual tick)'); break;
      case 'EXTRACT_TEXT': { const tx=await ev(`(()=>{const tg=${JSON.stringify(step.target||'h1')}; let el=null; try{el=document.querySelector(tg);}catch(e){} el=el||document.querySelector('h1,p'); return ((el?.innerText||el?.textContent)||document.body?.innerText||'').replace(/\\s+/g,' ').slice(0,140);})()`); L('Extract','Extracted: '+tx); break; }
      case 'NAVIGATE': if(step.target){ const u=searchTransform(normalizeUrl(step.target));
        const r=await chrPost('/v1/chromium/navigate',{pageId:t.chrPageId,url:u});
        const j=r.j;
        if(j && j.ok!==false && !j.error){ t.url=u; pushHist(t,u); t._badProxyUrl=u; t._badProxies={}; t._autoRotateCount=0;
          applyNavSuccess(s,t,j,{quiet:true,base:r.base}); log(s,'Navigate',`Tab ${t.tabIndex+1}: -> ${u}`); }
        else if(j && j.gone){ t.chrPageId=null; t._chrDead=false; applyNavFailure(s,t,{error:'Browser page was closed — reopening',errorText:'',httpStatus:0}); }
        else applyNavFailure(s,t,j||{error:'Backend unreachable — navigation failed'});
      } break;
      case 'RUN_JS': { try{ await ev(step.value||''); L('JS','Custom JS executed'); }catch(e){ L('JS','Custom JS error: '+e.message); } break; }
      default: L('Workflow',step.action+' done');
    }
  }catch(e){ L('Error',step.action+' failed: '+e.message); }
  try{ const loc=await ev('location.href'); const ls=String(loc||''); if(ls && !CHR_ERR_URL.test(ls) && ls!==t.url){ t.url=ls; pushHist(t,ls); } }catch{}
}
function pushHist(t,u){
  if(!Array.isArray(t.history)||!t.history.length){ t.history=[t.url||u]; t.histIdx=t.history.length-1; }
  if(t.histIdx==null||t.histIdx<0||t.histIdx>=t.history.length) t.histIdx=t.history.length-1;
  if(t.history[t.histIdx]!==u){ t.history=t.history.slice(0,t.histIdx+1); t.history.push(u); t.histIdx=t.history.length-1; }
}
async function fillStandby(s){
  // Extra verified proxies = standby IP pool for tabs added later.
  if(!s || s._standbyFilling) return;
  s._standbyFilling=true;
  try{
    s._standby=s._standby||[];
    const usedKeys=new Set((s.tabs||[]).map(t=>proxyCanonical(t.proxy)).filter(Boolean));
    const usedIps=new Set((s.tabs||[]).map(t=>t.exitIp).filter(Boolean));
    s._standby.forEach(q=>{ usedKeys.add(proxyCanonical(q)); usedIps.add(q.ip); });
    const standbyUrl=s.url||s.tabs?.[0]?.url||'';
    const cands=((S.myProxies||[]).filter(p=>p&&p.host&&p.enabled!==false&&!p.testedError&&!usedKeys.has(proxyCanonical(p))&&!proxyBadForUrl(p,standbyUrl)));
    const setCount=(n)=>{ const el=document.getElementById('st-standby'); if(el) el.textContent=n; };
    setCount(s._standby.length);
    for(let off=0; off<cands.length; off+=6){
      if(s._stopReq) break;
      const chunk=cands.slice(off,off+6);
      const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:chunk.map(p=>({protocol:p.protocol,host:p.host,port:p.port,username:p.username||'',password:p.password||''}))})},30000);
      const byKey={}; chunk.forEach(p=>{ byKey[`${p.host}:${p.port}|${p.username||''}`]=p; });
      (ok||[]).forEach(x=>{
        if(!x.ok||!x.ip||usedIps.has(x.ip)) return;
        const c=byKey[`${x.host}:${x.port}|${x.username||''}`]; if(!c) return;
        usedIps.add(x.ip); usedKeys.add(proxyCanonical(c));
        s._standby.push({protocol:String(c.protocol||'socks5').toLowerCase(),host:c.host,port:c.port,username:c.username||'',password:c.password||'',name:c.name||'',ip:x.ip,latencyMs:x.latencyMs,proxy:proxyCanonical(c)});
        log(s,'Proxy',`Standby IP ready: ${c.host}:${c.port}${c.username?' [vault]':''} → ${x.ip}`);
      });
      setCount(s._standby.length);
      save();
    }
  } finally { s._standbyFilling=false; }
}
const CHR_ERR_URL=/^(chrome-error:|about:blank)/i;
const CHR_ERR_STATUS=['ERROR','BLOCKED'];
function clearTabRetry(t){ if(t && t._retryTimer){ clearTimeout(t._retryTimer); t._retryTimer=null; } }
function retryDelayMs(n){ const d=[4000,8000,15000,30000,60000]; return d[Math.min(Math.max(0,(n||1)-1),d.length-1)]; }
/* A tab whose navigation failed stays usable: the page record keeps pointing at
   Chromium's committed error page (so the live view shows the real 403/network
   error), status becomes BLOCKED (HTTP error page) or ERROR (network/proxy/DNS),
   and an auto-retry with backoff is scheduled until the session is stopped. */
function scheduleTabRetry(s,t){
  clearTabRetry(t);
  if(!s||!t||t.closed||s.status!=='RUNNING'||s._stopReq) return 0;
  const ms=retryDelayMs(t._chrRetries||1);
  t.retryAt=Date.now()+ms;
  const sid=s.id;
  t._retryTimer=setTimeout(()=>{
    t._retryTimer=null; t.retryAt=0;
    const ss=S.sessions.find(x=>x.id===sid)||s;
    if(!t.closed && ss.status==='RUNNING' && !ss._stopReq) ensureChromium(ss,t,{force:true});
  }, ms);
  (timers[s.id]=timers[s.id]||[]).push(t._retryTimer);
  return ms;
}
function applyNavFailure(s,t,j){
  const httpStatus=Number(j?.httpStatus||0)||0;
  const errorText=String(j?.errorText||j?.nav?.errorText||'');
  const msg=String(j?.error||j?.nav?.error||errorText||'Navigation failed');
  const blocked=httpStatus>=400 || /ERR_HTTP_RESPONSE_CODE_FAILURE/i.test(errorText);
  resetTabSchedule(s,t); // stop normal timers + any earlier retry timer
  t.status=blocked?'BLOCKED':'ERROR';
  t.chrError=msg; t.chrErrorText=errorText; t.httpStatus=httpStatus; t.chrErrAt=Date.now(); t._chrDead=false;
  t._chrRetries=(t._chrRetries||0)+1;
  const timedOutErr=/ERR_TIMED_OUT/i.test(errorText+' '+msg);
  const proxyErr=!!t.proxy && (isProxyConnErr(errorText,msg) || (timedOutErr && (t._chrRetries||0)>=1) || ((t._chrRetries||0)>=2 && isConnLevelErr(errorText,msg)));
  if(proxyErr){ // this proxy cannot connect — remember it so it is not picked again
    t._badProxies=t._badProxies||{}; t._badProxies[proxyKeyHostPort(t.proxy)]=true;
    const p=(S.myProxies||[]).find(x=>x&&proxyKeyHostPort(x)===proxyKeyHostPort(t.proxy));
    if(p){ p.testedError=p.testedError||'SOCKS connection failed'; p.exitIp=null; p.testedAt=Date.now(); }
  }
  const waitMs=(s.status==='RUNNING'&&!s._stopReq&&!proxyErr)?scheduleTabRetry(s,t):0;
  const via=t.proxy?`proxy ${t.proxyHost||((t.proxy.host||'')+':'+(t.proxy.port||''))}${t.proxy.username?' [vault]':''}`:'direct';
  log(s, t.proxy?'Proxy':'Tab', `Tab ${t.tabIndex+1}: ${via} — ${blocked?'blocked':'failed'}: ${msg}${waitMs?` — retrying in ${Math.round(waitMs/1000)}s`:proxyErr?' — proxy could not connect':''}`);
  save();
  const ov=typeof document!=='undefined'&&document.getElementById('fs-overlay');
  const fsOpen=!!(ov&&!ov.classList.contains('hidden'));
  if(view==='monitor'||(view==='tabdetail'&&!fsOpen)) render();
  // A dead proxy must not be retried forever: switch this tab to another
  // Vault proxy (verified/clean first). Only when nothing is left do we fall
  // back to the local IP so automation keeps running.
  if(proxyErr && s.status==='RUNNING' && !s._stopReq){
    const next=pickCleanProxyForTab(s,t);
    if(next && switchTabProxy(s,t,next,'proxy failed to connect; switched to')) return false;
    const anyLeft=(S.myProxies||[]).some(q=>q&&q.host&&q.enabled!==false&&!q.testedError&&!t._badProxies[proxyKeyHostPort(q)]);
    if(!anyLeft && t.proxy){
      const oldPage=t.chrPageId;
      t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false;
      if(oldPage){ chrPost('/v1/chromium/close',{pageId:oldPage}).catch(()=>{}); if(t.chrPageId===oldPage) t.chrPageId=null; }
      t.proxy=null; t.proxyHost=null; t.exitIp=null; t.proxyBlocked=false; t.status='LOADING';
      t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t.retryAt=0;
      t.chrReadyAt=Date.now()+Math.max(s._chrBoot||10000,25000);
      log(s,'Warn',`Tab ${t.tabIndex+1}: no working proxy left — this tab now uses your local IP`);
      save(); setTimeout(()=>ensureChromium(s,t,{force:true}),60); return false;
    }
  }
  // Keep the retained Chromium error page live (screenshot polling) so the
  // user sees the real 403/network page instead of a blank view.
  if(t.chrPageId){
    if(fsOpen&&view==='tabdetail'){ const fr=document.getElementById('frame-fs-'+t.tabId); if(fr) fr.style.display='none'; }
    try{ chrStartPoll(t); }catch{}
  }
  return false;
}
function applyNavSuccess(s,t,j,opts={}){
  const first=!t.chrPageId;
  const prevErr=CHR_ERR_STATUS.includes(t.status) || !!t.chrError;
  if(j?.pageId) t.chrPageId=j.pageId;
  if(opts.base) t.chrBase=opts.base;
  const httpStatus=Number(j?.httpStatus||0)||0;
  t.chrReadyAt=Date.now(); t._aiLoadedAt=Date.now(); t.status='LOADED'; t.chrError=''; t.chrErrorText=''; t.httpStatus=httpStatus; t.chrErrAt=0;
  t._chrRetries=0; t._chrDead=false; clearTabRetry(t); t.retryAt=0;
  const fu=j?.finalUrl&&!CHR_ERR_URL.test(String(j.finalUrl))?String(j.finalUrl):'';
  if(fu && /^https?:/i.test(fu)) t.finalUrl=fu; else delete t.finalUrl;
  if(t.chrPageId) s._chrMode=true;
  if(s.status==='RUNNING' && s._chrMode && !s._stopReq && !t._schedActive) armTabSchedule(s,t);
  if(s.config.customJs && t.chrPageId && !s._stopReq){
    chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js:s.config.customJs})
      .then(r=>{ if(r.j?.error) log(s,'JS',`Tab ${t.tabIndex+1}: Custom JS error: `+r.j.error); else log(s,'JS',`Tab ${t.tabIndex+1}: Custom JS executed`); })
      .catch(()=>{});
  }
  if(!opts.quiet && (first||prevErr)) log(s,'Tab',`Tab ${t.tabIndex+1}: ${first?'page opened':'page loaded'} — ${urlHost(t.url)}${t.proxyHost?' via proxy '+t.proxyHost:' (direct)'}`);
  save();
  const ov=typeof document!=='undefined'&&document.getElementById('fs-overlay');
  const fsOpen=!!(ov&&!ov.classList.contains('hidden'));
  if(t.chrPageId && fsOpen && view==='tabdetail'){ const fr=document.getElementById('frame-fs-'+t.tabId); if(fr) fr.style.display='none'; }
  if(view==='monitor'||(view==='tabdetail'&&!fsOpen)) render();
  if(t.chrPageId){
    try{ chrStartPoll(t); }catch{}
    watchTabProxyDetection(s,t,t.chrPageId).catch(()=>{});
  }
  return true;
}
async function manualRetryTab(s,t){
  if(!s||!t) return;
  resetTabSchedule(s,t);
  t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t._chrDead=false;
  t._chrOpenQueued=false; t.status='LOADING'; t.chrReadyAt=Date.now()+(s._chrBoot||10000);
  log(s,'Tab',`Tab ${t.tabIndex+1}: retrying ${urlHost(t.url)}${t.proxyHost?' via proxy '+t.proxyHost:' (direct)'}`);
  save();
  if(view==='monitor'||view==='tabdetail') render();
  await ensureChromium(s,t,{force:true});
}
async function chrRefreshTab(s,t){
  // Refresh = navigate to the tab's last good URL; structured result tells us
  // whether the page came back or failed (403/proxy/DNS) so the tab is never
  // left pretending to be LOADED on an error page.
  if(!t?.chrPageId) return false;
  const cancel=t._chrCancel||0;
  const stale=()=>t.closed || s.status!=='RUNNING' || (t._chrCancel||0)!==cancel || !t.chrPageId;
  try{ await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js:'try{history.scrollRestoration="manual";}catch(e){}'}); }catch{}
  if(stale()) return false;
  const target=tabTarget(t,s);
  t.url=target; // display/log the target we are actually re-opening
  const r=await chrPost('/v1/chromium/navigate',{pageId:t.chrPageId,url:target}).catch(()=>({j:null}));
  if(stale()) return false; // stopped/paused/closed/navigated elsewhere while the navigate was in flight
  const j=r.j;
  if(j && j.ok!==false && !j.error){
    applyNavSuccess(s,t,j,{quiet:true,base:r.base});
    await resetChrScroll(t);
    if(stale()) return true;
    log(s,'Refresh',`Tab ${t.tabIndex+1}: target URL re-opened (#${t.refreshCount})`);
    save();
    return true;
  }
  if(j && j.gone){
    t.chrPageId=null; t._chrDead=false;
    applyNavFailure(s,t,{error:'Browser page was closed — reopening',errorText:'',httpStatus:0});
    return false;
  }
  applyNavFailure(s,t,j||{error:'Backend unreachable — could not refresh the page'});
  return false;
}
async function resetChrScroll(t){
  if(!t?.chrPageId) return;
  try{ await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js:'(()=>{try{window.scrollTo(0,0);}catch(e){} const se=document.scrollingElement||document.documentElement; if(se) se.scrollTop=0; try{const els=[...document.querySelectorAll("*")].filter(e=>e.scrollTop>0&&e.scrollHeight>e.clientHeight+40);els.forEach(e=>e.scrollTop=0);}catch(e){} return Math.round(window.scrollY||0);})()'}); }catch{}
}
async function recoverChrErrorTab(s,t){
  if(!s||!t?.chrPageId) return false;
  const cancel=t._chrCancel||0;
  const stale=()=>t.closed || s.status!=='RUNNING' || (t._chrCancel||0)!==cancel || !t.chrPageId;
  const fallback=normalizeUrl(s.extraUrls?.[t.tabIndex]||s.url);
  if(t.url && CHR_ERR_URL.test(String(t.url))){ t.url=fallback; pushHist(t,fallback); }
  // Known error state (structured nav failure) or the live document is
  // Chromium's own chrome-error page (e.g. page script navigated to a dead URL).
  let cur='';
  try{ const r=await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js:'location.href'}); cur=String(r?.j&&!r.j.error?r.j.result||'':''); }catch{}
  if(stale()) return false;
  const errState=CHR_ERR_STATUS.includes(t.status)||!!t.chrError;
  if(!errState && !CHR_ERR_URL.test(cur)) return false;
  const target=tabTarget(t,s)||fallback;
  log(s,'Recover',`Tab ${t.tabIndex+1}: error page from a failed navigation — reopening ${target}`);
  const r=await chrPost('/v1/chromium/navigate',{pageId:t.chrPageId,url:target}).catch(()=>({j:null}));
  if(stale()) return false; // stopped/paused/closed/navigated elsewhere while the navigate was in flight
  const j=r.j;
  if(j && j.ok!==false && !j.error){
    t.url=target; pushHist(t,target);
    applyNavSuccess(s,t,j,{quiet:true,base:r.base});
    log(s,'Recover',`Tab ${t.tabIndex+1}: page recovered`);
    save();
    return true;
  }
  if(j && j.gone){ t.chrPageId=null; t._chrDead=false; applyNavFailure(s,t,{error:'Browser page was closed — reopening',errorText:'',httpStatus:0}); return true; }
  applyNavFailure(s,t,j||{error:'Backend unreachable — could not reopen the page'});
  return true;
}
/* ---------------- AI automation + URL Killer agent ---------------- */
const AI_LIB_JS=`const vis=e=>{try{const r=e.getBoundingClientRect(),st=getComputedStyle(e);return r.width>4&&r.height>4&&st.visibility!=='hidden'&&st.display!=='none';}catch{return false;}};
const safe=e=>!/logout|delete|checkout|purchase|buy now|pay now|sign out|remove account/i.test((e.innerText||e.getAttribute('aria-label')||''));
const label=e=>((e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('href')||'').trim().replace(/\\s+/g,' ').slice(0,90));
const all=()=>[...document.querySelectorAll('a,button,[role="button"],input[type=submit]')].filter(vis).filter(safe);
const isClose=e=>/^(×|x|close|dismiss|skip ad|skip|✕|✖)$/i.test(label(e))||/close|dismiss|popup|modal|ad-close|cross/i.test((e.className||'')+' '+(e.id||'')+' '+(e.getAttribute('aria-label')||''));
const isDownload=e=>/download|save file|get file|free download|direct link|ডাউনলোড/i.test(label(e))||e.hasAttribute('download');
const isPath=e=>/continue|next|proceed|go on|click here|skip|allow|open|verify|start|get link|forward|→|>>/i.test(label(e))&&!/skip ad/i.test(label(e));
const adLike=e=>{try{let p=e;for(let i=0;i<5&&p;i++,p=p.parentElement){const k=(p.className&&typeof p.className==='string'?p.className:'')+' '+(p.id||'')+' '+(p.getAttribute&&p.getAttribute('data-ad')||'');if(/\\b(ads?|advert|sponsor|banner|popup|modal|overlay|interstitial|promo)\\b/i.test(k)||p.tagName==='INS'||/sponsored/i.test(p.getAttribute('rel')||''))return true;}return false;}catch{return false;}};`;
const AI_SCAN_JS=`JSON.stringify((()=>{${AI_LIB_JS}
  const txt=(document.body?.innerText||'').slice(0,3000);
  const wm=txt.match(/(?:wait|please wait|refresh in|starts? in|countdown|seconds?)\\D{0,12}(\\d{1,3})/i);
  const items=all();
  return {url:location.href,title:document.title,scrollY:Math.round(scrollY||0),scrollH:document.scrollingElement?.scrollHeight||0,
    close:items.filter(isClose).map(label),download:items.filter(isDownload).map(label),path:items.filter(isPath).map(label),
    adCount:[...document.querySelectorAll('[class*="ad"],[id*="ad"],[data-ad],[class*="sponsor"],iframe,ins')].filter(vis).length,
    links:items.length,waitSec:wm?Number(wm[1]):0};
})())`;
const AI_CLICK_JS=kind=>`(()=>{${AI_LIB_JS}
  const k=${JSON.stringify(kind)}; let list=all();
  if(k==='close') list=list.filter(isClose);
  else if(k==='download') list=list.filter(isDownload);
  else if(k==='path') list=list.filter(isPath);
  else if(k==='ad'){
    const ads=[...document.querySelectorAll('[class*="ad"],[id*="ad"],[data-ad],[class*="sponsor"],iframe,ins')].filter(vis);
    const direct=ads.map(e=>e.closest('a,button,[role="button"]')||e.querySelector('a,button,[role="button"]')||e).filter(vis).filter(safe);
    if(direct.length) list=direct; // prefer an on-screen ad; otherwise any visible link
  }
  if(!list.length) return '';
  const el=list[Math.floor(Math.random()*Math.min(list.length,3))];
  const tx=label(el)||'(ad)'; el.click(); return tx;
})()`;
const aiSleep=ms=>new Promise(r=>setTimeout(r,ms));
async function aiEval(t,js){
  if(!t?.chrPageId) return null;
  try{ const r=await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js}); return r.j&&!r.j.error?r.j.result:null; }catch{ return null; }
}
async function aiScan(t){ const raw=await aiEval(t,AI_SCAN_JS); try{ return JSON.parse(raw); }catch{ return null; } }
async function aiClick(t,kind){ const tx=await aiEval(t,AI_CLICK_JS(kind)); return tx?String(tx):''; }
async function tabPageText(t){
  if(t?.chrPageId){
    const raw=await aiEval(t,`JSON.stringify((()=>{
      const txt=(document.body?.innerText||document.documentElement?.innerText||'').replace(/\\s+/g,' ').trim().slice(0,1000);
      const btns=[...document.querySelectorAll('a,button,[role="button"],input[type=submit]')]
        .filter(e=>{try{const r=e.getBoundingClientRect(),st=getComputedStyle(e);return r.width>4&&r.height>4&&st.display!=='none'&&st.visibility!=='hidden';}catch{return false;}})
        .map(e=>((e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||'')).trim().replace(/\\s+/g,' '))
        .filter(Boolean).slice(0,14);
      return {text:txt,buttons:[...new Set(btns)]};
    })())`);
    try{ const o=JSON.parse(raw); if(o&&(o.text||o.buttons?.length)) return o; }catch{}
  }
  if(t?.html){
    const div=document.createElement('div'); div.innerHTML=t.html;
    const txt=(div.innerText||div.textContent||'').replace(/\s+/g,' ').trim().slice(0,1000);
    const buttons=[...div.querySelectorAll('a,button')].map(e=>(e.innerText||'').trim().replace(/\s+/g,' ')).filter(Boolean).slice(0,14);
    return {text:txt,buttons:[...new Set(buttons)]};
  }
  return {text:'',buttons:[]};
}
async function translateTab(s,t){
  const box=$('#tab-translate-result');
  if(box) box.innerHTML='<p class="muted">Reading page &amp; translating…</p>';
  const target=$('#tab-translate-lang')?.value||'bn';
  const {text,buttons}=await tabPageText(t);
  if(!text && !buttons.length){ t._translation=null; if(box) box.innerHTML='<p class="muted">No page text yet — open the tab first.</p>'; return; }
  const r=await apiLong('/v1/translate',{method:'POST',body:JSON.stringify({text:text.slice(0,1200),target})},20000);
  let btnOut=[];
  if(buttons.length){
    const br=await apiLong('/v1/translate',{method:'POST',body:JSON.stringify({text:buttons.join(' | ').slice(0,1000),target})},20000);
    btnOut=br?.ok?String(br.translated).split('|').map(x=>x.trim()):buttons;
  }
  t._translation={target,original:text,translated:r?.ok?String(r.translated):'',detected:r?.detected||'',buttons,buttonsTrans:btnOut,error:r?.error||'',at:Date.now()};
  renderTranslateBox(t);
}
function renderTranslateBox(t){
  const box=$('#tab-translate-result'); if(!box) return;
  const tr=t._translation;
  if(!tr){ box.innerHTML='<p class="muted">Tap Translate to read this page in your language.</p>'; return; }
  const rows=tr.buttons.map((b,i)=>`<div class="kv"><span>${esc(b)}</span><b style="font-weight:500;text-align:right">${esc(tr.buttonsTrans[i]||'')}</b></div>`).join('');
  box.innerHTML=`<div class="nested">
    <div class="kv"><span class="muted">Detected language</span><b>${esc(tr.detected||'unknown')} → ${esc(tr.target)}</b></div>
    <p style="margin:8px 0;line-height:1.55">${esc(tr.translated||tr.error||'Translation unavailable')}</p>
    ${rows?`<div class="subhead">Buttons &amp; links (next step)</div>${rows}`:''}
    <details style="margin-top:6px"><summary class="muted">Original page text</summary><p class="muted" style="white-space:pre-wrap;word-break:break-word">${esc(tr.original)}</p></details>
  </div>`;
}
// URL Killer: capture window.open popups so ad popups can be blocked and
// "Continue" popups can be followed in the same tab like a human would.
const UK_HOOK_JS=`(()=>{if(window.__ukHooked)return true;window.__ukHooked=true;window.__ukPopups=[];
  const orig=window.open;
  window.open=function(u,t,f){const s=String(u||'');window.__ukPopups.push(s);
    if(/ad|sponsor|doubleclick|adsterra|popads|propeller/i.test(s)&&window.__ukBlockAds!==false)return null;
    if(s&&s!=='about:blank'){try{location.href=s;}catch{}}
    return null;};
  return true;})()`;
const UK_SCAN_JS=`JSON.stringify((()=>{${AI_LIB_JS}
  const txt=(document.body?.innerText||'').slice(0,4000);
  const wm=txt.match(/(?:wait|please wait|refresh in|starts? in|ready in|countdown|seconds?)\\D{0,14}(\\d{1,3})/i);
  const cd=[...document.querySelectorAll('[id*="countdown"],[class*="countdown"],[id*="timer"],[class*="timer"],[data-countdown],[data-time]')]
    .map(e=>Number(String(e.getAttribute('data-countdown')||e.getAttribute('data-time')||e.innerText||'').replace(/[^0-9]/g,'').slice(0,3))||0).filter(n=>n>0&&n<=120);
  const meta=document.querySelector('meta[http-equiv="refresh" i]');
  const mc=meta?(meta.getAttribute('content')||'').match(/(\\d+)\\s*;?\\s*(?:url=([^'"]+))?/i):null;
  return {url:location.href,title:document.title,text:txt.slice(0,400),
    waitSec:wm?Number(wm[1]):0,cdSec:cd.length?Math.min(...cd):0,
    metaRefreshSec:mc?Number(mc[1]):0,metaRefreshUrl:mc&&mc[2]?String(mc[2]):'',
    close:all().filter(isClose).map(label),
    adCount:[...document.querySelectorAll('[class*="ad"],[id*="ad"],[data-ad],[class*="sponsor"],iframe,ins')].filter(vis).length,
    overlayCount:[...document.querySelectorAll('[class*="overlay"],[class*="popup"],[class*="modal"],[class*="interstitial"]')].filter(vis).length,
    popups:(window.__ukPopups||[]).slice(0,10),
    forms:[...document.querySelectorAll('form')].filter(vis).length,
    links:all().length};
})())`;
// Advanced scored candidate explorer: ranks progress/download buttons above ads.
const UK_EXPLORE_JS=`JSON.stringify((()=>{${AI_LIB_JS}
  const mainUrl=${'__MAIN__'}; let mainHost='';try{mainHost=new URL(mainUrl).host.replace(/^www\\./,'');}catch{}
  const AD_HOSTS=/googleadservices|doubleclick|googlesyndication|adsterra|propellerads|exoclick|popads|taboola|outbrain|clickserve|adservice|track|affiliate/i;
  const BAD=/install|subscribe|notification|newsletter|sign in|log in|buy now|pricing|privacy|terms|advertisement|sponsored/i;
  const GOOD=/continue|next|proceed|click here|open link|get link|download|verify|allow|start|forward|→|>>|skip|go now/i;
  const items=[...document.querySelectorAll('a[href],button,[role="button"],input[type=submit],input[type=button],area[href]')].filter(vis).filter(safe);
  const list=items.map(e=>{
    const t=label(e), href=e.getAttribute('href')||e.action||e.getAttribute('onclick')||'';
    let s=0;
    if(mainHost && href.includes(mainHost)) s+=80;
    if(GOOD.test(t)) s+=35;
    if(isDownload(e)) s+=25;
    if(isPath(e)) s+=15;
    if(/^(continue|next|btn|cta|submit|go|download|link)/i.test((e.id||'')+' '+(typeof e.className==='string'?e.className:''))) s+=15;
    if(/window\\.open|location\\./i.test(e.getAttribute('onclick')||'')) s+=10;
    const r=e.getBoundingClientRect(); if(r.top>=0&&r.top<innerHeight) s+=8;
    if(adLike(e)) s-=90;
    if(BAD.test(t)) s-=70;
    if(AD_HOSTS.test(href)) s-=80;
    if(e.disabled||e.getAttribute('aria-disabled')==='true') s-=40;
    return {t:t.slice(0,70),href:String(href).slice(0,180),s:Math.round(s),dl:isDownload(e),dis:!!e.disabled};
  }).filter(x=>x.s>0).sort((a,b)=>b.s-a.s).slice(0,12);
  window.__ukCands=list;
  return {cands:list,count:items.length};
})())`;
const UK_ACT_JS=(kind,mainUrl,arg)=>`(()=>{${AI_LIB_JS}
  const k=${JSON.stringify(kind)}, mainUrl=${JSON.stringify(mainUrl)}, arg=${JSON.stringify(arg)};
  if(k==='hook') return (${UK_HOOK_JS});
  if(k==='popups'){window.__ukPopups=[];return true;}
  if(k==='click'){
    const c=(window.__ukCands||[])[arg];
    if(!c) return '';
    const items=[...document.querySelectorAll('a[href],button,[role="button"],input[type=submit],input[type=button],area[href]')].filter(vis).filter(safe);
    const el=items.find(e=>label(e)===c.t && (e.getAttribute('href')||e.action||e.getAttribute('onclick')||'').slice(0,180)===c.href);
    if(!el) return '';
    const tx=label(el)||c.href; el.click(); return tx;
  }
  if(k==='close'){
    const b=all().filter(isClose)[arg||0]||all().filter(isClose)[0];
    if(!b) return ''; const tx=label(b); b.click(); return tx;
  }
  if(k==='stripAds'){
    const nodes=[...document.querySelectorAll('[class*="ad"],[id*="ad"],[data-ad],[class*="sponsor"],[class*="overlay"],[class*="interstitial"],iframe,ins')]
      .filter(vis).filter(e=>!e.querySelector('main,article,#content')&&!/main|content|article/i.test(e.id||''));
    let n=0; for(const e of nodes){ try{e.remove();n++;}catch{} }
    return String(n);
  }
  if(k==='submit'){
    const f=[...document.querySelectorAll('form')].filter(vis)[0];
    if(!f) return ''; const b=[...f.querySelectorAll('button,input[type=submit]')].filter(vis)[0];
    if(b){const tx=label(b);b.click();return tx;} f.submit(); return 'form submitted';
  }
  if(k==='jump'){ location.href=mainUrl; return mainUrl; }
  return '';
})()`;
async function ukAct(t,kind,arg='',mainUrl=''){
  const raw=await aiEval(t,UK_ACT_JS(kind,mainUrl,arg)); return raw==null?'':String(raw);
}
function sameDestination(a,b){
  const norm=x=>{ try{ const u=new URL(normalizeUrl(x)); return u.host.replace(/^www\./,'')+u.pathname.replace(/\/$/,'')+u.search; }catch{ return String(x||'').trim().replace(/\/$/,''); } };
  if(!a||!b) return false; const na=norm(a),nb=norm(b);
  return na===nb || na.startsWith(nb);
}
async function aiHumanStep(s,t){
  const L=(label,msg)=>log(s,label,`Tab ${t.tabIndex+1}: ${msg}`);
  const scan=await aiScan(t); if(!scan) return;
  await aiSleep(300+Math.round(Math.random()*700)); // natural human dwell (timers remain exact)
  if(scan.close.length){ const c=await aiClick(t,'close'); if(c){ L('AI',`closed pop-up "${c}" via cross button`); return; } }
  const age=Date.now()-(t._aiLoadedAt||0);
  const down=180+Math.round(Math.random()*260);
  await aiEval(t,`(()=>{try{scrollTo({top:scrollY+${down},behavior:'smooth'});}catch{scrollTo(0,scrollY+${down});}return Math.round(scrollY);})()`);
  L('AI',`scanned page (${scan.links} links) and scrolled ~${down}px`);
  if(age>=3000 && scan.download.length){ const c=await aiClick(t,'download'); if(c){ L('AI',`clicked download "${c}" after natural dwell`); return; } }
  if(age>=5000 && Math.random()<0.4){ const c=await aiClick(t,'path'); if(c) L('AI',`followed "${c}"`); }
}
async function aiEndAdClick(s,t){
  const c=await aiClick(t,'ad');
  log(s,'AI',`Tab ${t.tabIndex+1}: `+(c?`clicked ad "${c}" ~8s before refresh`:'no ad visible at end of cycle'));
}
const mainHostOf=u=>{ try{ return new URL(normalizeUrl(u)).host.replace(/^www\./,''); }catch{ return ''; } };
async function startUrlKiller(s,t){
  if(t._ukTimer || t.closed || s.status!=='RUNNING') return;
  const loop=async()=>{
    if(t.closed || s.status!=='RUNNING' || s._stopReq || !t.chrPageId) return;
    let delay=1400;
    try{ delay=await urlKillerTick(s,t)||1400; }catch(e){ log(s,'URL Killer',`Tab ${t.tabIndex+1}: ${String(e.message||e).slice(0,140)}`); }
    if(t.closed || s.status!=='RUNNING' || s._stopReq) return;
    t._ukTimer=setTimeout(loop,Math.max(600,Math.min(4000,delay)));
  };
  t._ukTimer=setTimeout(loop,900);
}
async function urlKillerTick(s,t){
  const L=msg=>log(s,'URL Killer',`Tab ${t.tabIndex+1}: ${msg}`);
  const main=normalizeUrl(s.config.mainUrl||''), mHost=mainHostOf(main);
  const adblock=s.config.ukAdblock!==false, popupsOk=s.config.ukPopups!==false, downloadsOk=s.config.ukDownloads!==false;
  const stuckSec=Math.max(5,+s.config.ukStuckSec||20);
  let scan=null; try{ scan=JSON.parse(await aiEval(t,UK_SCAN_JS)); }catch{}
  if(!scan) return 1600;
  if(!t._ukHooked){ await ukAct(t,'hook','',main); await ukAct(t,'popups'); t._ukHooked=true; }
  // 1) Main URL reached -> stay timer (no refresh/scroll timers at all)
  if(sameDestination(scan.url,main)){
    if(!t._ukReachedAt){
      t._ukReachedAt=Date.now(); t._ukStaySec=Math.max(1,+s.config.staySec||10);
      t._ukStuckSince=0; t._ukJumped=false;
      L(`Main URL opened — staying ${t._ukStaySec}s`); notify('Main URL reached',main); save();
      if(view==='monitor'&&monitorId===s.id) render();
    }
    const left=Math.max(0,Math.ceil((t._ukReachedAt+t._ukStaySec*1000-Date.now())/1000));
    t.nextAt=t._ukReachedAt+t._ukStaySec*1000; t.nextLabel='Stay on Main URL · '+left+'s';
    if(Date.now()>=t._ukReachedAt+t._ukStaySec*1000){
      t._ukReachedAt=0; t.nextAt=null; t.nextLabel=null; t._ukWaitUntil=0; t._ukTried=[]; t._ukScanUrl=''; t._ukJumped=false;
      L('stay time over — restarting from shortener'); save();
      await ensureChromium(s,t,{force:true});
    }
    return 1000;
  }
  t.nextAt=null; t.nextLabel='Finding Main URL…';
  if(scan.url!==t._ukScanUrl){
    t._ukScanUrl=scan.url; t._ukCloseTries=0; t._ukStripTries=0; t._ukTried=[]; t._ukWaitUntil=0; t._ukWaitedUrl=''; t._ukFormTried=false;
  }
  // 2) Pop-up / new-tab links captured by the window.open hook
  if(popupsOk && scan.popups.length){
    const p=scan.popups.find(u=>u&&normalizeUrl(u)!==normalizeUrl(scan.url)&&(sameDestination(u,main)||(mHost&&String(u).includes(mHost))))
      ||scan.popups.find(u=>u&&normalizeUrl(u)!==normalizeUrl(scan.url));
    if(p){ await ukAct(t,'popups'); L('followed pop-up link '+String(p).slice(0,90)); return 900; }
  }
  // 3) Close pop-up ads with their cross button (human-like)
  if(adblock && scan.close.length && (t._ukCloseTries||0)<3){
    const c=await ukAct(t,'close',t._ukCloseTries||0);
    if(c){ t._ukCloseTries=(t._ukCloseTries||0)+1; L(`closed ad/pop-up "${c}"`); return 900; }
  }
  // 4) Strip stubborn ad/overlay nodes when the close button doesn't work
  if(adblock && (scan.adCount+scan.overlayCount)>0 && (t._ukStripTries||0)<2 && (t._ukCloseTries||0)>=2){
    const n=await ukAct(t,'stripAds');
    if(+n>0){ t._ukStripTries=(t._ukStripTries||0)+1; L(`removed ${n} stuck ad/overlay element(s)`); return 900; }
  }
  // 5) Honor on-page countdown / disabled timer / meta refresh
  const waitSec=Math.max(scan.waitSec||0,scan.cdSec||0,scan.metaRefreshSec||0);
  if(waitSec>0 && t._ukWaitedUrl!==scan.url){
    t._ukWaitedUrl=scan.url; t._ukWaitUntil=Date.now()+Math.min(waitSec,60)*1000;
    L(`waiting ${Math.min(waitSec,60)}s for on-page countdown`); return 1100;
  }
  if(t._ukWaitUntil && t._ukWaitUntil>Date.now()){
    t.nextLabel='Waiting '+Math.ceil((t._ukWaitUntil-Date.now())/1000)+'s'; return 1000;
  }
  t._ukWaitUntil=0;
  // 6) Meta-refresh that points straight to the Main URL
  if(scan.metaRefreshUrl && sameDestination(scan.metaRefreshUrl,main)){
    await chrPost('/v1/chromium/navigate',{pageId:t.chrPageId,url:normalizeUrl(scan.metaRefreshUrl)});
    L('followed meta-refresh toward Main URL'); return 1000;
  }
  // 7) Ranked candidate click (progress/download buttons beat ads)
  let cands=[]; try{ cands=(JSON.parse(await aiEval(t,UK_EXPLORE_JS.replace('__MAIN__',JSON.stringify(main))) )||{}).cands||[]; }catch{}
  if(!downloadsOk) cands=cands.filter(c=>!c.dl);
  const pick=cands.find(c=>!(t._ukTried||[]).includes(c.t+'|'+c.href));
  if(pick){
    (t._ukTried=t._ukTried||[]).push(pick.t+'|'+pick.href);
    const clicked=await ukAct(t,'click',cands.indexOf(pick),main);
    L((pick.dl?'clicked download ':'followed ')+`"${clicked||pick.t}" (score ${pick.s})`);
    return 1100;
  }
  // 8) Submit an interstitial form if nothing else worked
  if(scan.forms>0 && !t._ukFormTried){
    t._ukFormTried=true; const f=await ukAct(t,'submit');
    if(f){ L('submitted interstitial form ('+f+')'); return 1200; }
  }
  // 9) Stuck recovery: if the ad chain never reaches Main URL, jump directly
  if(!t._ukStuckSince) t._ukStuckSince=Date.now();
  const stuckFor=Math.round((Date.now()-t._ukStuckSince)/1000);
  t.nextLabel='Finding Main URL · '+stuckFor+'s';
  if(stuckFor>=stuckSec && !t._ukJumped){
    t._ukJumped=true; t._ukStuckSince=0;
    L(`ad chain stalled ${stuckFor}s — opening Main URL directly`);
    await chrPost('/v1/chromium/navigate',{pageId:t.chrPageId,url:main});
  }
  return stuckFor>=stuckSec?2200:1400;
}
function resetTabSchedule(s,t){
  if(!t) return;
  t._schedGen=(t._schedGen||0)+1;
  t._schedActive=false;
  if(t._schedTimer){ clearTimeout(t._schedTimer); t._schedTimer=null; }
  if(t._ukTimer){ clearTimeout(t._ukTimer); t._ukTimer=null; }
  if(t._aiAdTimer){ clearTimeout(t._aiAdTimer); t._aiAdTimer=null; }
  t._ukReachedAt=0; t._ukWaitUntil=0; t._ukCloseTries=0; t._ukScanUrl=''; t._ukWaitedUrl='';
  t._ukStripTries=0; t._ukTried=[]; t._ukStuckSince=0; t._ukJumped=false; t._ukFormTried=false;
  clearTabRetry(t); t.retryAt=0;
  t.nextAt=null; t.nextScrollAt=0; t.nextRefreshAt=0; t.nextLabel=null;
}
function _intervalMs(sec,fallback){ return Math.max(1,Number(sec)||fallback)*1000; }
function armTabSchedule(s,t){
  if(!s||!t||t.closed||s.status!=='RUNNING'||t._schedActive) return;
  if(CHR_ERR_STATUS.includes(t.status)) return; // error pages wait for auto-retry, not workflow timers
  if(s._chrMode && !t.chrPageId) return;
  if(s.config.mode==='URL Killer'){ startUrlKiller(s,t); return; } // no refresh/scroll timers
  const nowT=Date.now();
  const scrollMs=_intervalMs(s.config.scrollSec,10), refreshMs=_intervalMs(s.config.refreshSec,30);
  // Both countdowns start from the moment the page is actually loaded/opened.
  // Intervals are always exact (randomization removed).
  t._schedAnchor=nowT;
  t.nextScrollAt=nowT+scrollMs;
  t.nextRefreshAt=nowT+refreshMs;
  t._schedActive=true;
  scheduleTab(s,t);
  if(s.config.mode==='AI automation'){
    if(t._aiAdTimer) clearTimeout(t._aiAdTimer);
    const gen=t._schedGen;
    t._aiAdTimer=setTimeout(()=>{ if(s.status==='RUNNING'&&!t.closed&&t._schedGen===gen&&t.chrPageId) aiEndAdClick(s,t); },Math.max(500,refreshMs-8000));
  }
}
function scheduleTab(s,t){
  if(s.status!=='RUNNING'||t.closed||!t._schedActive) return;
  if(CHR_ERR_STATUS.includes(t.status)) return;
  if(s._chrMode && !t.chrPageId) return;
  if(t._schedTimer){ clearTimeout(t._schedTimer); t._schedTimer=null; }
  const nowT=Date.now();
  const rDue=t.nextRefreshAt||Infinity, sDue=t.nextScrollAt||Infinity;
  const due=Math.min(rDue,sDue); if(!isFinite(due)) return;
  const steps=s.config.workflow?.length? s.config.workflow : [{action:'SMART_SCROLL',value:'450'}];
  const nextStep=steps[(t.stepIdx||0)%steps.length];
  t.nextAt=due;
  t.nextLabel = rDue<=sDue ? 'Refresh page' : stepLabel(nextStep);
  const gen=t._schedGen=(t._schedGen||0)+1;
  const id=setTimeout(()=>runTabTimer(s,t,gen), Math.max(0,due-nowT));
  t._schedTimer=id;
  (timers[s.id]=timers[s.id]||[]).push(id);
}
async function runTabTimer(s,t,gen){
  if(s.status!=='RUNNING'||t.closed||!t._schedActive||t._schedGen!==gen) return;
  if(CHR_ERR_STATUS.includes(t.status)){
    resetTabSchedule(s,t);
    if(!s._stopReq && !t._retryTimer) scheduleTabRetry(s,t);
    return;
  }
  if(s._chrMode && !t.chrPageId){
    resetTabSchedule(s,t); // page vanished: pause timers until ensureChromium reopens and re-arms
    if(!s._stopReq) ensureChromium(s,t);
    return;
  }
  const nowT=Date.now();
  const rDue=t.nextRefreshAt||Infinity, sDue=t.nextScrollAt||Infinity;
  if(nowT+5 < Math.min(rDue,sDue)){ scheduleTab(s,t); return; } // never fire before the configured time
  const refreshMs=_intervalMs(s.config.refreshSec,30), scrollMs=_intervalMs(s.config.scrollSec,10);
  const dueRefresh=rDue<=nowT+1, dueScroll=sDue<=nowT+1;
  if(!dueRefresh && !dueScroll){ scheduleTab(s,t); return; }
  if(dueRefresh){
    t.nextRefreshAt=0; // busy: re-anchored after the refresh completes (never early)
    t.nextAt=null; t.nextLabel='Refreshing page…'; // no stale "Refresh page in 0s" while it runs
    t.refreshCount=(t.refreshCount||0)+1;
    if(s._chrMode){
      let recovered=false;
      try{ recovered=await recoverChrErrorTab(s,t); }catch{}
      if(!recovered && t.chrPageId) await chrRefreshTab(s,t);
      // A refreshed page starts at the top again; never restore the old scroll position.
      if(s.status==='RUNNING'&&!t.closed&&t._schedGen===gen && t.chrPageId && !CHR_ERR_STATUS.includes(t.status)) watchTabProxyDetection(s,t,t.chrPageId).catch(()=>{});
    } else {
      t.lastRefresh=now();
      t.url=tabTarget(t,s);
      log(s,'Refresh',`Tab ${t.tabIndex+1}: target URL re-opened (#${t.refreshCount})`);
      await loadTab(s,t);
    }
    if(s.status!=='RUNNING'||t.closed||t._schedGen!==gen) return;
    t.nextRefreshAt=Date.now()+refreshMs;
  }
  if(dueScroll){
    t.nextScrollAt=0; // busy: re-anchored after the step completes (never early)
    const steps=s.config.workflow?.length? s.config.workflow : [{action:'SMART_SCROLL',value:'450'}];
    const step=steps[(t.stepIdx||0)%steps.length]; t.stepIdx=(t.stepIdx||0)+1;
    t.nextAt=null; t.nextLabel=s.config.mode==='AI automation'?'AI browsing…':stepLabel(step)+'…';
    if(s._chrMode){
      if(s.config.mode==='AI automation') await aiHumanStep(s,t);
      else await execStepChr(s,t,step);
      if(s.config.mode!=='AI automation' && s.config.autoClick && step.action!=='AUTO_CLICK') await execStepChr(s,t,{action:'AUTO_CLICK'});
      if(s.status==='RUNNING'&&!t.closed&&t._schedGen===gen && s.config.customJs && s.config.customJsAutoReload){
        try{ await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'eval',js:s.config.customJs}); log(s,'JS',`Tab ${t.tabIndex+1}: Custom JS executed`); }
        catch(e){ log(s,'JS','Custom JS error: '+e.message); }
      }
    } else {
      let nav=null; try{ const w=frameWin(t.tabId); if(w?.__apNav){ nav=w.__apNav; w.__apNav=null; } }catch{}
      if(nav){
        t.url=normalizeUrl(nav); t.refreshCount=(t.refreshCount||0)+1;
        log(s,'Navigate',`Tab ${t.tabIndex+1} -> ${t.url}`);
        await loadTab(s,t);
      } else {
        if(s.config.mode==='AI automation') await aiHumanStep(s,t);
        else execStep(s,t,step);
        if(s.config.mode!=='AI automation' && s.config.autoClick && step.action!=='AUTO_CLICK') execStep(s,t,{action:'AUTO_CLICK'});
        if(s.config.customJs && s.config.customJsAutoReload){ const w=frameWin(t.tabId); try{ w?.eval(s.config.customJs); log(s,'JS',`Tab ${t.tabIndex+1}: Custom JS executed`); }catch(e){ log(s,'JS','Custom JS timed out/error: '+e.message); } }
      }
    }
    if(s.status!=='RUNNING'||t.closed||t._schedGen!==gen) return;
    t.nextScrollAt=Date.now()+scrollMs;
  }
  if(s.status!=='RUNNING'||t.closed||t._schedGen!==gen) return;
  t.tickCount=(t.tickCount||0)+1; s.lastHeartbeat=now(); saveSoon(); patchTab(s,t);
  const lg=$('#activity-log'); const first=s.logs[s.logs.length-1];
  if(lg&&first){ const d=document.createElement('div'); d.innerHTML=`<span class="muted">${new Date(first.ts).toLocaleTimeString()}</span> ${esc(scrubLabel(first.label))}: ${fmtLive(first.message)}`; lg.prepend(d); while(lg.children.length>40) lg.lastChild.remove(); }
  scheduleTab(s,t);
}
async function startEngine(s){
  stopEngine(s,false);
  s._stopReq=false; s.status='RUNNING';
  if(!s.engineStartedAt){ s._runBase=s.engineLastMs||0; s.engineStartedAt=Date.now(); } // running-time clock — old code checked STOPPED here and silently aborted (tabs never created)
  if(view==='monitor'&&monitorId===s.id) render();
  const cfg=s.config;
  let working=[];
  if(cfg.enableProxy){
    log(s,'Proxy','Syncing live SOCKS5 proxies for per-tab IPs…'); if(view==='monitor')render();
    try{ working = (await getWorkingProxies(cfg.preferredCountry||'', cfg.tabCount, s))||[]; }
    catch(e){ working=[]; log(s,'Warn','Proxy sync failed: '+String(e&&e.message||e).slice(0,140)); }
    if(s._stopReq){ s.status='STOPPED'; if(s._proxyState&&!s._proxyState.finishedAt) s._proxyState.finishedAt=Date.now(); return; }
    if(!working.length) log(s,'Warn','No working SOCKS5 verified — tabs will use your local IP (same for all tabs). Add your own in Network tab → My Proxies (add a proxy with the form).');
  }
  if(!s.tabs.length || s.tabs.length!==cfg.tabCount || s._restart){
    s.tabs = Array.from({length:cfg.tabCount},(_,i)=>{
      const dev=deviceFor(i,cfg); const w = cfg.enableProxy&&working.length? working[i%working.length] : null;
      return { tabId:uid(), sessionId:s.id, tabIndex:i, url:s.extraUrls?.[i]||s.url, targetUrl:searchTransform(normalizeUrl(s.extraUrls?.[i]||s.url)), status:'LOADING',
        refreshCount:0, scrollCount:0, tickCount:0, stepIdx:0, lastRefresh:0, startedAt:now(),
        device:dev, userAgent:dev.ua,
        proxyHost: w?`${w.host}:${w.port}`:null, proxyCountry:w?.country||'',
        proxy: w?{protocol:String(w.protocol||'socks5').toLowerCase(),host:w.host,port:w.port,username:w.username||'',password:w.password||'',name:w.name||''}:null,
        exitIp: w? w.ip : (cfg.enableProxy? null : 'local (same for all tabs)'),
        html:null, direct:false, error:'', chrError:'', chrErrorText:'', httpStatus:0, history:[searchTransform(normalizeUrl(s.extraUrls?.[i]||s.url))], histIdx:0, closed:false };
    });
    s._restart=false;
  }
  s._workingProxies=working; s._standby=[];
  if(cfg.enableProxy){
    if(working.length){
      s.tabs.forEach((t,i)=>{
        const w=working[i%working.length];
        const np={protocol:String(w.protocol||'socks5').toLowerCase(),host:w.host,port:w.port,username:w.username||'',password:w.password||'',name:w.name||'',country:w.country||'',tz:w.tz||null};
        const changed=proxyCanonical(t.proxy)!==proxyCanonical(np);
        t.proxy=np; t.proxyHost=`${w.host}:${w.port}`; t.proxyCountry=w.country||''; t.exitIp=w.ip;
        if(changed&&t.chrPageId){ chrPost('/v1/chromium/close',{pageId:t.chrPageId}); t.chrPageId=null; t._chrDead=false; }
      });
    } else {
      s.tabs.forEach(t=>{ t.proxy=null; t.proxyHost=null; t.exitIp=null; });
    }
  }
  if(s._stopReq){ s.status='STOPPED'; return; }
  const chrSt = await chrGet('/v1/chromium/status').catch(()=>null);
  s._chrMode = !!(chrSt && chrSt.available);
  s._chrBoot = (chrSt && chrSt.browsers>0) ? 3000 : 10000;
  s.status='RUNNING';
  log(s,'Info', s._chrMode?`Opening ${s.tabs.length} tab(s)…`:`Initializing WebView… ${s.tabs.length} tab(s)`);
  s.tabs.forEach((t,i)=>log(s,'Tab',`Creating Tab ${i+1}: ${t.device.name}${t.proxyHost?` · proxy ${t.proxyHost} · exit ${t.exitIp}`:' · direct/local IP'}`));
  save();
  if(view==='monitor'&&monitorId===s.id) render();
  for(const t of s.tabs){
    resetTabSchedule(s,t);
    t._chrOpening=false; t._chrOpenQueued=false; t._chrDead=false;
    t.status='LOADING'; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t._chrRetries=0; t.retryAt=0; t._aiLoadedAt=Date.now(); delete t.finalUrl;
    t.chrReadyAt=Date.now()+((t.proxy?Math.max(s._chrBoot||10000,25000):(s._chrBoot||10000)));
    if(s._chrMode){ ensureChromium(s,t,{force:true}); } else { loadTab(s,t); }
  }
  if(s.config.enableProxy) fillStandby(s); // extra verified IPs -> standby pool (background)
  persistRemote(s);
  notify('Automation started', s.tabs.length+' tab(s) · '+s.url);
}
function closeTab(s,t){
  t.closed=true; resetTabSchedule(s,t); t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false; t._chrOpenQueued=false;
  if(t.chrPageId){ chrPost('/v1/chromium/close',{pageId:t.chrPageId}); t.chrPageId=null; }
  s.tabs=s.tabs.filter(x=>x.tabId!==t.tabId);
  log(s,'Tab',`Tab ${t.tabIndex+1} closed`);
  if(activeTabId===t.tabId){ activeTabId=null; closeFullscreen(); }
  if(!s.tabs.length){ s.status='STOPPED'; log(s,'Info','All tabs closed — session stopped'); }
  save();
}
function isFsOpen(){ const ov=typeof document!=='undefined'&&document.getElementById('fs-overlay'); return !!(ov&&!ov.classList.contains('hidden')); }
function goHistory(s,t,dir){
  t.history=t.history||[t.url]; t.histIdx=t.histIdx??t.history.length-1;
  const n=t.histIdx+dir; if(n<0||n>=t.history.length) return;
  t.histIdx=n; t.url=t.history[n];
  t._badProxyUrl=t.url; t._badProxies={}; t._autoRotateCount=0;
  if(t.chrPageId||s._chrMode){
    resetTabSchedule(s,t); t._chrRetries=0; t._chrDead=false; t._chrErrAt=0; t.status='LOADING';
    t.chrReadyAt=Date.now()+(s._chrBoot||10000);
    log(s,'Navigate',`Tab ${t.tabIndex+1}: ${dir<0?'back':'forward'} -> ${t.url}`);
    save(); if(!isFsOpen()&&(view==='monitor'||view==='tabdetail')) render();
    ensureChromium(s,t,{force:true});
  } else loadTab(s,t,{push:false});
}
function pauseEngine(s){ s.status='PAUSED'; log(s,'Info','Session paused'); stopEngine(s,false); save(); if(view==='monitor')render(); notify('Automation paused',s.url); }
function stopEngine(s,saveIt=true){ s._stopReq=true;
  if(s.engineStartedAt){ s.engineLastMs=(s._runBase||0)+(Date.now()-s.engineStartedAt); s.engineStartedAt=null; }
  if(s._proxyState && !s._proxyState.finishedAt) s._proxyState.finishedAt=Date.now(); // freeze Elapsed after stop
  (timers[s.id]||[]).forEach(clearTimeout); delete timers[s.id];
  for(const t of (s.tabs||[])){
    resetTabSchedule(s,t); t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false; t._chrOpenQueued=false; t._chrRetries=0;
    if(t.chrPageId){ chrPost('/v1/chromium/close',{pageId:t.chrPageId}).catch(()=>{}); t.chrPageId=null; }
    // A tab stopped mid-open must not keep a transient LOADING state (it would
    // render "Opening in 0s" forever on a stopped session), and a retained
    // error state belongs to the live run only (no page is open after Stop).
    if(t.status==='LOADING' || CHR_ERR_STATUS.includes(t.status)){ t.status='IDLE'; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; }
    t._chrDead=false; t.chrReadyAt=0;
  }
  if(![...S.sessions].some(x=>x.id!==s.id && (x.tabs||[]).some(tb=>tb.chrPageId))) chrStopPoll();
  if(saveIt)save();
}
async function persistRemote(s){
  const strip=({html,_schedTimer,_retryTimer,_chrOpening,_chrOpenQueued,_shotBusy,_chrCancel,_chrCallId,...x})=>x;
  const {html,_schedTimer,_retryTimer,_chrOpening,_chrOpenQueued,_shotBusy,_chrCancel,_chrCallId,...rest}=s;
  await api('/v1/sessions',{method:'POST',body:JSON.stringify({...rest,tabs:(s.tabs||[]).map(strip)})});
}
/* schedule due-checker: starts sessions whose time matches (once per minute) */
const _schedRan=new Set();
setInterval(()=>{
  const d=new Date(); const key=`${d.toDateString()} ${d.getHours()}:${d.getMinutes()}`;
  S.schedules.filter(sc=>sc.enabled).forEach(sc=>{
    const rep=sc.repeat||'Daily';
    const dayOk = rep==='Daily' || rep==='Once' || (rep==='Weekdays' && d.getDay()>=1 && d.getDay()<=5) || (rep==='Weekends' && (d.getDay()===0 || d.getDay()===6));
    if(dayOk && sc.hour===d.getHours()&&sc.minute===d.getMinutes()&&!_schedRan.has(key+sc.id)){
      _schedRan.add(key+sc.id); sc.lastRunAt=now();
      const s={id:uid(),profileId:sc.profileId||S.activeProfileId||'default',userId:S.user?.uid||'demo',url:sc.url,extraUrls:sc.extraUrls||[],status:'STOPPED',createdAt:now(),updatedAt:now(),lastHeartbeat:0,
        config:{tabCount:sc.tabCount,refreshSec:sc.refreshSec,scrollSec:sc.scrollSec,mode:sc.mode||'Manual step',mainUrl:sc.mainUrl||'',staySec:sc.staySec||10,browserMode:sc.browserMode||'MOBILE',desktopMode:sc.desktopMode,randomizeIntervals:false,enableSpoofing:sc.enableSpoofing,enableProxy:sc.enableProxy,autoClick:sc.autoClick,autoPauseLowMemory:true,customJs:sc.customJs,customJsAutoReload:false,workflow:sc.workflow},
        tabs:[],logs:[{ts:now(),label:'Schedule',message:'Started by schedule'}]};
      S.sessions.unshift(s); save(); startEngine(s); notify('Schedule started',sc.url);
      if(sc.runMinutes>0) setTimeout(()=>{
        if(s.status==='RUNNING'||s.status==='PAUSED'){
          log(s,'Info',`Run duration reached (${sc.runMinutes} min) — stopping`);
          s.status='STOPPED'; stopEngine(s); save(); if(view==='monitor') render();
        }
      }, sc.runMinutes*60000);
      if(rep==='Once') sc.enabled=false;
    }
  });
},20000);

/* ---------------- actions ---------------- */
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='pf-switch'){ S.activeProfileId=t.value; save(); render(); toast('Active profile switched'); return; }
  if(t.dataset.set==='notifications'){ S.settings.notifications=t.checked; save(); if(t.checked) requestNotifPermission(); }
  if(t.id==='pf-notif'){ const st=$('#pf-notif-status'); if(st) st.textContent=notifStatusText(); if(t.checked) requestNotifPermission(); toast(t.checked?'Notifications on':'Notifications off'); }
  if(t.dataset.step!==undefined){
    editorSteps[+t.dataset.step][t.dataset.field]=t.value;
    if(t.dataset.field==='action'){ const box=$('#steps'); if(box) box.innerHTML=editorSteps.map(stepRow).join(''); }
  }
});
document.addEventListener('click', async e=>{
  const el=e.target.closest('[data-act]'); if(!el) return;
  const act=el.dataset.act, id=el.dataset.id;
  const sessById=()=>S.sessions.find(x=>x.id===id);
  switch(act){
    case 'grant-vpn': S.vpn.granted=true; save(); toast('VPN permission granted'); render(); break;
    case 'grant-batt': S.vpn.battery=true; save(); toast('Battery exemption granted'); render(); break;
    case 'onboard-done': S.onboarding_complete=true; save(); view='login'; render(); break;
    case 'google-signin': case 'browser-signin': {
      el.disabled=true; el.textContent= act==='google-signin'?'Signing in…':'Signing in via Google web auth…';
      const name=$('#li-name').value||'Demo User', email=$('#li-email').value||'demo.user@example.com';
      const r=await api('/v1/auth/google',{method:'POST',body:JSON.stringify({idToken:'dev-token',name,email})});
      S.user = r?.user || {uid:'u_demo',name,email,photoUrl:''};
      if(r?.token) localStorage.setItem('autopilot_clone_token',r.token);
      save(); view='home'; show(); toast('Signed in as '+S.user.name); break; }
    case 'goto': view=(el.dataset.to==='sessions')?'home':el.dataset.to; render(); window.scrollTo(0,0); break;
    case 'goto-monitor': view='monitor'; render(); break;
    case 'new-session': editing=null; editorMode='Manual step'; editorMainUrl=''; editorSteps=[]; view='editor'; render(); break;
    case 'edit-session': { const s=sessById(); editing=s; editorMode=s.config.mode||'Manual step'; editorMainUrl=s.config.mainUrl||''; editorSteps=JSON.parse(JSON.stringify(s.config.workflow||[])); view='editor'; render(); break; }
    case 'tabs-plus': { const n=$('#tabcount'); n.textContent=+n.textContent+1; break; }
    case 'tabs-minus': { const n=$('#tabcount'); n.textContent=Math.max(1,+n.textContent-1); break; }
     case 'step-add': editorSteps.push({id:uid(),action:'CLICK',target:'',value:'',optional:false}); render(); break;
    case 'step-del': editorSteps.splice(+el.dataset.i,1); render(); break;
    case 'step-up': { const i=+el.dataset.i; if(i>0)[editorSteps[i-1],editorSteps[i]]=[editorSteps[i],editorSteps[i-1]]; render(); break; }
    case 'step-down': { const i=+el.dataset.i; if(i<editorSteps.length-1)[editorSteps[i+1],editorSteps[i]]=[editorSteps[i],editorSteps[i+1]]; render(); break; }
    case 'save-session': {
      const url=normalizeUrl($('#f-url').value.trim());
      if(!url) return toast('Add a URL');
      const mode=$('#f-preset')?.value||'Manual step';
      if(mode==='Manual step' && !editorSteps.length) return toast('Add at least one workflow step');
      const mainUrl=mode==='URL Killer'?normalizeUrl(($('#f-mainurl')?.value||'').trim()):'';
      if(mode==='URL Killer' && !mainUrl) return toast('Add the Main URL (real destination)');
      const cfg={tabCount:+$('#tabcount').textContent,refreshSec:+$('#f-refresh').value||30,scrollSec:+$('#f-scroll').value||10,
        mode,mainUrl,staySec:+$('#f-staysec')?.value||10,
        ukAdblock:$('#f-uk-adblock')?.checked??true,ukPopups:$('#f-uk-popups')?.checked??true,ukDownloads:$('#f-uk-downloads')?.checked??true,ukStuckSec:+$('#f-uk-stuck')?.value||20,
        browserMode:$('#f-mode').value,desktopMode:$('#f-mode').value==='DESKTOP',
         enableSpoofing:$('#f-enableSpoofing')?.checked??false,enableProxy:$('#f-enableProxy')?.checked??false,rotateProxy:$('#f-rotateProxy')?.checked??false,autoClick:false,
         randomizeIntervals:false,autoPauseLowMemory:$('#f-autoPauseLowMemory')?.checked??false,
        customJs:$('#f-customjs').value,customJsAutoReload:$('#f-customjsauto').checked,workflow:editorSteps};
      const extra=[]; // single target URL only
      if(editing?.id){ const s=sessById(); Object.assign(s,{url,extraUrls:extra,config:cfg,updatedAt:now()}); if(s.status==='RUNNING'){stopEngine(s,false); s.tabs=[]; startEngine(s);} }
      else { const s={id:uid(),profileId:S.activeProfileId||'default',userId:S.user?.uid||'demo',url,extraUrls:extra,status:'STOPPED',createdAt:now(),updatedAt:now(),lastHeartbeat:0,config:cfg,tabs:[],logs:[{ts:now(),label:'Info',message:'Session created'}]}; S.sessions.unshift(s); editing=s; }
      save(); await persistRemote(editing); monitorId=editing.id; activeTabId=null; view='monitor'; render(); toast('Session saved'); break; }
    case 'delete-session': if(confirm('Delete this session and its logs?')){ const s=sessById(); stopEngine(s,false); S.sessions=S.sessions.filter(x=>x.id!==id); save(); render(); } break;
    case 'clear-done': S.sessions=S.sessions.filter(s=>!['STOPPED','ERROR'].includes(s.status)); save(); render(); break;
    case 'open-monitor': monitorId=id; activeTabId=null; view='monitor'; render(); break;
    case 'mon-add-tab': { const s=S.sessions.find(x=>x.id===monitorId); if(!s) break;
      const i=s.tabs.length, cfg=s.config, dev=deviceFor(i,cfg);
      const wp=s._workingProxies||[]; let w=null;
      if(cfg.enableProxy){
        if((s._standby||[]).length){ w=s._standby.shift(); wp.push(w); s._workingProxies=wp; log(s,'Proxy',`Tab ${i+1} got standby IP ${w.ip}`); setTimeout(()=>fillStandby(s),500); }
        else if(wp.length){ w=wp[i%wp.length]; log(s,'Proxy',`Tab ${i+1} shares IP ${w.ip||w.host} (standby empty)`); }
      }
      const nt={tabId:uid(),sessionId:s.id,tabIndex:i,url:s.extraUrls?.[i]||s.url,targetUrl:searchTransform(normalizeUrl(s.extraUrls?.[i]||s.url)),status:'LOADING',refreshCount:0,scrollCount:0,tickCount:0,stepIdx:0,lastRefresh:0,startedAt:now(),
        device:dev,userAgent:dev.ua,
        proxyHost:w?`${w.host}:${w.port}`:null,proxyCountry:w?.country||'',
        proxy:w?{protocol:String(w.protocol||'socks5').toLowerCase(),host:w.host,port:w.port,username:w.username||'',password:w.password||'',name:w.name||'',country:w.country||'',tz:w.tz||null}:null,
        exitIp:w?w.ip:(cfg.enableProxy?null:'local (same for all tabs)'),
        html:null,direct:false,error:'',chrError:'',chrErrorText:'',httpStatus:0,chrErrAt:0,history:[searchTransform(normalizeUrl(s.extraUrls?.[i]||s.url))],histIdx:0,closed:false,chrReadyAt:Date.now()+(s._chrBoot||10000)};
      s.tabs.push(nt); s.config.tabCount=s.tabs.length; save();
      if(s.status==='RUNNING'){ if(s._chrMode) ensureChromium(s,nt,{force:true}); else loadTab(s,nt); }
      log(s,'Tab',`Tab ${i+1} added (${dev.name})`); toast('Tab '+(i+1)+' added'); render(); break; }
    case 'mon-remove-tab': { const s=S.sessions.find(x=>x.id===monitorId); if(!s||!s.tabs.length) break;
      const rt=s.tabs[s.tabs.length-1]; rt.closed=true; resetTabSchedule(s,rt);
      if(rt.chrPageId){ chrPost('/v1/chromium/close',{pageId:rt.chrPageId}); rt.chrPageId=null; }
      s.tabs.pop(); s.config.tabCount=Math.max(1,s.tabs.length);
      if(rt.proxy){
        const key=proxyCanonical(rt.proxy);
        const stillUsed=s.tabs.some(x=>proxyCanonical(x.proxy)===key);
        if(!stillUsed){
          s._workingProxies=(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==key);
          s._standby=s._standby||[];
          if(!s._standby.some(q=>proxyCanonical(q)===key)) s._standby.unshift({...rt.proxy,ip:rt.exitIp,proxy:key});
          log(s,'Proxy',`Tab ${rt.tabIndex+1}'s proxy released to standby`);
          setTimeout(()=>fillStandby(s),500);
        }
      }
      if(activeTabId===rt.tabId) activeTabId=s.tabs[0]?.tabId||null;
      log(s,'Tab',`Tab ${rt.tabIndex+1} removed`);
      if(!s.tabs.length){ s.status='STOPPED'; stopEngine(s,false); }
      save(); toast('Tab removed'); render(); break; }
    case 'mon-scroll-all': { const s=S.sessions.find(x=>x.id===monitorId); if(!s) break;
      let n=0;
      for(const tb of s.tabs){ if(!tb.chrPageId) continue;
        const r=await chrPost('/v1/chromium/action',{pageId:tb.chrPageId,action:'scroll',dy:600});
        if(r.j && !r.j.error){ tb.scrollCount++; n++; } }
      log(s,'Scroll',`Scrolled all tabs down (${n} tab(s))`); save(); render();
      toast(n?`Scrolled ${n} tab(s) down`:'No live tabs to scroll'); break; }
    case 'start-session': { const s=sessById(); startEngine(s); render(); break; }
    case 'pause-session': { const s=sessById(); pauseEngine(s); render(); break; }
    case 'stop-session': { const s=sessById(); s.status='STOPPED'; log(s,'Info','Session stopped'); stopEngine(s); render(); notify('Automation stopped',s.url); break; }
    case 'pick-tab': activeTabId=id; view='tabdetail'; render(); window.scrollTo(0,0); break; // Browser Tabs at the TOP
    case 'tab-translate': { const s2=S.sessions.find(x=>x.tabs?.some(tb=>tb.tabId===id))||S.sessions.find(x=>x.id===monitorId);
      const tb=s2?.tabs.find(x=>x.tabId===id)||s2?.tabs[0]; if(!tb) break;
      monitorId=s2.id; activeTabId=tb.tabId; view='tabdetail'; render();
      await translateTab(s2,tb); break; }
    case 'tab-detail': view='tabdetail'; render(); break;
    case 'fs-open': openFullscreen(activeTabId || S.sessions.find(x=>x.id===monitorId)?.tabs?.[0]?.tabId); break;
    case 'fs-close': closeFullscreen(); break;
    case 'copy-url': { const s=S.sessions.find(x=>x.id===monitorId); const t=s.tabs.find(x=>x.tabId===activeTabId)||s.tabs[0]; navigator.clipboard?.writeText(t.url); toast('Copied URL'); break; }
    case 'tab-retry': { const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===(el.dataset.id||activeTabId))||s?.tabs[0]; if(s&&t){ toast('Retrying Tab '+(t.tabIndex+1)+'…'); await manualRetryTab(s,t); } break; }
    case 'reload-tab': { const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0]; if(!s||!t) break; t.refreshCount++;
      if(t.chrPageId||s._chrMode){ resetTabSchedule(s,t); t._chrRetries=0; t._chrDead=false; t._chrErrAt=0; t.status='LOADING';
        log(s,'Refresh',`Tab ${t.tabIndex+1}: manual reload — ${urlHost(t.url)}`);
        save();
        if(view==='monitor'||(view==='tabdetail'&&!isFsOpen())) render();
        ensureChromium(s,t,{force:true}); }
      else { loadTab(s,t); save(); } break; }
    case 'scroll-tab': case 'scroll-up': { const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0]; if(!s||!t) break;
      const dy = el.dataset.act==='scroll-up' ? -600 : 600;
      if(t.chrPageId){
        const r=await chrPost('/v1/chromium/action',{pageId:t.chrPageId,action:'scroll',dy});
        if(r.j && !r.j.error){ t.scrollCount++; log(s,'Scroll',`Tab ${t.tabIndex+1}: scrolled ${dy>0?'down':'up'} ${Math.abs(dy)}px`); }
        else toast('Scroll failed: '+((r.j&&r.j.error)||'backend unreachable'));
        setTimeout(()=>chrRefreshImgs(t),150);
      } else execStep(s,t,{action:'SMART_SCROLL',value:String(Math.abs(dy))});
      save(); patchTab(s,t); break; }
    case 'tab-direct': { const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===(el.dataset.id||activeTabId))||s?.tabs[0]; if(!s||!t) break;
      t._detectSeq=(t._detectSeq||0)+1; t._chrCancel=(t._chrCancel||0)+1;
      resetTabSchedule(s,t);
      if(t.chrPageId){ await chrPost('/v1/chromium/close',{pageId:t.chrPageId}); t.chrPageId=null; }
      if(t.proxy){ s._standby=s._standby||[]; s._standby.unshift({...t.proxy,ip:t.exitIp,proxy:proxyCanonical(t.proxy)});
        s._workingProxies=(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==proxyCanonical(t.proxy)); }
      t.proxy=null; t.proxyHost=null; t.proxyCountry=''; t.exitIp='local (no proxy)'; t.proxyBlocked=false; t._chrDead=false;
      t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t.retryAt=0;
      t._badProxies={}; t._badProxyUrl=t.url; t._autoRotateCount=0; t.status='LOADING';
      t.chrReadyAt=Date.now()+(s._chrBoot||10000); save();
      if(view==='monitor'||(view==='tabdetail'&&!isFsOpen())) render();
      toast('Opening without proxy…');
      ensureChromium(s,t,{force:true}); break; }
    case 'tab-rotate': { const s=S.sessions.find(x=>x.id===monitorId); const t=s?.tabs.find(x=>x.tabId===(el.dataset.id||activeTabId))||s?.tabs[0]; if(!s||!t) break;
      const cur=proxyCanonical(t.proxy);
      const standby=s._standby||[]; let si=standby.findIndex(q=>!isProxyFlaggedForUrl(q,t.url)); if(si<0) si=standby.length?0:-1;
      let next=si>=0?standby.splice(si,1)[0]:null;
      if(!next){ const pool=(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==cur);
        next=pool.find(x=>!isProxyFlaggedForUrl(x,t.url))||pool[0]||null; }
      if(!next){ toast('No other proxy available — add more in Proxy Vault'); break; }
      if(t.proxy){ s._standby=s._standby||[]; s._standby.push({...t.proxy,ip:t.exitIp,proxy:cur}); }
      t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false; t._chrOpenQueued=false;
      resetTabSchedule(s,t);
      if(t.chrPageId){ await chrPost('/v1/chromium/close',{pageId:t.chrPageId}); t.chrPageId=null; }
      t.proxy={protocol:String(next.protocol||'socks5').toLowerCase(),host:next.host,port:next.port,username:next.username||'',password:next.password||'',name:next.name||'',country:next.country||'',tz:next.tz||null};
      t.proxyHost=`${next.host}:${next.port}`; t.exitIp=next.ip||next.exitIp||null; t.proxyBlocked=false; t._chrDead=false; t.status='LOADING';
      t._badProxies={}; t._badProxyUrl=t.url; t._autoRotateCount=0; t._detectSeq=(t._detectSeq||0)+1;
      t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t.retryAt=0;
      t.chrReadyAt=Date.now()+Math.max(s._chrBoot||10000,25000);
      s._workingProxies=[...(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==cur),next];
      log(s,'Proxy',`Tab ${t.tabIndex+1}: rotated to ${next.host}:${next.port}${next.username?' [vault]':''} (exit ${t.exitIp||'?'})`);
      save(); toast('Rotated to '+t.exitIp);
      if(view==='monitor'||(view==='tabdetail'&&!isFsOpen())) render();
      ensureChromium(s,t,{force:true}); setTimeout(()=>fillStandby(s),500); break; }
    case 'fs-prev': case 'fs-next': { const s=S.sessions.find(x=>x.id===monitorId); if(!s||!s.tabs.length) break;
      const i=Math.max(0,s.tabs.findIndex(x=>x.tabId===activeTabId));
      const n=(i+(el.dataset.act==='fs-next'?1:-1)+s.tabs.length)%s.tabs.length;
      activeTabId=s.tabs[n].tabId; render(); openFullscreen(activeTabId); break; }
    case 'new-schedule': render(); break;
    case 'px-restore': { const bk=S._pxBackup; if(!bk||!bk.list?.length){ toast('No backup'); break; }
      const ident=p=>`${p.host}:${p.port}|${p.username||''}|${p.password||''}`;
      const have=new Set((S.myProxies||[]).map(ident));
      const ips=new Set((S.myProxies||[]).map(p=>p.host+':'+p.port));
      let n=0; for(const px of bk.list){ if(have.has(ident(px))) continue;
        const add={...px};
        if(ips.has(px.host+':'+px.port)) add.name=(px.name||px.host+':'+px.port)+' (restored login)'; // same IP, old credentials — keep BOTH logins
        S.myProxies.push(add); have.add(ident(px)); ips.add(px.host+':'+px.port); n++; }
      save(); render(); toast(n?`${n} prox${n===1?'y':'ies'} restored (same IP with a different login was added separately)`:'Everything was already there'); break; }
    case 'open-time-modal': { const md=$('#sc-time-modal'); if(md){ md.classList.add('open'); md.setAttribute('aria-hidden','false'); } break; }
    case 'close-time-modal': { const md=$('#sc-time-modal'); if(md){ md.classList.remove('open'); md.setAttribute('aria-hidden','true'); } break; }
    case 'sc-tabs-plus': { const n=$('#sc-tabs'); if(n) n.textContent=+n.textContent+1; break; }
    case 'sc-tabs-minus': { const n=$('#sc-tabs'); if(n) n.textContent=Math.max(1,+n.textContent-1); break; }
    case 'save-schedule': {
      const [h,mi]=($('#sc-time').value||'09:00').split(':').map(Number);
      const mode=$('#sc-preset')?.value||'Manual step';
      const mainUrl=mode==='URL Killer'?normalizeUrl(($('#sc-mainurl')?.value||'').trim()):'';
      if(mode==='URL Killer' && !mainUrl) return toast('Add the Main URL for URL Killer');
      const wf=[];
      S.schedules.unshift({id:uid(),profileId:S.activeProfileId||'default',url:normalizeUrl($('#sc-url').value||'https://example.com'),extraUrls:[],mode,mainUrl,staySec:10,
        tabCount:Math.max(1,parseInt($('#sc-tabs')?.textContent||'1',10)),runMinutes:Math.max(0,parseInt($('#sc-duration')?.value||'0',10)),
        refreshSec:+$('#sc-refresh')?.value||30,scrollSec:+$('#sc-scroll')?.value||10,
        hour:h,minute:mi,repeat:$('#sc-repeat').value,daysOfWeek:[1,2,3,4,5],enabled:true,createdAt:now(),lastRunAt:0,workflow:wf,
        browserMode:$('#sc-mode')?.value||'MOBILE',autoClick:false,enableProxy:!!$('#sc-proxy')?.checked,rotateProxy:!!$('#sc-rotate-proxy')?.checked,enableSpoofing:!!$('#sc-spoof')?.checked,
        randomizeIntervals:false,customJs:''});
      save(); toast('Schedule created'); render(); break; }
    case 'toggle-schedule': { const sc=S.schedules.find(x=>x.id===id); sc.enabled=!sc.enabled; save(); render(); break; }
    case 'delete-schedule': if(confirm('Delete Schedule?')){ S.schedules=S.schedules.filter(x=>x.id!==id); save(); render(); } break;
    case 'selftest': { el.disabled=true; el.textContent='Testing…'; await runSelfTest(); el.disabled=false; el.innerHTML=LI('play',14)+' Run Self-Test (all functions)'; break; }
    case 'goto-proxies': view='proxies'; render(); window.scrollTo(0,0); break;
    case 'px-toggle': { const p=(S.myProxies||[])[+el.dataset.i]; if(p){ p.enabled=p.enabled===false?true:false; save(); render(); toast((p.name||p.host)+(p.enabled?' enabled':' disabled')); } break; }
    case 'px-test-all': { const list=S.myProxies||[]; if(!list.length){ toast('Add a proxy first'); break; }
      el.disabled=true; el.textContent='Testing all…';
      const {okN,total}=await testProxyList(list);
      toast(okN+'/'+total+' proxies working'); render(); break; }
    case 'pd-run': { const raw=($('#pd-url')?.value||'').trim(); if(!raw){ toast('Paste the page link first'); break; }
      const url=normalizeUrl(raw); S.pdUrl=raw; save();
      const list=(S.myProxies||[]); // every saved IP — enabled or disabled, none skipped
      if(!list.length){ toast('No saved proxies to check'); break; }
      _pdRunning=true; window._pdStop=false;
      const res=$('#pd-result'); const stopBtn=$('#pd-stop-btn'); if(stopBtn) stopBtn.style.display='';
      el.disabled=true; el.textContent='Checking…';
      const counts={detected:0,clean:0,blocked:0,error:0};
      for(let i=0;i<list.length;i++){
        if(window._pdStop) break;
        const p=list[i];
        if(res) res.textContent=`Checking ${i+1}/${list.length} · ${p.name?p.name+' · ':''}${p.host}:${p.port}${p.enabled===false?' [disabled]':''} …`;
        // Real device identity (same mobile profiles automation tabs use), never
        // a headless UA — otherwise proxy-detecting sites serve a blank page.
        const dev=MOBILE_DEVICES[i%MOBILE_DEVICES.length];
        let h=7; for(const ch of (p.host+':'+p.port)) h=((h*31)+ch.charCodeAt(0))>>>0;
        const fp={...dev, seed:(h%997)+1, timezone:proxyTz(p)};
        const r=await apiLong('/v1/proxies/detect',{method:'POST',body:JSON.stringify({url,proxy:{protocol:p.protocol,host:p.host,port:p.port,username:p.username||'',password:p.password||''},ua:dev.ua,viewport:{w:dev.w,h:dev.h},fingerprint:fp})},90000);
        if(r&&r.proxyOk&&r.exitIp){ p.exitIp=r.exitIp; p.latencyMs=r.latencyMs||0; p.testedAt=Date.now(); delete p.testedError; delete p.testedHint; if(r.protocol) p.protocol=r.protocol; }
        if(r&&r.checked){ const st=r.detected?'detected':(r.blocked?'blocked':'clean');
          p.detectState=st; p.detectUrl=url; p.detectedAt=Date.now(); p.detectTitle=r.title||''; p.detectSnippet=r.snippet||''; p.detectMatched=r.matched||[]; delete p.detectError;
          if(st!=='detected') delete p.detectAck; counts[st]++; }
        else { p.detectState='error'; p.detectUrl=url; p.detectedAt=Date.now(); p.detectError=(r&&r.error)||'failed'; delete p.detectAck; counts.error++; }
        save();
      }
      const stopped=!!window._pdStop; _pdRunning=false; window._pdStop=false;
      S.pdLast={url,ts:Date.now(),total:list.length,stopped,...counts}; save(); render();
      toast((stopped?'Stopped · ':'')+'🚫 '+counts.detected+' detected · '+counts.clean+' clean · ⚠️ '+counts.blocked+' blocked · ❌ '+counts.error+' failed');
      break; }
    case 'pd-stop': window._pdStop=true; toast('Stopping after the current proxy…'); break;
    case 'px-apply-all': { const user=($('#px-user')?.value||'').trim(); const pass=($('#px-pass')?.value||'');
      const list=S.myProxies||[];
      if(!user||!pass){ toast('⚠️ Type the working Username and Password in the form above first'); break; }
      if(!list.length){ toast('No saved proxies to update'); break; }
      snapshotPx();
      let n=0;
      for(const p of list){ if(p.username!==user||p.password!==pass){ p.username=user; p.password=pass; n++; }
        delete p.ipAuth; delete p.testedError; delete p.testedHint; p.exitIp=null; p.enabled=true;
        delete p.detectState; delete p.detectAck; delete p.detectUrl; delete p.detectedAt; delete p.detectTitle; delete p.detectSnippet; delete p.detectMatched; delete p.detectError; }
      save();
      toast('Applied login to '+list.length+' proxies (changed '+n+') — testing all…'); render();
      const {okN,total}=await testProxyList(list);
      toast('Login applied · '+okN+'/'+total+' proxies working'); render(); break; }
    case 'px-edit': { const p=(S.myProxies||[])[+el.dataset.i]; if(!p) break; window._pxEditIdx=+el.dataset.i;
      const set=(id,v)=>{ const e=$(id); if(e) e.value=v??''; };
      set('#px-name',p.name||''); set('#px-proto',p.protocol||'socks5'); set('#px-host',p.host||''); set('#px-port',p.port||'');
      set('#px-auth',p.username?'userpass':'none'); set('#px-user',p.username||''); set('#px-pass',p.password||'');
      set('#px-dns',p.dns||'proxy');
      document.querySelector('[data-act="px-save"]')?.scrollIntoView({block:'center',behavior:'smooth'});
      toast('Editing '+(p.name||p.host)+' — check the password, then press Save Proxy'); break; }
    case 'px-save': { const p=gatherPxForm(); if(!p){ toast('⚠️ Enter a valid Server and Port'); break; }
      if(_pxLastTest && _pxLastTest.key===proxyCanonical(p)){ p.exitIp=_pxLastTest.ip; p.latencyMs=_pxLastTest.latencyMs; p.testedAt=Date.now(); }
      S.myProxies=S.myProxies||[];
      const editIdx=window._pxEditIdx; window._pxEditIdx=-1;
      if(editIdx>=0 && S.myProxies[editIdx]){ const old=S.myProxies[editIdx]; p.name=p.name||old.name; p.exitIp=null; delete p.testedError; delete p.testedHint; S.myProxies[editIdx]=p; save(); }
      else { const dup=S.myProxies.findIndex(x=>x.host===p.host&&+x.port===+p.port);
        if(dup>=0){ const old=S.myProxies[dup]; p.name=p.name||old.name; p.exitIp=null; delete p.testedError; delete p.testedHint; S.myProxies[dup]=p; save(); toast('Updated existing entry for '+p.host+':'+p.port); }
        else { S.myProxies.push(p); save(); } }
      if(!p.exitIp){ // auto-test on save: only passing proxies enter the tab assignment
        toast('Saved — testing proxy…');
        const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:[{protocol:p.protocol,host:p.host,port:p.port,username:p.username||'',password:p.password||''}]})},20000);
        const x=(ok||[])[0];
        if(!applyProbeOk(p,x)){ p.testedError=(x&&x.error)||'failed'; }
        save();
      }
      toast(p.exitIp?('Proxy saved & working (exit '+p.exitIp+')'):('Proxy saved but the test failed — it will not be assigned'));
      render(); break; }
    case 'px-test': { const p=gatherPxForm(); const res=$('#px-test-result'); if(!p){ if(res)res.textContent='⚠️ Enter Server and Port first'; break; }
      if(res)res.textContent='⏳ Testing '+p.host+':'+p.port+' …';
      const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:[{protocol:p.protocol,host:p.host,port:p.port,username:p.username,password:p.password}]})},20000);
      const x=(ok||[])[0];
      if(x&&x.ok&&x.ip){ if(x.protocol) p.protocol=x.protocol; if(x.noAuth){ p.username=''; p.password=''; p.ipAuth=true; } _pxLastTest={key:proxyCanonical(p),ip:x.ip,latencyMs:x.latencyMs,noAuth:!!x.noAuth}; if(res)res.innerHTML=CHK(12)+' Connected! Exit IP: <b>'+esc(x.ip)+'</b> · '+x.latencyMs+' ms'+(x.noAuth?' · via IP authorization (no password needed)':'')+(x.protocol&&x.protocol!=='socks5'?' · via HTTP':'')+' — now press Save'; }
      else { const err=(x&&x.error)||'no response';
        if(res)res.innerHTML='❌ Failed: '+esc(err)+'<br><span class="muted">Sent username <b>'+esc(p.username||'(empty)')+'</b> with a <b>'+String(p.password||'').length+'-character</b> password.</span>';
      }
      break; }
    case 'px-test-one': { const p=(S.myProxies||[])[+el.dataset.i]; if(!p)break; toast('Testing '+p.host+':'+p.port+'…');
      const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:[{protocol:p.protocol,host:p.host,port:p.port,username:p.username||'',password:p.password||''}]})},20000);
      const x=(ok||[])[0];
      if(applyProbeOk(p,x)){ toast('Exit IP '+x.ip+(x.noAuth?' (IP-authorized — no password needed)':'')); }
      else { p.testedError=(x&&x.error)||'failed'; p.exitIp=null;
        toast(p.testedError==='proxy authentication failed' ? '❌ Username/password rejected by the proxy — check the username and password' : '❌ Test failed: '+p.testedError); }
      save(); render(); break; }
    case 'px-stay': { const p=(S.myProxies||[])[+el.dataset.i]; if(!p) break;
      p.detectAck=true; save(); render(); toast('Stay Proxy — 4 options restored; DETECTED mark stays until a clean check'); break; }
    case 'px-delete': { (S.myProxies||[]).splice(+el.dataset.i,1); save(); render(); toast('Proxy deleted'); break; }
    case 'save-my-proxies': { const txt=$('#my-proxies').value;
      const parsed=parseProxies(txt).map((p,i)=>({...p,name:p.name||('Proxy '+(i+1))}));
      snapshotPx();
      const seen=new Set(); S.myProxies=parsed.filter(p=>{const k=proxyCanonical(p); if(seen.has(k))return false; seen.add(k); return true;});
      save(); toast(S.myProxies.length+' proxies saved — Tab 1 → Proxy 1, Tab 2 → Proxy 2 …'); render(); break; }
    case 'vpn-mode': S.vpn.mode=el.dataset.mode; save(); render(); break;
    case 'pick-server': S.vpn.server=S.servers[+el.dataset.i]; S.vpn.country=S.vpn.server.country; save(); toast('Selected '+S.vpn.server.host); render(); break;
    case 'sync-servers': {
      el.disabled=true; el.textContent='Discovering relays & verifying proxies…';
      const [g,p]=await Promise.all([api('/v1/vpn/openvpn-directory'),api('/v1/proxies/socks5')]);
      if(g?.gateways?.length) S.servers=g.gateways;
      if(Array.isArray(p)&&p.length) S.proxies=p;
      const cc=$('#vpn-country')?.value||S.vpn.country;
      const live=await apiLong('/v1/proxies/live?country='+cc,{},25000);
      if(live?.length){
        const cands=live.slice(0,12);
        const ok=await apiLong('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:cands})},30000);
        const working=(ok||[]).filter(x=>x.ip);
        if(working.length){ S.proxies=working.map(w=>({host:w.host,port:w.port,country:w.country,protocol:'SOCKS5',latencyMs:0,isAlive:true,lastChecked:now(),failureCount:0,exitIp:w.ip})); toast(`Updated directory — ${working.length} verified SOCKS5 (distinct IPs)`); }
        else toast('Live list fetched, none verified alive right now — showing cached list');
      } else toast('Updated global server directory');
      save(); render(); break; }
    case 'vpn-connect': {
      if(!S.vpn.granted){ toast('Tap to authorize L3 VPN — grant it on the setup screen'); S.vpn.granted=true; }
      const country=$('#vpn-country')?.value||S.vpn.country;
      S.vpn.country=country; S.vpn.maxLatencyMs=+($('#vpn-maxlat')?.value||300);
      S.vpn.autoFailover=$('#vpn-failover')?.checked??true; S.vpn.autoConnect=$('#vpn-autoconnect')?.checked??true;
      if(S.vpn.mode==='Custom WG' && !S.vpn.customWg) return toast('Import or paste a WireGuard .conf first');
      if(!S.vpn.server) S.vpn.server=S.servers.find(g=>g.country===country)||S.servers[0];
      S.vpn.status='Connecting'; S.vpn.message=`Connecting VPN tunnel… (${S.vpn.mode})`; save(); render();
      setTimeout(()=>{ S.vpn.status='Verifying'; S.vpn.message='Verifying VPN tunnel…'; save(); render();
        setTimeout(()=>{ S.vpn.status='Active'; S.vpn.message=`Tunnel ready — VPN Active (${S.vpn.mode} • ${country}) via ${S.vpn.server?.host||''}`; save(); render(); toast('Tunnel ready'); },1100);
      },1100); break; }
    case 'vpn-disconnect': S.vpn.status='Off'; S.vpn.message='VPN disconnected'; save(); render(); break;
    case 'vpn-rotate': { const pool=S.servers.filter(g=>g.country===S.vpn.country); S.vpn.server=pool[Math.floor(Math.random()*pool.length)]||S.vpn.server; S.vpn.message='Rotating VPN server… '+S.vpn.server.host; save(); render(); break; }
    case 'vpn-verify': {
      const msg=$('#vpn-msg'); msg.textContent='Verifying…';
      try{ const r=await fetch('https://1.1.1.1/cdn-cgi/trace',{signal:AbortSignal.timeout(4000)}); const t=await r.text();
        const ip=(t.match(/^ip=(.+)$/m)||[])[1]; msg.textContent= ip?`Tunnel verification passed — exit IP ${ip}`:'No exit IP from trace';
      }catch{ msg.textContent='Tunnel verification (prototype): Active '+S.vpn.mode+' • '+S.vpn.country+' • '+S.vpn.server.host; }
      break; }
    case 'wg-import': {
      const txt=$('#wg-conf').value; const ok=['[Interface]','PrivateKey','Address','[Peer]','PublicKey','Endpoint'].every(k=>txt.includes(k));
      $('#wg-result').textContent = ok?'WireGuard .conf imported ✓ (native GoBackend would start it)':'Invalid WireGuard config: missing '+['[Interface]','PrivateKey','Address','[Peer]','PublicKey','Endpoint'].filter(k=>!txt.includes(k)).join(', ');
      if(ok){ S.vpn.customWg=txt; save(); } break; }
    case 'save-profile': { const on=$('#pf-notif')?.checked??true;
      S.settings={theme:'dark',defaultTabs:+$('#pf-tabs')?.value||2,defaultRefreshSec:+$('#pf-refresh')?.value||30,defaultScrollSec:+$('#pf-scroll')?.value||10,notifications:on};
      save(); if(on) requestNotifPermission(); show(); notify('Settings saved',on?'Notifications on':'Notifications off'); break; }
    case 'export-backup': {
      const blob=new Blob([JSON.stringify({sessions:S.sessions,schedules:S.schedules,settings:S.settings,exportedAt:new Date().toISOString()},null,2)],{type:'application/json'});
      const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='autopilot-backup.json'; a.click(); toast('Backup exported'); break; }
    case 'profile-create': { const name=($('#pf-name').value.trim()||('QA-Profile-0'+(S.profiles.length+1)));
      const proxy=$('#pf-proxy').value.trim();
      const prof={id:uid(),name,status:'stopped',proxyRef:proxy||''}; S.profiles.push(prof);
      if(proxy){ S.profileProxies=S.profileProxies||{}; S.profileProxies[prof.id]=parseProxies(proxy); }
      save();
      const r=await apiLong('/v1/profiles',{method:'POST',body:JSON.stringify({name,proxy:proxy||null})},10000);
      if(r?.id){ prof.backendId=r.id; save(); }
      toast('Profile created: '+name); render(); break; }
    case 'profile-start': { const pf=S.profiles.find(x=>x.id===id); if(pf){ pf.status='running'; S.activeProfileId=id; save();
      if(pf.backendId) await apiLong(`/v1/profiles/${pf.backendId}/start`,{method:'POST',body:'{}'},8000);
      view='home'; render(); toast('Active profile: '+pf.name); } break; }
    case 'profile-stop': { const pf=S.profiles.find(x=>x.id===id); if(pf){ pf.status='stopped';
      S.sessions.filter(s=>(s.profileId||'default')===id && s.status==='RUNNING').forEach(s=>pauseEngine(s));
      save(); if(pf.backendId) await apiLong(`/v1/profiles/${pf.backendId}/stop`,{method:'POST',body:'{}'},8000);
      render(); toast(pf.name+' stopped'); } break; }
    case 'profile-restart': { const pf=S.profiles.find(x=>x.id===id); if(pf){ pf.status='running'; S.activeProfileId=id;
      S.sessions.filter(s=>(s.profileId||'default')===id && (s.status==='RUNNING'||s.status==='PAUSED'))
        .forEach(s=>{ stopEngine(s,false); s.tabs=[]; s._restart=true; startEngine(s); });
      save(); if(pf.backendId) await apiLong(`/v1/profiles/${pf.backendId}/restart`,{method:'POST',body:'{}'},8000);
      toast(pf.name+' restarted'); render(); } break; }
    case 'profile-rename': { const pf=S.profiles.find(x=>x.id===id); if(pf){ const n=prompt('Profile name',pf.name); if(n?.trim()){ pf.name=n.trim(); save();
      if(pf.backendId) await apiLong(`/v1/profiles/${pf.backendId}`,{method:'PUT',body:JSON.stringify({name:pf.name})},8000);
      render(); } } break; }
    case 'profile-proxy': { const pf=S.profiles.find(x=>x.id===id); const raw=($('#pp-'+id)?.value||'').trim();
      S.profileProxies=S.profileProxies||{}; S.profileProxies[id]=parseProxies(raw); if(pf) pf.proxyRef=raw; save();
      if(pf?.backendId) await apiLong(`/v1/profiles/${pf.backendId}`,{method:'PUT',body:JSON.stringify({proxy:raw})},8000);
      toast('Proxy saved for '+(pf?.name||'')); render(); break; }
    case 'profile-reset': { const pf=S.profiles.find(x=>x.id===id);
      if(pf && confirm('Reset profile data? Sessions of '+pf.name+' will be removed.')){
        S.sessions.filter(s=>(s.profileId||'default')===id).forEach(s=>stopEngine(s,false));
        S.sessions=S.sessions.filter(s=>(s.profileId||'default')!==id);
        if(S.profileProxies) delete S.profileProxies[id]; pf.status='stopped'; save(); render(); toast('Profile reset'); } break; }
    case 'profile-delete': { const pf=S.profiles.find(x=>x.id===id);
      if(pf && S.profiles.length>1 && confirm('Delete profile '+pf.name+' and all its sessions?')){
        S.sessions.filter(s=>(s.profileId||'default')===id).forEach(s=>stopEngine(s,false));
        S.sessions=S.sessions.filter(s=>(s.profileId||'default')!==id);
        S.profiles=S.profiles.filter(x=>x.id!==id);
        if(S.activeProfileId===id) S.activeProfileId=S.profiles[0].id;
        save(); if(pf.backendId) await apiLong(`/v1/profiles/${pf.backendId}`,{method:'DELETE'},8000);
        render(); toast('Profile deleted'); }
      else if(pf) toast('Cannot delete the last profile'); break; }
    case 'test-run': { const name=$('#tt-name').value.trim()||'QA navigation test'; const url=normalizeUrl($('#tt-url').value);
      const prof=S.profiles.find(x=>x.id===S.activeProfileId)||S.profiles[0]; toast('Running test…');
      let rec=null;
      const backendId=prof?.backendId||prof?.id;
      const created=await apiLong('/v1/qa-tests',{method:'POST',body:JSON.stringify({profile_id:backendId,name,url})},10000);
      if(created?.id){ const ran=await apiLong(`/v1/qa-tests/${created.id}/run`,{method:'POST',body:'{}'},30000);
        if(ran) rec={id:created.id,profileId:prof.id,name,url,status:ran.status,startedAt:ran.started_at||now(),result:ran.result||ran.error||'',log:''}; }
      if(!rec){ const t0=now(); const fr=await fetchPageChain(url,deviceFor(0,{enableSpoofing:false,browserMode:'MOBILE'}),null);
        rec={id:uid(),profileId:prof.id,name,url,status:fr.html?'passed':'failed',startedAt:t0,
          result:fr.html?`HTTP 200 · ${now()-t0}ms · ${fr.html.length}b (local run)`:('failed: '+(fr.error||'')),log:fr.html?'':('fetch failed: '+(fr.error||''))}; }
      S.tests.unshift(rec); save(); render(); toast('Test '+rec.status+': '+name); break; }
    case 'test-delete': { const ts=S.tests.find(x=>x.id===id); S.tests=S.tests.filter(x=>x.id!==id); save();
      if(ts && String(ts.id).startsWith('test_')) await apiLong(`/v1/qa-tests/${ts.id}`,{method:'DELETE'},8000);
      render(); break; }
    case 'goto-url': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
      const v=$('#addr-url')?.value||''; if(s&&tb&&v.trim()){ const target=searchTransform(normalizeUrl(v.trim()));
        tb.url=target; tb.targetUrl=target; pushHist(tb,target); tb._badProxyUrl=target; tb._badProxies={}; tb._autoRotateCount=0;
        tb.chrReadyAt=Date.now()+(s._chrBoot||10000);
        if(tb.chrPageId||s._chrMode){
          resetTabSchedule(s,tb); tb._chrRetries=0; tb._chrDead=false; tb._chrErrAt=0; tb.status='LOADING';
          log(s,'Navigate',`Tab ${tb.tabIndex+1}: -> ${target}`);
          save(); if(!isFsOpen()&&(view==='monitor'||view==='tabdetail')) render();
          ensureChromium(s,tb,{force:true});
        } else loadTab(s,tb,{push:false}); } break; }
    case 'chr-open': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
      if(!s||!tb) break; toast('Opening (first launch ~10s)…');
      resetTabSchedule(s,tb); tb._chrRetries=0; tb.chrError=''; tb.chrErrorText=''; tb.httpStatus=0; tb.chrErrAt=0; tb.retryAt=0; tb._chrDead=false;
      tb.status='LOADING'; tb.chrReadyAt=Date.now()+(s._chrBoot||10000);
      if(view==='tabdetail'&&!isFsOpen()) render();
      const ok=await ensureChromium(s,tb,{force:true});
      if(ok) toast('Live'); else toast('Open failed: '+(tb.chrError||(tb.chrPageId?'page error':'backend unreachable')));
      if(view==='tabdetail'&&!isFsOpen()) render(); break; }
    case 'chr-type-fs': { const tb3=S.sessions.find(x=>x.id===monitorId)?.tabs.find(x=>x.tabId===activeTabId);
      const txt3=$('#chr-fs-type')?.value||''; if(tb3?.chrPageId&&txt3){ await chrPost('/v1/chromium/action',{pageId:tb3.chrPageId,action:'type',text:txt3});
        await chrPost('/v1/chromium/action',{pageId:tb3.chrPageId,action:'key',key:'Enter'}); setTimeout(()=>chrRefreshImgs(tb3),1200); } break; }
    case 'chr-close': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
      chrStopPoll(); if(tb?.chrPageId){ chrPost('/v1/chromium/close',{pageId:tb.chrPageId}); tb.chrPageId=null; save(); } render(); break; }
    case 'chr-type': { const tb2=S.sessions.find(x=>x.id===monitorId)?.tabs.find(x=>x.tabId===activeTabId);
      const txt=$('#chr-type')?.value||''; if(tb2?.chrPageId&&txt){ await chrPost('/v1/chromium/action',{pageId:tb2.chrPageId,action:'type',text:txt});
        await chrPost('/v1/chromium/action',{pageId:tb2.chrPageId,action:'key',key:'Enter'}); toast('Sent'); } break; }
    case 'go-back': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0]; if(s&&tb) goHistory(s,tb,-1); break; }
    case 'go-fwd': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0]; if(s&&tb) goHistory(s,tb,1); break; }
    case 'hist-go': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
      if(s&&tb){ const i=+el.dataset.i; const target=(tb.history||[])[i]; if(target===undefined) break;
        tb.histIdx=i; tb.url=target; tb._badProxyUrl=target; tb._badProxies={}; tb._autoRotateCount=0;
        if(tb.chrPageId||s._chrMode){
          resetTabSchedule(s,tb); tb._chrRetries=0; tb._chrDead=false; tb._chrErrAt=0; tb.status='LOADING';
          tb.chrReadyAt=Date.now()+(s._chrBoot||10000);
          log(s,'Navigate',`Tab ${tb.tabIndex+1}: history -> ${target}`);
          save(); if(!isFsOpen()) render();
          ensureChromium(s,tb,{force:true});
        } else loadTab(s,tb,{push:false}); } break; }
    case 'close-tab': { const s=S.sessions.find(x=>x.id===monitorId) || S.sessions.find(x=>(x.tabs||[]).some(tb=>tb.tabId===id));
      const tb=s?.tabs.find(x=>x.tabId===id); if(s&&tb){ closeTab(s,tb); save();
        if((view==='tabdetail'||view==='monitor') && !s.tabs.length){ activeTabId=null; view='home'; }
        render(); toast('Tab closed'); } break; }
    case 'clear-site': { const tb2=frameWin(activeTabId); let ok2=false;
      try{ tb2.localStorage.clear(); tb2.sessionStorage.clear(); ok2=true; }catch{}
      const s2=S.sessions.find(x=>x.id===monitorId); if(s2) log(s2,'Tab','Site data cleared (local/session storage)');
      toast(ok2?'Site data cleared':'Site data not accessible in this frame'); break; }
    case 'clear-history': { const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
      if(tb){ tb.history=[tb.url]; tb.histIdx=0; save(); render(); } break; }
    case 'fs-tab': activeTabId=id; openFullscreen(id); break;
    case 'sign-out': if(confirm('Stop active automation and sign out?')){ Object.values(timers).forEach(clearInterval); S.sessions.forEach(s=>{if(s.status==='RUNNING')s.status='STOPPED';}); S.user=null; save(); view='login'; render(); } break;
  }
});
document.querySelectorAll('#tabbar button').forEach(b=>b.addEventListener('click',()=>{view=b.dataset.nav; render(); window.scrollTo(0,0);}));
document.addEventListener('click',async e=>{
  if(e.target.id!=='chr-img' && e.target.id!=='chr-fs-img') return;
  const s=S.sessions.find(x=>x.id===monitorId); const tb=s?.tabs.find(x=>x.tabId===activeTabId)||s?.tabs[0];
  if(!tb?.chrPageId) return;
  const r=e.target.getBoundingClientRect();
  const x=Math.round((e.clientX-r.left)/r.width*(tb.device?.w||412));
  const y=Math.round((e.clientY-r.top)/r.height*(tb.device?.h||915));
  await chrPost('/v1/chromium/action',{pageId:tb.chrPageId,action:'click',x,y});
  setTimeout(()=>chrRefreshImgs(tb),900);
});

let _ws=null;
function connectWS(){
  try{
    const host = location.port==='8787' ? location.host : '127.0.0.1:8787';
    const proto = location.protocol==='https:' ? 'wss:' : 'ws:';
    _ws = new WebSocket(`${proto}//${host}/ws`);
    _ws.onmessage = e => { try{ const m=JSON.parse(e.data); if(m.type==='profile'||m.type==='qa-test') syncFromBackend(); }catch{} };
    _ws.onclose = () => setTimeout(connectWS, 6000);
    _ws.onerror = () => { try{ _ws.close(); }catch{} };
  }catch{}
}
async function syncFromBackend(){
  const [profs,tests,health] = await Promise.all([
    apiLong('/v1/profiles',{},8000), apiLong('/v1/qa-tests',{},8000), apiLong('/v1/health',{},8000)]);
  window._backendOk = !!health;
  if(Array.isArray(profs) && profs.length){
    profs.forEach(bp => {
      const local = S.profiles.find(p => p.backendId===bp.id || p.id===bp.id);
      if(local){ local.name=bp.name; local.status=bp.status; local.backendId=bp.id; if(bp.endpoint_reference) local.proxyRef=bp.endpoint_reference; }
      else S.profiles.push({id:bp.id, name:bp.name, status:bp.status, backendId:bp.id, proxyRef:bp.endpoint_reference||''});
    });
  }
  if(Array.isArray(tests)) S.tests = tests.map(t => ({id:t.id, profileId:t.profile_id, name:t.test_name, url:t.target_url, status:t.status,
    startedAt:t.started_at, result:(t.results?.[0]?.result||'')+(t.results?.[0]?.error_message?(' · '+t.results[0].error_message):''), log:t.results?.[0]?.execution_log||''}));
  save();
  if(['profiles','tests','home'].includes(view)) render();
}
async function handleTabProxyDetected(s,t,info){
  if(!s||!t||!t.proxy) return;
  const url=t.url||s.url||'';
  const p=markVaultProxyDetected(t.proxy,url,info);
  const first=!t.proxyBlocked;
  t.proxyBlocked=true;
  const snip=String(info.snippet||'').replace(/\s+/g,' ').trim().slice(0,90);
  if(first) log(s,'Proxy',`⛔ Tab ${t.tabIndex+1}: proxy ${t.proxyHost||((t.proxy.host||'')+':'+t.proxy.port)} flagged on this site${snip?` ("${snip}")`:''}`);
  if(p&&first) log(s,'Proxy',`Vault: ${p.name||p.host} marked ${p.detectState==='blocked'?'BLOCKED':'DETECTED'} for ${urlHost(url)}`);
  // Rotation is opt-in. When enabled, wait until 60% of the tabs are flagged,
  // then replace all flagged tabs in one batch instead of rotating on the first
  // isolated detection.
  const flagged=(s.tabs||[]).filter(x=>x.proxyBlocked).length;
  const threshold=Math.max(1,Math.ceil((s.tabs?.length||1)*0.6));
  if(s.config?.rotateProxy && flagged>=threshold && !s._rotatingProxyBatch){
    s._rotatingProxyBatch=true;
    try{
      for(const tab of (s.tabs||[]).filter(x=>x.proxyBlocked && x.proxy)){
        await handleTabProxyDetected(s,tab,info);
      }
    } finally { s._rotatingProxyBatch=false; }
    return;
  }
  if(!s.config?.rotateProxy) {
    save();
    if(view==='monitor'||(view==='tabdetail'&&!isFsOpen())) render();
    return;
  }
  // Auto-failover: switch this tab to a clean IP so automation is not left on a
  // flagged proxy. Every proxy is tried once; flagged ones are remembered.
  if(s.status==='RUNNING' && !s._stopReq && t.chrPageId){
    const next=pickCleanProxyForTab(s,t);
    if(next){
      t._autoRotateCount=(t._autoRotateCount||0)+1;
      if(t._autoRotateCount<=25){
        const oldKey=t.proxy?proxyCanonical(t.proxy):'';
        const oldPage=t.chrPageId;
        t._detectSeq=(t._detectSeq||0)+1; t._chrCancel=(t._chrCancel||0)+1; t._chrOpening=false; t._chrOpenQueued=false;
        resetTabSchedule(s,t);
        try{ await chrPost('/v1/chromium/close',{pageId:oldPage}); }catch{}
        if(t.chrPageId===oldPage) t.chrPageId=null;
        if(oldKey) s._workingProxies=(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==oldKey);
        t.proxy={protocol:String(next.protocol||'socks5').toLowerCase(),host:next.host,port:+next.port,username:next.username||'',password:next.password||'',name:next.name||'',country:next.country||'',tz:next.tz||null};
        t.proxyHost=`${next.host}:${next.port}`; t.exitIp=next.ip||next.exitIp||null; t.proxyBlocked=false; t._chrDead=false; t.status='LOADING';
        t._chrRetries=0; t.chrError=''; t.chrErrorText=''; t.httpStatus=0; t.chrErrAt=0; t.retryAt=0;
        t.chrReadyAt=Date.now()+Math.max(s._chrBoot||10000,25000);
        s._workingProxies=[...(s._workingProxies||[]).filter(x=>proxyCanonical(x)!==oldKey),{...t.proxy,ip:t.exitIp}];
        log(s,'Proxy',`Tab ${t.tabIndex+1}: auto-switched to clean proxy ${t.proxyHost}${t.exitIp?' (exit '+t.exitIp+')':''}`);
        save(); notify('Proxy flagged — switched', 'Tab '+(t.tabIndex+1)+' → '+t.proxyHost+' automatically');
        if(view==='monitor'||(view==='tabdetail'&&!isFsOpen())) render();
        ensureChromium(s,t,{force:true});
        return;
      }
    } else if(first){
      log(s,'Proxy',`Tab ${t.tabIndex+1}: no clean proxy left for this site — add more proxies or use Direct/Rotate`);
      notify('No clean proxy left', 'Add more proxies or use Direct/Rotate');
    }
  }
  save();
  const fsOpen=document.getElementById('fs-overlay') && !document.getElementById('fs-overlay').classList.contains('hidden');
  if((view==='monitor') || (view==='tabdetail' && !fsOpen)) render();
}
async function watchTabProxyDetection(s,t,pid){
  if(!s||!t||!pid||t.chrPageId!==pid) return;
  const seq=(t._detectSeq=(t._detectSeq||0)+1);
  const started=Date.now();
  while(t.chrPageId===pid && t._detectSeq===seq && !t.closed){
    const r=await chrPost('/v1/chromium/action',{pageId:pid,action:'eval',js:PAGE_SCAN_JS});
    if(t.chrPageId!==pid || t._detectSeq!==seq) return; // navigated / rotated / closed meanwhile
    const v=r.j && !r.j.error ? r.j.result : null;
    if(v){
      const d=detectPageText(v.text,v.status);
      if(t.proxy && (d.detected || d.blocked)){
        const info={...d,title:v.title||'',snippet:String(v.text||'').replace(/\s+/g,' ').trim().slice(0,280)};
        return handleTabProxyDetected(s,t,info);
      }
      if(t.proxyBlocked){ t.proxyBlocked=false; save(); if(view==='monitor'||view==='tabdetail') render(); }
    }
    if(Date.now()-started>=6000) break;
    await new Promise(r=>setTimeout(r,700));
  }
}
async function ensureChromium(s,t,opts={}){
  if(!s || !t || t.closed) return false;
  // Never silently browse a stopped/paused automation: only the RUNNING engine
  // opens pages by itself. Explicit user actions (Open, Go, Rotate, Direct) pass force.
  if(s.status!=='RUNNING' && !opts.force) return false;
  if(t._chrOpening){ if(opts.force||t._chrDead) t._chrOpenQueued=true; return false; }
  if(t._badProxyUrl!==t.url){ t._badProxyUrl=t.url; t._badProxies={}; t._autoRotateCount=0; }
  t._chrOpening=true;
  const callId=(t._chrCallId=(t._chrCallId||0)+1);
  const cancel=t._chrCancel||0;
  const stale=()=>t.closed || (t._chrCancel||0)!==cancel;
  clearTabRetry(t); t.retryAt=0;
  let ok=false;
  try{
    if(t.chrPageId){
      // Existing page: navigate it to the target. A dead pageId (server restart
      // wiped pages) answers gone:true and falls through to a fresh open.
      const navUrl=CHR_ERR_URL.test(String(t.url||''))?normalizeUrl(s.extraUrls?.[t.tabIndex]||s.url):tabTarget(t,s);
      if(navUrl!==t.url){ t.url=navUrl; save(); }
      const pid=t.chrPageId;
      const r = await chrPost('/v1/chromium/navigate',{pageId:pid,url:t.url}).catch(()=>({j:null}));
      if(stale()) return false;
      const j=r.j;
      if(j && j.ok!==false && !j.error){ ok=applyNavSuccess(s,t,j,{quiet:opts.quiet,base:r.base}); return ok; }
      if(j && j.gone){
        resetTabSchedule(s,t); t.chrPageId=null; t._chrDead=false; t.status='LOADING'; t.chrError=''; t.chrErrorText=''; save();
        // fall through to open a fresh page
      } else {
        // Structured navigation failure: Chromium's error page stays open in
        // this page; mark the tab and let auto-retry (or Retry) try again.
        applyNavFailure(s,t, j||{error:'Backend unreachable — the browser did not answer'});
        return false;
      }
    }
    // Open a fresh page (also the retry path when there is no page yet).
    const targetUrl=tabTarget(t,s); t.url=targetUrl;
    const {j,base}=await chrPost('/v1/chromium/open',{profile_id:s.profileId||'default',url:targetUrl,ua:t.userAgent,viewport:t.device,proxy:t.proxy?proxyCanonical(t.proxy):null,fingerprint:fingerprintFor(t)});
    if(stale()){ if(j?.pageId) chrPost('/v1/chromium/close',{pageId:j.pageId}).catch(()=>{}); return false; }
    if(j?.pageId){
      // The backend keeps the page even when the first navigation failed
      // (Chromium's committed error page) and reports ok:false + details.
      const failed=j.ok===false || !!j.error || (j.nav && j.nav.ok===false);
      if(failed){
        t.chrPageId=j.pageId; t.chrBase=base;
        applyNavFailure(s,t,{...(j.nav||{}),...j, pageId:undefined, nav:undefined});
      } else { ok=applyNavSuccess(s,t,j,{quiet:opts.quiet,base}); }
    } else {
      applyNavFailure(s,t,{error:(j&&j.error)||'Backend unreachable / browser could not open the page',errorText:(j&&j.errorText)||'',httpStatus:(j&&j.httpStatus)||0});
    }
  }catch(e){
    if(!stale()) applyNavFailure(s,t,{error:String(e&&e.message||e||'Open failed')});
  }finally{
    if((t._chrCallId||0)===callId){
      t._chrOpening=false;
      if(t._chrOpenQueued && !t.closed && (s.status==='RUNNING'||opts.force)){ t._chrOpenQueued=false; setTimeout(()=>ensureChromium(s,t,{force:true}),40); }
      else t._chrOpenQueued=false;
    }
  }
  return ok;
}
function chrRefreshImgs(t){
  if(!t?.chrPageId || document.hidden) return;
  if(t._shotBusy) return; // never stack screenshot requests (main source of lag)
  const ids = t.tabId===activeTabId ? ['chr-img','chr-fs-img','chr-img-'+t.tabId] : ['chr-img-'+t.tabId];
  const targets = ids.map(id=>document.getElementById(id)).filter(Boolean);
  if(!targets.length) return;
  t._shotBusy=true;
  const url=(t.chrBase||'')+'/v1/chromium/screenshot?pageId='+t.chrPageId+'&t='+Date.now();
  const pre=new Image();
  pre.onload=()=>{ t._shotBusy=false; t._chrErrs=0; targets.forEach(img=>{ img.src=pre.src; img.classList.remove('hidden'); }); const note=document.getElementById('chr-note'); if(note) note.innerHTML='Live '+CHK(12)+' tap the screenshot to click'; };
  pre.onerror=()=>{ t._shotBusy=false; t._chrErrs=(t._chrErrs||0)+1;
    const note=document.getElementById('chr-note'); if(note) note.textContent='Live view unavailable — retrying…';
    if(t._chrErrs>=2 && Date.now()-(t._chrRecoverAt||0)>20000){
      t._chrRecoverAt=Date.now();
      const s=S.sessions.find(x=>x.id===t.sessionId);
      if(s){ log(s,'Info',`Tab ${t.tabIndex+1}: live view failed (stale page?) — reconnecting…`); resetTabSchedule(s,t); const old=t.chrPageId; t.chrPageId=null; if(old) chrPost('/v1/chromium/close',{pageId:old}).catch(()=>{}); ensureChromium(s,t); }
    }
    if(t._chrErrs>=3) t._chrDead=true; };
  pre.src=url;
}
function chrBases(){ return ['', 'http://127.0.0.1:8787', 'http://localhost:8787'].filter((v,i,a)=>a.indexOf(v)===i); } // same-origin first (8787 prod, 8799 e2e), then fallbacks
async function chrPost(path,obj){
  for(let attempt=0; attempt<2; attempt++){
    for(const base of chrBases()){
      try{ const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(60000),body:JSON.stringify(obj||{})});
        const j=await r.json().catch(()=>null); if(j && !j.error) return {j,base}; if(j) return {j,base}; }catch{}
    }
    if(attempt===0) await new Promise(r=>setTimeout(r, 1200)); // backend may have restarted; one quick retry
  }
  return {j:null,base:''};
}
let _chrTimer=null;
function chrStartPoll(t){
  chrRefreshImgs(t);
  if(_chrTimer) return;
  const loop=()=>{
    let any=false, n=0;
    for(const s of S.sessions) for(const tb of (s.tabs||[])) if(tb.chrPageId){ any=true; n++; chrRefreshImgs(tb); }
    if(!any) return chrStopPoll();
    _chrTimer=setTimeout(loop, n<=2?2000:3500); // more tabs -> slower cadence, less lag
  };
  _chrTimer=setTimeout(loop,2000);
}
function chrStopPoll(){ if(_chrTimer){ clearInterval(_chrTimer); _chrTimer=null; } }
async function runSelfTest(){
  const box=$('#selftest-result'); const rows=[];
  const row=(name,ok,detail)=>{ rows.push({name,ok,detail}); if(box) box.innerHTML=rows.map(r=>`<div class="kv"><span>${r.ok?CHK(12):LI('x',12)} ${esc(r.name)}</span><b style="font-weight:400;font-size:12px;text-align:right">${esc(r.detail)}</b></div>`).join(''); };
  if(box) box.innerHTML='<p class="muted">Running…</p>';
  // 1 backend reachability (same bases as fetch chain)
  const bases = location.port==='8787' ? [''] : ['http://127.0.0.1:8787','http://localhost:8787',''];
  let backendOk=null;
  for(const b of bases){ try{ const r=await fetch(b+'/v1/health',{signal:AbortSignal.timeout(6000)}); if(r.ok){ backendOk=b||'(same origin)'; break; } }catch{} }
  row('Backend reachable', !!backendOk, backendOk?('via '+(backendOk||'')):'NOT reachable from this context — open http://localhost:8787 in a browser');
  // 2 page fetch chain (example.com)
  const dev=deviceFor(0,{enableSpoofing:true,browserMode:'MOBILE'});
  const fetched = await fetchPageChain('https://example.com/',dev,null);
  row('Page fetch (example.com)', !!fetched.html, fetched.html?(`${fetched.html.length} bytes via ${fetched.via}`):('failed: '+fetched.error));
  // 3 iframe render + script access (the automation surface)
  let iframeOk=false, iframeDetail='';
  if(fetched.html){
    try{
      const f=document.createElement('iframe'); f.style.display='none'; document.body.appendChild(f);
      await new Promise(r=>{ let done=false; const fin=()=>{ if(!done){done=true;r();} }; f.addEventListener('load',fin,{once:true}); setTimeout(fin,900); });
      loadIntoFrame(f,spoofInject(fetched.html,dev),null);
      for(let i=0;i<12;i++){ await new Promise(r=>setTimeout(r,500)); try{ if(f.contentWindow?.document?.querySelector('h1,p')) break; }catch{} }
      const doc=f.contentWindow?.document; const h1=doc?.querySelector('h1')||doc?.querySelector('p');
      const uaOk = String(f.contentWindow.navigator.userAgent).includes('Pixel 7');
      f.contentWindow.eval("document.title='SELFTEST_OK'");
      iframeOk = !!h1 && f.contentWindow.document.title==='SELFTEST_OK';
      iframeDetail = `h1="${((h1?.innerText||h1?.textContent)||'').trim().slice(0,30)}" UA-spoof=${uaOk?'Pixel 7 ✓':'✗'} JS-eval=${iframeOk?'✓':'✗'}`;
      f.remove();
    }catch(e){ iframeDetail=String(e.message||e); }
  }
  row('Iframe render + JS automation access', iframeOk, iframeDetail||'skipped (no fetched page)');
  // 4 device profiles distinct
  const names=new Set(MOBILE_DEVICES.map(d=>d.name));
  row('Device profiles (per-tab spoofing)', MOBILE_DEVICES.length>=20, `${MOBILE_DEVICES.length} mobile + ${DESKTOP_DEVICES.length} desktop device profiles (${names.size} distinct names)`);
  const d1=deviceFor(0,{enableSpoofing:true,browserMode:'MOBILE'}), d2=deviceFor(1,{enableSpoofing:true,browserMode:'MOBILE'});
  row('Tab1 vs Tab2 device differs', d1.name!==d2.name&&d1.ua!==d2.ua, `${d1.name} ≠ ${d2.name}`);
  // 5 proxy probe endpoint responds
  let proxyOk=false, proxyDetail='skipped (no backend)';
  if(backendOk){ try{ const r=await fetch(backendOk+'/v1/proxies/probe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({candidates:[{host:'127.0.0.1',port:9}]})}); proxyOk=r.ok; proxyDetail='probe endpoint HTTP '+r.status; }catch(e){ proxyDetail=String(e.message||e); } }
  row('Proxy probe endpoint', proxyOk, proxyDetail);
  // 6 workflow engine functions present
  row('Workflow engine (11 actions)', typeof execStep==='function'&&WORKFLOW_ACTIONS.length===11, WORKFLOW_ACTIONS.map(a=>a[0]).join(', '));
  const passed=rows.filter(r=>r.ok).length;
  if(box) box.innerHTML+=`<p style="margin-top:10px"><b>${passed}/${rows.length} checks passed</b></p>`;
  notify('Self-test finished', passed+'/'+rows.length+' checks passed');
  // machine-readable marker for automated e2e (jsdom/headless) — kept hidden so the
  // long JSON line never widens the viewport or dumps text on screen
  document.getElementById('selftest-report')?.remove();
  const pre=document.createElement('pre'); pre.id='selftest-report'; pre.hidden=true; pre.style.display='none';
  pre.textContent=JSON.stringify({passed,total:rows.length,rows}); document.body.appendChild(pre);
  return {passed,total:rows.length,rows};
}
function fmtDur(ms){ ms=Math.max(0,ms||0); const s=Math.floor(ms/1000), h=Math.floor(s/3600), m=Math.floor((s%3600)/60), ss=s%60;
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`; }
/* One text for "what happens next" on a tab: error tabs count down their
   auto-retry, loading tabs count their opening window, loaded tabs count their
   scheduled refresh/scroll. Never shows a stale "Opening in 0s" for a tab that
   is actually blocked/errored or idle. */
function tabStatusText(s,tb,nowT){
  nowT=nowT||Date.now();
  if(!s||!tb) return '—';
  const errState=CHR_ERR_STATUS.includes(tb.status);
  if(errState){
    if(s.status==='PAUSED') return 'Paused';
    if(s.status!=='RUNNING'||s._stopReq) return 'Stopped';
    const rAt=tb._retryTimer?tb.retryAt:(tb.retryAt||0);
    if(rAt) return `Retry in ${Math.max(0,Math.ceil((rAt-nowT)/1000))}s`;
    if(tb._chrOpening||tb._chrOpenQueued) return 'Retrying…';
    return 'Retry pending';
  }
  if(s.status==='RUNNING' && tb._schedActive){
    if(tb.nextAt) return `${tb.nextLabel||'Next'} in ${Math.max(0,Math.ceil((tb.nextAt-nowT)/1000))}s`;
    if(tb.nextLabel) return tb.nextLabel;
  }
  if(s.status==='RUNNING'){
    if(tb.status==='LOADING') return tb.chrPageId ? 'Retrying…' : `Opening in ${Math.max(0,Math.ceil(((tb.chrReadyAt||nowT)-nowT)/1000))}s`;
    if(tb._chrOpening||tb._chrOpenQueued) return tb.chrPageId ? 'Navigating…' : `Opening in ${Math.max(0,Math.ceil(((tb.chrReadyAt||nowT)-nowT)/1000))}s`;
    return tb.chrPageId ? 'Idle' : 'Waiting to open…';
  }
  if(s.status==='PAUSED') return 'Paused';
  return 'Stopped';
}
let _lowMemCheckAt=0;
function checkLowMemoryPause(){
  if(Date.now()-_lowMemCheckAt<10000) return; _lowMemCheckAt=Date.now();
  const dm=typeof navigator!=='undefined'?Number(navigator.deviceMemory||0):0;
  const pm=(typeof performance!=='undefined'&&performance.memory)||null;
  const heapHigh=!!(pm&&pm.totalJSHeapSize&&pm.usedJSHeapSize/pm.totalJSHeapSize>0.9);
  if(!(dm>0&&dm<=2)&&!heapHigh) return;
  for(const s of S.sessions){
    if(s.status==='RUNNING'&&s.config.autoPauseLowMemory){ pauseEngine(s); notify('Low memory — paused',s.url); }
  }
}
function updateCountdowns(){
  const nowT=Date.now();
  checkLowMemoryPause();
  const pe=document.getElementById('px-live-elapsed');
  if(pe){ const s0=S.sessions.find(x=>x._proxyState); if(s0){ const ps=s0._proxyState; pe.textContent=Math.round(((ps.finishedAt||nowT)-ps.startedAt)/1000); } }
  const sr=document.getElementById('st-refresh');
  if(sr){ const s0=S.sessions.find(x=>x.id===monitorId);
    if(s0){ sr.textContent=s0.tabs.reduce((a,x)=>a+(x.refreshCount||0),0);
      const sc=document.getElementById('st-scroll'); if(sc) sc.textContent=s0.tabs.reduce((a,x)=>a+(x.scrollCount||0),0);
      const rt=document.getElementById('st-runtime');
      if(rt) rt.textContent=fmtDur(s0.engineStartedAt?(s0._runBase||0)+(nowT-s0.engineStartedAt):(s0.engineLastMs||0)); } }
  for(const s of S.sessions){
    if(s.status!=='RUNNING' && s.status!=='PAUSED') continue;
    for(const tb of (s.tabs||[])){
      if(tb._chrDead && tb.chrPageId){ tb._chrDead=false; ensureChromium(s,tb); } // ensureChromium verifies via navigate; reopens only if truly dead
      const remainOpen = Math.max(1, Math.ceil(((tb.chrReadyAt||nowT)-nowT)/1000));
      const openEl=document.getElementById('cd-open-'+tb.tabId);
      if(openEl) openEl.textContent=remainOpen;
      const ov=document.getElementById('cd-ov-'+tb.tabId);
      if(ov) ov.style.display = (tb.chrPageId && !CHR_ERR_STATUS.includes(tb.status)) ? 'none' : '';
      const nextTxt=tabStatusText(s,tb,nowT);
      const nx=document.getElementById('cd-next-'+tb.tabId); if(nx) nx.textContent=nextTxt;
      const rn=document.getElementById('retry-note-'+tb.tabId); if(rn) rn.textContent=nextTxt;
      const bd=document.getElementById('bd-'+tb.tabId);
      if(bd) bd.textContent = CHR_ERR_STATUS.includes(tb.status) ? nextTxt : (tb.chrPageId ? (tb.nextAt ? `${tb.nextLabel||'—'} in ${Math.max(0,Math.ceil((tb.nextAt-nowT)/1000))}s` : (tb.nextLabel||nextTxt)) : nextTxt);
    }
  }
}
function fsKeydown(e){
  const ov=document.getElementById('fs-overlay'); if(!ov || ov.classList.contains('hidden')) return;
  if(e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const btn = (act)=>{ const b=document.querySelector('#fs-overlay [data-act="'+act+'"]'); if(b) b.click(); };
  if(e.key==='ArrowDown'){ e.preventDefault(); btn('scroll-tab'); }
  else if(e.key==='ArrowUp'){ e.preventDefault(); btn('scroll-up'); }
  else if(e.key==='ArrowRight'){ e.preventDefault(); btn('fs-next'); }
  else if(e.key==='ArrowLeft'){ e.preventDefault(); btn('fs-prev'); }
  else if(e.key==='Escape'){ closeFullscreen(); }
}
function boot(){
  document.addEventListener('change',e=>{ if(e.target.id==='px-auth') document.querySelectorAll('.px-authrow').forEach(r=>r.style.display=e.target.value==='userpass'?'':'none'); });
  document.body.classList.toggle('dark', S.settings.theme==='dark');
  setTimeout(()=>{
    $('#splash').classList.add('hidden'); $('#app').classList.remove('hidden');
    view = !S.onboarding_complete ? 'gate' : !S.user ? 'login' : 'home';
    // deep links: #proxies, #schedules, #tests, #profiles, #profile, #home (old #sessions goes Home)
    const applyHash=()=>{ const raw=(location.hash||'').replace(/^#/,''); const h=raw==='sessions'?'home':raw; if(['home','schedules','proxies','tests','profiles','profile','devices'].includes(h)){ view=h; render(); window.scrollTo(0,0); } };
    applyHash(); window.addEventListener('hashchange', applyHash);
    render();
    if(/[?&]selftest=1/.test(location.search)){ setTimeout(()=>runSelfTest(),300); }
    connectWS(); syncFromBackend(); setInterval(updateCountdowns,500); document.addEventListener('keydown',fsKeydown);
    chrPost('/v1/chromium/prewarm',{}).catch(()=>{}); // launch shared Chromium now => first tab opens in ~3s
    // app_control check (backend): kill-switch / min-version, mirrors original
    api('/app_control.json').then(c=>{ if(c && (c.kill||c.enabled===false)) toast(c.message||'Application disabled by administrator.'); });
  }, 900);
}
load();
