// The spec's critical end-to-end scenario, run through this gateway against a REAL in-memory VSI (sandbox code):
// admin disables Rank Tracking for one test client -> VSI pushes a live event -> that client's members lose Rank
// Tracking (API + sidebar) -> another client keeps it -> the audit log records it with the request id -> re-enable.
// Also: a sidebar rename + move is published live and rolled back; a client suspension; a plan limit change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAdminServer } from '../server/server.js';

const VSI_DIR = resolve(process.env.VSI_REPO_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '../.sandbox/vsi'));
const skip = existsSync(resolve(VSI_DIR, 'server/admin-config.js')) ? false : `VSI sandbox with the admin layer not found at ${VSI_DIR} (run: npm run layer:sandbox)`;
let vsi, admin, V, A, db;
const jar = {};

before(async () => {
  if (skip) return;
  process.env.ADMIN_EMAILS = 'boss@vsi.test';
  const imp = (p) => import(pathToFileURL(resolve(VSI_DIR, p)).href);
  const [{ openDb }, { buildRoutes }, { createServer }] = await Promise.all([imp('server/db.js'), imp('server/routes.js'), imp('server/server.js')]);
  db = openDb(':memory:');
  vsi = createServer({ db, routes: buildRoutes(db, {}) });
  await new Promise((r) => vsi.listen(0, '127.0.0.1', r));
  V = `http://127.0.0.1:${vsi.address().port}`;
  admin = createAdminServer({ vsiUrl: V });
  await new Promise((r) => admin.listen(0, '127.0.0.1', r));
  A = `http://127.0.0.1:${admin.address().port}`;
  for (const [email, who] of [['boss@vsi.test', 'v-boss'], ['ann@alpha.test', 'ann'], ['bob@alpha.test', 'bob'], ['cat@beta.test', 'cat']]) {
    assert.equal((await call(V, 'POST', '/api/auth/signup', { email, password: 'password123' }, who)).status, 200);
  }
  assert.equal((await call(A, 'POST', '/api/session', { email: 'boss@vsi.test', password: 'password123' }, 'a')).status, 200);
});
after(() => { vsi?.close(); admin?.close(); delete process.env.ADMIN_EMAILS; });

async function call(base, method, path, body, who) {
  const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie');
  if (sc) jar[who] = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
const adm = (m, p, b) => call(A, m, `/api${p}`, b, 'a');
const uid = (email) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;

async function stream(who) {
  const ctrl = new AbortController();
  const res = await fetch(`${V}/api/config/stream`, { headers: { cookie: jar[who] }, signal: ctrl.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const events = [];
  let buf = '';
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += Buffer.from(value).toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const b = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /^event: (.+)$/m.exec(b)?.[1]; if (ev) events.push({ ev, data: JSON.parse(/^data: (.+)$/m.exec(b)?.[1] || 'null') }); } } } catch { /* closed */ } })();
  return { events, wait: async (pred, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { const e = events.find(pred); if (e) return e; await new Promise((r) => setTimeout(r, 25)); } return null; }, close: () => ctrl.abort() };
}

test('CRITICAL: disable Rank Tracking for one client -> live push -> blocked for its members only -> audited -> re-enable', { skip }, async () => {
  // two clients: Alpha (ann, bob) and Beta (cat)
  const alpha = (await adm('POST', '/clients', { name: 'Alpha Corp' })).data.client;
  const beta = (await adm('POST', '/clients', { name: 'Beta Corp' })).data.client;
  for (const e of ['ann@alpha.test', 'bob@alpha.test']) assert.equal((await adm('POST', `/clients/${alpha.id}/members`, { email: e })).status, 200);
  assert.equal((await adm('POST', `/clients/${beta.id}/members`, { email: 'cat@beta.test' })).status, 200);
  const annSite = (await call(V, 'POST', '/api/projects', { domain: 'alpha.example' }, 'ann')).data.project.id;
  const catSite = (await call(V, 'POST', '/api/projects', { domain: 'beta.example' }, 'cat')).data.project.id;
  assert.equal((await call(V, 'GET', `/api/projects/${annSite}/rank`, undefined, 'ann')).status, 200);

  const s = await stream('ann');
  assert.ok(await s.wait((e) => e.ev === 'hello'));
  const r = await adm('PUT', `/clients/${alpha.id}/modules/rank`, { enabled: false });
  assert.equal(r.status, 200);
  const rid = r.headers.get('x-request-id');
  assert.ok(await s.wait((e) => e.ev === 'account'), 'the open VSI tab of a member received a live update');

  // members of Alpha lose Rank Tracking on the server and in the sidebar
  assert.equal((await call(V, 'GET', `/api/projects/${annSite}/rank`, undefined, 'ann')).status, 403);
  assert.ok((await call(V, 'GET', '/api/me/modules', undefined, 'bob')).data.disabled.includes('rank'));
  const annNav = (await call(V, 'GET', '/api/me/nav', undefined, 'ann')).data;
  assert.ok(!annNav.groups.flatMap((g) => g.items || []).some((i) => i.route === 'rank'));
  // Beta keeps it
  assert.equal((await call(V, 'GET', `/api/projects/${catSite}/rank`, undefined, 'cat')).status, 200);
  assert.ok((await call(V, 'GET', '/api/me/nav', undefined, 'cat')).data.groups.flatMap((g) => g.items || []).some((i) => i.route === 'rank'));
  // audit log: the change, by whom, with the same request id the gateway returned
  const log = (await adm('GET', '/audit-log?q=client.module_override')).data.entries[0];
  assert.equal(log.admin_email, 'boss@vsi.test');
  assert.equal(log.ok, 1);
  assert.equal(log.request_id, rid);
  assert.deepEqual(log.after, { module: 'rank', override: false });

  // re-enable: access comes back
  assert.equal((await adm('PUT', `/clients/${alpha.id}/modules/rank`, { enabled: null })).status, 200);
  assert.equal((await call(V, 'GET', `/api/projects/${annSite}/rank`, undefined, 'ann')).status, 200);
  assert.ok((await call(V, 'GET', '/api/me/nav', undefined, 'ann')).data.groups.flatMap((g) => g.items || []).some((i) => i.route === 'rank'));
  s.close();
});

test('sidebar: rename + move published through the gateway reaches VSI live, then is rolled back', { skip }, async () => {
  const s = await stream('cat');
  assert.ok(await s.wait((e) => e.ev === 'hello'));
  const cfg = (await adm('GET', '/config/nav')).data;
  const nav = JSON.parse(JSON.stringify(cfg.published));
  const analyze = nav.groups.find((g) => g.id === 'analyze');
  const rank = analyze.items.splice(analyze.items.findIndex((i) => i.id === 'rank-tracking'), 1)[0];
  rank.label = 'Google Positions';
  nav.groups.find((g) => g.id === 'research').items.unshift(rank);
  assert.equal((await adm('PUT', '/config/nav/draft', { data: nav })).status, 200);
  const imp = (await adm('POST', '/config/nav/preview', {})).data.impact;
  assert.ok(imp.changes.some((c) => c.change === 'moved') && imp.changes.some((c) => c.change === 'renamed'));
  const pub = await adm('POST', '/config/nav/publish', { reason: 'research first' });
  assert.equal(pub.status, 200);
  assert.ok(await s.wait((e) => e.ev === 'config' && e.data.kind === 'nav' && e.data.version === pub.data.version));
  const live = (await call(V, 'GET', '/api/me/nav', undefined, 'cat')).data;
  assert.equal(live.groups.find((g) => g.id === 'research').items[0].label, 'Google Positions');
  assert.ok(!live.groups.find((g) => g.id === 'analyze').items.some((i) => i.route === 'rank'));
  const rb = await adm('POST', '/config/nav/rollback/1', { reason: 'undo' });
  assert.equal(rb.status, 200);
  assert.ok(await s.wait((e) => e.ev === 'config' && e.data.version === rb.data.version));
  assert.ok((await call(V, 'GET', '/api/me/nav', undefined, 'cat')).data.groups.find((g) => g.id === 'analyze').items.some((i) => i.label === 'Rank Tracking'));
  s.close();
});

test('client suspension and plan limit changes through the gateway apply to VSI at once', { skip }, async () => {
  const alpha = (await adm('GET', '/clients?q=alpha')).data.clients[0];
  assert.equal((await adm('POST', `/clients/${alpha.id}/status`, { status: 'suspended', reason: 'unpaid' })).status, 200);
  assert.equal((await call(V, 'GET', '/api/projects', undefined, 'bob')).status, 401);
  assert.equal((await call(V, 'GET', '/api/projects', undefined, 'cat')).status, 200);
  assert.equal((await adm('POST', `/clients/${alpha.id}/status`, { status: 'active', reason: 'paid' })).status, 200);
  assert.equal((await call(V, 'POST', '/api/auth/login', { email: 'bob@alpha.test', password: 'password123' }, 'bob')).status, 200);
  assert.equal((await call(V, 'POST', '/api/auth/login', { email: 'ann@alpha.test', password: 'password123' }, 'ann')).status, 200);
  // a one-website plan on the client stops members adding a second website
  const plan = (await adm('POST', '/plans', { name: 'Solo', limits: { projects: 1 } })).data.plan;
  assert.equal((await adm('PATCH', `/clients/${alpha.id}`, { planId: plan.id })).status, 200);
  assert.equal((await call(V, 'POST', '/api/projects', { domain: 'alpha-two.example' }, 'ann')).status, 403);
  await adm('PUT', `/plans/${plan.id}`, { limits: { projects: 5 } });
  assert.equal((await call(V, 'POST', '/api/projects', { domain: 'alpha-two.example' }, 'ann')).status, 200);
  // API keys can be replaced through the console (super admin) but never read back
  const put = await adm('PUT', '/secrets/SERPAPI_KEY', { value: 'serp-test-key-7788' });
  assert.equal(put.status, 200);
  assert.equal(put.data.secret.masked, '•••• 7788');
  assert.equal((await adm('GET', '/secrets/SERPAPI_KEY')).status, 404);
  assert.doesNotMatch(JSON.stringify((await adm('GET', '/integrations')).data), /serp-test-key/);
  assert.equal((await adm('DELETE', '/secrets/SERPAPI_KEY')).status, 200);
});
