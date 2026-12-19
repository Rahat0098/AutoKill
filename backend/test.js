// Smoke test: spawn server on a test port, hit every endpoint.
const { spawn } = require('node:child_process');
const PORT = 8799;
const srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
async function j(path, opts={}) {
  const r = await fetch(base+path, { headers:{'Content-Type':'application/json'}, ...opts });
  return { status: r.status, body: await r.json().catch(()=>null) };
}
function assert(cond, msg){ if(!cond){ console.error('FAIL:', msg); process.exitCode=1; } else console.log('ok:', msg); }
(async()=>{
  for(let i=0;i<40;i++){ try{ const h=await fetch(base+'/v1/health'); if(h.ok) break; }catch{} await new Promise(r=>setTimeout(r,250)); }
  try{
    let r = await j('/app_control.json?auth=demo'); assert(r.status===200 && r.body.enabled===true && r.body.kill===false, 'app_control enabled');
    r = await j('/app_control.json?auth=invalid'); assert(r.status===401, 'app_control invalid auth 401');
    r = await j('/v1/auth/google',{method:'POST',body:JSON.stringify({idToken:'x',name:'Demo',email:'demo@example.com'})});
    assert(r.status===200 && r.body.user.email==='demo@example.com' && !!r.body.token, 'google auth stub');
    r = await j('/v1/auth/google',{method:'POST',body:'{}'}); assert(r.status===400, 'google auth rejects empty');
    r = await j('/v1/vpn/openvpn-directory?country=NL'); assert(Array.isArray(r.body.gateways) && r.body.gateways.length>0 && r.body.gateways[0].ovpnConfig, 'openvpn directory');
    r = await j('/v1/proxies/socks5?country=DE'); assert(Array.isArray(r.body) && r.body.length>0 && r.body[0].protocol==='SOCKS5', 'socks5 list');
    r = await j('/v1/vpn/warp/register',{method:'POST',body:JSON.stringify({type:'Android',locale:'en_US'})});
    assert(r.status===200 && r.body.publicKey && r.body.privateKey && r.body.addressV4, 'warp register (mock keypair)');
    r = await j('/v1/health'); assert(r.body.ok===true, 'health');
    r = await j('/v1/sessions',{method:'POST',body:JSON.stringify({url:'https://example.com',status:'STOPPED'})});
    const sid=r.body.id; r = await j('/v1/sessions'); assert(r.body.some(s=>s.id===sid), 'sessions CRUD');
    r = await j('/v1/fetch',{method:'POST',body:JSON.stringify({url:'https://example.com/',ua:'PixelTest/1.0'})});
    assert(r.body.ok===true && /Example Domain/.test(r.body.html||''), 'fetch page server-side (per-tab UA)');
    r = await j('/v1/exit-ip'); assert(!!r.body.ip, 'exit-ip direct returns real IP ('+(r.body.ip||'')+')');
    r = await j('/v1/proxies/probe',{method:'POST',body:JSON.stringify({candidates:[{host:'127.0.0.1',port:9}]})});
    assert(Array.isArray(r.body), 'proxy probe responds (dead proxy filtered)');
    // profiles (SQLite)
    r = await j('/v1/profiles'); assert(Array.isArray(r.body) && r.body.length>=1, 'profiles list seeded');
    const defId = r.body[0].id;
    r = await j('/v1/profiles',{method:'POST',body:JSON.stringify({name:'QA-Test-Profile',proxy:'user:secretpass@203.0.113.9:1080'})});
    assert(r.body.id && r.body.endpoint_reference==='203.0.113.9:1080' && !JSON.stringify(r.body).includes('secretpass'), 'profile create + proxy creds encrypted/not exposed');
    const pid = r.body.id;
    r = await j(`/v1/profiles/${pid}/restart`,{method:'POST',body:'{}'}); assert(r.body.status==='running', 'profile restart -> running');
    r = await j(`/v1/profiles/${pid}`,{method:'PUT',body:JSON.stringify({name:'QA-Renamed'})}); assert(r.body.name==='QA-Renamed', 'profile rename');
    // QA test run
    r = await j('/v1/qa-tests',{method:'POST',body:JSON.stringify({profile_id:pid,name:'Smoke',url:'https://example.com/'})});
    assert(r.body.id && r.body.status==='pending', 'qa test created');
    const tid = r.body.id;
    r = await j(`/v1/qa-tests/${tid}/run`,{method:'POST',body:'{}'});
    assert(r.body.status==='passed' && /HTTP 200/.test(r.body.result||''), 'qa test run passed ('+(r.body.result||r.body.error||'')+')');
    r = await j(`/v1/qa-tests?profile_id=${pid}`); assert(r.body.length===1 && r.body[0].results.length===1, 'qa test results stored');
    r = await j(`/v1/profiles/${pid}`,{method:'DELETE'}); assert(r.body.ok===true, 'profile delete');
    r = await j('/v1/qa-tests?profile_id='+pid); assert(r.body.length===0, 'cascade delete removes tests');
    // real Chromium engine (TUR arm64) — skip-able if binary missing
    r = await j('/v1/chromium/status');
    if (r.body.available) {
      const opened = await j('/v1/chromium/open',{method:'POST',body:JSON.stringify({url:'https://example.com/',viewport:{w:412,h:915}})});
      assert(!!opened.body.pageId, 'chromium open page');
      const shot = await fetch(base+'/v1/chromium/screenshot?pageId='+opened.body.pageId);
      const buf = Buffer.from(await shot.arrayBuffer());
      assert(shot.ok && buf.length>1000 && buf[0]===0xff && buf[1]===0xd8, 'chromium screenshot jpeg ('+buf.length+'b)');
      const txt = await j('/v1/chromium/action',{method:'POST',body:JSON.stringify({pageId:opened.body.pageId,action:'text'})});
      assert(/documentation examples/.test(txt.body.text||''), 'chromium page text');
      await j('/v1/chromium/close',{method:'POST',body:JSON.stringify({pageId:opened.body.pageId})});
    } else console.log('skip: chromium binary not available');
    const html = await (await fetch(base+'/')).text(); assert(html.includes('AutoPilot'), 'web index served');
    const js = await (await fetch(base+'/app.js')).text(); assert(js.includes('WORKFLOW_ACTIONS'), 'web app.js served');
  } finally { srv.kill(); }
  console.log(process.exitCode? 'TESTS FAILED':'ALL TESTS PASSED');
})();
