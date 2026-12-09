// Super Admin operations: integrations (switches, connection tests, write-only API key rotation), job monitoring with
// safe retries, database backups, global search and the plugin view. Secrets are never returned to any client: an
// API key can be replaced or removed, and only its last four characters are shown.
import { encrypt, decrypt } from './secrets.js';
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';

export const OPS_SCHEMA = `
CREATE TABLE IF NOT EXISTS integration_secrets (
  key TEXT PRIMARY KEY,
  value_enc TEXT NOT NULL,
  last4 TEXT NOT NULL,
  updated_by INTEGER,
  updated_email TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS integration_tests (
  integration TEXT PRIMARY KEY,
  ok INTEGER,
  message TEXT NOT NULL DEFAULT '',
  latency_ms INTEGER,
  tested_by TEXT NOT NULL DEFAULT '',
  tested_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY,
  file TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`;

// API keys the console may rotate. Each maps to the environment variable VSI already reads.
export const SECRET_KEYS = {
  PAGESPEED_API_KEY: 'PageSpeed Insights API key',
  CRUX_API_KEY: 'Chrome UX Report API key',
  ANTHROPIC_API_KEY: 'Anthropic API key',
  OPENAI_API_KEY: 'OpenAI API key',
  GEMINI_API_KEY: 'Google Gemini API key',
  SERPAPI_KEY: 'SerpApi key',
  DATAFORSEO_LOGIN: 'DataForSEO login',
  DATAFORSEO_PASSWORD: 'DataForSEO password',
  GOOGLE_CLIENT_ID: 'Google OAuth client ID',
  GOOGLE_CLIENT_SECRET: 'Google OAuth client secret',
};

// The integrations VSI really has: which module or setting switches each one, which keys it uses, and how to test it.
export const INTEGRATIONS = [
  { id: 'google_signin', label: 'Google sign-in', kind: 'Sign-in', keys: ['GOOGLE_CLIENT_ID'], switch: null, test: 'oauth' },
  { id: 'gsc', label: 'Google Search Console', kind: 'Google account (OAuth)', keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], switch: { module: 'gsc' }, test: 'oauth' },
  { id: 'ga4', label: 'Google Analytics', kind: 'Google account (OAuth)', keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], switch: { module: 'ga4' }, test: 'oauth' },
  { id: 'gbp', label: 'Google Business Profile', kind: 'Google account (OAuth)', keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], switch: { module: 'gbp' }, test: 'oauth' },
  { id: 'pagespeed', label: 'PageSpeed Insights', kind: 'API key', keys: ['PAGESPEED_API_KEY'], optionalKeys: true, switch: { module: 'pagespeed' }, test: 'pagespeed' },
  { id: 'crux', label: 'Chrome UX Report', kind: 'API key', keys: ['CRUX_API_KEY|PAGESPEED_API_KEY'], switch: { module: 'crux' }, test: 'crux' },
  { id: 'anthropic', label: 'Claude (Anthropic)', kind: 'AI provider', keys: ['ANTHROPIC_API_KEY'], switch: { engine: 'claude' }, test: 'anthropic' },
  { id: 'openai', label: 'ChatGPT (OpenAI)', kind: 'AI provider', keys: ['OPENAI_API_KEY'], switch: { engine: 'chatgpt' }, test: 'openai' },
  { id: 'gemini', label: 'Gemini (Google)', kind: 'AI provider', keys: ['GEMINI_API_KEY'], switch: { engine: 'gemini' }, test: 'gemini' },
  { id: 'serpapi', label: 'SerpApi (rank checks)', kind: 'Search API', keys: ['SERPAPI_KEY'], switch: null, test: 'serpapi' },
  { id: 'dataforseo', label: 'DataForSEO (keywords & backlinks)', kind: 'Search API', keys: ['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD'], switch: null, test: 'dataforseo' },
  { id: 'github', label: 'GitHub', kind: 'Per-website token', keys: [], switch: { module: 'github_fix' }, test: null },
  { id: 'bing', label: 'Bing Webmaster Tools', kind: 'Per-user API key', keys: [], switch: { module: 'bing' }, test: null },
  { id: 'indexnow', label: 'IndexNow', kind: 'Per-website key', keys: [], switch: { module: 'indexnow' }, test: null },
  { id: 'wordpress', label: 'WordPress', kind: 'Per-website Application Password', keys: [], switch: { module: 'wordpress' }, test: null },
  { id: 'shopify', label: 'Shopify', kind: 'Per-website Dev Dashboard app', keys: [], switch: { module: 'shopify' }, test: null },
];
const MODULE_OF = { gsc: ['gsc'], ga4: ['ga4'], gbp: ['gbp'], pagespeed: ['pagespeed'], crux: ['crux'], anthropic: ['ai_visibility', 'ai_prompts', 'content'], openai: ['ai_visibility'], gemini: ['ai_visibility', 'content'], serpapi: ['rank'], dataforseo: ['keywords', 'backlinks'], github: ['github_fix'], bing: ['bing'], indexnow: ['indexnow'], wordpress: ['wordpress'], shopify: ['shopify'] };

const today = () => new Date().toISOString().slice(0, 10);
const keySet = (spec) => spec.split('|').some((k) => !!process.env[k]);
const mask = (v) => (v ? `•••• ${String(v).slice(-4)}` : '');
const scrubAll = (s) => String(s || '').replace(/(sk-[\w-]{6,}|AIza[\w-]{10,}|key=[\w-]+|Bearer\s+[\w.-]+)/g, '[hidden]').slice(0, 300);

export function registerAdminOps({ add, adminRoute, db, HttpError, bad, hooks, MODULES, getSetting, can, opts = {} }) {
  db.exec(OPS_SCHEMA);
  const fetchFn = opts.adminFetch || globalThis.fetch;
  const label = (id) => MODULES.find((m) => m.id === id)?.label || id;

  // ---------- secrets: loaded into the running server's environment; originals kept so an override can be removed ----------
  const original = {};
  const applySecret = (key, value) => { if (!(key in original)) original[key] = process.env[key]; process.env[key] = value; };
  const dropSecret = (key) => { if (key in original) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; delete original[key]; } };
  for (const r of db.prepare('SELECT key, value_enc FROM integration_secrets').all()) {
    if (!(r.key in SECRET_KEYS)) continue;
    try { applySecret(r.key, decrypt(r.value_enc, opts.secretKey)); } catch { console.error(`[admin] could not decrypt stored ${r.key}; using the environment value`); }
  }
  const secretInfo = (key) => {
    const row = db.prepare('SELECT last4, updated_email, updated_at FROM integration_secrets WHERE key = ?').get(key);
    const val = process.env[key];
    return { key, label: SECRET_KEYS[key], source: row ? 'console' : val ? 'environment' : 'missing', masked: row ? `•••• ${row.last4}` : mask(val), updatedBy: row?.updated_email || null, updatedAt: row?.updated_at || null };
  };
  adminRoute('PUT', '/api/admin/secrets/:key', 'secrets.write', ({ user, params, body, log }) => {
    const key = params.key;
    if (!(key in SECRET_KEYS)) throw new HttpError(404, 'Unknown setting');
    const value = String(body.value || '').trim();
    if (value.length < 4 || value.length > 500 || /\s/.test(value)) throw bad('Paste the whole key: no spaces, at least 4 characters');
    db.prepare(`INSERT INTO integration_secrets (key, value_enc, last4, updated_by, updated_email, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, last4 = excluded.last4, updated_by = excluded.updated_by, updated_email = excluded.updated_email, updated_at = excluded.updated_at`)
      .run(key, encrypt(value, opts.secretKey), value.slice(-4), user.id, user.email, Date.now());
    applySecret(key, value);
    log.targetType = 'secret'; log.targetId = key; log.after = { replaced: true, last4: value.slice(-4) }; // never the value
    return { secret: secretInfo(key) };
  }, { action: 'secret.replace' });
  adminRoute('DELETE', '/api/admin/secrets/:key', 'secrets.write', ({ params, log }) => {
    const key = params.key;
    if (!(key in SECRET_KEYS)) throw new HttpError(404, 'Unknown setting');
    const r = db.prepare('DELETE FROM integration_secrets WHERE key = ?').run(key);
    dropSecret(key);
    log.targetType = 'secret'; log.targetId = key; log.after = { removedConsoleValue: !!r.changes };
    return { secret: secretInfo(key) };
  }, { action: 'secret.remove' });

  // ---------- connection tests (server-side; results are sanitised and never contain keys) ----------
  const timed = async (fn) => { const t = Date.now(); try { const r = await fn(); return { ...r, latencyMs: Date.now() - t }; } catch (e) { return { ok: false, message: e.name === 'TimeoutError' ? 'No answer within 20 seconds' : scrubAll(e.message), latencyMs: Date.now() - t }; } };
  const call = async (url, init = {}) => {
    const r = await fetchFn(url, { ...init, signal: AbortSignal.timeout(init.timeout || 20_000) });
    let body = null; try { body = await r.json(); } catch { /* not json */ }
    return { status: r.status, body };
  };
  const verdict = ({ status, body }, okMsg) => {
    if (status >= 200 && status < 300) return { ok: true, message: okMsg };
    const msg = body?.error?.message || body?.error || body?.message || `HTTP ${status}`;
    return { ok: false, message: `${status === 401 || status === 403 ? 'The key was refused' : status === 429 ? 'Rate limit or quota reached' : 'The service answered with an error'}: ${scrubAll(typeof msg === 'string' ? msg : JSON.stringify(msg))}` };
  };
  const TESTS = {
    oauth: async (it) => ({ ok: null, message: it.keys.every(keySet) ? 'Configured. Google sign-in connections can only be tested by a user signing in.' : `Not configured: set ${it.keys.join(' and ')}.` }),
    anthropic: async () => verdict(await call('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' } }), 'Connected: the key is accepted.'),
    openai: async () => verdict(await call('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` } }), 'Connected: the key is accepted.'),
    gemini: async () => verdict(await call('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY } }), 'Connected: the key is accepted.'),
    serpapi: async () => {
      const r = await call(`https://serpapi.com/account.json?api_key=${encodeURIComponent(process.env.SERPAPI_KEY)}`);
      const v = verdict(r, 'Connected.');
      if (v.ok && r.body?.total_searches_left != null) v.message = `Connected: ${r.body.total_searches_left} searches left this month.`;
      return v;
    },
    dataforseo: async () => {
      const auth = Buffer.from(`${process.env.DATAFORSEO_LOGIN}:${process.env.DATAFORSEO_PASSWORD}`).toString('base64');
      const r = await call('https://api.dataforseo.com/v3/appendix/user_data', { headers: { authorization: `Basic ${auth}` } });
      const v = verdict(r, 'Connected.');
      const money = r.body?.tasks?.[0]?.result?.[0]?.money?.balance;
      if (v.ok && money != null) v.message = `Connected: balance ${money} USD.`;
      return v;
    },
    pagespeed: async () => {
      const q = new URLSearchParams({ url: 'https://www.google.com/', strategy: 'mobile', category: 'PERFORMANCE' });
      if (process.env.PAGESPEED_API_KEY) q.set('key', process.env.PAGESPEED_API_KEY);
      const ref = process.env.PAGESPEED_REFERER || process.env.APP_URL || '';
      return verdict(await call(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { timeout: 90_000, ...(ref ? { headers: { referer: ref.replace(/\/?$/, '/') } } : {}) }),
        process.env.PAGESPEED_API_KEY ? 'Connected: the key is accepted.' : 'Connected without a key (small shared quota).');
    },
    crux: async () => {
      const key = process.env.CRUX_API_KEY || process.env.PAGESPEED_API_KEY;
      const r = await call(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origin: 'https://www.google.com' }) });
      return verdict(r, 'Connected: the key is accepted.');
    },
  };
  const lastTest = new Map();
  adminRoute('POST', '/api/admin/integrations/:id/test', 'integrations.write', async ({ user, params, log }) => {
    const it = INTEGRATIONS.find((x) => x.id === params.id);
    if (!it) throw new HttpError(404, 'Unknown integration');
    if (!it.test) throw bad(`${it.label} has no connection test. Each customer connects their own account.`);
    const prev = lastTest.get(it.id) || 0;
    if (Date.now() - prev < 60_000) throw new HttpError(429, 'Wait a minute between tests of the same integration');
    lastTest.set(it.id, Date.now());
    if (it.test !== 'oauth' && !it.optionalKeys && !it.keys.every(keySet)) throw bad(`${it.label} is not configured: add ${it.keys.map((k) => k.split('|')[0]).join(' and ')} first.`);
    const res = await timed(() => TESTS[it.test](it));
    db.prepare(`INSERT INTO integration_tests (integration, ok, message, latency_ms, tested_by, tested_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(integration) DO UPDATE SET ok = excluded.ok, message = excluded.message, latency_ms = excluded.latency_ms, tested_by = excluded.tested_by, tested_at = excluded.tested_at`)
      .run(it.id, res.ok == null ? null : res.ok ? 1 : 0, res.message, res.latencyMs, user.email, Date.now());
    log.targetType = 'integration'; log.targetId = it.id; log.after = { ok: res.ok, message: res.message };
    return { result: res };
  }, { action: 'integration.test' });

  // ---------- switches ----------
  const switchState = (it) => {
    if (!it.switch) return null;
    if (it.switch.module) return !db.prepare('SELECT 1 FROM module_settings WHERE module = ? AND enabled = 0').get(it.switch.module);
    return getSetting(db, 'ai_engines')[it.switch.engine] !== false;
  };
  adminRoute('PUT', '/api/admin/integrations/:id', 'integrations.write', ({ user, params, body, log }) => {
    const it = INTEGRATIONS.find((x) => x.id === params.id);
    if (!it) throw new HttpError(404, 'Unknown integration');
    if (!it.switch) throw bad(`${it.label} cannot be switched off on its own. Remove its key, or turn off the features that use it in Module control.`);
    const enabled = !!body.enabled;
    const reason = String(body.reason || '').trim();
    if (!enabled && reason.length < 3) throw bad('Give a short reason for this change');
    log.targetType = 'integration'; log.targetId = it.id; log.before = { enabled: switchState(it) }; log.after = { enabled }; log.reason = reason;
    const note = `${enabled ? 'Turned on' : 'Turned off'} ${it.label}${reason ? `: ${reason}` : ''}`;
    const out = it.switch.module
      ? hooks.publishChange('modules', (d) => { d.off = enabled ? d.off.filter((m) => m !== it.switch.module) : [...new Set([...d.off, it.switch.module])]; }, user, note)
      : hooks.publishChange('settings', (d) => { d.ai_engines = { ...d.ai_engines, [it.switch.engine]: enabled }; }, user, note);
    return { enabled, kind: it.switch.module ? 'modules' : 'settings', version: out.version, impact: out.impact };
  }, { action: 'integration.switch' });

  adminRoute('GET', '/api/admin/integrations', 'integrations.read', ({ role }) => {
    const cnt = (sql) => { try { return db.prepare(sql).get().n; } catch { return 0; } };
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    const use = (mods) => (mods?.length ? db.prepare(`SELECT COALESCE(SUM(requests),0) requests, COALESCE(SUM(errors),0) errors, MAX(last_ok_at) last_ok_at, MAX(last_error_at) last_error_at FROM usage_counters WHERE day >= ? AND module IN (${mods.map(() => '?').join(',')})`).get(since, ...mods) : null);
    const lastErr = (mods) => (mods?.length ? db.prepare(`SELECT last_error FROM usage_counters WHERE module IN (${mods.map(() => '?').join(',')}) AND last_error IS NOT NULL ORDER BY last_error_at DESC LIMIT 1`).get(...mods)?.last_error || null : null);
    const conn = {
      gsc: { connectedAccounts: cnt('SELECT COUNT(*) n FROM google_accounts'), linkedWebsites: cnt('SELECT COUNT(*) n FROM gsc_links') },
      ga4: { connectedAccounts: cnt('SELECT COUNT(*) n FROM google_accounts'), linkedWebsites: cnt('SELECT COUNT(*) n FROM ga4_links') },
      gbp: { connectedAccounts: cnt("SELECT COUNT(*) n FROM google_business_connections WHERE status = 'connected'"), linkedWebsites: cnt('SELECT COUNT(*) n FROM google_business_locations') },
      github: { linkedWebsites: cnt('SELECT COUNT(*) n FROM github_links') },
      bing: { connectedAccounts: cnt('SELECT COUNT(*) n FROM bing_keys') },
      indexnow: { linkedWebsites: cnt('SELECT COUNT(*) n FROM indexnow_keys') },
      wordpress: { linkedWebsites: cnt('SELECT COUNT(*) n FROM wordpress_links') },
      shopify: { linkedWebsites: cnt('SELECT COUNT(*) n FROM shopify_links') },
    };
    const tests = new Map(db.prepare('SELECT * FROM integration_tests').all().map((t) => [t.integration, t]));
    return {
      integrations: INTEGRATIONS.map((it) => {
        const configured = it.keys.length ? it.keys.every(keySet) : true;
        const t = tests.get(it.id);
        const u = use(MODULE_OF[it.id]);
        const enabled = switchState(it);
        const health = !configured ? (it.optionalKeys ? 'warning' : 'offline') : enabled === false ? 'pending' : t?.ok === 0 ? 'error' : u?.errors && u.errors / Math.max(1, u.requests) > 0.2 ? 'warning' : 'healthy';
        return {
          id: it.id, label: it.label, kind: it.kind, configured, optional: !!it.optionalKeys, switchable: !!it.switch, enabled, health,
          modules: (MODULE_OF[it.id] || []).map((m) => ({ id: m, label: label(m) })),
          keys: can(role, 'secrets.write') || can(role, 'integrations.read') ? it.keys.flatMap((spec) => spec.split('|')).filter((k, i, a) => a.indexOf(k) === i && k in SECRET_KEYS).map(secretInfo) : [],
          connections: conn[it.id] || null,
          usage7d: u, lastError: u?.errors ? scrubAll(lastErr(MODULE_OF[it.id])) : null,
          lastTest: t ? { ok: t.ok == null ? null : !!t.ok, message: t.message, latencyMs: t.latency_ms, by: t.tested_by, at: t.tested_at } : null,
          testable: !!it.test,
        };
      }),
      canChangeKeys: can(role, 'secrets.write'),
      note: 'API keys are stored encrypted on the server. They are never shown again after you save them, only their last four characters.',
    };
  });

  // ---------- jobs ----------
  const JOBS = {
    audit: {
      label: 'Site audits',
      sql: `SELECT a.id, a.status, a.error, a.created_at started_at, a.finished_at, a.score, a.pages_crawled, p.id project_id, p.domain, u.email user_email, u.id user_id
            FROM audits a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id`,
      status: { failed: "a.status = 'failed'", running: "a.status IN ('running','queued')", done: "a.status = 'done'" },
      q: '(lower(p.domain) LIKE ? OR lower(u.email) LIKE ?)', order: 'a.id', qn: 2,
      shape: (r) => ({ status: r.status === 'done' ? 'done' : r.status === 'failed' ? 'failed' : 'running', detail: r.status === 'done' ? `Health ${r.score}, ${r.pages_crawled} pages` : r.error || `${r.pages_crawled} pages so far`, retry: r.status === 'failed' }),
    },
    agent: {
      label: 'Agent tasks',
      sql: `SELECT r.id, r.status, r.error, r.created_at started_at, r.finished_at, r.task, r.title, p.domain, u.email user_email, u.id user_id
            FROM agent_runs r JOIN users u ON u.id = r.user_id LEFT JOIN projects p ON p.id = r.project_id`,
      status: { failed: "r.status IN ('failed','error')", running: "r.status = 'running'", done: "r.status IN ('done','success','completed')" },
      q: '(lower(COALESCE(p.domain,\'\')) LIKE ? OR lower(u.email) LIKE ? OR lower(r.task) LIKE ?)', order: 'r.id', qn: 3,
      shape: (r) => ({ status: /fail|error/.test(r.status) ? 'failed' : r.status === 'running' ? 'running' : 'done', detail: r.error || r.title || r.task }),
    },
    fix: {
      label: 'GitHub fixes',
      sql: `SELECT f.id, f.status, NULL error, f.created_at started_at, f.verified_at finished_at, f.pr_url, p.domain, u.email user_email, u.id user_id
            FROM fix_runs f JOIN projects p ON p.id = f.project_id JOIN users u ON u.id = p.user_id`,
      status: { failed: "f.status IN ('failed','error')", running: "f.status IN ('running','pending','open')", done: "f.status NOT IN ('failed','error','running','pending','open')" },
      q: '(lower(p.domain) LIKE ? OR lower(u.email) LIKE ?)', order: 'f.id', qn: 2,
      shape: (r) => ({ status: /fail|error/.test(r.status) ? 'failed' : /running|pending|open/.test(r.status) ? 'running' : 'done', detail: r.pr_url ? `Pull request: ${r.pr_url}` : r.status }),
    },
    ai: {
      label: 'AI visibility checks',
      sql: `SELECT c.id, CASE WHEN c.model = 'error' THEN 'failed' ELSE 'done' END status, CASE WHEN c.model = 'error' THEN c.answer END error, c.checked_at started_at, c.checked_at finished_at, c.engine, c.mentioned, a.prompt, p.domain, u.email user_email, u.id user_id
            FROM ai_checks c JOIN ai_prompts a ON a.id = c.prompt_id JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id`,
      status: { failed: "c.model = 'error'", running: '0', done: "c.model != 'error'" },
      q: '(lower(p.domain) LIKE ? OR lower(u.email) LIKE ? OR lower(a.prompt) LIKE ?)', order: 'c.id', qn: 3,
      shape: (r) => ({ status: r.status, detail: r.status === 'failed' ? scrubAll(r.error) : `${r.engine}: ${r.mentioned ? 'mentioned' : 'not mentioned'} for "${String(r.prompt).slice(0, 60)}"` }),
    },
    rank: {
      label: 'Rank checks',
      sql: `SELECT r.id, 'done' status, NULL error, r.checked_at started_at, r.checked_at finished_at, r.position, t.keyword, p.domain, u.email user_email, u.id user_id
            FROM rank_checks r JOIN tracked_keywords t ON t.id = r.tracked_id JOIN projects p ON p.id = t.project_id JOIN users u ON u.id = p.user_id`,
      status: { failed: '0', running: '0', done: '1' },
      q: '(lower(p.domain) LIKE ? OR lower(u.email) LIKE ? OR lower(t.keyword) LIKE ?)', order: 'r.id', qn: 3,
      shape: (r) => ({ status: 'done', detail: `"${r.keyword}": ${r.position != null ? `position ${r.position}` : 'not in the top results'}` }),
    },
    sitecheck: {
      label: 'Site checks',
      sql: `SELECT s.id, 'done' status, NULL error, s.created_at started_at, s.created_at finished_at, s.tool, s.target, p.domain, u.email user_email, u.id user_id
            FROM site_checks s JOIN projects p ON p.id = s.project_id JOIN users u ON u.id = p.user_id`,
      status: { failed: '0', running: '0', done: '1' },
      q: '(lower(p.domain) LIKE ? OR lower(u.email) LIKE ? OR lower(s.tool) LIKE ?)', order: 's.id', qn: 3,
      shape: (r) => ({ status: 'done', detail: `${{ observatory: 'Security headers', html: 'HTML check', wayback: 'Page history' }[r.tool] || r.tool}: ${r.target}` }),
    },
  };
  adminRoute('GET', '/api/admin/jobs', 'jobs.read', ({ url }) => {
    const type = JOBS[url.searchParams.get('type')] ? url.searchParams.get('type') : 'audit';
    const J = JOBS[type];
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 25));
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const st = J.status[url.searchParams.get('status')] || '1';
    const where = `WHERE ${J.q} AND (${st})`;
    const args = Array(J.qn).fill(q);
    const total = db.prepare(`SELECT COUNT(*) n FROM (${J.sql} ${where})`).get(...args).n;
    const rows = db.prepare(`${J.sql} ${where} ORDER BY ${J.order} DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const since = Date.now() - 7 * 86400_000;
    const summary = Object.fromEntries(Object.entries(JOBS).map(([k, x]) => {
      const tcol = k === 'audit' ? 'a.created_at' : k === 'agent' ? 'r.created_at' : k === 'fix' ? 'f.created_at' : k === 'ai' ? 'c.checked_at' : k === 'rank' ? 'r.checked_at' : 's.created_at';
      const n = (cond) => db.prepare(`SELECT COUNT(*) n FROM (${x.sql} WHERE ${tcol} >= ${since} AND (${cond}))`).get().n;
      return [k, { label: x.label, total7d: n('1'), failed7d: n(x.status.failed), running: n(x.status.running) }];
    }));
    return {
      type, total, summary,
      jobs: rows.map((r) => ({ id: r.id, type, domain: r.domain || null, projectId: r.project_id || null, userEmail: r.user_email, userId: r.user_id, startedAt: r.started_at, finishedAt: r.finished_at,
        durationMs: r.finished_at && r.started_at ? r.finished_at - r.started_at : null, ...J.shape(r) })),
    };
  });
  adminRoute('POST', '/api/admin/jobs/audit/:id/retry', 'jobs.retry', ({ params, log }) => {
    const a = db.prepare('SELECT a.*, p.domain, p.disabled FROM audits a JOIN projects p ON p.id = a.project_id WHERE a.id = ?').get(Number(params.id));
    if (!a) throw new HttpError(404, 'Audit not found');
    if (a.status !== 'failed') throw bad('Only failed audits can be retried');
    if (a.disabled) throw bad('This website is switched off. Switch it on before retrying.');
    if (!hooks.retryAudit) throw new HttpError(503, 'Retry is not available on this server');
    // The failed run is kept as it was; the retry is a new audit with the same settings.
    const newId = hooks.retryAudit(a.project_id, a.max_pages, `https://${a.domain}/`);
    log.targetType = 'audit'; log.targetId = a.id; log.after = { retriedAs: newId };
    return { auditId: newId };
  }, { action: 'job.retry' });

  // ---------- backups ----------
  const dbFile = () => { const m = db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main'); return m?.file || ''; };
  adminRoute('GET', '/api/admin/backups', 'backups.manage', () => ({
    backups: db.prepare('SELECT * FROM backups ORDER BY id DESC LIMIT 50').all().map((b) => ({ ...b, file: basename(b.file), exists: existsSync(b.file) })),
    keep: getSetting(db, 'backups').keep, inMemory: !dbFile(),
    note: 'Backups are kept on the server next to the database. They contain all customer data and are not downloadable from the console.',
  }), { audited: false });
  adminRoute('POST', '/api/admin/backups', 'backups.manage', ({ user, log }) => {
    const file = dbFile();
    if (!file) throw bad('This server runs on a temporary in-memory database, so there is nothing to back up.');
    const dir = join(dirname(file), 'backups');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const target = join(dir, `vsi-${stamp}.db`);
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    const size = statSync(target).size;
    db.prepare('INSERT INTO backups (file, size, created_by, created_at) VALUES (?,?,?,?)').run(target, size, user.email, Date.now());
    const keep = getSetting(db, 'backups').keep;
    for (const old of db.prepare('SELECT id, file FROM backups ORDER BY id DESC LIMIT -1 OFFSET ?').all(keep)) {
      try { if (existsSync(old.file)) unlinkSync(old.file); } catch { /* leave it */ }
      db.prepare('DELETE FROM backups WHERE id = ?').run(old.id);
    }
    log.targetType = 'backup'; log.targetId = basename(target); log.after = { size };
    return { file: basename(target), size };
  }, { action: 'backup.create' });

  // ---------- search ----------
  adminRoute('GET', '/api/admin/search', 'overview.read', ({ url, role }) => {
    const raw = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (raw.length < 2) return { users: [], clients: [], websites: [] };
    const q = `%${raw}%`;
    return {
      users: can(role, 'users.read') ? db.prepare('SELECT id, email, name, status FROM users WHERE lower(email) LIKE ? OR lower(name) LIKE ? ORDER BY email LIMIT 6').all(q, q) : [],
      clients: can(role, 'clients.read') ? db.prepare('SELECT id, name, status FROM clients WHERE lower(name) LIKE ? ORDER BY name LIMIT 6').all(q) : [],
      websites: can(role, 'projects.read') ? db.prepare('SELECT p.id, p.domain, p.name, u.email owner_email FROM projects p JOIN users u ON u.id = p.user_id WHERE lower(p.domain) LIKE ? OR lower(p.name) LIKE ? ORDER BY p.domain LIMIT 6').all(q, q) : [],
    };
  }, { audited: false });

  // ---------- plugins ----------
  const PLUGIN_DESC = {
    gsc: 'Brings each customer’s real Google clicks, impressions and positions into VSI.',
    ga4: 'Shows organic visits and engagement from the customer’s Google Analytics 4 property.',
    gbp: 'Reads the customer’s Google Business Profile: details, hours, reviews and insights.',
    bing: 'Imports clicks, impressions and queries from Bing Webmaster Tools with the customer’s own key.',
    indexnow: 'Notifies Bing and other engines when a page changes.',
    wordpress: 'Lets a customer fix SEO titles, meta descriptions and image alt text on their WordPress site, after approving each change, with undo.',
    shopify: 'Lets a customer fix SEO titles, meta descriptions and image alt text on their Shopify products and collections, after approving each change, with undo.',
    github_fix: 'Connects a GitHub repository so the agent can open pull requests that fix SEO issues.',
  };
  adminRoute('GET', '/api/admin/plugins', 'modules.read', () => {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    return {
      plugins: MODULES.filter((m) => m.group === 'Plugins').map((m) => {
        const u = db.prepare('SELECT COALESCE(SUM(requests),0) requests, COALESCE(SUM(errors),0) errors, COUNT(DISTINCT user_id) users, MAX(last_ok_at) last_ok_at FROM usage_counters WHERE module = ? AND day >= ?').get(m.id, since);
        const err = db.prepare('SELECT last_error, last_error_at FROM usage_counters WHERE module = ? AND last_error IS NOT NULL ORDER BY last_error_at DESC LIMIT 1').get(m.id);
        return {
          id: m.id, label: m.label, description: PLUGIN_DESC[m.id] || '',
          enabled: !db.prepare('SELECT 1 FROM module_settings WHERE module = ? AND enabled = 0').get(m.id),
          configured: (m.env || []).every(keySet), needs: (m.env || []).filter((e) => !keySet(e)).map((e) => e.split('|')[0]),
          usage7d: u, lastError: err ? { message: scrubAll(err.last_error), at: err.last_error_at } : null,
          clientOverrides: db.prepare('SELECT SUM(enabled = 0) off, SUM(enabled = 1) on_ FROM client_module_overrides WHERE module = ?').get(m.id),
          userOverrides: db.prepare('SELECT SUM(enabled = 0) off, SUM(enabled = 1) on_ FROM user_module_overrides WHERE module = ?').get(m.id),
        };
      }),
      note: 'Plugins are built into VSI. Switching one off hides it and makes the server refuse it; no code can be added or run from here.',
    };
  });

  return { INTEGRATIONS, secretInfo, today };
}
