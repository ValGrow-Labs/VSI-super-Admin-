# How Super Admin changes reach VSI

```
Admin (browser) ─► Super Admin gateway ─► VSI /api/admin/*  ─► VSI database
                                              │ publish: new version in config_versions,
                                              │ applied to module_settings / platform_settings
                                              ▼
              VSI app tabs ◄── Server-Sent Events: GET /api/config/stream ── VSI
              (fallback: poll GET /api/config/version every 60 s)
```

1. **Permission check.** VSI checks the admin's role and the specific permission on every request (`adminRoute` in `server/admin.js`).
2. **Validation.** VSI validates the change (`validate()` in `server/admin-config.js`).
3. **Versioned publish.** The change is written as a new version in one transaction. Configuration covered:
   - the sidebar (`nav`)
   - global feature switches (`modules`)
   - platform settings (`settings`)

   Previous versions are kept. Rolling back republishes an old version as a new one, so history is never rewritten.
4. **Live push.** Every open VSI tab gets an event, then re-reads its sidebar (`GET /api/me/nav`) and feature switches (`GET /api/me/modules`) and redraws:
   - `config` when something is published
   - `account` when that user's access changes: suspension, role, client, plan or an override
5. **Enforcement.** The VSI server enforces every rule on each request, independently of what the browser shows. Applied in `guard()` in `server/admin.js` before each route runs:
   - module gate
   - suspension (user and client)
   - maintenance mode
   - plan limits
   - disabled websites
   - sign-up rules

## What each change does in VSI

| Change in the console | Effect in VSI | When |
|---|---|---|
| Module switched off (globally, for a client, for a user, or by plan) | The API answers 403, and the item leaves the sidebar | Next request; sidebar updates live |
| Sidebar rename, move, hide, new group or link, audience rules | `/api/me/nav` returns the new menu | Live |
| User or client suspended | Sessions deleted, live stream closed, sign-in refused | Immediately |
| Plan limits (websites, members, keywords per site, actions per day, per-feature daily) | Requests over the limit are refused with a plain message | Next request |
| Audit page cap, keyword cap, AI engine on/off | New audits, rank tracking and AI checks follow it | Next request |
| Security: session length, password length | New sign-ins and password changes | Next sign-in |
| Registration: closed, allowed domains | Email sign-up and new Google accounts | Next sign-up |
| Branding: logo, favicon | `GET /api/branding`; the app shows them on load | Next page load |
| API key replaced | The running VSI server uses it at once; stored encrypted | Immediately |

Settings are cached for at most 5 seconds and the cache is cleared on every publish, so changes apply on the next request.

## Failure handling

- **Publishing is atomic.** If anything fails, nothing is published.
- **Tabs that can't hold a stream** (some proxies) poll `/api/config/version` every 60 seconds and refresh when it changes.
- **Live updates are a convenience, not the guarantee.** A tab that misses an event still cannot use a disabled feature, because the server refuses it.

## Verified

`test/critical.test.js` runs the scenario from the spec against real VSI code:
1. A client's Rank Tracking is disabled.
2. A live event reaches a member's open tab.
3. That member gets 403 and loses the menu item.
4. Another client keeps Rank Tracking.
5. The audit log records the change with the same request id.
6. Re-enabling restores access.

The same file covers a sidebar rename and move (published, then rolled back), a client suspension and a plan limit.

A browser check against the VSI app confirmed that the sidebar redraws live when the admin publishes. It covered a rename, a new web link, and a module switched off.
