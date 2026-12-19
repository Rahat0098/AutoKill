// Real Chromium engine via RAW CDP (no puppeteer automation flags).
// Why raw: puppeteer launch sets automation flags -> navigator.webdriver=true
// -> Google serves a captcha/sorry page. Manually launched Chromium with
// --remote-debugging-port has webdriver=false and Google search works
// (verified on this device, same egress IP). Binary: TUR chromium arm64
// (pkg install tur-repo x11-repo chromium).
// BrowserContext per profile => isolated cookies/localStorage/sessionStorage/
// cache/permissions. Proxy: one browser process per proxy string.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
const { parseProxy, canonicalKey, startAuthRelay } = require('./socks');

function findBinary() {
  const cands = [
    process.env.CHROMIUM_PATH,
    process.env.PREFIX && path.join(process.env.PREFIX, 'bin', 'chromium-browser'),
    '/data/user/0/ai.antigem/files/usr/bin/chromium-browser',
    '/data/data/ai.antigem/files/usr/bin/chromium-browser',
    'chromium-browser', 'chromium', 'google-chrome',
  ].filter(Boolean);
  for (const c of cands) { try { if (c.includes('/') && fs.existsSync(c)) return c; } catch {} }
  return cands[0];
}
const BIN = findBinary();
const TMP = process.env.TMPDIR || '/data/user/0/ai.antigem/files/usr/tmp';
const browsers = new Map(); // proxyKey -> CdpBrowser
const pages = new Map();    // pageId -> {browser, sessionId, targetId, contextId, profileId, proxyKey, url}
const MAX_PAGES = Number(process.env.CHROMIUM_MAX_PAGES || 10);
const PAGE_IDLE_MS = Number(process.env.CHROMIUM_PAGE_IDLE_MS || 15 * 60 * 1000);
const BROWSER_IDLE_MS = Number(process.env.CHROMIUM_BROWSER_IDLE_MS || 3 * 60 * 1000);

// Once per server process: kill Chromium processes orphaned by a previous
// crashed/restarted server (their --user-data-dir matches autopilot-chr-*).
// They leak RAM on this phone and hold debugging ports, so sweep before launch.
let _orphanSwept = false;
// Only kill TRULY orphaned Chromium processes (ppid==1: their server died).
// A blanket pkill would also kill a second live instance's browser (e.g.
// test-e2e spawns its own server on 8799 while the real one runs on 8787).
async function sweepOrphansOnce() {
  if (_orphanSwept) return;
  _orphanSwept = true;
  if (browsers.size > 0) return;
  try {
    const killed = [];
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      if (pid === process.pid) continue;
      let cmd = '', stat = '';
      try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { continue; }
      if (!cmd.includes('autopilot-chr-') || !cmd.includes('chromium')) continue;
      try { stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { continue; }
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (ppid === 1) killed.push(pid);
    }
    for (const pid of killed) { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} } }
    if (killed.length) await new Promise(r => setTimeout(r, 400));
  } catch {}
}
function browserAlive(b) {
  return !!(b && b.ws && b.ws.readyState === 1 && !(b.proc && b.proc.exitCode !== null));
}

// IMPORTANT: never use --remote-debugging-port=0 — Chromium then runs in
// automation mode (navigator.webdriver=true) and Google serves a captcha
// (verified empirically 2026-12-16: explicit port -> webdriver=false +
// real Google results; port 0 -> webdriver=true + unusual-traffic page).
// So pick a verified-free explicit port instead (no orphan collisions).
function portFree(p) {
  return new Promise(res => {
    const srv = net.createServer();
    srv.once('error', () => res(false));
    srv.listen(p, '127.0.0.1', () => srv.close(() => res(true)));
  });
}
async function pickFreePort() {
  for (let i = 0; i < 40; i++) {
    const p = 10000 + Math.floor(Math.random() * 20000);
    if (await portFree(p)) return p;
  }
  throw new Error('no free debugging port found');
}

class CdpBrowser {
  constructor(proxyKey, proxyObj) {
    this.proxyKey = proxyKey; // canonical key (may contain creds — internal only, never passed to Chromium argv)
    this.proxyObj = proxyObj || null;
    this.relay = null;
    this.port = 0; // assigned in launch() via pickFreePort() — see note there (port=0 breaks webdriver)
    this.proc = null; this.ws = null; this.nextId = 0;
    this.pending = new Map(); this.eventWaiters = [];
    this.version = null; this.createdAt = Date.now();
  }
  async launch() {
    await sweepOrphansOnce();
    this.port = await pickFreePort();
    const userDir = path.join(TMP, 'autopilot-chr-' + Math.random().toString(36).slice(2, 10));
    const args = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--no-first-run', '--disable-extensions', '--mute-audio', '--disable-features=Translate',
      '--disable-blink-features=AutomationControlled',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', // software WebGL so the GPU fingerprint can be spoofed instead of "no WebGL"
      '--force-webrtc-ip-handling-policy=default_public_interface_only', // do not leak local/LAN IPs via WebRTC
      '--remote-debugging-port=' + this.port, '--user-data-dir=' + userDir, 'about:blank'];
    if (this.proxyObj) {
      let serverArg;
      if (this.proxyObj.username) {
        // Chromium can't reliably carry proxy credentials: expose a local
        // no-auth relay that authenticates upstream (see socks.js).
        this.relay = await startAuthRelay(this.proxyObj);
        serverArg = `socks5://127.0.0.1:${this.relay.port}`;
      } else {
        serverArg = `${this.proxyObj.protocol}://${this.proxyObj.host}:${this.proxyObj.port}`;
      }
      args.push('--proxy-server=' + serverArg);
    }
    this.proc = spawn(BIN, args, { env: { ...process.env, TMPDIR: TMP }, stdio: 'ignore', detached: true });
    this.proc.unref?.();
    this.proc.on('error', () => {});
    this.proc.on('exit', () => { if (browsers.get(this.proxyKey) === this) browsers.delete(this.proxyKey); });
    // wait for DevTools HTTP endpoint on our verified-free explicit port
    let ver = null;
    for (let i = 0; i < 60 && !ver; i++) {
      try { const r = await fetch(`http://127.0.0.1:${this.port}/json/version`); if (r.ok) ver = await r.json(); } catch {}
      if (!ver) await new Promise(r => setTimeout(r, 400));
    }
    if (!ver) throw new Error('browser engine did not come up on port ' + this.port);
    this.version = ver.Browser;
    this.ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { this.ws.on('open', res); this.ws.on('error', rej); });
    this.ws.on('message', m => {
      const j = JSON.parse(m.toString());
      if (j.id && this.pending.has(j.id)) {
        const { res, rej } = this.pending.get(j.id); this.pending.delete(j.id);
        if (j.error) rej(new Error(j.error.message || JSON.stringify(j.error))); else res(j.result || {});
        return;
      }
      if (j.method) {
        this.eventWaiters = this.eventWaiters.filter(w => {
          if (w.sessionId === j.sessionId && w.method === j.method) { w.res(j.params); return false; }
          return true;
        });
      }
    });
    return this;
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.nextId;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify(msg));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error(method + ' timeout')); } }, 60000);
    });
  }
  waitEvent(sessionId, method, timeoutMs = 20000) {
    return new Promise(res => {
      const w = { sessionId, method, res };
      this.eventWaiters.push(w);
      setTimeout(() => { this.eventWaiters = this.eventWaiters.filter(x => x !== w); res(null); }, timeoutMs);
    });
  }
  async close() {
    try { this.ws && this.ws.close(); } catch {}
    const kill = (sig) => {
      try { if (this.proc && this.proc.pid) process.kill(-this.proc.pid, sig); }
      catch { try { this.proc && this.proc.kill(sig); } catch {} }
    };
    kill('SIGTERM');
    try { this.relay && this.relay.close(); } catch {}
    const t = setTimeout(() => kill('SIGKILL'), 2500); t.unref?.();
    browsers.delete(this.proxyKey);
  }
}

const launching = new Map();
async function getBrowser(proxyObj) {
  const proxyKey = canonicalKey(proxyObj);
  const existing = browsers.get(proxyKey);
  if (existing) {
    if (browserAlive(existing)) return existing;
    browsers.delete(proxyKey); // died externally (e.g. swept/killed): relaunch below
    try { await existing.close(); } catch {}
  }
  if (launching.has(proxyKey)) return launching.get(proxyKey); // de-dupe parallel tab opens
  const p = (async () => {
    try {
      const b = new CdpBrowser(proxyKey, proxyObj);
      await b.launch();
      browsers.set(proxyKey, b);
      return b;
    } finally {
      launching.delete(proxyKey); // on failure too — retry must be possible
    }
  })();
  launching.set(proxyKey, p);
  return p;
}
function status() {
  const any = [...browsers.values()][0];
  return { available: !!(BIN && (BIN.includes('/') ? fs.existsSync(BIN) : true)), binary: BIN,
    pages: [...pages.keys()], browsers: browsers.size, version: any?.version || null, engine: 'chromium-raw-cdp',
    max_pages: MAX_PAGES };
}
// Injected before any page script: makes the fingerprint consistent with the
// chosen device profile (and different per tab). Not a perfect anti-detect
// stack, but covers the signals fingerprint sites read most.
function spoofScript(fp) {
  const j = JSON.stringify;
  return `(() => {
  const FP = ${j({ cores: fp.cores || 8, memory: fp.memory || 8, touch: fp.touch || 5, colorDepth: fp.colorDepth || 24,
    gpuV: fp.gpuV || 'Google Inc. (ARM)', gpuR: fp.gpuR || 'ANGLE (ARM, Mali-G710 MC10, OpenGL ES 3.2)',
    w: fp.w || 412, h: fp.h || 915, plat: fp.platform || 'Linux armv8l', vendor: fp.vendor || '', lang: fp.lang || 'en-US',
    seed: fp.seed || 1, model: fp.model || '', chrome: fp.chrome || '', os: fp.os || '', dpr: fp.dpr || 2, mobile: fp.mobile !== false, tz: fp.timezone || '' })};
  const def = (obj, prop, val) => { try { Object.defineProperty(obj, prop, { get: () => val, configurable: true }); } catch {} };
  def(navigator, 'hardwareConcurrency', FP.cores);
  def(navigator, 'deviceMemory', FP.memory);
  def(navigator, 'maxTouchPoints', FP.touch);
  def(navigator, 'platform', FP.plat);
  if (FP.vendor) def(navigator, 'vendor', FP.vendor);
  const langs = [FP.lang, 'en'];
  def(navigator, 'language', FP.lang);
  def(navigator, 'languages', langs);
  try { Object.defineProperty(Navigator.prototype, 'language', { get: () => FP.lang, configurable: true });
        Object.defineProperty(Navigator.prototype, 'languages', { get: () => langs, configurable: true }); } catch {}
  // Intl / toLocaleString would otherwise expose the phone's REAL locale
  // (e.g. bn-BD) even when navigator.language is spoofed.
  try {
    const L = FP.lang;
    for (const name of ['DateTimeFormat','NumberFormat','Collator','RelativeTimeFormat','ListFormat','DisplayNames']) {
      const C = Intl[name]; if (!C || !C.prototype || !C.prototype.resolvedOptions) continue;
      const ro = C.prototype.resolvedOptions;
      C.prototype.resolvedOptions = function () { const o = ro.call(this); try { o.locale = L; } catch (e) {} return o; };
    }
    for (const [proto, names] of [[Date.prototype, ['toLocaleString','toLocaleDateString','toLocaleTimeString']], [Number.prototype, ['toLocaleString']], [BigInt.prototype, ['toLocaleString']]]) {
      for (const n of names) { const f = proto[n]; if (!f) continue;
        proto[n] = function (l, o) { return f.call(this, l || L, o); }; }
    }
    const srt = String.prototype.localeCompare;
    String.prototype.localeCompare = function (that, l, o) { return srt.call(this, that, l || L, o); };
  } catch {}
  // timezone (proxy country) for Date/Intl where the CDP override is not enough
  try { if (FP.tz) { const ro2 = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function () { const o = ro2.call(this); try { o.timeZone = FP.tz; } catch (e) {} return o; }; } } catch {}
  try { Object.defineProperty(Screen.prototype, 'width', { get: () => FP.w, configurable: true });
        Object.defineProperty(Screen.prototype, 'height', { get: () => FP.h, configurable: true });
        Object.defineProperty(Screen.prototype, 'availWidth', { get: () => FP.w, configurable: true });
        Object.defineProperty(Screen.prototype, 'availHeight', { get: () => FP.h - 24, configurable: true });
        Object.defineProperty(Screen.prototype, 'colorDepth', { get: () => FP.colorDepth, configurable: true });
        Object.defineProperty(Screen.prototype, 'pixelDepth', { get: () => FP.colorDepth, configurable: true }); } catch {}
  try {
    const __maj = String(FP.chrome || '').split('.')[0] || '120';
    const __platMap = FP.plat === 'Win32' ? 'Win32' : FP.plat === 'MacIntel' ? 'MacIntel' : FP.plat === 'Linux x86_64' ? 'Linux x86_64' : FP.plat === 'iPhone' ? 'iPhone' : 'Android';
    const __uad = { brands: [{ brand: 'Chromium', version: __maj }, { brand: 'Google Chrome', version: __maj }], mobile: !!FP.mobile, platform: __platMap,
      getHighEntropyValues: async () => ({ platform: __platMap, platformVersion: String(FP.os || '').replace(/^[A-Za-z]+\\s*/, ''), architecture: FP.plat === 'iPhone' ? 'arm64' : (FP.plat && FP.plat.indexOf('arm') >= 0 ? 'arm' : 'x64'), model: FP.model || '', uaFullVersion: String(FP.chrome || ''), bitness: '', wow64: false }) };
    Object.defineProperty(navigator, 'userAgentData', { get: () => __uad, configurable: true });
  } catch {}
  try { Object.defineProperty(window, 'devicePixelRatio', { get: () => FP.dpr || 2, configurable: true }); } catch {}
  const noise = (i) => ((FP.seed * 1103515245 + i * 12345) % 997) / 997;
  try {
    const patchGL = (proto) => { if (!proto) return; const gp = proto.getParameter;
      proto.getParameter = function (p) { if (p === 37445) return FP.gpuV; if (p === 37446) return FP.gpuR; if (p === 7936) return 'WebKit'; if (p === 7937) return 'WebKit WebGL'; return gp.call(this, p); }; };
    patchGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
    patchGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  } catch {}
  try {
    const td = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...a) {
      try { const ctx = this.getContext('2d'); if (ctx && this.width && this.height) { const d = ctx.getImageData(0, 0, Math.min(this.width, 64), Math.min(this.height, 64));
        for (let i = 0; i < d.data.length; i += 61) d.data[i] = (d.data[i] + Math.floor(noise(i) * 3)) % 256; ctx.putImageData(d, 0, 0); } } catch {}
      return td.apply(this, a);
    };
    const gid = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (...a) { const d = gid.apply(this, a);
      for (let i = 0; i < d.data.length; i += 61) d.data[i] = (d.data[i] + Math.floor(noise(i) * 3)) % 256; return d; };
  } catch {}
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { const ca = AC.prototype.createAnalyser;
      AC.prototype.createAnalyser = function () { const an = ca.call(this); const gf = an.getFloatFrequencyData.bind(an);
        an.getFloatFrequencyData = (arr) => { gf(arr); for (let i = 0; i < arr.length; i += 50) arr[i] += noise(i) * 0.0001; }; return an; }; }
  } catch {}
})();`;
}

async function openPage({ profileId = 'default', url, ua, viewport, proxy, fingerprint }) {
  const proxyObj = parseProxy(proxy);
  // Speed: ONE shared browser process, proxy per BrowserContext
  // (Target.createBrowserContext supports proxyServer since Chrome 103).
  // Fallback for old Chromium: dedicated browser process per proxy.
  let browser = null, relay = null, browserContextId = null, proxyLabel = 'direct';
  if (proxyObj) proxyLabel = `${proxyObj.host}:${proxyObj.port}`;
  if (proxyObj) {
    const shared = await getBrowser(null);
    if (shared.supportsContextProxy !== false) {
      let ctxProxy = null;
      try {
        if (proxyObj.username) { relay = await startAuthRelay(proxyObj); ctxProxy = `socks5://127.0.0.1:${relay.port}`; }
        else ctxProxy = `${proxyObj.protocol}://${proxyObj.host}:${proxyObj.port}`;
        ({ browserContextId } = await shared.send('Target.createBrowserContext', { proxyServer: ctxProxy }));
        browser = shared;
      } catch (e) {
        shared.supportsContextProxy = false;
        try { relay && relay.close(); } catch {}
        relay = null; browserContextId = null;
      }
    }
    if (!browser) browser = await getBrowser(proxyObj); // fallback path
  } else {
    browser = await getBrowser(null);
  }
  if (!browserContextId) ({ browserContextId } = await browser.send('Target.createBrowserContext', {}));
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  await browser.send('Page.enable', {}, sessionId);
  await browser.send('Runtime.enable', {}, sessionId);
  const fp = fingerprint || null;
  if (ua) await browser.send('Emulation.setUserAgentOverride',
    { userAgent: ua, acceptLanguage: fp?.lang || undefined, platform: fp?.platform || undefined }, sessionId).catch(() => {});
  if (viewport && viewport.w) await browser.send('Emulation.setDeviceMetricsOverride',
    { width: viewport.w, height: viewport.h, deviceScaleFactor: (fp && fp.dpr) || 2, mobile: viewport.w < 500 }, sessionId).catch(() => {});
  if (fp) await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: spoofScript(fp) }, sessionId).catch(() => {});
  if (fp?.timezone) await browser.send('Emulation.setTimezoneOverride', { timezoneId: fp.timezone }, sessionId).catch(() => {}); // proxy country's tz, not the phone's
  // Through a residential/free proxy a site's certificate often can't validate
  // (proxy-side TLS quirks). Scope the leniency to THIS page only, and only when
  // a proxy is used, so normal tabs keep full certificate checks.
  if (proxyObj) {
    await browser.send('Security.enable', {}, sessionId).catch(() => {});
    await browser.send('Security.setIgnoreCertificateErrors', { ignore: true }, sessionId).catch(() => {});
  }
  const pageId = 'chr_' + Math.random().toString(36).slice(2, 12);
  const rec = { browser, sessionId, targetId, contextId: browserContextId, profileId, proxyKey: browser.proxyKey, proxyLabel, relay, url: url || 'about:blank', viewport: viewport || null, ua: ua || null, lastUsed: Date.now(), shotAt: 0, shot: null };
  pages.set(pageId, rec);
  evictIfNeeded();
  if (url) {
    try { await navigate(pageId, url); }
    catch (e) { await closePage(pageId).catch(() => {}); throw e; } // never leak a page/context when navigation fails
  }
  return pageId;
}
function evictIfNeeded() {
  while (pages.size > MAX_PAGES) {
    const oldest = [...pages.entries()].sort((a, b) => (a[1].lastUsed || 0) - (b[1].lastUsed || 0))[0];
    if (!oldest) break;
    closePage(oldest[0]).catch(() => {});
  }
}
function touch(pageId) { const r = pages.get(pageId); if (r) r.lastUsed = Date.now(); }
// Chromium commits its own error page (chrome-error://chromewebdata/) when a
// navigation fails with net::ERR_*. Read what the page actually settled on so
// the caller can show the real HTTP/network failure instead of guessing.
function parseHttpErrFromText(txt) {
  const m = String(txt || '').match(/HTTP(?:\s+ERROR)?\s+(\d{3})\b/i);
  return m ? Number(m[1]) : 0;
}
function humanNavError(errorText, httpStatus) {
  const raw = String(errorText || '').replace(/^net::/, '');
  const st = Number(httpStatus) || 0;
  const reasons = {
    ERR_PROXY_CONNECTION_FAILED: 'Could not connect to the proxy server',
    ERR_TUNNEL_CONNECTION_FAILED: 'The proxy server refused the tunnel connection',
    ERR_SOCKS_CONNECTION_FAILED: 'Could not connect through the SOCKS proxy',
    ERR_SOCKS_CONNECTION_HOST_UNREACHABLE: 'SOCKS proxy host unreachable',
    ERR_PROXY_AUTH_REQUESTED: 'Proxy authentication required or failed',
    ERR_PROXY_AUTH_UNSUPPORTED: 'Proxy authentication method is not supported',
    ERR_NAME_NOT_RESOLVED: 'Server address could not be resolved (DNS)',
    ERR_NAME_RESOLUTION_FAILED: 'Server address could not be resolved (DNS)',
    ERR_CONNECTION_REFUSED: 'Connection refused by the server',
    ERR_CONNECTION_RESET: 'Connection reset by the server',
    ERR_CONNECTION_CLOSED: 'Connection closed unexpectedly',
    ERR_CONNECTION_TIMED_OUT: 'Connection timed out',
    ERR_TIMED_OUT: 'Page load timed out',
    ERR_ADDRESS_UNREACHABLE: 'Server address is unreachable',
    ERR_INTERNET_DISCONNECTED: 'No internet connection',
    ERR_SSL_PROTOCOL_ERROR: 'TLS/SSL protocol error',
    ERR_CERT_AUTHORITY_INVALID: 'TLS certificate is not trusted',
    ERR_CERT_COMMON_NAME_INVALID: 'TLS certificate name mismatch',
    ERR_CERT_DATE_INVALID: 'TLS certificate is expired or not yet valid',
    ERR_TOO_MANY_REDIRECTS: 'Too many redirects',
    ERR_EMPTY_RESPONSE: 'Server closed the connection without sending data',
    ERR_INVALID_RESPONSE: 'Server sent an invalid HTTP response',
    ERR_INVALID_REDIRECT: 'Server sent an invalid redirect',
    ERR_UNSAFE_PORT: 'Port is blocked as unsafe by the browser',
    ERR_BLOCKED_BY_CLIENT: 'Request blocked',
    ERR_ABORTED: 'Navigation was aborted',
    ERR_HTTP_RESPONSE_CODE_FAILURE: 'Site refused to load (HTTP error response)',
  };
  const reason = reasons[raw] || (raw ? raw.replace(/_/g, ' ').toLowerCase() : 'Navigation failed');
  if (st >= 400) {
    const why = st === 403 ? 'Access denied by the site' : st === 407 ? 'Proxy authentication required' : st === 429 ? 'Rate limited / blocked by the site' : st === 451 ? 'Blocked for legal reasons' : st >= 500 ? 'Site server error' : 'Site returned an error';
    return `${why} (HTTP ${st}) — ${raw ? 'net::' + raw : reason}`;
  }
  return `${reason}${raw ? ' (net::' + raw + ')' : ''}`;
}
async function navState(pageId) {
  return evalJs(pageId, `(()=>{let st=0;try{const n=performance.getEntriesByType('navigation');if(n&&n[0])st=n[0].responseStatus||0;}catch(e){}return {href:location.href,title:document.title||'',ready:document.readyState||'',text:(document.body&&(document.body.innerText||document.body.textContent)||'').slice(0,4000),status:st};})()`).catch(() => null);
}
async function navWait(browser, sessionId, timeoutMs) {
  // 30s by default: a heavy ad page through a slow free proxy regularly needs
  // more than 15s to fire its load event.
  return browser.waitEvent(sessionId, 'Page.loadEventFired', timeoutMs || 30000);
}
async function navigate(pageId, url) {
  const rec = pages.get(pageId); if (!rec) throw new Error('page not found: ' + pageId);
  touch(pageId);
  const b = rec.browser, s = rec.sessionId;
  const loading = navWait(b, s);
  const nav = (await b.send('Page.navigate', { url }, s)) || {};
  if (nav.errorText) {
    const errText = String(nav.errorText || 'net::ERR_FAILED');
    // Chromium keeps the failed navigation as its own error page. Wait for that
    // document to settle (usually 0.4-0.8s) instead of throwing it away, then
    // report the HTTP status / reason extracted from the real error page.
    let st = null; const until = Date.now() + 3000;
    while (Date.now() < until) {
      st = await navState(pageId);
      const href = String(st && st.href || '');
      if (st && /^chrome-error:/i.test(href) && st.ready === 'complete' && String(st.text || '').trim()) break;
      // ERR_ABORTED etc. (download / 204): no error page committed, old page stays.
      if (st && !/^chrome-error:/i.test(href) && st.ready === 'complete') break;
      await new Promise(r => setTimeout(r, 100));
    }
    st = st || (await navState(pageId)) || {};
    const errorPage = /^chrome-error:/i.test(String(st.href || ''));
    let httpStatus = Number(st.status) || 0;
    if (!httpStatus && errorPage) httpStatus = parseHttpErrFromText(st.text);
    const result = {
      ok: false, error: humanNavError(errText, httpStatus), errorText: errText, httpStatus,
      finalUrl: errorPage ? url : String(st.href || url), errorPage,
      title: String(st.title || ''), timedOut: false,
    };
    rec.url = errorPage ? url : (st.href || rec.url || url); // never store chrome-error://
    rec.nav = result;
    return result;
  }
  // navWait times out (null) after 15s when a slow/hung navigation never fires
  // its load event (dead proxy, mid-flight timeout). Never report that as a
  // healthy page: if Chromium already committed its error page OR the document
  // still has not finished loading, return a structured failure instead.
  const loaded = await loading;
  const timedOut = loaded === null;
  const st = (await navState(pageId)) || {};
  const href = String(st.href || '');
  if (/^chrome-error:/i.test(href) || (timedOut && st.ready !== 'complete')) {
    const m = String(st.text || '').match(/ERR_[A-Z0-9_]+/);
    const errText = 'net::' + (m ? m[0] : (timedOut ? 'ERR_TIMED_OUT' : 'ERR_FAILED'));
    const httpStatus = Number(st.status) || parseHttpErrFromText(st.text) || 0;
    const result = {
      ok: false, error: humanNavError(errText, httpStatus), errorText: errText, httpStatus,
      finalUrl: url, errorPage: /^chrome-error:/i.test(href), title: String(st.title || ''), timedOut,
    };
    rec.url = url; // never store chrome-error://
    rec.nav = result;
    return result;
  }
  rec.url = url;
  const result = {
    ok: true, error: '', errorText: '', httpStatus: Number(st.status) || 0,
    finalUrl: String(href || url), errorPage: false,
    title: String(st.title || ''), timedOut,
  };
  rec.nav = result;
  return result;
}
async function evalJs(pageId, expr) {
  const rec = pages.get(pageId); if (!rec) throw new Error('page not found');
  const r = await rec.browser.send('Runtime.evaluate', { expression: expr, returnByValue: true }, rec.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'eval error');
  return r.result ? r.result.value : undefined;
}
async function act(pageId, a) {
  const rec = pages.get(pageId); if (!rec) throw new Error('page not found: ' + pageId);
  touch(pageId);
  const b = rec.browser, s = rec.sessionId;
  switch (a.action) {
    case 'click':
      await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', clickCount: 1 }, s);
      await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: a.x, y: a.y, button: 'left', clickCount: 1 }, s);
      break;
    case 'type': await b.send('Input.insertText', { text: String(a.text || '') }, s); break;
    case 'key': {
      const key = a.key || 'Enter';
      await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 0 }, s);
      await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 0 }, s);
      break;
    }
    case 'scroll': { // "add N px down" semantics, robust for inner scrollers
      const dy = Number(a.dy) || 600;
      const y = await evalJs(pageId, `(()=>{const dy=${dy};const se=document.scrollingElement||document.documentElement;const before=window.scrollY;window.scrollTo(0,before+dy);let after=window.scrollY;
        if(Math.abs(after-before)<Math.abs(dy)*0.5){const els=[...document.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+40&&/(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY));els.sort((a,b)=>b.scrollHeight-a.scrollHeight);if(els[0]){els[0].scrollTop+=dy;after=els[0].scrollTop;}}
        return {y:Math.round(after), moved:Math.round(after-before)};})()`).catch(()=>null);
      return { ok: true, scroll: y };
    }
    case 'back': case 'forward': {
      const h = await b.send('Page.getNavigationHistory', {}, s).catch(() => null);
      if (h) { const idx = h.currentIndex + (a.action === 'back' ? -1 : 1);
        if (idx >= 0 && idx < h.entries.length) { const loading = navWait(b, s); await b.send('Page.navigateToHistoryEntry', { entryId: h.entries[idx].id }, s); await loading; } }
      break;
    }
    case 'reload': { const loading = navWait(b, s); await b.send('Page.reload', {}, s); await loading; break; }
    case 'eval': return { result: await evalJs(pageId, a.js) };
    case 'text': return { text: String(await evalJs(pageId, '(document.body?.innerText||"").slice(0,4000)').catch(() => '')) };
    default: throw new Error('unknown action: ' + a.action);
  }
  const url = await evalJs(pageId, 'location.href').catch(() => rec.url);
  rec.url = url;
  return { url, title: String(await evalJs(pageId, 'document.title').catch(() => '')) };
}
async function screenshot(pageId) {
  const rec = pages.get(pageId); if (!rec) throw new Error('page not found: ' + pageId);
  touch(pageId);
  const nowT = Date.now();
  if (rec.shot && nowT - rec.shotAt < 1200) return rec.shot;
  const r = await rec.browser.send('Page.captureScreenshot', { format: 'jpeg', quality: 40, captureBeyondViewport: false, optimizeForSpeed: true }, rec.sessionId);
  const buf = Buffer.from(r.data, 'base64');
  rec.shot = buf; rec.shotAt = nowT;
  return buf;
}
async function closePage(pageId) {
  const rec = pages.get(pageId); if (!rec) return false;
  try { await rec.browser.send('Target.closeTarget', { targetId: rec.targetId }); } catch {}
  try { await rec.browser.send('Target.disposeBrowserContext', { browserContextId: rec.contextId }); } catch {}
  try { rec.relay && rec.relay.close(); } catch {}
  pages.delete(pageId);
  return true;
}
async function closeAll() {
  for (const id of [...pages.keys()]) await closePage(id).catch(() => {});
  for (const b of [...browsers.values()]) await b.close().catch(() => {});
  browsers.clear();
}
// Idle reaper keeps phone memory bounded: no pages -> browser exits.
const reaper = setInterval(async () => {
  const nowT = Date.now();
  for (const [id, rec] of [...pages.entries()]) {
    if (nowT - (rec.lastUsed || 0) > PAGE_IDLE_MS) await closePage(id).catch(() => {});
  }
  const used = new Set([...pages.values()].map(r => r.proxyKey));
  for (const [key, b] of [...browsers.entries()]) {
    if (!used.has(key) && nowT - (b.createdAt || 0) > BROWSER_IDLE_MS) await b.close().catch(() => {});
  }
}, 60000);
reaper.unref?.();
function lastNav(pageId) { return pages.get(pageId)?.nav || null; }
module.exports = { status, openPage, navigate, lastNav, act, screenshot, closePage, closeAll, BIN };
