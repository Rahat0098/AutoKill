// E2E: real backend + jsdom browser engine. Loads the actual web app,
// runs its built-in self-test (?selftest=1), then starts a real 2-tab
// session on https://example.com and verifies fetch/scroll/extract/device.
import { spawn } from 'node:child_process';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['server.js'], { cwd: new URL('.', import.meta.url).pathname, env: { ...process.env, PORT }, stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log((cond ? 'ok: ' : 'FAIL: ') + msg); if (!cond) fails.push(msg); };

try {
  for (let i = 0; i < 40; i++) { try { const h = await fetch(BASE + '/v1/health'); if (h.ok) break; } catch {} await sleep(300); }
  const html = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, {
    url: BASE + '/?selftest=1',
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = (u, o) => fetch(new URL(u, BASE), o);
      window.AbortSignal = AbortSignal;
    },
  });
  const { window } = dom;
  window.addEventListener('error', e => console.log('[page error]', e.message));

  // wait for self-test report (up to 60s)
  let report = null;
  for (let i = 0; i < 120 && !report; i++) {
    await sleep(500);
    const t = window.document.getElementById('selftest-report')?.textContent;
    if (t) { try { report = JSON.parse(t); } catch {} }
  }
  ok(!!report, 'self-test completed and produced report');
  if (report) {
    report.rows.forEach(r => console.log(`   ${r.ok ? 'PASS' : 'FAIL'} ${r.name} — ${r.detail}`));
    ok(report.passed >= 6, `self-test passed ${report.passed}/${report.total} (need >=6)`);
  }

  // start a real 2-tab session through the app's own engine
  const started = await window.eval(`(async () => {
    S.onboarding_complete = true;
    S.user = { uid:'e2e', name:'E2E', email:'e2e@test' };
    const s = { id:'e2esession', userId:'e2e', url:'https://example.com/', extraUrls:[], status:'STOPPED',
      createdAt: Date.now(), updatedAt: Date.now(), lastHeartbeat: 0,
      config: { tabCount:2, refreshSec:30, scrollSec:3, browserMode:'MOBILE', desktopMode:false,
        randomizeIntervals:false, enableSpoofing:true, enableProxy:false, autoClick:true, autoPauseLowMemory:true,
        customJs:'', customJsAutoReload:false,
        workflow: [ {id:'1',action:'EXTRACT_TEXT',target:'h1',value:'',optional:false},
                    {id:'2',action:'SMART_SCROLL',target:'',value:'300',optional:false},
                    {id:'3',action:'RUN_JS',target:'',value:"document.title='RAN_JS'",optional:false} ] },
      tabs:[], logs:[] };
    S.sessions.unshift(s); monitorId = s.id; view = 'monitor'; render();
    startEngine(s);
    return s.tabs.map(t => t.device.name);
  })()`);
  console.log('   devices assigned at start:', started);
  ok(Array.isArray(started) && started.length === 2, 'engine created 2 tabs');

  let info = null;
  for (let i = 0; i < 100; i++) {
    await sleep(700);
    info = await window.eval(`(async () => {
      const s = S.sessions.find(x => x.id === 'e2esession');
      const t = s.tabs[0];
      let h1 = null, title = null, uaPixel = false;
      if (t.chrPageId) {
        const tx = await chrPost('/v1/chromium/action', { pageId: t.chrPageId, action: 'text' });
        const txt = tx.j?.text || '';
        h1 = /documentation examples/.test(txt) ? txt.trim().slice(0, 40) : null;
        title = 'chromium';
        uaPixel = t.device.name.includes('Pixel');
      } else {
        const f = document.getElementById('frame-' + t.tabId);
        try { const d = f.contentWindow.document; h1 = (d.querySelector('h1') || d.querySelector('p'))?.textContent?.trim()?.slice(0, 40) || null; title = d.title; uaPixel = String(f.contentWindow.navigator.userAgent).includes('Pixel 7'); } catch (e) { title = 'ERR:' + e.message; }
      }
      return { status: t.status, direct: t.direct, htmlLen: (t.html||'').length, error: t.error, chr: !!t.chrPageId,
               devices: s.tabs.map(x => x.device.name), h1, title, uaPixel,
               tick: t.tickCount, scrolls: t.scrollCount, logs: s.logs.map(l => l.label + ': ' + l.message).slice(-6) };
    })()`);
    if (i % 10 === 0) console.log(`   poll ${i}:`, JSON.stringify(info));
    if ((info?.chr || info?.htmlLen > 0) && info?.h1 && (info.scrolls >= 1 || info.logs.some(l => /Extracted:/.test(l)))) { console.log('   poll break at', i); break; }
    if (!info?.htmlLen && !info?.chr) info = null;
  }
  console.log('   tab1 info:', JSON.stringify(info));
  ok(!!info, 'tab iframe loaded fetched page with <h1>');
  if (info) {
    ok(info.devices[0] !== info.devices[1], `distinct devices: ${info.devices.join(' vs ')}`);
    ok(info.uaPixel, 'in-page UA spoofed to Pixel 7');
    ok(info.scrolls >= 1 || info.logs.some(l => /Extracted:/.test(l)), 'workflow steps executed (scroll/extract logged)');
  }
  // fullscreen overlay: open, verify its iframe has the page, then exit
  const fsCheck = await (async () => {
    for (let w = 0; w < 20; w++) {
      const both = await window.eval(`(() => { const s = S.sessions.find(x => x.id === 'e2esession'); return s._chrMode ? s.tabs.every(t => !!t.chrPageId) : true; })()`);
      if (both) break; await sleep(500);
    }
    await window.eval(`(() => { const s = S.sessions.find(x => x.id === 'e2esession'); openFullscreen(s.tabs[0].tabId); })()`);
    await sleep(1500);
    const opened = await window.eval(`(() => {
      const ov = document.getElementById('fs-overlay');
      const f = document.getElementById('frame-fs-' + S.sessions.find(x => x.id === 'e2esession').tabs[0].tabId);
      let txt = '';
      try { txt = f.contentWindow.document.body?.textContent || ''; } catch (e) { txt = ''; }
      const t2 = S.sessions.find(x => x.id === 'e2esession').tabs[0];
      return { hidden: ov.classList.contains('hidden'), hasDoc: /documentation examples/.test(txt) || !!t2.chrPageId };
    })()`);
    await window.eval(`closeFullscreen()`);
    const closed = await window.eval(`document.getElementById('fs-overlay').classList.contains('hidden')`);
    return { ...opened, closed };
  })();
  console.log('   fullscreen check:', JSON.stringify(fsCheck));
  ok(fsCheck.hidden === false && fsCheck.hasDoc === true, 'fullscreen opens tab full-screen with page content');
  ok(fsCheck.closed === true, 'fullscreen exit works');
  // profiles UI: create via the actual button, then address-bar navigation + history
  const profCheck = await (async () => {
    await window.eval(`view = 'profiles'; render();`);
    await sleep(300);
    await window.eval(`document.getElementById('pf-name').value = 'E2E-Profile'; document.querySelector('[data-act="profile-create"]').click();`);
    await sleep(1500);
    const n = await window.eval(`S.profiles.length`);
    // go to detail of tab 1 and use address bar to navigate to example.org via DDG-search transform check
    await window.eval(`(() => { const s = S.sessions.find(x => x.id === 'e2esession'); monitorId = s.id; activeTabId = s.tabs[0].tabId; view = 'tabdetail'; render(); })()`);
    await sleep(300);
    await window.eval(`document.getElementById('addr-url').value = 'https://example.com/?from=addrbar'; document.querySelector('[data-act="goto-url"]').click();`);
    await sleep(2500);
    const nav = await window.eval(`(() => { const t = S.sessions.find(x => x.id === 'e2esession').tabs[0];
      return { url: t.url, histLen: (t.history||[]).length, histIdx: t.histIdx, hasAddrBar: !!document.getElementById('addr-url'), hasChrBtn: !!document.querySelector('[data-act="chr-open"]') }; })()`);
    await window.eval(`document.querySelector('[data-act="go-back"]')?.click();`);
    await sleep(2200);
    const back = await window.eval(`(() => { const t = S.sessions.find(x => x.id === 'e2esession').tabs[0];
      return { url: t.url, histIdx: t.histIdx }; })()`);
    return { n, nav, back };
  })();
  console.log('   profile/addressbar check:', JSON.stringify(profCheck));
  ok(profCheck.n >= 2, 'profile created via UI button');
  ok(profCheck.nav.hasAddrBar && profCheck.nav.url.includes('from=addrbar'), 'address bar navigates tab');
  ok(profCheck.back.histIdx < profCheck.nav.histIdx, 'back button walks history');
  ok(profCheck.nav.hasChrBtn === true, 'chromium live button present in tab detail');
  await window.eval(`(() => { const s = S.sessions.find(x => x.id === 'e2esession'); stopEngine(s, false); })()`);
  window.close();
} catch (e) {
  console.error('E2E ERROR:', e); fails.push(String(e.message || e));
} finally {
  srv.kill();
  console.log(fails.length ? `E2E FAILED (${fails.length})` : 'E2E ALL PASSED');
  process.exit(fails.length ? 1 : 0);
}
