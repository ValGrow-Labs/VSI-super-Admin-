# VSI admin API

All routes are served by VSI (the admin layer). The Super Admin gateway exposes `/api/<path>` as VSI `/api/admin/<path>` for a signed-in admin. Every `/api/admin/*` write is recorded in the audit log, and every response carries `x-request-id`.

When a request is refused, the response is `{ "error": "plain-English message" }`:
- **400:** the input is invalid.
- **401:** the caller is not signed in.
- **403:** the caller lacks the permission.
- **404:** the item does not exist.
- **409:** the change conflicts with existing data.
- **429:** a rate or plan limit was reached.

## Admin routes

The `/api/admin/config/{nav|modules|settings}` routes check per-kind permissions: `nav.*` for the sidebar, `modules.*` for module switches, `settings.*` for settings.

| Method | Path | Permission |
|---|---|---|
| GET | `/api/admin/me` | `overview.read` |
| GET | `/api/admin/roles` | `users.read` |
| GET | `/api/admin/overview` | `overview.read` |
| GET | `/api/admin/users` | `users.read` |
| GET | `/api/admin/users/:id` | `users.read` |
| POST | `/api/admin/users` | `users.create` |
| PATCH | `/api/admin/users/:id` | `users.write` |
| POST | `/api/admin/users/:id/role` | `roles.grant` |
| POST | `/api/admin/users/:id/status` | `users.suspend` |
| POST | `/api/admin/users/:id/reset-access` | `users.reset` |
| DELETE | `/api/admin/users/:id/sessions/:sid` | `sessions.revoke` |
| DELETE | `/api/admin/users/:id/sessions` | `sessions.revoke` |
| DELETE | `/api/admin/users/:id` | `users.delete` |
| PUT | `/api/admin/users/:id/modules/:module` | `modules.write` |
| GET | `/api/admin/clients` | `clients.read` |
| GET | `/api/admin/clients/:id` | `clients.read` |
| POST | `/api/admin/clients` | `clients.create` |
| PATCH | `/api/admin/clients/:id` | `clients.write` |
| POST | `/api/admin/clients/:id/status` | `clients.suspend` |
| POST | `/api/admin/clients/:id/members` | `clients.write` |
| DELETE | `/api/admin/clients/:id/members/:userId` | `clients.write` |
| PUT | `/api/admin/clients/:id/modules/:module` | `modules.write` |
| DELETE | `/api/admin/clients/:id` | `clients.delete` |
| GET | `/api/admin/projects` | `projects.read` |
| GET | `/api/admin/projects/:id` | `projects.read` |
| GET | `/api/admin/audits` | `projects.read` |
| GET | `/api/admin/audits/:id` | `projects.read` |
| GET | `/api/admin/ai` | `projects.read` |
| GET | `/api/admin/research` | `projects.read` |
| POST | `/api/admin/projects` | `projects.write` |
| PATCH | `/api/admin/projects/:id` | `projects.write` |
| DELETE | `/api/admin/projects/:id` | `projects.delete` |
| GET | `/api/admin/modules` | `modules.read` |
| PUT | `/api/admin/modules/:module` | `modules.write` |
| GET | `/api/admin/plans` | `plans.read` |
| POST | `/api/admin/plans` | `plans.write` |
| PUT | `/api/admin/plans/:id` | `plans.write` |
| GET | `/api/admin/plans/:id/history` | `plans.read` |
| DELETE | `/api/admin/plans/:id` | `plans.write` |
| GET | `/api/admin/settings` | `settings.read` |
| PUT | `/api/admin/settings/:key` | `settings.write` |
| GET | `/api/admin/notifications` | `notifications.read` |
| POST | `/api/admin/notifications` | `notifications.write` |
| DELETE | `/api/admin/notifications/:id` | `notifications.write` |
| GET | `/api/admin/audit-log` | `audit.read` |
| GET | `/api/admin/health` | `health.read` |
| PUT | `/api/admin/secrets/:key` | `secrets.write` |
| DELETE | `/api/admin/secrets/:key` | `secrets.write` |
| POST | `/api/admin/integrations/:id/test` | `integrations.write` |
| PUT | `/api/admin/integrations/:id` | `integrations.write` |
| GET | `/api/admin/integrations` | `integrations.read` |
| GET | `/api/admin/jobs` | `jobs.read` |
| POST | `/api/admin/jobs/audit/:id/retry` | `jobs.retry` |
| GET | `/api/admin/backups` | `backups.manage` |
| POST | `/api/admin/backups` | `backups.manage` |
| GET | `/api/admin/search` | `overview.read` |
| GET | `/api/admin/plugins` | `modules.read` |

## Routes the VSI app uses

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/api/me/modules` | signed-in user | Features switched off for this user |
| GET | `/api/me/nav` | signed-in user | The published sidebar, filtered for this user |
| GET | `/api/config/version` | signed-in user | Current config versions (polling fallback) |
| GET | `/api/config/stream` | signed-in user | Server-Sent Events: `hello`, `config`, `account` |
| GET | `/api/notifications` | signed-in user | Announcements for this user |
| POST | `/api/notifications/:id/read` | signed-in user | Mark an announcement read |
| GET | `/api/branding` | anyone | Platform name, custom logo, favicon |

## Gateway routes (this repo)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/session` | Sign in with a VSI email and password. Refused unless VSI says the account is staff. |
| GET | `/api/session` | Current admin and their permissions |
| DELETE | `/api/session` | Sign out of the console, which also ends the VSI session |
| any | `/api/<path>` | Forwarded to VSI `/api/admin/<path>` with the admin VSI session, which is kept server-side |
