import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { buildRoutes } from '../routes.js';
import { createServer } from '../server.js';
import { moduleForPath, MODULES } from '../admin.js';

process.env.ADMIN_EMAILS = 'owner@vsi.test';
let server, base, db, lastPrompt = '';
// Upstream calls made by integration connection tests go here, so no real API keys are used.
let adminFetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
const cookies = {};

before(async () => {
  db = openDb(':memory:');
  server = createServer({ db, routes: buildRoutes(db, { llm: async (prompt) => { lastPrompt = prompt; return '# Title\nMeta description: x\n\nBody text.'; }, adminFetch: async (url, init) => adminFetch(url, init) }) });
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
  assert.equal(moduleForPath('/api/projects/3/wordpress'), 'wordpress');
  assert.equal(moduleForPath('/api/projects/3/wordpress/runs/2/apply'), 'wordpress');
  assert.equal(moduleForPath('/api/wordpress/connector.zip'), 'wordpress');
  assert.equal(moduleForPath('/api/projects/3/shopify'), 'shopify');
  assert.equal(moduleForPath('/api/projects/3/shopify/runs/2/undo'), 'shopify');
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

test('WordPress and Shopify are modules: switching them off blocks their API for customers, and only them', async () => {
  const routes = { wordpress: '/api/projects/1/wordpress', shopify: '/api/projects/1/shopify' };
  assert.notEqual((await api('GET', '/api/wordpress/connector.zip')).status, 403);
  for (const id of ['wordpress', 'shopify']) {
    const other = id === 'wordpress' ? 'shopify' : 'wordpress';
    assert.notEqual((await api('GET', routes[id])).status, 403, `${id} on`);
    assert.equal((await api('PUT', `/api/admin/modules/${id}`, { enabled: false, reason: 'maintenance' }, 'admin')).status, 200);
    const off = await api('GET', routes[id]);
    assert.equal(off.status, 403, `${id} off`); assert.match(off.data.error, /turned off/);
    assert.ok((await api('GET', '/api/me/modules')).data.disabledHashes.includes(id));
    assert.notEqual((await api('GET', routes[other])).status, 403, `${other} stays on while ${id} is off`);
    assert.equal((await api('PUT', `/api/admin/modules/${id}`, { enabled: true }, 'admin')).status, 200);
    assert.notEqual((await api('GET', routes[id])).status, 403, `${id} back on`);
  }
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
  await api('POST', `/api/admin/users/${roId}/role`, { role: 'viewer', reason: 'auditor access' }, 'owner');
  assert.equal((await api('GET', '/api/admin/users', undefined, 'client')).status, 200);
  assert.equal((await api('PUT', '/api/admin/modules/keywords', { enabled: true }, 'client')).status, 403);
  assert.equal((await api('POST', '/api/admin/projects', { userId: roId, domain: 'x.example' }, 'client')).status, 403);
  assert.equal((await api('DELETE', `/api/admin/users/${idOf('other@vsi.test')}?confirm=other@vsi.test&reason=nope%20nope`, undefined, 'client')).status, 403);
  assert.equal((await api('GET', '/api/admin/audit-log', undefined, 'client')).status, 200); // read-only may read the log
  await api('POST', `/api/admin/users/${roId}/role`, { role: 'user', reason: 'done' }, 'owner');
});

// ---------- v3: roles, clients, plan limits, request ids ----------
test('six roles with a server-side permission matrix; managers cannot touch settings or modules', async () => {
  const roles = (await api('GET', '/api/admin/roles', undefined, 'owner')).data;
  assert.deepEqual(roles.roles.map((r) => r.id), ['super_admin', 'admin', 'manager', 'support', 'analyst', 'viewer', 'user']);
  assert.ok(roles.catalog.some((g) => g.area === 'Sidebar'));
  const mid = idOf('client@vsi.test');
  await api('POST', `/api/admin/users/${mid}/role`, { role: 'manager', reason: 'team lead' }, 'owner');
  assert.equal((await api('POST', '/api/admin/clients', { name: 'Manager Co' }, 'client')).status, 200); // managers create clients
  assert.equal((await api('PUT', '/api/admin/modules/rank', { enabled: false, reason: 'nope nope' }, 'client')).status, 403);
  assert.equal((await api('PUT', '/api/admin/settings/maintenance', { value: { enabled: false } }, 'client')).status, 403);
  assert.equal((await api('POST', `/api/admin/users/${idOf('other@vsi.test')}/role`, { role: 'admin', reason: 'escalate' }, 'client')).status, 403);
  await api('POST', `/api/admin/users/${mid}/role`, { role: 'analyst', reason: 'reporting only' }, 'owner');
  assert.equal((await api('GET', '/api/admin/overview', undefined, 'client')).status, 200);
  assert.equal((await api('POST', '/api/admin/clients', { name: 'Analyst Co' }, 'client')).status, 403);
  assert.equal((await api('GET', '/api/admin/audit-log', undefined, 'client')).status, 403);
  await api('POST', `/api/admin/users/${mid}/role`, { role: 'user', reason: 'done' }, 'owner');
});

test('clients group accounts: plan, feature overrides and suspension apply to every member, not to others', async () => {
  const c = await api('POST', '/api/admin/clients', { name: 'Acme Ltd' }, 'admin');
  assert.equal(c.status, 200);
  const cid = c.data.client.id;
  assert.equal((await api('POST', '/api/admin/clients', { name: 'acme ltd' }, 'admin')).status, 409); // names are unique
  const m1 = await api('POST', '/api/admin/users', { email: 'm1@acme.test', tempPassword: true, clientId: cid }, 'admin');
  const m2 = await api('POST', '/api/admin/users', { email: 'm2@acme.test', tempPassword: true }, 'admin');
  assert.equal((await api('POST', `/api/admin/clients/${cid}/members`, { email: 'm2@acme.test' }, 'admin')).status, 200);
  await api('POST', '/api/auth/login', { email: 'm1@acme.test', password: m1.data.tempPassword }, 'm1');
  await api('POST', '/api/auth/login', { email: 'm2@acme.test', password: m2.data.tempPassword }, 'm2');
  // client-level feature override: Rank Tracking off for Acme only
  const p1 = await api('POST', '/api/projects', { domain: 'acme-one.example' }, 'm1');
  assert.equal((await api('GET', `/api/projects/${p1.data.project.id}/rank`, undefined, 'm1')).status, 200);
  assert.equal((await api('PUT', `/api/admin/clients/${cid}/modules/rank`, { enabled: false }, 'admin')).status, 200);
  assert.equal((await api('GET', `/api/projects/${p1.data.project.id}/rank`, undefined, 'm1')).status, 403);
  assert.ok((await api('GET', '/api/me/modules', undefined, 'm2')).data.disabled.includes('rank'));
  assert.ok(!(await api('GET', '/api/me/modules', undefined, 'other')).data.disabled.includes('rank')); // other clients keep it
  const detail = (await api('GET', `/api/admin/clients/${cid}`, undefined, 'admin')).data;
  assert.equal(detail.members.length, 2);
  assert.equal(detail.modules.find((m) => m.id === 'rank').reason, 'client');
  await api('PUT', `/api/admin/clients/${cid}/modules/rank`, { enabled: null }, 'admin');
  assert.equal((await api('GET', `/api/projects/${p1.data.project.id}/rank`, undefined, 'm1')).status, 200);
  // a user-level override beats the client override
  await api('PUT', `/api/admin/clients/${cid}/modules/content`, { enabled: false }, 'admin');
  await api('PUT', `/api/admin/users/${m1.data.user.id}/modules/content`, { enabled: true }, 'admin');
  assert.ok(!(await api('GET', '/api/me/modules', undefined, 'm1')).data.disabled.includes('content'));
  assert.ok((await api('GET', '/api/me/modules', undefined, 'm2')).data.disabled.includes('content'));
  // suspending the client signs every member out and blocks sign-in; other accounts unaffected
  const sus = await api('POST', `/api/admin/clients/${cid}/status`, { status: 'suspended', reason: 'contract ended' }, 'admin');
  assert.equal(sus.status, 200);
  assert.ok(sus.data.signedOut >= 2);
  assert.equal((await api('GET', '/api/projects', undefined, 'm1')).status, 401);
  const relog = await api('POST', '/api/auth/login', { email: 'm2@acme.test', password: m2.data.tempPassword }, 'm2');
  assert.equal(relog.status, 403);
  assert.match(relog.data.error, /organisation/);
  assert.equal((await api('GET', '/api/projects', undefined, 'other')).status, 200);
  await api('POST', `/api/admin/clients/${cid}/status`, { status: 'active', reason: 'renewed' }, 'admin');
  assert.equal((await api('POST', '/api/auth/login', { email: 'm2@acme.test', password: m2.data.tempPassword }, 'm2')).status, 200);
});

test('client plans: team-member limit, inactive plans cannot be assigned, client plan applies to members', async () => {
  const plan = (await api('POST', '/api/admin/plans', { name: 'Team of 2', limits: { members: 2, projects: 5, trackedKeywords: 3 } }, 'admin')).data.plan;
  const cid = (await api('GET', '/api/admin/clients?q=acme', undefined, 'admin')).data.clients[0].id;
  assert.equal((await api('PATCH', `/api/admin/clients/${cid}`, { planId: plan.id }, 'admin')).status, 200);
  const full = await api('POST', '/api/admin/users', { email: 'm3@acme.test', clientId: cid }, 'admin');
  assert.equal(full.status, 409);
  assert.match(full.data.error, /allows 2 team members/);
  // the client's plan applies to members without their own plan: tracked keywords capped at 3 per website
  const m1 = db.prepare("SELECT id FROM users WHERE email = 'm1@acme.test'").get().id;
  assert.equal((await api('GET', `/api/admin/users/${m1}`, undefined, 'admin')).data.plan.source, 'client');
  const tmp = (await api('POST', `/api/admin/users/${m1}/reset-access`, { reason: 'test sign-in' }, 'admin')).data.tempPassword;
  assert.equal((await api('POST', '/api/auth/login', { email: 'm1@acme.test', password: tmp }, 'm1')).status, 200);
  const pid = db.prepare("SELECT id FROM projects WHERE domain = 'acme-one.example'").get().id;
  const over = await api('POST', `/api/projects/${pid}/rank`, { keywords: ['a', 'b', 'c', 'd'] }, 'm1');
  assert.equal(over.status, 400);
  assert.match(over.data.error, /at most 3 keywords/);
  // inactive plans cannot be newly assigned
  await api('PUT', `/api/admin/plans/${plan.id}`, { active: false }, 'admin');
  assert.equal((await api('POST', '/api/admin/clients', { name: 'Beta Co', planId: plan.id }, 'admin')).status, 400);
  assert.equal((await api('DELETE', `/api/admin/plans/${plan.id}`, undefined, 'admin')).status, 409); // still in use
  const hist = (await api('GET', `/api/admin/plans/${plan.id}/history`, undefined, 'admin')).data.history;
  assert.ok(hist.some((h) => h.action === 'client.update'));
  await api('PUT', `/api/admin/plans/${plan.id}`, { active: true }, 'admin');
});

test('deleting a client keeps its accounts and websites; audit entries carry the request id', async () => {
  const c = (await api('POST', '/api/admin/clients', { name: 'Temp Client' }, 'admin')).data.client;
  await api('POST', `/api/admin/clients/${c.id}/members`, { email: 'other@vsi.test' }, 'admin');
  assert.equal((await api('DELETE', `/api/admin/clients/${c.id}?confirm=wrong&reason=cleanup`, undefined, 'admin')).status, 400);
  const res = await fetch(base + `/api/admin/clients/${c.id}?confirm=Temp%20Client&reason=cleanup`, { method: 'DELETE', headers: { cookie: cookies.admin } });
  assert.equal(res.status, 200);
  const rid = res.headers.get('x-request-id');
  assert.match(rid, /^[0-9a-f-]{36}$/);
  assert.equal(db.prepare("SELECT client_id FROM users WHERE email = 'other@vsi.test'").get().client_id, null);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM projects p JOIN users u ON u.id = p.user_id WHERE u.email = 'other@vsi.test'").get().n >= 1);
  const row = db.prepare("SELECT request_id FROM admin_audit_log WHERE action = 'client.delete' AND ok = 1").get();
  assert.equal(row.request_id, rid);
});

// ---------- v3: versioned configuration, publish/rollback, live push ----------
// Opens VSI's live update stream as a signed-in user and collects events.
async function openStream(who) {
  const ctrl = new AbortController();
  const res = await fetch(base + '/api/config/stream', { headers: { cookie: cookies[who] }, signal: ctrl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const events = [];
  let buf = '';
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString('utf8');
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
          if (ev) events.push({ event: ev, data: data ? JSON.parse(data) : null });
        }
      }
    } catch { /* aborted */ }
  })();
  const waitFor = async (pred, ms = 2000) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 20)); } return null; };
  return { events, waitFor, close: () => ctrl.abort() };
}

test('module switches are versioned: preview shows who loses access, publish pushes live, rollback restores', async () => {
  const s = await openStream('other');
  assert.ok(await s.waitFor((e) => e.event === 'hello'));
  const cur = (await api('GET', '/api/admin/config/modules', undefined, 'admin')).data;
  const prev = await api('POST', '/api/admin/config/modules/preview', { data: { off: [...cur.published.off, 'rank'] } }, 'admin');
  assert.equal(prev.status, 200);
  const rankChange = prev.data.impact.changes.find((c) => c.module === 'rank');
  assert.ok(rankChange.usersLosingAccess >= 1);
  assert.equal(prev.data.impact.interruptsAccess, true);
  assert.equal((await api('POST', '/api/admin/config/modules/publish', { data: { off: [...cur.published.off, 'rank'] } }, 'admin')).status, 400); // reason required
  const pub = await api('POST', '/api/admin/config/modules/publish', { data: { off: [...cur.published.off, 'rank'] }, reason: 'provider outage' }, 'admin');
  assert.equal(pub.status, 200);
  const ev = await s.waitFor((e) => e.event === 'config' && e.data.kind === 'modules' && e.data.version === pub.data.version);
  assert.ok(ev, 'live event reached the open VSI tab');
  const pid = db.prepare("SELECT id FROM projects WHERE domain = 'added-by-admin.example'").get().id;
  assert.equal((await api('GET', `/api/projects/${pid}/rank`, undefined, 'other')).status, 403);
  // roll back to the version before
  const hist = (await api('GET', '/api/admin/config/modules', undefined, 'admin')).data.history;
  const before = hist.find((h) => h.version === pub.data.version - 1);
  const rb = await api('POST', `/api/admin/config/modules/rollback/${before.version}`, { reason: 'outage over' }, 'admin');
  assert.equal(rb.status, 200);
  assert.ok(await s.waitFor((e) => e.event === 'config' && e.data.version === rb.data.version));
  assert.equal((await api('GET', `/api/projects/${pid}/rank`, undefined, 'other')).status, 200);
  assert.equal((await api('GET', '/api/config/version', undefined, 'other')).data.modules, rb.data.version);
  s.close();
});

test('quick module switch and settings change also create versions that can be undone', async () => {
  const off = await api('PUT', '/api/admin/modules/og', { enabled: false, reason: 'testing undo' }, 'admin');
  assert.equal(off.status, 200);
  assert.ok(off.data.version > 1);
  assert.equal((await api('POST', '/api/tools/og', { url: 'https://og.example/' }, 'other')).status, 403);
  const undo = await api('POST', `/api/admin/config/modules/rollback/${off.data.version - 1}`, { reason: 'undo' }, 'admin');
  assert.equal(undo.status, 200);
  assert.notEqual((await api('POST', '/api/tools/og', { url: 'https://og.example/' }, 'other')).status, 403);
  const st = await api('PUT', '/api/admin/settings/platform', { value: { name: 'VSI Test Platform' } }, 'admin');
  assert.ok(st.data.version >= 1);
  const settingsHist = (await api('GET', '/api/admin/config/settings', undefined, 'admin')).data.history;
  assert.ok(settingsHist.length >= 2);
  // previewing a maintenance switch warns that it interrupts access
  const prev = await api('POST', '/api/admin/config/settings/preview', { data: { maintenance: { enabled: true, message: 'Back soon' } } }, 'admin');
  assert.equal(prev.data.impact.interruptsAccess, true);
  assert.match(prev.data.impact.notes.join(' '), /locked out/);
});

test('account changes are pushed live: a suspended user\'s stream is closed', async () => {
  const s = await openStream('other');
  assert.ok(await s.waitFor((e) => e.event === 'hello'));
  const oid = idOf('other@vsi.test');
  await api('PUT', `/api/admin/users/${oid}/modules/content`, { enabled: false }, 'admin');
  assert.ok(await s.waitFor((e) => e.event === 'account'));
  await api('PUT', `/api/admin/users/${oid}/modules/content`, { enabled: null }, 'admin');
  s.close();
  const h = (await api('GET', '/api/admin/health', undefined, 'admin')).data;
  assert.equal(typeof h.jobs.auditsRunning, 'number');
});

test('drafts: save, preview, discard; invalid configurations are refused with plain messages', async () => {
  assert.equal((await api('PUT', '/api/admin/config/modules/draft', { data: { off: ['nope'] } }, 'admin')).status, 400);
  const d = await api('PUT', '/api/admin/config/modules/draft', { data: { off: ['backlinks', 'crux'] } }, 'admin');
  assert.equal(d.status, 200);
  const got = (await api('GET', '/api/admin/config/modules', undefined, 'admin')).data;
  assert.deepEqual(got.draft.data.off, ['backlinks', 'crux']);
  assert.equal((await api('POST', '/api/admin/config/modules/preview', {}, 'admin')).status, 200);
  assert.equal((await api('DELETE', '/api/admin/config/modules/draft', undefined, 'admin')).status, 200);
  assert.equal((await api('GET', '/api/admin/config/modules', undefined, 'admin')).data.draft, null);
  assert.equal((await api('PUT', '/api/admin/config/modules/draft', { data: { off: [] } }, 'client')).status, 403); // customers cannot
});

// ---------- v3: sidebar configuration ----------
test('sidebar: default nav is served; publish a rename, move, new group and web link; audience rules and module switches filter it', async () => {
  const base0 = (await api('GET', '/api/me/nav', undefined, 'other')).data;
  assert.ok(base0.groups.some((g) => g.label === 'Analyze and Audit'));
  const cfg = (await api('GET', '/api/admin/config/nav', undefined, 'admin')).data;
  assert.ok(cfg.routes.some((r) => r.id === 'rank' && r.module === 'rank'));
  const nav = JSON.parse(JSON.stringify(cfg.published));
  const analyze = nav.groups.find((g) => g.id === 'analyze');
  analyze.items.find((i) => i.id === 'rank-tracking').label = 'Google Rankings';
  // move "Next Actions" into a new group with a help link limited to the Viewer role
  const next = analyze.items.splice(analyze.items.findIndex((i) => i.id === 'next-actions'), 1)[0];
  nav.groups.unshift({ id: 'start', label: 'Start here', icon: 'target', type: 'group', items: [next, { id: 'help', type: 'link', label: 'Help centre', url: 'https://help.valgrow.example/', roles: [] }] });
  nav.groups.find((g) => g.id === 'local').items[1].roles = ['viewer']; // Open Graph only for viewers
  // bad input is refused
  assert.equal((await api('PUT', '/api/admin/config/nav/draft', { data: { groups: [{ id: 'x', label: 'X', items: [{ id: 'y', type: 'link', label: 'Bad', url: 'javascript:alert(1)' }] }] } }, 'admin')).status, 400);
  assert.equal((await api('PUT', '/api/admin/config/nav/draft', { data: { groups: [{ id: 'x', label: 'X', items: [{ id: 'y', type: 'page', label: 'Bad', route: 'not-a-page' }] }] } }, 'admin')).status, 400);
  assert.equal((await api('PUT', '/api/admin/config/nav/draft', { data: nav }, 'admin')).status, 200);
  const prev = (await api('POST', '/api/admin/config/nav/preview', {}, 'admin')).data.impact;
  const kinds = prev.changes.map((c) => c.change);
  for (const k of ['renamed', 'moved', 'added', 'audience']) assert.ok(kinds.includes(k), k);
  assert.equal(prev.interruptsAccess, false);
  const pub = await api('POST', '/api/admin/config/nav/publish', { reason: 'new onboarding menu' }, 'admin');
  assert.equal(pub.status, 200);
  const live = (await api('GET', '/api/me/nav', undefined, 'other')).data;
  assert.equal(live.version, pub.data.version);
  assert.equal(live.groups[0].label, 'Start here');
  assert.ok(live.groups[0].items.some((i) => i.url === 'https://help.valgrow.example/'));
  assert.ok(live.groups.find((g) => g.id === 'analyze').items.some((i) => i.label === 'Google Rankings'));
  assert.ok(!live.groups.find((g) => g.id === 'local').items.some((i) => i.route === 'og')); // not a viewer
  // a module switched off removes its item from the sidebar too
  await api('PUT', '/api/admin/modules/rank', { enabled: false, reason: 'nav test' }, 'admin');
  assert.ok(!(await api('GET', '/api/me/nav', undefined, 'other')).data.groups.find((g) => g.id === 'analyze').items.some((i) => i.route === 'rank'));
  await api('PUT', '/api/admin/modules/rank', { enabled: true }, 'admin');
  // managers may only view the sidebar, not publish it
  assert.equal((await api('POST', '/api/admin/config/nav/publish', { data: nav, reason: 'nope nope' }, 'client')).status, 403);
  // roll back to the built-in sidebar
  const rb = await api('POST', `/api/admin/config/nav/rollback/1`, { reason: 'back to default' }, 'admin');
  assert.equal(rb.status, 200);
  assert.equal((await api('GET', '/api/me/nav', undefined, 'other')).data.groups[0].label, 'Analyze and Audit');
});

// ---------- v3: integrations, secrets, jobs, settings policies, backups, search, plugins, health ----------
test('API keys: write-only, masked, encrypted at rest, applied to the running server, removable', async () => {
  const before = process.env.GEMINI_API_KEY;
  assert.equal((await api('PUT', '/api/admin/secrets/GEMINI_API_KEY', { value: 'AIzaTESTKEY1234abcd' }, 'admin')).status, 403); // admins cannot change keys
  const put = await api('PUT', '/api/admin/secrets/GEMINI_API_KEY', { value: 'AIzaTESTKEY1234abcd' }, 'owner');
  assert.equal(put.status, 200);
  assert.equal(put.data.secret.masked, '•••• abcd');
  assert.equal(process.env.GEMINI_API_KEY, 'AIzaTESTKEY1234abcd');
  const row = db.prepare("SELECT value_enc FROM integration_secrets WHERE key = 'GEMINI_API_KEY'").get();
  assert.doesNotMatch(row.value_enc, /AIzaTESTKEY/); // stored encrypted
  const list = await api('GET', '/api/admin/integrations', undefined, 'owner');
  assert.doesNotMatch(JSON.stringify(list.data), /AIzaTESTKEY1234/);
  const gem = list.data.integrations.find((i) => i.id === 'gemini');
  assert.equal(gem.configured, true);
  assert.equal(gem.keys[0].source, 'console');
  assert.equal((await api('PUT', '/api/admin/secrets/NOT_A_KEY', { value: 'x1234' }, 'owner')).status, 404);
  const log = (await api('GET', '/api/admin/audit-log?q=secret.replace', undefined, 'owner')).data.entries[0];
  assert.doesNotMatch(JSON.stringify(log), /AIzaTESTKEY1234/);
  assert.equal((await api('DELETE', '/api/admin/secrets/GEMINI_API_KEY', undefined, 'owner')).status, 200);
  assert.equal(process.env.GEMINI_API_KEY, before);
});

test('integration connection tests run on the server, are rate limited and never leak keys; OAuth is not faked', async () => {
  await api('PUT', '/api/admin/secrets/OPENAI_API_KEY', { value: 'sk-test-abcdefgh9999' }, 'owner');
  let seen = null;
  adminFetch = async (url, init) => { seen = { url, auth: init?.headers?.authorization }; return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-test-abcdefgh9999' } }), { status: 401, headers: { 'content-type': 'application/json' } }); };
  const t = await api('POST', '/api/admin/integrations/openai/test', {}, 'admin');
  assert.equal(t.status, 200);
  assert.equal(t.data.result.ok, false);
  assert.match(t.data.result.message, /refused/);
  assert.doesNotMatch(t.data.result.message, /abcdefgh9999/);
  assert.equal(seen.url, 'https://api.openai.com/v1/models');
  assert.equal((await api('POST', '/api/admin/integrations/openai/test', {}, 'admin')).status, 429); // one test per minute
  const oauth = await api('POST', '/api/admin/integrations/gsc/test', {}, 'admin');
  assert.equal(oauth.data.result.ok, null); // cannot be tested without a user signing in
  assert.equal((await api('POST', '/api/admin/integrations/bing/test', {}, 'admin')).status, 400);
  const health = (await api('GET', '/api/admin/health', undefined, 'admin')).data;
  assert.equal(health.components.find((c) => c.id === 'integrations').status, 'error');
  await api('DELETE', '/api/admin/secrets/OPENAI_API_KEY', undefined, 'owner');
  adminFetch = async () => new Response('{}', { status: 200 });
});

test('integration switches go through versioned publishing and change what VSI offers', async () => {
  assert.equal((await api('PUT', '/api/admin/integrations/serpapi', { enabled: false, reason: 'cannot' }, 'admin')).status, 400);
  const off = await api('PUT', '/api/admin/integrations/gemini', { enabled: false, reason: 'quota exhausted' }, 'admin');
  assert.equal(off.status, 200);
  assert.equal((await api('GET', '/api/status', undefined, 'other')).data.engines.gemini, false);
  await api('PUT', '/api/admin/integrations/gemini', { enabled: true }, 'admin');
  const p = await api('PUT', '/api/admin/integrations/pagespeed', { enabled: false, reason: 'key rotation' }, 'admin');
  assert.ok(p.data.version > 1);
  assert.ok((await api('GET', '/api/me/modules', undefined, 'other')).data.disabled.includes('pagespeed'));
  await api('PUT', '/api/admin/integrations/pagespeed', { enabled: true }, 'admin');
});

test('jobs: every type is listed with initiator and status; only failed audits can be retried, as a new run', async () => {
  for (const type of ['audit', 'agent', 'fix', 'ai', 'rank', 'sitecheck']) assert.equal((await api('GET', `/api/admin/jobs?type=${type}`, undefined, 'admin')).status, 200, type);
  const pid = db.prepare("SELECT id FROM projects WHERE domain = 'added-by-admin.example'").get().id;
  const failed = Number(db.prepare("INSERT INTO audits (project_id, status, max_pages, error, created_at, finished_at) VALUES (?, 'failed', 10, 'Could not reach the site', ?, ?)").run(pid, Date.now() - 5000, Date.now()).lastInsertRowid);
  const list = (await api('GET', '/api/admin/jobs?type=audit&status=failed', undefined, 'admin')).data;
  const row = list.jobs.find((j) => j.id === failed);
  assert.equal(row.status, 'failed');
  assert.equal(row.retry, true);
  assert.equal(row.userEmail, 'other@vsi.test');
  assert.ok(list.summary.audit.failed7d >= 1);
  const done = db.prepare("SELECT id FROM audits WHERE status != 'failed' LIMIT 1").get();
  if (done) assert.equal((await api('POST', `/api/admin/jobs/audit/${done.id}/retry`, {}, 'admin')).status, 400);
  assert.equal((await api('POST', `/api/admin/jobs/audit/${failed}/retry`, {}, 'client')).status, 403);
  const rt = await api('POST', `/api/admin/jobs/audit/${failed}/retry`, {}, 'admin');
  assert.equal(rt.status, 200);
  assert.ok(rt.data.auditId > failed);
  assert.equal(db.prepare('SELECT status FROM audits WHERE id = ?').get(failed).status, 'failed'); // original kept unchanged
});

test('security, registration and branding settings are enforced by VSI', async () => {
  await api('PUT', '/api/admin/settings/security', { value: { sessionDays: 2, minPasswordLength: 12 } }, 'admin');
  const short = await api('POST', '/api/auth/signup', { email: 'short@vsi.test', password: 'password1' }, 'n1');
  assert.equal(short.status, 400);
  assert.match(short.data.error, /12 characters/);
  assert.equal((await api('POST', '/api/auth/signup', { email: 'long@vsi.test', password: 'longpassword123' }, 'n1')).status, 200);
  const exp = db.prepare("SELECT s.expires_at - s.created_at d FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = 'long@vsi.test' ORDER BY s.rowid DESC").get().d;
  assert.ok(Math.abs(exp - 2 * 86400_000) < 5000); // two-day sessions
  await api('PUT', '/api/admin/settings/signup', { value: { enabled: true, allowedDomains: 'acme.test, @valgrow.example' } }, 'admin');
  const blocked = await api('POST', '/api/auth/signup', { email: 'x@gmail.example', password: 'longpassword123' }, 'n2');
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /approved company/);
  assert.equal((await api('POST', '/api/auth/signup', { email: 'ok@valgrow.example', password: 'longpassword123' }, 'n3')).status, 200);
  assert.equal((await api('PUT', '/api/admin/settings/signup', { value: { allowedDomains: 'not a domain' } }, 'admin')).status, 400);
  await api('PUT', '/api/admin/settings/signup', { value: { enabled: true, allowedDomains: [] } }, 'admin');
  await api('PUT', '/api/admin/settings/security', { value: { sessionDays: 30, minPasswordLength: 8 } }, 'admin');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await api('PUT', '/api/admin/settings/branding', { value: { logoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' } }, 'admin')).status, 400);
  assert.equal((await api('PUT', '/api/admin/settings/branding', { value: { logoDataUrl: png } }, 'admin')).status, 200);
  const brand = (await api('GET', '/api/branding', undefined, 'nobody')).data; // public, no sign-in needed
  assert.equal(brand.logo, png);
  await api('PUT', '/api/admin/settings/branding', { value: { logoDataUrl: '' } }, 'admin');
});

test('backups refuse an in-memory database; search and plugins respect permissions', async () => {
  assert.equal((await api('POST', '/api/admin/backups', {}, 'admin')).status, 403); // super admin only
  const b = await api('POST', '/api/admin/backups', {}, 'owner');
  assert.equal(b.status, 400);
  assert.match(b.data.error, /in-memory/);
  const s = (await api('GET', '/api/admin/search?q=acme', undefined, 'admin')).data;
  assert.ok(s.clients.length >= 1);
  assert.ok(s.users.some((u) => u.email.endsWith('@acme.test')));
  assert.equal((await api('GET', '/api/admin/search?q=acme', undefined, 'other')).status, 403);
  const pl = (await api('GET', '/api/admin/plugins', undefined, 'admin')).data.plugins;
  assert.deepEqual(pl.map((p) => p.id).sort(), ['bing', 'ga4', 'gbp', 'github_fix', 'gsc', 'indexnow', 'shopify', 'wordpress']);
  const o = (await api('GET', '/api/admin/overview?days=30', undefined, 'admin')).data;
  assert.ok(o.clients.total >= 1);
  assert.ok(Array.isArray(o.planDistribution) && o.planDistribution.some((p) => p.name === 'No plan'));
  assert.ok(o.series.users.length >= 1);
  const log = (await api('GET', '/api/admin/audit-log?admin=owner@vsi.test', undefined, 'owner')).data;
  assert.ok(log.entries.every((e) => e.admin_email === 'owner@vsi.test'));
  assert.ok(log.admins.includes('admin@vsi.test'));
});
