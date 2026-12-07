# VSI Super Admin Control Center

The admin console for ValGrow Search Intelligence (VSI). Platform staff use it to manage:
- client accounts and their websites
- staff roles
- which product features (modules) are switched on
- plans and their limits
- platform settings and content defaults
- announcements to clients

It also shows SEO audit history, AI visibility, research usage, integration status, the audit log and system health.

## This repo never changes your VSI repo

For the Super Admin to really control VSI, VSI itself must enforce the rules (module switches, suspension, plan limits, roles). That is a small server-side change inside VSI. It is kept **here**, in `vsi-admin-layer/`, as:
- `files/` – new VSI files (`server/admin.js` and its tests)
- `vsi-integration.patch` – edits to existing VSI files, made against the VSI commit in `BASE_COMMIT`

**Nothing is applied to your VSI checkout automatically.**
- Local development runs against a throwaway copy of VSI (the sandbox), which has its own database.
- You apply the layer to your real VSI on purpose, when you are ready (see [Apply to your real VSI](#apply-to-your-real-vsi)).

```
Browser ──► Super Admin (this repo) ──► VSI /api/admin/* ──► VSI database
            serves the UI, passes requests on     checks permissions, applies changes,
            (keeps the admin's VSI session)       enforces limits, writes the audit log
```

**VSI owns the data and every rule.** The Super Admin never opens VSI's database. Every action is an HTTP call to VSI's admin API, which:
- checks the admin's role and permission on the server
- validates and saves the change
- records it in an append-only audit log

**Changes reach customers on their next request.** Settings are cached for at most 5 seconds. Suspension is immediate.

| Admin action | What VSI then does |
|---|---|
| Turn a module off | Removes it from the client's menu and answers its API calls with `403`. |
| Suspend a client | Signs them out everywhere and blocks sign-in. |
| Switch a website off | The client cannot open it or run tools on it; their other websites still work. |
| Set a plan limit | Refuses requests over the daily limit or website count. |
| Cap audit pages / tracked keywords | New audits and rank tracking respect the new cap. |
| Turn an AI engine off | VSI stops asking it and shows it as unavailable. |
| Change content defaults | The next generated article uses them for fields the client left empty. |
| Maintenance mode / close sign-ups | Customers see the message; sign-ups are refused. |

## Requirements

- Node.js 22.13 or newer, and Git. There are no npm dependencies.
- A local VSI checkout, only to build the sandbox (`VSI_SOURCE_DIR`, default `../vsi-valgrow-search`). It is read, never modified.

## Run locally

```sh
cp .env.example .env      # set ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD
npm run dev
```

This builds the sandbox if it is missing, creates the admin account in the sandbox database, and starts:

| What | URL |
|---|---|
| Sandbox VSI (a copy of VSI with the layer applied) | http://localhost:3200/app/ |
| Super Admin | http://localhost:3100 |

Sign in with the email and password you put in `.env`. That account is a super admin in the sandbox. `.env` is not committed.

The sandbox has no API keys. To try AI, Google or PageSpeed features there, add them to `.sandbox/vsi/.env`.

## Apply to your real VSI

Do this when you are ready for the Super Admin to control the real app.

1. In your VSI checkout, work on a new branch and make sure `server/` and `app/` have no uncommitted changes.
2. Apply the layer:
   ```sh
   npm run layer:apply -- ../vsi-valgrow-search
   ```
   This copies the new files and applies the patch. It refuses if the layer is already there or if the checkout has uncommitted changes.
3. Review with `git diff`, run VSI's tests (`npm test`; they include `server/test/admin.test.js`), and commit.
4. On the VSI server, set `ADMIN_EMAILS=you@example.com` (comma-separated). These accounts are super admins.
5. The first start runs additive database migrations only: new tables, plus new columns on `users`, `sessions` and `projects`. No data is changed or removed. **Back up the VSI database first.**
6. The super admin signs up in VSI (or already has an account). Google-only accounts must set a password in VSI Settings first, because the console signs in with email and password.

If VSI has moved on since `BASE_COMMIT`, the patch may not apply cleanly. Then rebuild the layer against the new VSI:
```sh
# update VSI_SOURCE_DIR, change vsi-admin-layer/BASE_COMMIT, then
npm run layer:sandbox      # fails if the patch no longer applies; resolve in .sandbox/vsi
npm run layer:export       # writes the resolved layer back here
```

## Tests

```sh
npm test            # builds the sandbox if needed, then runs the gateway end-to-end tests against real VSI
npm run layer:test  # VSI's own full test suite inside the sandbox (includes the admin layer's tests)
npm run check       # syntax check
```

- **Gateway tests** (`test/gateway.test.js`) run this app in front of a real in-memory VSI, not a mock. They cover:
  - customer accounts refused at sign-in
  - cookie isolation (the VSI session never reaches the browser)
  - CSRF blocking
  - module on/off, suspension and website switching changing real VSI behaviour
  - client deletion safeguards
  - audit logging and filters
  - path traversal and sign-out
- **Layer tests** (`vsi-admin-layer/files/server/test/admin.test.js`) cover server enforcement:
  - permissions and role escalation rules
  - module gating and per-client overrides
  - plan limits, audit and keyword caps, AI engine switches
  - suspension, maintenance mode and announcements
  - audit log content and read-only access
  - integrations never exposing secret values

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `VSI_URL` | Super Admin | Base URL of the VSI server it controls. |
| `PORT` | Super Admin | Port to listen on (default `3100`). |
| `ADMIN_EMAILS` | VSI | Super admin emails (bootstrap; cannot be removed from the console). |
| `VSI_SOURCE_DIR` | dev only | VSI checkout the sandbox is cloned from (read-only). |
| `SANDBOX_VSI_PORT` | dev only | Port of the sandbox VSI (default `3200`). |
| `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD` | dev only | Admin account created in the sandbox database. |

API keys (Google, AI providers, PageSpeed, SerpApi, DataForSEO) stay in VSI's environment. The console shows only whether each is configured, never a value.

## Deploy

1. Apply the layer to VSI and deploy VSI first (see above).
2. Deploy this app as a separate service (`npm start`) with `VSI_URL` pointing at VSI.
3. Serve it over HTTPS. When the proxy sends `x-forwarded-proto: https`, the session cookie gets `Secure`.
4. Restrict who can reach it (VPN, IP allow-list or a separate admin subdomain). It is staff-only.

Admin sessions live in this process's memory. A restart signs admins out; customers are not affected.

## Rollback

- **This app:** stop it. VSI is unaffected.
- **VSI:** redeploy the previous VSI build. The added tables and columns are ignored by older code. To return to exactly the earlier data, restore the backup taken before deploying.

## Sections

| Section | What it does | Permission |
|---|---|---|
| Overview | Registered, active, inactive and suspended users; websites; audits, keyword searches and AI checks; requests and failures; system status; plan limits used today; alerts; recent clients and admin activity. Revenue shows "not enabled" because billing is not built. | `overview.read` |
| Clients | Create, edit, suspend, reactivate, delete (typed email and reason); reset access; revoke sessions; assign a plan; add websites; per-client feature overrides; sign-in history, usage and admin history. | `users.*` |
| Websites | Add a website for a client, rename, move, switch off or on, delete; see its SEO data and connections. | `projects.*` |
| Users & roles | Staff list, role changes (super admin only) and the permission matrix. | `users.read`, `roles.grant` |
| SEO audits | Audit history across clients, result details, and the most pages one audit may check. | `projects.read` |
| AI visibility | Claude, ChatGPT and Gemini: key status, 30-day checks, mentions, failures, and an on/off switch per engine. | `projects.read`, `settings.write` |
| Research & content | Keyword, rank, competitor and content usage; heaviest users; tracked-keywords limit. | `projects.read` |
| Module control | Switch any of VSI's 23 features on or off for everyone. Shows readiness, 7-day usage and errors. | `modules.*` |
| Plans & limits | Features included, a website limit and daily limits per feature. Sets the default plan. | `plans.*` |
| Content defaults | Tone, length, brand-mention style and objective for new articles. | `settings.*` |
| Integrations | Configured or not, connections, 7-day requests, failures and last success. | `integrations.read` |
| Notifications | Announcements to everyone or one client, with read counts. | `notifications.*` |
| Platform settings | Maintenance mode (needs a reason), open or closed sign-ups, platform name. | `settings.*` |
| Audit log | Every admin change and refused attempt, filterable. Read-only. | `audit.read` |
| System health | Server, database ping, uptime, memory, running jobs, today's errors, version. | `health.read` |

## Roles

| Role | Can |
|---|---|
| Super Admin | Everything, including granting roles. Set through `ADMIN_EMAILS`. |
| Admin | Everything except granting roles and managing other staff of equal or higher rank. |
| Support Admin | Read everything except the audit log, and sign people out. |
| Read-only Admin | Read everything, including the audit log. Changes nothing. |

Nobody can change their own role, suspend themselves or delete themselves.

## Known limitations

- **No payments.** Plans control features and limits only.
- **No Perplexity.** VSI's AI visibility supports Claude, ChatGPT and Gemini only.
- **No external quotas.** VSI does not report Google or AI providers' own remaining quota, so the console shows plan limits only.
- **Limited sign-in.** The console has no Google sign-in; admins use their VSI email and password.
- **Daily-limit counting.** Daily limits count write actions per feature per UTC day. Viewing pages is never limited.
- **Usage history.** Counting starts when the layer is deployed. Earlier activity is not backfilled.
