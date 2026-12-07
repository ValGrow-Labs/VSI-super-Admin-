// VSI Super Admin: hash-routed single page app. Every number and every action goes through /api/* on this
// server, which forwards to VSI's /api/admin/*. VSI enforces permissions; the UI only hides what you cannot do.
const root = document.getElementById('root');
const dlg = document.getElementById('dlg');
const state = { me: null, perms: [], timer: null };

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
const ROLE_LABEL = { super_admin: 'Super Admin', admin: 'Admin', support: 'Support Admin', read_only: 'Read-only Admin', user: 'Customer' };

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
function toast(msg, bad = false) {
  const el = Object.assign(document.createElement('div'), { className: 'toast' + (bad ? ' bad' : ''), textContent: msg });
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), 4500);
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
      const out = Object.fromEntries([...f.querySelectorAll('[name]')].map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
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
    <section class="art"><a class="brand" href="#/"><img src="brand/logo.png" alt=""><b>ValGrow</b></a>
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
      location.hash = '#/'; route();
    } catch (err) { renderLogin(err.message); document.getElementById('em').value = body.email; }
  });
  document.getElementById('em').focus();
}

// ---------- shell ----------
const NAV = [
  ['Platform', [['', 'overview', 'Overview', 'overview.read'], ['health', 'health', 'System health', 'health.read']]],
  ['Customers', [['clients', 'clients', 'Clients', 'users.read'], ['sites', 'sites', 'Websites', 'projects.read'], ['roles', 'roles', 'Users & roles', 'users.read']]],
  ['Monitor', [['audits', 'audits', 'SEO audits', 'projects.read'], ['ai', 'ai', 'AI visibility', 'projects.read'], ['research', 'research', 'Research & content', 'projects.read']]],
  ['Product', [['modules', 'modules', 'Module control', 'modules.read'], ['plans', 'plans', 'Plans & limits', 'plans.read'], ['content', 'content', 'Content defaults', 'settings.read'], ['integrations', 'integrations', 'Integrations', 'integrations.read']]],
  ['Operations', [['notifications', 'bell', 'Notifications', 'notifications.read'], ['settings', 'settings', 'Platform settings', 'settings.read'], ['audit', 'audit', 'Audit log', 'audit.read']]],
];
function shell(active, html) {
  const nav = NAV.map(([t, items]) => {
    const vis = items.filter((it) => can(it[3]));
    return vis.length ? `<h2>${t}</h2>${vis.map(([h, i, l]) => `<a href="#/${h}" ${active === h ? 'aria-current="page"' : ''}>${ic(i)}<span>${l}</span></a>`).join('')}` : '';
  }).join('');
  root.innerHTML = `<div class="shell">
    <header class="top"><button class="btn sm menu-btn" id="menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="side">${ic('menu')}</button>
      <a class="brand" href="#/"><img src="brand/logo.png" alt=""><b>ValGrow</b><span class="tag gold">Super Admin</span></a><span class="grow"></span>
      <div class="who"><span>${esc(state.me.email)}</span>${roleTag(state.me.role)}<button class="btn sm" id="out" type="button" aria-label="Sign out">${ic('out')}<span>Sign out</span></button></div></header>
    <nav class="side" id="side" aria-label="Admin sections">${nav}</nav>
    <main class="main" id="main">${html}</main></div>`;
  document.getElementById('out').addEventListener('click', async () => { await api('DELETE', '/session').catch(() => {}); state.me = null; renderLogin(); });
  const side = document.getElementById('side'), menu = document.getElementById('menu');
  menu.addEventListener('click', () => { const o = side.classList.toggle('open'); menu.setAttribute('aria-expanded', String(o)); });
  side.addEventListener('click', (e) => { if (e.target.closest('a')) side.classList.remove('open'); });
  return document.getElementById('main');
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

// ---------- pages ----------
async function overviewPage(params) {
  const days = Number(params.get('days')) || 30;
  const main = shell('', head('Overview', 'Live figures from the VSI database.', `<label class="sr" for="rng">Date range</label><select id="rng">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>Last ${d} days</option>`).join('')}</select>`) + `<div data-ov>${loadingHtml(6)}</div>`);
  main.querySelector('#rng').addEventListener('change', (e) => { location.hash = `#/?days=${e.target.value}`; });
  const box = main.querySelector('[data-ov]');
  async function load() {
    try {
      const [d, h] = await Promise.all([api('GET', `/overview?days=${days}`), api('GET', '/health').catch(() => null)]);
      const t = d.totals, pl = d.platform;
      // one bar per day across the range (days with no activity show as empty), last 90 days at most
      const byDay = new Map(d.daily.map((x) => [x.day, x]));
      const span = Math.min(days, 90);
      const series = Array.from({ length: span }, (_, i) => { const day = new Date(Date.now() - (span - 1 - i) * 86400_000).toISOString().slice(0, 10); return byDay.get(day) || { day, requests: 0, errors: 0 }; });
      const max = Math.max(1, ...series.map((x) => x.requests));
      box.innerHTML = `
        <dl class="strip">
          <div><dt>Registered users</dt><dd>${num(t.users)}<small>+${num(t.newUsers)} new</small></dd></div>
          <div><dt>Active users</dt><dd>${num(t.activeUsers)}<small>signed in, ${days} d</small></dd></div>
          <div><dt>Inactive users</dt><dd>${num(pl.inactiveUsers)}<small>no sign-in, 30 d</small></dd></div>
          <div><dt>Suspended</dt><dd>${num(t.suspendedUsers)}</dd></div>
          <div><dt>Websites</dt><dd>${num(t.websites)}${pl.websitesDisabled ? `<small>${num(pl.websitesDisabled)} off</small>` : ''}</dd></div>
        </dl>
        <dl class="strip">
          <div><dt>SEO audits run</dt><dd>${num(pl.totalAudits)}</dd></div>
          <div><dt>Keyword searches</dt><dd>${num(pl.keywordSearches)}</dd></div>
          <div><dt>AI visibility checks</dt><dd>${num(pl.aiChecks)}</dd></div>
          <div><dt>Feature requests</dt><dd>${num(pl.apiRequests)}<small>${num(pl.requestsToday)} today</small></dd></div>
          <div><dt>Failed requests</dt><dd>${num(t.errors)}<small>last ${days} d</small></dd></div>
          <div><dt>Revenue</dt><dd class="muted-dd">Billing not enabled</dd></div>
        </dl>
        ${h ? `<section class="panel"><div class="panel-h"><div><h2>System</h2><p>Live checks on the running VSI server.</p></div>${can('health.read') ? '<a href="#/health">Details</a>' : ''}</div><div class="panel-b tools">
          <span class="tag ${h.server.ok ? 'ok' : 'bad'}">Server ${h.server.ok ? 'running' : 'down'}</span>
          <span class="tag ${h.database.ok ? 'ok' : 'bad'}">Database ${h.database.ok ? `connected · ${h.database.pingMs} ms` : 'error'}</span>
          <span class="tag ${h.jobs.auditsRunning ? 'info' : ''}">${num(h.jobs.auditsRunning)} audit${h.jobs.auditsRunning === 1 ? '' : 's'} running</span>
          <span class="tag ${h.jobs.agentRunsRunning ? 'info' : ''}">${num(h.jobs.agentRunsRunning)} agent run${h.jobs.agentRunsRunning === 1 ? '' : 's'} active</span>
          <span class="tag">Rank scheduler ${esc(h.jobs.rankScheduler)}</span>
          <span class="tag ${h.errorsToday.length ? 'bad' : 'ok'}">${h.errorsToday.length ? `${h.errorsToday.length} feature${h.errorsToday.length === 1 ? '' : 's'} with errors today` : 'No errors today'}</span></div></section>` : ''}
        ${d.alerts.length ? `<section class="panel"><div class="panel-h"><h2>Alerts</h2></div><ul class="alerts">${d.alerts.map((a) => `<li><span class="tag ${a.level === 'bad' ? 'bad' : 'warn'}">${ic('alert')}${a.level === 'bad' ? 'Problem' : 'Check'}</span><span>${esc(a.text)}</span></li>`).join('')}</ul></section>` : ''}
        <div class="grid2">
          <section class="panel"><div class="panel-h"><div><h2>Requests per day</h2><p>Actions customers ran in VSI features (counted on the server).</p></div></div><div class="panel-b">
            ${d.daily.length ? `<div class="bars" role="img" aria-label="Requests per day, last ${span} days">${series.map((x) => `<span data-h="${Math.round((x.requests / max) * 100)}" title="${esc(x.day)}: ${x.requests} requests, ${x.errors} failed"></span>`).join('')}</div><div class="bars-x"><span>${esc(series[0].day)}</span><span>${esc(series.at(-1).day)}</span></div>` : '<div class="empty"><b>No activity yet</b>Usage appears here once customers use VSI features.</div>'}</div></section>
          <section class="panel"><div class="panel-h"><h2>Usage by feature</h2></div>${d.usage.length ? `<div class="tbl-wrap"><table><thead><tr><th>Feature</th><th class="num">Requests</th><th class="num">Failed</th></tr></thead><tbody>${d.usage.slice(0, 8).map((u) => `<tr><td>${esc(u.label)}</td><td class="num">${num(u.requests)}</td><td class="num">${u.errors ? `<span class="tag bad">${num(u.errors)}</span>` : '0'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No usage recorded</b>Counts start once customers use a feature.</div>'}</section>
        </div>
        <section class="panel"><div class="panel-h"><div><h2>Plan limits used today</h2><p>Clients closest to a daily limit on their plan. External providers (Google, AI services) have their own quotas, which VSI does not report.</p></div></div>
          ${d.quotaToday.length ? `<div class="tbl-wrap"><table><thead><tr><th>Client</th><th>Plan</th><th>Feature</th><th class="num">Used</th><th class="num">Left</th></tr></thead><tbody>${d.quotaToday.map((q) => `<tr><td><a href="#/clients/${q.userId}">${esc(q.user)}</a></td><td>${esc(q.plan)}</td><td>${esc(q.label)}</td><td class="num">${num(q.used)} / ${num(q.limit)}</td><td class="num">${q.used >= q.limit ? '<span class="tag bad">Limit reached</span>' : num(q.limit - q.used)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No limits in use</b>Limits appear here once plans with daily limits are assigned and clients use those features.</div>'}</section>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><h2>Newest clients</h2><a href="#/clients">All clients</a></div><ul class="list">${d.recentUsers.map((u) => `<li><a href="#/clients/${u.id}">${esc(u.email)}</a><span class="sub">${ago(u.created_at)}</span></li>`).join('') || '<li class="sub">No clients yet</li>'}</ul></section>
          <section class="panel"><div class="panel-h"><h2>Recent admin activity</h2>${can('audit.read') ? '<a href="#/audit">Audit log</a>' : ''}</div><ul class="list">${d.recentActions.map((a) => `<li><span>${a.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(a.action)}</b> <span class="sub">${esc(a.admin_email)}</span></span><span class="sub">${ago(a.created_at)}</span></li>`).join('') || '<li class="sub">No admin changes yet</li>'}</ul></section>
        </div>`;
      box.querySelectorAll('.bars span').forEach((s) => { const h = Number(s.dataset.h); s.style.height = h ? `${Math.max(3, h)}%` : '2px'; if (!h) s.style.background = 'var(--line)'; });
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  await load();
  state.timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
}

function clientsPage() {
  const main = shell('clients', head('Clients', 'Every VSI account. A client owns its websites; open one to manage access, plan and features.', can('users.create') ? `<button class="btn pri" id="new">${ic('plus')}New client</button>` : '') + '<section class="panel" data-list></section>');
  listView(main, {
    endpoint: '/users', key: 'users', initialSort: 'created', rowLink: (u) => `#/clients/${u.id}`,
    filters: '<label class="sr" for="fs">Status</label><select id="fs" data-filter="status"><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select>',
    empty: ['No clients yet', 'Accounts appear here when people sign up to VSI.'],
    columns: [
      { t: 'Client', sort: 'email', v: (u) => `<a href="#/clients/${u.id}">${esc(u.email)}</a><span class="sub">${esc(u.name || '—')}</span>` },
      { t: 'Status', v: (u) => statusTag(u.status) },
      { t: 'Role', v: (u) => roleTag(u.role) },
      { t: 'Plan', v: (u) => esc(u.planName || 'No plan') },
      { t: 'Websites', sort: 'websites', num: true, v: (u) => num(u.websites) },
      { t: 'Last sign-in', sort: 'login', v: (u) => esc(ago(u.lastLoginAt)) },
      { t: 'Joined', sort: 'created', v: (u) => esc(dt(u.createdAt)) },
    ],
  });
  main.querySelector('#new')?.addEventListener('click', newClient);
}
async function planOptions(selected) {
  const { plans } = await api('GET', '/plans');
  return `<option value="">No plan</option>${plans.map((p) => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;
}
async function newClient() {
  const opts = await planOptions(null).catch(() => '<option value="">No plan</option>');
  const v = await confirmDlg({
    title: 'New client', confirm: 'Create client',
    fields: `<div class="field"><label for="nc-e">Email</label><input id="nc-e" name="email" type="email" required></div>
      <div class="field"><label for="nc-n">Name</label><input id="nc-n" name="name" type="text"></div>
      <div class="field"><label for="nc-p">Plan</label><select id="nc-p" name="planId">${opts}</select></div>
      <label class="check"><input type="checkbox" name="tempPassword"><span><b>Create a temporary password</b><br><span class="hint">Shown once, for you to pass on. Otherwise the client signs in with Google using this email.</span></span></label>`,
  });
  if (!v) return;
  try {
    const r = await api('POST', '/users', { email: v.email, name: v.name, planId: v.planId || null, tempPassword: v.tempPassword });
    toast('Client created');
    if (r.tempPassword) infoDlg('Temporary password', `<p>Give this to ${esc(r.user.email)} through a secure channel. It is shown only once.</p><div class="secret">${esc(r.tempPassword)}</div>`);
    location.hash = `#/clients/${r.user.id}`;
  } catch (e) { toast(e.message, true); }
}

async function clientPage(id) {
  const main = shell('clients', `<div data-c>${loadingHtml(8)}</div>`);
  const box = main.querySelector('[data-c]');
  async function load() {
    let d;
    try { d = await api('GET', `/users/${id}`); } catch (e) { box.innerHTML = errHtml(e); return; }
    const u = d.user;
    const self = u.id === state.me.id;
    const ov = new Map(d.overrides.map((o) => [o.module, !!o.enabled]));
    box.innerHTML = head(u.email, `${esc(u.name || 'No name')} · joined ${esc(dt(u.createdAt))}`,
      `${can('users.reset') && !self && u.password !== undefined ? '<button class="btn" data-a="reset">Reset access</button>' : ''}
       ${can('projects.write') ? '<button class="btn" data-a="addsite">Add website</button>' : ''}
       ${can('users.delete') && !self && !u.bootstrapAdmin ? '<button class="btn danger" data-a="delete">Delete client</button>' : ''}
       ${can('users.suspend') && !self ? (u.status === 'suspended' ? '<button class="btn pri" data-a="activate">Reactivate</button>' : '<button class="btn danger" data-a="suspend">Suspend</button>') : ''}`,
      '<a href="#/clients">Clients</a> / Client') + `
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Account</h2></div><div class="panel-b"><dl class="kv">
          <dt>Status</dt><dd>${statusTag(u.status)}${u.suspendedReason ? ` <span class="sub">${esc(u.suspendedReason)}</span>` : ''}</dd>
          <dt>Role</dt><dd>${roleTag(u.role)}${u.bootstrapAdmin ? ' <span class="sub">set by ADMIN_EMAILS</span>' : ''}</dd>
          <dt>Sign-in</dt><dd>${[u.password ? 'Password' : '', u.google ? 'Google' : ''].filter(Boolean).join(' + ') || 'Not set up yet'}</dd>
          <dt>Last sign-in</dt><dd>${esc(dt(u.lastLoginAt))}</dd>
          <dt>Plan</dt><dd>${can('users.write') && !self ? `<label class="sr" for="plan">Plan</label><select id="plan">${await planOptions(u.planId)}</select>` : esc(u.planId ? `#${u.planId}` : 'No plan')}</dd>
        </dl></div></section>
        <section class="panel"><div class="panel-h"><div><h2>Websites</h2><p>${d.websites.length} owned</p></div></div>${d.websites.length ? `<ul class="list">${d.websites.map((w) => `<li><a href="#/sites/${w.id}">${esc(w.domain)}</a><span class="sub">${esc(w.name)} · ${esc(String(w.country).toUpperCase())}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No websites</b>This client has not added a website yet.</div>'}</section>
      </div>
      <dl class="strip"><div><dt>Audits run</dt><dd>${num(d.activity.audits)}</dd></div><div><dt>Saved keywords</dt><dd>${num(d.activity.savedKeywords)}</dd></div><div><dt>Tracked keywords</dt><dd>${num(d.activity.trackedKeywords)}</dd></div><div><dt>AI checks</dt><dd>${num(d.activity.aiChecks)}</dd></div><div><dt>Articles written</dt><dd>${num(d.activity.articles)}</dd></div></dl>
      ${d.recentAudits.length ? `<section class="panel"><div class="panel-h"><h2>Recent audits</h2><a href="#/audits">All audits</a></div><ul class="list">${d.recentAudits.map((a) => `<li><a href="#/audits/${a.id}">${esc(a.domain)}</a><span class="sub">${a.score != null ? `Health ${a.score}` : esc(a.status)} · ${esc(ago(a.created_at))}</span></li>`).join('')}</ul></section>` : ''}
      <section class="panel"><div class="panel-h"><div><h2>Features for this client</h2><p>Override the global setting for this account only. “Default” follows Module control and the client's plan.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Feature</th><th>Now</th><th>Override</th></tr></thead><tbody>${d.modules.map((m) => `<tr><td>${esc(m.label)}</td><td>${m.enabled ? '<span class="tag ok">On</span>' : '<span class="tag bad">Off</span>'}</td>
          <td>${can('modules.write') ? `<label class="sr" for="ov-${m.id}">Override for ${esc(m.label)}</label><select id="ov-${m.id}" data-mod="${m.id}"><option value="" ${!ov.has(m.id) ? 'selected' : ''}>Default</option><option value="1" ${ov.get(m.id) === true ? 'selected' : ''}>Always on</option><option value="0" ${ov.get(m.id) === false ? 'selected' : ''}>Off for this client</option></select>` : esc(ov.has(m.id) ? (ov.get(m.id) ? 'Always on' : 'Off') : 'Default')}</td></tr>`).join('')}</tbody></table></div></section>
      <div class="grid2">
        <section class="panel"><div class="panel-h"><div><h2>Active sessions</h2><p>Signed-in browsers and devices.</p></div>${can('sessions.revoke') && d.sessions.length && !self ? '<button class="btn sm danger" data-a="revoke-all">Sign out everywhere</button>' : ''}</div>
          ${d.sessions.length ? `<div class="tbl-wrap"><table><thead><tr><th>Started</th><th>Device</th><th></th></tr></thead><tbody>${d.sessions.map((s) => `<tr><td>${esc(s.created_at ? dt(s.created_at) : 'Before tracking')}<span class="sub mono">${esc(s.ip || '')}</span></td><td><span class="sub">${esc((s.ua || 'Unknown').slice(0, 60))}</span></td><td>${can('sessions.revoke') ? `<button class="btn sm" data-sid="${s.id}">Revoke</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No active sessions</b>The client is signed out on every device.</div>'}</section>
        <section class="panel"><div class="panel-h"><h2>Sign-in history</h2></div>
          ${d.logins.length ? `<div class="tbl-wrap"><table><thead><tr><th>When</th><th>Method</th><th>Result</th></tr></thead><tbody>${d.logins.map((l) => `<tr><td>${esc(dt(l.created_at))}<span class="sub mono">${esc(l.ip)}</span></td><td>${esc(l.method)}</td><td>${l.ok ? '<span class="tag ok">Signed in</span>' : `<span class="tag bad">${esc(l.reason || 'Failed')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No sign-ins recorded</b>History starts with the next sign-in.</div>'}</section>
      </div>
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Usage</h2></div>${d.usage.length ? `<div class="tbl-wrap"><table><thead><tr><th>Feature</th><th class="num">Requests</th><th class="num">Failed</th><th>Last success</th></tr></thead><tbody>${d.usage.map((x) => `<tr><td>${esc(x.module)}</td><td class="num">${num(x.requests)}</td><td class="num">${num(x.errors)}</td><td>${esc(ago(x.last_ok_at))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No usage yet</b>Counts start when the client uses a feature.</div>'}</section>
        <section class="panel"><div class="panel-h"><h2>Admin history</h2></div>${d.history.length ? `<ul class="list">${d.history.map((h) => `<li><span>${h.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(h.action)}</b><span class="sub"> ${esc(h.admin_email)}${h.reason ? ` · “${esc(h.reason)}”` : ''}</span></span><span class="sub">${esc(ago(h.created_at))}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No admin changes</b>Changes made here are listed for this client.</div>'}</section>
      </div>`;
    const act = (sel, fn) => box.querySelector(sel)?.addEventListener('click', (e) => fn(e.currentTarget));
    act('[data-a="addsite"]', async () => {
      const v = await confirmDlg({ title: `Add a website for ${u.email}`, confirm: 'Add website', fields: '<div class="field"><label for="w-d">Website address</label><input id="w-d" name="domain" type="text" placeholder="example.com" autocomplete="off" spellcheck="false"></div><div class="field"><label for="w-n">Display name (optional)</label><input id="w-n" name="name" type="text"></div>' });
      if (v) try { const r = await api('POST', '/projects', { userId: u.id, domain: v.domain, name: v.name }); toast('Website added'); location.hash = `#/sites/${r.project.id}`; } catch (e) { toast(e.message, true); }
    });
    act('[data-a="delete"]', async () => {
      const v = await confirmDlg({ title: `Delete ${u.email}?`, body: `This permanently deletes the account and its ${d.websites.length} website${d.websites.length === 1 ? '' : 's'}, with every audit, ranking, competitor and connection. It cannot be undone. To keep the data and block access, suspend the client instead.`, confirm: 'Delete permanently', danger: true, reason: true, typed: u.email });
      if (!v) return;
      try { await api('DELETE', `/users/${u.id}?confirm=${encodeURIComponent(u.email)}&reason=${encodeURIComponent(v.reason)}`); toast('Client deleted'); location.hash = '#/clients'; } catch (e) { toast(e.message, true); }
    });
    act('[data-a="suspend"]', async (b) => {
      const v = await confirmDlg({ title: `Suspend ${u.email}?`, body: 'They are signed out everywhere at once and cannot sign in until reactivated. Their data is kept.', confirm: 'Suspend client', danger: true, reason: true });
      if (v) try { await busy(b, () => api('POST', `/users/${u.id}/status`, { status: 'suspended', reason: v.reason })); toast('Client suspended'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="activate"]', async (b) => {
      const v = await confirmDlg({ title: `Reactivate ${u.email}?`, body: 'They can sign in again straight away.', confirm: 'Reactivate', reason: true });
      if (v) try { await busy(b, () => api('POST', `/users/${u.id}/status`, { status: 'active', reason: v.reason })); toast('Client reactivated'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="reset"]', async (b) => {
      const v = await confirmDlg({ title: 'Reset access?', body: 'This replaces their password with a one-time temporary password and signs them out everywhere.', confirm: 'Reset access', danger: true, reason: true });
      if (!v) return;
      try { const r = await busy(b, () => api('POST', `/users/${u.id}/reset-access`, { reason: v.reason })); infoDlg('Temporary password', `<p>Give this to ${esc(u.email)} through a secure channel and ask them to change it in VSI Settings. It is shown only once.</p><div class="secret">${esc(r.tempPassword)}</div>`); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="revoke-all"]', async (b) => {
      const v = await confirmDlg({ title: 'Sign out everywhere?', body: `${esc(u.email)} will need to sign in again on every device.`, confirm: 'Sign out everywhere', danger: true });
      if (v) try { await busy(b, () => api('DELETE', `/users/${u.id}/sessions`)); toast('Signed out everywhere'); load(); } catch (e) { toast(e.message, true); }
    });
    box.querySelectorAll('[data-sid]').forEach((b) => b.addEventListener('click', async () => {
      try { await busy(b, () => api('DELETE', `/users/${u.id}/sessions/${b.dataset.sid}`)); toast('Session revoked'); load(); } catch (e) { toast(e.message, true); }
    }));
    box.querySelector('#plan')?.addEventListener('change', async (e) => {
      try { await api('PATCH', `/users/${u.id}`, { planId: e.target.value || null }); toast('Plan updated'); load(); } catch (err) { toast(err.message, true); load(); }
    });
    box.querySelectorAll('[data-mod]').forEach((sel) => sel.addEventListener('change', async () => {
      try { await api('PUT', `/users/${u.id}/modules/${sel.dataset.mod}`, { enabled: sel.value === '' ? null : sel.value === '1' }); toast('Feature access updated'); load(); } catch (e) { toast(e.message, true); load(); }
    }));
  }
  await load();
}

function sitesPage() {
  const main = shell('sites', head('Websites', 'Every website added to VSI, with its owner and latest audit health.', can('projects.write') ? `<button class="btn pri" id="nw">${ic('plus')}Add website</button>` : '') + '<section class="panel" data-list></section>');
  listView(main, {
    endpoint: '/projects', key: 'projects', rowLink: (p) => `#/sites/${p.id}`,
    empty: ['No websites yet', 'Websites appear here when clients add them in VSI.'],
    columns: [
      { t: 'Website', v: (p) => `<a href="#/sites/${p.id}">${esc(p.domain)}</a>${p.disabled ? ' <span class="tag bad">Switched off</span>' : ''}<span class="sub">${esc(p.name)}</span>` },
      { t: 'Owner', v: (p) => `<a href="#/clients/${p.user_id}">${esc(p.owner_email)}</a>` },
      { t: 'Health', num: true, v: (p) => (p.health == null ? '<span class="tag">Not audited</span>' : `<span class="tag ${p.health >= 80 ? 'ok' : p.health >= 50 ? 'warn' : 'bad'}">${p.health}</span>`) },
      { t: 'Tracked keywords', num: true, v: (p) => num(p.keywords) },
      { t: 'Country', v: (p) => esc(String(p.country).toUpperCase()) },
      { t: 'Added', v: (p) => esc(dt(p.created_at)) },
    ],
  });
  main.querySelector('#nw')?.addEventListener('click', async () => {
    const v = await confirmDlg({ title: 'Add a website', body: 'Choose which client owns it.', confirm: 'Add website', fields: '<div class="field"><label for="w-e">Client email</label><input id="w-e" name="email" type="email" autocomplete="off"></div><div class="field"><label for="w-d">Website address</label><input id="w-d" name="domain" type="text" placeholder="example.com" autocomplete="off" spellcheck="false"></div><div class="field"><label for="w-n">Display name (optional)</label><input id="w-n" name="name" type="text"></div>' });
    if (!v) return;
    try {
      const { users } = await api('GET', `/users?q=${encodeURIComponent(v.email)}&limit=5`);
      const o = users.find((x) => x.email.toLowerCase() === v.email.trim().toLowerCase());
      if (!o) throw new Error('No client has that email');
      const r = await api('POST', '/projects', { userId: o.id, domain: v.domain, name: v.name });
      toast('Website added'); location.hash = `#/sites/${r.project.id}`;
    } catch (e) { toast(e.message, true); }
  });
}
async function sitePage(id) {
  const main = shell('sites', `<div data-s>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-s]');
  async function load() {
    let d;
    try { d = await api('GET', `/projects/${id}`); } catch (e) { box.innerHTML = errHtml(e); return; }
    const p = d.project, i = d.integrations;
    const yes = (b) => (b ? '<span class="tag ok">Connected</span>' : '<span class="tag">Not connected</span>');
    box.innerHTML = head(p.domain, `Owned by <a href="#/clients/${p.user_id}">${esc(p.owner_email)}</a> · added ${esc(dt(p.created_at))}`,
      `${can('projects.write') ? `<button class="btn" data-a="edit">Edit</button><button class="btn" data-a="move">Move to another client</button><button class="btn ${p.disabled ? 'pri' : ''}" data-a="toggle">${p.disabled ? 'Switch on' : 'Switch off'}</button>` : ''}${can('projects.delete') ? '<button class="btn danger" data-a="del">Delete website</button>' : ''}`,
      '<a href="#/sites">Websites</a> / Website') + `
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Details</h2></div><div class="panel-b"><dl class="kv">
          <dt>Name</dt><dd>${esc(p.name)}</dd><dt>Country</dt><dd>${esc(String(p.country).toUpperCase())}</dd>
          <dt>Latest audit</dt><dd>${d.lastAudit ? `${d.lastAudit.score != null ? `Health ${d.lastAudit.score}` : esc(d.lastAudit.status)} · ${esc(dt(d.lastAudit.created_at))}` : 'Never audited'}</dd>
          <dt>Audits run</dt><dd>${num(d.counts.audits)}</dd><dt>Tracked keywords</dt><dd>${num(d.counts.trackedKeywords)}</dd>
          <dt>Competitors</dt><dd>${num(d.counts.competitors)}</dd><dt>AI prompts</dt><dd>${num(d.counts.aiPrompts)}</dd></dl></div></section>
        <section class="panel"><div class="panel-h"><h2>Connected integrations</h2></div><div class="panel-b"><dl class="kv">
          <dt>Search Console</dt><dd>${yes(i.searchConsole)}</dd><dt>Analytics</dt><dd>${yes(i.analytics)}</dd><dt>Business Profile</dt><dd>${yes(i.businessProfile)}</dd>
          <dt>GitHub</dt><dd>${yes(i.github)}</dd><dt>Bing</dt><dd>${yes(i.bing)}</dd><dt>IndexNow</dt><dd>${yes(i.indexnow)}</dd></dl></div></section>
      </div>
      ${p.disabled ? `<div class="err-box" role="status"><b>This website is switched off.</b> The client cannot open it or use its tools.${p.disabled_reason ? ` Reason: ${esc(p.disabled_reason)}` : ''}</div>` : ''}
      <section class="panel"><div class="panel-h"><div><h2>SEO data</h2><p>The latest results VSI holds for this website.</p></div></div><div class="panel-b">
        ${d.seo.score != null || d.seo.keywords.length || d.seo.aiChecks ? `<dl class="kv"><dt>Health score</dt><dd>${d.seo.score != null ? `<span class="tag ${d.seo.score >= 80 ? 'ok' : d.seo.score >= 50 ? 'warn' : 'bad'}">${d.seo.score}</span> <span class="sub">${esc(ago(d.seo.finishedAt))}${d.seo.auditId ? ` · <a href="#/audits/${d.seo.auditId}">view audit</a>` : ''}</span>` : 'Not audited yet'}</dd>
          ${d.seo.issueCounts ? `<dt>Issues found</dt><dd>${Object.entries(d.seo.issueCounts).map(([k, v]) => `${esc(k)}: ${num(typeof v === 'object' ? Object.values(v).reduce((a, b) => a + b, 0) : v)}`).join(' · ')}</dd>` : ''}
          <dt>AI visibility</dt><dd>${d.seo.aiChecks ? `${num(d.seo.aiMentioned)} of ${num(d.seo.aiChecks)} checks mention this website` : 'No AI checks yet'}</dd>
          <dt>Tracked keywords</dt><dd>${d.seo.keywords.length ? d.seo.keywords.map((k) => `${esc(k.keyword)} <span class="tag">${k.position != null ? `#${k.position}` : 'not checked'}</span>`).join('<br>') : 'None'}</dd></dl>` : '<div class="empty"><b>No SEO data yet</b>Results appear after the client runs an audit, tracks keywords or runs AI checks.</div>'}
      </div></section>
      <section class="panel"><div class="panel-h"><div><h2>Features available on this website</h2><p>Follows the owner's account. Change it on the <a href="#/clients/${p.user_id}">client page</a> or in Module control.</p></div></div>
        <div class="panel-b tools">${d.modules.map((m) => `<span class="tag ${m.enabled ? 'ok' : 'bad'}">${esc(m.label)}</span>`).join('')}</div></section>
      <section class="panel"><div class="panel-h"><h2>Admin history</h2></div>${d.history.length ? `<ul class="list">${d.history.map((h) => `<li><span><b>${esc(h.action)}</b><span class="sub"> ${esc(h.admin_email)}${h.reason ? ` · “${esc(h.reason)}”` : ''}</span></span><span class="sub">${esc(ago(h.created_at))}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No admin changes</b>Edits to this website are listed here.</div>'}</section>`;
    const act = (sel, fn) => box.querySelector(sel)?.addEventListener('click', (e) => fn(e.currentTarget));
    act('[data-a="edit"]', async () => {
      const v = await confirmDlg({ title: 'Edit website', confirm: 'Save', fields: `<div class="field"><label for="s-n">Name</label><input id="s-n" name="name" type="text" value="${esc(p.name)}"></div><div class="field"><label for="s-c">Country code</label><input id="s-c" name="country" type="text" maxlength="2" value="${esc(p.country)}"></div>` });
      if (v) try { await api('PATCH', `/projects/${p.id}`, v); toast('Website updated'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="move"]', async () => {
      const v = await confirmDlg({ title: 'Move to another client', body: 'All of this website’s data moves with it.', confirm: 'Move website', reason: true, fields: '<div class="field"><label for="s-o">New owner’s email</label><input id="s-o" name="email" type="email"></div>' });
      if (!v) return;
      try {
        const { users } = await api('GET', `/users?q=${encodeURIComponent(v.email)}&limit=5`);
        const target = users.find((x) => x.email.toLowerCase() === v.email.trim().toLowerCase());
        if (!target) throw new Error('No client has that email');
        await api('PATCH', `/projects/${p.id}`, { userId: target.id, reason: v.reason });
        toast(`Moved to ${target.email}`); load();
      } catch (e) { toast(e.message, true); }
    });
    act('[data-a="toggle"]', async () => {
      const v = await confirmDlg({ title: p.disabled ? `Switch on ${p.domain}?` : `Switch off ${p.domain}?`, body: p.disabled ? 'The client can use this website again straight away.' : 'The client can no longer open this website or run any tool on it. Nothing is deleted, and other websites they own keep working.', confirm: p.disabled ? 'Switch on' : 'Switch off', danger: !p.disabled, reason: true });
      if (v) try { await api('PATCH', `/projects/${p.id}`, { disabled: !p.disabled, reason: v.reason }); toast(p.disabled ? 'Website switched on' : 'Website switched off'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="del"]', async () => {
      const v = await confirmDlg({ title: `Delete ${p.domain}?`, body: 'This permanently deletes the website and all its audits, rankings, competitors and connections. It cannot be undone.', confirm: 'Delete permanently', danger: true, reason: true, typed: p.domain });
      if (!v) return;
      try { await api('DELETE', `/projects/${p.id}?confirm=${encodeURIComponent(p.domain)}&reason=${encodeURIComponent(v.reason)}`); toast('Website deleted'); location.hash = '#/sites'; } catch (e) { toast(e.message, true); }
    });
  }
  await load();
}

async function rolesPage() {
  const main = shell('roles', head('Users & roles', 'Staff accounts and what each role may do. Only a Super Admin can change roles, and nobody can change their own.') + `<section class="panel" data-list></section><section class="panel" data-matrix>${loadingHtml(4)}</section>`);
  const list = listView(main, {
    endpoint: '/users', key: 'users', extra: { staff: '1' }, rowLink: (u) => `#/clients/${u.id}`,
    empty: ['No staff yet', 'Give someone a role from this page. Super Admins set in ADMIN_EMAILS always appear here.'],
    columns: [
      { t: 'Account', v: (u) => `<a href="#/clients/${u.id}">${esc(u.email)}</a><span class="sub">${esc(u.name || '')}</span>` },
      { t: 'Role', v: (u) => roleTag(u.role) + (u.bootstrapAdmin ? ' <span class="sub">ADMIN_EMAILS</span>' : '') },
      { t: 'Status', v: (u) => statusTag(u.status) },
      { t: 'Last sign-in', v: (u) => esc(ago(u.lastLoginAt)) },
      { t: '', v: (u) => (can('roles.grant') && !u.bootstrapAdmin && u.id !== state.me.id ? `<button class="btn sm" data-role="${u.id}" data-email="${esc(u.email)}" data-cur="${u.role}">Change role</button>` : '') },
    ],
  });
  main.querySelector('[data-list] .panel-h .tools').insertAdjacentHTML('beforeend', `${can('roles.grant') ? '<button class="btn" id="grant">Give someone a role</button>' : ''}`);
  async function changeRole(userId, email, cur) {
    const v = await confirmDlg({ title: `Role for ${email}`, confirm: 'Change role', reason: true,
      fields: `<div class="field"><label for="r-r">Role</label><select id="r-r" name="role">${['user', 'read_only', 'support', 'admin', 'super_admin'].map((r) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select><span class="hint">Customer = no admin access.</span></div>` });
    if (!v) return;
    try { await api('POST', `/users/${userId}/role`, { role: v.role, reason: v.reason }); toast('Role changed'); list.reload(); } catch (e) { toast(e.message, true); }
  }
  main.querySelector('[data-list]').addEventListener('click', (e) => { const b = e.target.closest('[data-role]'); if (b) changeRole(b.dataset.role, b.dataset.email, b.dataset.cur); });
  main.querySelector('#grant')?.addEventListener('click', async () => {
    const v = await confirmDlg({ title: 'Give someone a role', body: 'They must already have a VSI account.', confirm: 'Continue', fields: '<div class="field"><label for="g-e">Email</label><input id="g-e" name="email" type="email"></div>' });
    if (!v) return;
    try {
      const { users } = await api('GET', `/users?q=${encodeURIComponent(v.email)}&limit=5`);
      const t = users.find((x) => x.email.toLowerCase() === v.email.trim().toLowerCase());
      if (!t) throw new Error('No account has that email');
      changeRole(t.id, t.email, t.role);
    } catch (e) { toast(e.message, true); }
  });
  const mx = main.querySelector('[data-matrix]');
  try {
    const { roles, allPermissions } = await api('GET', '/roles');
    const has = (r, p) => r.permissions.includes('*') || r.permissions.includes(p);
    const staff = roles.filter((r) => r.id !== 'user');
    mx.innerHTML = `<div class="panel-h"><div><h2>Permissions by role</h2><p>Checked by VSI on every admin request.</p></div></div><div class="tbl-wrap"><table><thead><tr><th>Permission</th>${staff.map((r) => `<th>${esc(ROLE_LABEL[r.id])}</th>`).join('')}</tr></thead><tbody>${allPermissions.map((p) => `<tr><td class="mono">${esc(p)}</td>${staff.map((r) => `<td>${has(r, p) ? `<span class="tag ok">${ic('check')}<span class="sr">Allowed</span></span>` : '<span class="sub">—</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  } catch (e) { mx.innerHTML = errHtml(e); }
}

async function modulesPage() {
  const main = shell('modules', head('Module control', 'Turn VSI features on or off for everyone. A feature that is off is refused by the server, not just hidden. Per-client exceptions are set on each client page.') + `<section class="panel" data-m>${loadingHtml(8)}</section>`);
  const box = main.querySelector('[data-m]');
  async function load() {
    let d;
    try { d = await api('GET', '/modules'); } catch (e) { box.innerHTML = errHtml(e); return; }
    const groups = [...new Set(d.modules.map((m) => m.group))];
    const label = Object.fromEntries(d.modules.map((m) => [m.id, m.label]));
    box.innerHTML = groups.map((g) => `<div class="mod-group"><h3>${esc(g)}</h3>${d.modules.filter((m) => m.group === g).map((m) => `
      <div class="mod">
        <div><b>${esc(m.label)}</b><div class="meta">${m.deps.length ? `Needs ${m.deps.map((x) => esc(label[x] || x)).join(', ')}` : ''}${m.overrides.off || m.overrides.on ? `${m.deps.length ? ' · ' : ''}${m.overrides.off ? `${m.overrides.off} client${m.overrides.off > 1 ? 's' : ''} off` : ''}${m.overrides.off && m.overrides.on ? ', ' : ''}${m.overrides.on ? `${m.overrides.on} forced on` : ''}` : ''}</div></div>
        <div class="c2">${m.availability.ok ? '<span class="tag ok">Ready</span>' : `<span class="tag warn" title="Missing server setting">Needs ${esc(m.availability.missing.join(', '))}</span>`}</div>
        <div class="c3 meta">${num(m.usage7d.requests)} requests in 7 days${m.usage7d.errors ? ` · <span class="tag bad">${num(m.usage7d.errors)} failed</span>` : ''}${m.usage7d.lastError ? `<br><span title="${esc(m.usage7d.lastError)}">Last error ${esc(ago(m.usage7d.lastErrorAt))}</span>` : ''}${m.updatedAt ? `<br>Changed ${esc(ago(m.updatedAt))}` : ''}</div>
        <div><label class="switch"><input type="checkbox" data-mod="${m.id}" data-label="${esc(m.label)}" ${m.enabled ? 'checked' : ''} ${can('modules.write') ? '' : 'disabled'}><i></i><span>${m.enabled ? 'On' : 'Off'}</span></label></div>
      </div>`).join('')}</div>`).join('');
    box.querySelectorAll('[data-mod]').forEach((cb) => cb.addEventListener('change', async () => {
      const on = cb.checked;
      cb.checked = !on; // wait for confirmation and the server before showing the new state
      const v = on ? {} : await confirmDlg({ title: `Turn off ${cb.dataset.label}?`, body: 'Customers lose access straight away: the feature disappears from their menu and the server refuses its requests. Their data is kept.', confirm: 'Turn off', danger: true, reason: true });
      if (!v) return;
      try { await api('PUT', `/modules/${cb.dataset.mod}`, { enabled: on, reason: v.reason }); toast(`${cb.dataset.label} turned ${on ? 'on' : 'off'}`); load(); } catch (e) { toast(e.message, true); }
    }));
  }
  await load();
}

async function plansPage() {
  const main = shell('plans', head('Plans & limits', 'Plans set which features a client can use, how many websites they may add, and daily request limits. VSI enforces them. Billing is not enabled, so no payments are taken.', can('plans.write') ? `<button class="btn pri" id="np">${ic('plus')}New plan</button>` : '') + `<div data-p>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-p]');
  let d;
  async function load() {
    try { d = await api('GET', '/plans'); } catch (e) { box.innerHTML = errHtml(e); return; }
    box.innerHTML = `<section class="panel">${d.plans.length ? `<div class="tbl-wrap"><table><thead><tr><th>Plan</th><th class="num">Websites</th><th>Features</th><th>Daily limits</th><th class="num">Clients</th><th></th></tr></thead><tbody>${d.plans.map((p) => `<tr>
        <td><b>${esc(p.name)}</b>${p.id === d.defaultPlanId ? ' <span class="tag gold">Default</span>' : ''}<span class="sub">${esc(p.description)}</span></td>
        <td class="num">${p.limits.projects ?? 'No limit'}</td>
        <td>${p.modules.length ? `${p.modules.length} of ${d.modules.length}` : 'All'}</td>
        <td>${Object.keys(p.limits.daily || {}).length ? Object.entries(p.limits.daily).map(([k, v]) => `<span class="tag">${esc(d.modules.find((m) => m.id === k)?.label || k)}: ${num(v)}</span>`).join(' ') : 'None'}</td>
        <td class="num">${num(p.users)}</td>
        <td>${can('plans.write') ? `<span class="tools"><button class="btn sm" data-edit="${p.id}">Edit</button><button class="btn sm danger" data-del="${p.id}">Delete</button></span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No plans yet</b>Without a plan, clients get every feature that is on, with the standard limits.</div>'}</section>
      <section class="panel"><div class="panel-h"><div><h2>Default plan for new accounts</h2><p>Applied to accounts with no plan of their own.</p></div></div><div class="panel-b tools"><label class="sr" for="dp">Default plan</label><select id="dp" ${can('settings.write') ? '' : 'disabled'}><option value="">None (standard limits)</option>${d.plans.map((p) => `<option value="${p.id}" ${p.id === d.defaultPlanId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></section>
      <div data-editor></div>`;
    box.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editor(d.plans.find((p) => p.id === Number(b.dataset.edit)))));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const p = d.plans.find((x) => x.id === Number(b.dataset.del));
      const v = await confirmDlg({ title: `Delete ${p.name}?`, body: 'Plans in use cannot be deleted.', confirm: 'Delete plan', danger: true });
      if (v) try { await api('DELETE', `/plans/${p.id}`); toast('Plan deleted'); load(); } catch (e) { toast(e.message, true); }
    }));
    box.querySelector('#dp').addEventListener('change', async (e) => {
      try { await api('PUT', '/settings/default_plan_id', { value: { id: e.target.value || null } }); toast('Default plan saved'); load(); } catch (err) { toast(err.message, true); }
    });
  }
  function editor(plan) {
    const p = plan || { name: '', description: '', limits: { daily: {} }, modules: [] };
    const ed = box.querySelector('[data-editor]');
    ed.innerHTML = `<section class="panel"><div class="panel-h"><h2>${plan ? `Edit ${esc(plan.name)}` : 'New plan'}</h2></div><form class="panel-b form" id="pf" novalidate>
      <div class="form-row"><div class="field"><label for="pn">Name</label><input id="pn" name="name" type="text" value="${esc(p.name)}" required maxlength="60"></div>
      <div class="field"><label for="pw">Website limit</label><input id="pw" name="projects" type="number" min="0" value="${p.limits.projects ?? ''}" placeholder="No limit"></div></div>
      <div class="field"><label for="pd">Description</label><input id="pd" name="description" type="text" value="${esc(p.description)}" maxlength="300"></div>
      <fieldset class="field"><legend class="lbl">Features included</legend><span class="hint">Leave all unticked to include every feature.</span>
        <div class="tbl-wrap"><table><thead><tr><th>Feature</th><th>Included</th><th>Daily limit</th></tr></thead><tbody>${d.modules.map((m) => `<tr><td>${esc(m.label)}<span class="sub">${esc(m.group)}</span></td>
          <td><input type="checkbox" name="mod" value="${m.id}" aria-label="Include ${esc(m.label)}" ${p.modules.includes(m.id) ? 'checked' : ''}></td>
          <td><input type="number" min="0" name="d-${m.id}" aria-label="Daily limit for ${esc(m.label)}" value="${p.limits.daily?.[m.id] ?? ''}" placeholder="No limit"></td></tr>`).join('')}</tbody></table></div></fieldset>
      <div class="tools"><button class="btn pri" type="submit">${plan ? 'Save plan' : 'Create plan'}</button><button class="btn" type="button" data-cancel>Cancel</button></div></form></section>`;
    ed.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ed.querySelector('[data-cancel]').addEventListener('click', () => { ed.innerHTML = ''; });
    ed.querySelector('#pf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, fd = new FormData(f);
      const nameEl = f.querySelector('#pn');
      if (!nameEl.value.trim()) { nameEl.setAttribute('aria-invalid', 'true'); nameEl.focus(); return; }
      const daily = {};
      for (const m of d.modules) { const v = fd.get(`d-${m.id}`); if (v !== '') daily[m.id] = Number(v); }
      const body = { name: fd.get('name'), description: fd.get('description'), modules: fd.getAll('mod'), limits: { projects: fd.get('projects') === '' ? null : Number(fd.get('projects')), daily } };
      try { await busy(f.querySelector('[type=submit]'), () => api(plan ? 'PUT' : 'POST', plan ? `/plans/${plan.id}` : '/plans', body)); toast(plan ? 'Plan saved' : 'Plan created'); load(); } catch (err) { toast(err.message, true); }
    });
  }
  await load();
  main.querySelector('#np')?.addEventListener('click', () => editor(null));
}

async function settingsPage() {
  const main = shell('settings', head('Platform settings', 'Saved in VSI and applied to the live app within seconds.') + `<div data-st>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-st]');
  const w = can('settings.write');
  async function load() {
    let s;
    try { ({ settings: s } = await api('GET', '/settings')); } catch (e) { box.innerHTML = errHtml(e); return; }
    box.innerHTML = `
      <section class="panel"><div class="panel-h"><div><h2>Maintenance mode</h2><p>When on, customers see your message instead of the app. Admins keep working.</p></div>${s.maintenance.enabled ? '<span class="tag warn">ON</span>' : '<span class="tag ok">Off</span>'}</div>
        <form class="panel-b form" data-k="maintenance" novalidate><label class="switch"><input type="checkbox" name="enabled" ${s.maintenance.enabled ? 'checked' : ''} ${w ? '' : 'disabled'}><i></i><span>Maintenance mode</span></label>
        <div class="field"><label for="mm">Message shown to customers</label><textarea id="mm" name="message" maxlength="300" ${w ? '' : 'disabled'}>${esc(s.maintenance.message)}</textarea></div>
        ${w ? '<div><button class="btn pri" type="submit">Save maintenance</button></div>' : ''}</form></section>
      <section class="panel"><div class="panel-h"><div><h2>Sign-ups</h2><p>Close sign-ups to stop new accounts being created. Existing clients are not affected.</p></div></div>
        <form class="panel-b form" data-k="signup" novalidate><label class="switch"><input type="checkbox" name="enabled" ${s.signup.enabled ? 'checked' : ''} ${w ? '' : 'disabled'}><i></i><span>Allow new sign-ups</span></label>${w ? '<div><button class="btn pri" type="submit">Save sign-ups</button></div>' : ''}</form></section>
      <section class="panel"><div class="panel-h"><h2>Platform</h2></div>
        <form class="panel-b form" data-k="platform" novalidate><div class="field"><label for="pn">Platform name</label><input id="pn" name="name" type="text" maxlength="80" value="${esc(s.platform.name)}" ${w ? '' : 'disabled'}></div>
        <div class="form-row"><div class="field"><label for="se">Support email</label><input id="se" name="supportEmail" type="email" value="${esc(s.platform.supportEmail)}" ${w ? '' : 'disabled'}></div>
        <div class="field"><label for="tz">Time zone</label><input id="tz" name="timezone" type="text" value="${esc(s.platform.timezone)}" ${w ? '' : 'disabled'}><span class="hint">For example UTC or Asia/Kolkata.</span></div></div>
        ${w ? '<div><button class="btn pri" type="submit">Save platform</button></div>' : ''}</form></section>`;
    box.querySelectorAll('form[data-k]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const k = f.dataset.k;
      const value = Object.fromEntries([...f.elements].filter((el) => el.name).map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
      let reason;
      if (k === 'maintenance' && value.enabled && !s.maintenance.enabled) {
        const v = await confirmDlg({ title: 'Turn on maintenance mode?', body: 'Customers are locked out of the app until you turn it off.', confirm: 'Turn on', danger: true, reason: true });
        if (!v) return; reason = v.reason;
      }
      try { await busy(f.querySelector('[type=submit]'), () => api('PUT', `/settings/${k}`, { value, reason: reason || (k === 'maintenance' && value.enabled ? 'message update' : undefined) })); toast('Saved'); load(); } catch (err) { toast(err.message, true); }
    }));
  }
  await load();
}

async function contentPage() {
  const main = shell('content', head('Content defaults', 'Defaults for the AI Content Generator and the agent’s article writer. Used whenever a client leaves the field empty; they apply to the next article.') + `<section class="panel" data-cd>${loadingHtml(4)}</section>`);
  const box = main.querySelector('[data-cd]');
  const w = can('settings.write');
  let s;
  try { ({ settings: s } = await api('GET', '/settings')); } catch (e) { box.innerHTML = errHtml(e); return; }
  const c = s.content_defaults;
  const opt = (name, vals, cur) => `<select id="cd-${name}" name="${name}" ${w ? '' : 'disabled'}>${vals.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  box.innerHTML = `<form class="panel-b form" novalidate>
    <div class="form-row"><div class="field"><label for="cd-tone">Article tone</label>${opt('tone', [['professional', 'Professional'], ['friendly', 'Friendly'], ['authoritative', 'Authoritative'], ['casual', 'Casual']], c.tone)}</div>
    <div class="field"><label for="cd-words">Article length (words)</label><input id="cd-words" name="words" type="number" min="300" max="1500" step="50" value="${c.words}" ${w ? '' : 'disabled'}><span class="hint">300–1500.</span></div></div>
    <div class="form-row"><div class="field"><label for="cd-mentionStyle">Brand mention style</label>${opt('mentionStyle', [['natural', 'Natural'], ['moderate', 'Moderate'], ['promotional', 'Strong / promotional']], c.mentionStyle)}</div>
    <div class="field"><label for="cd-objective">Article objective</label>${opt('objective', [['educate', 'Educate'], ['compare', 'Compare'], ['convert', 'Convert'], ['thought_leadership', 'Thought leadership']], c.objective)}</div></div>
    <p class="hint">AI provider keys stay in the server environment and are never shown here.</p>
    ${w ? '<div><button class="btn pri" type="submit">Save defaults</button></div>' : ''}</form>`;
  box.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = Object.fromEntries(new FormData(e.target));
    const wEl = e.target.querySelector('#cd-words');
    const n = Number(value.words);
    if (!(n >= 300 && n <= 1500)) { wEl.setAttribute('aria-invalid', 'true'); wEl.focus(); return; }
    wEl.removeAttribute('aria-invalid');
    try { await busy(e.target.querySelector('[type=submit]'), () => api('PUT', '/settings/content_defaults', { value })); toast('Content defaults saved'); } catch (err) { toast(err.message, true); }
  });
}

async function integrationsPage() {
  const main = shell('integrations', head('Integrations', 'Configuration and live usage for every external service. Credentials are kept in the server environment and are never sent to this page.') + `<section class="panel" data-i>${loadingHtml(8)}</section>`);
  const box = main.querySelector('[data-i]');
  try {
    const d = await api('GET', '/integrations');
    box.innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Integration</th><th>Type</th><th>Configured</th><th>Connections</th><th class="num">Requests (7 d)</th><th class="num">Failed</th><th>Last success</th></tr></thead><tbody>${d.integrations.map((x) => {
      const conns = [x.connectedAccounts != null ? `${num(x.connectedAccounts)} account${x.connectedAccounts === 1 ? '' : 's'}` : '', x.linkedWebsites != null ? `${num(x.linkedWebsites)} website${x.linkedWebsites === 1 ? '' : 's'}` : '',
        x.connections ? Object.entries(x.connections).map(([k, v]) => `${num(v)} ${esc(k.replace(/_/g, ' '))}`).join(', ') : ''].filter(Boolean).join(' · ');
      return `<tr><td><b>${esc(x.label)}</b>${x.note ? `<span class="sub">${esc(x.note)}</span>` : ''}${x.id === 'gbp' && !x.approved ? '<span class="sub">Awaiting Google API approval</span>' : ''}</td><td>${esc(x.kind)}</td>
        <td>${x.configured ? '<span class="tag ok">Configured</span>' : '<span class="tag warn">Not configured</span>'}</td><td>${conns || '<span class="sub">—</span>'}</td>
        <td class="num">${x.usage7d ? num(x.usage7d.requests || 0) : '—'}</td><td class="num">${x.usage7d?.errors ? `<span class="tag bad">${num(x.usage7d.errors)}</span>` : x.usage7d ? '0' : '—'}</td><td>${x.usage7d ? esc(ago(x.usage7d.last_ok_at)) : '—'}</td></tr>`;
    }).join('')}</tbody></table></div><div class="pager"><span>${esc(d.note)}</span></div>`;
  } catch (e) { box.innerHTML = errHtml(e); }
}

async function notificationsPage() {
  const main = shell('notifications', head('Notifications', 'Announcements appear to clients the next time they open VSI. Target one client or everyone.') +
    `${can('notifications.write') ? `<section class="panel"><div class="panel-h"><h2>New announcement</h2></div><form class="panel-b form" id="nf" novalidate>
      <div class="field"><label for="nt">Title</label><input id="nt" name="title" type="text" maxlength="120" required></div>
      <div class="field"><label for="nb">Message</label><textarea id="nb" name="body" maxlength="1000"></textarea></div>
      <div class="form-row"><div class="field"><label for="nl">Type</label><select id="nl" name="level"><option value="info">Information</option><option value="success">Good news</option><option value="warn">Warning</option></select></div>
      <div class="field"><label for="ne">Only for this client (email)</label><input id="ne" name="email" type="email" placeholder="Leave empty for everyone"></div></div>
      <div class="field"><label for="nx">Expires after (days)</label><input id="nx" name="expiresInDays" type="number" min="1" max="365" placeholder="Never"></div>
      <div><button class="btn pri" type="submit">Send announcement</button></div></form></section>` : ''}<section class="panel" data-n>${loadingHtml(4)}</section>`);
  const box = main.querySelector('[data-n]');
  async function load() {
    try {
      const d = await api('GET', '/notifications?limit=50');
      box.innerHTML = `<div class="panel-h"><h2>Sent</h2></div>${d.notifications.length ? `<div class="tbl-wrap"><table><thead><tr><th>Announcement</th><th>Audience</th><th class="num">Read by</th><th>Sent</th><th></th></tr></thead><tbody>${d.notifications.map((n) => `<tr><td><span class="tag ${n.level === 'warn' ? 'warn' : n.level === 'success' ? 'ok' : 'info'}">${esc(n.level)}</span> <b>${esc(n.title)}</b><span class="sub">${esc(n.body)}</span></td><td>${n.target_email ? esc(n.target_email) : 'Everyone'}</td><td class="num">${num(n.reads)}</td><td>${esc(dt(n.created_at))}${n.expires_at ? `<span class="sub">until ${esc(dt(n.expires_at))}</span>` : ''}</td><td>${can('notifications.write') ? `<button class="btn sm danger" data-del="${n.id}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>Nothing sent yet</b>Announcements you send are listed here.</div>'}`;
      box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        try { await busy(b, () => api('DELETE', `/notifications/${b.dataset.del}`)); toast('Announcement removed'); load(); } catch (e) { toast(e.message, true); }
      }));
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  main.querySelector('#nf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, v = Object.fromEntries(new FormData(f));
    const t = f.querySelector('#nt');
    if (v.title.trim().length < 3) { t.setAttribute('aria-invalid', 'true'); t.focus(); return; }
    t.removeAttribute('aria-invalid');
    try {
      let targetUserId = null;
      if (v.email.trim()) {
        const { users } = await api('GET', `/users?q=${encodeURIComponent(v.email)}&limit=5`);
        const u = users.find((x) => x.email.toLowerCase() === v.email.trim().toLowerCase());
        if (!u) throw new Error('No client has that email');
        targetUserId = u.id;
      }
      await busy(f.querySelector('[type=submit]'), () => api('POST', '/notifications', { title: v.title, body: v.body, level: v.level, targetUserId, expiresInDays: v.expiresInDays || null }));
      toast('Announcement sent'); f.reset(); load();
    } catch (err) { toast(err.message, true); }
  });
  await load();
}

function auditPage() {
  const main = shell('audit', head('Audit log', 'Every admin change and refused attempt, with who, what, before and after. Entries cannot be edited or deleted.') + '<section class="panel" data-list></section>');
  const fmt = (o) => (o == null ? '' : esc(JSON.stringify(o)));
  listView(main, {
    endpoint: '/audit-log', key: 'entries',
    filters: '<label class="sr" for="af-r">Result</label><select id="af-r" data-filter="result"><option value="">All results</option><option value="ok">Succeeded</option><option value="refused">Refused</option></select><label class="sr" for="af-d">Period</label><select id="af-d" data-filter="days"><option value="">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>',
    empty: ['No admin changes yet', 'Changes made in this console are recorded here.'],
    columns: [
      { t: 'When', v: (e) => `${esc(dt(e.created_at))}<span class="sub mono">${esc(e.ip)}</span>` },
      { t: 'Admin', v: (e) => esc(e.admin_email) },
      { t: 'Action', v: (e) => `${e.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(e.action)}</b>${e.error ? `<span class="sub">${esc(e.error)}</span>` : ''}` },
      { t: 'Target', v: (e) => (e.target_type ? `<span class="mono">${esc(e.target_type)}:${esc(e.target_id)}</span>` : '—') },
      { t: 'Change', v: (e) => (e.before || e.after ? `<details><summary>View</summary><span class="sub mono">Before: ${fmt(e.before)}</span><span class="sub mono">After: ${fmt(e.after)}</span></details>` : '—') },
      { t: 'Reason', v: (e) => esc(e.reason || '—') },
    ],
  });
}

async function healthPage() {
  const main = shell('health', head('System health', 'Live checks against the running VSI server. Refreshes every 30 seconds.', `<button class="btn" id="rf">${ic('refresh')}Refresh</button>`) + `<div data-h>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-h]');
  async function load() {
    try {
      const h = await api('GET', '/health');
      const up = h.server.uptimeSec;
      box.innerHTML = `
        <dl class="strip">
          <div><dt>VSI server</dt><dd>${h.server.ok ? '<span class="tag ok">Running</span>' : '<span class="tag bad">Down</span>'}</dd></div>
          <div><dt>Database</dt><dd>${h.database.ok ? `<span class="tag ok">Connected</span><small>${h.database.pingMs} ms</small>` : '<span class="tag bad">Error</span>'}</dd></div>
          <div><dt>Uptime</dt><dd>${up > 86400 ? `${Math.floor(up / 86400)} d` : up > 3600 ? `${Math.floor(up / 3600)} h` : `${Math.floor(up / 60)} min`}</dd></div>
          <div><dt>Memory</dt><dd>${num(h.server.memoryMb)}<small>MB</small></dd></div>
          <div><dt>Audits running</dt><dd>${num(h.jobs.auditsRunning)}</dd></div>
          <div><dt>Failed audits today</dt><dd>${num(h.failedAuditsToday)}</dd></div>
        </dl>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><h2>Version</h2></div><div class="panel-b"><dl class="kv"><dt>VSI version</dt><dd>${esc(h.server.version || 'Unknown')}</dd><dt>Commit</dt><dd class="mono">${esc(h.server.commit || 'Not set (SOURCE_COMMIT)')}</dd><dt>Node.js</dt><dd>${esc(h.server.node)}</dd><dt>Rank scheduler</dt><dd>${esc(h.jobs.rankScheduler)}</dd><dt>Agent runs active</dt><dd>${num(h.jobs.agentRunsRunning)}</dd><dt>Checked</dt><dd>${esc(dt(h.checkedAt))}</dd></dl></div></section>
          <section class="panel"><div class="panel-h"><div><h2>Errors today</h2><p>Server-side failures per feature.</p></div></div>${h.errorsToday.length ? `<div class="tbl-wrap"><table><thead><tr><th>Feature</th><th class="num">Failed</th><th class="num">Requests</th><th>Last error</th></tr></thead><tbody>${h.errorsToday.map((e) => `<tr><td>${esc(e.label)}</td><td class="num"><span class="tag bad">${num(e.errors)}</span></td><td class="num">${num(e.requests)}</td><td><span class="sub">${esc(e.last_error || '')}</span><span class="sub">${esc(ago(e.last_error_at))}</span></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty"><b>No errors today</b>Every feature request succeeded.</div>`}</section>
        </div>`;
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  main.querySelector('#rf').addEventListener('click', (e) => busy(e.currentTarget, load));
  await load();
  state.timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
}


// ---------- SEO audits ----------
async function auditsPage(auditId) {
  if (auditId) return auditDetailPage(auditId);
  const main = shell('audits', head('SEO audits', 'Every site audit run by clients, with its result. Audits themselves are run by clients in VSI; here you can review them and set how large they can be.') +
    `<div data-st>${loadingHtml(2)}</div><section class="panel" data-list></section>${can('settings.read') ? `<section class="panel" data-set>${loadingHtml(2)}</section>` : ''}`);
  const st = main.querySelector('[data-st]');
  const list = listView(main, {
    endpoint: '/audits', key: 'audits', rowLink: (a) => `#/audits/${a.id}`,
    filters: '<label class="sr" for="as">Status</label><select id="as" data-filter="status"><option value="">All results</option><option value="done">Finished</option><option value="running">Running</option><option value="failed">Failed</option></select>',
    empty: ['No audits yet', 'Audits appear here once a client runs one on a website.'],
    columns: [
      { t: 'Website', v: (a) => `<a href="#/audits/${a.id}">${esc(a.domain)}</a><span class="sub">${esc(a.owner_email)}</span>` },
      { t: 'Result', v: (a) => (a.status === 'done' ? `<span class="tag ${a.score >= 80 ? 'ok' : a.score >= 50 ? 'warn' : 'bad'}">Health ${a.score}</span>` : a.status === 'failed' ? '<span class="tag bad">Failed</span>' : `<span class="tag info">${esc(a.status)}</span>`) },
      { t: 'Pages', num: true, v: (a) => `${num(a.pages_crawled)} / ${num(a.max_pages)}` },
      { t: 'Started', v: (a) => esc(dt(a.created_at)) },
    ],
  });
  api('GET', '/audits?limit=1').then((d) => {
    const x = d.stats;
    st.innerHTML = `<dl class="strip"><div><dt>Audits run</dt><dd>${num(x.total)}</dd></div><div><dt>Finished</dt><dd>${num(x.done)}</dd></div><div><dt>Failed</dt><dd>${num(x.failed)}</dd></div><div><dt>Running now</dt><dd>${num(x.running)}</dd></div><div><dt>Average health</dt><dd>${x.avgScore ?? '—'}</dd></div></dl>`;
  }).catch((e) => { st.innerHTML = errHtml(e); });
  const set = main.querySelector('[data-set]');
  if (set) {
    try {
      const { settings } = await api('GET', '/settings');
      const w = can('settings.write');
      set.innerHTML = `<div class="panel-h"><div><h2>Audit settings</h2><p>Applies to every audit started from now on, in VSI and in the agent.</p></div></div><form class="panel-b form" novalidate><div class="field"><label for="mp">Most pages one audit may check</label><input id="mp" name="maxPages" type="number" min="5" max="100" value="${settings.audit_limits.maxPages}" ${w ? '' : 'disabled'}><span class="hint">Between 5 and 100. Clients can choose fewer pages, never more.</span></div>${w ? '<div><button class="btn pri" type="submit">Save audit settings</button></div>' : ''}</form>`;
      set.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const el = e.target.querySelector('#mp'), n = Number(el.value);
        if (!(n >= 5 && n <= 100)) { el.setAttribute('aria-invalid', 'true'); el.focus(); return; }
        el.removeAttribute('aria-invalid');
        try { await busy(e.target.querySelector('[type=submit]'), () => api('PUT', '/settings/audit_limits', { value: { maxPages: n } })); toast('Audit settings saved'); } catch (err) { toast(err.message, true); }
      });
    } catch (e) { set.innerHTML = errHtml(e); }
  }
  return list;
}
async function auditDetailPage(id) {
  const main = shell('audits', `<div data-a>${loadingHtml(5)}</div>`);
  const box = main.querySelector('[data-a]');
  try {
    const d = await api('GET', `/audits/${id}`);
    const a = d.audit;
    box.innerHTML = head(`Audit of ${a.domain}`, `Run for ${esc(a.owner_email)} · ${esc(dt(a.created_at))}`, '', '<a href="#/audits">SEO audits</a> / Audit') + `
      <dl class="strip"><div><dt>Result</dt><dd>${a.status === 'done' ? `<span class="tag ${a.score >= 80 ? 'ok' : a.score >= 50 ? 'warn' : 'bad'}">Health ${a.score}</span>` : esc(a.status)}</dd></div><div><dt>Pages checked</dt><dd>${num(a.pages_crawled)}<small>of ${num(a.max_pages)}</small></dd></div>
      <div><dt>Errors</dt><dd>${num(d.counts?.error)}</dd></div><div><dt>Warnings</dt><dd>${num(d.counts?.warning)}</dd></div><div><dt>Notices</dt><dd>${num(d.counts?.notice)}</dd></div></dl>
      ${a.error ? `<div class="err-box">${esc(a.error)}</div>` : ''}
      <section class="panel"><div class="panel-h"><div><h2>Site-wide issues</h2><p>Problems with the whole website, not one page.</p></div></div>${d.siteIssues?.length ? `<ul class="list">${d.siteIssues.map((i) => `<li><span><span class="tag ${i.severity === 'error' ? 'bad' : i.severity === 'warning' ? 'warn' : 'info'}">${esc(i.severity)}</span> ${esc(i.message)}</span></li>`).join('')}</ul>` : '<div class="empty"><b>None found</b>No site-wide problems were recorded for this audit.</div>'}</section>`;
  } catch (e) { box.innerHTML = errHtml(e); }
}

// ---------- AI visibility ----------
async function aiPage() {
  const main = shell('ai', head('AI visibility', 'The AI search engines VSI asks on behalf of clients. Switch an engine off to stop VSI using it; clients stop seeing it straight away.') + `<div data-ai>${loadingHtml(5)}</div>`);
  const box = main.querySelector('[data-ai]');
  async function load() {
    let d;
    try { d = await api('GET', '/ai'); } catch (e) { box.innerHTML = errHtml(e); return; }
    const w = can('settings.write');
    box.innerHTML = `<dl class="strip"><div><dt>Prompts being tracked</dt><dd>${num(d.totals.prompts)}</dd></div><div><dt>Websites with prompts</dt><dd>${num(d.totals.websites)}</dd></div><div><dt>Checks run</dt><dd>${num(d.totals.checks)}</dd></div></dl>
      <section class="panel"><div class="panel-h"><div><h2>Engines</h2><p>${esc(d.note)}</p></div></div><div class="tbl-wrap"><table><thead><tr><th>Engine</th><th>Server key</th><th class="num">Checks (30 d)</th><th class="num">Mentioned</th><th class="num">Failed</th><th>Last check</th><th>Use it</th></tr></thead><tbody>${d.engines.map((e) => `<tr>
        <td><b>${esc(e.label)}</b>${e.lastError ? `<span class="sub">Last error: ${esc(e.lastError)}</span>` : ''}</td>
        <td>${e.configured ? '<span class="tag ok">Configured</span>' : '<span class="tag warn">Not configured</span>'}</td>
        <td class="num">${num(e.checks30d)}</td><td class="num">${num(e.mentioned30d)}</td><td class="num">${e.errors30d ? `<span class="tag bad">${num(e.errors30d)}</span>` : '0'}</td><td>${esc(ago(e.lastCheckAt))}</td>
        <td><label class="switch"><input type="checkbox" data-eng="${e.id}" data-label="${esc(e.label)}" ${e.enabled ? 'checked' : ''} ${w ? '' : 'disabled'}><i></i><span>${e.enabled ? 'On' : 'Off'}</span></label></td></tr>`).join('')}</tbody></table></div></section>
      <section class="panel"><div class="panel-h"><div><h2>Limits per plan</h2><p>Daily limits on AI checks and prompt ideas are set per plan.</p></div>${can('plans.read') ? '<a href="#/plans">Plans &amp; limits</a>' : ''}</div>${d.limits.dailyByPlan.length ? `<div class="tbl-wrap"><table><thead><tr><th>Plan</th><th class="num">AI checks per day</th><th class="num">Prompt ideas per day</th></tr></thead><tbody>${d.limits.dailyByPlan.map((p) => `<tr><td>${esc(p.plan)}</td><td class="num">${p.ai_visibility ?? 'No limit'}</td><td class="num">${p.ai_prompts ?? 'No limit'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No plans yet</b>Create a plan to set daily limits.</div>'}</section>`;
    box.querySelectorAll('[data-eng]').forEach((cb) => cb.addEventListener('change', async () => {
      const on = cb.checked; cb.checked = !on;
      const v = on ? {} : await confirmDlg({ title: `Turn off ${cb.dataset.label}?`, body: 'VSI stops asking this engine. Clients no longer see it in AI visibility checks. Past results are kept.', confirm: 'Turn off', danger: true });
      if (!v) return;
      const value = Object.fromEntries([...box.querySelectorAll('[data-eng]')].map((x) => [x.dataset.eng, x === cb ? on : x.checked]));
      try { await api('PUT', '/settings/ai_engines', { value }); toast(`${cb.dataset.label} turned ${on ? 'on' : 'off'}`); load(); } catch (e) { toast(e.message, true); }
    }));
  }
  await load();
}

// ---------- research and content ----------
async function researchPage() {
  const main = shell('research', head('Research & content', 'How clients use keyword research, rank tracking, competitor tools and the content generator, and the limits on them.') + `<div data-r>${loadingHtml(5)}</div>`);
  const box = main.querySelector('[data-r]');
  try {
    const d = await api('GET', '/research');
    const w = can('settings.write');
    box.innerHTML = `<dl class="strip"><div><dt>Saved keywords</dt><dd>${num(d.totals.savedKeywords)}</dd></div><div><dt>Tracked keywords</dt><dd>${num(d.totals.trackedKeywords)}</dd></div><div><dt>Competitors</dt><dd>${num(d.totals.competitors)}</dd></div><div><dt>Articles written</dt><dd>${num(d.totals.articles)}</dd></div></dl>
      <div class="grid2"><section class="panel"><div class="panel-h"><div><h2>Use in the last 30 days</h2></div></div>${d.usage30d.length ? `<div class="tbl-wrap"><table><thead><tr><th>Tool</th><th class="num">Requests</th><th class="num">Clients</th><th class="num">Failed</th></tr></thead><tbody>${d.usage30d.map((u) => `<tr><td>${esc(u.label)}</td><td class="num">${num(u.requests)}</td><td class="num">${num(u.users)}</td><td class="num">${u.errors ? `<span class="tag bad">${num(u.errors)}</span>` : '0'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No use yet</b>Counts appear when clients use these tools.</div>'}</section>
      <section class="panel"><div class="panel-h"><h2>Heaviest users</h2></div>${d.topUsers.length ? `<ul class="list">${d.topUsers.map((u) => `<li><a href="#/clients/${u.id}">${esc(u.email)}</a><span class="sub">${num(u.requests)} request${u.requests === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : '<div class="empty"><b>Nobody yet</b>The most active clients are listed here.</div>'}</section></div>
      <section class="panel"><div class="panel-h"><div><h2>Keyword tracking limit</h2><p>Most keywords one website may track for rank checks. Daily request limits for each tool are set per plan.</p></div>${can('plans.read') ? '<a href="#/plans">Plans &amp; limits</a>' : ''}</div>
        <form class="panel-b form" novalidate><div class="field"><label for="mk">Tracked keywords per website</label><input id="mk" name="n" type="number" min="1" max="1000" value="${d.limits.maxTrackedKeywords}" ${w ? '' : 'disabled'}><span class="hint">Between 1 and 1000. Websites already over the limit keep their keywords but cannot add more.</span></div>${w ? '<div><button class="btn pri" type="submit">Save limit</button></div>' : ''}</form></section>
      <section class="panel"><div class="panel-h"><div><h2>Content generator</h2><p>Default tone, length and brand-mention style are set under Content defaults.</p></div>${can('settings.read') ? '<a href="#/content">Content defaults</a>' : ''}</div></section>`;
    box.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const el = e.target.querySelector('#mk'), n = Number(el.value);
      if (!(n >= 1 && n <= 1000)) { el.setAttribute('aria-invalid', 'true'); el.focus(); return; }
      el.removeAttribute('aria-invalid');
      try { await busy(e.target.querySelector('[type=submit]'), () => api('PUT', '/settings/research_limits', { value: { maxTrackedKeywords: n } })); toast('Limit saved'); } catch (err) { toast(err.message, true); }
    });
  } catch (e) { box.innerHTML = errHtml(e); }
}

// ---------- router ----------
const PAGES = { '': [overviewPage, 'overview.read'], clients: [clientsPage, 'users.read'], sites: [sitesPage, 'projects.read'], roles: [rolesPage, 'users.read'], modules: [modulesPage, 'modules.read'], plans: [plansPage, 'plans.read'], settings: [settingsPage, 'settings.read'], content: [contentPage, 'settings.read'], integrations: [integrationsPage, 'integrations.read'], notifications: [notificationsPage, 'notifications.read'], audit: [auditPage, 'audit.read'], audits: [() => auditsPage(null), 'projects.read'], ai: [aiPage, 'projects.read'], research: [researchPage, 'projects.read'], health: [healthPage, 'health.read'] };
async function route() {
  clearInterval(state.timer);
  if (dlg.open) dlg.close();
  if (!state.me) return renderLogin();
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [seg, id] = path.split('/');
  const params = new URLSearchParams(qs);
  try {
    if (seg === 'clients' && id) return await clientPage(Number(id));
    if (seg === 'sites' && id) return await sitePage(Number(id));
    if (seg === 'audits' && id) return await auditsPage(Number(id));
    const p = PAGES[seg] || PAGES[''];
    if (!can(p[1])) { shell(seg, head('Not available', 'Your role does not include this section.')); return; }
    await p[0](params);
  } catch (e) { if (state.me) toast(e.message, true); }
  document.getElementById('main')?.focus?.();
}
window.addEventListener('hashchange', route);
(async () => {
  try {
    const me = await api('GET', '/session');
    state.me = me.user; state.perms = me.permissions || [];
  } catch (e) { root.innerHTML = `<div class="main">${errHtml(e)}</div>`; return; }
  route();
})();
