// VSI Super Admin v3 pages: dashboard, clients, roles, sidebar editor, modules, plugins, plans, integrations, jobs,
// settings and health. Every write goes to VSI; changes that affect customers show their impact before publishing.
import { state, ROLE_LABEL, esc, num, dt, ago, can, ic, api, toast, busy, confirmDlg, infoDlg, loadingHtml, errHtml, statusTag, roleTag, shell, head, listView } from './core.js';

// ---------- shared pieces ----------
const STATUS = { healthy: ['ok', 'Healthy'], warning: ['warn', 'Warning'], error: ['bad', 'Error'], offline: ['', 'Offline'], pending: ['info', 'Pending'] };
const pill = (s) => { const [c, l] = STATUS[s] || ['', s]; return `<span class="tag ${c}">${ic(s === 'healthy' ? 'check' : s === 'error' || s === 'warning' ? 'alert' : 'refresh')}${l}</span>`; };
const vsiIcon = (name) => `<svg class="vi" aria-hidden="true"><use href="vsi-icons.svg#${esc(name)}"/></svg>`;
const plural = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;

// Shows what a change will do and asks for a reason before it is published. Resolves to the reason, or null.
async function confirmImpact({ title, impact, confirm = 'Publish', extra = '' }) {
  const changes = (impact.changes || []).slice(0, 12).map((c) => {
    if (c.module) return `<li><b>${esc(c.label)}</b>: ${esc(c.from)} → ${esc(c.to)}${c.usersLosingAccess ? ` <span class="tag bad">${plural(c.usersLosingAccess, 'account')} lose access</span>` : ''}${c.usersGainingAccess ? ` <span class="tag ok">${plural(c.usersGainingAccess, 'account')} gain access</span>` : ''}</li>`;
    if (c.key) return `<li><b>${esc(c.key.replace(/_/g, ' '))}</b> changes</li>`;
    const what = { added: 'Added', removed: 'Removed', renamed: 'Renamed', moved: 'Moved', hidden: 'Hidden', shown: 'Shown again', audience: 'Who sees it changed', edited: 'Edited', reordered: 'Reordered' }[c.change] || c.change;
    return `<li><b>${esc(what)}</b>: ${esc(c.change === 'renamed' ? `${c.from} → ${c.to}` : c.label || '')}</li>`;
  }).join('');
  const more = (impact.changes || []).length > 12 ? `<li>…and ${(impact.changes.length - 12)} more</li>` : '';
  const notes = (impact.notes || []).map((n) => `<p class="hint">${esc(n)}</p>`).join('');
  const v = await confirmDlg({
    title, confirm, danger: !!impact.interruptsAccess, reason: true,
    body: `${esc(impact.summary || '')}`,
    fields: `${impact.interruptsAccess ? `<div class="warn-box" role="alert">${ic('alert')}<span>This change interrupts access for customers as soon as it is published.</span></div>` : ''}
      ${changes ? `<ul class="impact">${changes}${more}</ul>` : ''}${notes}${extra}`,
  });
  return v ? v.reason : null;
}
// Publishes through a preview first; offers Undo (roll back to the previous version) afterwards.
async function previewAndPublish(kind, data, { title, done }) {
  const prev = await api('POST', `/config/${kind}/preview`, { data });
  if (!prev.impact.changes.length) { toast('Nothing changes'); return null; }
  const reason = await confirmImpact({ title, impact: prev.impact });
  if (!reason) return null;
  const out = await api('POST', `/config/${kind}/publish`, { data, reason });
  toast(`Published version ${out.version}`, false, { label: 'Undo', run: () => undo(kind, out.version, done) });
  done?.();
  return out;
}
async function undo(kind, version, done) {
  try { const r = await api('POST', `/config/${kind}/rollback/${version - 1}`, { reason: 'Undo' }); toast(`Undone. Now on version ${r.version}`); done?.(); } catch (e) { toast(e.message, true); }
}
// Version history with rollback, for nav / modules / settings.
function historyPanel(kind, history, onDone, perm) {
  if (!history.length) return '<div class="empty"><b>No changes yet</b>Every published change is listed here and can be rolled back.</div>';
  return `<div class="tbl-wrap"><table><thead><tr><th>Version</th><th>Change</th><th>By</th><th>When</th><th></th></tr></thead><tbody>${history.map((h, i) => `<tr>
    <td>${h.status === 'published' ? `<span class="tag ok">v${h.version} · live</span>` : `<span class="tag">v${h.version}</span>`}</td>
    <td>${esc(h.note || '—')}${h.impact?.summary ? `<span class="sub">${esc(h.impact.summary)}</span>` : ''}</td>
    <td>${esc(h.createdBy || 'System')}</td><td>${esc(dt(h.publishedAt || h.createdAt))}</td>
    <td>${h.status !== 'published' && can(perm) ? `<button class="btn sm" data-rb="${h.version}">Restore</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function bindHistory(box, kind, onDone) {
  box.querySelectorAll('[data-rb]').forEach((b) => b.addEventListener('click', async () => {
    const v = await confirmDlg({ title: `Restore version ${b.dataset.rb}?`, body: 'This publishes that version again as a new version. Customers see it straight away. The current version stays in history.', confirm: 'Restore', reason: true });
    if (!v) return;
    try { const r = await busy(b, () => api('POST', `/config/${kind}/rollback/${b.dataset.rb}`, { reason: v.reason })); toast(`Restored. Now on version ${r.version}`); onDone(); } catch (e) { toast(e.message, true); }
  }));
}
const tabs = (items, active) => `<div class="segs" role="tablist">${items.map(([id, label]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === active}">${esc(label)}</button>`).join('')}</div>`;

// ---------- charts (single-hue bars and lines; every chart has a tooltip and a table of its numbers) ----------
const numbersTable = (cols, rows) => `<details class="nums"><summary>Show the numbers</summary><div class="tbl-wrap"><table><thead><tr>${cols.map((c, i) => `<th class="${i ? 'num' : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td class="${i ? 'num' : ''}">${i ? num(v) : esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
function lineChart(points, { label }) {
  if (!points.length) return '<div class="empty"><b>No data yet</b>Nothing has happened in this period.</div>';
  const W = 520, H = 150, P = 6;
  const max = Math.max(1, ...points.map((p) => p.v)), min = Math.min(...points.map((p) => p.v));
  const lo = Math.max(0, min - (max - min) * 0.1);
  const x = (i) => P + (points.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (points.length - 1));
  const y = (v) => H - P - ((v - lo) / Math.max(1, max - lo)) * (H - 2 * P - 14);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${d}L${x(points.length - 1).toFixed(1)},${H - P}L${x(0).toFixed(1)},${H - P}Z`;
  const last = points.at(-1);
  return `<div class="chart" data-line='${esc(JSON.stringify(points.map((p, i) => [x(i), y(p.v), p.label, p.v])))}' data-w="${W}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}: ${num(last.v)} on ${esc(last.label)}" preserveAspectRatio="none">
      <line x1="${P}" x2="${W - P}" y1="${H - P}" y2="${H - P}" class="axis"/>
      <path d="${area}" class="area"/><path d="${d}" class="line"/>
      <circle cx="${x(points.length - 1)}" cy="${y(last.v)}" r="4" class="dot"/>
      <line class="cross" x1="0" x2="0" y1="${P}" y2="${H - P}" visibility="hidden"/>
    </svg><div class="tip" hidden></div>
    <div class="bars-x"><span>${esc(points[0].label)}</span><span>${esc(last.label)}: <b>${num(last.v)}</b></span></div></div>`;
}
function hbars(rows, { label, unit = '' }) {
  if (!rows.length) return '<div class="empty"><b>No data yet</b>Nothing to show for this period.</div>';
  const max = Math.max(1, ...rows.map((r) => r.v));
  return `<div class="hbars" role="img" aria-label="${esc(label)}">${rows.map((r) => `<div class="hb" tabindex="0" title="${esc(r.label)}: ${num(r.v)}${unit}"><span class="hb-l">${esc(r.label)}</span><span class="hb-t"><span class="hb-f" data-w="${Math.round((r.v / max) * 100)}"></span></span><span class="hb-v">${num(r.v)}</span></div>`).join('')}</div>`;
}
function columns(rows, { label }) {
  if (!rows.length) return '<div class="empty"><b>No activity yet</b>Requests appear here once customers use VSI features.</div>';
  const max = Math.max(1, ...rows.map((r) => r.ok + r.failed));
  return `<div class="cols" role="img" aria-label="${esc(label)}">${rows.map((r) => `<span class="col" tabindex="0" title="${esc(r.label)}: ${num(r.ok)} succeeded, ${num(r.failed)} failed">
      <span class="c-fail" data-h="${(r.failed / max) * 100}"></span><span class="c-ok" data-h="${(r.ok / max) * 100}"></span></span>`).join('')}</div>
    <div class="bars-x"><span>${esc(rows[0].label)}</span><span class="legend"><i class="lg-ok"></i>Succeeded <i class="lg-fail"></i>Failed</span><span>${esc(rows.at(-1).label)}</span></div>`;
}
// Geometry and hover, applied after render (inline styles are not allowed by the page's security policy).
function hydrateCharts(box) {
  box.querySelectorAll('.hb-f').forEach((el) => { el.style.width = `${Math.max(1, Number(el.dataset.w))}%`; });
  box.querySelectorAll('.cols .col span').forEach((el) => { const h = Number(el.dataset.h); el.style.height = h ? `max(2px, ${h}%)` : '0'; });
  box.querySelectorAll('.chart[data-line]').forEach((c) => {
    const pts = JSON.parse(c.dataset.line), W = Number(c.dataset.w);
    const svg = c.querySelector('svg'), tip = c.querySelector('.tip'), cross = c.querySelector('.cross');
    const show = (clientX) => {
      const r = svg.getBoundingClientRect();
      const vx = ((clientX - r.left) / r.width) * W;
      let best = pts[0];
      for (const p of pts) if (Math.abs(p[0] - vx) < Math.abs(best[0] - vx)) best = p;
      cross.setAttribute('x1', best[0]); cross.setAttribute('x2', best[0]); cross.setAttribute('visibility', 'visible');
      tip.hidden = false; tip.textContent = `${best[2]}: ${num(best[3])}`;
      tip.style.left = `${Math.min(r.width - 120, Math.max(0, (best[0] / W) * r.width - 50))}px`;
    };
    svg.addEventListener('pointermove', (e) => show(e.clientX));
    svg.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  });
}
const daysBetween = (days) => { const out = []; for (let i = days - 1; i >= 0; i--) out.push(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10)); return out; };

// ---------- dashboard ----------
async function overviewPage(params) {
  const days = Number(params.get('days')) || 30;
  const quick = [
    can('clients.create') ? `<a class="btn" href="#/clients?new=1">${ic('plus')}New client</a>` : '',
    can('users.create') ? `<a class="btn" href="#/users">${ic('user')}Users</a>` : '',
    can('notifications.write') ? `<a class="btn" href="#/notifications">${ic('bell')}Send announcement</a>` : '',
  ].join('');
  const main = shell('', head('Dashboard', 'Live figures from the VSI database. Nothing here is estimated.', `${quick}<label class="sr" for="rng">Date range</label><select id="rng">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>Last ${d} days</option>`).join('')}</select>`) + `<div data-ov>${loadingHtml(8)}</div>`);
  main.querySelector('#rng').addEventListener('change', (e) => { location.hash = `#/?days=${e.target.value}`; });
  const box = main.querySelector('[data-ov]');
  async function load() {
    try {
      const [d, h, ints] = await Promise.all([api('GET', `/overview?days=${days}`), can('health.read') ? api('GET', '/health').catch(() => null) : null, can('integrations.read') ? api('GET', '/integrations').catch(() => null) : null]);
      const t = d.totals, pl = d.platform;
      const worst = h ? (h.components.find((c) => c.status === 'error') ? 'error' : h.components.find((c) => c.status === 'warning') ? 'warning' : 'healthy') : null;
      const activeInts = ints ? ints.integrations.filter((i) => i.configured && i.enabled !== false).length : null;
      const span = Math.min(days, 90);
      const dayList = daysBetween(span);
      const cum = (series, before) => { const m = new Map(series.map((r) => [r.day, r.n])); let run = before + series.filter((r) => r.day < dayList[0]).reduce((s, r) => s + r.n, 0); return dayList.map((day) => { run += m.get(day) || 0; return { label: day, v: run }; }); };
      const byDay = new Map(d.daily.map((x) => [x.day, x]));
      const reqRows = dayList.map((day) => ({ label: day, ok: (byDay.get(day)?.requests || 0) - (byDay.get(day)?.errors || 0), failed: byDay.get(day)?.errors || 0 }));
      const userPts = cum(d.series.users, d.series.usersBefore), sitePts = cum(d.series.websites, d.series.websitesBefore);
      box.innerHTML = `
        <dl class="strip">
          <div><dt>Total users</dt><dd>${num(t.users)}<small>+${num(t.newUsers)} new</small></dd></div>
          <div><dt>Active users</dt><dd>${num(t.activeUsers)}<small>signed in</small></dd></div>
          <div><dt>Suspended users</dt><dd>${num(t.suspendedUsers)}</dd></div>
          <div><dt>Clients</dt><dd>${num(d.clients.total)}${d.clients.suspended ? `<small>${num(d.clients.suspended)} suspended</small>` : ''}</dd></div>
          <div><dt>Websites</dt><dd>${num(t.websites)}</dd></div>
          <div><dt>Active subscriptions</dt><dd>${num(d.activeSubscriptions)}</dd></div>
        </dl>
        <dl class="strip">
          <div><dt>SEO audits run</dt><dd>${num(pl.totalAudits)}</dd></div>
          <div><dt>Feature requests</dt><dd>${num(pl.apiRequests)}<small>${num(pl.requestsToday)} today</small></dd></div>
          <div><dt>Failed requests</dt><dd>${num(t.errors)}<small>last ${days} d</small></dd></div>
          <div><dt>Active integrations</dt><dd>${activeInts == null ? '—' : `${num(activeInts)}<small>of ${ints.integrations.length}</small>`}</dd></div>
          <div><dt>System health</dt><dd>${worst ? `<a href="#/health" class="dd-link">${pill(worst)}</a>` : '—'}</dd></div>
          <div><dt>Revenue</dt><dd class="muted-dd">Billing not enabled</dd></div>
        </dl>
        ${d.alerts.length ? `<section class="panel"><div class="panel-h"><h2>Alerts</h2></div><ul class="alerts">${d.alerts.map((a) => `<li><span class="tag ${a.level === 'bad' ? 'bad' : 'warn'}">${ic('alert')}${a.level === 'bad' ? 'Problem' : 'Check'}</span><span>${esc(a.text)}</span></li>`).join('')}</ul></section>` : ''}
        <div class="grid2">
          <section class="panel"><div class="panel-h"><div><h2>User growth</h2><p>Total accounts over the last ${span} days.</p></div></div><div class="panel-b">${lineChart(userPts, { label: 'Total users' })}${numbersTable(['Day', 'Users'], userPts.filter((_, i) => i % Math.ceil(span / 15) === 0 || i === userPts.length - 1).map((p) => [p.label, p.v]))}</div></section>
          <section class="panel"><div class="panel-h"><div><h2>Website growth</h2><p>Total websites over the last ${span} days.</p></div></div><div class="panel-b">${lineChart(sitePts, { label: 'Total websites' })}${numbersTable(['Day', 'Websites'], sitePts.filter((_, i) => i % Math.ceil(span / 15) === 0 || i === sitePts.length - 1).map((p) => [p.label, p.v]))}</div></section>
        </div>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><div><h2>API usage</h2><p>Feature requests per day, counted on the server.</p></div></div><div class="panel-b">${columns(reqRows.some((r) => r.ok || r.failed) ? reqRows : [], { label: 'Requests per day' })}${numbersTable(['Day', 'Succeeded', 'Failed'], reqRows.filter((r) => r.ok || r.failed).map((r) => [r.label, r.ok, r.failed]))}</div></section>
          <section class="panel"><div class="panel-h"><div><h2>Module usage</h2><p>Requests per feature in the last ${days} days.</p></div></div><div class="panel-b">${hbars(d.usage.slice(0, 8).map((u) => ({ label: u.label, v: u.requests })), { label: 'Requests per feature' })}${numbersTable(['Feature', 'Requests', 'Failed'], d.usage.map((u) => [u.label, u.requests, u.errors]))}</div></section>
        </div>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><div><h2>Subscriptions by plan</h2><p>Accounts and clients on each plan.</p></div>${can('plans.read') ? '<a href="#/plans">Plans</a>' : ''}</div><div class="panel-b">${hbars(d.planDistribution.map((p) => ({ label: `${p.name}${p.active ? '' : ' (off)'}`, v: p.users + p.clients })), { label: 'Accounts and clients per plan' })}${numbersTable(['Plan', 'Users', 'Clients'], d.planDistribution.map((p) => [p.name, p.users, p.clients]))}</div></section>
          <section class="panel"><div class="panel-h"><div><h2>Most active clients</h2><p>Requests by each client's members, last ${days} days.</p></div>${can('clients.read') ? '<a href="#/clients">Clients</a>' : ''}</div><div class="panel-b">${hbars(d.clientActivity.map((c) => ({ label: c.name, v: c.requests })), { label: 'Requests per client' })}</div></section>
        </div>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><h2>Recent admin activity</h2>${can('audit.read') ? '<a href="#/audit">Audit log</a>' : ''}</div><ul class="list">${d.recentActions.map((a) => `<li><span>${a.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(a.action)}</b> <span class="sub">${esc(a.admin_email)}</span></span><span class="sub">${ago(a.created_at)}</span></li>`).join('') || '<li class="sub">No admin changes yet</li>'}</ul></section>
          <section class="panel"><div class="panel-h"><h2>Newest users</h2>${can('users.read') ? '<a href="#/users">All users</a>' : ''}</div><ul class="list">${d.recentUsers.map((u) => `<li><a href="#/users/${u.id}">${esc(u.email)}</a><span class="sub">${ago(u.created_at)}</span></li>`).join('') || '<li class="sub">No users yet</li>'}</ul></section>
        </div>`;
      hydrateCharts(box);
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  await load();
  state.timer = setInterval(() => { if (!document.hidden && !document.querySelector('dialog[open]')) load(); }, 30_000);
}

// ---------- clients ----------
async function planSelect(id, selected, { name = 'planId', none = 'No plan', onlyActive = true } = {}) {
  const { plans } = await api('GET', '/plans');
  return `<select id="${id}" name="${name}"><option value="">${esc(none)}</option>${plans.filter((p) => !onlyActive || p.active || p.id === selected).map((p) => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}${p.active ? '' : ' (switched off)'}</option>`).join('')}</select>`;
}
function clientsPage(params) {
  const main = shell('clients', head('Clients', 'Companies you serve. A client groups user accounts: its plan, feature access and suspension apply to every member.', can('clients.create') ? `<button class="btn pri" id="new">${ic('plus')}New client</button>` : '') + '<section class="panel" data-list></section>');
  listView(main, {
    endpoint: '/clients', key: 'clients', rowLink: (c) => `#/clients/${c.id}`,
    filters: '<label class="sr" for="cs">Status</label><select id="cs" data-filter="status"><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select>',
    empty: ['No clients yet', 'Create a client, then add the user accounts that belong to it.'],
    columns: [
      { t: 'Client', v: (c) => `<a href="#/clients/${c.id}">${esc(c.name)}</a>${c.notes ? `<span class="sub">${esc(c.notes.slice(0, 80))}</span>` : ''}` },
      { t: 'Status', v: (c) => statusTag(c.status) },
      { t: 'Plan', v: (c) => esc(c.planName || 'No plan') },
      { t: 'Members', num: true, v: (c) => num(c.members) },
      { t: 'Websites', num: true, v: (c) => num(c.websites) },
      { t: 'Created', v: (c) => esc(dt(c.createdAt)) },
    ],
  });
  const create = async () => {
    const v = await confirmDlg({ title: 'New client', confirm: 'Create client', fields: `<div class="field"><label for="c-n">Company name</label><input id="c-n" name="name" type="text" maxlength="120" required></div>
      <div class="field"><label for="c-p">Plan</label>${await planSelect('c-p', null)}<span class="hint">Applies to every member who has no plan of their own.</span></div>
      <div class="field"><label for="c-x">Notes (optional)</label><textarea id="c-x" name="notes" maxlength="1000"></textarea></div>` });
    if (!v) return;
    try { const r = await api('POST', '/clients', { name: v.name, planId: v.planId || null, notes: v.notes }); toast('Client created'); location.hash = `#/clients/${r.client.id}`; } catch (e) { toast(e.message, true); }
  };
  main.querySelector('#new')?.addEventListener('click', create);
  if (params?.get('new') && can('clients.create')) create();
}
async function clientPage(id) {
  const main = shell('clients', `<div data-c>${loadingHtml(8)}</div>`);
  const box = main.querySelector('[data-c]');
  async function load() {
    let d;
    try { d = await api('GET', `/clients/${id}`); } catch (e) { box.innerHTML = errHtml(e); return; }
    const c = d.client;
    const why = { client: 'Set for this client', global: 'Off for everyone (Modules)', plan: 'Not in the plan', default: 'Default' };
    box.innerHTML = head(c.name, `${statusTag(c.status)} ${c.status === 'suspended' && c.suspendedReason ? `<span class="sub">${esc(c.suspendedReason)}</span>` : ''} · created ${esc(dt(c.createdAt))}`,
      `${can('clients.write') ? '<button class="btn" data-a="edit">Edit</button>' : ''}
       ${can('clients.suspend') ? (c.status === 'suspended' ? '<button class="btn pri" data-a="activate">Reactivate</button>' : '<button class="btn danger" data-a="suspend">Suspend client</button>') : ''}
       ${can('clients.delete') ? '<button class="btn danger" data-a="delete">Delete</button>' : ''}`, '<a href="#/clients">Clients</a> / Client') + `
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Plan</h2></div><div class="panel-b"><dl class="kv">
          <dt>Plan</dt><dd>${can('clients.write') ? `<label class="sr" for="cp">Plan</label>${await planSelect('cp', c.planId)}` : esc(c.planName || 'No plan')}<span class="hint">Members without their own plan use this one.</span></dd>
          <dt>Team members</dt><dd>${num(d.members.length)}${c.memberLimit != null ? ` of ${num(c.memberLimit)} allowed` : ''}</dd>
          <dt>Notes</dt><dd>${esc(c.notes || '—')}</dd></dl></div></section>
        <section class="panel"><div class="panel-h"><div><h2>Websites</h2><p>Owned by this client's members.</p></div></div>${d.websites.length ? `<ul class="list">${d.websites.map((w) => `<li><a href="#/sites/${w.id}">${esc(w.domain)}</a><span class="sub">${w.disabled ? '<span class="tag bad">Switched off</span> ' : ''}${w.health != null ? `Health ${w.health} · ` : ''}${esc(w.owner_email)}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No websites yet</b>Websites added by members appear here.</div>'}</section>
      </div>
      <section class="panel"><div class="panel-h"><div><h2>Members</h2><p>User accounts that belong to ${esc(c.name)}.</p></div>${can('clients.write') ? '<span class="tools"><button class="btn" data-a="addmember">Add existing user</button></span>' : ''}</div>
        ${d.members.length ? `<div class="tbl-wrap"><table><thead><tr><th>User</th><th>Status</th><th>Role</th><th class="num">Websites</th><th>Last sign-in</th><th></th></tr></thead><tbody>${d.members.map((u) => `<tr><td><a href="#/users/${u.id}">${esc(u.email)}</a><span class="sub">${esc(u.name || '')}</span></td><td>${statusTag(u.status)}</td><td>${roleTag(u.role)}</td><td class="num">${num(u.websites)}</td><td>${esc(ago(u.lastLoginAt))}</td><td>${can('clients.write') ? `<button class="btn sm" data-rm="${u.id}" data-email="${esc(u.email)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No members yet</b>Add the user accounts that belong to this client.</div>'}</section>
      <section class="panel"><div class="panel-h"><div><h2>Features for this client</h2><p>Override what every member gets. A user's own override still wins.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Feature</th><th>Now</th><th>Why</th><th>Client setting</th></tr></thead><tbody>${d.modules.map((m) => `<tr><td>${esc(m.label)}<span class="sub">${esc(m.group)}</span></td>
          <td>${m.enabled ? '<span class="tag ok">On</span>' : '<span class="tag bad">Off</span>'}</td><td><span class="sub">${esc(why[m.reason] || m.reason)}</span></td>
          <td>${can('modules.write') ? `<label class="sr" for="co-${m.id}">Setting for ${esc(m.label)}</label><select id="co-${m.id}" data-mod="${m.id}"><option value="" ${m.override == null ? 'selected' : ''}>Default</option><option value="1" ${m.override === true ? 'selected' : ''}>Always on</option><option value="0" ${m.override === false ? 'selected' : ''}>Off for this client</option></select>` : esc(m.override == null ? 'Default' : m.override ? 'Always on' : 'Off')}</td></tr>`).join('')}</tbody></table></div></section>
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Recent audits</h2></div>${d.audits.length ? `<ul class="list">${d.audits.map((a) => `<li><a href="#/audits/${a.id}">${esc(a.domain)}</a><span class="sub">${a.status === 'done' ? `Health ${a.score}` : esc(a.status)} · ${esc(ago(a.created_at))}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No audits yet</b>Audits run by members appear here.</div>'}</section>
        <section class="panel"><div class="panel-h"><h2>Admin history</h2></div>${d.history.length ? `<ul class="list">${d.history.map((h) => `<li><span>${h.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(h.action)}</b><span class="sub"> ${esc(h.admin_email)}${h.reason ? ` · “${esc(h.reason)}”` : ''}</span></span><span class="sub">${esc(ago(h.created_at))}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No admin changes</b>Changes made here are listed.</div>'}</section>
      </div>`;
    const act = (sel, fn) => box.querySelector(sel)?.addEventListener('click', (e) => fn(e.currentTarget));
    act('[data-a="edit"]', async () => {
      const v = await confirmDlg({ title: 'Edit client', confirm: 'Save', fields: `<div class="field"><label for="e-n">Company name</label><input id="e-n" name="name" type="text" value="${esc(c.name)}" maxlength="120"></div><div class="field"><label for="e-x">Notes</label><textarea id="e-x" name="notes" maxlength="1000">${esc(c.notes)}</textarea></div>` });
      if (v) try { await api('PATCH', `/clients/${c.id}`, v); toast('Client saved'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="suspend"]', async (b) => {
      const v = await confirmDlg({ title: `Suspend ${c.name}?`, body: `All ${plural(d.members.length, 'member')} are signed out at once and cannot sign in until you reactivate the client. Their data is kept.`, confirm: 'Suspend client', danger: true, reason: true });
      if (v) try { const r = await busy(b, () => api('POST', `/clients/${c.id}/status`, { status: 'suspended', reason: v.reason })); toast(`Client suspended. ${plural(r.signedOut, 'session')} ended.`); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="activate"]', async (b) => {
      const v = await confirmDlg({ title: `Reactivate ${c.name}?`, body: 'Members can sign in again straight away.', confirm: 'Reactivate', reason: true });
      if (v) try { await busy(b, () => api('POST', `/clients/${c.id}/status`, { status: 'active', reason: v.reason })); toast('Client reactivated'); load(); } catch (e) { toast(e.message, true); }
    });
    act('[data-a="delete"]', async () => {
      const v = await confirmDlg({ title: `Delete ${c.name}?`, body: 'The client record is removed. Its members keep their accounts and websites and simply no longer belong to a client.', confirm: 'Delete client', danger: true, reason: true, typed: c.name });
      if (v) try { await api('DELETE', `/clients/${c.id}?confirm=${encodeURIComponent(c.name)}&reason=${encodeURIComponent(v.reason)}`); toast('Client deleted'); location.hash = '#/clients'; } catch (e) { toast(e.message, true); }
    });
    act('[data-a="addmember"]', async () => {
      const v = await confirmDlg({ title: `Add a member to ${c.name}`, body: 'The person must already have a VSI account. Create one under Users if needed.', confirm: 'Add member', fields: '<div class="field"><label for="m-e">Their email</label><input id="m-e" name="email" type="email" autocomplete="off"></div>' });
      if (v) try { await api('POST', `/clients/${c.id}/members`, { email: v.email }); toast('Member added'); load(); } catch (e) { toast(e.message, true); }
    });
    box.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
      const v = await confirmDlg({ title: `Remove ${b.dataset.email}?`, body: 'Their account and websites are kept. They stop getting this client’s plan and feature settings.', confirm: 'Remove' });
      if (v) try { await api('DELETE', `/clients/${c.id}/members/${b.dataset.rm}`); toast('Member removed'); load(); } catch (e) { toast(e.message, true); }
    }));
    box.querySelector('#cp')?.addEventListener('change', async (e) => {
      try { await api('PATCH', `/clients/${c.id}`, { planId: e.target.value || null }); toast('Plan updated'); load(); } catch (err) { toast(err.message, true); load(); }
    });
    box.querySelectorAll('[data-mod]').forEach((sel) => sel.addEventListener('change', async () => {
      try { await api('PUT', `/clients/${c.id}/modules/${sel.dataset.mod}`, { enabled: sel.value === '' ? null : sel.value === '1' }); toast('Feature access updated. Members see it straight away.'); load(); } catch (e) { toast(e.message, true); load(); }
    }));
  }
  await load();
}

// ---------- roles ----------
async function rolesPage() {
  const main = shell('roles', head('Roles & permissions', 'Who may do what in this console. Checked by VSI on every request. Only a Super Admin changes roles, and nobody can change their own.') + `<section class="panel" data-list></section><div data-matrix>${loadingHtml(4)}</div>`);
  const ORDER = ['user', 'viewer', 'analyst', 'support', 'manager', 'admin', 'super_admin'];
  const list = listView(main, {
    endpoint: '/users', key: 'users', extra: { staff: '1' }, rowLink: (u) => `#/users/${u.id}`,
    empty: ['No staff yet', 'Give someone a role here. Super Admins set in ADMIN_EMAILS always appear.'],
    columns: [
      { t: 'Account', v: (u) => `<a href="#/users/${u.id}">${esc(u.email)}</a><span class="sub">${esc(u.name || '')}</span>` },
      { t: 'Role', v: (u) => roleTag(u.role) + (u.bootstrapAdmin ? ' <span class="sub">set by ADMIN_EMAILS</span>' : '') },
      { t: 'Status', v: (u) => statusTag(u.status) },
      { t: 'Last sign-in', v: (u) => esc(ago(u.lastLoginAt)) },
      { t: '', v: (u) => (can('roles.grant') && !u.bootstrapAdmin && u.id !== state.me.id ? `<button class="btn sm" data-role="${u.id}" data-email="${esc(u.email)}" data-cur="${u.role}">Change role</button>` : '') },
    ],
  });
  let info = {};
  main.querySelector('[data-list] .panel-h .tools').insertAdjacentHTML('beforeend', can('roles.grant') ? '<button class="btn" id="grant">Give someone a role</button>' : '');
  async function changeRole(userId, email, cur) {
    const v = await confirmDlg({ title: `Role for ${email}`, confirm: 'Change role', reason: true,
      fields: `<fieldset class="field roles-pick"><legend class="lbl">Role</legend>${ORDER.map((r) => `<label class="check"><input type="radio" name="role" value="${r}" ${r === cur ? 'checked' : ''}><span><b>${esc(ROLE_LABEL[r])}</b><br><span class="hint">${esc(info[r] || '')}</span></span></label>`).join('')}</fieldset>` });
    if (!v) return;
    try { await api('POST', `/users/${userId}/role`, { role: v.role, reason: v.reason }); toast('Role changed. It applies to their next request.'); list.reload(); } catch (e) { toast(e.message, true); }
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
    const { roles, catalog } = await api('GET', '/roles');
    info = Object.fromEntries(roles.map((r) => [r.id, r.description]));
    const staff = ORDER.slice(1).reverse().map((id) => roles.find((r) => r.id === id)).filter(Boolean);
    const has = (r, p) => r.permissions.includes('*') || r.permissions.includes(p);
    mx.innerHTML = `<section class="panel"><div class="panel-h"><h2>What each role is for</h2></div><ul class="list">${staff.map((r) => `<li><span>${roleTag(r.id)}</span><span class="sub wrap">${esc(r.description)}</span></li>`).join('')}</ul></section>
      <section class="panel"><div class="panel-h"><div><h2>Permission matrix</h2><p>Grouped by area. A tick means the role may do it.</p></div></div><div class="tbl-wrap"><table class="matrix"><thead><tr><th>Area</th><th>Action</th>${staff.map((r) => `<th>${esc(ROLE_LABEL[r.id])}</th>`).join('')}</tr></thead><tbody>
        ${catalog.map((g) => g.perms.map(([p, action], i) => `<tr${i === 0 ? ' class="grp"' : ''}>${i === 0 ? `<th scope="rowgroup" rowspan="${g.perms.length}">${esc(g.area)}</th>` : ''}<td>${esc(action)}</td>${staff.map((r) => `<td>${has(r, p) ? `<span class="yes" title="Allowed">${ic('check')}<span class="sr">Allowed</span></span>` : '<span class="no" aria-label="Not allowed">—</span>'}</td>`).join('')}</tr>`).join('')).join('')}
      </tbody></table></div></section>`;
  } catch (e) { mx.innerHTML = errHtml(e); }
}

// ---------- sidebar editor ----------
async function sidebarPage() {
  const main = shell('sidebar', head('Sidebar menu', 'The menu customers see in VSI. Rename, reorder, hide or group items, add links, and choose who sees what. Changes are saved as a draft until you publish them.') + `<div data-sb>${loadingHtml(8)}</div>`);
  const box = main.querySelector('[data-sb]');
  const w = can('nav.write'), pub = can('nav.publish');
  let cfg, draft, sel = null, dirty = false, meta = { clients: [], plans: [] };
  const routeOf = (id) => cfg.routes.find((r) => r.id === id);
  const uid = (base) => { let i = 1; const ids = new Set(draft.groups.flatMap((g) => [g.id, ...g.items.map((x) => x.id)])); let id = base; while (ids.has(id)) id = `${base}-${++i}`; return id; };
  async function load() {
    try {
      [cfg, meta.clients, meta.plans] = await Promise.all([api('GET', '/config/nav'), can('clients.read') ? api('GET', '/clients?limit=200').then((r) => r.clients) : [], can('plans.read') ? api('GET', '/plans').then((r) => r.plans) : []]);
      draft = JSON.parse(JSON.stringify(cfg.draft?.data || cfg.published));
      dirty = false; sel = null;
      render();
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  const markDirty = () => { dirty = true; renderEditor(); renderPreview(); renderBar(); };
  function render() {
    box.innerHTML = `
      <div class="sb-bar" data-bar></div>
      <div class="sb-wrap">
        <section class="panel sb-tree"><div class="panel-h"><div><h2>Menu</h2><p>Drag to reorder or move between groups, or use the arrow buttons.</p></div>${w ? `<button class="btn sm" data-add-group>${ic('plus')}Group</button>` : ''}</div><div class="panel-b" data-tree></div></section>
        <div class="sb-side">
          <section class="panel"><div class="panel-h"><h2>Edit</h2></div><div class="panel-b" data-edit></div></section>
          <section class="panel"><div class="panel-h"><div><h2>Preview</h2><p>How the menu looks for:</p></div></div><div class="panel-b">
            <div class="tools prev-for"><label class="sr" for="pv-r">Role</label><select id="pv-r">${['user', 'viewer', 'analyst', 'support', 'manager', 'admin', 'super_admin'].map((r) => `<option value="${r}">${esc(ROLE_LABEL[r])}</option>`).join('')}</select>
            ${meta.clients.length ? `<label class="sr" for="pv-c">Client</label><select id="pv-c"><option value="">No client</option>${meta.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : ''}
            ${meta.plans.length ? `<label class="sr" for="pv-p">Plan</label><select id="pv-p"><option value="">No plan</option>${meta.plans.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>` : ''}</div>
            <div class="vsi-side" data-preview></div><p class="hint">Features switched off for a customer are also removed from their menu.</p></div></section>
        </div>
      </div>
      <section class="panel"><div class="panel-h"><div><h2>Version history</h2><p>Every published menu. Restore any of them.</p></div></div><div data-hist></div></section>`;
    box.querySelector('[data-add-group]')?.addEventListener('click', () => { const id = uid('group'); draft.groups.push({ id, label: 'New group', icon: 'list-checks', type: 'group', enabled: true, items: [], roles: [], clients: [], plans: [] }); sel = { g: id }; renderTree(); markDirty(); });
    ['pv-r', 'pv-c', 'pv-p'].forEach((i) => box.querySelector(`#${i}`)?.addEventListener('change', renderPreview));
    renderTree(); renderEditor(); renderPreview(); renderBar();
    box.querySelector('[data-hist]').innerHTML = historyPanel('nav', cfg.history, load, 'nav.publish');
    bindHistory(box.querySelector('[data-hist]'), 'nav', load);
  }
  function renderBar() {
    const bar = box.querySelector('[data-bar]');
    bar.innerHTML = `<span class="sb-state">${dirty ? `${ic('alert')}<b>Unsaved changes</b>` : cfg.draft ? `<b>Draft saved</b> <span class="sub">by ${esc(cfg.draft.updatedBy)} ${esc(ago(cfg.draft.updatedAt))}</span>` : `${ic('check')}<span>Live menu, version ${cfg.version || 1}</span>`}</span>
      <span class="tools">${w ? `<button class="btn" data-reset>Start from VSI default</button>${cfg.draft || dirty ? '<button class="btn" data-discard>Discard draft</button>' : ''}<button class="btn" data-save ${dirty ? '' : 'disabled'}>Save draft</button>` : ''}${pub ? `<button class="btn pri" data-publish ${dirty || cfg.draft ? '' : 'disabled'}>Review &amp; publish</button>` : ''}</span>`;
    bar.querySelector('[data-save]')?.addEventListener('click', async (e) => { try { await busy(e.currentTarget, () => api('PUT', '/config/nav/draft', { data: draft })); toast('Draft saved. Customers still see the live menu.'); const keep = JSON.stringify(draft); await load(); draft = JSON.parse(keep); render(); } catch (err) { toast(err.message, true); } });
    bar.querySelector('[data-discard]')?.addEventListener('click', async () => { const v = await confirmDlg({ title: 'Discard the draft?', body: 'Your unpublished changes are thrown away. The live menu is not affected.', confirm: 'Discard', danger: true }); if (!v) return; try { if (cfg.draft) await api('DELETE', '/config/nav/draft'); toast('Draft discarded'); load(); } catch (e) { toast(e.message, true); } });
    bar.querySelector('[data-reset]')?.addEventListener('click', () => { draft = JSON.parse(JSON.stringify(cfg.defaults)); sel = null; renderTree(); markDirty(); toast('Loaded VSI’s built-in menu into the editor. Nothing is live until you publish.'); });
    bar.querySelector('[data-publish]')?.addEventListener('click', async (e) => {
      try { await busy(e.currentTarget, () => previewAndPublish('nav', draft, { title: 'Publish the new menu?', done: load })); } catch (err) { toast(err.message, true); }
    });
  }
  function renderTree() {
    const tree = box.querySelector('[data-tree]');
    tree.innerHTML = draft.groups.map((g, gi) => `
      <div class="sb-g${sel?.g === g.id && !sel.i ? ' sel' : ''}${g.enabled === false ? ' off' : ''}" draggable="${w}" data-gid="${g.id}">
        <div class="sb-gh">${w ? `<span class="grip" aria-hidden="true">${ic('grip')}</span>` : ''}${vsiIcon(g.icon)}<button type="button" class="sb-name" data-pick-g="${g.id}">${esc(g.label)}${g.type === 'link' ? ' <span class="tag">Link</span>' : ''}${g.enabled === false ? ' <span class="tag">Hidden</span>' : ''}${g.roles?.length || g.clients?.length || g.plans?.length ? ' <span class="tag info">Limited</span>' : ''}</button>
          ${w ? `<span class="tools"><button class="btn sm ico" data-mv-g="${gi}" data-dir="-1" ${gi ? '' : 'disabled'} aria-label="Move ${esc(g.label)} up" title="Move up">${ic('up')}</button><button class="btn sm ico" data-mv-g="${gi}" data-dir="1" ${gi < draft.groups.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(g.label)} down" title="Move down">${ic('down')}</button>${g.type === 'group' ? `<button class="btn sm ico" data-add-item="${g.id}" aria-label="Add an item to ${esc(g.label)}" title="Add an item">${ic('plus')}</button>` : ''}</span>` : ''}</div>
        ${g.type === 'group' ? `<ul class="sb-items" data-drop="${g.id}">${g.items.map((it, ii) => `<li class="sb-i${sel?.i === it.id ? ' sel' : ''}${it.enabled === false ? ' off' : ''}" draggable="${w}" data-iid="${it.id}" data-g="${g.id}">
          ${w ? `<span class="grip" aria-hidden="true">${ic('grip')}</span>` : ''}<button type="button" class="sb-name" data-pick-i="${it.id}" data-g="${g.id}">${esc(it.label)}${it.type === 'link' ? `<small>${ic('ext')}${esc((() => { try { return new URL(it.url).host; } catch { return it.url; } })())}</small>` : routeOf(it.route)?.label !== it.label ? `<small>Opens ${esc(routeOf(it.route)?.label || it.route)}</small>` : ''}</button>
          ${it.enabled === false ? '<span class="tag">Hidden</span>' : ''}${it.roles?.length || it.clients?.length || it.plans?.length ? '<span class="tag info">Limited</span>' : ''}
          ${w ? `<span class="tools"><button class="btn sm ico" data-mv-i="${it.id}" data-g="${g.id}" data-dir="-1" ${ii ? '' : 'disabled'} aria-label="Move ${esc(it.label)} up" title="Move up">${ic('up')}</button><button class="btn sm ico" data-mv-i="${it.id}" data-g="${g.id}" data-dir="1" ${ii < g.items.length - 1 ? '' : 'disabled'} aria-label="Move ${esc(it.label)} down" title="Move down">${ic('down')}</button></span>` : ''}</li>`).join('')}
          ${!g.items.length ? '<li class="sb-empty">Empty group: drop items here or add one.</li>' : ''}</ul>` : ''}
      </div>`).join('');
    tree.querySelectorAll('[data-pick-g]').forEach((b) => b.addEventListener('click', () => { sel = { g: b.dataset.pickG }; renderTree(); renderEditor(); }));
    tree.querySelectorAll('[data-pick-i]').forEach((b) => b.addEventListener('click', () => { sel = { g: b.dataset.g, i: b.dataset.pickI }; renderTree(); renderEditor(); }));
    tree.querySelectorAll('[data-mv-g]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.mvG), j = i + Number(b.dataset.dir); [draft.groups[i], draft.groups[j]] = [draft.groups[j], draft.groups[i]]; renderTree(); markDirty(); tree.querySelector(`[data-mv-g="${j}"][data-dir="${b.dataset.dir}"]`)?.focus(); }));
    tree.querySelectorAll('[data-mv-i]').forEach((b) => b.addEventListener('click', () => { const g = draft.groups.find((x) => x.id === b.dataset.g); const i = g.items.findIndex((x) => x.id === b.dataset.mvI), j = i + Number(b.dataset.dir); [g.items[i], g.items[j]] = [g.items[j], g.items[i]]; renderTree(); markDirty(); tree.querySelector(`[data-mv-i="${b.dataset.mvI}"][data-dir="${b.dataset.dir}"]`)?.focus(); }));
    tree.querySelectorAll('[data-add-item]').forEach((b) => b.addEventListener('click', () => { const g = draft.groups.find((x) => x.id === b.dataset.addItem); const id = uid('item'); g.items.push({ id, type: 'page', route: 'audit', label: 'New item', description: '', enabled: true, roles: [], clients: [], plans: [] }); sel = { g: g.id, i: id }; renderTree(); markDirty(); }));
    if (!w) return;
    // drag and drop: groups reorder; items reorder within and between groups
    let drag = null;
    tree.querySelectorAll('[draggable="true"]').forEach((el) => {
      el.addEventListener('dragstart', (e) => { e.stopPropagation(); drag = el.dataset.iid ? { item: el.dataset.iid, from: el.dataset.g } : { group: el.dataset.gid }; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'x'); });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
    });
    tree.querySelectorAll('.sb-i, .sb-items').forEach((el) => {
      el.addEventListener('dragover', (e) => { if (drag?.item) { e.preventDefault(); el.classList.add('over'); } });
      el.addEventListener('dragleave', () => el.classList.remove('over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault(); e.stopPropagation(); el.classList.remove('over');
        if (!drag?.item) return;
        const from = draft.groups.find((x) => x.id === drag.from);
        const it = from.items.splice(from.items.findIndex((x) => x.id === drag.item), 1)[0];
        const toG = draft.groups.find((x) => x.id === (el.dataset.g || el.dataset.drop));
        const at = el.dataset.iid ? toG.items.findIndex((x) => x.id === el.dataset.iid) : toG.items.length;
        toG.items.splice(at < 0 ? toG.items.length : at, 0, it);
        sel = { g: toG.id, i: it.id }; drag = null; renderTree(); markDirty();
      });
    });
    tree.querySelectorAll('.sb-g').forEach((el) => {
      el.addEventListener('dragover', (e) => { if (drag?.group) { e.preventDefault(); el.classList.add('over'); } });
      el.addEventListener('dragleave', () => el.classList.remove('over'));
      el.addEventListener('drop', (e) => {
        if (!drag?.group) return;
        e.preventDefault(); el.classList.remove('over');
        const i = draft.groups.findIndex((g) => g.id === drag.group), j = draft.groups.findIndex((g) => g.id === el.dataset.gid);
        const [g] = draft.groups.splice(i, 1); draft.groups.splice(j, 0, g);
        drag = null; renderTree(); markDirty();
      });
    });
  }
  const audienceFields = (x, dis) => `
    <fieldset class="field"><legend class="lbl">Who sees it</legend><span class="hint">Leave everything unticked to show it to everyone.</span>
      <div class="chips">${['user', 'viewer', 'analyst', 'support', 'manager', 'admin', 'super_admin'].map((r) => `<label class="chip"><input type="checkbox" name="roles" value="${r}" ${x.roles?.includes(r) ? 'checked' : ''} ${dis}>${esc(ROLE_LABEL[r])}</label>`).join('')}</div>
      ${meta.clients.length ? `<span class="hint">Only these clients</span><div class="chips">${meta.clients.map((c) => `<label class="chip"><input type="checkbox" name="clients" value="${c.id}" ${x.clients?.includes(c.id) ? 'checked' : ''} ${dis}>${esc(c.name)}</label>`).join('')}</div>` : ''}
      ${meta.plans.length ? `<span class="hint">Only these plans</span><div class="chips">${meta.plans.map((p) => `<label class="chip"><input type="checkbox" name="plans" value="${p.id}" ${x.plans?.includes(p.id) ? 'checked' : ''} ${dis}>${esc(p.name)}</label>`).join('')}</div>` : ''}
    </fieldset>`;
  function renderEditor() {
    const ed = box.querySelector('[data-edit]');
    const dis = w ? '' : 'disabled';
    if (!sel) { ed.innerHTML = '<div class="empty"><b>Choose something to edit</b>Click a group or an item in the menu.</div>'; return; }
    const g = draft.groups.find((x) => x.id === sel.g);
    if (!g) { sel = null; return renderEditor(); }
    const it = sel.i ? g.items.find((x) => x.id === sel.i) : null;
    if (sel.i && !it) { sel = { g: g.id }; return renderEditor(); }
    if (!it) {
      ed.innerHTML = `<form class="form" novalidate>
        <div class="field"><label for="g-l">Group name</label><input id="g-l" name="label" type="text" maxlength="40" value="${esc(g.label)}" ${dis}></div>
        <div class="field"><label for="g-i">Icon</label><div class="icon-pick">${vsiIcon(g.icon)}<select id="g-i" name="icon" ${dis}>${cfg.icons.map((n) => `<option value="${n}" ${n === g.icon ? 'selected' : ''}>${esc(n.replace(/-/g, ' '))}</option>`).join('')}</select></div></div>
        <div class="field"><label for="g-t">Type</label><select id="g-t" name="type" ${dis}><option value="group" ${g.type === 'group' ? 'selected' : ''}>Group of items</option><option value="link" ${g.type === 'link' ? 'selected' : ''}>Single link to a page</option></select></div>
        ${g.type === 'link' ? `<div class="field"><label for="g-r">Page</label><select id="g-r" name="route" ${dis}>${cfg.routes.map((r) => `<option value="${r.id}" ${r.id === g.route ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></div>` : ''}
        <label class="switch"><input type="checkbox" name="enabled" ${g.enabled !== false ? 'checked' : ''} ${dis}><i></i><span>Show this group</span></label>
        ${audienceFields(g, dis)}
        ${w ? `<div class="tools"><button type="button" class="btn danger" data-del>${ic('trash')}Delete group</button></div>` : ''}</form>`;
    } else {
      const r = it.type === 'page' ? routeOf(it.route) : null;
      ed.innerHTML = `<form class="form" novalidate>
        <div class="field"><label for="i-l">Menu label</label><input id="i-l" name="label" type="text" maxlength="60" value="${esc(it.label)}" ${dis}></div>
        <div class="field"><label for="i-t">Opens</label><select id="i-t" name="type" ${dis}><option value="page" ${it.type === 'page' ? 'selected' : ''}>A VSI page</option><option value="link" ${it.type === 'link' ? 'selected' : ''}>A web link (new tab)</option></select></div>
        ${it.type === 'page' ? `<div class="field"><label for="i-r">Page</label><select id="i-r" name="route" ${dis}>${cfg.routes.map((x) => `<option value="${x.id}" ${x.id === it.route ? 'selected' : ''}>${esc(x.label)}${x.moduleLabel ? ` · ${esc(x.moduleLabel)}` : ''}</option>`).join('')}</select>${r?.moduleLabel ? `<span class="hint">Shown only to people who have ${esc(r.moduleLabel)} switched on.</span>` : ''}</div>`
          : `<div class="field"><label for="i-u">Web address</label><input id="i-u" name="url" type="url" value="${esc(it.url || 'https://')}" placeholder="https://" ${dis}><span class="hint">Must start with https://.</span></div>`}
        <div class="field"><label for="i-d">Description</label><textarea id="i-d" name="description" maxlength="200" placeholder="${esc(r?.description || 'Shown when someone hovers the item')}" ${dis}>${esc(it.description || '')}</textarea><span class="hint">Shown when someone hovers the item. Leave empty for the default.</span></div>
        <div class="field"><label for="i-g">Group</label><select id="i-g" name="group" ${dis}>${draft.groups.filter((x) => x.type === 'group').map((x) => `<option value="${x.id}" ${x.id === g.id ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
        <label class="switch"><input type="checkbox" name="enabled" ${it.enabled !== false ? 'checked' : ''} ${dis}><i></i><span>Show this item</span></label>
        ${audienceFields(it, dis)}
        ${w ? `<div class="tools"><button type="button" class="btn danger" data-del>${ic('trash')}Remove item</button></div>` : ''}</form>`;
    }
    const f = ed.querySelector('form');
    if (!w) return;
    const apply = (e) => {
      const fd = new FormData(f);
      const target = it || g;
      target.label = String(fd.get('label') || '').slice(0, it ? 60 : 40);
      target.enabled = f.querySelector('[name=enabled]').checked;
      target.roles = fd.getAll('roles'); target.clients = fd.getAll('clients').map(Number); target.plans = fd.getAll('plans').map(Number);
      if (it) {
        const type = fd.get('type');
        if (type !== it.type) { it.type = type; if (type === 'link') { delete it.route; it.url = it.url || 'https://'; } else { delete it.url; it.route = 'audit'; } renderEditor(); }
        else if (type === 'page') it.route = fd.get('route');
        else it.url = String(fd.get('url') || '');
        it.description = String(fd.get('description') || '');
        const to = fd.get('group');
        if (to && to !== g.id) { g.items.splice(g.items.indexOf(it), 1); draft.groups.find((x) => x.id === to).items.push(it); sel = { g: to, i: it.id }; }
      } else {
        g.icon = fd.get('icon');
        const type = fd.get('type');
        if (type !== g.type) { g.type = type; if (type === 'link') { g.route = g.route || 'plugins'; } else delete g.route; renderEditor(); }
        else if (type === 'link') g.route = fd.get('route');
        ed.querySelector('.icon-pick svg use')?.setAttribute('href', `vsi-icons.svg#${g.icon}`);
      }
      renderTree();
      dirty = true; renderPreview(); renderBar();
    };
    f.addEventListener('input', apply);
    f.addEventListener('change', apply);
    ed.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (it) { g.items.splice(g.items.indexOf(it), 1); sel = { g: g.id }; }
      else {
        if (g.items.length) { const v = await confirmDlg({ title: `Delete ${g.label}?`, body: `Its ${plural(g.items.length, 'item')} are removed from the menu too. The pages themselves still exist.`, confirm: 'Delete group', danger: true }); if (!v) return; }
        if (draft.groups.length === 1) { toast('The menu needs at least one group', true); return; }
        draft.groups.splice(draft.groups.indexOf(g), 1); sel = null;
      }
      renderTree(); markDirty();
    });
  }
  function renderPreview() {
    const pv = box.querySelector('[data-preview]');
    const role = box.querySelector('#pv-r')?.value || 'user', client = Number(box.querySelector('#pv-c')?.value) || null, plan = Number(box.querySelector('#pv-p')?.value) || null;
    const ok = (x) => x.enabled !== false && (!x.roles?.length || x.roles.includes(role)) && (!x.clients?.length || x.clients.includes(client)) && (!x.plans?.length || x.plans.includes(plan));
    pv.innerHTML = draft.groups.filter(ok).map((g) => (g.type === 'link'
      ? `<div class="vs-link">${vsiIcon(g.icon)}<span>${esc(g.label)}</span></div>`
      : (() => { const items = g.items.filter(ok); return items.length ? `<div class="vs-g"><div class="vs-gh">${vsiIcon(g.icon)}<span>${esc(g.label)}</span></div>${items.map((it) => `<div class="vs-i">${esc(it.label)}${it.type === 'link' ? ic('ext') : ''}</div>`).join('')}</div>` : ''; })())).join('') || '<div class="empty">Nothing visible for this audience.</div>';
  }
  window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); }, { once: true });
  await load();
}

// ---------- modules ----------
async function modulesPage() {
  const main = shell('modules', head('Modules', 'Turn VSI features on or off for everyone. Before anything changes you see who loses access. A feature that is off is refused by the server, not just hidden. Its data is kept.') + `<div data-m>${loadingHtml(8)}</div>`);
  const box = main.querySelector('[data-m]');
  const CONFIG = { audit: '#/jobs', rank: '#/research', ai_visibility: '#/ai', ai_prompts: '#/ai', content: '#/content', keywords: '#/research' };
  async function load() {
    let d, cfg, plans;
    try { [d, cfg, plans] = await Promise.all([api('GET', '/modules'), api('GET', '/config/modules'), can('plans.read') ? api('GET', '/plans').then((r) => r.plans) : []]); } catch (e) { box.innerHTML = errHtml(e); return; }
    const groups = [...new Set(d.modules.map((m) => m.group))];
    const label = Object.fromEntries(d.modules.map((m) => [m.id, m.label]));
    const inPlans = (id) => plans.filter((p) => !p.modules.length || p.modules.includes(id)).map((p) => p.name);
    box.innerHTML = `<section class="panel">${groups.map((g) => `<div class="mod-group"><h3>${esc(g)}</h3>${d.modules.filter((m) => m.group === g).map((m) => `
      <div class="mod">
        <div><b>${esc(m.label)}</b><div class="meta">${m.deps.length ? `Needs ${m.deps.map((x) => esc(label[x] || x)).join(', ')} · ` : ''}${plans.length ? `In ${inPlans(m.id).length === plans.length ? 'every plan' : inPlans(m.id).length ? esc(inPlans(m.id).join(', ')) : 'no plan'}` : ''}${m.overrides.off || m.overrides.on ? ` · per-user: ${m.overrides.off} off, ${m.overrides.on} on` : ''}${CONFIG[m.id] ? ` · <a href="${CONFIG[m.id]}">Settings</a>` : ''}</div></div>
        <div class="c2">${m.availability.ok ? '<span class="tag ok">Ready</span>' : `<span class="tag warn" title="Missing server setting">Needs ${esc(m.availability.missing.join(', '))}</span>`}</div>
        <div class="c3 meta">${num(m.usage7d.requests)} requests in 7 days${m.usage7d.errors ? ` · <span class="tag bad">${num(m.usage7d.errors)} failed</span>` : ''}${m.usage7d.lastError ? `<br><span title="${esc(m.usage7d.lastError)}">Last error ${esc(ago(m.usage7d.lastErrorAt))}</span>` : ''}${m.updatedAt ? `<br>Changed ${esc(ago(m.updatedAt))}` : ''}</div>
        <div><label class="switch"><input type="checkbox" data-mod="${m.id}" data-label="${esc(m.label)}" ${m.enabled ? 'checked' : ''} ${can('modules.write') ? '' : 'disabled'}><i></i><span>${m.enabled ? 'On' : 'Off'}</span></label></div>
      </div>`).join('')}</div>`).join('')}</section>
      <section class="panel"><div class="panel-h"><div><h2>Change history</h2><p>Every switch is a version you can restore.</p></div></div><div data-hist>${historyPanel('modules', cfg.history, load, 'modules.write')}</div></section>`;
    bindHistory(box.querySelector('[data-hist]'), 'modules', load);
    box.querySelectorAll('[data-mod]').forEach((cb) => cb.addEventListener('change', async () => {
      const on = cb.checked; cb.checked = !on;
      try {
        const data = { off: on ? cfg.published.off.filter((x) => x !== cb.dataset.mod) : [...cfg.published.off, cb.dataset.mod] };
        await previewAndPublish('modules', data, { title: `${on ? 'Turn on' : 'Turn off'} ${cb.dataset.label}?`, done: load });
      } catch (e) { toast(e.message, true); }
    }));
  }
  await load();
}

// ---------- plugins ----------
async function pluginsPage() {
  const main = shell('plugins', head('Plugins', 'Connections customers can add to their websites in VSI. Switch a plugin off to remove it for everyone; per-client exceptions are set on each client.') + `<div data-p>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-p]');
  async function load() {
    let d, cfg;
    try { [d, cfg] = await Promise.all([api('GET', '/plugins'), api('GET', '/config/modules')]); } catch (e) { box.innerHTML = errHtml(e); return; }
    box.innerHTML = `<section class="panel"><ul class="plug-list">${d.plugins.map((p) => `<li>
      <div class="pl-main"><b>${esc(p.label)}</b><p>${esc(p.description)}</p>
        <div class="tools">${p.configured ? '<span class="tag ok">Ready</span>' : `<span class="tag warn">Needs ${esc(p.needs.join(', '))}</span>`}
        <span class="tag">${num(p.usage7d.users)} customer${p.usage7d.users === 1 ? '' : 's'} used it this week</span>
        ${p.usage7d.errors ? `<span class="tag bad">${num(p.usage7d.errors)} failed requests</span>` : ''}
        ${p.clientOverrides.off ? `<span class="tag">${num(p.clientOverrides.off)} client${p.clientOverrides.off === 1 ? '' : 's'} off</span>` : ''}${p.clientOverrides.on_ ? `<span class="tag">${num(p.clientOverrides.on_)} client${p.clientOverrides.on_ === 1 ? '' : 's'} forced on</span>` : ''}</div>
        ${p.lastError ? `<p class="hint">Last error ${esc(ago(p.lastError.at))}: ${esc(p.lastError.message)}</p>` : ''}</div>
      <label class="switch"><input type="checkbox" data-mod="${p.id}" data-label="${esc(p.label)}" ${p.enabled ? 'checked' : ''} ${can('modules.write') ? '' : 'disabled'}><i></i><span>${p.enabled ? 'On' : 'Off'}</span></label></li>`).join('')}</ul></section>
      <p class="hint">${esc(d.note)}</p>`;
    box.querySelectorAll('[data-mod]').forEach((cb) => cb.addEventListener('change', async () => {
      const on = cb.checked; cb.checked = !on;
      try { await previewAndPublish('modules', { off: on ? cfg.published.off.filter((x) => x !== cb.dataset.mod) : [...cfg.published.off, cb.dataset.mod] }, { title: `${on ? 'Turn on' : 'Turn off'} ${cb.dataset.label}?`, done: load }); } catch (e) { toast(e.message, true); }
    }));
  }
  await load();
}

// ---------- plans ----------
async function plansPage() {
  const main = shell('plans', head('Plans & limits', 'Plans decide which features a client gets and how much they can use. VSI enforces every limit. Billing is not enabled, so no payments are taken.', can('plans.write') ? `<button class="btn pri" id="np">${ic('plus')}New plan</button>` : '') + `<div data-p>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-p]');
  let d;
  async function load() {
    try { d = await api('GET', '/plans'); } catch (e) { box.innerHTML = errHtml(e); return; }
    const lim = (p) => [p.limits.projects != null ? `${num(p.limits.projects)} websites` : '', p.limits.members != null ? `${num(p.limits.members)} team members` : '', p.limits.trackedKeywords != null ? `${num(p.limits.trackedKeywords)} keywords per site` : '', p.limits.requestsPerDay != null ? `${num(p.limits.requestsPerDay)} actions a day` : ''].filter(Boolean).join(' · ') || 'No limits';
    box.innerHTML = `<section class="panel">${d.plans.length ? `<div class="tbl-wrap"><table><thead><tr><th>Plan</th><th>Status</th><th>Limits</th><th>Features</th><th class="num">Users</th><th class="num">Clients</th><th></th></tr></thead><tbody>${d.plans.map((p) => `<tr>
        <td><b>${esc(p.name)}</b>${p.id === d.defaultPlanId ? ' <span class="tag gold">Default</span>' : ''}<span class="sub">${esc(p.description)}</span></td>
        <td>${p.active ? '<span class="tag ok">Active</span>' : '<span class="tag">Switched off</span>'}</td>
        <td><span class="sub wrap">${esc(lim(p))}</span>${Object.keys(p.limits.daily || {}).length ? `<span class="sub">${Object.entries(p.limits.daily).map(([k, v]) => `${esc(d.modules.find((m) => m.id === k)?.label || k)}: ${num(v)}/day`).join(' · ')}</span>` : ''}</td>
        <td>${p.modules.length ? `${p.modules.length} of ${d.modules.length}` : 'All'}</td>
        <td class="num">${num(p.users)}</td><td class="num">${num(p.clients)}</td>
        <td><span class="tools">${can('plans.write') ? `<button class="btn sm" data-edit="${p.id}">Edit</button>` : ''}<button class="btn sm" data-hist="${p.id}">History</button>${can('plans.write') ? `<button class="btn sm danger" data-del="${p.id}">Delete</button>` : ''}</span></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No plans yet</b>Without a plan, customers get every feature that is on, with the standard limits.</div>'}</section>
      <section class="panel"><div class="panel-h"><div><h2>Default plan for new accounts</h2><p>Used by accounts with no plan of their own and no client plan.</p></div></div><div class="panel-b tools"><label class="sr" for="dp">Default plan</label><select id="dp" ${can('settings.write') ? '' : 'disabled'}><option value="">None (standard limits)</option>${d.plans.filter((p) => p.active).map((p) => `<option value="${p.id}" ${p.id === d.defaultPlanId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></section>
      <div data-editor></div>`;
    box.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editor(d.plans.find((p) => p.id === Number(b.dataset.edit)))));
    box.querySelectorAll('[data-hist]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const { history } = await api('GET', `/plans/${b.dataset.hist}/history`);
        infoDlg('Plan history', history.length ? `<ul class="list">${history.map((h) => `<li><span><b>${esc(h.action)}</b><span class="sub"> ${esc(h.admin_email)}${h.reason ? ` · “${esc(h.reason)}”` : ''}</span></span><span class="sub">${esc(dt(h.created_at))}</span></li>`).join('')}</ul>` : '<p>No changes recorded yet.</p>');
      } catch (e) { toast(e.message, true); }
    }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const p = d.plans.find((x) => x.id === Number(b.dataset.del));
      const v = await confirmDlg({ title: `Delete ${p.name}?`, body: 'Plans in use cannot be deleted. Switch a plan off instead to stop new assignments.', confirm: 'Delete plan', danger: true });
      if (v) try { await api('DELETE', `/plans/${p.id}`); toast('Plan deleted'); load(); } catch (e) { toast(e.message, true); }
    }));
    box.querySelector('#dp').addEventListener('change', async (e) => { try { await api('PUT', '/settings/default_plan_id', { value: { id: e.target.value || null } }); toast('Default plan saved'); load(); } catch (err) { toast(err.message, true); } });
  }
  function editor(plan) {
    const p = plan || { name: '', description: '', active: true, limits: { daily: {} }, modules: [] };
    const ed = box.querySelector('[data-editor]');
    const L = (k) => p.limits[k] ?? '';
    ed.innerHTML = `<section class="panel"><div class="panel-h"><h2>${plan ? `Edit ${esc(plan.name)}` : 'New plan'}</h2></div><form class="panel-b form wide" id="pf" novalidate>
      <div class="form-row"><div class="field"><label for="pn">Name</label><input id="pn" name="name" type="text" value="${esc(p.name)}" required maxlength="60"></div>
      <div class="field"><label for="pd">Description</label><input id="pd" name="description" type="text" value="${esc(p.description)}" maxlength="300"></div></div>
      <label class="switch"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}><i></i><span>Plan is active (can be given to clients)</span></label>
      <fieldset class="field"><legend class="lbl">Limits</legend><span class="hint">Leave empty for no limit.</span>
      <div class="form-row four"><div class="field"><label for="l1">Websites</label><input id="l1" name="projects" type="number" min="0" value="${L('projects')}" placeholder="No limit"></div>
        <div class="field"><label for="l2">Team members</label><input id="l2" name="members" type="number" min="0" value="${L('members')}" placeholder="No limit"></div>
        <div class="field"><label for="l3">Keywords per website</label><input id="l3" name="trackedKeywords" type="number" min="0" max="1000" value="${L('trackedKeywords')}" placeholder="No limit"></div>
        <div class="field"><label for="l4">Actions per day</label><input id="l4" name="requestsPerDay" type="number" min="0" value="${L('requestsPerDay')}" placeholder="No limit"></div></div></fieldset>
      <fieldset class="field"><legend class="lbl">Features and daily limits</legend><span class="hint">Leave every feature unticked to include all of them. Daily limits count actions per day (for example audits started or AI checks run).</span>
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
      const opt = (k) => (fd.get(k) === '' ? null : Number(fd.get(k)));
      const body = { name: fd.get('name'), description: fd.get('description'), active: f.querySelector('[name=active]').checked, modules: fd.getAll('mod'), limits: { projects: opt('projects'), members: opt('members'), trackedKeywords: opt('trackedKeywords'), requestsPerDay: opt('requestsPerDay'), daily } };
      try { await busy(f.querySelector('[type=submit]'), () => api(plan ? 'PUT' : 'POST', plan ? `/plans/${plan.id}` : '/plans', body)); toast(plan ? 'Plan saved. New limits apply straight away.' : 'Plan created'); load(); } catch (err) { toast(err.message, true); }
    });
  }
  await load();
  main.querySelector('#np')?.addEventListener('click', () => editor(null));
}

// ---------- integrations ----------
async function integrationsPage() {
  const main = shell('integrations', head('Integrations', 'External services VSI uses. Test a connection, switch a service off, or replace an API key. Keys are stored encrypted and never shown again.') + `<div data-i>${loadingHtml(8)}</div>`);
  const box = main.querySelector('[data-i]');
  async function load() {
    let d;
    try { d = await api('GET', '/integrations'); } catch (e) { box.innerHTML = errHtml(e); return; }
    box.innerHTML = `<section class="panel"><ul class="int-list">${d.integrations.map((x) => `<li>
      <div class="int-h"><div><b>${esc(x.label)}</b><span class="sub">${esc(x.kind)}${x.modules.length ? ` · used by ${esc(x.modules.map((m) => m.label).join(', '))}` : ''}</span></div>
        <div class="tools">${pill(x.health)}${x.switchable && can('integrations.write') ? `<label class="switch"><input type="checkbox" data-sw="${x.id}" data-label="${esc(x.label)}" ${x.enabled ? 'checked' : ''}><i></i><span>${x.enabled ? 'On' : 'Off'}</span></label>` : ''}</div></div>
      <dl class="kv int-kv">
        <dt>Set up</dt><dd>${x.configured ? 'Configured' : x.optional ? 'Works without a key (small shared quota)' : 'Not configured'}${x.keys.length ? `<span class="sub">${x.keys.map((k) => `${esc(k.label)}: ${k.source === 'missing' ? 'not set' : `${esc(k.masked)} (${k.source === 'console' ? `set here by ${esc(k.updatedBy)}` : 'from the server environment'})`}`).join('<br>')}</span>` : ''}</dd>
        ${x.connections ? `<dt>Connections</dt><dd>${[x.connections.connectedAccounts != null ? plural(x.connections.connectedAccounts, 'connected account') : '', x.connections.linkedWebsites != null ? plural(x.connections.linkedWebsites, 'website') : ''].filter(Boolean).join(' · ')}</dd>` : ''}
        ${x.usage7d ? `<dt>Last 7 days</dt><dd>${plural(x.usage7d.requests, 'request')}${x.usage7d.errors ? `, <span class="tag bad">${num(x.usage7d.errors)} failed</span>` : ''} · last success ${esc(ago(x.usage7d.last_ok_at))}${x.lastError ? `<span class="sub">Last error: ${esc(x.lastError)}</span>` : ''}</dd>` : ''}
        ${x.lastTest ? `<dt>Last test</dt><dd>${x.lastTest.ok === true ? '<span class="tag ok">Passed</span>' : x.lastTest.ok === false ? '<span class="tag bad">Failed</span>' : '<span class="tag info">Not testable</span>'} ${esc(x.lastTest.message)}<span class="sub">${esc(x.lastTest.by)} · ${esc(ago(x.lastTest.at))}${x.lastTest.latencyMs != null ? ` · ${num(x.lastTest.latencyMs)} ms` : ''}</span></dd>` : ''}
      </dl>
      <div class="tools">${x.testable && can('integrations.write') ? `<button class="btn sm" data-test="${x.id}">${ic('refresh')}Test connection</button>` : ''}${d.canChangeKeys && x.keys.length ? `<button class="btn sm" data-keys="${x.id}">Change API key</button>` : ''}</div>
    </li>`).join('')}</ul></section><p class="hint">${esc(d.note)}</p>`;
    box.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', async () => {
      try { const r = await busy(b, () => api('POST', `/integrations/${b.dataset.test}/test`, {})); toast(r.result.message, r.result.ok === false); load(); } catch (e) { toast(e.message, true); }
    }));
    box.querySelectorAll('[data-sw]').forEach((cb) => cb.addEventListener('change', async () => {
      const on = cb.checked; cb.checked = !on;
      const v = on ? { reason: '' } : await confirmDlg({ title: `Turn off ${cb.dataset.label}?`, body: 'VSI stops using this service and the features that depend on it become unavailable to customers. You can turn it back on at any time.', confirm: 'Turn off', danger: true, reason: true });
      if (!v) return;
      try { const r = await api('PUT', `/integrations/${cb.dataset.sw}`, { enabled: on, reason: v.reason }); toast(`${cb.dataset.label} turned ${on ? 'on' : 'off'}`, false, { label: 'Undo', run: () => undo(r.kind, r.version, load) }); load(); } catch (e) { toast(e.message, true); }
    }));
    // "Remove the key set here" lives inside the key dialog.
    const dlgEl = document.getElementById('dlg');
    const onClear = async (e) => {
      const btn = e.target.closest('[data-clear]');
      if (!btn) return;
      try { await api('DELETE', `/secrets/${btn.dataset.clear}`); dlgEl.close(); toast('Key removed. VSI uses the server environment value again, if there is one.'); load(); } catch (err) { toast(err.message, true); }
    };
    box.querySelectorAll('[data-keys]').forEach((b) => b.addEventListener('click', async () => {
      dlgEl.addEventListener('click', onClear);
      setTimeout(() => dlgEl.addEventListener('close', () => dlgEl.removeEventListener('click', onClear), { once: true }));
      const x = d.integrations.find((i) => i.id === b.dataset.keys);
      const v = await confirmDlg({ title: `Change ${x.label} key`, body: 'Paste the new value. It is saved encrypted and used straight away. You will not be able to see it again, only its last four characters.', confirm: 'Save key',
        fields: x.keys.map((k) => `<div class="field"><label for="k-${k.key}">${esc(k.label)}</label><input id="k-${k.key}" name="${k.key}" type="password" autocomplete="off" spellcheck="false" placeholder="${k.source === 'missing' ? 'Not set' : `Now ${esc(k.masked)}`}"><span class="hint">Leave empty to keep the current value.${k.source === 'console' ? ' <button type="button" class="linkish" data-clear="' + k.key + '">Remove the key set here</button>' : ''}</span></div>`).join('') });
      if (!v) return;
      try {
        let n = 0;
        for (const k of x.keys) if (v[k.key]) { await api('PUT', `/secrets/${k.key}`, { value: v[k.key] }); n++; }
        toast(n ? `${plural(n, 'key')} saved` : 'Nothing changed'); load();
      } catch (e) { toast(e.message, true); }
    }));
  }
  await load();
}

// ---------- jobs ----------
async function jobsPage(params) {
  const type = ['audit', 'agent', 'fix', 'ai', 'rank', 'sitecheck'].includes(params.get('type')) ? params.get('type') : 'audit';
  const main = shell('jobs', head('Jobs & activity', 'Everything VSI runs for customers: audits, agent tasks, fixes, AI checks, rank checks and site checks. Results are never edited here. Failed audits can be run again.') + `<div data-sum>${loadingHtml(2)}</div><section class="panel" data-list></section>${type === 'audit' && can('settings.read') ? '<section class="panel" data-set></section>' : ''}`);
  const sum = main.querySelector('[data-sum]');
  const COLS = { audit: 'Website', agent: 'Task', fix: 'Website', ai: 'Prompt', rank: 'Keyword', sitecheck: 'Check' };
  const list = listView(main, {
    endpoint: '/jobs', key: 'jobs', extra: { type },
    filters: '<label class="sr" for="js">Status</label><select id="js" data-filter="status"><option value="">All results</option><option value="failed">Failed</option><option value="running">Running</option><option value="done">Finished</option></select>',
    empty: ['Nothing here yet', 'Jobs appear when customers use this feature.'],
    columns: [
      { t: COLS[type], v: (j) => `${j.domain ? (j.projectId ? `<a href="#/sites/${j.projectId}">${esc(j.domain)}</a>` : esc(j.domain)) : '—'}<span class="sub">${esc(j.detail || '')}</span>` },
      { t: 'Started by', v: (j) => `<a href="#/users/${j.userId}">${esc(j.userEmail)}</a>` },
      { t: 'Status', v: (j) => (j.status === 'failed' ? '<span class="tag bad">Failed</span>' : j.status === 'running' ? '<span class="tag info">Running</span>' : '<span class="tag ok">Finished</span>') },
      { t: 'Started', v: (j) => esc(dt(j.startedAt)) },
      { t: 'Took', num: true, v: (j) => (j.durationMs == null ? '—' : j.durationMs < 1000 ? '<1 s' : j.durationMs < 60_000 ? `${Math.round(j.durationMs / 1000)} s` : `${Math.round(j.durationMs / 60_000)} min`) },
      { t: '', v: (j) => `${type === 'audit' ? `<a class="btn sm" href="#/audits/${j.id}">View</a>` : ''}${j.retry && can('jobs.retry') ? `<button class="btn sm" data-retry="${j.id}">Run again</button>` : ''}` },
    ],
  });
  main.querySelector('[data-list]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-retry]');
    if (!b) return;
    const v = await confirmDlg({ title: 'Run this audit again?', body: 'A new audit starts with the same settings. The failed one stays in the history as it was.', confirm: 'Run again' });
    if (v) try { const r = await busy(b, () => api('POST', `/jobs/audit/${b.dataset.retry}/retry`, {})); toast(`Audit ${r.auditId} started`); list.reload(); } catch (err) { toast(err.message, true); }
  });
  api('GET', `/jobs?type=${type}&limit=1`).then((d) => {
    sum.innerHTML = `<div class="segs" role="tablist" aria-label="Job type">${Object.entries(d.summary).map(([k, s]) => `<a role="tab" href="#/jobs?type=${k}" aria-selected="${k === type}">${esc(s.label)}<small>${num(s.total7d)} this week${s.failed7d ? ` · <span class="bad-t">${num(s.failed7d)} failed</span>` : ''}${s.running ? ` · ${num(s.running)} running` : ''}</small></a>`).join('')}</div>`;
  }).catch((e) => { sum.innerHTML = errHtml(e); });
  const set = main.querySelector('[data-set]');
  if (set) {
    try {
      const { settings } = await api('GET', '/settings');
      const w = can('settings.write');
      set.innerHTML = `<div class="panel-h"><div><h2>Audit settings</h2><p>Applies to every audit started from now on, in VSI and in the agent.</p></div></div><form class="panel-b form" novalidate><div class="field"><label for="mp">Most pages one audit may check</label><input id="mp" name="maxPages" type="number" min="5" max="100" value="${settings.audit_limits.maxPages}" ${w ? '' : 'disabled'}><span class="hint">Between 5 and 100. Customers can choose fewer pages, never more.</span></div>${w ? '<div><button class="btn pri" type="submit">Save audit settings</button></div>' : ''}</form>`;
      set.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const el = e.target.querySelector('#mp'), n = Number(el.value);
        if (!(n >= 5 && n <= 100)) { el.setAttribute('aria-invalid', 'true'); el.focus(); return; }
        el.removeAttribute('aria-invalid');
        try { await busy(e.target.querySelector('[type=submit]'), () => api('PUT', '/settings/audit_limits', { value: { maxPages: n } })); toast('Audit settings saved'); } catch (err) { toast(err.message, true); }
      });
    } catch (e) { set.innerHTML = errHtml(e); }
  }
}

// ---------- settings ----------
async function settingsPage(params) {
  const TABS = [['general', 'General'], ['branding', 'Branding'], ['security', 'Security & sign-in'], ['registration', 'Registration'], ['notifications', 'Notifications'], ['maintenance', 'Maintenance'], ...(can('backups.manage') ? [['backups', 'Backups']] : []), ['history', 'Change history']];
  const tab = TABS.some((t) => t[0] === params.get('tab')) ? params.get('tab') : 'general';
  const main = shell('settings', head('Settings', 'Platform-wide settings. Each save is published straight away and kept in the change history.') + `${tabs(TABS, tab)}<div data-st>${loadingHtml(5)}</div>`);
  main.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { location.hash = `#/settings?tab=${b.dataset.tab}`; }));
  const box = main.querySelector('[data-st]');
  const w = can('settings.write'), dis = w ? '' : 'disabled';
  let s;
  async function save(key, value, btn, { preview = false, title } = {}) {
    try {
      if (preview) {
        const prev = await api('POST', '/config/settings/preview', { data: { [key]: value } });
        if (prev.impact.interruptsAccess || prev.impact.notes?.length) {
          const reason = await confirmImpact({ title, impact: prev.impact, confirm: 'Save and publish' });
          if (!reason) return;
          const r = await busy(btn, () => api('PUT', `/settings/${key}`, { value, reason }));
          toast('Saved', false, { label: 'Undo', run: () => undo('settings', r.version, render) }); return render();
        }
      }
      const r = await busy(btn, () => api('PUT', `/settings/${key}`, { value }));
      toast('Saved', false, { label: 'Undo', run: () => undo('settings', r.version, render) });
      render();
    } catch (e) { toast(e.message, true); }
  }
  const form = (inner, key) => `<section class="panel"><form class="panel-b form" data-key="${key}" novalidate>${inner}${w ? '<div><button class="btn pri" type="submit">Save</button></div>' : ''}</form></section>`;
  async function render() {
    try { ({ settings: s } = await api('GET', '/settings')); } catch (e) { box.innerHTML = errHtml(e); return; }
    if (tab === 'general') {
      box.innerHTML = form(`<div class="field"><label for="pn">Platform name</label><input id="pn" name="name" type="text" maxlength="80" value="${esc(s.platform.name)}" ${dis}><span class="hint">Shown in emails and the VSI app.</span></div>
        <div class="form-row"><div class="field"><label for="se">Support email</label><input id="se" name="supportEmail" type="email" value="${esc(s.platform.supportEmail)}" ${dis}><span class="hint">Where customers are told to get help.</span></div>
        <div class="field"><label for="tz">Time zone</label><input id="tz" name="timezone" type="text" list="tzs" value="${esc(s.platform.timezone)}" ${dis}><datalist id="tzs">${['UTC', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'].map((z) => `<option value="${z}">`).join('')}</datalist><span class="hint">For example UTC or Asia/Kolkata.</span></div></div>
        <div class="field"><span class="lbl">Default language</span><p class="hint">English. VSI is available in English only.</p></div>`, 'platform');
    } else if (tab === 'branding') {
      const b = s.branding;
      box.innerHTML = form(`<p class="hint">Replace the logo and browser icon customers see in VSI. PNG, JPG, WebP or SVG, under 200 KB.</p>
        <div class="form-row"><div class="field"><span class="lbl">Logo</span><div class="brand-prev">${b.logoDataUrl ? `<img src="${esc(b.logoDataUrl)}" alt="Current logo">` : '<span class="sub">Using the ValGrow logo</span>'}</div><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" data-img="logoDataUrl" ${dis}>${b.logoDataUrl && w ? '<button type="button" class="linkish" data-clear-img="logoDataUrl">Use the ValGrow logo again</button>' : ''}</div>
        <div class="field"><span class="lbl">Favicon (browser tab icon)</span><div class="brand-prev">${b.faviconDataUrl ? `<img src="${esc(b.faviconDataUrl)}" alt="Current favicon">` : '<span class="sub">Using the ValGrow icon</span>'}</div><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" data-img="faviconDataUrl" ${dis}>${b.faviconDataUrl && w ? '<button type="button" class="linkish" data-clear-img="faviconDataUrl">Use the ValGrow icon again</button>' : ''}</div></div>`, 'branding');
      const pending = { ...b };
      box.querySelectorAll('[data-img]').forEach((inp) => inp.addEventListener('change', () => {
        const f = inp.files[0]; if (!f) return;
        if (f.size > 200 * 1024) { toast('That image is larger than 200 KB', true); inp.value = ''; return; }
        const r = new FileReader(); r.onload = () => { pending[inp.dataset.img] = r.result; const prev = inp.previousElementSibling; prev.innerHTML = `<img src="${esc(r.result)}" alt="New image">`; }; r.readAsDataURL(f);
      }));
      box.querySelectorAll('[data-clear-img]').forEach((bt) => bt.addEventListener('click', () => save('branding', { ...pending, [bt.dataset.clearImg]: '' }, bt)));
      box.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); save('branding', pending, e.target.querySelector('[type=submit]')); });
      return bindHistoryless();
    } else if (tab === 'security') {
      box.innerHTML = form(`<div class="form-row"><div class="field"><label for="sd">Stay signed in for (days)</label><input id="sd" name="sessionDays" type="number" min="1" max="90" value="${s.security.sessionDays}" ${dis}><span class="hint">After this, customers must sign in again. Applies to new sign-ins.</span></div>
        <div class="field"><label for="mp">Minimum password length</label><input id="mp" name="minPasswordLength" type="number" min="8" max="64" value="${s.security.minPasswordLength}" ${dis}><span class="hint">Applies to new accounts and password changes.</span></div></div>`, 'security');
    } else if (tab === 'registration') {
      box.innerHTML = form(`<label class="switch"><input type="checkbox" name="enabled" ${s.signup.enabled ? 'checked' : ''} ${dis}><i></i><span>Allow new sign-ups</span></label>
        <div class="field"><label for="ad">Only allow these email domains (optional)</label><textarea id="ad" name="allowedDomains" placeholder="example.com, partner.org" ${dis}>${esc((s.signup.allowedDomains || []).join(', '))}</textarea><span class="hint">Leave empty to allow anyone. Applies to email sign-up and new Google accounts.</span></div>`, 'signup');
    } else if (tab === 'notifications') {
      box.innerHTML = form(`<div class="field"><label for="er">Warn me when a feature's failed requests reach (%)</label><input id="er" name="errorRatePercent" type="number" min="1" max="100" value="${s.notifications.errorRatePercent}" ${dis}><span class="hint">Shown as an alert on the dashboard.</span></div>
        <label class="switch"><input type="checkbox" name="alertOnFailedAudits" ${s.notifications.alertOnFailedAudits ? 'checked' : ''} ${dis}><i></i><span>Alert me about failed site audits</span></label>
        <div class="field"><span class="lbl">Email alerts</span><p class="hint">Not available: VSI has no email sending set up. Alerts appear on the dashboard and to customers through announcements.</p></div>`, 'notifications');
    } else if (tab === 'maintenance') {
      box.innerHTML = form(`<label class="switch"><input type="checkbox" name="enabled" ${s.maintenance.enabled ? 'checked' : ''} ${dis}><i></i><span>Maintenance mode${s.maintenance.enabled ? ' <span class="tag warn">ON</span>' : ''}</span></label>
        <p class="hint">When on, customers see your message instead of the app. Staff keep working.</p>
        <div class="field"><label for="mm">Message shown to customers</label><textarea id="mm" name="message" maxlength="300" ${dis}>${esc(s.maintenance.message)}</textarea></div>`, 'maintenance');
    } else if (tab === 'backups') {
      let bk;
      try { bk = await api('GET', '/backups'); } catch (e) { box.innerHTML = errHtml(e); return; }
      box.innerHTML = `<section class="panel"><div class="panel-h"><div><h2>Database backups</h2><p>${esc(bk.note)}</p></div><button class="btn pri" data-backup ${bk.inMemory ? 'disabled' : ''}>Back up now</button></div>
        ${bk.inMemory ? '<div class="panel-b"><p class="hint">This server runs on a temporary database, so backups are not possible here.</p></div>' : ''}
        ${bk.backups.length ? `<div class="tbl-wrap"><table><thead><tr><th>File</th><th class="num">Size</th><th>By</th><th>When</th></tr></thead><tbody>${bk.backups.map((x) => `<tr><td class="mono">${esc(x.file)}${x.exists ? '' : ' <span class="tag bad">Missing</span>'}</td><td class="num">${num(Math.round(x.size / 1024))} KB</td><td>${esc(x.created_by)}</td><td>${esc(dt(x.created_at))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No backups yet</b>Make the first one with “Back up now”.</div>'}</section>
        ${form(`<div class="field"><label for="bk">Backups to keep</label><input id="bk" name="keep" type="number" min="1" max="60" value="${bk.keep}"><span class="hint">Older backups are deleted automatically.</span></div>`, 'backups')}`;
      box.querySelector('[data-backup]')?.addEventListener('click', async (e) => { try { const r = await busy(e.currentTarget, () => api('POST', '/backups', {})); toast(`Backup saved: ${r.file}`); render(); } catch (err) { toast(err.message, true); } });
    } else {
      let cfg;
      try { cfg = await api('GET', '/config/settings'); } catch (e) { box.innerHTML = errHtml(e); return; }
      box.innerHTML = `<section class="panel">${historyPanel('settings', cfg.history, render, 'settings.write')}</section>`;
      bindHistory(box, 'settings', render);
      return;
    }
    bindHistoryless();
  }
  function bindHistoryless() {
    const f = box.querySelector('form[data-key]');
    if (!f || f.dataset.bound) return;
    f.dataset.bound = '1';
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = f.dataset.key;
      if (key === 'branding') return;
      const v = Object.fromEntries([...f.elements].filter((el) => el.name).map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value]));
      if (key === 'signup') v.allowedDomains = String(v.allowedDomains || '');
      save(key, key === 'backups' ? { keep: v.keep } : v, f.querySelector('[type=submit]'), { preview: key === 'maintenance' || key === 'signup', title: key === 'maintenance' ? 'Change maintenance mode?' : 'Change sign-up rules?' });
    });
  }
  await render();
}

// ---------- health ----------
async function healthPage() {
  const main = shell('health', head('System health', 'Live checks against the running VSI server. Refreshes every 30 seconds.', `<button class="btn" id="rf">${ic('refresh')}Refresh</button>`) + `<div data-h>${loadingHtml(6)}</div>`);
  const box = main.querySelector('[data-h]');
  async function load() {
    try {
      const h = await api('GET', '/health');
      box.innerHTML = `<section class="panel"><ul class="health-list">${h.components.map((c) => `<li>${pill(c.status)}<div><b>${esc(c.label)}</b><span class="sub">${esc(c.detail)}</span></div></li>`).join('')}</ul></section>
        <div class="grid2">
          <section class="panel"><div class="panel-h"><h2>Server</h2></div><div class="panel-b"><dl class="kv"><dt>VSI version</dt><dd>${esc(h.server.version || 'Unknown')}</dd><dt>Commit</dt><dd class="mono">${esc(h.server.commit || 'Not set (SOURCE_COMMIT)')}</dd><dt>Node.js</dt><dd>${esc(h.server.node)}</dd><dt>Memory</dt><dd>${num(h.server.memoryMb)} MB</dd><dt>Database</dt><dd>${h.database.ok ? `Connected, ${h.database.pingMs} ms` : esc(h.database.error)}</dd><dt>Rank scheduler</dt><dd>${esc(h.jobs.rankScheduler)}</dd><dt>Checked</dt><dd>${esc(dt(h.checkedAt))}</dd></dl></div></section>
          <section class="panel"><div class="panel-h"><div><h2>Errors today</h2><p>Server-side failures per feature.</p></div></div>${h.errorsToday.length ? `<div class="tbl-wrap"><table><thead><tr><th>Feature</th><th class="num">Failed</th><th class="num">Requests</th><th>Last error</th></tr></thead><tbody>${h.errorsToday.map((e) => `<tr><td>${esc(e.label)}</td><td class="num"><span class="tag bad">${num(e.errors)}</span></td><td class="num">${num(e.requests)}</td><td><span class="sub">${esc(e.last_error || '')}</span><span class="sub">${esc(ago(e.last_error_at))}</span></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>No errors today</b>Every feature request succeeded.</div>'}</section>
        </div>`;
    } catch (e) { box.innerHTML = `<section class="panel"><ul class="health-list"><li>${pill('offline')}<div><b>VSI server</b><span class="sub">${esc(e.message)}</span></div></li></ul></section>`; }
  }
  main.querySelector('#rf').addEventListener('click', (e) => busy(e.currentTarget, load));
  await load();
  state.timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
}

export const V3 = { overviewPage, clientsPage, clientPage, rolesPage, sidebarPage, modulesPage, pluginsPage, plansPage, integrationsPage, jobsPage, settingsPage, healthPage };
