// Versioned platform configuration for the Super Admin: the sidebar (nav), the global module switches (modules) and
// platform settings (settings). Every change is a draft -> preview (diff + impact) -> publish, and every published
// version is kept so it can be rolled back. Publishing also pushes a live event to every open VSI tab (Server-Sent
// Events); tabs that cannot hold a stream poll /api/config/version instead.

// ---------- the pages VSI has (route = the app's hash), what feature module guards each, and default copy ----------
export const ROUTES = {
  '': { label: 'Dashboard', key: 'home', scoped: false, module: null, desc: 'Your website in numbers: health, keywords, fixes and AI visibility.' },
  audit: { label: 'Site Audit', key: 'audit', scoped: true, module: 'audit', desc: 'Crawl your site and find the technical SEO issues holding it back.' },
  next: { label: 'Next Actions', key: 'next', scoped: true, module: 'next_actions', desc: 'The fixes worth doing first, ranked by impact and effort.' },
  rank: { label: 'Rank Tracking', key: 'rank', scoped: true, module: 'rank', desc: 'Where your pages rank on Google for the keywords you track.' },
  speed: { label: 'Page Speed', key: 'speed', scoped: true, module: 'pagespeed', desc: 'How fast your pages load, measured by Google PageSpeed Insights.' },
  crux: { label: 'Core Web Vitals', key: 'crux', scoped: true, module: 'crux', desc: 'Real-visitor Core Web Vitals over the last six months, from the Chrome UX Report.' },
  security: { label: 'Security headers', key: 'security', scoped: true, module: 'security', desc: 'A security grade for your site from Mozilla Observatory.' },
  html: { label: 'HTML check', key: 'html', scoped: true, module: 'html', desc: 'Broken HTML on a page, from the W3C validator.' },
  wayback: { label: 'Page history', key: 'wayback', scoped: true, module: 'wayback', desc: 'How a page looked before, from the Wayback Machine.' },
  plugins: { label: 'Plugins', key: 'plugins', scoped: false, module: null, desc: 'Connect your Google, Bing and GitHub accounts to bring in your own data and fixes.' },
  fix: { label: 'Auto-fix with GitHub', key: 'fix', scoped: true, module: 'github_fix', desc: 'Connect your GitHub repo and let the agent fix issues in a pull request.' },
  gsc: { label: 'Search Console', key: 'gsc', scoped: true, module: 'gsc', desc: 'Your real Google clicks, impressions and positions, from Google Search Console.' },
  ga4: { label: 'Analytics', key: 'ga4', scoped: true, module: 'ga4', desc: 'Organic search visits, engagement and key events per page, from Google Analytics 4.' },
  bing: { label: 'Bing Webmaster Tools', key: 'bing', scoped: true, module: 'bing', desc: 'Your Bing clicks, impressions, queries and pages, from Bing Webmaster Tools.' },
  indexnow: { label: 'IndexNow', key: 'indexnow', scoped: true, module: 'indexnow', desc: 'Tell Bing and other engines the moment a page changes. Free, open protocol.' },
  wordpress: { label: 'WordPress', key: 'wordpress', scoped: true, module: 'wordpress', desc: 'Fix SEO titles, meta descriptions and image alt text on your WordPress site. You approve each change.' },
  shopify: { label: 'Shopify', key: 'shopify', scoped: true, module: 'shopify', desc: 'Fix SEO titles, meta descriptions and image alt text on your Shopify products and collections.' },
  ai: { label: 'AI Visibility', key: 'ai', scoped: true, module: 'ai_visibility', desc: 'Whether AI assistants name your brand for the questions people ask.' },
  prompts: { label: 'AI Prompt Ideas', key: 'prompts', scoped: false, module: 'ai_prompts', desc: 'The questions people ask AI assistants about your topic.' },
  keywords: { label: 'Keyword Research', key: 'key', scoped: false, module: 'keywords', desc: 'Turn one keyword into hundreds of ideas from live Google suggestions.' },
  bulk: { label: 'Bulk Analysis', key: 'bulk', scoped: false, module: 'keywords', desc: 'Paste up to 500 keywords and get intent and metrics for all of them.' },
  lists: { label: 'Saved Lists', key: 'list', scoped: false, module: 'keywords', desc: 'Keywords you saved from research, grouped into lists.' },
  competitors: { label: 'Competitor Analysis', key: 'comp', scoped: true, module: 'competitors', desc: 'Compare titles, content depth, links and schema with your rivals.' },
  backlinks: { label: 'Backlinks', key: 'back', scoped: true, module: 'backlinks', desc: 'Who links to your site. Needs a data provider.' },
  content: { label: 'AI Content', key: 'content', scoped: false, module: 'content', desc: 'Draft an SEO article for a keyword, then edit and publish it.' },
  local: { label: 'Local SEO Checker', key: 'local', scoped: false, module: 'local_seo', desc: 'Check a page for the signals Google uses to rank local businesses.' },
  og: { label: 'Open Graph Tags', key: 'og', scoped: false, module: 'og', desc: 'See how a shared link looks and generate the tags to fix it.' },
  agent: { label: 'Agent Workspace', key: 'agent', scoped: false, module: 'agent', desc: 'Ask the agent to research keywords, audit a site or write an article.' },
  settings: { label: 'Settings', key: 'gear', scoped: false, module: null, desc: 'Your account, password and preferences.' },
};
// Icons available in VSI's own icon sprite (site/icons/sprite.svg); nothing else can be chosen.
export const ICONS = ['arrow-left', 'arrow-right', 'chart-line-up', 'check-circle', 'check', 'database', 'download-simple', 'envelope-simple', 'eye-slash', 'eye',
  'file-text', 'globe', 'lightning', 'link', 'list-checks', 'lock-key', 'magnifying-glass', 'map-pin', 'minus', 'plus', 'robot', 'shield-check', 'sparkle',
  'target', 'user', 'users-three', 'warning-circle'];

const page = (id, route, extra = {}) => ({ id, type: 'page', route, label: ROUTES[route].label, description: '', enabled: true, roles: [], clients: [], plans: [], ...extra });
// VSI's built-in sidebar (app/app.js NAV), used as version 1 until an admin publishes a change.
export const DEFAULT_NAV = {
  groups: [
    { id: 'analyze', label: 'Analyze and Audit', icon: 'shield-check', type: 'group', enabled: true, items: [page('dashboard', ''), page('site-audit', 'audit'), page('next-actions', 'next'), page('rank-tracking', 'rank')] },
    { id: 'checks', label: 'Site checks', icon: 'lightning', type: 'group', enabled: true, items: [page('page-speed', 'speed'), page('core-web-vitals', 'crux'), page('security-headers', 'security'), page('html-check', 'html'), page('page-history', 'wayback')] },
    { id: 'plugins', label: 'Plugins', icon: 'link', type: 'link', route: 'plugins', enabled: true, items: [] },
    { id: 'ai', label: 'AI Search Visibility', icon: 'sparkle', type: 'group', enabled: true, items: [page('ai-visibility', 'ai'), page('ai-prompt-ideas', 'prompts')] },
    { id: 'research', label: 'Research Topics', icon: 'magnifying-glass', type: 'group', enabled: true, items: [page('keyword-research', 'keywords'), page('bulk-analysis', 'bulk'), page('saved-lists', 'lists')] },
    { id: 'competitive', label: 'Competitive Research', icon: 'users-three', type: 'group', enabled: true, items: [page('competitor-analysis', 'competitors'), page('backlinks', 'backlinks')] },
    { id: 'content', label: 'Content Creation', icon: 'file-text', type: 'group', enabled: true, items: [page('ai-content', 'content')] },
    { id: 'local', label: 'Local SEO', icon: 'map-pin', type: 'group', enabled: true, items: [page('local-seo', 'local'), page('open-graph', 'og')] },
  ],
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const j = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const clone = (o) => JSON.parse(JSON.stringify(o));

export const CONFIG_SCHEMA = `
CREATE TABLE IF NOT EXISTS config_versions (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  data_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  impact_json TEXT,
  created_by INTEGER,
  created_email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_config_kind ON config_versions(kind, status, version);
`;

export function registerAdminConfig({ add, adminRoute, db, HttpError, bad, roleOf, isStaffRole, moduleAccess, effectivePlan, MODULES, ROLES, SETTING_DEFAULTS, SETTING_VALIDATORS, getSetting, clearSettingsCache, hooks }) {
  db.exec(CONFIG_SCHEMA);
  const MODULE_IDS = new Set(MODULES.map((m) => m.id));
  const label = (id) => MODULES.find((m) => m.id === id)?.label || id;

  // ---------- live push (Server-Sent Events) ----------
  const streams = new Set(); // { res, userId }
  const send = (s, event, data) => { try { s.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { streams.delete(s); } };
  const broadcast = (event, data) => { for (const s of streams) send(s, event, data); };
  hooks.onAccountChange = (userIds = []) => {
    const ids = new Set(userIds.map(Number));
    for (const s of streams) {
      if (!ids.has(s.userId)) continue;
      send(s, 'account', { at: Date.now() });
      const u = db.prepare('SELECT status FROM users WHERE id = ?').get(s.userId);
      const live = db.prepare('SELECT 1 FROM sessions WHERE user_id = ? AND expires_at > ?').get(s.userId, Date.now());
      if (!u || u.status === 'suspended' || !live) { try { s.res.end(); } catch { /* already closed */ } streams.delete(s); }
    }
  };
  const heartbeat = setInterval(() => { for (const s of streams) { try { s.res.write(': ping\n\n'); } catch { streams.delete(s); } } }, 25_000);
  heartbeat.unref?.();

  // ---------- versions ----------
  const latest = (kind) => db.prepare("SELECT * FROM config_versions WHERE kind = ? AND status = 'published' ORDER BY version DESC LIMIT 1").get(kind);
  const draftOf = (kind) => db.prepare("SELECT * FROM config_versions WHERE kind = ? AND status = 'draft' ORDER BY id DESC LIMIT 1").get(kind);
  const versionOf = (kind) => latest(kind)?.version || 0;
  // Live state when nothing has been published yet (or as the materialized truth for modules/settings).
  const liveData = (kind) => {
    if (kind === 'modules') return { off: db.prepare('SELECT module FROM module_settings WHERE enabled = 0').all().map((r) => r.module).filter((m) => MODULE_IDS.has(m)).sort() };
    if (kind === 'settings') return Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((k) => [k, getSetting(db, k)]));
    return clone(latest('nav') ? j(latest('nav').data_json, DEFAULT_NAV) : DEFAULT_NAV);
  };

  // ---------- validation ----------
  function validate(kind, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Invalid configuration');
    if (kind === 'modules') {
      const off = Array.isArray(data.off) ? [...new Set(data.off.map(String))] : [];
      const unknown = off.filter((m) => !MODULE_IDS.has(m));
      if (unknown.length) throw bad(`Unknown feature: ${unknown.join(', ')}`);
      return { off: off.sort() };
    }
    if (kind === 'settings') {
      const cur = liveData('settings');
      const out = {};
      for (const k of Object.keys(SETTING_DEFAULTS)) {
        const v = k in data ? data[k] : cur[k];
        try { out[k] = SETTING_VALIDATORS[k](v && typeof v === 'object' ? v : {}); } catch (e) { throw bad(e.message); }
      }
      if (out.default_plan_id.id && !db.prepare('SELECT 1 FROM plans WHERE id = ?').get(out.default_plan_id.id)) throw bad('Unknown default plan');
      return out;
    }
    // nav
    const groups = Array.isArray(data.groups) ? data.groups : null;
    if (!groups || !groups.length) throw bad('The sidebar needs at least one group');
    if (groups.length > 30) throw bad('The sidebar can have at most 30 groups');
    const ids = new Set();
    const clientIds = new Set(db.prepare('SELECT id FROM clients').all().map((c) => c.id));
    const planIds = new Set(db.prepare('SELECT id FROM plans').all().map((p) => p.id));
    const audience = (x, where) => {
      const roles = Array.isArray(x.roles) ? x.roles.filter((r) => ROLES.includes(r)) : [];
      const clients = Array.isArray(x.clients) ? x.clients.map(Number).filter((c) => clientIds.has(c)) : [];
      const plans = Array.isArray(x.plans) ? x.plans.map(Number).filter((p) => planIds.has(p)) : [];
      if (Array.isArray(x.roles) && roles.length !== x.roles.length) throw bad(`${where}: unknown role`);
      return { roles, clients, plans };
    };
    const text = (v, max, what, where, required = true) => {
      const t = String(v ?? '').trim();
      if (required && !t) throw bad(`${where}: give it a ${what}`);
      if (t.length > max) throw bad(`${where}: ${what} must be ${max} characters or fewer`);
      return t;
    };
    const out = groups.map((g, gi) => {
      const where = `Group ${gi + 1}`;
      const id = String(g.id || '').trim().toLowerCase();
      if (!SLUG.test(id)) throw bad(`${where}: the id must use lowercase letters, numbers and dashes`);
      if (ids.has(id)) throw bad(`Two entries share the id "${id}"`);
      ids.add(id);
      const glabel = text(g.label, 40, 'name', where);
      const icon = ICONS.includes(g.icon) ? g.icon : 'list-checks';
      const type = g.type === 'link' ? 'link' : 'group';
      let route;
      if (type === 'link') { route = String(g.route ?? ''); if (!(route in ROUTES)) throw bad(`${where}: choose a VSI page for this link`); }
      const items = (Array.isArray(g.items) ? g.items : []).map((it, ii) => {
        const w = `${glabel} › item ${ii + 1}`;
        const iid = String(it.id || '').trim().toLowerCase();
        if (!SLUG.test(iid)) throw bad(`${w}: the id must use lowercase letters, numbers and dashes`);
        if (ids.has(iid)) throw bad(`Two entries share the id "${iid}"`);
        ids.add(iid);
        const itype = it.type === 'link' ? 'link' : 'page';
        const base = { id: iid, type: itype, label: text(it.label, 60, 'label', w), description: text(it.description, 200, 'description', w, false),
          enabled: it.enabled !== false, ...audience(it, w) };
        if (itype === 'page') {
          const r = String(it.route ?? '');
          if (!(r in ROUTES)) throw bad(`${w}: choose a VSI page`);
          return { ...base, route: r };
        }
        let u;
        try { u = new URL(String(it.url || '')); } catch { throw bad(`${w}: enter a full web address starting with https://`); }
        if (u.protocol !== 'https:' || u.username || u.password) throw bad(`${w}: links must start with https:// and contain no password`);
        if (String(it.url).length > 300) throw bad(`${w}: the web address is too long`);
        return { ...base, url: u.href };
      });
      if (type === 'group' && items.length > 40) throw bad(`${where}: at most 40 items per group`);
      return { id, label: glabel, icon, type, ...(type === 'link' ? { route, items: [] } : { items }), enabled: g.enabled !== false, ...audience(g, where) };
    });
    return { groups: out };
  }

  // ---------- impact ----------
  const customers = () => db.prepare("SELECT id, email, role, client_id, plan_id FROM users WHERE status = 'active'").all().filter((u) => !isStaffRole(roleOf(u)));
  function impact(kind, before, after) {
    if (kind === 'modules') {
      const b = new Set(before.off), a = new Set(after.off);
      const changed = [...MODULE_IDS].filter((m) => b.has(m) !== a.has(m));
      const users = changed.length ? customers() : [];
      const changes = changed.map((m) => {
        let losing = 0, gaining = 0;
        for (const u of users) {
          const was = moduleAccess(db, u.id, m, { globalOff: b }).enabled;
          const now = moduleAccess(db, u.id, m, { globalOff: a }).enabled;
          if (was && !now) losing++; else if (!was && now) gaining++;
        }
        return { module: m, label: label(m), from: b.has(m) ? 'off' : 'on', to: a.has(m) ? 'off' : 'on', usersLosingAccess: losing, usersGainingAccess: gaining };
      });
      const lose = changes.reduce((s, c) => s + c.usersLosingAccess, 0);
      return { changes, interruptsAccess: lose > 0, summary: changes.length ? `${changes.length} feature${changes.length === 1 ? '' : 's'} change. ${lose} customer account${lose === 1 ? '' : 's'} will lose access to something.` : 'Nothing changes.' };
    }
    if (kind === 'settings') {
      const changes = Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => ({ key: k, from: before[k], to: after[k] }));
      const maint = !before.maintenance?.enabled && after.maintenance?.enabled;
      const signup = before.signup?.enabled && !after.signup?.enabled;
      const notes = [];
      if (maint) notes.push(`Maintenance mode turns ON: all ${customers().length} customer accounts are locked out until it is turned off.`);
      if (signup) notes.push('New sign-ups will be refused. Existing customers are not affected.');
      return { changes, interruptsAccess: maint, notes, summary: changes.length ? `${changes.length} setting${changes.length === 1 ? '' : 's'} change.` : 'Nothing changes.' };
    }
    // nav
    const flat = (cfg) => new Map(cfg.groups.flatMap((g) => [[g.id, { ...g, kind: 'group', group: null }], ...(g.items || []).map((it, i) => [it.id, { ...it, kind: 'item', group: g.id, order: i }])]));
    const B = flat(before), A = flat(after);
    const changes = [];
    for (const [id, a] of A) {
      const b = B.get(id);
      if (!b) { changes.push({ id, kind: a.kind, change: 'added', label: a.label, group: a.group }); continue; }
      if (b.label !== a.label) changes.push({ id, kind: a.kind, change: 'renamed', from: b.label, to: a.label });
      if (a.kind === 'item' && b.group !== a.group) changes.push({ id, kind: 'item', change: 'moved', label: a.label, from: b.group, to: a.group });
      if (b.enabled !== a.enabled) changes.push({ id, kind: a.kind, change: a.enabled ? 'shown' : 'hidden', label: a.label });
      if (JSON.stringify([b.roles, b.clients, b.plans]) !== JSON.stringify([a.roles, a.clients, a.plans])) changes.push({ id, kind: a.kind, change: 'audience', label: a.label, roles: a.roles, clients: a.clients, plans: a.plans });
      if ((b.description || '') !== (a.description || '') || b.icon !== a.icon || b.route !== a.route || b.url !== a.url) changes.push({ id, kind: a.kind, change: 'edited', label: a.label });
    }
    for (const [id, b] of B) if (!A.has(id)) changes.push({ id, kind: b.kind, change: 'removed', label: b.label });
    const orderBefore = before.groups.map((g) => g.id).join(), orderAfter = after.groups.filter((g) => B.has(g.id)).map((g) => g.id).join();
    if (orderBefore !== orderAfter && !changes.some((c) => c.change === 'removed')) changes.push({ change: 'reordered', kind: 'group', label: 'Group order' });
    return {
      changes, interruptsAccess: false,
      notes: ['Hiding a menu item only removes it from the sidebar. To block a feature, turn it off in Module control: the server then refuses it.'],
      summary: changes.length ? `${changes.length} sidebar change${changes.length === 1 ? '' : 's'}.` : 'Nothing changes.',
    };
  }

  // ---------- publish ----------
  function materialize(kind, data, userId) {
    const now = Date.now();
    if (kind === 'modules') {
      const off = new Set(data.off);
      const up = db.prepare(`INSERT INTO module_settings (module, enabled, config_json, updated_by, updated_at) VALUES (?,?,COALESCE((SELECT config_json FROM module_settings WHERE module = ?),'{}'),?,?)
        ON CONFLICT(module) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = CASE WHEN module_settings.enabled != excluded.enabled THEN excluded.updated_at ELSE module_settings.updated_at END`);
      for (const m of MODULE_IDS) up.run(m, off.has(m) ? 0 : 1, m, userId, now);
    } else if (kind === 'settings') {
      const up = db.prepare('INSERT INTO platform_settings (key, value_json, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at');
      for (const [k, v] of Object.entries(data)) up.run(k, JSON.stringify(v), userId, now);
      clearSettingsCache(db);
    }
  }
  // Publishes `data` as the next version of `kind` in one transaction, then pushes a live event.
  function publish(kind, data, user, note) {
    const clean = validate(kind, data);
    const before = liveData(kind);
    const imp = impact(kind, before, clean);
    db.exec('BEGIN IMMEDIATE');
    let version;
    try {
      // First publish of a kind also records the starting point, so it can always be rolled back to.
      if (!latest(kind)) {
        db.prepare("INSERT INTO config_versions (kind, version, status, data_json, note, created_by, created_email, created_at, published_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(kind, 1, 'archived', JSON.stringify(before), 'Starting point (before the first change made here)', null, '', Date.now(), Date.now());
      }
      version = Math.max(1, db.prepare('SELECT COALESCE(MAX(version),0) v FROM config_versions WHERE kind = ?').get(kind).v) + 1;
      db.prepare("UPDATE config_versions SET status = 'archived' WHERE kind = ? AND status = 'published'").run(kind);
      db.prepare("INSERT INTO config_versions (kind, version, status, data_json, note, impact_json, created_by, created_email, created_at, published_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(kind, version, 'published', JSON.stringify(clean), String(note || '').slice(0, 300), JSON.stringify(imp), user.id, user.email, Date.now(), Date.now());
      db.prepare("DELETE FROM config_versions WHERE kind = ? AND status = 'draft'").run(kind);
      materialize(kind, clean, user.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    broadcast('config', { kind, version });
    return { version, impact: imp, data: clean };
  }
  // Quick changes made outside the publish workflow (a single module switch, one setting) become versions too,
  // so they appear in history and can be undone.
  hooks.publishChange = (kind, mutate, user, note) => { const next = clone(liveData(kind)); mutate(next); return publish(kind, next, user, note); };
  hooks.configVersions = () => ({ nav: versionOf('nav'), modules: versionOf('modules'), settings: versionOf('settings') });
  hooks.navData = () => liveData('nav');
  hooks.streamCount = () => streams.size;

  const KINDS = { nav: ['nav.read', 'nav.write', 'nav.publish'], modules: ['modules.read', 'modules.write', 'modules.write'], settings: ['settings.read', 'settings.write', 'settings.write'] };
  const kindOf = (k) => { if (!KINDS[k]) throw new HttpError(404, 'Unknown configuration'); return k; };
  const shapeVersion = (v) => v && ({ id: v.id, version: v.version, status: v.status, note: v.note, createdBy: v.created_email, createdAt: v.created_at, publishedAt: v.published_at, impact: j(v.impact_json, null) });

  for (const kind of Object.keys(KINDS)) {
    const [readP, writeP, publishP] = KINDS[kind];
    adminRoute('GET', `/api/admin/config/${kind}`, readP, () => {
      const d = draftOf(kind);
      return {
        kind, version: versionOf(kind), published: liveData(kind),
        draft: d ? { data: j(d.data_json, null), updatedAt: d.created_at, updatedBy: d.created_email } : null,
        history: db.prepare("SELECT * FROM config_versions WHERE kind = ? AND status != 'draft' ORDER BY version DESC LIMIT 50").all(kind).map(shapeVersion),
        ...(kind === 'nav' ? { routes: Object.entries(ROUTES).map(([id, r]) => ({ id, label: r.label, module: r.module, moduleLabel: r.module ? label(r.module) : null, scoped: r.scoped, description: r.desc })), icons: ICONS, defaults: DEFAULT_NAV } : {}),
      };
    }, { audited: false });
    adminRoute('PUT', `/api/admin/config/${kind}/draft`, writeP, ({ user, body, log }) => {
      const clean = validate(kind, body.data);
      db.prepare("DELETE FROM config_versions WHERE kind = ? AND status = 'draft'").run(kind);
      db.prepare("INSERT INTO config_versions (kind, version, status, data_json, created_by, created_email, created_at) VALUES (?,?,?,?,?,?,?)").run(kind, 0, 'draft', JSON.stringify(clean), user.id, user.email, Date.now());
      log.targetType = 'config'; log.targetId = kind; log.after = { draft: true };
      return { draft: clean, impact: impact(kind, liveData(kind), clean) };
    }, { action: `config.${kind}.draft` });
    adminRoute('DELETE', `/api/admin/config/${kind}/draft`, writeP, ({ log }) => {
      const r = db.prepare("DELETE FROM config_versions WHERE kind = ? AND status = 'draft'").run(kind);
      log.targetType = 'config'; log.targetId = kind; log.after = { discarded: r.changes };
      return { ok: true };
    }, { action: `config.${kind}.discard` });
    adminRoute('POST', `/api/admin/config/${kind}/preview`, readP, ({ body }) => {
      const data = body.data ? validate(kind, body.data) : (draftOf(kind) ? j(draftOf(kind).data_json, null) : null);
      if (!data) throw bad('There is no draft to preview');
      return { impact: impact(kind, liveData(kind), data), data };
    }, { audited: false });
    adminRoute('POST', `/api/admin/config/${kind}/publish`, publishP, ({ user, body, log }) => {
      const reason = String(body.reason || '').trim();
      if (reason.length < 3) throw bad('Give a short reason for this change');
      const data = body.data || (draftOf(kind) ? j(draftOf(kind).data_json, null) : null);
      if (!data) throw bad('There is nothing to publish');
      const before = liveData(kind);
      const out = publish(kind, data, user, reason);
      log.targetType = 'config'; log.targetId = `${kind}:v${out.version}`; log.before = before; log.after = out.data;
      return { version: out.version, impact: out.impact };
    }, { action: `config.${kind}.publish` });
    adminRoute('POST', `/api/admin/config/${kind}/rollback/:version`, publishP, ({ user, params, body, log }) => {
      const v = db.prepare("SELECT * FROM config_versions WHERE kind = ? AND version = ? AND status != 'draft'").get(kind, Number(params.version));
      if (!v) throw new HttpError(404, 'Version not found');
      const reason = String(body.reason || '').trim() || `Rollback to version ${v.version}`;
      const before = liveData(kind);
      const out = publish(kind, j(v.data_json, null), user, `Rollback to version ${v.version}: ${reason}`);
      log.targetType = 'config'; log.targetId = `${kind}:v${out.version}`; log.before = before; log.after = { rolledBackTo: v.version };
      return { version: out.version, impact: out.impact };
    }, { action: `config.${kind}.rollback` });
    adminRoute('GET', `/api/admin/config/${kind}/versions/:version`, readP, ({ params }) => {
      const v = db.prepare("SELECT * FROM config_versions WHERE kind = ? AND version = ? AND status != 'draft'").get(kind, Number(params.version));
      if (!v) throw new HttpError(404, 'Version not found');
      return { ...shapeVersion(v), data: j(v.data_json, null) };
    }, { audited: false });
  }
  void kindOf;

  // ---------- endpoints for the VSI app itself ----------
  add('GET', '/api/config/version', () => ({ ...hooks.configVersions() }));
  // The published sidebar, filtered for this user: hidden items, audience rules (role, client, plan) and features
  // that are off for them are removed. Hiding is presentation only; the module gate still enforces access.
  add('GET', '/api/me/nav', ({ user }) => {
    const cfg = liveData('nav');
    const role = roleOf(user);
    const u = db.prepare('SELECT client_id FROM users WHERE id = ?').get(user.id) || {};
    const plan = effectivePlan(db, user.id);
    const allowed = (x) => x.enabled !== false
      && (!x.roles?.length || x.roles.includes(role))
      && (!x.clients?.length || x.clients.includes(u.client_id))
      && (!x.plans?.length || (plan && x.plans.includes(plan.id)));
    const on = new Map();
    const moduleOn = (m) => { if (!m) return true; if (!on.has(m)) on.set(m, moduleAccess(db, user.id, m).enabled); return on.get(m); };
    const groups = [];
    for (const g of cfg.groups) {
      if (!allowed(g)) continue;
      if (g.type === 'link') {
        const r = ROUTES[g.route];
        if (!r || !moduleOn(r.module)) continue;
        groups.push({ id: g.id, label: g.label, icon: g.icon, link: g.route, key: r.key, description: r.desc });
        continue;
      }
      const items = g.items.filter(allowed).flatMap((it) => {
        if (it.type === 'link') return [{ id: it.id, label: it.label, url: it.url, description: it.description || '' }];
        const r = ROUTES[it.route];
        if (!r || !moduleOn(r.module)) return [];
        return [{ id: it.id, label: it.label, route: it.route, key: r.key, scoped: r.scoped, description: it.description || r.desc }];
      });
      if (items.length) groups.push({ id: g.id, label: g.label, icon: g.icon, items });
    }
    return { version: versionOf('nav'), groups };
  });
  add('GET', '/api/config/stream', ({ req, res, user }) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const s = { res, userId: user.id };
    streams.add(s);
    res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify(hooks.configVersions())}\n\n`);
    req.on('close', () => streams.delete(s));
  });

  return { publish, validate, impact, liveData, broadcast, versionOf };
}
