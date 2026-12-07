// End-to-end tests: this Super Admin gateway in front of a REAL in-memory VSI instance (no mocked VSI).
// VSI comes from the sandbox (a clone of VSI with the admin layer applied, built by scripts/layer.mjs). Your real VSI
// checkout is never touched. Set VSI_REPO_DIR to test against another VSI that already has the layer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAdminServer } from '../server/server.js';

const VSI_DIR = resolve(process.env.VSI_REPO_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '../.sandbox/vsi'));
const hasVsi = existsSync(resolve(VSI_DIR, 'server/admin.js'));
const skip = hasVsi ? false : `VSI sandbox with the admin layer not found at ${VSI_DIR} (run: npm run layer:sandbox)`;

let vsi, admin, vsiBase, adminBase, db;
const jar = {};

before(async () => {
  if (!hasVsi) return;
  process.env.ADMIN_EMAILS = 'owner@vsi.test';
  const imp = (p) => import(pathToFileURL(resolve(VSI_DIR, p)).href);
  const [{ openDb }, { buildRoutes }, { createServer }] = await Promise.all([imp('server/db.js'), imp('server/routes.js'), imp('server/server.js')]);
  db = openDb(':memory:');
  vsi = createServer({ db, routes: buildRoutes(db, {}) });
  await new Promise((r) => vsi.listen(0, '127.0.0.1', r));
  vsiBase = `http://127.0.0.1:${vsi.address().port}`;
  admin = createAdminServer({ vsiUrl: vsiBase });
  await new Promise((r) => admin.listen(0, '127.0.0.1', r));
  adminBase = `http://127.0.0.1:${admin.address().port}`;
  // real accounts created through VSI's own sign-up
  for (const [email, who] of [['owner@vsi.test', 'v-owner'], ['client@vsi.test', 'v-client']]) {
    const r = await call(vsiBase, 'POST', '/api/auth/signup', { email, password: 'password123' }, who);
    assert.equal(r.status, 200);
  }
});
after(() => { vsi?.close(); admin?.close(); delete process.env.ADMIN_EMAILS; });

async function call(base, method, path, body, who) {
  const res = await fetch(base + path, {
    method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(jar[who] ? { cookie: jar[who] } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc) jar[who] = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
}
const A = (method, path, body, who = 'a-owner') => call(adminBase, method, path, body, who);

test('serves the console with strict security headers', { skip }, async () => {
  const r = await fetch(adminBase + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(await r.text(), /Super Admin/);
});

test('a customer account is refused at sign-in and holds no session', { skip }, async () => {
  const r = await A('POST', '/api/session', { email: 'client@vsi.test', password: 'password123' }, 'a-client');
  assert.equal(r.status, 403);
  assert.match(r.data.error, /admin access/);
  assert.equal((await A('GET', '/api/overview', undefined, 'a-client')).status, 401);
  assert.equal((await A('POST', '/api/session', { email: 'owner@vsi.test', password: 'wrong' }, 'x')).status, 401);
});

test('admin signs in; browser gets only an HttpOnly SameSite=Strict cookie, never the VSI session', { skip }, async () => {
  const r = await A('POST', '/api/session', { email: 'owner@vsi.test', password: 'password123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'super_admin');
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^sa_session=/);
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  assert.doesNotMatch(sc, /vs_session/);
  assert.equal((await A('GET', '/api/session')).data.user.email, 'owner@vsi.test');
});

test('cross-origin writes are blocked (CSRF)', { skip }, async () => {
  const res = await fetch(adminBase + '/api/modules/pagespeed', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: jar['a-owner'] }, body: JSON.stringify({ enabled: false, reason: 'csrf' }) });
  assert.equal(res.status, 403);
  const form = await fetch(adminBase + '/api/modules/pagespeed', { method: 'PUT', headers: { 'content-type': 'text/plain', cookie: jar['a-owner'] }, body: 'x' });
  assert.equal(form.status, 415);
});

test('turning a module off in the console changes real VSI behaviour for the customer', { skip }, async () => {
  assert.equal((await call(vsiBase, 'GET', '/api/keywords/saved', undefined, 'v-client')).status, 200);
  const off = await A('PUT', '/api/modules/keywords', { enabled: false, reason: 'live propagation test' });
  assert.equal(off.status, 200);
  const blocked = await call(vsiBase, 'GET', '/api/keywords/saved', undefined, 'v-client');
  assert.equal(blocked.status, 403);
  assert.ok((await call(vsiBase, 'GET', '/api/me/modules', undefined, 'v-client')).data.disabled.includes('keywords'));
  await A('PUT', '/api/modules/keywords', { enabled: true });
  assert.equal((await call(vsiBase, 'GET', '/api/keywords/saved', undefined, 'v-client')).status, 200);
});

test('suspending a client in the console signs them out of VSI and blocks sign-in', { skip }, async () => {
  const id = db.prepare("SELECT id FROM users WHERE email = 'client@vsi.test'").get().id;
  assert.equal((await A('POST', `/api/users/${id}/status`, { status: 'suspended', reason: 'e2e test' })).status, 200);
  assert.equal((await call(vsiBase, 'GET', '/api/projects', undefined, 'v-client')).status, 401);
  assert.equal((await call(vsiBase, 'POST', '/api/auth/login', { email: 'client@vsi.test', password: 'password123' }, 'v-client')).status, 403);
  await A('POST', `/api/users/${id}/status`, { status: 'active', reason: 'e2e done' });
  assert.equal((await call(vsiBase, 'POST', '/api/auth/login', { email: 'client@vsi.test', password: 'password123' }, 'v-client')).status, 200);
});

test('overview and audit log come from the real database', { skip }, async () => {
  const o = await A('GET', '/api/overview?days=30');
  assert.equal(o.status, 200);
  assert.equal(o.data.totals.users, 2);
  assert.equal(o.data.billing.enabled, false);
  const log = await A('GET', '/api/audit-log');
  const actions = log.data.entries.map((e) => e.action);
  assert.ok(actions.includes('module.update') && actions.includes('user.status'));
  assert.ok(log.data.entries.every((e) => e.admin_email === 'owner@vsi.test'));
});

test('path traversal and unknown routes are refused', { skip }, async () => {
  const r = await fetch(adminBase + '/api/users%2F..%2F..%2Fauth', { headers: { cookie: jar['a-owner'] } });
  assert.ok([400, 404].includes(r.status));
  const f = await fetch(adminBase + '/../server/server.js');
  assert.doesNotMatch(await f.text(), /createAdminServer/);
});

test('sign-out ends the admin session and the VSI session behind it', { skip }, async () => {
  assert.equal((await A('DELETE', '/api/session')).status, 200);
  assert.equal((await A('GET', '/api/overview')).status, 401);
  assert.equal((await A('GET', '/api/session')).data.user, null);
});

test('through the gateway: admin adds a website, switches it off, and deletes a client with safeguards', { skip }, async () => {
  await A('POST', '/api/session', { email: 'owner@vsi.test', password: 'password123' });
  const created = await A('POST', '/api/users', { email: 'gateway-client@vsi.test', name: 'Gateway Client', tempPassword: true });
  assert.equal(created.status, 200);
  assert.ok(created.data.tempPassword);
  const uid = created.data.user.id;
  const site = await A('POST', '/api/projects', { userId: uid, domain: 'gateway-site.example' });
  assert.equal(site.status, 200);
  const pid = site.data.project.id;
  assert.equal((await A('PATCH', `/api/projects/${pid}`, { disabled: true, reason: 'gateway test' })).status, 200);
  const login = await call(vsiBase, 'POST', '/api/auth/login', { email: 'gateway-client@vsi.test', password: created.data.tempPassword }, 'v-gw');
  assert.equal(login.status, 200);
  assert.equal((await call(vsiBase, 'GET', `/api/projects/${pid}/audits`, undefined, 'v-gw')).status, 403);
  assert.equal((await A('DELETE', `/api/users/${uid}?confirm=nope&reason=testing%20delete`)).status, 400);
  const del = await A('DELETE', `/api/users/${uid}?confirm=gateway-client%40vsi.test&reason=testing%20delete`);
  assert.equal(del.status, 200);
  assert.equal(del.data.websitesDeleted, 1);
  assert.equal((await call(vsiBase, 'GET', '/api/projects', undefined, 'v-gw')).status, 401);
});

test('audit log can be filtered by result and period through the gateway', { skip }, async () => {
  const all = await A('GET', '/api/audit-log?limit=100');
  const refused = await A('GET', '/api/audit-log?result=refused&limit=100');
  assert.equal(refused.status, 200);
  assert.ok(refused.data.entries.every((e) => e.ok === 0));
  assert.ok(all.data.total >= refused.data.total);
  assert.equal((await A('GET', '/api/audit-log?days=1')).status, 200);
  await A('DELETE', '/api/session');
});
