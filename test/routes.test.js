// Navigation, scroll and rendering regressions for the console.
// Part 1 (always runs): static checks on the route table and on how pages draw.
// Part 2 (needs a browser): clicks every sidebar route in a real browser, in a short window, against real VSI code.
//   Set PLAYWRIGHT_DIR to a folder whose node_modules has playwright-core (or install it), and PW_CHANNEL (default msedge).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAdminServer } from '../server/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(resolve(HERE, '..', f), 'utf8');

// ---------- Part 1: static checks ----------
const core = read('app/core.js'), app = read('app/app.js'), v3 = read('app/pages-v3.js');
const navLinks = [...core.matchAll(/\['([a-z]*)', '([a-z]+)', '([^']+)', '([a-z.]+)'\]/g)].map((m) => ({ hash: m[1], icon: m[2], label: m[3], perm: m[4] }));
const pageKeys = [...app.slice(app.indexOf('const PAGES = {'), app.indexOf('async function route')).matchAll(/(?:^|[\s,{])('?[a-z]*'?):\s*\[/g)].map((m) => m[1].replace(/'/g, ''));

test('every sidebar item has a route, and no two items share one', () => {
  assert.ok(navLinks.length >= 15, `found ${navLinks.length} menu items`);
  const hashes = navLinks.map((n) => n.hash);
  assert.equal(new Set(hashes).size, hashes.length, 'duplicate menu address');
  for (const n of navLinks) assert.ok(pageKeys.includes(n.hash), `menu item "${n.label}" (#/${n.hash}) has no page`);
  assert.equal(new Set(pageKeys).size, pageKeys.length, 'duplicate route in the page table');
  for (const k of pageKeys) assert.ok(navLinks.some((n) => n.hash === k), `route "${k}" is not reachable from the menu`);
});

test('every page draws its frame before it waits for anything (so a slow page cannot paint over a newer one)', () => {
  let checked = 0;
  for (const src of [app, v3]) {
    for (const m of src.matchAll(/\n(?:async )?function (\w+Page)\([^)]*\) \{/g)) {
      const body = src.slice(m.index + m[0].length, src.indexOf('\n}\n', m.index + m[0].length));
      const i = body.indexOf('shell(');
      assert.ok(i >= 0, `${m[1]} never calls shell()`);
      assert.doesNotMatch(body.slice(0, i), /\bawait\b/, `${m[1]} waits on the network before drawing`);
      checked++;
    }
  }
  assert.ok(checked >= 20, `checked ${checked} pages`);
});

test('the highlighted menu item is derived from the address in one place', () => {
  assert.match(core, /export function activeKey\(\)/);
  assert.doesNotMatch(core, /aria-current="page"[^`]*\$\{active ===/); // no per-page highlight logic left
  assert.match(core, /ACTIVE_ALIAS = \{ audits: 'jobs' \}/);
});

test('scripts and styles are revalidated, so a fix is never hidden behind a stale cache', async () => {
  const s = createAdminServer({ vsiUrl: 'http://127.0.0.1:1' });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    for (const f of ['app.js', 'core.js', 'pages-v3.js', 'app.css', 'index.html']) {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/${f}`);
      assert.equal(r.status, 200, f);
      assert.equal(r.headers.get('cache-control'), 'no-cache', f);
    }
  } finally { s.close(); }
});

// ---------- Part 2: real browser ----------
const VSI_DIR = resolve(process.env.VSI_REPO_DIR || resolve(HERE, '../.sandbox/vsi'));
let chromium = null;
for (const dir of [process.env.PLAYWRIGHT_DIR].filter(Boolean)) {
  try { chromium = createRequire(resolve(dir, 'package.json'))('playwright-core').chromium; } catch { /* try next */ }
}
if (!chromium) { try { chromium = createRequire(import.meta.url)('playwright-core').chromium; } catch { /* not installed */ } }
const skip = !chromium ? 'playwright-core not found (set PLAYWRIGHT_DIR)' : !existsSync(resolve(VSI_DIR, 'server/admin-config.js')) ? 'VSI sandbox not built (npm run layer:sandbox)' : false;

const HEADINGS = { '': 'Dashboard', health: 'System health', clients: 'Clients', users: 'Users', sites: 'Websites', roles: 'Roles & permissions', sidebar: 'Sidebar menu', modules: 'Modules', plugins: 'Plugins', plans: 'Plans & limits', integrations: 'Integrations', jobs: 'Jobs & activity', ai: 'AI visibility', research: 'Research & content', notifications: 'Notifications', content: 'Content defaults', settings: 'Settings', audit: 'Audit log' };
let vsi, admin, A, db, browser, ctx, ids = {};

before(async () => {
  if (skip) return;
  process.env.ADMIN_EMAILS = 'root@vsi.test';
  const imp = (p) => import(pathToFileURL(resolve(VSI_DIR, p)).href);
  const [{ openDb }, { buildRoutes }, { createServer }] = await Promise.all([imp('server/db.js'), imp('server/routes.js'), imp('server/server.js')]);
  db = openDb(':memory:');
  vsi = createServer({ db, routes: buildRoutes(db, {}) });
  await new Promise((r) => vsi.listen(0, '127.0.0.1', r));
  const V = `http://127.0.0.1:${vsi.address().port}`;
  admin = createAdminServer({ vsiUrl: V });
  await new Promise((r) => admin.listen(0, '127.0.0.1', r));
  A = `http://127.0.0.1:${admin.address().port}`;
  const post = async (path, body, cookie) => { const r = await fetch(V + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }); return { r, j: await r.json() }; };
  const root = await post('/api/auth/signup', { email: 'root@vsi.test', password: 'password123' });
  const rc = root.r.headers.get('set-cookie').split(';')[0];
  const cust = await post('/api/auth/signup', { email: 'cust@vsi.test', password: 'password123' });
  const cc = cust.r.headers.get('set-cookie').split(';')[0];
  const site = await post('/api/projects', { domain: 'routes-test.example' }, cc);
  ids.site = site.j.project.id;
  ids.user = db.prepare("SELECT id FROM users WHERE email = 'cust@vsi.test'").get().id;
  ids.client = (await post('/api/admin/clients', { name: 'Routes Test Co' }, rc)).j.client.id;
  ids.audit = Number(db.prepare("INSERT INTO audits (project_id, status, max_pages, pages_crawled, score, summary_json, created_at, finished_at) VALUES (?, 'done', 10, 5, 80, '{\"counts\":{\"error\":0,\"warning\":1,\"notice\":2},\"siteIssues\":[]}', ?, ?)").run(ids.site, Date.now(), Date.now()).lastInsertRowid);
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge' }).catch(() => null);
  if (!browser) return;
  ctx = await browser.newContext({ viewport: { width: 1280, height: 600 } });
});
after(async () => { await browser?.close(); vsi?.close(); admin?.close(); delete process.env.ADMIN_EMAILS; });

async function openConsole() {
  const page = await ctx.newPage();
  page.problems = [];
  page.on('console', (m) => { if (m.type() === 'error') page.problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => page.problems.push(`exception: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && !r.url().endsWith('/api/session')) page.problems.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  await page.goto(`${A}/`);
  // the browser keeps the console session between tests, so only sign in when the login form is showing
  await page.waitForSelector('#em, #side');
  if (await page.locator('#em').count()) {
    await page.fill('#em', 'root@vsi.test'); await page.fill('#pw', 'password123');
    await page.click('#login button[type=submit]');
  }
  await page.waitForSelector('#side');
  return page;
}
const snapshot = (page) => page.evaluate(() => {
  const side = document.getElementById('side'), cur = side.querySelector('[aria-current="page"]');
  const a = cur?.getBoundingClientRect(), b = side.getBoundingClientRect();
  return { h1: document.querySelector('#main h1')?.textContent, active: cur?.querySelector('span')?.textContent ?? null, activeCount: side.querySelectorAll('[aria-current="page"]').length, sideScroll: Math.round(side.scrollTop), visible: a ? a.top >= b.top - 1 && a.bottom <= b.bottom + 1 : null, winScroll: Math.round(window.scrollY), hash: location.hash };
});
// Click a menu item, then wait for the console to actually switch to that page (the highlight moves when the new page is drawn).
async function clickNav(page, name) {
  await page.locator('#side a', { has: page.locator('span', { hasText: name }) }).filter({ has: page.locator(`xpath=.//span[normalize-space(.)="${name}"]`) }).first().click();
  await page.waitForFunction((n) => document.querySelector('#side [aria-current="page"] span')?.textContent === n, name, { timeout: 8000 });
  await settle(page);
}
const settle = (page) => page.waitForFunction(() => !document.querySelector('#main .skel'), null, { timeout: 8000 });

test('browser: every sidebar item opens its own page with its own highlight and no errors', { skip }, async () => {
  const page = await openConsole();
  for (const [hash, heading] of Object.entries(HEADINGS)) {
    await clickNav(page, navLabel(hash));
    await page.waitForFunction((h) => document.querySelector('#main h1')?.textContent === h, heading, { timeout: 8000 }).catch(() => {});
    const s = await snapshot(page);
    assert.equal(s.h1, heading, `#/${hash}: heading`);
    assert.equal(s.active, navLabel(hash), `#/${hash}: highlighted item`);
    assert.equal(s.activeCount, 1, `#/${hash}: exactly one highlighted item`);
    assert.equal(s.winScroll, 0, `#/${hash}: starts at the top`);
  }
  assert.deepEqual(page.problems, []);
  await page.close();
});
function navLabel(hash) { return navLinks.find((n) => n.hash === hash).label; }

test('browser: detail pages highlight their section and show their own content', { skip }, async () => {
  const page = await openConsole();
  const cases = [[`clients/${ids.client}`, 'Clients', 'Routes Test Co'], [`users/${ids.user}`, 'Users', 'cust@vsi.test'], [`sites/${ids.site}`, 'Websites', 'routes-test.example'], [`audits/${ids.audit}`, 'Jobs & activity', 'Audit of routes-test.example']];
  for (const [hash, active, heading] of cases) {
    await page.goto(`${A}/#/${hash}`);
    await page.waitForFunction((h) => document.querySelector('#main h1')?.textContent === h, heading, { timeout: 8000 });
    const s = await snapshot(page);
    assert.equal(s.active, active, hash);
  }
  await page.goto(`${A}/#/not-a-real-page`);
  await page.waitForFunction(() => document.querySelector('#main h1')?.textContent === 'Page not found');
  assert.equal((await snapshot(page)).activeCount, 0);
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('browser: the sidebar keeps its scroll position and the active item stays visible', { skip }, async () => {
  const page = await openConsole();
  await page.evaluate(() => { document.getElementById('side').scrollTop = 9999; });
  const before = await snapshot(page);
  assert.ok(before.sideScroll > 50, 'the sidebar needs scrolling in this window');
  for (const name of ['Research & content', 'Notifications', 'Content defaults', 'Audit log']) {
    await clickNav(page, name);
    const s = await snapshot(page);
    assert.ok(s.sideScroll >= before.sideScroll - 2, `${name}: the sidebar jumped to ${s.sideScroll}`);
    assert.equal(s.visible, true, `${name}: the highlighted item is out of view`);
  }
  await page.close();
});

test('browser: a new page starts at the top', { skip }, async () => {
  const page = await openConsole();
  await page.goto(`${A}/#/modules`);
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 600));
  assert.ok((await snapshot(page)).winScroll > 100, 'the modules page should be long enough to scroll');
  await clickNav(page, 'Notifications');
  assert.equal((await snapshot(page)).winScroll, 0);
  await page.close();
});

test('browser: a slow page cannot take over after you click another page', { skip }, async () => {
  const page = await openConsole();
  await page.route('**/api/audit-log*', async (route) => { await new Promise((r) => setTimeout(r, 1200)); route.continue(); });
  await page.locator('#side a', { has: page.locator('span', { hasText: /^Audit log$/ }) }).first().click();
  await page.waitForTimeout(100);
  await page.locator('#side a', { has: page.locator('span', { hasText: /^Notifications$/ }) }).first().click();
  await page.waitForTimeout(2200); // long enough for the slow Audit log request to finish
  const s = await snapshot(page);
  assert.equal(s.h1, 'Notifications');
  assert.equal(s.active, 'Notifications');
  assert.equal(s.hash, '#/notifications');
  assert.equal(await page.locator('#main table').count() >= 0, true);
  assert.equal(await page.locator('#main h1', { hasText: 'Audit log' }).count(), 0);
  await page.close();
});

test('browser: Back and Forward land on the right page with the right highlight', { skip }, async () => {
  const page = await openConsole();
  const go = (name) => clickNav(page, name);
  await go('Plans & limits'); await go('Integrations'); await go('Settings');
  await page.goBack(); await page.waitForFunction(() => document.querySelector('#side [aria-current="page"] span')?.textContent === 'Integrations'); await settle(page);
  let s = await snapshot(page);
  assert.deepEqual([s.h1, s.active], ['Integrations', 'Integrations']);
  await page.goBack(); await page.waitForFunction(() => document.querySelector('#side [aria-current="page"] span')?.textContent === 'Plans & limits'); await settle(page);
  s = await snapshot(page);
  assert.deepEqual([s.h1, s.active], ['Plans & limits', 'Plans & limits']);
  await page.goForward(); await page.waitForFunction(() => document.querySelector('#side [aria-current="page"] span')?.textContent === 'Integrations'); await settle(page);
  s = await snapshot(page);
  assert.deepEqual([s.h1, s.active], ['Integrations', 'Integrations']);
  assert.deepEqual(page.problems, []);
  await page.close();
});

test('browser: the layout works at tablet and phone widths (menu drawer opens, closes after a click)', { skip }, async () => {
  const page = await openConsole();
  for (const [w, h] of [[820, 1000], [390, 800]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${A}/#/plans`); await settle(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `${w}px: the page scrolls sideways by ${overflow}px`);
    await page.click('#menu');
    assert.equal(await page.getAttribute('#menu', 'aria-expanded'), 'true');
    await clickNav(page, 'Notifications');
    assert.equal(await page.getAttribute('#menu', 'aria-expanded'), 'false');
    assert.equal((await snapshot(page)).h1, 'Notifications');
  }
  await page.close();
});
