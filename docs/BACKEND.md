# Backend — original vs clone

## Original (no custom REST backend)
The original app has **no first-party REST API** (no Retrofit/Ktor; raw OkHttp3 + kotlinx.serialization).
Its only own-backend call is Firebase:

| Call | Purpose |
|---|---|
| `GET https://<project>-default-rtdb.firebaseio.com/app_control.json[?auth=<Firebase ID token>]` | Kill-switch / min-version gate after sign-in. Client reads keys `enabled, active, disabled, kill, minVersionCode, message`; fallbacks “Update required: this version is retired.” / “Application disabled by administrator.” |
| Firebase Auth SDK (identitytoolkit/securetoken) | Google sign-in (Credential Manager → Play Services → browser fallback), token refresh/revoke |

Anti-tamper gate in the original checks signature, debuggable build, Firebase config integrity and
runtime instrumentation (Frida/debugger strings) before trusting that URL — a re-signed clone build
must remove/replace this gate (ours does not include it).

Everything else is third-party, fetched directly by the client (clone may keep this or mirror server-side):

| Source | Use |
|---|---|
| `GET https://api.black.riseup.net/3/config/eip-service.json`, `/3/cert`, `https://api.black.riseup.net/ca.crt` | Riseup EIP gateways; client builds inline `.ovpn` (AES-256-GCM, SHA512, `redirect-gateway def1`, DNS 1.1.1.1/8.8.8.8) |
| `GET http(s)://www.vpngate.net/api/iphone/` | VPNGate free OpenVPN list |
| `POST https://api.cloudflareclient.com/v0a4018/reg` body `{key,install_id,fcm_token,tos,model,serial_number,locale:"en_US",type:"Android"}`, headers `User-Agent: okhttp/3.12.1`, `CF-Client-Version: a-6.30-4018` | WARP device registration → `WarpAccount{id,token,publicKey,privateKey,peerPublicKey,addressV4,addressV6,defaultEndpointV4}` (pref `warp_account_json`), endpoints `engage.cloudflareclient.com` (+ fallbacks 162.159.192.2/.6, 193.1/.5) |
| SOCKS5 lists: proxyscrape `api.proxyscrape.com/v2/?…protocol=socks5…`, geonode `proxylist.geonode.com/api/proxy-list?…protocols=socks5`, proxifly jsdelivr `data.json`, monosans `raw.githubusercontent…/socks5.txt`, vakhov `fresh-proxy-list/socks5.txt` | Cached to Room `cached_proxies`; dialed locally by hev-socks5-tunnel, never by the app backend |
| Probes: `https://1.1.1.1/cdn-cgi/trace` (parse `ip=`,`loc=`), `generate_204`, `HEAD example.com` | Egress-IP/tunnel verification |
| Directory cache file `openvpn_directory_v1.json` = `DirectorySnapshot{updatedAt, gateways:[CachedGatewayJson{id,host,ip,port,proto,country,city,source,username,password,ovpnConfig,latencyMs,lastChecked,isAlive,score,failureCount}]}` | `OpenVpnDirectoryProvider.refreshDirectory/fetchVpnGateGateways/buildRiseupOvpnProfile/probeReachability/stratifyByCountry` |
| Shizuku download link `github.com/RikkaApps/Shizuku/releases/download/v13.6.0/…apk` | In-app “Get Shizuku” (browser intent, not an update checker) |

Network security config: cleartext permitted, system CAs only, no certificate pinning. No ads/analytics SDK.

## Clone backend (`../backend/server.js`, zero-dependency Node)
Drop-in shapes replacing Firebase:

- `GET /app_control.json?auth=` → `{enabled,active,kill,minVersionCode:1,message}` (`401` for `auth=invalid`); `PUT` updates it
- `POST /v1/auth/google {idToken|email,name}` → `{token,user{uid,email,name,photoUrl}}` — **dev stub, verify tokens properly in production**
- `GET /v1/vpn/openvpn-directory?country=` → `{updatedAt,gateways:[CachedGatewayJson…]}` (seeded sample gateways; swap in live Riseup/VPNGate fetchers)
- `GET /v1/proxies/socks5?country=` → `[{host,port,country,protocol:"SOCKS5",latencyMs,isAlive,lastChecked,failureCount}]`
- `POST /v1/vpn/warp/register` → mock `WarpAccount` with a real generated X25519 keypair (sample peer key — real flow stores Cloudflare's peer)
- `GET /v1/health` → `{ok,ip,loc,time}`; `GET/POST /v1/sessions`, `GET/POST /v1/schedules` (JSON-file store in `backend/data/store.json`)
- Serves the web clone statically at `/`

Run: `cd backend && npm start` → http://localhost:8787 · Test: `npm test` (11 assertions).
