// VSI Super Admin: a thin, dependency-free gateway in front of VSI's /api/admin/* API.
// - VSI owns the data and every permission check; this server never touches VSI's database.
// - The admin signs in with their VSI account. The VSI session cookie is kept here, server-side, and the
//   browser only holds this app's own HttpOnly, SameSite=Strict cookie. No VSI credential reaches page JavaScript.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = join(ROOT, 'app');
const COOKIE = 'sa_session';
const SESSION_MS = 8 * 3600_000; // admin sessions are shorter than customer sessions
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.json': 'application/json' };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const parseCookies = (h = '') => Object.fromEntries(h.split(';').map((p) => p.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));

async function readJson(req, max = 256 * 1024) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new HttpError(413, 'Request too large'); chunks.push(c); }
  if (!n) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch { throw new HttpError(400, 'Invalid JSON'); }
}

export function createAdminServer({ vsiUrl = process.env.VSI_URL || 'http://localhost:3000', fetchFn = globalThis.fetch } = {}) {
  const base = vsiUrl.replace(/\/$/, '');
  const sessions = new Map(); // sid -> { vsiCookie, user, exp }
  const attempts = new Map(); // ip -> [timestamps] for the login form
  const limited = (ip) => {
    const now = Date.now();
    const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60_000);
    attempts.set(ip, a);
    if (a.length >= 10) return true;
    a.push(now); return false;
  };

  async function vsi(path, { method = 'GET', body, cookie, reqId } = {}) {
    let r;
    try {
      r = await fetchFn(base + path, {
        method,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), accept: 'application/json', ...(reqId ? { 'x-request-id': reqId } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      console.error('[admin] VSI unreachable:', e.message);
      throw new HttpError(502, 'Cannot reach the VSI server. Check that it is running and VSI_URL is correct.');
    }
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data, setCookie: r.headers.get('set-cookie') || '' };
  }

  const sessionOf = (req) => {
    const sid = parseCookies(req.headers.cookie)[COOKIE];
    const s = sid && sessions.get(sid);
    if (!s) return null;
    if (s.exp < Date.now()) { sessions.delete(sid); return null; }
    return { sid, ...s };
  };
  const cookieFor = (req, sid, maxAge) => `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  async function api(req, res, url) {
    const method = req.method;
    if (method !== 'GET') {
      // CSRF: same rules as VSI. Cross-site forms cannot send JSON, and cross-origin fetches fail the Origin check.
      if (method !== 'DELETE' && !(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Use application/json');
      const origin = req.headers.origin;
      if (origin) { let h; try { h = new URL(origin).host; } catch { h = null; } if (h !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked'); }
    }
    const body = method === 'POST' || method === 'PUT' || method === 'PATCH' ? await readJson(req) : undefined;
    const ip = req.socket.remoteAddress || '';

    if (url.pathname === '/api/session') {
      if (method === 'POST') {
        if (limited(ip)) throw new HttpError(429, 'Too many sign-in attempts. Wait 15 minutes and try again.');
        const email = String(body.email || '').trim(), password = String(body.password || '');
        if (!email || !password) throw new HttpError(400, 'Enter your email and password');
        const login = await vsi('/api/auth/login', { method: 'POST', body: { email, password } });
        if (login.status !== 200) throw new HttpError(login.status === 429 ? 429 : login.status === 403 ? 403 : 401, login.data.error || 'Sign-in failed');
        const vsiCookie = (login.setCookie.match(/vs_session=[^;]+/) || [])[0];
        if (!vsiCookie) throw new HttpError(502, 'VSI did not return a session');
        const me = await vsi('/api/admin/me', { cookie: vsiCookie });
        if (me.status !== 200) {
          await vsi('/api/auth/logout', { method: 'POST', body: {}, cookie: vsiCookie });
          throw new HttpError(403, 'This account does not have admin access.');
        }
        const sid = randomBytes(32).toString('base64url');
        for (const [k, v] of sessions) if (v.exp < Date.now()) sessions.delete(k);
        sessions.set(sid, { vsiCookie, user: me.data.user, exp: Date.now() + SESSION_MS });
        attempts.delete(ip);
        res.setHeader('set-cookie', cookieFor(req, sid, SESSION_MS / 1000));
        return { status: 200, data: me.data };
      }
      const s = sessionOf(req);
      if (method === 'DELETE') {
        if (s) { sessions.delete(s.sid); await vsi('/api/auth/logout', { method: 'POST', body: {}, cookie: s.vsiCookie }).catch(() => {}); }
        res.setHeader('set-cookie', cookieFor(req, '', 0));
        return { status: 200, data: { ok: true } };
      }
      if (!s) return { status: 200, data: { user: null } };
      const me = await vsi('/api/admin/me', { cookie: s.vsiCookie });
      if (me.status !== 200) { sessions.delete(s.sid); return { status: 200, data: { user: null } }; }
      return { status: 200, data: me.data };
    }

    // Everything else is a VSI admin call: /api/<x> -> VSI /api/admin/<x>
    const s = sessionOf(req);
    if (!s) throw new HttpError(401, 'Please sign in');
    const sub = url.pathname.slice('/api/'.length);
    if (!/^[a-z0-9_\-/]+$/i.test(sub) || sub.includes('..') || sub.includes('//')) throw new HttpError(400, 'Bad request');
    const r = await vsi(`/api/admin/${sub}${url.search}`, { method, body, cookie: s.vsiCookie, reqId: res.getHeader('x-request-id') });
    if (r.status === 401) { sessions.delete(s.sid); res.setHeader('set-cookie', cookieFor(req, '', 0)); }
    return { status: r.status, data: r.data };
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    res.setHeader('x-request-id', randomUUID()); // same id is sent to VSI and lands in its audit log
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (url.pathname.startsWith('/api/')) {
        const out = await api(req, res, url);
        res.writeHead(out.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out.data ?? {}));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      const file = normalize(join(APP_DIR, rel));
      if (!file.startsWith(APP_DIR)) throw new HttpError(404, 'Not found');
      let buf;
      try { buf = await readFile(file); } catch { buf = await readFile(join(APP_DIR, 'index.html')); rel = 'index.html'; }
      res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream', 'cache-control': /\.(html|js|css)$/.test(rel) ? 'no-cache' : 'public, max-age=300' }).end(req.method === 'HEAD' ? undefined : buf);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: status === 500 ? 'Internal error' : e.message }));
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT) || 3100;
  createAdminServer().listen(port, () => console.log(`VSI Super Admin running at http://localhost:${port} (VSI: ${process.env.VSI_URL || 'http://localhost:3000'})`));
}
