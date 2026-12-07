// VSI Super Admin: page modules and the router. Shared pieces live in core.js.
import { root, dlg, state, setRouter, ROLE_LABEL, esc, num, dt, ago, can, ic, api, toast, busy, confirmDlg, infoDlg, loadingHtml, errHtml, statusTag, roleTag, renderLogin, shell, head, listView } from './core.js';
import { V3 } from './pages-v3.js';

// ---------- pages ----------
function usersPage() {
  const main = shell('users', head('Users', 'Every VSI account. Open one to manage its access, plan, client and features.', can('users.create') ? `<button class="btn pri" id="new">${ic('plus')}New user</button>` : '') + '<section class="panel" data-list></section>');
  listView(main, {
    endpoint: '/users', key: 'users', initialSort: 'created', rowLink: (u) => `#/users/${u.id}`,
    filters: '<label class="sr" for="fs">Status</label><select id="fs" data-filter="status"><option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select>',
    empty: ['No users yet', 'Accounts appear here when people sign up to VSI.'],
    columns: [
      { t: 'User', sort: 'email', v: (u) => `<a href="#/users/${u.id}">${esc(u.email)}</a><span class="sub">${esc(u.name || '—')}</span>` },
      { t: 'Client', v: (u) => (u.clientName ? `<a href="#/clients/${u.clientId}">${esc(u.clientName)}</a>${u.clientStatus === 'suspended' ? ' <span class="tag bad">Suspended</span>' : ''}` : '<span class="sub">—</span>') },
      { t: 'Status', v: (u) => statusTag(u.status) },
      { t: 'Role', v: (u) => roleTag(u.role) },
      { t: 'Plan', v: (u) => esc(u.planName || 'No plan') },
      { t: 'Websites', sort: 'websites', num: true, v: (u) => num(u.websites) },
      { t: 'Last sign-in', sort: 'login', v: (u) => esc(ago(u.lastLoginAt)) },
      { t: 'Joined', sort: 'created', v: (u) => esc(dt(u.createdAt)) },
    ],
  });
  main.querySelector('#new')?.addEventListener('click', newUser);
}
async function clientOptions(selected) {
  const { clients } = await api('GET', '/clients?limit=200');
  return `<option value="">No client</option>${clients.map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`;
}
async function planOptions(selected) {
  const { plans } = await api('GET', '/plans');
  return `<option value="">No plan of their own</option>${plans.filter((p) => p.active || p.id === selected).map((p) => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}${p.active ? '' : ' (switched off)'}</option>`).join('')}`;
}
async function newUser() {
  const opts = await planOptions(null).catch(() => '<option value="">No plan</option>');
  const v = await confirmDlg({
    title: 'New user', confirm: 'Create user',
    fields: `<div class="field"><label for="nc-e">Email</label><input id="nc-e" name="email" type="email" required></div>
      <div class="field"><label for="nc-n">Name</label><input id="nc-n" name="name" type="text"></div>
      <div class="field"><label for="nc-p">Plan</label><select id="nc-p" name="planId">${opts}</select></div>
      <label class="check"><input type="checkbox" name="tempPassword"><span><b>Create a temporary password</b><br><span class="hint">Shown once, for you to pass on. Otherwise the client signs in with Google using this email.</span></span></label>`,
  });
  if (!v) return;
  try {
    const r = await api('POST', '/users', { email: v.email, name: v.name, planId: v.planId || null, tempPassword: v.tempPassword });
    toast('User created');
    if (r.tempPassword) infoDlg('Temporary password', `<p>Give this to ${esc(r.user.email)} through a secure channel. It is shown only once.</p><div class="secret">${esc(r.tempPassword)}</div>`);
    location.hash = `#/users/${r.user.id}`;
  } catch (e) { toast(e.message, true); }
}

async function userPage(id) {
  const main = shell('users', `<div data-c>${loadingHtml(8)}</div>`);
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
      '<a href="#/users">Users</a> / User') + `
      <div class="grid2">
        <section class="panel"><div class="panel-h"><h2>Account</h2></div><div class="panel-b"><dl class="kv">
          <dt>Status</dt><dd>${statusTag(u.status)}${u.suspendedReason ? ` <span class="sub">${esc(u.suspendedReason)}</span>` : ''}</dd>
          <dt>Role</dt><dd>${roleTag(u.role)}${u.bootstrapAdmin ? ' <span class="sub">set by ADMIN_EMAILS</span>' : ''}</dd>
          <dt>Sign-in</dt><dd>${[u.password ? 'Password' : '', u.google ? 'Google' : ''].filter(Boolean).join(' + ') || 'Not set up yet'}</dd>
          <dt>Last sign-in</dt><dd>${esc(dt(u.lastLoginAt))}</dd>
          <dt>Client</dt><dd>${can('users.write') && !self ? `<label class="sr" for="cli">Client</label><select id="cli">${await clientOptions(u.clientId)}</select>` : (d.client ? `<a href="#/clients/${d.client.id}">${esc(d.client.name)}</a>` : 'None')}${d.client?.status === 'suspended' ? ' <span class="tag bad">Client suspended</span>' : ''}</dd>
          <dt>Own plan</dt><dd>${can('users.write') && !self ? `<label class="sr" for="plan">Plan</label><select id="plan">${await planOptions(u.planId)}</select>` : esc(u.planId ? `#${u.planId}` : 'None')}<span class="hint">${d.plan ? `Uses <b>${esc(d.plan.name)}</b> ${d.plan.source === 'user' ? '(their own plan)' : d.plan.source === 'client' ? '(from their client)' : '(the default plan)'}.` : 'No plan applies: standard limits.'}</span></dd>
        </dl></div></section>
        <section class="panel"><div class="panel-h"><div><h2>Websites</h2><p>${d.websites.length} owned</p></div></div>${d.websites.length ? `<ul class="list">${d.websites.map((w) => `<li><a href="#/sites/${w.id}">${esc(w.domain)}</a><span class="sub">${esc(w.name)} · ${esc(String(w.country).toUpperCase())}</span></li>`).join('')}</ul>` : '<div class="empty"><b>No websites</b>This client has not added a website yet.</div>'}</section>
      </div>
      <dl class="strip"><div><dt>Audits run</dt><dd>${num(d.activity.audits)}</dd></div><div><dt>Saved keywords</dt><dd>${num(d.activity.savedKeywords)}</dd></div><div><dt>Tracked keywords</dt><dd>${num(d.activity.trackedKeywords)}</dd></div><div><dt>AI checks</dt><dd>${num(d.activity.aiChecks)}</dd></div><div><dt>Articles written</dt><dd>${num(d.activity.articles)}</dd></div></dl>
      ${d.recentAudits.length ? `<section class="panel"><div class="panel-h"><h2>Recent audits</h2><a href="#/audits">All audits</a></div><ul class="list">${d.recentAudits.map((a) => `<li><a href="#/audits/${a.id}">${esc(a.domain)}</a><span class="sub">${a.score != null ? `Health ${a.score}` : esc(a.status)} · ${esc(ago(a.created_at))}</span></li>`).join('')}</ul></section>` : ''}
      <section class="panel"><div class="panel-h"><div><h2>Features for this user</h2><p>Override for this account only. “Default” follows their client, Modules and their plan.</p></div></div>
        <div class="tbl-wrap"><table><thead><tr><th>Feature</th><th>Now</th><th>Override</th></tr></thead><tbody>${d.modules.map((m) => `<tr><td>${esc(m.label)}</td><td>${m.enabled ? '<span class="tag ok">On</span>' : '<span class="tag bad">Off</span>'}<span class="sub">${esc({ user: 'Set for this user', client: 'Set by their client', global: 'Off for everyone', plan: 'Not in their plan', default: '' }[m.reason] || '')}</span></td>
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
      try { await api('DELETE', `/users/${u.id}?confirm=${encodeURIComponent(u.email)}&reason=${encodeURIComponent(v.reason)}`); toast('Client deleted'); location.hash = '#/users'; } catch (e) { toast(e.message, true); }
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
    box.querySelector('#cli')?.addEventListener('change', async (e) => {
      try { await api('PATCH', `/users/${u.id}`, { clientId: e.target.value || null }); toast('Client updated'); load(); } catch (err) { toast(err.message, true); load(); }
    });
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
      { t: 'Owner', v: (p) => `<a href="#/users/${p.user_id}">${esc(p.owner_email)}</a>` },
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
    box.innerHTML = head(p.domain, `Owned by <a href="#/users/${p.user_id}">${esc(p.owner_email)}</a> · added ${esc(dt(p.created_at))}`,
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
      <section class="panel"><div class="panel-h"><div><h2>Features available on this website</h2><p>Follows the owner's account. Change it on the <a href="#/users/${p.user_id}">client page</a> or in Module control.</p></div></div>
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

async function auditPage() {
  const main = shell('audit', head('Audit log', 'Every admin change and refused attempt, with who, what, before and after. Entries cannot be edited or deleted.') + '<section class="panel" data-list></section>');
  const fmt = (o) => (o == null ? '' : esc(JSON.stringify(o)));
  listView(main, {
    endpoint: '/audit-log', key: 'entries',
    filters: '<label class="sr" for="af-a">Admin</label><select id="af-a" data-filter="admin"><option value="">All admins</option></select>' + '<label class="sr" for="af-r">Result</label><select id="af-r" data-filter="result"><option value="">All results</option><option value="ok">Succeeded</option><option value="refused">Refused</option></select><label class="sr" for="af-d">Period</label><select id="af-d" data-filter="days"><option value="">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>',
    empty: ['No admin changes yet', 'Changes made in this console are recorded here.'],
    columns: [
      { t: 'When', v: (e) => `${esc(dt(e.created_at))}<span class="sub mono">${esc(e.ip)}</span>` },
      { t: 'Admin', v: (e) => esc(e.admin_email) },
      { t: 'Action', v: (e) => `${e.ok ? '' : '<span class="tag bad">Refused</span> '}<b>${esc(e.action)}</b>${e.error ? `<span class="sub">${esc(e.error)}</span>` : ''}` },
      { t: 'Target', v: (e) => (e.target_type ? `<span class="mono">${esc(e.target_type)}:${esc(e.target_id)}</span>` : '—') },
      { t: 'Change', v: (e) => (e.before || e.after ? `<details><summary>View</summary><span class="sub mono">Before: ${fmt(e.before)}</span><span class="sub mono">After: ${fmt(e.after)}</span></details>` : '—') },
      { t: 'Reason', v: (e) => esc(e.reason || '—') },
      { t: 'Request', v: (e) => (e.request_id ? `<span class="mono" title="${esc(e.request_id)}">${esc(e.request_id.slice(0, 8))}</span>` : '—') },
    ],
  });
  api('GET', '/audit-log?limit=1').then((meta) => {
    const sel = main.querySelector('#af-a');
    if (sel) sel.insertAdjacentHTML('beforeend', (meta.admins || []).map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join(''));
  }).catch(() => {});
}

// ---------- SEO audits ----------
async function auditDetailPage(id) {
  const main = shell('audits', `<div data-a>${loadingHtml(5)}</div>`);
  const box = main.querySelector('[data-a]');
  try {
    const d = await api('GET', `/audits/${id}`);
    const a = d.audit;
    box.innerHTML = head(`Audit of ${a.domain}`, `Run for ${esc(a.owner_email)} · ${esc(dt(a.created_at))}`, '', '<a href="#/jobs">Jobs &amp; activity</a> / Audit') + `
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
      <section class="panel"><div class="panel-h"><h2>Heaviest users</h2></div>${d.topUsers.length ? `<ul class="list">${d.topUsers.map((u) => `<li><a href="#/users/${u.id}">${esc(u.email)}</a><span class="sub">${num(u.requests)} request${u.requests === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : '<div class="empty"><b>Nobody yet</b>The most active clients are listed here.</div>'}</section></div>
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
const PAGES = {
  '': [V3.overviewPage, 'overview.read'], health: [V3.healthPage, 'health.read'],
  clients: [V3.clientsPage, 'clients.read'], users: [usersPage, 'users.read'], sites: [sitesPage, 'projects.read'], roles: [V3.rolesPage, 'users.read'],
  sidebar: [V3.sidebarPage, 'nav.read'], modules: [V3.modulesPage, 'modules.read'], plugins: [V3.pluginsPage, 'modules.read'], plans: [V3.plansPage, 'plans.read'], integrations: [V3.integrationsPage, 'integrations.read'],
  jobs: [V3.jobsPage, 'jobs.read'], ai: [aiPage, 'projects.read'], research: [researchPage, 'projects.read'],
  notifications: [notificationsPage, 'notifications.read'], content: [contentPage, 'settings.read'], settings: [V3.settingsPage, 'settings.read'], audit: [auditPage, 'audit.read'],
};
let navId = 0; // each navigation gets a number; a page that finishes after a newer click must not take over
async function route() {
  const my = ++navId;
  clearInterval(state.timer);
  if (dlg.open) dlg.close();
  if (!state.me) return renderLogin();
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [seg, id] = path.split('/');
  const params = new URLSearchParams(qs);
  try {
    if (seg === 'clients' && id) return await V3.clientPage(Number(id));
    if (seg === 'users' && id) return await userPage(Number(id));
    if (seg === 'sites' && id) return await sitePage(Number(id));
    if (seg === 'audits' && id) return await auditDetailPage(Number(id));
    if (seg === 'audits') { location.hash = '#/jobs'; return; }
    const p = PAGES[seg];
    if (!p) { shell('', head('Page not found', 'That address does not match any page in the console. Choose a section from the menu.', '<a class="btn pri" href="#/">Go to the dashboard</a>')); return; }
    if (!can(p[1])) { shell(seg, head('Not available', 'Your role does not include this section.')); return; }
    await p[0](params);
  } catch (e) { if (state.me && my === navId) toast(e.message, true); }
  if (my === navId) document.getElementById('main')?.focus({ preventScroll: true });
}
setRouter(route);
window.addEventListener('hashchange', route);
(async () => {
  try {
    const me = await api('GET', '/session');
    state.me = me.user; state.perms = me.permissions || [];
  } catch (e) { root.innerHTML = `<div class="main">${errHtml(e)}</div>`; return; }
  route();
})();
