#!/usr/bin/env node
// Local development: starts a SANDBOX copy of VSI (with the admin layer applied, its own database, port 3200) and
// this Super Admin app (port 3100) pointed at it. Your real VSI checkout and database are never touched.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = join(ROOT, '.sandbox', 'vsi');
const run = (...a) => { const r = spawnSync(process.execPath, [join(ROOT, 'scripts/layer.mjs'), ...a], { cwd: ROOT, stdio: 'inherit' }); if (r.status) process.exit(r.status); };
if (!existsSync(SANDBOX)) run('sandbox');

const env = {};
const f = join(ROOT, '.env');
if (existsSync(f)) for (const l of readFileSync(f, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
const adminEmail = env.ADMIN_SEED_EMAIL;
if (!adminEmail) { console.error('Set ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD in .env (see .env.example).'); process.exit(1); }
run('seed');

const vsiPort = env.SANDBOX_VSI_PORT || '3200', adminPort = env.PORT || '3100';
const vsi = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/server.js'], {
  cwd: SANDBOX, stdio: 'inherit',
  env: { ...process.env, PORT: vsiPort, ADMIN_EMAILS: adminEmail, APP_URL: `http://localhost:${vsiPort}` },
});
const admin = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/server.js'], {
  cwd: ROOT, stdio: 'inherit', env: { ...process.env, PORT: adminPort, VSI_URL: `http://localhost:${vsiPort}` },
});
const stop = () => { vsi.kill(); admin.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
vsi.on('exit', (c) => { console.error(`Sandbox VSI exited (${c}).`); admin.kill(); process.exit(c ?? 1); });
console.log(`\nSandbox VSI: http://localhost:${vsiPort}/app/   Super Admin: http://localhost:${adminPort}\n`);
