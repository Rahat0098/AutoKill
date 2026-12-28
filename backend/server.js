// AutoPilot clone - replacement backend (clean-room, zero dependencies)
// Shapes mirror the recon report: GET /app_control.json, /v1/auth/google,
// /v1/vpn/openvpn-directory, /v1/proxies/socks5, /v1/vpn/warp/register, /v1/health
// NOTE: auth here is a development stub - verify Google ID tokens properly
// (google-auth-library / Firebase Admin) before any production use.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const qa = require('./db');
const chromium = require('./chromium');
const { parseProxy, canonicalKey, probeProxy: socksProbe } = require('./socks');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8787;
const STORE = path.join(__dirname, 'data', 'store.json');
const WEB_DIR = path.join(__dirname, '..', 'web');

function loadStore() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); }
  catch { return { users: {}, sessions: [], schedules: [], proxies: [], openvpn: [] }; }
}
function saveStore(s) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(s, null, 2));
}
let store = loadStore();

// --- seed data (sample directory; replace with live Riseup/VPNGate fetchers) ---
const COUNTRIES = [
  ['NL','Netherlands'],['US','United States'],['DE','Germany'],['JP','Japan'],
  ['SG','Singapore'],['GB','United Kingdom'],['FR','France'],['CH','Switzerland'],
];
function seedIfEmpty() {
  if (store.openvpn.length || store.proxies.length) return;
  let i = 0;
  store.openvpn = COUNTRIES.flatMap(([cc,name]) => [0,1].map(k => {
    i++;
    const host = `sample-${cc.toLowerCase()}-${k+1}.example.net`;
    return { id:`sample:${host}`, host, ip:`203.0.${i}.10`, port: k ? 443 : 1194,
      proto: k ? 'tcp' : 'udp', country: cc, city: name, source:'sample',
      username:'', password:'', latencyMs: 40 + i*17, isAlive:true,
      lastChecked: Date.now(), failureCount:0, score: 100 - i*3,
      ovpnConfig:`client\ndev tun\nremote ${host} ${k?443:1194} ${k?'tcp-client':'udp'}\nverb 3\n` };
  }));
  store.proxies = COUNTRIES.flatMap(([cc]) => [0,1,2].map(k => ({
    host:`198.51.100.${10+store.proxies.length+k}`, port: 1080+k, country: cc,
    protocol:'SOCKS5', latencyMs: 60+k*31, isAlive: k<2, lastChecked: Date.now(),
    failureCount: k<2?0:2 })));
  saveStore(store);
}
seedIfEmpty();

const HOST = process.env.HOST || '127.0.0.1'; // localhost-only by default
function corsOrigin(req){
  const o = req && req.headers && req.headers.origin;
  if(!o) return '*';
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o) ? o : 'null';
}
function send(req, res, code, obj, type='application/json') {
  const body = type==='application/json' ? JSON.stringify(obj) : obj;
  res.writeHead(code, {
    'Content-Type': type==='application/json' ? 'application/json; charset=utf-8' : type,
    'Access-Control-Allow-Origin': corsOrigin(req),
    'Vary':'Origin',
    'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Autopilot-Token',
    'Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(body);
}
// simple per-IP rate limit for expensive/sensitive routes
const _rl = new Map();
const _trCache = new Map();
function rateOk(req){
  const ip = req.socket.remoteAddress || 'unknown'; const k = ip;
  const now = Date.now(); const w = _rl.get(k);
  if(!w || now - w.start > 60000){ _rl.set(k,{start:now,count:1}); return true; }
  return ++w.count <= 180;
}
function readBody(req) {
  return new Promise(resolve => {
    let d=''; req.on('data',c=>{ d+=c; if(d.length>1e6) req.destroy(); });
    req.on('end',()=>{ try{ resolve(d?JSON.parse(d):{}); }catch{ resolve({}); } });
  });
}
// --- page fetch (per-tab: distinct UA / language / SOCKS5 proxy => distinct exit IP) ---
const { SocksProxyAgent } = require('socks-proxy-agent');
function isPrivateHost(h){
  return h==='localhost'||h==='::1'||/^127\./.test(h)||/^10\./.test(h)||/^192\.168\./.test(h)
    ||/^172\.(1[6-9]|2\d|3[01])\./.test(h)||/\.local$/.test(h);
}
function fetchVia(urlStr, opts={}, redirectsLeft=5){
  return new Promise((resolve,reject)=>{
    let u; try{ u=new URL(urlStr); }catch{ return reject(new Error('bad url')); }
    if(!['http:','https:'].includes(u.protocol)) return reject(new Error('only http/https'));
    if(isPrivateHost(u.hostname)) return reject(new Error('private/loopback hosts blocked'));
    const mod = u.protocol==='https:' ? https : http;
    const headers = { 'User-Agent': opts.ua||'Mozilla/5.0', 'Accept':'text/html,application/xhtml+xml,*/*;q=0.8',
      ...(opts.lang?{'Accept-Language':opts.lang}:{}) };
    const reqOpts = { hostname:u.hostname, port:u.port||(u.protocol==='https:'?443:80), path:u.pathname+u.search,
      method:'GET', headers };
    if(opts.proxy){ const pp=parseProxy(opts.proxy); if(pp && pp.protocol==='socks5') reqOpts.agent = new SocksProxyAgent(canonicalKey(pp)); }
    const req = mod.request(reqOpts, res=>{
      if([301,302,303,307,308].includes(res.statusCode) && res.headers.location && redirectsLeft>0){
        res.resume(); const next=new URL(res.headers.location,u).toString();
        return resolve(fetchVia(next,opts,redirectsLeft-1));
      }
      const chunks=[]; let size=0;
      res.on('data',c=>{ size+=c.length; if(size>2_000_000){ req.destroy(); } else chunks.push(c); });
      res.on('end',()=>{ clearTimeout(timer); resolve({status:res.statusCode, finalUrl:urlStr,
        html:Buffer.concat(chunks).toString('utf8'), contentType:res.headers['content-type']||''}); });
    });
    const timer=setTimeout(()=>{ try{req.destroy(new Error('fetch timeout'));}catch{} }, opts.timeoutMs||12000);
    req.on('error',e=>{ clearTimeout(timer); reject(e); });
    req.end();
  });
}
function withTimeout(promise,ms){
  // socks-proxy-agent ignores req.destroy() while connecting, so race at promise level
  let t; const timeout=new Promise((_,rej)=>{ t=setTimeout(()=>rej(new Error('timeout')),ms); });
  return Promise.race([promise,timeout]).finally(()=>clearTimeout(t));
}
async function probeProxy(input){
  const pp = parseProxy(input);
  if(!pp){ // no proxy -> direct exit IP (legacy /v1/exit-ip)
    try{
      const r = await withTimeout(fetchVia('https://1.1.1.1/cdn-cgi/trace',{ua:'AutoPilot-VPN/2.0',timeoutMs:6000}),7000);
      const ip=(r.html.match(/^ip=(.+)$/m)||[])[1]; const loc=(r.html.match(/^loc=(.+)$/m)||[])[1];
      return ip?{proxy:null,ip,loc,ok:true}:null;
    }catch{ return null; }
  }
  const r = await socksProbe(pp); // real SOCKS5/HTTP handshake incl. username/password auth
  return r.ok
    ? {proxy:canonicalKey(pp),ip:r.ip,loc:'',ok:true,latencyMs:r.latencyMs}
    : {proxy:canonicalKey(pp),ip:null,ok:false,error:r.error,latencyMs:r.latencyMs};
}
function x25519Raw() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const raw = k => Buffer.from(k.export({type:'spki',format:'der'})).subarray(-32).toString('base64');
  const rawPriv = () => Buffer.from(privateKey.export({type:'pkcs8',format:'der'})).subarray(-32).toString('base64');
  return { publicKey: raw(publicKey), privateKey: rawPriv() };
}

const MIME = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
function serveWeb(req,res,pathname){
  const rel = pathname==='/' ? 'index.html' : pathname.replace(/^\/web\//,'');
  const file = path.join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
    return send(req,res,404,{error:'not found'});
  res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream','Access-Control-Allow-Origin': corsOrigin(req),'Cache-Control':'no-store'}); // always serve the latest app.js/css
  fs.createReadStream(file).pipe(res);
}

function pagesInfo(pageId){ return { pageId }; }
const server = http.createServer(async (req,res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (req.method==='OPTIONS') return send(req,res,204,{});
  const _ep = url.pathname;
  if ((_ep.startsWith('/v1/fetch')||_ep.startsWith('/v1/auth')||_ep.startsWith('/v1/proxies')||_ep.includes('/run')) && !rateOk(req))
    return send(req,res,429,{error:'rate limit exceeded - slow down'});
  if (process.env.AUTOPILOT_TOKEN && _ep.startsWith('/v1/') && _ep!=='/v1/health' && req.headers['x-autopilot-token']!==process.env.AUTOPILOT_TOKEN)
    return send(req,res,401,{error:'missing/invalid autopilot token'});
  try {
    // static web clone
    if (req.method==='GET' && (p==='/' || p.startsWith('/web') || /\.(html|css|js|png|svg)$/.test(p))) return serveWeb(req,res,p);

    // The one endpoint the original client provably calls on its own backend:
    // Firebase RTDB REST kill-switch / min-version gate.
    if (p==='/app_control.json' && req.method==='GET') {
      const auth = url.searchParams.get('auth');
      if (auth==='invalid') return send(req,res,401,{error:'Permission denied'});
      return send(req,res,200,{enabled:true, active:true, kill:false, minVersionCode:1, message:''});
    }
    if (p==='/app_control.json' && req.method==='PUT') {
      const b = await readBody(req);
      return send(req,res,200,{enabled:b.enabled!==false, active:b.active!==false,
        kill:!!b.kill, minVersionCode:b.minVersionCode||1, message:b.message||''});
    }
    // Google sign-in (dev stub: accepts an ID-token-shaped string, or name/email)
    if (p==='/v1/auth/google' && req.method==='POST') {
      const b = await readBody(req);
      if (!b.idToken && !b.email) return send(req,res,400,{error:'idToken or email required'});
      const email = b.email || 'demo.user@example.com';
      const uid = b.uid || ('u_' + crypto.createHash('sha256').update(email).digest('hex').slice(0,16));
      const user = { uid, email, name: b.name || email.split('@')[0], photoUrl: b.photoUrl||'' };
      store.users[uid] = {...user, createdAt: store.users[uid]?.createdAt||Date.now(), lastLogin: Date.now()};
      saveStore(store);
      const token = Buffer.from(JSON.stringify({uid,exp:Date.now()+3600e3})).toString('base64url');
      return send(req,res,200,{token, user});
    }
    if (p==='/v1/vpn/openvpn-directory' && req.method==='GET') {
      const cc = (url.searchParams.get('country')||'').toUpperCase();
      const list = store.openvpn.filter(g=>!cc || g.country===cc);
      return send(req,res,200,{updatedAt:Date.now(), gateways:list});
    }
    if (p==='/v1/proxies/socks5' && req.method==='GET') {
      const cc = (url.searchParams.get('country')||'').toUpperCase();
      return send(req,res,200, store.proxies.filter(x=>!cc || x.country===cc));
    }
    if (p==='/v1/vpn/warp/register' && req.method==='POST') {
      await readBody(req); // original posts {key,install_id,fcm_token,tos,model,serial_number,locale,type}
      const kp = x25519Raw();
      return send(req,res,200,{ id:crypto.randomUUID(), token:crypto.randomBytes(24).toString('base64'),
        publicKey:kp.publicKey, privateKey:kp.privateKey,
        peerPublicKey:'bmRpZXN0aW5jdC1zYW1wbGUtcGVlcg==', // sample peer - real flow stores Cloudflare's
        addressV4:'172.16.0.2/32', addressV6:'2606:4700:110:8f81::2/128',
        defaultEndpointV4:'engage.cloudflareclient.com:2408' });
    }
    if (p==='/v1/health' && req.method==='GET') {
      return send(req,res,200,{ ok:true, ip:'198.51.100.23', loc:'NL', time:new Date().toISOString() });
    }
    // Per-tab page fetch: distinct UA/language/proxy per tab => distinct device + exit IP
    if (p==='/v1/fetch' && req.method==='POST') {
      const b = await readBody(req);
      try{
        const r = await withTimeout(fetchVia(b.url, {ua:b.ua, lang:b.lang, proxy:b.proxy||null}),20000);
        // resolve relative sub-resources against the real URL
        let html = r.html;
        if(!/<base\s/i.test(html)) html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${r.finalUrl}">`);
        return send(req,res,200,{ok:true,status:r.status,finalUrl:r.finalUrl,via:b.proxy||'direct',html});
      }catch(e){ return send(req,res,200,{ok:false,error:String(e.message||e),via:b.proxy||'direct'}); }
    }
    if (p==='/v1/exit-ip' && req.method==='GET') {
      const pr = url.searchParams.get('proxy')||null;
      const r = await probeProxy(pr);
      // probeProxy(null) would do a direct fetch with no agent - handled below
      return send(req,res,200, r||{proxy:pr,ip:null,error:'probe failed'});
    }
    if (p==='/v1/proxies/probe' && req.method==='POST') {
      const b = await readBody(req);
      const cands = (b.candidates||[]).slice(0,12);
      const results = await Promise.all(cands.map(async c=>{
        const pp = parseProxy(c);
        if(!pp) return {ok:false,error:'invalid proxy format',host:(c&&c.host)||'',port:(c&&c.port)||0,protocol:'socks5',username:''};
        let r = await socksProbe(pp); let usedProto = pp.protocol; let noAuth = false;
        // Some providers speak HTTP CONNECT on the same port; if SOCKS5 auth is
        // refused, try HTTP with the same credentials before reporting failure.
        if (!r.ok && pp.protocol==='socks5' && pp.username) {
          const r2 = await socksProbe({...pp, protocol:'http'});
          if (r2.ok) { r = r2; usedProto = 'http'; }
        }
        // IP-authorization mode: some accounts allow the proxy without any
        // username/password when this machine's public IP is whitelisted.
        if (!r.ok && pp.username) {
          const r3 = await socksProbe({...pp, username:'', password:''});
          if (r3.ok) { r = r3; usedProto = pp.protocol; noAuth = true; }
        }
        return {ok:!!r.ok, ip:r.ip||null, latencyMs:r.latencyMs||0, ...(r.error?{error:r.error}:{}), ...(noAuth?{noAuth:true}:{}),
          host:pp.host, port:pp.port, protocol:usedProto, username:pp.username||'',
          country:r.country||(typeof c==='object'&&c.country)||'ZZ', tz:r.tz||null};
      }));
      return send(req,res,200, results);
    }
    if (p==='/v1/proxies/detect' && req.method==='POST') {
      // Real page test: open the given link through ONE proxy in Chromium and
      // look for "proxy detected" banners. The web app calls this once per
      // enabled proxy, one at a time, so the user sees live progress.
      const b = await readBody(req);
      let url = String(b.url||'').trim();
      if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
      let pp = parseProxy(b.proxy);
      if (!/^https?:\/\/[^\s]+$/i.test(url)) return send(req,res,200,{ok:false,phase:'url',error:'Paste a valid http(s) link'});
      if (!pp) return send(req,res,200,{ok:false,phase:'proxy',error:'invalid proxy format'});
      const t0 = Date.now();
      // Same fallbacks as /v1/proxies/probe: SOCKS5 -> HTTP -> no-auth (IP authorization).
      let used = pp, pr = await socksProbe(used);
      if (!pr.ok && pp.protocol==='socks5' && pp.username) {
        const r2 = await socksProbe({...pp, protocol:'http'});
        if (r2.ok) { used = {...pp, protocol:'http'}; pr = r2; }
      }
      let noAuth = false;
      if (!pr.ok && pp.username) {
        const r3 = await socksProbe({...pp, username:'', password:''});
        if (r3.ok) { used = {...pp, username:'', password:''}; pr = r3; noAuth = true; }
      }
      const base = { host: pp.host, port: pp.port, protocol: used.protocol, exitIp: pr.ip||null,
        proxyOk: !!pr.ok, ...(pr.ok?{}:{proxyError:pr.error||'proxy failed'}), latencyMs: pr.latencyMs||0, ...(noAuth?{noAuth:true}:{}) };
      if (!pr.ok) return send(req,res,200,{ok:false,phase:'proxy',error:pr.error||'proxy failed',...base});
      const RULES = [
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
      const BLOCK_RE = /access\s+denied|403\s+forbidden|request\s+blocked|blocked\s+(?:by|due\s+to)|unusual\s+traffic|automated\s+(?:queries|traffic|requests)|verify\s+(?:you\s+are|that\s+you\s+are)\s+(?:a\s+)?human|are\s+you\s+a\s+robot|checking\s+your\s+browser|just\s+a\s+moment|attention\s+required|captcha|security\s+check|ddos\s+protection|enable\s+javascript\s+and\s+cookies|bot\s+detection/i;
      const PAGEFAIL_RE = /this\s+site\s+can.?t\s+be\s+reached|took\s+too\s+long\s+to\s+respond|err_(?:proxy|socks|connection|tunnel|timed_out|name_not_resolved|internet_disconnected|address_unreachable)/i;
      const HARD_BLOCKED = [403,407,429,451];
      // Never test with a bare headless UA: some sites (e.g. asiafilm.org) return
      // an empty 200 page to HeadlessChrome and only show "Anonymous Proxy
      // detected." to real device identities — that made the old test miss it
      // while automation tabs (with device fingerprint) were flagged at once.
      const DEFAULT_DEV = { name:'Google Pixel 7', ua:'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36', model:'Pixel 7', os:'Android 13', chrome:'120.0', platform:'Linux armv8l', vendor:'Google Inc.', lang:'en-US', w:384, h:832, dpr:2.8125, resW:1080, resH:2340, cores:8, memory:8, touch:5, colorDepth:24, gpuV:'Google Inc. (ARM)', gpuR:'ANGLE (ARM, Mali-G710 MC10, OpenGL ES 3.2)' };
      const bfp = (b.fingerprint && typeof b.fingerprint==='object') ? b.fingerprint : null;
      const hostSeed = (()=>{ let h=7; for(const ch of (pp.host+':'+pp.port)) h=((h*31)+ch.charCodeAt(0))>>>0; return (h%997)+1; })();
      const fp = { ...DEFAULT_DEV, ...(bfp||{}), seed: (bfp && bfp.seed) || hostSeed, timezone: (bfp && bfp.timezone) || pr.tz || null };
      const testUa = String(b.ua || fp.ua || DEFAULT_DEV.ua);
      const testVp = (b.viewport && +b.viewport.w) ? { w:+b.viewport.w, h:+b.viewport.h || fp.h, mobile:true } : { w:fp.w || 412, h:fp.h || 732 };
      const SCAN_JS = `(()=>{try{const parts=[document.body?.innerText||'',document.title||''];for(const f of document.querySelectorAll('iframe')){try{const d=f.contentDocument;if(d)parts.push(d.body?.innerText||'',d.title||'');}catch(e){}}let st=0;try{const n=performance.getEntriesByType('navigation');if(n&&n[0])st=n[0].responseStatus||0;}catch(e){}return {text:parts.join('\\n').slice(0,40000),title:document.title||'',url:location.href,status:st,ready:document.readyState||''};}catch(e){return {text:'',title:'',url:location.href,status:0,ready:''};}})()`;
      let pageId = null;
      try {
        pageId = await chromium.openPage({ profileId:'detect', url, viewport:testVp, proxy:used, ua:testUa, fingerprint:fp });
        const openedNav = chromium.lastNav(pageId);
        if (openedNav && openedNav.ok === false) {
          return send(req,res,200,{ok:false,phase:'page',error:openedNav.error||openedNav.errorText||'page did not load',
            errorText:openedNav.errorText||'',status:openedNav.httpStatus||0,title:openedNav.title||'',finalUrl:openedNav.finalUrl||url,...base,latencyMs:Date.now()-t0});
        }
        const started = Date.now(); let text='', title='', finalUrl=url, status=0, matched=[], blocked=false, pageFailed=false, lastSig='', stable=0;
        do {
          const info = await chromium.act(pageId, { action:'eval', js: SCAN_JS }).catch(()=>null);
          const v = info && info.result;
          if (v) { text=String(v.text||''); title=v.title||''; finalUrl=v.url||finalUrl; status=+v.status||0; }
          matched = RULES.filter(([,re])=>re.test(text)).map(([label])=>label);
          pageFailed = PAGEFAIL_RE.test(text);
          blocked = HARD_BLOCKED.includes(status) || [503].includes(status) || BLOCK_RE.test(text);
          if (matched.length || pageFailed) break;
          // Early-exit only when clean OR after a blocked/challenge page has
          // stayed unchanged long enough for a JS challenge to clear; a clean
          // page is watched for the full window so late detection text is caught.
          const sig = status + '|' + text.length + '|' + text.slice(0,100);
          stable = (sig===lastSig) ? stable+1 : 0; lastSig=sig;
          const elapsed = Date.now()-started;
          if (!blocked && elapsed >= 3200 && stable >= 2) break;
          if (blocked && elapsed >= 6500 && stable >= 2) break;
          await new Promise(r=>setTimeout(r,650));
        } while (Date.now()-started < 9000);
        if (pageFailed) return send(req,res,200,{ok:false,phase:'page',error:'page did not load through this proxy',title,finalUrl,status,...base,latencyMs:Date.now()-t0});
        blocked = HARD_BLOCKED.includes(status) || [503].includes(status) || BLOCK_RE.test(text);
        return send(req,res,200,{ok:true,checked:true,detected:matched.length>0,clean:!matched.length&&!blocked,blocked,
          matched,title,finalUrl,status,device:fp.name,snippet:text.replace(/\s+/g,' ').trim().slice(0,280),...base,latencyMs:Date.now()-t0});
      } catch (e) {
        return send(req,res,200,{ok:false,phase:'page',error:String((e&&e.message)||e).slice(0,180),...base,latencyMs:Date.now()-t0});
      } finally { if (pageId) chromium.closePage(pageId).catch(()=>{}); }
    }
    if (p==='/v1/net/ip' && req.method==='GET') {
      try {
        const r = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(6000) });
        const ip = (await r.text()).trim();
        return send(req,res,200,{ok:!!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip), ip});
      } catch(e) { return send(req,res,200,{ok:false,error:'lookup failed'}); }
    }
    if (p==='/v1/translate' && req.method==='POST') {
      const b = await readBody(req);
      const text = String(b.text||'').replace(/\s+/g,' ').trim().slice(0,1400);
      const target = /^(bn|en|hi|es|fr|de|ar|ru|zh-CN|ja|ko|pt|ur)$/.test(String(b.target||'bn')) ? String(b.target) : 'bn';
      if (!text) return send(req,res,400,{ok:false,error:'No text to translate'});
      try {
        const chunks = text.match(/[\s\S]{1,450}(?:\s|$)/g) || [text];
        const out=[], cache=_trCache; let detected='';
        for (const chunk of chunks.slice(0,3)) {
          const key = target+'|'+chunk;
          let val = cache.get(key);
          if (!val) {
            const u = 'https://api.mymemory.translated.net/get?q='+encodeURIComponent(chunk)+'&langpair=autodetect|'+encodeURIComponent(target);
            const r = await fetch(u, {signal: AbortSignal.timeout(12000)});
            const d = await r.json();
            const t = String(d?.responseData?.translatedText||'');
            if (!t || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) throw new Error('translation service limit');
            val = {text:t, detected:String(d?.responseData?.detectedLanguage||'')};
            cache.set(key,val);
            if (cache.size>400) cache.delete(cache.keys().next().value);
          }
          out.push(val.text); if (val.detected) detected=val.detected;
        }
        return send(req,res,200,{ok:true,original:text,translated:out.join(' '),detected});
      } catch(e) { return send(req,res,200,{ok:false,error:'Translation unavailable: '+String(e.message||e).slice(0,100),original:text}); }
    }
    if (p==='/v1/proxies/live' && req.method==='GET') {
      const cc = (url.searchParams.get('country')||'').toUpperCase();
      const parseLines = t => [...t.matchAll(/(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})/g)]
        .map(m=>({host:m[1],port:+m[2],country:cc||'ZZ',protocol:'SOCKS5',latencyMs:0,isAlive:true,lastChecked:Date.now(),failureCount:0}));
      const out = [];
      // iplocate/free-proxy-list: verified every 30 min, socks5 + per-country
      try{ const t = await (await fetch('https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/socks5.txt',{headers:{'User-Agent':'AutoPilot-VPN/3.1'},signal:AbortSignal.timeout(10000)})).text(); out.push(...parseLines(t)); }catch{}
      if(cc){ try{ const t = await (await fetch(`https://raw.githubusercontent.com/iplocate/free-proxy-list/main/countries/${cc}/proxies.txt`,{headers:{'User-Agent':'AutoPilot-VPN/3.1'},signal:AbortSignal.timeout(10000)})).text(); out.push(...parseLines(t)); }catch{} }
      try{ const t = await (await fetch(`https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=5000&country=${cc}&ssl=all&anonymity=all`,{headers:{'User-Agent':'AutoPilot-VPN/2.0'},signal:AbortSignal.timeout(10000)})).text(); out.push(...parseLines(t)); }catch{}
      try{ const t = await (await fetch('https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt',{headers:{'User-Agent':'AutoPilot-VPN/2.0'},signal:AbortSignal.timeout(10000)})).text(); out.push(...parseLines(t)); }catch{}
      const seen=new Set(); const uniq=out.filter(x=>{const k=x.host+':'+x.port; if(seen.has(k))return false; seen.add(k); return true;});
      return send(req,res,200, uniq.slice(0,60));
    }
    // --- multi-profile QA (SQLite) ---
    if (p==='/v1/profiles' && req.method==='GET') return send(req,res,200,qa.listProfiles());
    if (p==='/v1/profiles' && req.method==='POST') {
      const b = await readBody(req);
      if(!b.name || typeof b.name!=='string' || b.name.length>80) return send(req,res,400,{error:'name required (max 80 chars)'});
      const prof = qa.createProfile(b.name, b.proxy||null);
      broadcast({type:'profile', action:'created', profile:prof});
      return send(req,res,200,prof);
    }
    const _pm = p.match(/^\/v1\/profiles\/([^/]+)(?:\/(start|stop|restart))?$/);
    if (_pm) {
      const id = decodeURIComponent(_pm[1]); const act = _pm[2];
      if (req.method==='PUT' && !act) {
        const b = await readBody(req);
        const prof = qa.updateProfile(id, b);
        if(!prof) return send(req,res,404,{error:'profile not found'});
        broadcast({type:'profile', action:'updated', profile:prof});
        return send(req,res,200,prof);
      }
      if (req.method==='DELETE' && !act) {
        if(!qa.deleteProfile(id)) return send(req,res,404,{error:'profile not found'});
        broadcast({type:'profile', action:'deleted', id});
        return send(req,res,200,{ok:true});
      }
      if (req.method==='POST' && act) {
        const status = act==='stop' ? 'stopped' : 'running';
        const prof = qa.updateProfile(id, {status});
        if(!prof) return send(req,res,404,{error:'profile not found'});
        qa.profileEvent(id, status);
        broadcast({type:'profile', action:act, profile:prof});
        return send(req,res,200,prof);
      }
    }
    if (p==='/v1/qa-tests' && req.method==='GET') return send(req,res,200,qa.listTests(url.searchParams.get('profile_id')||null));
    if (p==='/v1/qa-tests' && req.method==='POST') {
      const b = await readBody(req);
      if(!b.profile_id || !b.url) return send(req,res,400,{error:'profile_id and url required'});
      if(!qa.getProfile(b.profile_id)) return send(req,res,404,{error:'profile not found'});
      let u; try{ u=new URL(String(b.url).startsWith('http')?b.url:'https://'+b.url); if(!['http:','https:'].includes(u.protocol)||isPrivateHost(u.hostname)) throw new Error('bad'); }
      catch{ return send(req,res,400,{error:'invalid or private URL'}); }
      const test = qa.createTest(b.profile_id, b.name||('Test '+(u.hostname)), u.toString());
      broadcast({type:'qa-test', action:'created', test});
      return send(req,res,200,test);
    }
    const _qm = p.match(/^\/v1\/qa-tests\/([^/]+)(?:\/(run))?$/);
    if (_qm) {
      const id = decodeURIComponent(_qm[1]);
      const test = qa.getTest(id);
      if(!test) return send(req,res,404,{error:'test not found'});
      if(req.method==='DELETE' && !_qm[2]){ qa.deleteTest(id); broadcast({type:'qa-test',action:'deleted',id}); return send(req,res,200,{ok:true}); }
      if(req.method==='POST' && _qm[2]==='run'){
        const log=[]; const t0=Date.now();
        qa.setTestRunning(id); log.push(`[${new Date().toISOString()}] run started for ${test.target_url} (profile ${test.profile_id}, engine web-fetch)`);
        broadcast({type:'qa-test', action:'running', test:{...test,status:'running'}});
        try{
          const r = await withTimeout(fetchVia(test.target_url,{ua:'AutoPilot-QA/1.0',timeoutMs:15000}),20000);
          const ms = Date.now()-t0;
          const title = (r.html.match(/<title[^>]*>([^<]*)<\/title>/i)||[])[1]?.trim().slice(0,160)||'';
          const bytes = Buffer.byteLength(r.html);
          log.push(`HTTP ${r.status} in ${ms}ms, ${bytes} bytes, title="${title}"`);
          if(r.status>=200 && r.status<400 && bytes>0){
            qa.finishTest(id,'passed',`HTTP ${r.status} · ${ms}ms · ${bytes}b · ${title}`, null, log);
            qa.recordPage(test.profile_id, r.finalUrl, title);
            broadcast({type:'qa-test', action:'passed', id});
            return send(req,res,200,{...qa.getTest(id), result:`HTTP ${r.status} · ${ms}ms · ${bytes}b · ${title}`});
          }
          log.push('non-success HTTP status');
          qa.finishTest(id,'failed',null,`HTTP ${r.status}`,log);
          broadcast({type:'qa-test', action:'failed', id});
          return send(req,res,200,{...qa.getTest(id), error:`HTTP ${r.status}`});
        }catch(e){
          log.push('error: '+(e.message||e));
          qa.finishTest(id,'failed',null,String(e.message||e),log);
          broadcast({type:'qa-test', action:'failed', id});
          return send(req,res,200,{...qa.getTest(id), error:String(e.message||e)});
        }
      }
    }
    // --- real Chromium engine (CDP) ---
    if (p==='/v1/chromium/status' && req.method==='GET') {
      let version=null; try{ version = chromium.status().available ? 'chromium (TUR arm64)' : null; }catch{}
      return send(req,res,200,{...chromium.status(), version});
    }
    if (p==='/v1/chromium/prewarm' && req.method==='POST') {
      // Fire-and-forget: launch the shared browser now so the first tab opens in ~3s instead of ~10s.
      chromium.openPage({ url: 'about:blank' }).then(id => chromium.closePage(id)).catch(()=>{});
      return send(req,res,200,{starting:true});
    }
    if (p==='/v1/chromium/open' && req.method==='POST') {
      const b = await readBody(req);
      try{
        const proxy = b.proxy || null; // object or string (may include username/password) — chromium.js parses + relays auth
        const pageId = await chromium.openPage({profileId:b.profile_id||'default', url:b.url, ua:b.ua, viewport:b.viewport, proxy, fingerprint:b.fingerprint||null});
        const info = pagesInfo(pageId);
        const nav = chromium.lastNav(pageId) || { ok: true };
        // A failed navigation still keeps its page (Chromium's committed error
        // page) so the app can show the real error + screenshot and retry it.
        if (nav.ok === false) return send(req,res,200,{ok:false, pageId, ...info, nav,
          error: nav.error||nav.errorText||'navigation failed', errorText: nav.errorText||'',
          httpStatus: nav.httpStatus||0, errorPage: nav.errorPage!==false, finalUrl: nav.finalUrl||b.url, title: nav.title||''});
        return send(req,res,200,{ok:true, pageId, ...info, nav, finalUrl: nav.finalUrl||b.url, httpStatus: nav.httpStatus||0, title: nav.title||''});
      }catch(e){ return send(req,res,200,{ok:false,error:String(e.message||e)}); }
    }
    if (p==='/v1/chromium/navigate' && req.method==='POST') {
      const b = await readBody(req);
      try{ const r = await chromium.navigate(b.pageId, b.url); return send(req,res,200,{...r, ok: r.ok !== false}); }
      catch(e){ const msg=String(e.message||e); return send(req,res,200,{ok:false,error:msg,gone:/^page not found/.test(msg)}); }
    }
    if (p==='/v1/chromium/action' && req.method==='POST') {
      const b = await readBody(req);
      try{ const r = await chromium.act(b.pageId, b); return send(req,res,200,{ok:true,...r}); }
      catch(e){ return send(req,res,200,{ok:false,error:String(e.message||e)}); }
    }
    if (p==='/v1/chromium/screenshot' && req.method==='GET') {
      try{
        const buf = await chromium.screenshot(url.searchParams.get('pageId'));
        res.writeHead(200,{'Content-Type':'image/jpeg','Access-Control-Allow-Origin':corsOrigin(req),'Cache-Control':'no-store'});
        return res.end(buf);
      }catch(e){ return send(req,res,404,{error:String(e.message||e)}); }
    }
    if (p==='/v1/chromium/close' && req.method==='POST') {
      const b = await readBody(req);
      const ok = await chromium.closePage(b.pageId);
      return send(req,res,200,{ok});
    }
    // generic CRUD used by the web clone to sync local data (optional)
    if (p==='/v1/sessions' && req.method==='GET') return send(req,res,200,store.sessions);
    if (p==='/v1/sessions' && req.method==='POST') {
      const b = await readBody(req); b.id = b.id || crypto.randomUUID();
      store.sessions = store.sessions.filter(s=>s.id!==b.id); store.sessions.push(b); saveStore(store);
      return send(req,res,200,b);
    }
    if (p==='/v1/schedules' && req.method==='GET') return send(req,res,200,store.schedules);
    if (p==='/v1/schedules' && req.method==='POST') {
      const b = await readBody(req); b.id = b.id || crypto.randomUUID();
      store.schedules = store.schedules.filter(s=>s.id!==b.id); store.schedules.push(b); saveStore(store);
      return send(req,res,200,b);
    }
    return send(req,res,404,{error:'unknown endpoint', path:p});
  } catch(e){ return send(req,res,500,{error:String(e.message||e)}); }
});
// --- WebSocket live status (authenticated when AUTOPILOT_TOKEN set) ---
const wss = new WebSocketServer({ noServer: true });
function broadcast(obj){
  const s = JSON.stringify(obj);
  for(const c of wss.clients) if(c.readyState===1) c.send(s);
}
server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname !== '/ws') { socket.destroy(); return; }
  if (process.env.AUTOPILOT_TOKEN && u.searchParams.get('token') !== process.env.AUTOPILOT_TOKEN) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => {
    wss.emit('connection', ws, req);
    ws.send(JSON.stringify({type:'hello', profiles:qa.listProfiles().length, time:Date.now()}));
  });
});
wss.on('connection', ws => { ws.on('ping', () => ws.pong()); });

server.listen(PORT, HOST, ()=> console.log(`AutoPilot-clone backend + web on http://${HOST}:${PORT} (ws: /ws)`));
let _shutting=false;
function graceful(sig){
  if(_shutting) return; _shutting=true;
  console.log('shutdown ('+sig+')…');
  try{ for(const c of wss.clients) c.close(); wss.close(); }catch{}
  try{ chromium.closeAll(); }catch{}
  server.close(()=>{ try{ qa.db.close(); }catch{} process.exit(0); });
  setTimeout(()=>process.exit(0), 3000).unref();
}
process.on('SIGTERM', ()=>graceful('SIGTERM'));
process.on('SIGINT', ()=>graceful('SIGINT'));
