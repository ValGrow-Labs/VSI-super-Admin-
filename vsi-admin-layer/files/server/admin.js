// Super Admin layer. VSI owns its database and every rule here; the separate Super Admin app only calls /api/admin/*.
// - Module control: each API path maps to a product module. A module switched off (globally or for one account) is
//   refused here, on the server, before its handler runs — hiding the nav item is only a convenience.
// - Accounts: status (active|suspended), role (super_admin|admin|support|read_only|user), plan.
// - Plans: per-module daily request limits and a website limit, enforced from persistent usage counters.
// - Every admin change is written to an append-only audit log (there is no route that edits or deletes it).
// ADMIN_EMAILS bootstraps super admins, so the platform owner can never be locked out by a database edit.
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashPassword } from './auth.js';
import { normalizeDomain } from './net.js';
import { COUNTRIES } from './providers/keywords.js';
import { registerAdminConfig } from './admin-config.js';
import { registerAdminOps } from './admin-ops.js';

export const ADMIN_SCHEMA = `
CREATE TABLE IF NOT EXISTS module_settings (
  module TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_by INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  suspended_reason TEXT NOT NULL DEFAULT '',
  plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_name ON clients(lower(name));
CREATE TABLE IF NOT EXISTS client_module_overrides (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (client_id, module)
);
CREATE TABLE IF NOT EXISTS user_module_overrides (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, module)
);
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  limits_json TEXT NOT NULL DEFAULT '{}',
  modules_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_counters (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_error_at INTEGER,
  last_ok_at INTEGER,
  PRIMARY KEY (user_id, module, day)
);
CREATE INDEX IF NOT EXISTS idx_usage_day ON usage_counters(day, module);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info',
  target_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (notification_id, user_id)
);
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER,
  admin_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  before_json TEXT,
  after_json TEXT,
  reason TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_log(created_at);
CREATE TABLE IF NOT EXISTS login_events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'password',
  ok INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_user ON login_events(user_id, created_at);
`;

// Additive migrations on existing tables (no data is changed or removed).
export function migrateAdmin(db) {
  db.exec(ADMIN_SCHEMA);
  const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!ucols.includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
  if (!ucols.includes('status')) db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  if (!ucols.includes('plan_id')) db.exec('ALTER TABLE users ADD COLUMN plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL');
  if (!ucols.includes('last_login_at')) db.exec('ALTER TABLE users ADD COLUMN last_login_at INTEGER');
  if (!ucols.includes('suspended_reason')) db.exec("ALTER TABLE users ADD COLUMN suspended_reason TEXT NOT NULL DEFAULT ''");
  const pcols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!pcols.includes('disabled')) db.exec('ALTER TABLE projects ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
  if (!pcols.includes('disabled_reason')) db.exec("ALTER TABLE projects ADD COLUMN disabled_reason TEXT NOT NULL DEFAULT ''");
  if (!ucols.includes('client_id')) db.exec('ALTER TABLE users ADD COLUMN client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL');
  db.exec("UPDATE users SET role = 'viewer' WHERE role = 'read_only'"); // the old read-only role is now called Viewer
  const plcols = db.prepare('PRAGMA table_info(plans)').all().map((c) => c.name);
  if (!plcols.includes('active')) db.exec('ALTER TABLE plans ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  const acols = db.prepare('PRAGMA table_info(admin_audit_log)').all().map((c) => c.name);
  if (!acols.includes('request_id')) db.exec("ALTER TABLE admin_audit_log ADD COLUMN request_id TEXT NOT NULL DEFAULT ''");
  const scols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (!scols.includes('created_at')) db.exec('ALTER TABLE sessions ADD COLUMN created_at INTEGER');
  if (!scols.includes('ip')) db.exec("ALTER TABLE sessions ADD COLUMN ip TEXT NOT NULL DEFAULT ''");
  if (!scols.includes('ua')) db.exec("ALTER TABLE sessions ADD COLUMN ua TEXT NOT NULL DEFAULT ''");
}

// ---------- module registry (the real VSI features, mapped from their API routes and app hashes) ----------
const P = String.raw`^/api/projects/[^/]+`;
export const MODULES = [
  { id: 'audit', label: 'Site Audit', group: 'Analyze and Audit', hashes: ['audit'], paths: [`${P}/audits`, '^/api/audits/'] },
  { id: 'next_actions', label: 'Next Actions', group: 'Analyze and Audit', hashes: ['next'], paths: [`${P}/next-actions`], deps: ['audit'] },
  { id: 'rank', label: 'Rank Tracking', group: 'Analyze and Audit', hashes: ['rank'], paths: [`${P}/rank`, '^/api/rank/'] },
  { id: 'pagespeed', label: 'Page Speed', group: 'Site checks', hashes: ['speed'], paths: [`${P}/pagespeed`], env: ['PAGESPEED_API_KEY'] },
  { id: 'crux', label: 'Core Web Vitals', group: 'Site checks', hashes: ['crux'], paths: [`${P}/crux`], env: ['CRUX_API_KEY|PAGESPEED_API_KEY'] },
  { id: 'security', label: 'Security headers', group: 'Site checks', hashes: ['security'], paths: [`${P}/checks/observatory`] },
  { id: 'html', label: 'HTML check', group: 'Site checks', hashes: ['html'], paths: [`${P}/checks/html`] },
  { id: 'wayback', label: 'Page history', group: 'Site checks', hashes: ['wayback'], paths: [`${P}/checks/wayback`] },
  { id: 'ai_visibility', label: 'AI Visibility', group: 'AI Search Visibility', hashes: ['ai'], paths: [`${P}/ai(/|$)`, '^/api/ai/'], env: ['ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY'] },
  { id: 'ai_prompts', label: 'AI Prompt Ideas', group: 'AI Search Visibility', hashes: ['prompts'], paths: ['^/api/keywords/ai-prompts'], env: ['ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY'] },
  { id: 'keywords', label: 'Keyword Research', group: 'Research Topics', hashes: ['keywords', 'bulk', 'lists'], paths: ['^/api/keywords/(ideas|bulk|saved|lists)'] },
  { id: 'competitors', label: 'Competitor Analysis', group: 'Competitive Research', hashes: ['competitors'], paths: [`${P}/competitors`, '^/api/competitors/'] },
  { id: 'backlinks', label: 'Backlinks', group: 'Competitive Research', hashes: ['backlinks'], paths: [`${P}/backlinks`], env: ['DATAFORSEO_LOGIN'] },
  { id: 'content', label: 'AI Content Generator', group: 'Content Creation', hashes: ['content'], paths: ['^/api/tools/content', '^/api/tools/brand-extract', `${P}/brand`], env: ['ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY'] },
  { id: 'local_seo', label: 'Local SEO Checker', group: 'Local SEO', hashes: ['local'], paths: ['^/api/tools/local-seo'] },
  { id: 'og', label: 'Open Graph Tags', group: 'Local SEO', hashes: ['og'], paths: ['^/api/tools/og'] },
  { id: 'gbp', label: 'Google Business Profile', group: 'Plugins', hashes: [], paths: ['^/api/gbp(/|$)', `${P}/gbp`], env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
  { id: 'gsc', label: 'Google Search Console', group: 'Plugins', hashes: ['gsc'], paths: [`${P}/gsc`], env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
  { id: 'ga4', label: 'Google Analytics', group: 'Plugins', hashes: ['ga4'], paths: [`${P}/ga4`], env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
  { id: 'bing', label: 'Bing Webmaster Tools', group: 'Plugins', hashes: ['bing'], paths: ['^/api/bing/', `${P}/bing`] },
  { id: 'indexnow', label: 'IndexNow', group: 'Plugins', hashes: ['indexnow'], paths: [`${P}/indexnow`] },
  { id: 'wordpress', label: 'WordPress', group: 'Plugins', hashes: ['wordpress'], paths: ['^/api/wordpress/', `${P}/wordpress`], deps: ['audit'] },
  { id: 'shopify', label: 'Shopify', group: 'Plugins', hashes: ['shopify'], paths: [`${P}/shopify`], deps: ['audit'] },
  { id: 'github_fix', label: 'Auto-fix with GitHub', group: 'Plugins', hashes: ['fix'], paths: ['^/api/github/', `${P}/github`, `${P}/fixes`], deps: ['audit'] },
  { id: 'agent', label: 'Agent Workspace', group: 'Agent', hashes: ['agent'], paths: ['^/api/agent/'] },
];
const MODULE_IDS = new Set(MODULES.map((m) => m.id));
const COMPILED = MODULES.flatMap((m) => m.paths.map((p) => [new RegExp(p), m.id]));
export function moduleForPath(path) { for (const [re, id] of COMPILED) if (re.test(path)) return id; return null; }
// The agent runs other modules' work; its task decides which module must also be on.
const AGENT_TASK_MODULE = { keywords: 'keywords', audit: 'audit', write: 'content', fix: 'github_fix' };

// ---------- roles and permissions ----------
export const ROLES = ['super_admin', 'admin', 'manager', 'support', 'analyst', 'viewer', 'user'];
const RANK = { super_admin: 6, admin: 5, manager: 4, support: 3, analyst: 2, viewer: 1, user: 0 };
// Every permission, grouped by area, with the plain-English action name the console shows in the role matrix.
export const PERMISSION_CATALOG = [
  { area: 'Dashboard', perms: [['overview.read', 'View']] },
  { area: 'Users', perms: [['users.read', 'View'], ['users.create', 'Create'], ['users.write', 'Edit'], ['users.suspend', 'Suspend'], ['users.reset', 'Reset access'], ['users.delete', 'Delete'], ['sessions.revoke', 'Sign out'], ['roles.grant', 'Change roles']] },
  { area: 'Clients', perms: [['clients.read', 'View'], ['clients.create', 'Create'], ['clients.write', 'Edit'], ['clients.suspend', 'Suspend'], ['clients.delete', 'Delete']] },
  { area: 'Websites', perms: [['projects.read', 'View'], ['projects.write', 'Edit'], ['projects.delete', 'Delete']] },
  { area: 'Jobs & activity', perms: [['jobs.read', 'View'], ['jobs.retry', 'Retry']] },
  { area: 'Modules', perms: [['modules.read', 'View'], ['modules.write', 'Edit & publish']] },
  { area: 'Sidebar', perms: [['nav.read', 'View'], ['nav.write', 'Edit drafts'], ['nav.publish', 'Publish']] },
  { area: 'Plans (billing)', perms: [['plans.read', 'View'], ['plans.write', 'Edit']] },
  { area: 'Integrations', perms: [['integrations.read', 'View'], ['integrations.write', 'Edit & test'], ['secrets.write', 'Change API keys']] },
  { area: 'Settings', perms: [['settings.read', 'View'], ['settings.write', 'Edit & publish'], ['backups.manage', 'Backups']] },
  { area: 'Notifications', perms: [['notifications.read', 'View'], ['notifications.write', 'Send']] },
  { area: 'Audit log', perms: [['audit.read', 'View']] },
  { area: 'System health', perms: [['health.read', 'View']] },
];
const ALL_PERMS = PERMISSION_CATALOG.flatMap((g) => g.perms.map((p) => p[0]));
const READ = ALL_PERMS.filter((p) => p.endsWith('.read'));
export const PERMISSIONS = {
  super_admin: ['*'],
  admin: ALL_PERMS.filter((p) => !['roles.grant', 'secrets.write', 'backups.manage'].includes(p)),
  manager: ['overview.read', 'users.read', 'users.create', 'users.write', 'users.suspend', 'users.reset', 'sessions.revoke',
    'clients.read', 'clients.create', 'clients.write', 'clients.suspend', 'projects.read', 'projects.write', 'jobs.read',
    'modules.read', 'nav.read', 'plans.read', 'integrations.read', 'settings.read', 'notifications.read', 'notifications.write', 'health.read'],
  support: [...READ.filter((p) => p !== 'audit.read'), 'sessions.revoke', 'jobs.retry'],
  analyst: ['overview.read', 'users.read', 'clients.read', 'projects.read', 'jobs.read', 'modules.read', 'nav.read', 'plans.read', 'integrations.read', 'health.read'],
  viewer: READ,
  user: [],
};
export const ROLE_INFO = {
  super_admin: 'Full control of the platform, including roles, API keys and backups.',
  admin: 'Runs the platform day to day. Cannot change roles, API keys or backups.',
  manager: 'Manages users, clients and websites. Cannot change features, plans, integrations or settings.',
  support: 'Helps customers: can see almost everything, sign people out and retry failed jobs.',
  analyst: 'Looks at usage, jobs and reports. Changes nothing.',
  viewer: 'Read-only access to every section.',
  user: 'A normal VSI customer with no admin access.',
};
export function makeRoleOf(isAdmin) {
  return (user) => (user && isAdmin(user.email) ? 'super_admin' : (ROLES.includes(user?.role) ? user.role : 'user'));
}
export const can = (role, perm) => (PERMISSIONS[role] || []).includes('*') || (PERMISSIONS[role] || []).includes(perm);
export const isStaffRole = (role) => RANK[role] >= 1;

const today = () => new Date().toISOString().slice(0, 10);
const j = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const shaHex = (s) => createHash('sha256').update(s).digest('hex');

export const SETTING_DEFAULTS = {
  platform: { name: 'ValGrow Search Intelligence', supportEmail: '', timezone: 'UTC' },
  maintenance: { enabled: false, message: 'ValGrow Search Intelligence is down for scheduled maintenance. Please check back shortly.' },
  signup: { enabled: true, allowedDomains: [] },
  security: { sessionDays: 30, minPasswordLength: 8 },
  branding: { logoDataUrl: '', faviconDataUrl: '' },
  notifications: { errorRatePercent: 20, alertOnFailedAudits: true },
  backups: { keep: 7 },
  content_defaults: { tone: 'professional', words: 800, mentionStyle: 'natural', objective: 'educate' },
  default_plan_id: { id: null },
  audit_limits: { maxPages: 100 },
  research_limits: { maxTrackedKeywords: 100 },
  ai_engines: { claude: true, chatgpt: true, gemini: true },
};
const SETTING_VALIDATORS = {
  platform: (v) => ({ name: String(v.name || '').trim().slice(0, 80) || SETTING_DEFAULTS.platform.name, supportEmail: String(v.supportEmail || '').trim().slice(0, 120), timezone: String(v.timezone || 'UTC').trim().slice(0, 60) }),
  maintenance: (v) => ({ enabled: !!v.enabled, message: String(v.message || '').trim().slice(0, 300) || SETTING_DEFAULTS.maintenance.message }),
  signup: (v) => {
    const raw = Array.isArray(v.allowedDomains) ? v.allowedDomains : String(v.allowedDomains || '').split(/[\s,]+/);
    const domains = [...new Set(raw.map((d) => String(d).trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
    const badOne = domains.find((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
    if (badOne) throw new Error(`"${badOne}" is not a valid email domain`);
    if (domains.length > 50) throw new Error('List at most 50 domains');
    return { enabled: v.enabled !== false, allowedDomains: domains };
  },
  security: (v) => {
    const days = Math.round(Number(v.sessionDays ?? 30)), pw = Math.round(Number(v.minPasswordLength ?? 8));
    if (!(days >= 1 && days <= 90)) throw new Error('Sign-in length must be between 1 and 90 days');
    if (!(pw >= 8 && pw <= 64)) throw new Error('Minimum password length must be between 8 and 64');
    return { sessionDays: days, minPasswordLength: pw };
  },
  branding: (v) => {
    const img = (x, what) => {
      const t = String(x || '');
      if (!t) return '';
      if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(t)) throw new Error(`The ${what} must be a PNG, JPG, WebP or SVG image`);
      if (t.length > 280_000) throw new Error(`The ${what} must be smaller than 200 KB`);
      return t;
    };
    return { logoDataUrl: img(v.logoDataUrl, 'logo'), faviconDataUrl: img(v.faviconDataUrl, 'favicon') };
  },
  notifications: (v) => {
    const pct = Math.round(Number(v.errorRatePercent ?? 20));
    if (!(pct >= 1 && pct <= 100)) throw new Error('The error alert level must be between 1 and 100 percent');
    return { errorRatePercent: pct, alertOnFailedAudits: v.alertOnFailedAudits !== false };
  },
  backups: (v) => { const n = Math.round(Number(v.keep ?? 7)); if (!(n >= 1 && n <= 60)) throw new Error('Keep between 1 and 60 backups'); return { keep: n }; },
  content_defaults: (v) => ({
    tone: ['professional', 'friendly', 'authoritative', 'casual'].includes(v.tone) ? v.tone : 'professional',
    words: Math.max(300, Math.min(1500, Math.round(Number(v.words) || 800))),
    mentionStyle: ['natural', 'moderate', 'promotional'].includes(v.mentionStyle) ? v.mentionStyle : 'natural',
    objective: ['educate', 'compare', 'convert', 'thought_leadership'].includes(v.objective) ? v.objective : 'educate',
  }),
  default_plan_id: (v) => ({ id: v.id == null || v.id === '' ? null : Number(v.id) }),
  audit_limits: (v) => { const n = Math.round(Number(v.maxPages)); if (!(n >= 5 && n <= 100)) throw new Error('Pages per audit must be between 5 and 100'); return { maxPages: n }; },
  research_limits: (v) => { const n = Math.round(Number(v.maxTrackedKeywords)); if (!(n >= 1 && n <= 1000)) throw new Error('Tracked keywords per website must be between 1 and 1000'); return { maxTrackedKeywords: n }; },
  ai_engines: (v) => ({ claude: v.claude !== false, chatgpt: v.chatgpt !== false, gemini: v.gemini !== false }),
};

// Read a platform setting (cached briefly; writes clear the cache so changes apply on the next request).
const caches = new WeakMap(); // per database, so separate test databases never share values
export function getSetting(db, key) {
  if (!caches.has(db)) caches.set(db, new Map());
  const cache = caches.get(db);
  const c = cache.get(key);
  if (c && c.exp > Date.now()) return c.v;
  let v = SETTING_DEFAULTS[key];
  try {
    const row = db.prepare('SELECT value_json FROM platform_settings WHERE key = ?').get(key);
    if (row) v = { ...SETTING_DEFAULTS[key], ...j(row.value_json, {}) };
  } catch { /* table missing in an old in-memory test db */ }
  cache.set(key, { v, exp: Date.now() + 5000 });
  return v;
}
export const clearSettingsCache = (db) => caches.delete(db);

// The plan that applies to a user: their own plan, else their client's plan, else the default plan for new accounts.
export function effectivePlan(db, userId) {
  const u = db.prepare('SELECT u.plan_id, c.plan_id AS client_plan_id FROM users u LEFT JOIN clients c ON c.id = u.client_id WHERE u.id = ?').get(userId);
  const pid = u?.plan_id || u?.client_plan_id || getSetting(db, 'default_plan_id').id;
  if (!pid) return null;
  const plan = db.prepare('SELECT id, name, limits_json, modules_json FROM plans WHERE id = ?').get(pid);
  return plan ? { id: plan.id, name: plan.name, source: u?.plan_id ? 'user' : u?.client_plan_id ? 'client' : 'default', modules: j(plan.modules_json, []), ...j(plan.limits_json, {}) } : null;
}
// Whether a module is on for a user, and why. Order: the user's own override, their client's override,
// the global switch (Module control), then what their plan includes.
export function moduleAccess(db, userId, mod, { globalOff } = {}) {
  const o = db.prepare('SELECT enabled FROM user_module_overrides WHERE user_id = ? AND module = ?').get(userId, mod);
  if (o) return { enabled: !!o.enabled, reason: 'user' };
  const c = db.prepare('SELECT o.enabled FROM client_module_overrides o JOIN users u ON u.client_id = o.client_id WHERE u.id = ? AND o.module = ?').get(userId, mod);
  if (c) return { enabled: !!c.enabled, reason: 'client' };
  const off = globalOff ? globalOff.has(mod) : !!db.prepare('SELECT 1 FROM module_settings WHERE module = ? AND enabled = 0').get(mod);
  if (off) return { enabled: false, reason: 'global' };
  const plan = effectivePlan(db, userId);
  if (plan && Array.isArray(plan.modules) && plan.modules.length && !plan.modules.includes(mod)) return { enabled: false, reason: 'plan' };
  return { enabled: true, reason: 'default' };
}
// Most keywords one website may track: the plan's limit if it sets one, never above the platform-wide cap.
export function trackedKeywordLimit(db, userId) {
  const global = getSetting(db, 'research_limits').maxTrackedKeywords;
  const p = effectivePlan(db, userId);
  return p?.trackedKeywords != null ? Math.min(Number(p.trackedKeywords), global) : global;
}

export function registerAdmin({ add, db, HttpError, bad, isAdmin, rateLimit, EMAIL_RE, hooks = {}, opts = {} }) {
  const roleOf = makeRoleOf(isAdmin);
  const deny = (m = 'You do not have permission to do that') => new HttpError(403, m);

  // ---------- enforcement used by the request dispatcher ----------
  const moduleEnabledFor = (userId, mod) => moduleAccess(db, userId, mod).enabled;
  const planLimits = (userId) => effectivePlan(db, userId);
  const MODULE_OFF = 'This feature is turned off for your account. Contact support if you need it.';
  const clientOf = (userId) => db.prepare('SELECT c.* FROM clients c JOIN users u ON u.client_id = c.id WHERE u.id = ?').get(userId);

  // Called by server.js after the user is resolved and the body is read, before the route handler.
  function guard({ user, route, method, path, body }) {
    const role = roleOf(user);
    const staff = isStaffRole(role);
    if (user && user.status === 'suspended') throw new HttpError(403, 'Your account is suspended. Contact support.');
    if (user && !staff) {
      const cl = clientOf(user.id);
      if (cl?.status === 'suspended') throw new HttpError(403, 'Your organisation’s account is suspended. Contact support.');
    }
    const m = getSetting(db, 'maintenance');
    const exempt = /^\/api\/(auth\/(login|logout|google)|me$|status$|admin\/|notifications)/.test(path);
    if (m.enabled && !staff && !exempt) throw new HttpError(503, m.message);
    if (path === '/api/auth/signup') signupAllowed(body?.email);
    if (!user || path.startsWith('/api/admin/')) return null;
    let mod = moduleForPath(path);
    if (path === '/api/agent/run' && method === 'POST' && AGENT_TASK_MODULE[body?.task]) {
      const inner = AGENT_TASK_MODULE[body.task];
      if (!moduleEnabledFor(user.id, inner)) throw new HttpError(403, MODULE_OFF);
    }
    const pm = path.match(/^\/api\/projects\/(\d+)(\/|$)/);
    if (pm) {
      const pr = db.prepare('SELECT user_id, disabled FROM projects WHERE id = ?').get(Number(pm[1]));
      if (pr?.disabled && pr.user_id === user.id) throw new HttpError(403, 'This website is switched off for your account. Contact support.');
    }
    if (method === 'POST' && path === '/api/projects') {
      const lim = planLimits(user.id);
      if (lim?.projects != null) {
        const n = db.prepare('SELECT COUNT(*) n FROM projects WHERE user_id = ?').get(user.id).n;
        if (n >= Number(lim.projects)) throw new HttpError(403, `Your plan allows ${lim.projects} website${Number(lim.projects) === 1 ? '' : 's'}. Remove one or ask support to upgrade your plan.`);
      }
    }
    if (!mod) return null;
    if (!moduleEnabledFor(user.id, mod)) throw new HttpError(403, MODULE_OFF);
    if (method !== 'GET') {
      const lim = planLimits(user.id);
      const max = lim?.daily?.[mod];
      if (max != null) {
        const used = db.prepare('SELECT requests FROM usage_counters WHERE user_id = ? AND module = ? AND day = ?').get(user.id, mod, today())?.requests || 0;
        if (used >= Number(max)) throw new HttpError(429, `Daily limit reached for ${MODULES.find((x) => x.id === mod).label} on your plan (${max} per day). It resets at midnight UTC.`);
      }
      if (lim?.requestsPerDay != null) {
        const all = db.prepare('SELECT COALESCE(SUM(requests),0) n FROM usage_counters WHERE user_id = ? AND day = ?').get(user.id, today()).n;
        if (all >= Number(lim.requestsPerDay)) throw new HttpError(429, `You have used all ${lim.requestsPerDay} actions your plan allows today. It resets at midnight UTC.`);
      }
    }
    return { userId: user.id, module: mod, counted: method !== 'GET' };
  }
  const upsertUsage = db.prepare(`INSERT INTO usage_counters (user_id, module, day, requests, errors, last_error, last_error_at, last_ok_at)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id, module, day) DO UPDATE SET
    requests = requests + excluded.requests, errors = errors + excluded.errors,
    last_error = COALESCE(excluded.last_error, last_error), last_error_at = COALESCE(excluded.last_error_at, last_error_at),
    last_ok_at = COALESCE(excluded.last_ok_at, last_ok_at)`);
  // Called after the handler finishes (ok) or throws (error). Only mutating calls count toward limits.
  function record(ctx, status, message) {
    if (!ctx?.module) return;
    const now = Date.now();
    const err = status >= 500 || status === 502;
    try {
      upsertUsage.run(ctx.userId, ctx.module, today(), ctx.counted ? 1 : 0, err ? 1 : 0,
        err ? String(message || `HTTP ${status}`).slice(0, 200) : null, err ? now : null, status < 400 ? now : null);
    } catch { /* usage is best-effort; never fail the user's request because of it */ }
  }

  // Sign-up policy shared by email sign-up and new Google accounts: open/closed and allowed email domains.
  function signupAllowed(email) {
    const s = getSetting(db, 'signup');
    if (!s.enabled) throw new HttpError(403, 'New sign-ups are closed right now.');
    const domain = String(email || '').trim().toLowerCase().split('@')[1] || '';
    if (s.allowedDomains?.length && !s.allowedDomains.includes(domain)) throw new HttpError(403, 'Sign-ups are limited to approved company email addresses.');
  }
  const sessionTtl = () => getSetting(db, 'security').sessionDays * 86400_000;
  const minPassword = () => getSetting(db, 'security').minPasswordLength;
  add('GET', '/api/branding', { auth: false }, () => {
    const b = getSetting(db, 'branding'), p = getSetting(db, 'platform');
    return { name: p.name, logo: b.logoDataUrl || null, favicon: b.faviconDataUrl || null };
  });

  // Sign-in policy shared by password and Google login.
  function loginAllowed(u) {
    if (u?.status === 'suspended') throw new HttpError(403, 'Your account is suspended. Contact support.');
    if (u && !isStaffRole(roleOf(u)) && clientOf(u.id)?.status === 'suspended') throw new HttpError(403, 'Your organisation’s account is suspended. Contact support.');
  }
  const insertLogin = db.prepare('INSERT INTO login_events (user_id, email, method, ok, reason, ip, ua, created_at) VALUES (?,?,?,?,?,?,?,?)');
  function logLogin({ userId = null, email = '', method = 'password', ok, reason = '', ip = '', ua = '' }) {
    try {
      insertLogin.run(userId, String(email).slice(0, 200), method, ok ? 1 : 0, reason.slice(0, 120), String(ip).slice(0, 64), String(ua).slice(0, 200), Date.now());
      if (ok && userId) db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), userId);
    } catch { /* logging must never break sign-in */ }
  }

  // ---------- user-facing: which modules are off, and announcements ----------
  add('GET', '/api/me/modules', ({ user }) => {
    const off = MODULES.filter((m) => !moduleEnabledFor(user.id, m.id));
    return { disabled: off.map((m) => m.id), disabledHashes: off.flatMap((m) => m.hashes) };
  });
  add('GET', '/api/notifications', ({ user }) => {
    const rows = db.prepare(`SELECT n.id, n.title, n.body, n.level, n.created_at, r.read_at FROM notifications n
      LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
      WHERE (n.target_user_id IS NULL OR n.target_user_id = ?) AND (n.expires_at IS NULL OR n.expires_at > ?) AND n.created_at >= ?
      ORDER BY n.id DESC LIMIT 20`).all(user.id, user.id, Date.now(), user.created_at || 0);
    return { notifications: rows.map((r) => ({ ...r, read: !!r.read_at })) };
  });
  add('POST', '/api/notifications/:id/read', ({ user, params }) => {
    const n = db.prepare('SELECT id FROM notifications WHERE id = ? AND (target_user_id IS NULL OR target_user_id = ?)').get(Number(params.id), user.id);
    if (!n) throw new HttpError(404, 'Notification not found');
    db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?,?,?)').run(n.id, user.id, Date.now());
    return { ok: true };
  });

  // ---------- admin routes ----------
  const audit = db.prepare(`INSERT INTO admin_audit_log (admin_id, admin_email, action, target_type, target_id, before_json, after_json, reason, ip, ok, error, created_at, request_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const strip = (o) => (o == null ? null : JSON.stringify(o, (k, v) => (/pw_hash|token|secret|refresh|key_enc/i.test(k) ? undefined : v)).slice(0, 4000));
  // Wrap an admin handler: permission check, rate limit, and an audit row for every write (success or failure).
  function adminRoute(method, path, perm, handler, { audited = method !== 'GET', action } = {}) {
    add(method, path, async (ctx) => {
      const { user, ip, body } = ctx;
      const role = roleOf(user);
      if (!isStaffRole(role)) throw new HttpError(403, 'Admins only');
      if (!can(role, perm)) throw deny();
      if (!rateLimit(`admin:${user.id}`, 1200, 3600_000)) throw new HttpError(429, 'Too many admin requests, slow down');
      const log = { before: null, after: null, targetType: '', targetId: '' };
      try {
        const out = await handler({ ...ctx, role, log });
        if (audited) audit.run(user.id, user.email, action || `${method} ${path}`, log.targetType, String(log.targetId), strip(log.before), strip(log.after), String(body?.reason || log.reason || '').slice(0, 300), String(ip).slice(0, 64), 1, null, Date.now(), String(ctx.reqId || ''));
        return out;
      } catch (e) {
        if (audited) audit.run(user.id, user.email, action || `${method} ${path}`, log.targetType, String(log.targetId), strip(log.before), null, String(body?.reason || log.reason || '').slice(0, 300), String(ip).slice(0, 64), 0, String(e.message).slice(0, 300), Date.now(), String(ctx.reqId || ''));
        throw e;
      }
    });
  }
  const config = registerAdminConfig({ add, adminRoute, db, HttpError, bad, roleOf, isStaffRole, moduleAccess, effectivePlan, MODULES, ROLES, SETTING_DEFAULTS, SETTING_VALIDATORS, getSetting, clearSettingsCache, hooks });
  registerAdminOps({ add, adminRoute, db, HttpError, bad, hooks, MODULES, getSetting, can, opts });
  const page = (url, def = 25) => {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || def));
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    return { limit, offset };
  };
  const needReason = (body) => { const r = String(body.reason || '').trim(); if (r.length < 3) throw bad('Give a short reason for this change'); return r; };
  const publicUser = (u) => u && ({
    id: u.id, email: u.email, name: u.name, role: roleOf(u), storedRole: u.role, status: u.status, suspendedReason: u.suspended_reason || '',
    planId: u.plan_id, clientId: u.client_id ?? null, createdAt: u.created_at, lastLoginAt: u.last_login_at, google: !!u.google_sub, password: !String(u.pw_hash || '').startsWith('!'),
    bootstrapAdmin: isAdmin(u.email),
  });
  const getUser = (id) => { const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)); if (!u) throw new HttpError(404, 'User not found'); return u; };
  // Admins may act only on accounts ranked below them; nobody edits their own role or status.
  const assertCanManage = (actor, target, { self = false } = {}) => {
    if (!self && actor.id === target.id) throw deny('You cannot change your own account here');
    const a = roleOf(actor), t = roleOf(target);
    if (a !== 'super_admin' && RANK[t] >= RANK[a]) throw deny('You can only manage accounts with a lower role than yours');
    if (isAdmin(target.email) && a !== 'super_admin') throw deny();
  };

  adminRoute('GET', '/api/admin/me', 'overview.read', ({ user, role }) => ({ user: { id: user.id, email: user.email, name: user.name, role }, permissions: PERMISSIONS[role] }));

  adminRoute('GET', '/api/admin/roles', 'users.read', () => ({
    roles: ROLES.map((r) => ({ id: r, permissions: PERMISSIONS[r], description: ROLE_INFO[r] })),
    catalog: PERMISSION_CATALOG,
    allPermissions: ALL_PERMS,
  }), { audited: false });

  adminRoute('GET', '/api/admin/overview', 'overview.read', ({ url }) => {
    const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 30));
    const since = Date.now() - days * 86400_000;
    const sinceDay = new Date(since).toISOString().slice(0, 10);
    const c = (sql, ...a) => db.prepare(sql).get(...a).n;
    const usage = db.prepare('SELECT module, SUM(requests) requests, SUM(errors) errors FROM usage_counters WHERE day >= ? GROUP BY module ORDER BY requests DESC').all(sinceDay);
    const daily = db.prepare('SELECT day, SUM(requests) requests, SUM(errors) errors FROM usage_counters WHERE day >= ? GROUP BY day ORDER BY day').all(sinceDay);
    const alerts = [];
    const gbpFailed = c("SELECT COUNT(*) n FROM google_business_connections WHERE status = 'connection_failed'");
    if (gbpFailed) alerts.push({ level: 'warn', text: `${gbpFailed} Google Business Profile connection${gbpFailed > 1 ? 's' : ''} failing` });
    const ns = getSetting(db, 'notifications');
    const failedAudits = c("SELECT COUNT(*) n FROM audits WHERE status = 'failed' AND created_at >= ?", since);
    if (failedAudits && ns.alertOnFailedAudits) alerts.push({ level: 'warn', text: `${failedAudits} site audit${failedAudits > 1 ? 's' : ''} failed in this period` });
    for (const u of usage) if (u.errors && u.errors / Math.max(1, u.requests) > ns.errorRatePercent / 100) alerts.push({ level: 'bad', text: `${MODULES.find((m) => m.id === u.module)?.label || u.module}: ${u.errors} errors of ${u.requests} requests` });
    if (getSetting(db, 'maintenance').enabled) alerts.push({ level: 'warn', text: 'Maintenance mode is ON: customers cannot use the app' });
    return {
      range: { days, since },
      totals: {
        users: c('SELECT COUNT(*) n FROM users'),
        activeUsers: c("SELECT COUNT(*) n FROM users WHERE status = 'active' AND last_login_at >= ?", since),
        suspendedUsers: c("SELECT COUNT(*) n FROM users WHERE status = 'suspended'"),
        newUsers: c('SELECT COUNT(*) n FROM users WHERE created_at >= ?', since),
        websites: c('SELECT COUNT(*) n FROM projects'),
        usersOnPlans: c('SELECT COUNT(*) n FROM users WHERE plan_id IS NOT NULL'),
        audits: c('SELECT COUNT(*) n FROM audits WHERE created_at >= ?', since),
        trackedKeywords: c('SELECT COUNT(*) n FROM tracked_keywords'),
        requests: usage.reduce((s, u) => s + u.requests, 0),
        errors: usage.reduce((s, u) => s + u.errors, 0),
      },
      platform: {
        inactiveUsers: c("SELECT COUNT(*) n FROM users WHERE status = 'active' AND (last_login_at IS NULL OR last_login_at < ?)", Date.now() - 30 * 86400_000),
        totalAudits: c('SELECT COUNT(*) n FROM audits'),
        keywordSearches: c("SELECT COALESCE(SUM(requests),0) n FROM usage_counters WHERE module IN ('keywords','ai_prompts')"),
        aiChecks: c('SELECT COUNT(*) n FROM ai_checks'),
        apiRequests: c('SELECT COALESCE(SUM(requests),0) n FROM usage_counters'),
        requestsToday: c('SELECT COALESCE(SUM(requests),0) n FROM usage_counters WHERE day = ?', today()),
        websitesDisabled: c('SELECT COUNT(*) n FROM projects WHERE disabled = 1'),
        savedKeywords: c('SELECT COUNT(*) n FROM saved_keywords'),
      },
      quotaToday: db.prepare(`SELECT p.name plan, u.id, u.email, uc.module, uc.requests, p.limits_json FROM usage_counters uc JOIN users u ON u.id = uc.user_id JOIN plans p ON p.id = u.plan_id
        WHERE uc.day = ? ORDER BY uc.requests DESC LIMIT 60`).all(today())
        .map((r) => ({ user: r.email, userId: r.id, plan: r.plan, module: r.module, label: MODULES.find((m) => m.id === r.module)?.label || r.module, used: r.requests, limit: j(r.limits_json, {}).daily?.[r.module] ?? null }))
        .filter((r) => r.limit != null).slice(0, 8),
      billing: { enabled: false, note: 'Billing is not enabled: no payments or revenue are recorded.' },
      clients: { total: c('SELECT COUNT(*) n FROM clients'), suspended: c("SELECT COUNT(*) n FROM clients WHERE status = 'suspended'") },
      // A subscription = an account or client with an active plan assigned.
      activeSubscriptions: c('SELECT COUNT(*) n FROM users u JOIN plans p ON p.id = u.plan_id WHERE p.active = 1') + c('SELECT COUNT(*) n FROM clients cl JOIN plans p ON p.id = cl.plan_id WHERE p.active = 1'),
      planDistribution: [
        ...db.prepare('SELECT p.id, p.name, p.active, (SELECT COUNT(*) FROM users u WHERE u.plan_id = p.id) users, (SELECT COUNT(*) FROM clients cl WHERE cl.plan_id = p.id) clients FROM plans p ORDER BY p.id').all(),
        { id: null, name: 'No plan', active: 1, users: c('SELECT COUNT(*) n FROM users u LEFT JOIN clients cl ON cl.id = u.client_id WHERE u.plan_id IS NULL AND cl.plan_id IS NULL'), clients: c('SELECT COUNT(*) n FROM clients WHERE plan_id IS NULL') },
      ],
      series: {
        users: db.prepare("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') day, COUNT(*) n FROM users WHERE created_at >= ? GROUP BY day ORDER BY day").all(since),
        websites: db.prepare("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') day, COUNT(*) n FROM projects WHERE created_at >= ? GROUP BY day ORDER BY day").all(since),
        usersBefore: c('SELECT COUNT(*) n FROM users WHERE created_at < ?', since),
        websitesBefore: c('SELECT COUNT(*) n FROM projects WHERE created_at < ?', since),
      },
      clientActivity: db.prepare(`SELECT cl.id, cl.name, COALESCE(SUM(uc.requests),0) requests FROM clients cl JOIN users u ON u.client_id = cl.id LEFT JOIN usage_counters uc ON uc.user_id = u.id AND uc.day >= ?
        GROUP BY cl.id ORDER BY requests DESC LIMIT 6`).all(sinceDay),
      usage: usage.map((u) => ({ ...u, label: MODULES.find((m) => m.id === u.module)?.label || u.module })),
      daily,
      recentUsers: db.prepare('SELECT id, email, name, created_at FROM users ORDER BY id DESC LIMIT 8').all(),
      recentActions: db.prepare('SELECT id, admin_email, action, target_type, target_id, ok, created_at FROM admin_audit_log ORDER BY id DESC LIMIT 8').all(),
      alerts,
    };
  });

  // ----- users (clients) -----
  adminRoute('GET', '/api/admin/users', 'users.read', ({ url }) => {
    const { limit, offset } = page(url);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const status = url.searchParams.get('status');
    const sorts = { created: 'u.created_at', email: 'u.email', login: 'u.last_login_at', websites: 'websites' };
    const sort = sorts[url.searchParams.get('sort')] || 'u.created_at';
    const dir = url.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
    const staffOnly = url.searchParams.get('staff') === '1';
    const bootstrap = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    const clientFilter = url.searchParams.get('client');
    const where = `WHERE (lower(u.email) LIKE ? OR lower(u.name) LIKE ?) ${status === 'active' || status === 'suspended' ? 'AND u.status = ?' : ''}
      ${staffOnly ? `AND (u.role != 'user' ${bootstrap.length ? `OR lower(u.email) IN (${bootstrap.map(() => '?').join(',')})` : ''})` : ''}
      ${clientFilter === 'none' ? 'AND u.client_id IS NULL' : Number(clientFilter) ? 'AND u.client_id = ?' : ''}`;
    const args = [q, q, ...(status === 'active' || status === 'suspended' ? [status] : []), ...(staffOnly ? bootstrap : []), ...(Number(clientFilter) ? [Number(clientFilter)] : [])];
    const total = db.prepare(`SELECT COUNT(*) n FROM users u ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) websites, pl.name plan_name, c.name client_name, c.status client_status
      FROM users u LEFT JOIN plans pl ON pl.id = u.plan_id LEFT JOIN clients c ON c.id = u.client_id ${where} ORDER BY ${sort} ${dir} NULLS LAST, u.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { total, users: rows.map((u) => ({ ...publicUser(u), websites: u.websites, planName: u.plan_name, clientName: u.client_name, clientStatus: u.client_status })) };
  });
  adminRoute('GET', '/api/admin/users/:id', 'users.read', ({ params }) => {
    const u = getUser(params.id);
    return {
      user: publicUser(u),
      websites: db.prepare('SELECT id, domain, name, country, created_at FROM projects WHERE user_id = ? ORDER BY id').all(u.id),
      sessions: db.prepare('SELECT rowid id, created_at, expires_at, ip, ua FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY rowid DESC').all(u.id, Date.now()),
      logins: db.prepare('SELECT method, ok, reason, ip, ua, created_at FROM login_events WHERE user_id = ? ORDER BY id DESC LIMIT 25').all(u.id),
      usage: db.prepare('SELECT module, SUM(requests) requests, SUM(errors) errors, MAX(last_ok_at) last_ok_at FROM usage_counters WHERE user_id = ? GROUP BY module ORDER BY requests DESC').all(u.id),
      overrides: db.prepare('SELECT module, enabled FROM user_module_overrides WHERE user_id = ?').all(u.id),
      activity: {
        audits: db.prepare('SELECT COUNT(*) n FROM audits a JOIN projects p ON p.id = a.project_id WHERE p.user_id = ?').get(u.id).n,
        savedKeywords: db.prepare('SELECT COUNT(*) n FROM saved_keywords WHERE user_id = ?').get(u.id).n,
        trackedKeywords: db.prepare('SELECT COUNT(*) n FROM tracked_keywords t JOIN projects p ON p.id = t.project_id WHERE p.user_id = ?').get(u.id).n,
        aiChecks: db.prepare('SELECT COUNT(*) n FROM ai_checks c JOIN ai_prompts a ON a.id = c.prompt_id JOIN projects p ON p.id = a.project_id WHERE p.user_id = ?').get(u.id).n,
        articles: (() => { try { return db.prepare('SELECT COUNT(*) n FROM content_generation_settings WHERE user_id = ?').get(u.id).n; } catch { return 0; } })(),
      },
      recentAudits: db.prepare('SELECT a.id, p.domain, a.status, a.score, a.created_at FROM audits a JOIN projects p ON p.id = a.project_id WHERE p.user_id = ? ORDER BY a.id DESC LIMIT 5').all(u.id),
      modules: MODULES.map((m) => ({ id: m.id, label: m.label, ...moduleAccess(db, u.id, m.id) })),
      client: u.client_id ? db.prepare('SELECT id, name, status FROM clients WHERE id = ?').get(u.client_id) : null,
      plan: (() => { const p = effectivePlan(db, u.id); return p ? { id: p.id, name: p.name, source: p.source } : null; })(),
      history: db.prepare("SELECT action, admin_email, reason, ok, created_at FROM admin_audit_log WHERE target_type = 'user' AND target_id = ? ORDER BY id DESC LIMIT 25").all(String(u.id)),
    };
  });
  const activePlan = (id) => {
    if (id == null || id === '') return null;
    const p = db.prepare('SELECT id, active FROM plans WHERE id = ?').get(Number(id));
    if (!p) throw bad('Unknown plan');
    if (!p.active) throw bad('That plan is switched off. Switch it on in Plans & limits, or choose another plan.');
    return p.id;
  };
  const getClient = (id) => { const c = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(id)); if (!c) throw new HttpError(404, 'Client not found'); return c; };
  // Team-member limit: the client's plan may cap how many accounts belong to it.
  const assertMemberRoom = (clientId, adding = 1) => {
    const c = getClient(clientId);
    if (!c.plan_id) return c;
    const lim = j(db.prepare('SELECT limits_json FROM plans WHERE id = ?').get(c.plan_id)?.limits_json, {}).members;
    if (lim == null) return c;
    const n = db.prepare('SELECT COUNT(*) n FROM users WHERE client_id = ?').get(c.id).n;
    if (n + adding > Number(lim)) throw new HttpError(409, `${c.name}'s plan allows ${lim} team member${Number(lim) === 1 ? '' : 's'}. Remove someone or change the client's plan first.`);
    return c;
  };
  adminRoute('POST', '/api/admin/users', 'users.create', ({ body, log }) => {
    const email = String(body.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'An account with this email already exists');
    const name = String(body.name || '').trim().slice(0, 80);
    const planId = activePlan(body.planId);
    const clientId = body.clientId ? assertMemberRoom(body.clientId).id : null;
    // Either a one-time temporary password (shown once to the admin) or Google sign-in only.
    const temp = body.tempPassword ? randomBytes(9).toString('base64url') : null;
    const pw = temp ? hashPassword(temp) : '!invited:' + randomBytes(8).toString('hex');
    const r = db.prepare('INSERT INTO users (email, name, pw_hash, created_at, plan_id, client_id) VALUES (?,?,?,?,?,?)').run(email, name, pw, Date.now(), planId, clientId);
    log.targetType = 'user'; log.targetId = Number(r.lastInsertRowid); log.after = { email, name, planId, clientId, signIn: temp ? 'temporary password' : 'Google sign-in' };
    return { user: publicUser(getUser(r.lastInsertRowid)), tempPassword: temp };
  }, { action: 'user.create' });
  adminRoute('PATCH', '/api/admin/users/:id', 'users.write', ({ user, params, body, log }) => {
    const t = getUser(params.id);
    assertCanManage(user, t, { self: !('role' in body) && !('status' in body) });
    log.targetType = 'user'; log.targetId = t.id; log.before = { name: t.name, planId: t.plan_id, clientId: t.client_id };
    const name = 'name' in body ? String(body.name || '').trim().slice(0, 80) : t.name;
    let planId = t.plan_id;
    if ('planId' in body && Number(body.planId || 0) !== Number(t.plan_id || 0)) planId = activePlan(body.planId);
    let clientId = t.client_id;
    if ('clientId' in body && Number(body.clientId || 0) !== Number(t.client_id || 0)) clientId = body.clientId ? assertMemberRoom(body.clientId).id : null;
    db.prepare('UPDATE users SET name = ?, plan_id = ?, client_id = ? WHERE id = ?').run(name, planId, clientId, t.id);
    log.after = { name, planId, clientId };
    hooks.onAccountChange?.([t.id]);
    return { user: publicUser(getUser(t.id)) };
  }, { action: 'user.update' });
  adminRoute('POST', '/api/admin/users/:id/role', 'roles.grant', ({ user, params, body, log }) => {
    const t = getUser(params.id);
    if (t.id === user.id) throw deny('You cannot change your own role');
    const role = String(body.role || '');
    if (!ROLES.includes(role)) throw bad('Unknown role');
    if (isAdmin(t.email)) throw bad('This account is a super admin through server settings (ADMIN_EMAILS); change it there.');
    needReason(body);
    log.targetType = 'user'; log.targetId = t.id; log.before = { role: t.role }; log.after = { role };
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, t.id);
    hooks.onAccountChange?.([t.id]);
    return { user: publicUser(getUser(t.id)) };
  }, { action: 'user.role' });
  adminRoute('POST', '/api/admin/users/:id/status', 'users.suspend', ({ user, params, body, log }) => {
    const t = getUser(params.id);
    assertCanManage(user, t);
    const status = body.status === 'suspended' ? 'suspended' : 'active';
    const reason = needReason(body);
    log.targetType = 'user'; log.targetId = t.id; log.before = { status: t.status }; log.after = { status };
    db.prepare('UPDATE users SET status = ?, suspended_reason = ? WHERE id = ?').run(status, status === 'suspended' ? reason : '', t.id);
    if (status === 'suspended') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id); // signed out everywhere at once
    hooks.onAccountChange?.([t.id]);
    return { user: publicUser(getUser(t.id)) };
  }, { action: 'user.status' });
  adminRoute('POST', '/api/admin/users/:id/reset-access', 'users.reset', ({ user, params, body, log }) => {
    const t = getUser(params.id);
    assertCanManage(user, t);
    needReason(body);
    const temp = randomBytes(9).toString('base64url');
    db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(hashPassword(temp), t.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    log.targetType = 'user'; log.targetId = t.id; log.after = { access: 'temporary password issued, sessions revoked' };
    return { tempPassword: temp };
  }, { action: 'user.reset_access' });
  adminRoute('DELETE', '/api/admin/users/:id/sessions/:sid', 'sessions.revoke', ({ user, params, log }) => {
    const t = getUser(params.id);
    if (t.id !== user.id) assertCanManage(user, t);
    const r = db.prepare('DELETE FROM sessions WHERE rowid = ? AND user_id = ?').run(Number(params.sid), t.id);
    if (!r.changes) throw new HttpError(404, 'Session not found');
    log.targetType = 'user'; log.targetId = t.id; log.after = { revokedSession: Number(params.sid) };
    return { ok: true };
  }, { action: 'user.session_revoke' });
  adminRoute('DELETE', '/api/admin/users/:id/sessions', 'sessions.revoke', ({ user, params, log }) => {
    const t = getUser(params.id);
    assertCanManage(user, t);
    const r = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(t.id);
    log.targetType = 'user'; log.targetId = t.id; log.after = { revokedSessions: r.changes };
    return { revoked: r.changes };
  }, { action: 'user.sessions_revoke_all' });
  adminRoute('DELETE', '/api/admin/users/:id', 'users.delete', ({ user, params, url, log }) => {
    const t = getUser(params.id);
    assertCanManage(user, t);
    if (isAdmin(t.email)) throw deny('This account is a super admin through server settings and cannot be deleted here.');
    // Destructive: typed confirmation of the email and a written reason are required.
    if (String(url.searchParams.get('confirm') || '').toLowerCase() !== t.email.toLowerCase()) throw bad(`Type the account email (${t.email}) to confirm deletion`);
    const reason = String(url.searchParams.get('reason') || '').trim();
    if (reason.length < 3) throw bad('Give a short reason for this change');
    const websites = db.prepare('SELECT COUNT(*) n FROM projects WHERE user_id = ?').get(t.id).n;
    log.targetType = 'user'; log.targetId = t.id; log.before = { email: t.email, role: roleOf(t), websites, reason };
    db.prepare('DELETE FROM users WHERE id = ?').run(t.id); // sessions, websites and their data are removed by foreign-key cascade
    return { ok: true, websitesDeleted: websites };
  }, { action: 'user.delete' });
  adminRoute('PUT', '/api/admin/users/:id/modules/:module', 'modules.write', ({ user, params, body, log }) => {
    const t = getUser(params.id);
    if (t.id !== user.id) assertCanManage(user, t);
    if (!MODULE_IDS.has(params.module)) throw new HttpError(404, 'Unknown module');
    const before = db.prepare('SELECT enabled FROM user_module_overrides WHERE user_id = ? AND module = ?').get(t.id, params.module);
    log.targetType = 'user'; log.targetId = t.id; log.before = { module: params.module, override: before ? !!before.enabled : 'default' };
    if (body.enabled == null) db.prepare('DELETE FROM user_module_overrides WHERE user_id = ? AND module = ?').run(t.id, params.module);
    else db.prepare('INSERT INTO user_module_overrides (user_id, module, enabled, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id, module) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at')
      .run(t.id, params.module, body.enabled ? 1 : 0, Date.now());
    log.after = { module: params.module, override: body.enabled == null ? 'default' : !!body.enabled };
    hooks.onAccountChange?.([t.id]);
    return { module: params.module, enabled: moduleEnabledFor(t.id, params.module) };
  }, { action: 'user.module_override' });

  // ----- clients (companies that group user accounts) -----
  const shapeClient = (c) => c && ({
    id: c.id, name: c.name, status: c.status, suspendedReason: c.suspended_reason, planId: c.plan_id, notes: c.notes, createdAt: c.created_at, updatedAt: c.updated_at,
  });
  adminRoute('GET', '/api/admin/clients', 'clients.read', ({ url }) => {
    const { limit, offset } = page(url);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const status = ['active', 'suspended'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : null;
    const where = `WHERE lower(c.name) LIKE ? ${status ? 'AND c.status = ?' : ''}`;
    const args = [q, ...(status ? [status] : [])];
    const total = db.prepare(`SELECT COUNT(*) n FROM clients c ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT c.*, p.name plan_name, (SELECT COUNT(*) FROM users u WHERE u.client_id = c.id) members,
        (SELECT COUNT(*) FROM projects pr JOIN users u ON u.id = pr.user_id WHERE u.client_id = c.id) websites
      FROM clients c LEFT JOIN plans p ON p.id = c.plan_id ${where} ORDER BY c.name COLLATE NOCASE LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { total, clients: rows.map((c) => ({ ...shapeClient(c), planName: c.plan_name, members: c.members, websites: c.websites })) };
  });
  adminRoute('GET', '/api/admin/clients/:id', 'clients.read', ({ params }) => {
    const c = getClient(params.id);
    const members = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) websites FROM users u WHERE u.client_id = ? ORDER BY u.email`).all(c.id);
    const anyMember = members[0]?.id;
    const ov = new Map(db.prepare('SELECT module, enabled FROM client_module_overrides WHERE client_id = ?').all(c.id).map((o) => [o.module, !!o.enabled]));
    const globalOff = new Set(db.prepare('SELECT module FROM module_settings WHERE enabled = 0').all().map((r) => r.module));
    const plan = c.plan_id ? db.prepare('SELECT id, name, limits_json, modules_json FROM plans WHERE id = ?').get(c.plan_id) : null;
    const planModules = j(plan?.modules_json, []);
    return {
      client: { ...shapeClient(c), planName: plan?.name || null, memberLimit: j(plan?.limits_json, {}).members ?? null },
      members: members.map((u) => ({ ...publicUser(u), websites: u.websites })),
      websites: db.prepare(`SELECT p.id, p.domain, p.name, p.disabled, p.created_at, u.email owner_email, u.id user_id,
          (SELECT score FROM audits a WHERE a.project_id = p.id AND a.status = 'done' ORDER BY a.id DESC LIMIT 1) health
        FROM projects p JOIN users u ON u.id = p.user_id WHERE u.client_id = ? ORDER BY p.domain`).all(c.id),
      // What the client gets for each feature before any per-user override.
      modules: MODULES.map((m) => {
        const override = ov.has(m.id) ? ov.get(m.id) : null;
        const enabled = override != null ? override : !globalOff.has(m.id) && !(planModules.length && !planModules.includes(m.id));
        const reason = override != null ? 'client' : globalOff.has(m.id) ? 'global' : planModules.length && !planModules.includes(m.id) ? 'plan' : 'default';
        return { id: m.id, label: m.label, group: m.group, enabled, override, reason };
      }),
      audits: db.prepare(`SELECT a.id, p.domain, a.status, a.score, a.created_at, u.email FROM audits a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id
        WHERE u.client_id = ? ORDER BY a.id DESC LIMIT 15`).all(c.id),
      usage: db.prepare(`SELECT uc.module, SUM(uc.requests) requests, SUM(uc.errors) errors FROM usage_counters uc JOIN users u ON u.id = uc.user_id
        WHERE u.client_id = ? AND uc.day >= ? GROUP BY uc.module ORDER BY requests DESC`).all(c.id, new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10)),
      history: db.prepare("SELECT action, admin_email, reason, ok, created_at FROM admin_audit_log WHERE target_type = 'client' AND target_id = ? ORDER BY id DESC LIMIT 25").all(String(c.id)),
      sampleMember: anyMember || null,
    };
  });
  adminRoute('POST', '/api/admin/clients', 'clients.create', ({ body, log }) => {
    const name = String(body.name || '').trim().slice(0, 120);
    if (name.length < 2) throw bad('Give the client a name');
    if (db.prepare('SELECT 1 FROM clients WHERE lower(name) = lower(?)').get(name)) throw new HttpError(409, 'A client with this name already exists');
    const planId = activePlan(body.planId);
    const now = Date.now();
    const r = db.prepare('INSERT INTO clients (name, plan_id, notes, created_at, updated_at) VALUES (?,?,?,?,?)').run(name, planId, String(body.notes || '').trim().slice(0, 1000), now, now);
    log.targetType = 'client'; log.targetId = Number(r.lastInsertRowid); log.after = { name, planId };
    return { client: shapeClient(getClient(r.lastInsertRowid)) };
  }, { action: 'client.create' });
  adminRoute('PATCH', '/api/admin/clients/:id', 'clients.write', ({ params, body, log }) => {
    const c = getClient(params.id);
    const name = 'name' in body ? String(body.name || '').trim().slice(0, 120) : c.name;
    if (name.length < 2) throw bad('Give the client a name');
    if (db.prepare('SELECT 1 FROM clients WHERE lower(name) = lower(?) AND id != ?').get(name, c.id)) throw new HttpError(409, 'A client with this name already exists');
    let planId = c.plan_id;
    if ('planId' in body && Number(body.planId || 0) !== Number(c.plan_id || 0)) {
      planId = activePlan(body.planId);
      const lim = planId ? j(db.prepare('SELECT limits_json FROM plans WHERE id = ?').get(planId)?.limits_json, {}).members : null;
      const n = db.prepare('SELECT COUNT(*) n FROM users WHERE client_id = ?').get(c.id).n;
      if (lim != null && n > Number(lim)) throw new HttpError(409, `That plan allows ${lim} team member${Number(lim) === 1 ? '' : 's'}, but ${c.name} has ${n}. Remove members first.`);
    }
    const notes = 'notes' in body ? String(body.notes || '').trim().slice(0, 1000) : c.notes;
    log.targetType = 'client'; log.targetId = c.id; log.before = { name: c.name, planId: c.plan_id, notes: c.notes };
    db.prepare('UPDATE clients SET name = ?, plan_id = ?, notes = ?, updated_at = ? WHERE id = ?').run(name, planId, notes, Date.now(), c.id);
    log.after = { name, planId, notes };
    return { client: shapeClient(getClient(c.id)) };
  }, { action: 'client.update' });
  adminRoute('POST', '/api/admin/clients/:id/status', 'clients.suspend', ({ params, body, log }) => {
    const c = getClient(params.id);
    const status = body.status === 'suspended' ? 'suspended' : 'active';
    const reason = needReason(body);
    log.targetType = 'client'; log.targetId = c.id; log.before = { status: c.status }; log.after = { status };
    db.prepare('UPDATE clients SET status = ?, suspended_reason = ?, updated_at = ? WHERE id = ?').run(status, status === 'suspended' ? reason : '', Date.now(), c.id);
    let signedOut = 0;
    if (status === 'suspended') {
      // Members are signed out everywhere at once; staff accounts that happen to be members keep access.
      const ids = db.prepare('SELECT id, email, role FROM users WHERE client_id = ?').all(c.id).filter((u) => !isStaffRole(roleOf(u))).map((u) => u.id);
      for (const id of ids) signedOut += db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id).changes;
      hooks.onAccountChange?.(ids);
    }
    return { client: shapeClient(getClient(c.id)), signedOut };
  }, { action: 'client.status' });
  adminRoute('POST', '/api/admin/clients/:id/members', 'clients.write', ({ user, params, body, log }) => {
    const c = assertMemberRoom(params.id);
    const t = body.userId ? getUser(body.userId) : db.prepare('SELECT * FROM users WHERE email = ?').get(String(body.email || '').trim().toLowerCase());
    if (!t) throw new HttpError(404, 'No account has that email');
    if (t.client_id === c.id) throw new HttpError(409, `${t.email} is already a member of ${c.name}`);
    if (t.id !== user.id) assertCanManage(user, t);
    log.targetType = 'client'; log.targetId = c.id; log.before = { member: t.email, from: t.client_id }; log.after = { member: t.email, to: c.id };
    db.prepare('UPDATE users SET client_id = ? WHERE id = ?').run(c.id, t.id);
    hooks.onAccountChange?.([t.id]);
    return { ok: true };
  }, { action: 'client.member_add' });
  adminRoute('DELETE', '/api/admin/clients/:id/members/:userId', 'clients.write', ({ user, params, log }) => {
    const c = getClient(params.id);
    const t = getUser(params.userId);
    if (t.client_id !== c.id) throw new HttpError(404, 'That account is not a member of this client');
    if (t.id !== user.id) assertCanManage(user, t);
    log.targetType = 'client'; log.targetId = c.id; log.before = { member: t.email }; log.after = { removed: t.email };
    db.prepare('UPDATE users SET client_id = NULL WHERE id = ?').run(t.id);
    hooks.onAccountChange?.([t.id]);
    return { ok: true };
  }, { action: 'client.member_remove' });
  adminRoute('PUT', '/api/admin/clients/:id/modules/:module', 'modules.write', ({ params, body, log }) => {
    const c = getClient(params.id);
    if (!MODULE_IDS.has(params.module)) throw new HttpError(404, 'Unknown module');
    const before = db.prepare('SELECT enabled FROM client_module_overrides WHERE client_id = ? AND module = ?').get(c.id, params.module);
    log.targetType = 'client'; log.targetId = c.id; log.before = { module: params.module, override: before ? !!before.enabled : 'default' };
    if (body.enabled == null) db.prepare('DELETE FROM client_module_overrides WHERE client_id = ? AND module = ?').run(c.id, params.module);
    else db.prepare('INSERT INTO client_module_overrides (client_id, module, enabled, updated_at) VALUES (?,?,?,?) ON CONFLICT(client_id, module) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at')
      .run(c.id, params.module, body.enabled ? 1 : 0, Date.now());
    log.after = { module: params.module, override: body.enabled == null ? 'default' : !!body.enabled };
    hooks.onAccountChange?.(db.prepare('SELECT id FROM users WHERE client_id = ?').all(c.id).map((u) => u.id));
    return { module: params.module, override: body.enabled == null ? null : !!body.enabled };
  }, { action: 'client.module_override' });
  adminRoute('DELETE', '/api/admin/clients/:id', 'clients.delete', ({ params, url, log }) => {
    const c = getClient(params.id);
    if (String(url.searchParams.get('confirm') || '').trim().toLowerCase() !== c.name.toLowerCase()) throw bad(`Type the client name (${c.name}) to confirm`);
    const reason = String(url.searchParams.get('reason') || '').trim();
    if (reason.length < 3) throw bad('Give a short reason for this change');
    const members = db.prepare('SELECT COUNT(*) n FROM users WHERE client_id = ?').get(c.id).n;
    log.targetType = 'client'; log.targetId = c.id; log.before = { name: c.name, members, reason };
    // Deleting a client never deletes accounts or websites: members simply become independent accounts.
    db.prepare('DELETE FROM clients WHERE id = ?').run(c.id);
    return { ok: true, membersDetached: members };
  }, { action: 'client.delete' });

  // ----- websites (projects) -----
  adminRoute('GET', '/api/admin/projects', 'projects.read', ({ url }) => {
    const { limit, offset } = page(url);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const owner = Number(url.searchParams.get('user')) || null;
    const where = `WHERE (lower(p.domain) LIKE ? OR lower(p.name) LIKE ? OR lower(u.email) LIKE ?) ${owner ? 'AND p.user_id = ?' : ''}`;
    const args = [q, q, q, ...(owner ? [owner] : [])];
    const total = db.prepare(`SELECT COUNT(*) n FROM projects p JOIN users u ON u.id = p.user_id ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT p.id, p.domain, p.name, p.country, p.created_at, p.user_id, p.disabled, u.email owner_email,
        (SELECT score FROM audits a WHERE a.project_id = p.id AND a.status = 'done' ORDER BY a.id DESC LIMIT 1) health,
        (SELECT COUNT(*) FROM tracked_keywords t WHERE t.project_id = p.id) keywords
      FROM projects p JOIN users u ON u.id = p.user_id ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { total, projects: rows };
  });
  const getProject = (id) => { const p = db.prepare('SELECT p.*, u.email owner_email FROM projects p JOIN users u ON u.id = p.user_id WHERE p.id = ?').get(Number(id)); if (!p) throw new HttpError(404, 'Website not found'); return p; };
  const has = (sql, id) => { try { return !!db.prepare(sql).get(id); } catch { return false; } };
  adminRoute('GET', '/api/admin/projects/:id', 'projects.read', ({ params }) => {
    const p = getProject(params.id);
    return {
      project: p,
      lastAudit: db.prepare('SELECT id, status, score, pages_crawled, created_at, finished_at FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(p.id) || null,
      integrations: {
        searchConsole: has('SELECT 1 FROM gsc_links WHERE project_id = ?', p.id),
        analytics: has('SELECT 1 FROM ga4_links WHERE project_id = ?', p.id),
        businessProfile: has('SELECT 1 FROM google_business_locations WHERE project_id = ?', p.id),
        github: has('SELECT 1 FROM github_links WHERE project_id = ?', p.id),
        bing: has('SELECT 1 FROM bing_links WHERE project_id = ?', p.id),
        indexnow: has('SELECT 1 FROM indexnow_keys WHERE project_id = ?', p.id),
      },
      counts: {
        audits: db.prepare('SELECT COUNT(*) n FROM audits WHERE project_id = ?').get(p.id).n,
        trackedKeywords: db.prepare('SELECT COUNT(*) n FROM tracked_keywords WHERE project_id = ?').get(p.id).n,
        competitors: db.prepare('SELECT COUNT(*) n FROM competitors WHERE project_id = ?').get(p.id).n,
        aiPrompts: db.prepare('SELECT COUNT(*) n FROM ai_prompts WHERE project_id = ?').get(p.id).n,
      },
      modules: MODULES.map((m) => ({ id: m.id, label: m.label, enabled: moduleEnabledFor(p.user_id, m.id) })),
      seo: (() => {
        const a = db.prepare("SELECT id, score, summary_json, finished_at FROM audits WHERE project_id = ? AND status = 'done' ORDER BY id DESC LIMIT 1").get(p.id);
        const counts = a ? j(a.summary_json, {}).counts || {} : null;
        const keywords = db.prepare(`SELECT t.keyword, t.country, (SELECT position FROM rank_checks r WHERE r.tracked_id = t.id ORDER BY r.id DESC LIMIT 1) position,
          (SELECT checked_at FROM rank_checks r WHERE r.tracked_id = t.id ORDER BY r.id DESC LIMIT 1) checked_at FROM tracked_keywords t WHERE t.project_id = ? ORDER BY t.id DESC LIMIT 8`).all(p.id);
        const ai = db.prepare(`SELECT COUNT(*) checks, COALESCE(SUM(c.mentioned),0) mentioned FROM ai_checks c JOIN ai_prompts a ON a.id = c.prompt_id WHERE a.project_id = ? AND c.model != 'error'`).get(p.id);
        return { auditId: a?.id || null, score: a?.score ?? null, finishedAt: a?.finished_at || null, issueCounts: counts, keywords, aiChecks: ai.checks, aiMentioned: ai.mentioned };
      })(),
      history: db.prepare("SELECT action, admin_email, reason, ok, created_at FROM admin_audit_log WHERE target_type = 'project' AND target_id = ? ORDER BY id DESC LIMIT 25").all(String(p.id)),
    };
  });

  // ----- SEO audit history and settings -----
  adminRoute('GET', '/api/admin/audits', 'projects.read', ({ url }) => {
    const { limit, offset } = page(url);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const status = ['running', 'done', 'failed', 'queued'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : null;
    const where = `WHERE (lower(p.domain) LIKE ? OR lower(u.email) LIKE ?) ${status ? 'AND a.status = ?' : ''}`;
    const args = [q, q, ...(status ? [status] : [])];
    const total = db.prepare(`SELECT COUNT(*) n FROM audits a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id ${where}`).get(...args).n;
    const rows = db.prepare(`SELECT a.id, a.status, a.score, a.pages_crawled, a.max_pages, a.error, a.created_at, a.finished_at, p.id project_id, p.domain, u.id user_id, u.email owner_email
      FROM audits a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const stats = db.prepare("SELECT COUNT(*) total, SUM(status = 'done') done, SUM(status = 'failed') failed, SUM(status = 'running') running, AVG(CASE WHEN status = 'done' THEN score END) avg_score FROM audits").get();
    return { total, audits: rows, stats: { total: stats.total, done: stats.done || 0, failed: stats.failed || 0, running: stats.running || 0, avgScore: stats.avg_score == null ? null : Math.round(stats.avg_score) } };
  });
  adminRoute('GET', '/api/admin/audits/:id', 'projects.read', ({ params }) => {
    const a = db.prepare('SELECT a.*, p.domain, u.email owner_email FROM audits a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = p.user_id WHERE a.id = ?').get(Number(params.id));
    if (!a) throw new HttpError(404, 'Audit not found');
    const sum = j(a.summary_json, {});
    return { audit: { id: a.id, domain: a.domain, owner_email: a.owner_email, status: a.status, score: a.score, pages_crawled: a.pages_crawled, max_pages: a.max_pages, error: a.error, created_at: a.created_at, finished_at: a.finished_at }, counts: sum.counts || null, siteIssues: sum.siteIssues || null };
  });

  // ----- AI visibility -----
  adminRoute('GET', '/api/admin/ai', 'projects.read', () => {
    const eng = getSetting(db, 'ai_engines');
    const since = Date.now() - 30 * 86400_000;
    const per = new Map(db.prepare(`SELECT engine, SUM(model != 'error') checks, SUM(model = 'error') errors, SUM(CASE WHEN model != 'error' THEN mentioned ELSE 0 END) mentioned, MAX(checked_at) last_at
      FROM ai_checks WHERE checked_at >= ? GROUP BY engine`).all(since).map((r) => [r.engine, r]));
    const lastErr = db.prepare("SELECT answer FROM ai_checks WHERE engine = ? AND model = 'error' ORDER BY id DESC LIMIT 1");
    const engines = [['claude', 'Claude', 'ANTHROPIC_API_KEY'], ['chatgpt', 'ChatGPT', 'OPENAI_API_KEY'], ['gemini', 'Gemini', 'GEMINI_API_KEY']].map(([id, label, key]) => {
      const r = per.get(id);
      return { id, label, configured: !!process.env[key], enabled: eng[id] !== false, checks30d: r?.checks || 0, errors30d: r?.errors || 0, mentioned30d: r?.mentioned || 0, lastCheckAt: r?.last_at || null, lastError: r?.errors ? String(lastErr.get(id)?.answer || '').replace(/(sk-|AIza)[\w-]{6,}/g, '[key]').slice(0, 160) : null };
    });
    return {
      engines,
      totals: { prompts: db.prepare('SELECT COUNT(*) n FROM ai_prompts').get().n, checks: db.prepare("SELECT COUNT(*) n FROM ai_checks WHERE model != 'error'").get().n, websites: db.prepare('SELECT COUNT(DISTINCT project_id) n FROM ai_prompts').get().n },
      limits: { dailyByPlan: db.prepare('SELECT name, limits_json FROM plans').all().map((p) => ({ plan: p.name, ai_visibility: j(p.limits_json, {}).daily?.ai_visibility ?? null, ai_prompts: j(p.limits_json, {}).daily?.ai_prompts ?? null })) },
      note: 'Engines available in VSI: Claude, ChatGPT and Gemini. Turning an engine off stops VSI asking it; its API key stays in the server environment.',
    };
  });

  // ----- research and competitor usage -----
  adminRoute('GET', '/api/admin/research', 'projects.read', () => {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const use = db.prepare('SELECT module, SUM(requests) requests, SUM(errors) errors, COUNT(DISTINCT user_id) users FROM usage_counters WHERE day >= ? AND module IN (?,?,?,?,?) GROUP BY module')
      .all(since, 'keywords', 'rank', 'competitors', 'backlinks', 'content');
    const top = db.prepare(`SELECT u.email, u.id, SUM(uc.requests) requests FROM usage_counters uc JOIN users u ON u.id = uc.user_id WHERE uc.day >= ? AND uc.module IN ('keywords','rank','competitors','backlinks','content') GROUP BY u.id ORDER BY requests DESC LIMIT 8`).all(since);
    const c = (sql) => db.prepare(sql).get().n;
    return {
      usage30d: use.map((u) => ({ ...u, label: MODULES.find((m) => m.id === u.module)?.label || u.module })),
      topUsers: top,
      totals: { savedKeywords: c('SELECT COUNT(*) n FROM saved_keywords'), trackedKeywords: c('SELECT COUNT(*) n FROM tracked_keywords'), competitors: c('SELECT COUNT(*) n FROM competitors'), articles: (() => { try { return c('SELECT COUNT(*) n FROM content_generation_settings'); } catch { return 0; } })() },
      limits: getSetting(db, 'research_limits'),
    };
  });
  adminRoute('POST', '/api/admin/projects', 'projects.write', ({ body, log }) => {
    const owner = getUser(body.userId);
    const domain = normalizeDomain(body.domain);
    if (!domain) throw bad('Enter a valid domain, for example example.com');
    if (db.prepare('SELECT 1 FROM projects WHERE user_id = ? AND domain = ?').get(owner.id, domain)) throw new HttpError(409, 'This client already has that website');
    const lim = planLimits(owner.id);
    if (lim?.projects != null && db.prepare('SELECT COUNT(*) n FROM projects WHERE user_id = ?').get(owner.id).n >= Number(lim.projects)) throw new HttpError(409, `Their plan allows ${lim.projects} website${Number(lim.projects) === 1 ? '' : 's'}. Change the plan first.`);
    const country = COUNTRIES.includes(body.country) ? body.country : 'us';
    const name = String(body.name || '').trim().slice(0, 80) || domain;
    const r = db.prepare('INSERT INTO projects (user_id, domain, name, country, created_at) VALUES (?,?,?,?,?)').run(owner.id, domain, name, country, Date.now());
    log.targetType = 'project'; log.targetId = Number(r.lastInsertRowid); log.after = { domain, owner: owner.email, name, country };
    return { project: getProject(r.lastInsertRowid) };
  }, { action: 'project.create' });
  adminRoute('PATCH', '/api/admin/projects/:id', 'projects.write', ({ params, body, log }) => {
    const p = getProject(params.id);
    log.targetType = 'project'; log.targetId = p.id; log.before = { name: p.name, country: p.country, userId: p.user_id };
    const name = 'name' in body ? String(body.name || '').trim().slice(0, 80) || p.domain : p.name;
    const country = 'country' in body ? String(body.country || '').toLowerCase().slice(0, 2) || p.country : p.country;
    let userId = p.user_id;
    if ('userId' in body && Number(body.userId) !== p.user_id) {
      needReason(body);
      userId = getUser(body.userId).id;
      if (db.prepare('SELECT 1 FROM projects WHERE user_id = ? AND domain = ?').get(userId, p.domain)) throw new HttpError(409, 'That account already has this website');
    }
    let disabled = p.disabled, why = p.disabled_reason;
    if ('disabled' in body && !!body.disabled !== !!p.disabled) {
      const r = needReason(body);
      disabled = body.disabled ? 1 : 0; why = disabled ? r : '';
    }
    db.prepare('UPDATE projects SET name = ?, country = ?, user_id = ?, disabled = ?, disabled_reason = ? WHERE id = ?').run(name, country, userId, disabled, why, p.id);
    log.before = { ...log.before, disabled: !!p.disabled };
    log.after = { name, country, userId, disabled: !!disabled };
    return { project: getProject(p.id) };
  }, { action: 'project.update' });
  adminRoute('DELETE', '/api/admin/projects/:id', 'projects.delete', ({ params, url, log }) => {
    const p = getProject(params.id);
    // Destructive: the caller must repeat the domain (typed confirmation) and give a reason.
    if (url.searchParams.get('confirm') !== p.domain) throw bad(`Type the domain (${p.domain}) to confirm deletion`);
    const reason = String(url.searchParams.get('reason') || '').trim();
    if (reason.length < 3) throw bad('Give a short reason for this change');
    log.targetType = 'project'; log.targetId = p.id; log.before = { domain: p.domain, owner: p.owner_email, reason };
    db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
    return { ok: true };
  }, { action: 'project.delete' });

  // ----- modules -----
  const envOk = (spec) => spec.split('|').some((k) => !!process.env[k]);
  adminRoute('GET', '/api/admin/modules', 'modules.read', () => {
    const settings = new Map(db.prepare('SELECT * FROM module_settings').all().map((r) => [r.module, r]));
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    const usage = new Map(db.prepare(`SELECT module, SUM(requests) requests, SUM(errors) errors, MAX(last_ok_at) last_ok_at, MAX(last_error_at) last_error_at
      FROM usage_counters WHERE day >= ? GROUP BY module`).all(since).map((r) => [r.module, r]));
    const overrides = new Map(db.prepare('SELECT module, SUM(enabled = 0) off, SUM(enabled = 1) on_ FROM user_module_overrides GROUP BY module').all().map((r) => [r.module, r]));
    const lastErr = db.prepare('SELECT last_error FROM usage_counters WHERE module = ? AND last_error IS NOT NULL ORDER BY last_error_at DESC LIMIT 1');
    return {
      modules: MODULES.map((m) => {
        const s = settings.get(m.id), u = usage.get(m.id), o = overrides.get(m.id);
        const missing = (m.env || []).filter((e) => !envOk(e));
        return {
          id: m.id, label: m.label, group: m.group, deps: m.deps || [], enabled: s ? !!s.enabled : true,
          config: j(s?.config_json, {}), updatedAt: s?.updated_at || null,
          availability: missing.length ? { ok: false, missing: missing.map((e) => e.split('|').join(' or ')) } : { ok: true, missing: [] },
          usage7d: { requests: u?.requests || 0, errors: u?.errors || 0, lastOkAt: u?.last_ok_at || null, lastErrorAt: u?.last_error_at || null, lastError: u?.errors ? lastErr.get(m.id)?.last_error || null : null },
          overrides: { off: o?.off || 0, on: o?.on_ || 0 },
        };
      }),
    };
  });
  adminRoute('PUT', '/api/admin/modules/:module', 'modules.write', ({ user, params, body, log }) => {
    if (!MODULE_IDS.has(params.module)) throw new HttpError(404, 'Unknown module');
    const before = db.prepare('SELECT * FROM module_settings WHERE module = ?').get(params.module);
    const enabled = 'enabled' in body ? !!body.enabled : (before ? !!before.enabled : true);
    if (!enabled) needReason(body);
    const config = 'config' in body && body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? body.config : j(before?.config_json, {});
    log.targetType = 'module'; log.targetId = params.module; log.before = { enabled: before ? !!before.enabled : true, config: j(before?.config_json, {}) }; log.after = { enabled, config };
    db.prepare('UPDATE module_settings SET config_json = ? WHERE module = ?').run(JSON.stringify(config).slice(0, 4000), params.module);
    // The on/off switch is a published, versioned change: it shows in history and can be undone.
    const wasOn = !before || !!before.enabled;
    let version = null, impactOut = null;
    if (wasOn !== enabled) {
      const out = hooks.publishChange('modules', (d) => { d.off = enabled ? d.off.filter((m) => m !== params.module) : [...d.off, params.module]; }, user, `${enabled ? 'Turned on' : 'Turned off'} ${MODULES.find((m) => m.id === params.module).label}${body.reason ? `: ${body.reason}` : ''}`);
      version = out.version; impactOut = out.impact;
    } else if (!before) {
      db.prepare("INSERT OR IGNORE INTO module_settings (module, enabled, config_json, updated_by, updated_at) VALUES (?,1,?,?,?)").run(params.module, JSON.stringify(config).slice(0, 4000), user.id, Date.now());
    }
    return { module: params.module, enabled, version, impact: impactOut };
  }, { action: 'module.update' });

  // ----- plans -----
  const cleanPlan = (body, existing = {}) => {
    const name = String(body.name ?? existing.name ?? '').trim().slice(0, 60);
    if (!name) throw bad('Give the plan a name');
    const limits = body.limits && typeof body.limits === 'object' ? body.limits : j(existing.limits_json, {});
    const out = {};
    const lim = (key, label, max) => {
      if (limits[key] == null || limits[key] === '') return;
      const n = Math.round(Number(limits[key]));
      if (!(n >= 0 && n <= max)) throw bad(`${label} must be between 0 and ${max}`);
      out[key] = n;
    };
    lim('projects', 'Website limit', 10000);
    lim('members', 'Team member limit', 10000);
    lim('trackedKeywords', 'Tracked keywords per website', 1000);
    lim('requestsPerDay', 'Actions per day', 10_000_000);
    out.daily = {};
    for (const [k, v] of Object.entries(limits.daily || {})) {
      if (!MODULE_IDS.has(k)) throw bad(`Unknown module in limits: ${k}`);
      if (v === '' || v == null) continue;
      const n = Math.round(Number(v)); if (!(n >= 0 && n <= 1_000_000)) throw bad(`Daily limit for ${k} must be 0–1000000`);
      out.daily[k] = n;
    }
    const modules = Array.isArray(body.modules) ? body.modules.filter((m) => MODULE_IDS.has(m)) : j(existing.modules_json, []);
    const active = 'active' in body ? !!body.active : existing.active == null ? true : !!existing.active;
    return { name, description: String(body.description ?? existing.description ?? '').trim().slice(0, 300), limits: out, modules, active };
  };
  const shapePlan = (p) => ({ id: p.id, name: p.name, description: p.description, active: p.active == null ? true : !!p.active, limits: j(p.limits_json, {}), modules: j(p.modules_json, []),
    users: db.prepare('SELECT COUNT(*) n FROM users WHERE plan_id = ?').get(p.id).n, clients: db.prepare('SELECT COUNT(*) n FROM clients WHERE plan_id = ?').get(p.id).n, updatedAt: p.updated_at });
  adminRoute('GET', '/api/admin/plans', 'plans.read', () => ({
    plans: db.prepare('SELECT * FROM plans ORDER BY id').all().map(shapePlan),
    defaultPlanId: getSetting(db, 'default_plan_id').id,
    modules: MODULES.map((m) => ({ id: m.id, label: m.label, group: m.group })),
  }));
  adminRoute('POST', '/api/admin/plans', 'plans.write', ({ body, log }) => {
    const p = cleanPlan(body);
    if (db.prepare('SELECT 1 FROM plans WHERE name = ?').get(p.name)) throw new HttpError(409, 'A plan with this name already exists');
    const now = Date.now();
    const r = db.prepare('INSERT INTO plans (name, description, limits_json, modules_json, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?)').run(p.name, p.description, JSON.stringify(p.limits), JSON.stringify(p.modules), p.active ? 1 : 0, now, now);
    log.targetType = 'plan'; log.targetId = Number(r.lastInsertRowid); log.after = p;
    return { plan: shapePlan(db.prepare('SELECT * FROM plans WHERE id = ?').get(r.lastInsertRowid)) };
  }, { action: 'plan.create' });
  adminRoute('PUT', '/api/admin/plans/:id', 'plans.write', ({ params, body, log }) => {
    const ex = db.prepare('SELECT * FROM plans WHERE id = ?').get(Number(params.id));
    if (!ex) throw new HttpError(404, 'Plan not found');
    const p = cleanPlan(body, ex);
    if (db.prepare('SELECT 1 FROM plans WHERE name = ? AND id != ?').get(p.name, ex.id)) throw new HttpError(409, 'A plan with this name already exists');
    log.targetType = 'plan'; log.targetId = ex.id; log.before = shapePlan(ex); log.after = p;
    db.prepare('UPDATE plans SET name = ?, description = ?, limits_json = ?, modules_json = ?, active = ?, updated_at = ? WHERE id = ?').run(p.name, p.description, JSON.stringify(p.limits), JSON.stringify(p.modules), p.active ? 1 : 0, Date.now(), ex.id);
    return { plan: shapePlan(db.prepare('SELECT * FROM plans WHERE id = ?').get(ex.id)) };
  }, { action: 'plan.update' });
  adminRoute('GET', '/api/admin/plans/:id/history', 'plans.read', ({ params }) => {
    const id = Number(params.id);
    const rows = db.prepare(`SELECT id, action, admin_email, target_type, target_id, before_json, after_json, reason, ok, created_at FROM admin_audit_log
      WHERE ok = 1 AND ((target_type = 'plan' AND target_id = ?) OR (action IN ('user.update','user.create','client.update','client.create') AND (after_json LIKE ? OR before_json LIKE ?)))
      ORDER BY id DESC LIMIT 50`).all(String(id), `%"planId":${id}%`, `%"planId":${id}%`);
    return { history: rows.map((e) => ({ ...e, before: j(e.before_json, null), after: j(e.after_json, null), before_json: undefined, after_json: undefined })) };
  }, { audited: false });
  adminRoute('DELETE', '/api/admin/plans/:id', 'plans.write', ({ params, log }) => {
    const ex = db.prepare('SELECT * FROM plans WHERE id = ?').get(Number(params.id));
    if (!ex) throw new HttpError(404, 'Plan not found');
    const n = db.prepare('SELECT COUNT(*) n FROM users WHERE plan_id = ?').get(ex.id).n + db.prepare('SELECT COUNT(*) n FROM clients WHERE plan_id = ?').get(ex.id).n;
    if (n) throw new HttpError(409, `${n} account${n > 1 ? 's or clients are' : ' or client is'} on this plan. Move them to another plan first, or switch the plan off instead.`);
    if (getSetting(db, 'default_plan_id').id === ex.id) throw new HttpError(409, 'This is the default plan for new accounts. Choose another default first.');
    log.targetType = 'plan'; log.targetId = ex.id; log.before = shapePlan(ex);
    db.prepare('DELETE FROM plans WHERE id = ?').run(ex.id);
    return { ok: true };
  }, { action: 'plan.delete' });

  // ----- platform settings (incl. content defaults, maintenance, sign-up) -----
  adminRoute('GET', '/api/admin/settings', 'settings.read', () => ({
    settings: Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((k) => [k, getSetting(db, k)])),
  }));
  adminRoute('PUT', '/api/admin/settings/:key', 'settings.write', ({ user, params, body, log }) => {
    const v = SETTING_VALIDATORS[params.key];
    if (!v) throw new HttpError(404, 'Unknown setting');
    let value;
    try { value = v(body.value && typeof body.value === 'object' ? body.value : {}); } catch (e) { throw bad(e.message); }
    if (params.key === 'default_plan_id' && value.id && !db.prepare('SELECT 1 FROM plans WHERE id = ?').get(value.id)) throw bad('Unknown plan');
    if (params.key === 'maintenance' && value.enabled) needReason(body);
    log.targetType = 'setting'; log.targetId = params.key; log.before = getSetting(db, params.key); log.after = value;
    const out = hooks.publishChange('settings', (d) => { d[params.key] = value; }, user, `Changed ${params.key}${body.reason ? `: ${body.reason}` : ''}`);
    return { key: params.key, value, version: out.version };
  }, { action: 'setting.update' });

  // ----- notifications -----
  adminRoute('GET', '/api/admin/notifications', 'notifications.read', ({ url }) => {
    const { limit, offset } = page(url);
    return {
      total: db.prepare('SELECT COUNT(*) n FROM notifications').get().n,
      notifications: db.prepare(`SELECT n.*, u.email target_email, (SELECT COUNT(*) FROM notification_reads r WHERE r.notification_id = n.id) reads
        FROM notifications n LEFT JOIN users u ON u.id = n.target_user_id ORDER BY n.id DESC LIMIT ? OFFSET ?`).all(limit, offset),
    };
  });
  adminRoute('POST', '/api/admin/notifications', 'notifications.write', ({ user, body, log }) => {
    const title = String(body.title || '').trim().slice(0, 120);
    if (title.length < 3) throw bad('Give the announcement a title');
    const level = ['info', 'warn', 'success'].includes(body.level) ? body.level : 'info';
    const target = body.targetUserId ? getUser(body.targetUserId).id : null;
    const expires = body.expiresInDays ? Date.now() + Math.max(1, Math.min(365, Number(body.expiresInDays))) * 86400_000 : null;
    const r = db.prepare('INSERT INTO notifications (title, body, level, target_user_id, created_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?)')
      .run(title, String(body.body || '').trim().slice(0, 1000), level, target, user.id, Date.now(), expires);
    log.targetType = 'notification'; log.targetId = Number(r.lastInsertRowid); log.after = { title, level, target, expires };
    return { id: Number(r.lastInsertRowid) };
  }, { action: 'notification.create' });
  adminRoute('DELETE', '/api/admin/notifications/:id', 'notifications.write', ({ params, log }) => {
    const n = db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(params.id));
    if (!n) throw new HttpError(404, 'Notification not found');
    log.targetType = 'notification'; log.targetId = n.id; log.before = { title: n.title };
    db.prepare('DELETE FROM notifications WHERE id = ?').run(n.id);
    return { ok: true };
  }, { action: 'notification.delete' });

  // ----- audit log (read only; there is deliberately no write/edit/delete route) -----
  adminRoute('GET', '/api/admin/audit-log', 'audit.read', ({ url }) => {
    const { limit, offset } = page(url, 50);
    const q = `%${String(url.searchParams.get('q') || '').trim().toLowerCase()}%`;
    const result = url.searchParams.get('result');
    const adminEmail = String(url.searchParams.get('admin') || '').trim().toLowerCase();
    const days = Number(url.searchParams.get('days')) || 0;
    const where = `WHERE (lower(action) LIKE ? OR lower(admin_email) LIKE ? OR lower(target_type || ':' || target_id) LIKE ?)
      ${result === 'ok' ? 'AND ok = 1' : result === 'refused' ? 'AND ok = 0' : ''} ${days ? `AND created_at >= ${Date.now() - days * 86400_000}` : ''} ${adminEmail ? 'AND lower(admin_email) = ?' : ''}`;
    const args = [q, q, q, ...(adminEmail ? [adminEmail] : [])];
    return {
      total: db.prepare(`SELECT COUNT(*) n FROM admin_audit_log ${where}`).get(...args).n,
      admins: db.prepare('SELECT DISTINCT admin_email FROM admin_audit_log ORDER BY admin_email').all().map((r) => r.admin_email),
      entries: db.prepare(`SELECT * FROM admin_audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset)
        .map((e) => ({ ...e, before: j(e.before_json, null), after: j(e.after_json, null), before_json: undefined, after_json: undefined })),
    };
  }, { audited: false });

  // ----- health: real checks only -----
  let version = null;
  try { version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { /* unknown */ }
  adminRoute('GET', '/api/admin/health', 'health.read', () => {
    const t0 = performance.now();
    let dbOk = true, dbErr = null;
    try { db.prepare('SELECT 1').get(); } catch (e) { dbOk = false; dbErr = e.message; }
    const dbMs = Math.round((performance.now() - t0) * 100) / 100;
    const d = today();
    const mem = process.memoryUsage();
    const errs = db.prepare('SELECT module, SUM(requests) requests, SUM(errors) errors, MAX(last_error) last_error, MAX(last_error_at) last_error_at FROM usage_counters WHERE day = ? GROUP BY module HAVING SUM(errors) > 0 ORDER BY errors DESC').all(d);
    const running = db.prepare("SELECT COUNT(*) n FROM audits WHERE status IN ('queued','running')").get().n;
    const agentRunning = (() => { try { return db.prepare("SELECT COUNT(*) n FROM agent_runs WHERE status = 'running'").get().n; } catch { return 0; } })();
    return {
      server: { ok: true, version, commit: process.env.SOURCE_COMMIT || process.env.GIT_SHA || null, node: process.version, uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(mem.rss / 1048576) },
      database: { ok: dbOk, error: dbErr, pingMs: dbMs, users: db.prepare('SELECT COUNT(*) n FROM users').get().n },
      jobs: { auditsRunning: running, agentRunsRunning: agentRunning, rankScheduler: process.env.RANK_SCHEDULER === 'off' ? 'off' : 'on' },
      errorsToday: errs.map((e) => ({ ...e, label: MODULES.find((m) => m.id === e.module)?.label || e.module })),
      failedAuditsToday: db.prepare("SELECT COUNT(*) n FROM audits WHERE status = 'failed' AND created_at >= ?").get(Date.parse(d)).n,
      // One plain status per part of the system: healthy, warning, error, offline or pending.
      components: (() => {
        const stuck = db.prepare("SELECT COUNT(*) n FROM audits WHERE status IN ('queued','running') AND created_at < ?").get(Date.now() - 30 * 60_000).n;
        const reqs = db.prepare('SELECT COALESCE(SUM(requests),0) r, COALESCE(SUM(errors),0) e FROM usage_counters WHERE day = ?').get(d);
        const rate = reqs.r ? reqs.e / reqs.r : 0;
        const failedTests = db.prepare('SELECT integration, message FROM integration_tests WHERE ok = 0').all();
        const versions = hooks.configVersions ? hooks.configVersions() : {};
        return [
          { id: 'server', label: 'VSI server', status: 'healthy', detail: `Running for ${Math.round(process.uptime() / 60)} minutes.` },
          { id: 'database', label: 'Database', status: dbOk ? (dbMs > 200 ? 'warning' : 'healthy') : 'error', detail: dbOk ? `Answers in ${dbMs} ms.` : `Not answering: ${dbErr}` },
          { id: 'jobs', label: 'Background jobs', status: stuck ? 'warning' : 'healthy', detail: stuck ? `${stuck} audit${stuck === 1 ? ' has' : 's have'} been running for over 30 minutes.` : `${running} audit${running === 1 ? '' : 's'} and ${agentRunning} agent task${agentRunning === 1 ? '' : 's'} running.` },
          { id: 'requests', label: 'Feature requests', status: !reqs.r ? 'pending' : rate > 0.2 ? 'error' : rate > 0.05 ? 'warning' : 'healthy', detail: reqs.r ? `${reqs.e} of ${reqs.r} failed today.` : 'No requests yet today.' },
          { id: 'integrations', label: 'Integrations', status: failedTests.length ? 'error' : 'healthy', detail: failedTests.length ? `Last test failed: ${failedTests.map((t) => t.integration).join(', ')}.` : 'No failed connection tests.' },
          { id: 'sync', label: 'Live sync to VSI', status: 'healthy', detail: `Sidebar v${versions.nav || 0}, features v${versions.modules || 0}, settings v${versions.settings || 0}. ${hooks.streamCount ? hooks.streamCount() : 0} browser tab${(hooks.streamCount ? hooks.streamCount() : 0) === 1 ? '' : 's'} receiving live updates.` },
        ];
      })(),
      checkedAt: Date.now(),
    };
  });

  return { guard, record, loginAllowed, logLogin, roleOf, moduleEnabledFor, signupAllowed, sessionTtl, minPassword };
}

export const _test = { shaHex };
