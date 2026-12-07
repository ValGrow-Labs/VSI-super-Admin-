import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { buildRoutes } from '../routes.js';
import { createServer } from '../server.js';
import { moduleForPath, MODULES } from '../admin.js';

process.env.ADMIN_EMAILS = 'owner@vsi.test';
let server, base, db, lastPrompt = '';
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  server = createServer({ db, routes: buildRoutes(db, { llm: async (prompt) => { lastPrompt = prompt; return '# Title\nMeta description: x\n\nBody text.'; } }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [who, email] of [['owner', 'owner@vsi.test'], ['admin', 'admin@vsi.test'], ['client', 'client@vsi.test'], ['other', 'other@vsi.test']]) {
    const r = await api('POST', '/api/auth/signup', { email, password: 'password123' }, who);
    assert.equal(r.status, 200);
  }
});
after(() => { server.close(); delete process.env.ADMIN_EMAILS; });

async function api(method, path, body, who = 'client') {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(cookies[who] ? { cookie: cookies[who] } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookies[who] = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const idOf = (email) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;

test('module registry maps real API paths', () => {
  assert.equal(moduleForPath('/api/projects/3/pagespeed'), 'pagespeed');
  assert.equal(moduleForPath('/api/projects/3/checks/observatory'), 'security');
  assert.equal(moduleForPath('/api/projects/3/ai'), 'ai_visibility');
  assert.equal(moduleForPath('/api/projects/3/audits'), 'audit');
  assert.equal(moduleForPath('/api/keywords/ai-prompts'), 'ai_prompts');
  assert.equal(moduleForPath('/api/keywords/saved'), 'keywords');
  assert.equal(moduleForPath('/api/projects/3'), null);
  assert.equal(moduleForPath('/api/me'), null);
  assert.equal(new Set(MODULES.map((m) => m.id)).size, MODULES.length);
});

test('ordinary clients cannot reach any admin route', async () => {
  for (const [m, p] of [['GET', '/api/admin/overview'], ['GET', '/api/admin/users'], ['PUT', '/api/admin/modules/pagespeed'], ['GET', '/api/admin/audit-log'], ['POST', '/api/admin/users/1/role']]) {
    const r = await api(m, p, m === 'GET' ? undefined : { enabled: false, role: 'super_admin', reason: 'x x x' });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  assert.equal((await api('GET', '/api/admin/overview', undefined, 'nobody')).status, 401);
});

test('super admin (ADMIN_EMAILS) sees real overview data; no fake revenue', async () => {
  const r = await api('GET', '/api/admin/overview', undefined, 'owner');
  assert.equal(r.status, 200);
  assert.equal(r.data.totals.users, 4);
  assert.equal(r.data.billing.enabled, false);
  const me = await api('GET', '/api/admin/me', undefined, 'owner');
  assert.equal(me.data.user.role, 'super_admin');
});

test('role grants: only super admin; no self-promotion; admin cannot touch peers', async () => {
  const adminId = idOf('admin@vsi.test');
  assert.equal((await api('POST', `/api/admin/users/${adminId}/role`, { role: 'admin' }, 'owner')).status, 400); // reason required
  assert.equal((await api('POST', `/api/admin/users/${adminId}/role`, { role: 'admin', reason: 'operations lead' }, 'owner')).status, 200);
  // admin cannot grant roles (roles.grant is super-admin only), not even to themselves
  assert.equal((await api('POST', `/api/admin/users/${adminId}/role`, { role: 'super_admin', reason: 'please' }, 'admin')).status, 403);
  assert.equal((await api('POST', `/api/admin/users/${idOf('client@vsi.test')}/role`, { role: 'admin', reason: 'help' }, 'admin')).status, 403);
  // admin cannot suspend the bootstrap super admin
  assert.equal((await api('POST', `/api/admin/users/${idOf('owner@vsi.test')}/status`, { status: 'suspended', reason: 'nope' }, 'admin')).status, 403);
  // admin can read users
  assert.equal((await api('GET', '/api/admin/users?q=client', undefined, 'admin')).data.total, 1);
});

test('disabling a module blocks its API on the server, per account too', async () => {
  assert.equal((await api('GET', '/api/keywords/saved')).status, 200);
  assert.equal((await api('PUT', '/api/admin/modules/keywords', { enabled: false }, 'admin')).status, 400); // reason needed
  assert.equal((await api('PUT', '/api/admin/modules/keywords', { enabled: false, reason: 'provider outage' }, 'admin')).status, 200);
  const blocked = await api('GET', '/api/keywords/saved');
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /turned off/);
  assert.deepEqual((await api('GET', '/api/me/modules')).data.disabledHashes, ['keywords', 'bulk', 'lists']);
  // a per-account override re-enables it for one client only
  await api('PUT', `/api/admin/users/${idOf('client@vsi.test')}/modules/keywords`, { enabled: true }, 'admin');
  assert.equal((await api('GET', '/api/keywords/saved')).status, 200);
  assert.equal((await api('GET', '/api/keywords/saved', undefined, 'other')).status, 403);
  await api('PUT', `/api/admin/users/${idOf('client@vsi.test')}/modules/keywords`, { enabled: null }, 'admin');
  await api('PUT', '/api/admin/modules/keywords', { enabled: true }, 'admin');
  assert.equal((await api('GET', '/api/keywords/saved', undefined, 'other')).status, 200);
});

test('plan limits are enforced: website count and daily module requests', async () => {
  const plan = await api('POST', '/api/admin/plans', { name: 'Starter', limits: { projects: 1, daily: { keywords: 2 } } }, 'admin');
  assert.equal(plan.status, 200);
  await api('PATCH', `/api/admin/users/${idOf('other@vsi.test')}`, { planId: plan.data.plan.id }, 'admin');
  assert.equal((await api('POST', '/api/projects', { domain: 'one.example' }, 'other')).status, 200);
  const second = await api('POST', '/api/projects', { domain: 'two.example' }, 'other');
  assert.equal(second.status, 403);
  assert.match(second.data.error, /plan allows 1 website/);
  const save = () => api('POST', '/api/keywords/saved', { keywords: [{ keyword: `kw ${Math.random()}` }] }, 'other');
  assert.equal((await save()).status, 200);
  assert.equal((await save()).status, 200);
  const third = await save();
  assert.equal(third.status, 429);
  assert.match(third.data.error, /Daily limit/);
  // plans in use cannot be deleted
  assert.equal((await api('DELETE', `/api/admin/plans/${plan.data.plan.id}`, undefined, 'admin')).status, 409);
});

test('suspension signs the user out everywhere and blocks login', async () => {
  const id = idOf('client@vsi.test');
  assert.equal((await api('POST', `/api/admin/users/${id}/status`, { status: 'suspended', reason: 'unpaid invoice' }, 'admin')).status, 200);
  assert.equal((await api('GET', '/api/projects')).status, 401); // session revoked
  const login = await api('POST', '/api/auth/login', { email: 'client@vsi.test', password: 'password123' });
  assert.equal(login.status, 403);
  assert.match(login.data.error, /suspended/);
  await api('POST', `/api/admin/users/${id}/status`, { status: 'active', reason: 'paid' }, 'admin');
  assert.equal((await api('POST', '/api/auth/login', { email: 'client@vsi.test', password: 'password123' })).status, 200);
  const detail = await api('GET', `/api/admin/users/${id}`, undefined, 'admin');
  assert.ok(detail.data.logins.some((l) => l.reason === 'suspended' && !l.ok));
  assert.ok(detail.data.sessions.length >= 1);
});

test('content defaults set by admin apply to generation; maintenance mode blocks clients only', async () => {
  const r = await api('PUT', '/api/admin/settings/content_defaults', { value: { tone: 'casual', words: 600, mentionStyle: 'moderate', objective: 'compare' } }, 'admin');
  assert.equal(r.status, 200);
  assert.equal(r.data.value.tone, 'casual');
  // the next article generated without an explicit tone uses the admin default
  const gen = await api('POST', '/api/tools/content', { keyword: 'boiler repair', brandName: 'Acme Plumbing' });
  assert.equal(gen.status, 200);
  assert.match(lastPrompt, /casual/i);
  assert.match(lastPrompt, /600/);
  assert.equal((await api('PUT', '/api/admin/settings/maintenance', { value: { enabled: true } }, 'admin')).status, 400); // reason needed
  assert.equal((await api('PUT', '/api/admin/settings/maintenance', { value: { enabled: true, message: 'Back soon' }, reason: 'db upgrade' }, 'admin')).status, 200);
  const c = await api('GET', '/api/projects');
  assert.equal(c.status, 503);
  assert.equal(c.data.error, 'Back soon');
  assert.equal((await api('GET', '/api/projects', undefined, 'admin')).status, 200); // staff keep working
  await api('PUT', '/api/admin/settings/maintenance', { value: { enabled: false } }, 'admin');
  assert.equal((await api('GET', '/api/projects')).status, 200);
});

test('announcements reach the targeted users', async () => {
  await api('POST', '/api/admin/notifications', { title: 'New feature live', level: 'success' }, 'admin');
  await api('POST', '/api/admin/notifications', { title: 'Only for other', targetUserId: idOf('other@vsi.test') }, 'admin');
  const mine = (await api('GET', '/api/notifications')).data.notifications.map((n) => n.title);
  assert.ok(mine.includes('New feature live'));
  assert.ok(!mine.includes('Only for other'));
  assert.ok((await api('GET', '/api/notifications', undefined, 'other')).data.notifications.some((n) => n.title === 'Only for other'));
});

test('audit log records admin writes (incl. failures), has no secrets, and is read-only', async () => {
  const log = await api('GET', '/api/admin/audit-log?limit=200', undefined, 'owner');
  assert.equal(log.status, 200);
  const actions = log.data.entries.map((e) => e.action);
  for (const a of ['module.update', 'user.status', 'plan.create', 'setting.update', 'user.role']) assert.ok(actions.includes(a), a);
  assert.ok(log.data.entries.some((e) => e.ok === 0)); // refused attempts are logged too
  assert.doesNotMatch(JSON.stringify(log.data), /pw_hash|password123/);
  for (const m of ['PUT', 'PATCH', 'DELETE']) assert.equal((await api(m, '/api/admin/audit-log', {}, 'owner')).status, 404);
  assert.equal((await api('GET', '/api/admin/audit-log', undefined, 'other')).status, 403);
});

test('integrations and health expose status only, never secret values', async () => {
  process.env.PAGESPEED_API_KEY = 'AIzaSECRETVALUE1234567890';
  const i = await api('GET', '/api/admin/integrations', undefined, 'admin');
  assert.equal(i.status, 200);
  assert.equal(i.data.integrations.find((x) => x.id === 'pagespeed').configured, true);
  assert.doesNotMatch(JSON.stringify(i.data), /AIzaSECRET/);
  delete process.env.PAGESPEED_API_KEY;
  const h = await api('GET', '/api/admin/health', undefined, 'admin');
  assert.equal(h.data.database.ok, true);
  assert.equal(typeof h.data.database.pingMs, 'number');
});

test('website deletion needs typed confirmation and a reason', async () => {
  const p = db.prepare("SELECT id FROM projects WHERE domain = 'one.example'").get();
  assert.equal((await api('DELETE', `/api/admin/projects/${p.id}?confirm=wrong&reason=cleanup`, undefined, 'admin')).status, 400);
  assert.equal((await api('DELETE', `/api/admin/projects/${p.id}?confirm=one.example&reason=cleanup`, undefined, 'admin')).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM projects WHERE id = ?').get(p.id).n, 0);
});

// ---------- additions: website control, deletion, limits, audits, AI engines, metrics ----------
test('admin can add a website for a client, switch it off and on; the switch is enforced for the client', async () => {
  const owner = idOf('other@vsi.test');
  await api('PATCH', `/api/admin/users/${owner}`, { planId: null }, 'admin'); // lift the earlier plan website cap
  const made = await api('POST', '/api/admin/projects', { userId: owner, domain: 'https://www.Added-By-Admin.example/path', name: 'Added by admin', country: 'gb' }, 'admin');
  assert.equal(made.status, 200);
  assert.equal(made.data.project.domain, 'added-by-admin.example');
  const pid = made.data.project.id;
  assert.equal((await api('POST', '/api/admin/projects', { userId: owner, domain: 'added-by-admin.example' }, 'admin')).status, 409);
  assert.equal((await api('GET', `/api/projects/${pid}/audits`, undefined, 'other')).status, 200);
  assert.equal((await api('PATCH', `/api/admin/projects/${pid}`, { disabled: true }, 'admin')).status, 400); // reason required
  assert.equal((await api('PATCH', `/api/admin/projects/${pid}`, { disabled: true, reason: 'contract paused' }, 'admin')).status, 200);
  const off = await api('GET', `/api/projects/${pid}/audits`, undefined, 'other');
  assert.equal(off.status, 403);
  assert.match(off.data.error, /switched off/);
  assert.equal((await api('GET', '/api/projects', undefined, 'other')).status, 200); // other websites still work
  await api('PATCH', `/api/admin/projects/${pid}`, { disabled: false, reason: 'resumed' }, 'admin');
  assert.equal((await api('GET', `/api/projects/${pid}/audits`, undefined, 'other')).status, 200);
});

test('audit page cap and tracked-keyword limit set by the admin are enforced by VSI', async () => {
  const pid = db.prepare("SELECT id FROM projects WHERE domain = 'added-by-admin.example'").get().id;
  assert.equal((await api('PUT', '/api/admin/settings/audit_limits', { value: { maxPages: 2 } }, 'admin')).status, 400); // below the 5 minimum
  assert.equal((await api('PUT', '/api/admin/settings/audit_limits', { value: { maxPages: 7 } }, 'admin')).status, 200);
  const a = await api('POST', `/api/projects/${pid}/audits`, { max_pages: 80 }, 'other');
  assert.equal(a.status, 200);
  assert.equal(db.prepare('SELECT max_pages FROM audits WHERE id = ?').get(a.data.audit?.id ?? a.data.id ?? a.data.auditId).max_pages, 7);
  await api('PUT', '/api/admin/settings/audit_limits', { value: { maxPages: 100 } }, 'admin');
  await api('PUT', '/api/admin/settings/research_limits', { value: { maxTrackedKeywords: 2 } }, 'admin');
  const over = await api('POST', `/api/projects/${pid}/rank`, { keywords: ['a one', 'b two', 'c three'] }, 'other');
  assert.equal(over.status, 400);
  assert.match(over.data.error, /at most 2 keywords/);
  assert.equal((await api('POST', `/api/projects/${pid}/rank`, { keywords: ['a one', 'b two'] }, 'other')).status, 200);
  await api('PUT', '/api/admin/settings/research_limits', { value: { maxTrackedKeywords: 100 } }, 'admin');
});

test('AI engines switched off by the admin stop being offered by VSI', async () => {
  const before = (await api('GET', '/api/status', undefined, 'other')).data.engines;
  assert.equal(typeof before.gemini, 'boolean');
  await api('PUT', '/api/admin/settings/ai_engines', { value: { claude: false, chatgpt: false, gemini: false } }, 'admin');
  const after = (await api('GET', '/api/status', undefined, 'other')).data.engines;
  assert.deepEqual(after, { claude: false, chatgpt: false, gemini: false });
  const ai = await api('GET', '/api/admin/ai', undefined, 'admin');
  assert.equal(ai.status, 200);
  assert.ok(ai.data.engines.every((e) => e.enabled === false));
  assert.deepEqual(ai.data.engines.map((e) => e.id), ['claude', 'chatgpt', 'gemini']); // only engines VSI really has
  await api('PUT', '/api/admin/settings/ai_engines', { value: { claude: true, chatgpt: true, gemini: true } }, 'admin');
});

test('user deletion needs typed email + reason, protects staff above you and super admins, and cascades data', async () => {
  const sup = await api('POST', '/api/admin/users', { email: 'victim@vsi.test', tempPassword: true }, 'admin');
  assert.equal(sup.status, 200);
  const vid = sup.data.user.id;
  await api('POST', '/api/admin/projects', { userId: vid, domain: 'victim-site.example' }, 'admin');
  assert.equal((await api('DELETE', `/api/admin/users/${vid}?confirm=wrong&reason=cleanup`, undefined, 'admin')).status, 400);
  assert.equal((await api('DELETE', `/api/admin/users/${vid}?confirm=victim@vsi.test`, undefined, 'admin')).status, 400); // no reason
  assert.equal((await api('DELETE', `/api/admin/users/${idOf('owner@vsi.test')}?confirm=owner@vsi.test&reason=nope%20nope`, undefined, 'admin')).status, 403);
  assert.equal((await api('DELETE', `/api/admin/users/${idOf('admin@vsi.test')}?confirm=admin@vsi.test&reason=self%20delete`, undefined, 'admin')).status, 403);
  assert.equal((await api('DELETE', `/api/admin/users/${vid}?confirm=victim@vsi.test&reason=left%20company`, undefined, 'client')).status, 403); // customers cannot
  const del = await api('DELETE', `/api/admin/users/${vid}?confirm=victim@vsi.test&reason=left%20company`, undefined, 'admin');
  assert.equal(del.status, 200);
  assert.equal(del.data.websitesDeleted, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM projects WHERE user_id = ?').get(vid).n, 0);
  const log = (await api('GET', '/api/admin/audit-log?q=user.delete', undefined, 'owner')).data.entries;
  assert.ok(log.some((e) => e.action === 'user.delete' && e.ok === 1 && e.before.email === 'victim@vsi.test'));
});

test('overview reports real platform totals; audits and research views come from the database', async () => {
  const o = (await api('GET', '/api/admin/overview', undefined, 'admin')).data;
  for (const k of ['inactiveUsers', 'totalAudits', 'keywordSearches', 'aiChecks', 'apiRequests', 'requestsToday', 'websitesDisabled']) assert.equal(typeof o.platform[k], 'number', k);
  assert.equal(o.platform.totalAudits, db.prepare('SELECT COUNT(*) n FROM audits').get().n);
  assert.equal(o.platform.aiChecks, db.prepare('SELECT COUNT(*) n FROM ai_checks').get().n);
  const au = (await api('GET', '/api/admin/audits?limit=5', undefined, 'admin')).data;
  assert.equal(au.total, o.platform.totalAudits);
  assert.ok(au.audits.every((a) => a.domain && a.owner_email));
  assert.equal((await api('GET', `/api/admin/audits/${au.audits[0].id}`, undefined, 'admin')).status, 200);
  assert.equal((await api('GET', '/api/admin/audits/999999', undefined, 'admin')).status, 404);
  const r = (await api('GET', '/api/admin/research', undefined, 'admin')).data;
  assert.equal(r.limits.maxTrackedKeywords, 100);
  assert.equal(typeof r.totals.trackedKeywords, 'number');
  for (const p of ['/api/admin/audits', '/api/admin/ai', '/api/admin/research']) assert.equal((await api('GET', p, undefined, 'client')).status, 403);
});

test('read-only and support roles cannot change anything or delete', async () => {
  const roId = idOf('client@vsi.test');
  await api('POST', `/api/admin/users/${roId}/role`, { role: 'read_only', reason: 'auditor access' }, 'owner');
  assert.equal((await api('GET', '/api/admin/users', undefined, 'client')).status, 200);
  assert.equal((await api('PUT', '/api/admin/modules/keywords', { enabled: true }, 'client')).status, 403);
  assert.equal((await api('POST', '/api/admin/projects', { userId: roId, domain: 'x.example' }, 'client')).status, 403);
  assert.equal((await api('DELETE', `/api/admin/users/${idOf('other@vsi.test')}?confirm=other@vsi.test&reason=nope%20nope`, undefined, 'client')).status, 403);
  assert.equal((await api('GET', '/api/admin/audit-log', undefined, 'client')).status, 200); // read-only may read the log
  await api('POST', `/api/admin/users/${roId}/role`, { role: 'user', reason: 'done' }, 'owner');
});
