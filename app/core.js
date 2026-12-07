// VSI Super Admin core: shared state, helpers, dialogs, the page shell and the list view used by every page.
// Every number and action goes through /api/* on this server, which forwards to VSI's /api/admin/*.
// VSI enforces permissions; the UI only hides what you cannot do.
export const root = document.getElementById('root');
export const dlg = document.getElementById('dlg');
export const state = { me: null, perms: [], timer: null };
let router = () => {};
export const setRouter = (fn) => { router = fn; };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const dt = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const ago = (t) => {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
const can = (p) => state.perms.includes('*') || state.perms.includes(p);
export const ROLE_LABEL = { super_admin: 'Super Admin', admin: 'Admin', manager: 'Manager', support: 'Support', analyst: 'Analyst', viewer: 'Viewer', user: 'Customer' };

const ICONS = {
  overview: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 4v4h6V4z"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.8.6 3 2.3 3.5 5.2"/>',
  sites: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  roles: '<path d="M12 3l7 3v6c0 4.2-2.9 7.7-7 9-4.1-1.3-7-4.8-7-9V6z"/><path d="m9 12 2 2 4-4"/>',
  modules: '<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="2.5"/>',
  integrations: '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>',
  plans: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  content: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  audit: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  health: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  out: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17.5v.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  audits: '<path d="M9 11l2 2 4-4"/><rect x="4" y="4" width="16" height="16" rx="3"/>',
  ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18 15l.8 2 2 .8-2 .8L18 20l-.8-2-2-.8 2-.8z"/>',
  research: '<circle cx="10" cy="10" r="6"/><path d="m21 21-6-6M8 10h4M10 8v4"/>',
  org: '<path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2M17 13h0M17 17h0"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M5.5 8h1.5M5.5 11h1.5M5.5 14h1.5"/>',
  plug: '<path d="M8 3v5M16 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
  jobs: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M7 13h10M7 17h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  collapse: '<path d="M15 6l-6 6 6 6"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
};
const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

async function api(method, path, body) {
  const r = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/session') { state.me = null; renderLogin('Your session ended. Sign in again.'); throw new Error('Please sign in'); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}
function toast(msg, bad = false, action = null) {
  const el = Object.assign(document.createElement('div'), { className: 'toast' + (bad ? ' bad' : '') });
  el.append(Object.assign(document.createElement('span'), { textContent: msg }));
  if (action) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'toast-act', textContent: action.label });
    b.addEventListener('click', () => { el.remove(); action.run(); });
    el.append(b);
  }
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), action ? 9000 : 4500);
}
async function busy(btn, fn) {
  btn?.classList.add('busy'); btn?.setAttribute('aria-busy', 'true');
  try { return await fn(); } finally { btn?.classList.remove('busy'); btn?.removeAttribute('aria-busy'); }
}

// Confirmation dialog. reason: require a written reason (sent to VSI's audit log). typed: require typing a value.
function confirmDlg({ title, body = '', confirm = 'Confirm', danger = false, reason = false, typed = null, fields = '' }) {
  return new Promise((resolve) => {
    dlg.innerHTML = `<form method="dialog" novalidate>
      <h2 id="dlg-title">${esc(title)}</h2>${body ? `<p>${body}</p>` : ''}${fields}
      ${typed ? `<div class="field"><label for="dlg-typed">Type <span class="mono">${esc(typed)}</span> to confirm</label><input id="dlg-typed" type="text" autocomplete="off" spellcheck="false"></div>` : ''}
      ${reason ? '<div class="field"><label for="dlg-reason">Reason</label><textarea id="dlg-reason" placeholder="Why are you making this change? Saved in the audit log." maxlength="300"></textarea></div>' : ''}
      <div class="acts"><button type="button" class="btn" value="cancel" data-x>Cancel</button><button type="submit" class="btn ${danger ? 'danger' : 'pri'}" value="ok">${esc(confirm)}</button></div></form>`;
    const f = dlg.querySelector('form');
    dlg.querySelector('[data-x]').addEventListener('click', () => { dlg.close(); });
    const done = (v) => { dlg.removeEventListener('close', onClose); resolve(v); };
    const onClose = () => done(null);
    dlg.addEventListener('close', onClose);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const out = Object.fromEntries([...f.querySelectorAll('[name]')].filter((el) => el.type !== 'radio' || el.checked).map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
      if (typed) { const t = f.querySelector('#dlg-typed'); if (t.value.trim() !== typed) { t.setAttribute('aria-invalid', 'true'); t.focus(); return; } }
      if (reason) { const r = f.querySelector('#dlg-reason'); if (r.value.trim().length < 3) { r.setAttribute('aria-invalid', 'true'); r.focus(); return; } out.reason = r.value.trim(); }
      dlg.removeEventListener('close', onClose);
      dlg.close();
      resolve(out);
    });
    dlg.showModal();
    (f.querySelector('input, textarea') || f.querySelector('[type=submit]')).focus();
  });
}
function infoDlg(title, html) {
  dlg.innerHTML = `<form method="dialog"><h2 id="dlg-title">${esc(title)}</h2>${html}<div class="acts"><button class="btn pri" value="ok">Done</button></div></form>`;
  dlg.showModal();
}

const loadingHtml = (rows = 4) => `<div class="loading">${'<div class="skel"></div>'.repeat(rows)}</div>`;
const errHtml = (e) => `<div class="err-box">${esc(e.message)}</div>`;
const statusTag = (s) => (s === 'suspended' ? '<span class="tag bad">Suspended</span>' : '<span class="tag ok">Active</span>');
const roleTag = (r) => `<span class="tag ${r === 'super_admin' ? 'gold' : r === 'user' ? '' : 'info'}">${esc(ROLE_LABEL[r] || r)}</span>`;

// ---------- login ----------
function renderLogin(msg = '') {
  clearInterval(state.timer);
  root.innerHTML = `<main class="login">
    <section class="art"><a class="brand" href="#/" aria-label="ValGrow Search Intelligence"><img src="brand/logo.png" alt=""><span class="wm">ValGrow Search<small>Intelligence</small></span></a>
      <div><h1>Super Admin Control Center</h1><p>Manage accounts, websites, features, plans and platform settings for ValGrow Search Intelligence.</p>
      <ul><li>${ic('check')}Changes apply to the live app straight away</li><li>${ic('check')}Every sensitive change is recorded in the audit log</li><li>${ic('check')}Access is checked on the server for every action</li></ul></div>
      <p class="note">Admins only. Sign-in uses your VSI account.</p></section>
    <section class="pane"><form id="login" novalidate>
      <h2>Sign in</h2>
      ${msg ? `<div class="err-box" role="alert">${esc(msg)}</div>` : ''}
      <div class="field"><label for="em">Email</label><input id="em" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn pri" type="submit">Sign in</button>
      <p class="note">Accounts without admin access are refused. Signed in with Google on VSI? Set a password in VSI Settings first.</p>
    </form></section></main>`;
  const f = document.getElementById('login');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f));
    for (const el of f.querySelectorAll('input')) el.setAttribute('aria-invalid', String(!el.value));
    if (!body.email || !body.password) return;
    const btn = f.querySelector('button');
    try {
      const me = await busy(btn, () => api('POST', '/session', body));
      state.me = me.user; state.perms = me.permissions || [];
      location.hash = '#/'; router();
    } catch (err) { renderLogin(err.message); document.getElementById('em').value = body.email; }
  });
  document.getElementById('em').focus();
}

// ---------- shell ----------
const NAV = [
  ['Platform', [['', 'overview', 'Dashboard', 'overview.read'], ['health', 'health', 'System health', 'health.read']]],
  ['Customers', [['clients', 'org', 'Clients', 'clients.read'], ['users', 'clients', 'Users', 'users.read'], ['sites', 'sites', 'Websites', 'projects.read'], ['roles', 'roles', 'Roles & permissions', 'users.read']]],
  ['Product', [['sidebar', 'sidebar', 'Sidebar menu', 'nav.read'], ['modules', 'modules', 'Modules', 'modules.read'], ['plugins', 'plug', 'Plugins', 'modules.read'], ['plans', 'plans', 'Plans & limits', 'plans.read'], ['integrations', 'integrations', 'Integrations', 'integrations.read']]],
  ['Monitor', [['jobs', 'jobs', 'Jobs & activity', 'jobs.read'], ['ai', 'ai', 'AI visibility', 'projects.read'], ['research', 'research', 'Research & content', 'projects.read']]],
  ['Operations', [['notifications', 'bell', 'Notifications', 'notifications.read'], ['content', 'content', 'Content defaults', 'settings.read'], ['settings', 'settings', 'Settings', 'settings.read'], ['audit', 'audit', 'Audit log', 'audit.read']]],
];
const navStore = { get: () => { try { return localStorage.getItem('sa_nav') === 'min'; } catch { return false; } }, set: (v) => { try { localStorage.setItem('sa_nav', v ? 'min' : ''); } catch { /* storage blocked */ } } };
// The highlighted menu item always comes from the address, in one place, so a page can never highlight another page's item.
// Detail pages highlight their list (clients/1 -> Clients); audits/12 belongs to Jobs & activity.
const ACTIVE_ALIAS = { audits: 'jobs' };
export function activeKey() {
  const seg = location.hash.replace(/^#\/?/, '').split('?')[0].split('/')[0];
  return ACTIVE_ALIAS[seg] ?? seg;
}
const sideLinks = () => [...document.querySelectorAll('#side a[data-nav]')];
// Keep the highlighted item inside the sidebar's own scroll area without moving anything else.
function revealActive(side, cur) {
  if (!cur) return;
  const a = cur.getBoundingClientRect(), b = side.getBoundingClientRect();
  if (a.top < b.top) side.scrollTop -= b.top - a.top + 8;
  else if (a.bottom > b.bottom) side.scrollTop += a.bottom - b.bottom + 8;
}
function buildFrame() {
  const nav = NAV.map(([t, items]) => {
    const vis = items.filter((it) => can(it[3]));
    return vis.length ? `<h2>${t}</h2>${vis.map(([h, i, l]) => `<a href="#/${h}" data-nav="${h}" title="${esc(l)}">${ic(i)}<span>${l}</span></a>`).join('')}` : '';
  }).join('');
  const min = navStore.get();
  root.innerHTML = `<div class="shell${min ? ' min' : ''}" data-user="${esc(state.me.email)}">
    <header class="top"><button class="btn sm menu-btn" id="menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="side">${ic('menu')}</button>
      <a class="brand" href="#/" aria-label="ValGrow Search Intelligence, Super Admin"><img src="brand/logo.png" alt=""><span class="wm">ValGrow Search<small>Intelligence</small></span><span class="tag gold">Super Admin</span></a>
      <div class="gsearch" role="search"><label class="search">${ic('search')}<span class="sr">Search clients, users and websites</span><input type="search" id="gq" placeholder="Search clients, users, websites" autocomplete="off" aria-controls="gres" aria-expanded="false"></label><div class="gres" id="gres" role="listbox" hidden></div></div>
      <span class="grow"></span>
      <div class="who"><span>${esc(state.me.email)}</span>${roleTag(state.me.role)}<button class="btn sm" id="out" type="button" aria-label="Sign out" title="Sign out">${ic('out')}<span>Sign out</span></button></div></header>
    <nav class="side" id="side" aria-label="Admin sections">${nav}<button class="side-min" id="side-min" type="button" aria-pressed="${min}" title="${min ? 'Expand the menu' : 'Collapse the menu'}">${ic('collapse')}<span>${min ? 'Expand' : 'Collapse menu'}</span></button></nav>
    <main class="main" id="main" tabindex="-1"></main></div>`;
  document.getElementById('out').addEventListener('click', async () => { await api('DELETE', '/session').catch(() => {}); state.me = null; renderLogin(); });
  const side = document.getElementById('side'), menu = document.getElementById('menu');
  menu.addEventListener('click', () => { const o = side.classList.toggle('open'); menu.setAttribute('aria-expanded', String(o)); });
  side.addEventListener('click', (e) => { if (e.target.closest('a')) { side.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); } });
  document.getElementById('side-min').addEventListener('click', () => { navStore.set(!navStore.get()); root.querySelector('.shell').classList.toggle('min'); const b = document.getElementById('side-min'); const m = navStore.get(); b.setAttribute('aria-pressed', String(m)); b.title = m ? 'Expand the menu' : 'Collapse the menu'; b.querySelector('span').textContent = m ? 'Expand' : 'Collapse menu'; });
  bindSearch();
}
// The page frame (top bar, sidebar) is built once per sign-in. Later calls only swap the content and move the
// highlight, so the sidebar keeps its scroll position and the search box keeps its text.
function shell(_active, html) {
  const frame = root.querySelector('.shell');
  if (!frame || !document.getElementById('main') || frame.dataset.user !== state.me.email) buildFrame();
  const active = activeKey();
  const side = document.getElementById('side'), main = document.getElementById('main');
  // Every page gets its own fresh container. A page that finishes loading after the user has moved on writes into
  // its old (now detached) container, so it can never appear inside the page the user is looking at.
  const pg = document.createElement('div');
  pg.className = 'pg';
  pg.innerHTML = html;
  main.replaceChildren(pg);
  let cur = null;
  for (const a of sideLinks()) {
    const on = a.dataset.nav === active;
    if (on) { a.setAttribute('aria-current', 'page'); cur = a; } else a.removeAttribute('aria-current');
  }
  revealActive(side, cur);
  window.scrollTo(0, 0); main.scrollTop = 0; // a new page always starts at the top
  const label = cur?.getAttribute('title');
  document.title = `${label ? `${label} | ` : ''}Super Admin | ValGrow Search Intelligence`;
  return pg;
}
let searchDocBound = false;
function bindSearch() {
  const q = document.getElementById('gq'), box = document.getElementById('gres');
  let t, seq = 0;
  const close = () => { box.hidden = true; q.setAttribute('aria-expanded', 'false'); };
  q.addEventListener('input', () => {
    clearTimeout(t);
    const v = q.value.trim();
    if (v.length < 2) { close(); return; }
    t = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await api('GET', `/search?q=${encodeURIComponent(v)}`);
        if (my !== seq) return;
        const group = (title, items, href, line) => (items.length ? `<div class="gr-h">${title}</div>${items.map((x) => `<a role="option" href="${href(x)}">${line(x)}</a>`).join('')}` : '');
        const html = group('Clients', r.clients, (c) => `#/clients/${c.id}`, (c) => `${ic('org')}<span>${esc(c.name)}</span>${c.status === 'suspended' ? '<span class="tag bad">Suspended</span>' : ''}`)
          + group('Users', r.users, (u) => `#/users/${u.id}`, (u) => `${ic('user')}<span>${esc(u.email)}<small>${esc(u.name || '')}</small></span>`)
          + group('Websites', r.websites, (w) => `#/sites/${w.id}`, (w) => `${ic('sites')}<span>${esc(w.domain)}<small>${esc(w.owner_email)}</small></span>`);
        box.innerHTML = html || '<div class="gr-empty">Nothing found</div>';
        box.hidden = false; q.setAttribute('aria-expanded', 'true');
      } catch { close(); }
    }, 200);
  });
  q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { q.value = ''; close(); } if (e.key === 'ArrowDown') { box.querySelector('a')?.focus(); e.preventDefault(); } });
  box.addEventListener('keydown', (e) => {
    const links = [...box.querySelectorAll('a')], i = links.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { (links[i + 1] || links[0]).focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (i > 0 ? links[i - 1] : q).focus(); e.preventDefault(); }
    if (e.key === 'Escape') { close(); q.focus(); }
  });
  box.addEventListener('click', () => { q.value = ''; close(); });
  if (searchDocBound) return;
  searchDocBound = true;
  document.addEventListener('click', (e) => { if (!e.target.closest('.gsearch')) document.getElementById('gres')?.setAttribute('hidden', ''); });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !e.target.closest('input, textarea, select')) { e.preventDefault(); document.getElementById('gq')?.focus(); } });
}
const head = (title, sub = '', tools = '', crumb = '') => `${crumb ? `<div class="crumb">${crumb}</div>` : ''}<div class="page-h"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${tools ? `<div class="tools">${tools}</div>` : ''}</div>`;

// Generic searchable, sortable, paged list backed by an admin API endpoint.
function listView(main, { endpoint, key, columns, filters = '', empty, rowLink, initialSort = '', extra = {} }) {
  const st = { q: '', offset: 0, limit: 25, sort: initialSort, dir: 'desc', extra: { ...extra } };
  const box = main.querySelector('[data-list]');
  box.innerHTML = `<div class="panel-h"><div class="tools"><label class="search">${ic('search')}<span class="sr">Search</span><input type="search" placeholder="Search" data-q></label>${filters}</div></div><div data-body>${loadingHtml()}</div>`;
  const body = box.querySelector('[data-body]');
  async function load() {
    const qs = new URLSearchParams({ q: st.q, offset: st.offset, limit: st.limit, ...(st.sort ? { sort: st.sort, dir: st.dir } : {}), ...st.extra });
    try {
      const d = await api('GET', `${endpoint}?${qs}`);
      const rows = d[key];
      if (!rows.length) { body.innerHTML = `<div class="empty"><b>${esc(empty[0])}</b>${esc(st.q ? 'Nothing matches your search.' : empty[1])}</div>`; return; }
      body.innerHTML = `<div class="tbl-wrap"><table><thead><tr>${columns.map((c) => `<th class="${c.num ? 'num' : ''}" scope="col">${c.sort ? `<button type="button" data-sort="${c.sort}">${esc(c.t)}${st.sort === c.sort ? (st.dir === 'asc' ? ' ↑' : ' ↓') : ''}</button>` : esc(c.t)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr class="${rowLink ? 'click' : ''}" ${rowLink ? `data-href="${esc(rowLink(r))}"` : ''}>${columns.map((c) => `<td class="${c.num ? 'num' : ''}">${c.v(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <div class="pager"><span>${num(st.offset + 1)}–${num(st.offset + rows.length)} of ${num(d.total)}</span><span class="tools"><button class="btn sm" data-prev ${st.offset ? '' : 'disabled'}>Previous</button><button class="btn sm" data-next ${st.offset + rows.length < d.total ? '' : 'disabled'}>Next</button></span></div>`;
      body.querySelector('[data-prev]')?.addEventListener('click', () => { st.offset = Math.max(0, st.offset - st.limit); load(); });
      body.querySelector('[data-next]')?.addEventListener('click', () => { st.offset += st.limit; load(); });
      body.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => { st.dir = st.sort === b.dataset.sort && st.dir === 'desc' ? 'asc' : 'desc'; st.sort = b.dataset.sort; load(); }));
      body.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a,button')) location.hash = tr.dataset.href; }));
    } catch (e) { body.innerHTML = errHtml(e); }
  }
  let t; box.querySelector('[data-q]').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { st.q = e.target.value.trim(); st.offset = 0; load(); }, 250); });
  box.querySelectorAll('[data-filter]').forEach((sel) => sel.addEventListener('change', () => { st.extra[sel.dataset.filter] = sel.value; if (!sel.value) delete st.extra[sel.dataset.filter]; st.offset = 0; load(); }));
  load();
  return { reload: load };
}


export { esc, num, dt, ago, can, ICONS, ic, api, toast, busy, confirmDlg, infoDlg, loadingHtml, errHtml, statusTag, roleTag, renderLogin, shell, head, listView };
