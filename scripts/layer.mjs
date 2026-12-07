#!/usr/bin/env node
// Manages the "VSI admin layer": the small server-side change VSI itself needs so that the Super Admin can really
// control it (module switches, suspension, plan limits, roles, audit log). It lives in this repo as
//   vsi-admin-layer/files/**            new VSI files (server/admin.js and its tests)
//   vsi-admin-layer/vsi-integration.patch  edits to existing VSI files, made against BASE_COMMIT
// This script never writes to your VSI checkout unless you run `apply` on it.
//
//   node scripts/layer.mjs ensure             create the sandbox only if it does not exist yet
//   node scripts/layer.mjs sandbox            clone VSI (read-only source) into .sandbox/vsi and apply the layer
//   node scripts/layer.mjs export             copy edits made in the sandbox back into vsi-admin-layer/
//   node scripts/layer.mjs apply <vsi-dir>    apply the layer to a VSI checkout (you run this, on purpose)
//   node scripts/layer.mjs seed               create/refresh the admin account in the sandbox database
//   node scripts/layer.mjs test               run the VSI test suite inside the sandbox
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, readFileSync, writeFileSync, cpSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LAYER = join(ROOT, 'vsi-admin-layer');
const SANDBOX = join(ROOT, '.sandbox', 'vsi');
const BASE = readFileSync(join(LAYER, 'BASE_COMMIT'), 'utf8').trim();
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function loadEnv() {
  const f = join(ROOT, '.env');
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function walk(dir) {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
}
function applyLayer(target) {
  for (const f of walk(join(LAYER, 'files'))) {
    const rel = relative(join(LAYER, 'files'), f);
    mkdirSync(dirname(join(target, rel)), { recursive: true });
    cpSync(f, join(target, rel));
  }
  const patch = join(LAYER, 'vsi-integration.patch');
  if (readFileSync(patch, 'utf8').trim()) git(target, 'apply', '--whitespace=nowarn', patch);
}

const [cmd, arg] = process.argv.slice(2);
loadEnv();

if (cmd === 'ensure') {
  if (!existsSync(SANDBOX)) await import('node:child_process').then(({ spawnSync }) => { const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'sandbox'], { stdio: 'inherit' }); if (r.status) process.exit(r.status); });
} else if (cmd === 'sandbox') {
  const src = resolve(process.env.VSI_SOURCE_DIR || join(ROOT, '..', 'vsi-valgrow-search'));
  if (!existsSync(join(src, '.git'))) throw new Error(`VSI checkout not found at ${src}. Set VSI_SOURCE_DIR in .env.`);
  rmSync(SANDBOX, { recursive: true, force: true });
  mkdirSync(dirname(SANDBOX), { recursive: true });
  // A local clone only reads from the source; the source checkout is never modified.
  git(ROOT, 'clone', '--quiet', '--no-hardlinks', src, SANDBOX);
  try { git(SANDBOX, 'checkout', '--quiet', BASE); } catch { throw new Error(`Commit ${BASE} is not in ${src}. Update the VSI checkout (git fetch) or re-base the layer.`); }
  git(SANDBOX, 'config', 'user.name', 'sandbox'); git(SANDBOX, 'config', 'user.email', 'sandbox@localhost');
  applyLayer(SANDBOX);
  console.log(`Sandbox ready: ${SANDBOX} (VSI @ ${BASE.slice(0, 7)} + admin layer). Source checkout untouched.`);
} else if (cmd === 'export') {
  if (!existsSync(SANDBOX)) throw new Error('No sandbox. Run: node scripts/layer.mjs sandbox');
  // New files = untracked files under server/ and app/ in the sandbox; edits to VSI's own files go into the patch.
  const fresh = git(SANDBOX, 'ls-files', '--others', '--exclude-standard', '--', 'server', 'app').split(/\r?\n/).filter(Boolean);
  const patch = git(SANDBOX, 'diff', BASE, '--', '.');
  writeFileSync(join(LAYER, 'vsi-integration.patch'), patch);
  rmSync(join(LAYER, 'files'), { recursive: true, force: true });
  for (const f of fresh) { mkdirSync(dirname(join(LAYER, 'files', f)), { recursive: true }); cpSync(join(SANDBOX, f), join(LAYER, 'files', f)); }
  console.log(`Exported layer: ${patch.split(/\n/).length} patch lines, ${fresh.length} new files (${fresh.join(', ')}).`);
} else if (cmd === 'apply') {
  if (!arg) throw new Error('Usage: node scripts/layer.mjs apply <path-to-vsi>');
  const dir = resolve(arg);
  if (!existsSync(join(dir, 'server', 'routes.js'))) throw new Error(`${dir} does not look like a VSI checkout`);
  if (existsSync(join(dir, 'server', 'admin.js'))) throw new Error('The admin layer is already applied there.');
  if (git(dir, 'status', '--porcelain', '--', 'server', 'app').trim()) throw new Error('That VSI checkout has uncommitted changes in server/ or app/. Commit or stash them first.');
  applyLayer(dir);
  console.log(`Admin layer applied to ${dir}. Review with "git diff", run its tests, then commit it yourself.`);
} else if (cmd === 'seed') {
  // Creates the admin account in the SANDBOX database (never your real VSI data).
  const email = process.env.ADMIN_SEED_EMAIL, password = process.env.ADMIN_SEED_PASSWORD;
  if (!email || !password) throw new Error('Set ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD in .env');
  const db = await (await import(new URL(`file:///${join(SANDBOX, 'server/db.js').replace(/\\/g, '/')}`).href)).openDb(join(SANDBOX, 'data', 'valgrow.db'));
  const { hashPassword } = await import(`file:///${join(SANDBOX, 'server/auth.js').replace(/\\/g, '/')}`);
  const u = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (u) db.prepare('UPDATE users SET pw_hash = ?, status = ? WHERE id = ?').run(hashPassword(password), 'active', u.id);
  else db.prepare('INSERT INTO users (email, name, pw_hash, created_at) VALUES (?,?,?,?)').run(email.toLowerCase(), 'VSI Super Admin', hashPassword(password), Date.now());
  console.log(`Admin account ${u ? 'refreshed' : 'created'} in the sandbox database: ${email}`);
} else if (cmd === 'test') {
  if (!existsSync(SANDBOX)) throw new Error('No sandbox. Run: node scripts/layer.mjs sandbox');
  const r = spawnSync('npm', ['test'], { cwd: SANDBOX, stdio: 'inherit', shell: true });
  process.exit(r.status ?? 1);
} else {
  console.log('Usage: node scripts/layer.mjs <sandbox|export|apply <vsi-dir>|seed|test>');
  process.exit(cmd ? 1 : 0);
}
