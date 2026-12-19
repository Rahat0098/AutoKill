// SQLite layer (node:sqlite, built into Node >=22) — multi-profile QA schema.
// Browser engine is modular: this DB stores profiles/network/tests; the current
// engine is FetchEngine (web), PlaywrightEngine plugs in on a Linux/Windows host.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.AUTOPILOT_DB || path.join(__dirname, 'data', 'autopilot.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`);
db.exec(`
CREATE TABLE IF NOT EXISTS network_configs(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, proxy_type TEXT NOT NULL DEFAULT 'socks5',
  encrypted_credentials TEXT, endpoint_reference TEXT, enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS browser_profiles(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, browser_type TEXT NOT NULL DEFAULT 'web-fetch',
  storage_path TEXT, network_config_id TEXT REFERENCES network_configs(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'stopped', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON browser_profiles(status);
CREATE TABLE IF NOT EXISTS browser_sessions(
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES browser_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'started', started_at INTEGER NOT NULL, stopped_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_sessions_profile ON browser_sessions(profile_id);
CREATE TABLE IF NOT EXISTS browser_pages(
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES browser_profiles(id) ON DELETE CASCADE,
  page_reference TEXT, url TEXT, title TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_pages_profile ON browser_pages(profile_id);
CREATE TABLE IF NOT EXISTS qa_tests(
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES browser_profiles(id) ON DELETE CASCADE,
  test_name TEXT, target_url TEXT, status TEXT NOT NULL DEFAULT 'pending',
  started_at INTEGER, completed_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_tests_profile ON qa_tests(profile_id);
CREATE TABLE IF NOT EXISTS qa_test_results(
  id TEXT PRIMARY KEY, test_id TEXT NOT NULL REFERENCES qa_tests(id) ON DELETE CASCADE,
  result TEXT, error_message TEXT, execution_log TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_results_test ON qa_test_results(test_id);
`);

// --- credential encryption (AES-256-GCM; key from env or dev default) ---
const KEY = crypto.createHash('sha256').update(process.env.AUTOPILOT_SECRET || 'autopilot-dev-secret-change-me').digest();
function encryptCreds(plain) {
  if (!plain) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + enc.toString('base64');
}

// --- profiles ---
const now = () => Date.now();
function listProfiles() {
  return db.prepare(`SELECT p.*, n.name AS network_name, n.proxy_type, n.endpoint_reference, n.enabled AS network_enabled
    FROM browser_profiles p LEFT JOIN network_configs n ON n.id=p.network_config_id ORDER BY p.created_at`).all();
}
function getProfile(id) { return listProfiles().find(p => p.id === id) || null; }
function setProfileProxy(profileId, proxyRef) {
  // proxyRef like "user:pass@host:port" or "host:port" — credentials encrypted, endpoint = host:port only
  const m = String(proxyRef || '').match(/^(?:([^:@/]+)(?::([^@/]+))?@)?(.+)$/);
  const endpoint = m ? m[3] : proxyRef;
  const creds = m && m[1] ? `${m[1]}:${m[2] || ''}` : null;
  const ncId = 'nc_' + crypto.randomUUID();
  db.prepare(`INSERT INTO network_configs(id,name,proxy_type,encrypted_credentials,endpoint_reference,enabled,created_at)
    VALUES(?,?,?,?,?,1,?)`).run(ncId, 'Proxy for ' + profileId, 'socks5', encryptCreds(creds), endpoint, now());
  db.prepare(`UPDATE browser_profiles SET network_config_id=?, updated_at=? WHERE id=?`).run(ncId, now(), profileId);
  return endpoint;
}
function createProfile(name, proxyRef) {
  const id = 'prof_' + crypto.randomUUID();
  db.prepare(`INSERT INTO browser_profiles(id,name,browser_type,storage_path,status,created_at,updated_at)
    VALUES(?,?,?,?, 'stopped', ?,?)`).run(id, name, 'web-fetch', 'profiles/' + id, now(), now());
  if (proxyRef) setProfileProxy(id, proxyRef);
  return getProfile(id);
}
function updateProfile(id, patch) {
  const p = getProfile(id); if (!p) return null;
  if (patch.name) db.prepare(`UPDATE browser_profiles SET name=?, updated_at=? WHERE id=?`).run(patch.name, now(), id);
  if (patch.status) db.prepare(`UPDATE browser_profiles SET status=?, updated_at=? WHERE id=?`).run(patch.status, now(), id);
  if (patch.proxy !== undefined) setProfileProxy(id, patch.proxy);
  return getProfile(id);
}
function deleteProfile(id) {
  const p = getProfile(id); if (!p) return false;
  db.prepare(`DELETE FROM browser_profiles WHERE id=?`).run(id); // cascades sessions/pages/tests
  return true;
}
function profileEvent(id, status) {
  if (status === 'running') db.prepare(`INSERT INTO browser_sessions(id,profile_id,status,started_at) VALUES(?,?, 'started',?)`)
    .run('sess_' + crypto.randomUUID(), id, now());
  if (status === 'stopped') db.prepare(`UPDATE browser_sessions SET status='stopped', stopped_at=? WHERE profile_id=? AND stopped_at IS NULL`)
    .run(now(), id);
}
function recordPage(profileId, url, title) {
  db.prepare(`INSERT INTO browser_pages(id,profile_id,page_reference,url,title,created_at) VALUES(?,?,?,?,?,?)`)
    .run('page_' + crypto.randomUUID(), profileId, null, url, (title || '').slice(0, 200), now());
}
// --- QA tests ---
function createTest(profileId, name, url) {
  const id = 'test_' + crypto.randomUUID();
  db.prepare(`INSERT INTO qa_tests(id,profile_id,test_name,target_url,status) VALUES(?,?,?,?,'pending')`).run(id, profileId, name, url);
  return getTest(id);
}
function getTest(id) { return db.prepare(`SELECT * FROM qa_tests WHERE id=?`).get(id) || null; }
function listTests(profileId) {
  const rows = profileId ? db.prepare(`SELECT * FROM qa_tests WHERE profile_id=? ORDER BY started_at DESC`).all(profileId)
                         : db.prepare(`SELECT * FROM qa_tests ORDER BY started_at DESC`).all();
  return rows.map(t => ({ ...t, results: db.prepare(`SELECT * FROM qa_test_results WHERE test_id=? ORDER BY created_at DESC`).all(t.id) }));
}
function finishTest(id, status, result, errorMessage, logLines) {
  db.prepare(`UPDATE qa_tests SET status=?, completed_at=? WHERE id=?`).run(status, now(), id);
  db.prepare(`INSERT INTO qa_test_results(id,test_id,result,error_message,execution_log,created_at) VALUES(?,?,?,?,?,?)`)
    .run('res_' + crypto.randomUUID(), id, result || null, errorMessage || null, JSON.stringify(logLines), now());
}
function setTestRunning(id) { db.prepare(`UPDATE qa_tests SET status='running', started_at=? WHERE id=?`).run(now(), id); }
function deleteTest(id) { db.prepare(`DELETE FROM qa_tests WHERE id=?`).run(id); }

// seed a default profile (existing users' data maps here)
if (!db.prepare(`SELECT COUNT(*) c FROM browser_profiles`).get().c) createProfile('QA-Profile-01');

module.exports = { db, listProfiles, getProfile, createProfile, updateProfile, deleteProfile, profileEvent,
  recordPage, createTest, getTest, listTests, finishTest, setTestRunning, deleteTest, encryptCreds };
