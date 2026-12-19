# QA Upgrade — spec analysis & final report (2026-12-15)

Input: ChatGPT-written upgrade spec ("MULTI-PROFILE QA BROWSER ENGINE", 14 sections).
Rule followed: preserve existing project, plain HTML/CSS/JS (no framework migration),
existing Node backend kept (custom `node:http` server — see deviation note), Phase 1 inspect first.

## What in the spec was actually useful here (implemented & tested)
1. **Browser profiles system** — Create/rename/delete/start/stop/restart, per-profile
   sessions/tabs/history/proxy/tests. UI: new **Profiles** section + profile switcher in Workspace.
2. **SQLite database** (`backend/db.js`, built-in `node:sqlite`) with the spec's tables:
   `browser_profiles`, `network_configs`, `browser_sessions`, `browser_pages`, `qa_tests`,
   `qa_test_results` — FKs, indexes, cascade delete. Proxy credentials AES-256-GCM encrypted
   (`AUTOPILOT_SECRET` env), never returned by the API (endpoint host:port only).
3. **Test Center** — create/run QA navigation tests (backend fetch: HTTP status, latency,
   bytes, title), results + execution logs stored and shown. UI section **Tests**.
4. **Browser workspace controls** — address bar (type URL/search → Go), Back/Forward with
   per-tab history stack + clickable history list, Close Tab, Clear Site Data, Clear History,
   Reload, fullscreen (already existed).
5. **Network diagnostics per profile** — per-profile SOCKS5 (`hostname:port`, optional
   `user:pass@` — creds encrypted in DB), connectivity probe (`/v1/exit-ip`, `/v1/proxies/probe`),
   public-IP display, direct mode, errors surfaced per tab. Public lists are probed first-come;
   your own proxies (VPN → Engine, or per-profile in Profiles) take precedence.
6. **WebSocket live status** (`ws`, `ws://host:8787/ws`) — profile/test changes broadcast;
   dashboard syncs on message (polling fallback via `syncFromBackend` on boot).
7. **Security hardening** — binds `127.0.0.1` by default (`HOST` env overrides), CORS whitelist
   (localhost origins only, was `*`), per-IP rate limiting on fetch/auth/proxy/run routes,
   optional `AUTOPILOT_TOKEN` header check for `/v1/*`, SSRF/private-host blocking (pre-existing),
   input validation on profiles/tests, graceful shutdown (SIGTERM/SIGINT closes WS+server+DB).

## Deferred / not possible on this host (honest)
- **Playwright + Chromium**: binaries are glibc Linux builds; Termux/Android uses Bionic —
  they cannot run here (spec §11 itself says don't assume this). Engine is therefore modular:
  current `web-fetch` engine (server-side fetch + iframe automation) implements the same
  profile/tab/test lifecycle; a `PlaywrightEngine` behind the same profile APIs is the
  documented next step on a Linux/Windows x64 host for **true Chromium context isolation**
  (separate cookies/localStorage/IndexedDB/cache per context). In the web engine, storage
  isolation is per-tab-page (scripts stripped); profile partitioning applies to
  sessions/tabs/history/proxy/tests data.
- **Express.js**: not adopted — the existing zero-dependency `node:http` backend already
  serves identical routes and is fully tested; swapping frameworks risks regressions for
  no user-visible gain. Deviation noted deliberately.
- **Device emulation labelling**: spec forbids fingerprint spoofing for evasion. Existing
  UA/viewport device profiles are kept for **compatibility/QA testing** (test a site at
  Pixel/Samsung/iPhone viewport+UA) — the app states this; do not use for anti-bot evasion.
  Likewise proxy use is for explicitly configured authorized testing endpoints only.
- **Auth**: Google sign-in is still a dev stub (verify tokens in production); optional
  `AUTOPILOT_TOKEN` covers simple remote-access gating.

## Final report (spec §14)
1. **Existing architecture**: single-activity-style web SPA (vanilla JS, localStorage store
   mirroring the original Room schema) + zero-dep Node backend (fetch/proxy/directory/control
   routes) + SQLite now added for QA data. Original APK was native Kotlin/Compose — native
   port spec in `NATIVE-PORT.md`, not built on arm64 Termux.
2. **Tech**: HTML5/CSS3/vanilla JS, Fetch API, WebSocket (`ws`), Node 26, `node:sqlite`,
   `socks-proxy-agent`. No React/Express/Playwright (see above).
3. **Files created**: `backend/db.js`, `backend/test-e2e.mjs`, `docs/QA-UPGRADE.md`.
   (`data/autopilot.db` created at runtime.)
4. **Files modified**: `backend/server.js` (profiles/QA routes, WS, security, shutdown),
   `backend/test.js`, `web/app.js` (Profiles/Tests screens, address bar, history, WS client,
   per-profile scoping), `web/index.html` (nav: Home/Profiles/Workspace/Tests/Network/Profile),
   `backend/package.json` (+`ws`; `jsdom` dev for e2e).
5. **DB migration**: `CREATE TABLE IF NOT EXISTS` on boot (idempotent), WAL mode, FK on,
   default profile seeded. No destructive migration of existing JSON store.
6. **Implemented features**: profiles CRUD/lifecycle, per-profile proxy (encrypted creds),
   sessions/pages/tests persistence, QA test run + logs, address bar, back/forward/history,
   close tab, clear site data/history, WS live status, rate limit, CORS whitelist,
   localhost bind, graceful shutdown. Existing: multi-tab automation engine, device
   emulation, fullscreen, Canvas/Google/Bing navigation via real Chromium, schedules,
   backup export, self-test. **No DuckDuckGo transform** (removed on request).
7. **Test results**: `npm test` — 24 assertions ALL PASSED (incl. profile CRUD, encrypted
   proxy creds not exposed, QA run passed, cascade delete, Chromium open/screenshot/text).
   `node test-e2e.mjs` (jsdom, real backend + real UI + real Chromium) — ALL PASSED incl.
   profile created via UI button, address-bar navigation, history back, fullscreen
   open/exit, 2-tab automation extract in Chromium.
8. **Known limitations**: native browser process is Chromium 159 (TUR arm64) driven over
   raw CDP; each page gets an isolated `BrowserContext`, identical fingerprints beyond
   UA/viewport are NOT emulated. Public SOCKS5 lists often dead (0/60 from this network —
   own proxies needed for distinct IPs), auth stub, rate-limit is in-memory single-process.
9. **Android compatibility**: dashboard is responsive and used from Android browser today;
   backend remote control needs the host reachable + `AUTOPILOT_TOKEN` (set env var, pass
   `?token=` on WS / `X-Autopilot-Token` header). Native APK remains spec-only.
10. **Start**: `cd backend && ./start.sh` (watchdog keeps it alive) or `npm start`
    (`HOST=0.0.0.0 PORT=8787 AUTOPILOT_TOKEN=secret node server.js` for LAN use).
11. **Dashboard URL**: http://localhost:8787 (on this device, server left running in background).
12. **Chromium-only engine + countdowns (final)**: every automation tab opens its target
    URL in the *real* Chromium (`web-fetch`/DDG fallback is gone). `web/app.js`
    (`ensureChromium`, `execStepChr`, `scheduleTab`) drives navigate/click/type/Enter/
    scroll/extract/reload through `POST /v1/chromium/*`. Each tab card and the main
    **Countdown Board** show (a) “Chromium opening in Ns” until the page exists, then
    (b) the next action label + seconds left (scroll / click / refresh / extract) from
    `t.nextLabel` / `t.nextAt`, refreshed every 500 ms by `updateCountdowns()`.
    `backend/chromium.js` caps open pages (`CHROMIUM_MAX_PAGES`, default 10), caches
    screenshots for 1.2 s, kills the whole process group on close, and reaps idle pages
    (15 min) / browsers (3 min) so phone RAM stays bounded.
