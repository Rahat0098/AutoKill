// SOCKS5 / HTTP proxy helpers: parsing (with credentials), probing
// (real handshake + real exit-IP check), and a local no-auth SOCKS5 relay
// for authenticated upstreams. Chromium's --proxy-server cannot reliably
// carry SOCKS5 credentials, so authenticated proxies are exposed to
// Chromium through a 127.0.0.1 relay that authenticates upstream itself.
const net = require('node:net');

function parseProxy(input) {
  if (!input) return null;
  if (typeof input === 'object') {
    const protocol = String(input.protocol || 'socks5').toLowerCase().startsWith('http') ? 'http' : 'socks5';
    const host = String(input.host || '').trim();
    const port = parseInt(input.port, 10) || 0;
    if (!host || !port) return null;
    return { protocol, host, port, username: input.username ? String(input.username) : '', password: input.password ? String(input.password) : '' };
  }
  let s = String(input).trim();
  if (!s) return null;
  let protocol = 'socks5';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      protocol = u.protocol.toLowerCase().startsWith('http') ? 'http' : 'socks5';
      return { protocol, host: u.hostname, port: parseInt(u.port, 10) || (protocol === 'http' ? 80 : 1080), username: decodeURIComponent(u.username || ''), password: decodeURIComponent(u.password || '') };
    } catch { return null; }
  }
  let username = '', password = '';
  const at = s.match(/^([^@\s]+)@(.+)$/);
  if (at) {
    const ci = at[1].indexOf(':');
    username = ci >= 0 ? at[1].slice(0, ci) : at[1];
    password = ci >= 0 ? at[1].slice(ci + 1) : '';
    s = at[2];
  } else {
    const parts = s.split(':');
    if (parts.length === 4 && /^\d+$/.test(parts[1])) {
      return { protocol, host: parts[0].trim(), port: +parts[1], username: parts[2], password: parts[3] };
    }
  }
  const hm = s.match(/^(.+):(\d+)$/);
  if (!hm) return null;
  return { protocol, host: hm[1].trim(), port: +hm[2], username, password };
}

function canonicalKey(p) {
  if (!p) return 'direct';
  const creds = p.username ? `${encodeURIComponent(p.username)}${p.password ? ':' + encodeURIComponent(p.password) : ''}@` : '';
  return `${p.protocol}://${creds}${p.host}:${p.port}`;
}
function describe(p) { // for logs/UI — never includes the password
  if (!p) return 'direct';
  return `${p.protocol}://${p.username ? p.username + '@' : ''}${p.host}:${p.port}`;
}

class BufReader {
  constructor(sock) {
    this.sock = sock; this.chunks = []; this.len = 0; this.waiters = [];
    sock.on('data', c => { this.chunks.push(c); this.len += c.length; this.pump(); });
    sock.on('error', e => this.fail(e));
    sock.on('close', () => this.fail(new Error('socket closed')));
  }
  fail(e) { this.err = e; const w = this.waiters.splice(0); w.forEach(x => x.rej(e)); }
  pump() {
    while (this.waiters.length) {
      const w = this.waiters[0];
      if (this.len < w.n) break;
      this.waiters.shift();
      if (w.peek) w.res(); else w.res(this.take(w.n));
    }
  }
  waitFor(n) { // resolve once >= n bytes are buffered, WITHOUT consuming them
    if (this.err) return Promise.reject(this.err);
    if (this.len >= n) return Promise.resolve();
    return new Promise((res, rej) => this.waiters.push({ n, res, rej, peek: true }));
  }
  take(n) {
    const out = Buffer.alloc(n); let off = 0;
    while (off < n) { const c = this.chunks[0]; const need = n - off; if (c.length <= need) { c.copy(out, off); off += c.length; this.chunks.shift(); } else { c.copy(out, off, 0, need); this.chunks[0] = c.subarray(need); off = need; } }
    this.len -= n; return out;
  }
  readExact(n) {
    if (this.err) return Promise.reject(this.err);
    if (this.len >= n) return Promise.resolve(this.take(n));
    return new Promise((res, rej) => this.waiters.push({ n, res, rej }));
  }
  async readUntil(sep, max = 16384) {
    const target = Buffer.from(sep);
    for (;;) {
      const buf = Buffer.concat(this.chunks);
      const idx = buf.indexOf(target);
      if (idx >= 0) { const head = buf.subarray(0, idx + target.length); const rest = buf.subarray(idx + target.length); this.chunks = rest.length ? [Buffer.from(rest)] : []; this.len = rest.length; return head; }
      if (buf.length > max) throw new Error('header too large');
      await this.waitFor(buf.length + 1);
    }
  }
  remainder() { const b = Buffer.concat(this.chunks); this.chunks = []; this.len = 0; return b; }
  pause() { try { this.sock.pause(); } catch {} }
  resume() { try { this.sock.resume(); } catch {} }
}

function connectTcp(host, port, timeoutMs) {
  return new Promise((res, rej) => {
    const sock = net.connect({ host, port });
    const t = setTimeout(() => { sock.destroy(); rej(new Error('connect timeout')); }, timeoutMs);
    sock.once('connect', () => { clearTimeout(t); res(sock); });
    sock.once('error', e => { clearTimeout(t); rej(e); });
  });
}
function isIPv4(h) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(h); }

async function socks5Connect(p, targetHost, targetPort, timeoutMs = 8000) {
  const sock = await connectTcp(p.host, p.port, timeoutMs);
  // Bound the handshake (connectTcp only bounds TCP connect; a silent proxy must not hang forever)
  sock.setTimeout(timeoutMs, () => sock.destroy(new Error('proxy handshake timeout')));
  const rd = new BufReader(sock);
  const methods = p.username ? [0x00, 0x02] : [0x00];
  sock.write(Buffer.from([0x05, methods.length, ...methods]));
  const greet = await rd.readExact(2);
  if (greet[0] !== 0x05) throw new Error('not a SOCKS5 proxy');
  if (greet[1] === 0x02) {
    const u = Buffer.from(p.username), pw = Buffer.from(p.password || '');
    sock.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([pw.length]), pw]));
    const auth = await rd.readExact(2);
    if (auth[1] !== 0x00) throw new Error('proxy authentication failed');
  } else if (greet[1] !== 0x00) throw new Error('proxy requires auth method we do not have');
  let req;
  if (isIPv4(targetHost)) {
    const ip = targetHost.split('.').map(Number);
    req = Buffer.from([0x05, 0x01, 0x00, 0x01, ...ip, (targetPort >> 8) & 255, targetPort & 255]);
  } else {
    const h = Buffer.from(targetHost);
    req = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, h.length]), h, Buffer.from([(targetPort >> 8) & 255, targetPort & 255])]);
  }
  sock.write(req);
  const rep = await rd.readExact(2);
  if (rep[1] !== 0x00) throw new Error('proxy CONNECT failed (code ' + rep[1] + ')');
  const atyp = (await rd.readExact(1))[0];
  if (atyp === 0x01) await rd.readExact(4);
  else if (atyp === 0x03) { const l = (await rd.readExact(1))[0]; await rd.readExact(l); }
  else if (atyp === 0x04) await rd.readExact(16);
  await rd.readExact(2);
  sock.setTimeout(0); // handshake done: no idle timeout on the tunnel
  const rest = rd.remainder();
  if (rest.length) sock.unshift(rest);
  sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
  return sock;
}

async function httpProxyConnect(p, targetHost, targetPort, timeoutMs = 8000) {
  const sock = await connectTcp(p.host, p.port, timeoutMs);
  sock.setTimeout(timeoutMs, () => sock.destroy(new Error('proxy handshake timeout')));
  const rd = new BufReader(sock);
  let head = `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n`;
  if (p.username) head += `Proxy-Authorization: Basic ${Buffer.from(`${p.username}:${p.password || ''}`).toString('base64')}\r\n`;
  head += '\r\n';
  sock.write(head);
  const resp = (await rd.readUntil('\r\n\r\n')).toString('latin1');
  if (!/^HTTP\/1\.[01] 200/.test(resp)) throw new Error('HTTP proxy CONNECT failed: ' + resp.split('\r\n')[0]);
  sock.setTimeout(0);
  const rest = rd.remainder();
  if (rest.length) sock.unshift(rest);
  sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
  return sock;
}

async function geoLookup(ip) {
  try {
    const r = await fetch('http://ip-api.com/json/' + encodeURIComponent(ip) + '?fields=countryCode,timezone', { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    return { country: (j.countryCode || '').toUpperCase() || null, tz: j.timezone || null };
  } catch { return { country: null, tz: null }; }
}
async function probeProxy(p, timeoutMs = 9000) {
  const t0 = Date.now();
  const pp = parseProxy(p);
  if (!pp) return { ok: false, error: 'invalid proxy format' };
  let sock = null;
  try {
    sock = pp.protocol === 'http'
      ? await httpProxyConnect(pp, 'api.ipify.org', 80, timeoutMs)
      : await socks5Connect(pp, 'api.ipify.org', 80, timeoutMs);
    const body = await new Promise((resolve, reject) => {
      let data = '';
      const t = setTimeout(() => reject(new Error('read timeout')), timeoutMs);
      sock.on('data', c => { data += c.toString('utf8'); if (data.length > 8192) { clearTimeout(t); resolve(data); } });
      sock.on('end', () => { clearTimeout(t); resolve(data); });
      sock.on('error', e => { clearTimeout(t); reject(e); });
      sock.write('GET / HTTP/1.0\r\nHost: api.ipify.org\r\nUser-Agent: AutoPilot/3.1\r\n\r\n');
    });
    const payload = body.slice(body.indexOf('\r\n\r\n') + 4);
    const ip = (payload.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/) || [])[0] || null;
    if (!ip) return { ok: false, latencyMs: Date.now() - t0, error: 'no exit IP in response' };
    const geo = await geoLookup(ip); // country + timezone of the exit IP (direct, best effort)
    return { ok: true, ip, latencyMs: Date.now() - t0, ...geo };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - t0, error: String((e && e.message) || e) };
  } finally { try { sock && sock.destroy(); } catch {} }
}

// Local no-auth SOCKS5 relay -> authenticated upstream. Chromium talks to
// the relay (no credentials needed); the relay authenticates upstream.
async function startAuthRelay(p, timeoutMs = 15000) {
  const open = new Set();
  const server = net.createServer(client => {
    open.add(client);
    (async () => {
      const rd = new BufReader(client);
      const g = await rd.readExact(2);
      if (g[0] !== 0x05) throw new Error('bad greeting');
      if (g[1] > 0) await rd.readExact(g[1]);
      client.write(Buffer.from([0x05, 0x00]));
      const req = await rd.readExact(4);
      let host;
      const atyp = req[3];
      if (atyp === 0x01) { const b = await rd.readExact(4); host = [...b].join('.'); }
      else if (atyp === 0x03) { const l = (await rd.readExact(1))[0]; host = (await rd.readExact(l)).toString('utf8'); }
      else if (atyp === 0x04) { const b = await rd.readExact(16); host = [...b].join(':'); }
      else throw new Error('bad atyp');
      const portB = await rd.readExact(2);
      const port = (portB[0] << 8) | portB[1];
      if (req[1] !== 0x01) { client.write(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0])); client.end(); return; }
      const upstream = p.protocol === 'http'
        ? await httpProxyConnect(p, host, port, timeoutMs)
        : await socks5Connect(p, host, port, timeoutMs);
      open.add(upstream);
      client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
      const rest = rd.remainder();
      if (rest.length) upstream.write(rest);
      rd.pause();
      client.pipe(upstream); upstream.pipe(client);
      const done = () => { try { client.destroy(); } catch {} try { upstream.destroy(); } catch {} };
      client.on('error', done); upstream.on('error', done);
      client.on('close', () => open.delete(client));
      upstream.on('close', () => open.delete(upstream));
    })().catch(() => { try { client.destroy(); } catch {} });
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
  return {
    port: server.address().port,
    close() { for (const s of open) { try { s.destroy(); } catch {} } try { server.close(); } catch {} },
  };
}

module.exports = { parseProxy, canonicalKey, describe, probeProxy, startAuthRelay, socks5Connect, httpProxyConnect };
