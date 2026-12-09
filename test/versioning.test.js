// The console asks for every script and stylesheet with a per-deploy version, so a CDN cannot serve the previous console.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminServer } from '../server/server.js';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'app');
let server, A;
before(async () => { server = createAdminServer({ vsiUrl: 'http://127.0.0.1:9' }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); A = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());

test('the console page versions every script and stylesheet and allows only its own import map in the CSP', async () => {
  const res = await fetch(`${A}/`);
  assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-cache');
  const html = await res.text();
  const v = /src="app\.js\?v=([0-9a-f]{10})"/.exec(html)?.[1];
  assert.ok(v, 'entry script versioned');
  for (const m of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) assert.ok(m[1].endsWith(`.css?v=${v}`), m[1]);
  const mapText = /<script type="importmap">(.*?)<\/script>/s.exec(html)[1];
  const map = JSON.parse(mapText).imports;
  const js = readdirSync(APP).filter((n) => n.endsWith('.js'));
  assert.ok(js.includes('core.js') && js.includes('pages-v3.js'));
  for (const n of js) assert.equal(map[`/${n}`], `/${n}?v=${v}`);
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
  // CSP: exactly this import map is allowed (by hash); scripts are still limited to 'self'
  const csp = res.headers.get('content-security-policy');
  const hash = createHash('sha256').update(mapText).digest('base64');
  assert.ok(csp.includes(`script-src 'self' 'sha256-${hash}'`), csp);
  assert.ok(!csp.includes('unsafe-inline'));
  // versioned addresses serve the real files
  for (const f of ['app.js', 'core.js', 'app.css']) assert.equal((await fetch(`${A}/${f}?v=${v}`)).status, 200, f);
});

test('unknown paths still fall back to the (versioned) page, and the health check is untouched', async () => {
  const html = await (await fetch(`${A}/clients/12`)).text();
  assert.match(html, /app\.js\?v=[0-9a-f]{10}/);
  assert.equal(await (await fetch(`${A}/healthz`)).text(), 'ok');
});
