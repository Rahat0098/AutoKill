// Local SOCKS5 server WITH username/password auth that really relays traffic.
// Test fixture for exercising the authenticated-proxy path end to end.
const net = require('net');
const fs = require('fs');
const USER = process.env.T_USER || 'tuser';
const PASS = process.env.T_PASS || 'tpass';
const PORT = +(process.env.T_PORT || 18099);
const LOG = process.env.T_LOG || '/data/user/0/ai.antigem/files/usr/tmp/opencode/auth_socks_real.log';
function log(s) { try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + s + '\n'); } catch {} }
const srv = net.createServer(c => {
  let stage = 0, buf = Buffer.alloc(0), pending = null;
  const cleanup = () => { try { c.destroy(); } catch {} try { pending && pending.destroy(); } catch {} };
  const onData = d => {
    buf = Buffer.concat([buf, d]);
    try {
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5) return cleanup();
        const n = buf[1]; if (buf.length < 2 + n) return;
        const methods = [...buf.subarray(2, 2 + n)]; buf = buf.subarray(2 + n);
        if (!methods.includes(2)) { c.end(Buffer.from([5, 0xff])); return; }
        c.write(Buffer.from([5, 2])); stage = 1; return;
      }
      if (stage === 1) {
        if (buf.length < 2) return;
        if (buf[0] !== 1) return cleanup();
        const ul = buf[1]; if (buf.length < 2 + ul + 1) return;
        const u = buf.subarray(2, 2 + ul).toString();
        const pl = buf[2 + ul]; if (buf.length < 3 + ul + pl) return;
        const p = buf.subarray(3 + ul, 3 + ul + pl).toString();
        buf = buf.subarray(3 + ul + pl);
        if (u === USER && p === PASS) { log('auth ok user=' + u); c.write(Buffer.from([1, 0])); stage = 2; }
        else { log('auth FAIL user=' + u); c.write(Buffer.from([1, 1])); c.end(); c.removeListener('data', onData); }
        return;
      }
      if (stage === 2) {
        if (buf.length < 5) return;
        if (buf[0] !== 5 || buf[1] !== 1) return cleanup();
        const atyp = buf[3]; let host, need, off;
        if (atyp === 1) { need = 4; off = 4; }
        else if (atyp === 3) { if (buf.length < 5) return; need = buf[4]; off = 5; }
        else if (atyp === 4) { need = 16; off = 4; }
        else return cleanup();
        if (buf.length < off + need + 2) return;
        if (atyp === 1) host = [...buf.subarray(off, off + 4)].join('.');
        else if (atyp === 3) host = buf.subarray(off, off + need).toString();
        else { const b = buf.subarray(off, off + 16); const parts = []; for (let i = 0; i < 16; i += 2) parts.push(b.readUInt16BE(i).toString(16)); host = parts.join(':'); }
        const port = buf.readUInt16BE(off + need);
        const rest = buf.subarray(off + need + 2);
        if (host === 'blocked-proxy.test' || host === 'ok-proxy.test') {
          // Simulated remote site reachable ONLY through this proxy: no
          // upstream connection, the fixture itself answers the HTTP request.
          c.removeListener('data', onData);
          log('connect ' + host + ':' + port + ' (fixture-http)');
          c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          const body = '<!doctype html><html><head><title>Proxy OK</title></head><body><h1>Proxy OK</h1><p>' + 'scrollable content through authenticated socks5 proxy. '.repeat(120) + '</p></body></html>';
          const resp = host === 'blocked-proxy.test'
            ? 'HTTP/1.1 403 Forbidden\r\nContent-Type: text/html\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'
            : 'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\nConnection: close\r\n\r\n' + body;
          const send = () => { try { c.write(resp); c.end(); } catch {} };
          if (rest.length) send(); else { c.once('data', send); c.resume(); }
          return;
        }
        stage = 3; c.pause(); c.removeListener('data', onData);
        log('connect ' + host + ':' + port);
        const up = pending = net.connect(port, host);
        const fail = code => { try { c.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])); } catch {} cleanup(); };
        up.setTimeout(20000, () => fail(6));
        up.on('error', () => fail(5));
        up.on('connect', () => {
          up.setTimeout(0);
          log('connected ' + host + ':' + port);
          c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          if (rest.length) up.write(rest);
          c.pipe(up); up.pipe(c); c.resume();
        });
        up.on('close', () => { try { c.end(); } catch {} });
        c.on('close', () => { try { up.destroy(); } catch {} });
      }
    } catch (e) { log('err ' + e.message); cleanup(); }
  };
  c.on('data', onData);
  c.on('error', () => {});
});
srv.listen(PORT, '127.0.0.1', () => log('auth socks real fixture on ' + PORT));
srv.on('error', e => { log('listen error ' + e.message); process.exit(1); });
