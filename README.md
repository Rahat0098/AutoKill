# AutoPilot 3.1.0 — clean-room clone

Reimplementation (from REA + JADX recon evidence, **no original code copied**) of the
`com.autowork.pro` AutoPilot app: multi-tab WebView automation sessions + schedules/workflows,
with a VPN/proxy subsystem (OpenVPN directory, SOCKS5 relays, Cloudflare WARP, custom WireGuard),
Google sign-in, and a Firebase-style kill-switch.

## Layout
| Path | What |
|---|---|
| `web/` | Working clone UI + workflow (vanilla HTML/CSS/JS, localStorage). Splash → onboarding gate → login → Home / Sessions (+editor, workflow steps, Live Monitor with Countdown Board, Tab Detail) / Schedules / VPN / Profile. Real Chromium automation engine + VPN state machine. |
| `backend/` | Zero-dependency Node replacement backend (Firebase `app_control.json`, auth stub, OpenVPN directory, SOCKS5 list, WARP-register mock, sessions/schedules store) + static web serving. |
| `docs/RECON-SUMMARY.md` | Recon evidence: identity, architecture, Room schema, workflow, JS-in-WebView finding |
| `docs/BACKEND.md` | Original endpoints vs clone endpoints, contracts |
| `docs/NATIVE-PORT.md` | Faithful Kotlin/Compose port spec (why it isn't built on Termux, build recipe) |
| `recon/jadx-src/` | Local JADX decompile reference (52 MB, **not part of the clone**, git-ignored) |

## Run it
```bash
cd backend && ./start.sh       # http://localhost:8787 — watchdog restarts on crash
cd backend && npm start        # same, without watchdog
cd backend && npm test         # 24 assertions (API + real Chromium)
cd backend && node test-e2e.mjs  # jsdom UI E2E against the running backend
```
Chromium binary: `pkg install tur-repo x11-repo chromium` (159 arm64 at
`$PREFIX/bin/chromium-browser`, override with `CHROMIUM_PATH`). On this Termux device:
`./start.sh` then open `http://localhost:8787` in the phone browser.

## Honest scope
- ✅ UI, workflow, data model, backend contracts — implemented & tested (web + Node)
- ✅ **Real Chromium is the only engine (no DDG / no fetch fallback)**: each tab opens its
  target URL in a real Chromium 159 process over raw CDP, in its own isolated
  `BrowserContext` (cookies/storage/cache/permissions). Workflow actions (navigate, click,
  type, Enter, scroll, dismiss popups, auto-click, extract text, run JS, refresh) are
  executed inside that real page. Live view is a real screenshot; tap = click, type box =
  keystrokes. Each tab gets its **own device profile** (Pixel 7 → Galaxy S24 → Nothing
  Phone (2) → iPhone 15 Pro → Xiaomi 14 → OnePlus 12 → Walton NexG N73 → Pixel 8; desktops
  in DESKTOP mode): UA + viewport emulated in Chromium.
- ✅ **Live countdowns**: every tab shows “Chromium opening in Ns” (10 s cold / 3 s warm)
  until the page exists, then the next scheduled action (“Scroll down in 5s”, “Click in
  8s”, “Refresh page in 12s”). The **Countdown Board** in Live Monitor lists all tabs and
  their countdowns in one place, updated every 500 ms.
- ✅ **Per-tab distinct exit IP when a working SOCKS5 proxy is assigned**: live public lists
  are fetched and *probed* (`/v1/proxies/live`, `/v1/proxies/probe`, `/v1/exit-ip` via
  Cloudflare trace); verified proxies are assigned one per tab and the real exit IP is shown
  per tab. Your own proxies (VPN → Engine → “Your own SOCKS5 proxies”, `ip:port` per line)
  are probed first. **Evidence/limit:** on the recon device's network, 60/60 public-list
  candidates tested dead (likely outbound SOCKS blocked/stale lists), so tabs honestly fall
  back to the local IP (same for all) and say so — distinct IPs need reachable proxies
  (yours, or a network that allows them). A browser cannot give 10 tabs 10 IPs by itself.
- ✅ Recon: architecture / backend / workflow fully documented (4 REA agents + local JADX)
- ⚠️ Real Android `VpnService` tunnels, *native* WebView JS injection, Shizuku/root shell
  commands, WorkManager/boot recovery — **native-only, spec'd in `docs/NATIVE-PORT.md`**,
  not buildable on this arm64 host (no Android SDK; Google build-tools are x86_64).
  Browser-level spoofing covers UA/viewport/platform/languages — not GPU/canvas/WebRTC
  fingerprints. Auth is a dev stub — verify Google ID tokens before production.

## Tools installed for this work (Termux)
`pkg install openjdk-21 jadx tur-repo x11-repo chromium` — Chromium 159 arm64 runs the real
engine; JADX 1.5.7 CLI decompiles fine on arm64 even though REA's
built-in JADX provider is `unsupported_host` here. Node 26 + pnpm were already present.
