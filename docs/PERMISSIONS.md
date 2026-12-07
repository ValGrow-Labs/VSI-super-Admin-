# Roles and permissions

VSI checks these on the server for every admin request. The source of truth is `PERMISSIONS` and `PERMISSION_CATALOG` in `vsi-admin-layer/files/server/admin.js`. The console's **Roles & permissions** page shows the same live matrix.

| Area | Action (permission) | Super Admin | Admin | Manager | Support | Analyst | Viewer |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Dashboard | View (`overview.read`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Users | View (`users.read`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Create / Edit / Suspend / Reset access | ✓ | ✓ | ✓ | | | |
| | Delete (`users.delete`) | ✓ | ✓ | | | | |
| | Sign out (`sessions.revoke`) | ✓ | ✓ | ✓ | ✓ | | |
| | Change roles (`roles.grant`) | ✓ | | | | | |
| Clients | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Create / Edit / Suspend | ✓ | ✓ | ✓ | | | |
| | Delete | ✓ | ✓ | | | | |
| Websites | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Edit | ✓ | ✓ | ✓ | | | |
| | Delete | ✓ | ✓ | | | | |
| Jobs & activity | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Retry (`jobs.retry`) | ✓ | ✓ | | ✓ | | |
| Modules | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Edit & publish | ✓ | ✓ | | | | |
| Sidebar | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Edit drafts / Publish | ✓ | ✓ | | | | |
| Plans (billing) | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Edit | ✓ | ✓ | | | | |
| Integrations | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| | Edit & test | ✓ | ✓ | | | | |
| | Change API keys (`secrets.write`) | ✓ | | | | | |
| Settings | View | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | Edit & publish | ✓ | ✓ | | | | |
| | Backups (`backups.manage`) | ✓ | | | | | |
| Notifications | View | ✓ | ✓ | ✓ | ✓ | | ✓ |
| | Send | ✓ | ✓ | ✓ | | | |
| Audit log | View (`audit.read`) | ✓ | ✓ | | | | ✓ |
| System health | View | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

## Escalation rules

**Who is a Super Admin.** Super Admins come from VSI's `ADMIN_EMAILS` environment variable. They cannot be demoted, suspended or deleted from the console.

**Account changes.** Nobody can change their own role, suspend themselves or delete themselves. Below Super Admin, an admin may only manage accounts ranked lower than their own role.

**Logging.** Refused attempts are written to the audit log with `ok = 0`.
