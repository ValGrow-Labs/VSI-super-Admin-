# VSI Super Admin Control Center

The admin console for ValGrow Search Intelligence (VSI). From it, staff manage:
- client companies and their user accounts
- websites
- the menu customers see in VSI
- which features are on, globally or per client or user
- plans and limits
- integrations and API keys
- platform settings
- announcements

They can also monitor every job VSI runs, the audit log and system health.

Every change is checked, saved, versioned where it affects customers, audited, and pushed live to open VSI tabs.

- [docs/SYNC.md](docs/SYNC.md) – how changes reach VSI, and what was verified
- [docs/PERMISSIONS.md](docs/PERMISSIONS.md) – roles and the permission matrix
- [docs/API.md](docs/API.md) – every API route
- [DESIGN.md](DESIGN.md) – design notes

## This repo never changes your VSI repo

For the Super Admin to really control VSI, VSI itself has to enforce the rules. That is server-side code inside VSI, and it is kept **here**, in `vsi-admin-layer/`:

| Path | Contents |
|---|---|
| `files/server/admin.js` | Roles, clients, plans, enforcement, admin API |
| `files/server/admin-config.js` | Versioned config, sidebar, live push |
| `files/server/admin-ops.js` | Integrations, API keys, jobs, backups, search |
| `files/server/test/admin.test.js` | Tests |
| `vsi-integration.patch` | Small edits to existing VSI files, against the commit in `BASE_COMMIT` |

**Development:** runs against a throwaway copy of VSI with its own database (`.sandbox/`, not committed). **Your VSI:** gets the layer only when you apply it.

## Run locally

```sh
cp .env.example .env      # set ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD
npm run dev
```

| What | URL |
|---|---|
| Sandbox VSI (a copy of VSI with the layer) | http://localhost:3200/app/ |
| Super Admin | http://localhost:3100 |

Sign in to the Super Admin with the seed email and password from `.env`. That account is a super admin in the sandbox.

To see live sync, keep a customer's VSI tab open next to the console:
1. Sign up a test customer at http://localhost:3200/app/.
2. In the console, publish a sidebar change or switch a module off.

The customer's sidebar changes without a reload.

## Apply to your real VSI (when you are ready)

1. In your VSI checkout, create a new branch. `server/` and `app/` must have no uncommitted changes.
2. Run `npm run layer:apply -- ../vsi-valgrow-search`. It copies the new files and applies the patch, and refuses if the layer is already there.
3. Review with `git diff`, run VSI's `npm test` (it includes the layer's tests), then commit.
4. Back up VSI's database. The first start runs **additive** migrations only: new tables and new columns. No data is changed or removed.
5. Set `ADMIN_EMAILS=you@example.com` in VSI's environment, then restart VSI. These accounts are super admins.
6. Deploy this app (below) with `VSI_URL` pointing at VSI.

If VSI has moved on since `BASE_COMMIT` and the patch no longer applies:
1. Point `VSI_SOURCE_DIR` at the new VSI and update `vsi-admin-layer/BASE_COMMIT`.
2. Run `npm run layer:sandbox` and resolve the conflicts in `.sandbox/vsi`.
3. Run `npm run layer:export`.

## Tests

```sh
npm test            # gateway end-to-end against real VSI code, incl. the critical scenario (test/critical.test.js)
                    # and menu/scroll/navigation checks (test/routes.test.js). Its browser tests need Playwright:
                    #   PLAYWRIGHT_DIR=<folder with node_modules/playwright-core>  (browser: PW_CHANNEL, default msedge)
                    # Without it they are skipped and the rest still run.
npm run layer:test  # VSI's full test suite inside the sandbox, incl. the admin layer's tests
npm run check       # syntax check of every file (plain Node ESM: no TypeScript or build step exists)
```

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `VSI_URL` | Super Admin | VSI server to control |
| `PORT` | Super Admin | Port (default 3100) |
| `ADMIN_EMAILS` | VSI | Super admin emails (cannot be removed from the console) |
| `VSI_SOURCE_DIR`, `SANDBOX_VSI_PORT` | dev only | VSI checkout to clone (read-only) and the sandbox port |
| `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD` | dev only | Admin account created in the sandbox database |

**API keys:**
- They stay in VSI's environment. A super admin can also replace one from the console.
- A replaced key is stored encrypted, used at once, and never shown again; only its last four characters appear.
- No secret is ever sent to the browser.

## Deploy

1. Apply the layer to VSI (see above) and deploy VSI first. Back up VSI's data volume before the first deploy with the layer.
2. In VSI's environment set `ADMIN_EMAILS` (comma separated) to the accounts that become super admins, and sign in to VSI once with that email so the account exists.
3. Deploy this app as its own service. With Docker (for example Coolify, Build Pack = Dockerfile, port 3100):
   - `VSI_URL` is required, for example `https://vsi.valgrowlabs.com`. The app refuses to start in production without it.
   - `PORT` is optional (default 3100). Health check: `GET /healthz` returns `ok`.
   - Without Docker: `npm start` with the same variables. Nothing else is needed: no database, no dependencies.
4. Serve it over HTTPS on its own address, for example `admin.valgrowlabs.com`. The session cookie becomes `Secure` behind a proxy that sends `x-forwarded-proto: https`.
5. Restrict who can reach it: VPN, IP allow-list, or an admin subdomain.

Static files are requested as `name?v=<hash>` and the page is always revalidated, so a CDN that overrides `Cache-Control` (Cloudflare's Browser Cache TTL) cannot keep showing the previous console after a deploy. The page's content security policy allows exactly one inline script, the import map that does this, by its hash.

Admin sessions live in this process's memory. A restart signs admins out; customers are not affected.

## Rollback

- **This app:** stop it. VSI is unaffected.
- **VSI:** redeploy the previous build. The added tables and columns are ignored by older code. To return to exactly the earlier data, restore the database backup.
- **A single change:** restore an earlier version from the history on the Sidebar, Modules or Settings page.

## Sections

| Section | What it does |
|---|---|
| Dashboard | Users (total, active, suspended), clients, websites, active subscriptions, audits, requests and failures, active integrations, system health. User and website growth, API usage, module usage, plan distribution and client activity charts, each with its numbers in a table. Alerts, recent activity, quick actions, date range. |
| Clients | Company records that group accounts. A client can have: a plan, members (with a team limit), websites, and feature overrides. It can be suspended (all members signed out), and its audits and history are shown. Deleting a client keeps its accounts. |
| Users | Every account. Change client, plan, role or per-user features. Suspend, reset access, sign out sessions, delete with safeguards. Sign-in history and usage. |
| Websites | Add a website for a user, rename, move, switch off or on, delete. SEO data and connections. |
| Roles & permissions | Six roles with plain descriptions, the permission matrix, role changes (Super Admin only). |
| Sidebar menu | Visual editor for VSI's menu: groups, items, labels, descriptions, icons and order (drag and drop or arrows). Move items between groups, hide them, add web links, and limit who sees them by role, client or plan. Live preview, draft, impact review, publish, version history and restore. |
| Modules | Every VSI feature with its readiness, plan coverage, usage and errors. Switching one shows who loses access before publishing, and can be undone. |
| Plugins | VSI's built-in plugins (Google, Bing, IndexNow, GitHub): description, readiness, usage, errors, client exceptions, on/off. |
| Plans & limits | Active or off; limits on websites, team members, keywords per site and actions per day; features included with per-feature daily limits; default plan; history. |
| Integrations | Health, setup, connections, usage and last error for each service. On/off switches, connection tests, write-only API key replacement. |
| Jobs & activity | Audits, agent tasks, GitHub fixes, AI checks, rank checks and site checks, each with who started it, its status and how long it took. Failed audits can be run again as a new run. Audit page cap. |
| AI visibility, Research & content | Engine switches and usage, keyword limit, usage by tool. |
| Notifications, Content defaults | Announcements to everyone or one user; default article settings. |
| Settings | General, Branding (logo and favicon), Security & sign-in (session days, password length), Registration (open or closed, allowed domains), Notifications, Maintenance (with impact warning), Backups (Super Admin), Change history with restore. |
| Audit log | Every admin action and refused attempt, filterable by admin, result and period. Shows before and after, the reason and the request id. Read-only. |
| System health | Healthy, Warning, Error, Offline or Pending for the server, database, jobs, requests, integrations and live sync, with explanations. |

## Known limitations

- **No payments.** Billing is not built in VSI, so plans control features and limits only, and revenue shows "not enabled".
- **No email sending.** VSI has none, so alerts appear on the dashboard and as announcements.
- **English only.** VSI is in English only.
- **No Perplexity.** VSI's AI checks support Claude, ChatGPT and Gemini only.
- **Google sign-in connections can't be tested from the console.** A real user has to sign in to test one.
- **External quotas aren't shown.** VSI does not report a provider's own remaining quota, except SerpApi and DataForSEO, which return it on a connection test.
- **Sidebar icons** are limited to VSI's own icon set. New menu items can only open existing VSI pages or https links; nothing can run code.
- **Usage counting** starts when the layer is deployed. Earlier activity is not backfilled.
