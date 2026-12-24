# Central admin audit · GCS-167

Both workspaces belong to [GT-Sales/crm on main](https://github.com/GT-Sales/crm/tree/391c6b6969d01cfc8041eb967c425442962b0fdd). All line numbers refer to that snapshot. This is a source audit. Deployment state, production grants and customer records were outside scope.

| Workspace      | Source commit                              | Responsibility                                          |
| -------------- | ------------------------------------------ | ------------------------------------------------------- |
| `apps/admin`   | `391c6b6969d01cfc8041eb967c425442962b0fdd` | Next.js staff session, site selection and views         |
| `apps/backend` | `391c6b6969d01cfc8041eb967c425442962b0fdd` | Express staff routes, action checks and Postgres access |

**A site owner has authority within a workspace.** The audited staff role map has no global grant. A person can already hold different roles on multiple sites. Central administration needs a separate authorization decision. See [proposals and review questions](PLAN.md).

## Identity and request boundary

1. `apps/admin/src/components/staff-session-provider.tsx:66-156` tracks Supabase sessions and loads sites via `apps/admin/src/lib/api.ts:191-200`. The layout in `apps/admin/src/app/w/[workspace]/layout.tsx:3-14` passes a slug to `apps/admin/src/components/protected-workspace-shell.tsx:77-105`. It matches a returned site and filters navigation. A slug or a visible menu confers no server access.
2. `packages/contracts/src/client.ts:1068` sends a bearer credential. `apps/backend/src/app.ts:227-245` mounts public join and staff separately. `apps/backend/src/routes/staff.ts:320-340` applies session verification and builds the action checker. `apps/backend/src/auth/session.ts:50-73,95-125,158-190` verifies through Supabase Auth, requires confirmed email and derives the actor from the user ID. Successful verification can survive sign-out for up to 60 seconds, capped by token expiry. Website service keys have a separate route surface.
3. `apps/backend/src/staff/store.ts:207-225` reads a live snapshot. `packages/db/drizzle/0004_staff_access_snapshot.sql:15-58` is a SECURITY DEFINER lookup by workspace and actor, with site-qualified joins. The backend supplies the verified actor. Passing a client-supplied actor here would break that boundary.
4. `apps/backend/src/staff/authorization.ts:52-73,136-170` rejects missing, pending and revoked memberships. Individual deny wins over individual allow, then role grants apply. Unmatched actions fail. Overrides cover document download, financial data, bulk export, deletion, invoice approval and integration management.

| Site role                 | Actions in addition to workspace.read          |
| ------------------------- | ---------------------------------------------- |
| owner                     | All defined site actions, subject to overrides |
| leads                     | lead.manage, lead.export                       |
| orders                    | order.manage, order.override, lead.export      |
| finance                   | financial.read, invoice.approve, lead.export   |
| hiring                    | hiring.manage                                  |
| partners, content, viewer | None by role                                   |

## Database boundary

- `packages/db/src/schema.ts:139-229,235-345` ties memberships to workspaces. User UUID is nullable for invitations. Unique keys cover site plus user and site plus lowercased pending email. Membership roles and permission effects reference site-local records. Preserve the workspace in every join.
- `packages/db/src/schema.ts:365-404,437-488` separates global contacts from tenant leads with JSON order details. Reach a contact through an authorized lead. Matching email across sites cannot establish authority.
- `packages/db/src/index.ts:101-138,230-231` sets transaction-local actor and, for tenant transactions, workspace. The common policy in `packages/db/src/schema.ts:54-72` checks matching site and a present actor on reads and writes. **It does not validate membership.** The backend must authorize before selecting scope.
- `packages/db/drizzle/0001_runtime_functions.sql:18-95,133-172` defines runtime grants, forced row-level security (RLS) and active-site discovery. `packages/db/drizzle/0033_workspaces_rls_force.sql:1-18` forces RLS on the registry with no general runtime listing policy. A global directory cannot rely on a direct runtime scan.

## Staff assignment from Settings → Team

All site paths below follow `/api/v1/staff/workspaces/:workspaceId`.

1. `apps/admin/src/app/w/[workspace]/settings/team/page.tsx:12-25` renders invites, pending invitations and members. `apps/admin/src/components/staff-invite-form.tsx:70-99` sends each row sequentially to one site and removes successful rows. `apps/admin/src/lib/api.ts:212-218` uses the typed invite operation in `packages/contracts/src/endpoints.ts:395-405`.
2. `apps/backend/src/routes/staff-site.ts:207-239` validates POST `/invitations`, checks staff.invite, normalizes email and returns 201 pending or 409 on uniqueness conflict. `apps/backend/src/staff/store.ts:227-303` retires expired pending entries, inserts membership and role links, records membership.invited and queues mail within one tenant transaction. The access decision precedes the transaction. Recheck privileges inside future privileged writes to handle concurrent revocation.
3. Public POST `/api/v1/join/check` checks eligibility only (`packages/contracts/src/endpoints.ts:342-351`). GET `/api/v1/staff/workspaces` and the authorized GET `/access` call bootstrap (`apps/backend/src/routes/staff.ts:360-401`). **Bootstrap can write across sites.** In actor context it claims matching invitations, records the verified notification address and lists memberships with branding (`apps/backend/src/staff/store.ts:171-203`).
4. `packages/db/drizzle/0031_invitation_expiry.sql:18-85` serializes claims by actor and matches verified email across sites within 14 days. An existing active identity keeps its roles. A revoked membership can be reused with fresh roles and old overrides cleared. Use a role update for existing staff.
5. `apps/backend/src/routes/staff-site.ts:57-73,241-372,378-505` gates GET `/members` by workspace.read, GET `/invitations` and POST `/invitations/:membershipId/resend` by staff.invite, DELETE `/memberships/:membershipId` by staff.remove and PUT `/memberships/:membershipId/roles` by staff.roles.manage. Service credential management uses integration.manage. Revocation and role replacement lock active owners, recheck the caller and guard self and last-owner changes (`apps/backend/src/staff/store.ts:317-358,396-438`). A global grant alone would fail those owner checks.

## Sales read from the dashboard

1. `apps/admin/src/app/w/[workspace]/dashboard/page.tsx:9-21` renders `apps/admin/src/components/dashboard.tsx:120-123,171-179`. It resolves slug to ID and requests analytics via `apps/admin/src/lib/api.ts:313-320` and `packages/contracts/src/endpoints.ts:551-559`.
2. GET `/analytics` validates UUID and range query, requires workspace.read, and restricts property filters to contact readers and known properties (`apps/backend/src/routes/analytics.ts:37-79`).
3. `apps/backend/src/analytics/store.ts:35-51,235-288,317-329,531-542` runs a read-only tenant transaction. The query filters leads by workspace, excludes deleted and restricted records, and uses activity history for wins with creation time as fallback. Frozen commission takes precedence over current plan terms. UTC windows and fallback pricing matter when comparing sites.
4. `apps/backend/src/staff/lead-visibility.ts:16-36` distinguishes order details from revenue. Lead management, order management or financial read suffices for details. Only revenue.view unlocks commission figures (owner by role). The route removes commission and commissionTrend otherwise (`apps/backend/src/analytics/store.ts:587-608`). A finance role alone cannot see them. Filter each site's output before combining results.

## Questions for review

May a global operator discover an unassigned site or change its team? Who grants and revokes that authority? Should revenue remain owner-only per site? Which sales metric, currency and date rules should span sites? These decisions cannot be inferred from the existing dashboard.

## Authorization implementation · GCS-168

`apps/backend/src/routes/staff.ts` mounts the central router after the staff session middleware. `apps/backend/src/routes/central-admin.ts` exposes GET `/api/v1/staff/central/session`. It returns a capability and a request ID. The session check has no site scope and never calls staff bootstrap, so it cannot claim an invitation. The client method is `staff.centralSession()`.

`apps/backend/src/central-admin/authorization.ts` uses the verified Supabase actor UUID to read the grant. For each site action it requires a valid workspace UUID and invokes the existing staff authorizer after the grant check. This retains active membership, role and individual permission rules. Site owners receive central access only through the explicit grant. A central grant confers no additional site permissions. Unauthorized and unknown site targets yield the same decision and leave the audited workspace ID empty.

`apps/backend/src/central-admin/store.ts` calls the grant and audit functions in actor transactions. The grant is read on every request, independently of the existing identity cache. The audit writer locks and rechecks the grant before recording an allowed decision, so it records a denial if a revocation committed during the site check. A request already authorized can remain in flight. Future central writes must recheck the grant and site action in their write transaction, keeping existing owner locks. The current endpoint reads only the capability.

Migrations 0060 and 0061 create `app.central_admin_grants` and `app.central_admin_audit_events`. Both force row-level security. The runtime has no direct table privileges and cannot run grant provisioning. The database returns only the current actor's grant status to the backend, which emits the same 403 for missing and revoked grants. The audit and scope are committed before capability success. Requests rejected by staff session verification lack a verified actor and do not enter the central audit. When storage cannot accept an event, the endpoint fails closed and emits a scrubbed failure log with the request ID. See the [database runbook](../RUNBOOKS/database.md#0060-and-0061-central-admin-authorization).

## Protected navigation · GCS-169

The Next.js /central layout gates its children on staff.centralSession(). The check runs on route or token changes, focus and page restoration. Failed checks hide content. The site menu checks on opening. The central switcher uses only session memberships and firstWorkspacePath for role-aware destinations. No database or API changes.

## Assigned site directory · GCS-170

GET /api/v1/staff/central/sites checks the live central grant and audits central.sites. The store reads app.list_staff_workspaces() without bootstrap and filters to active memberships with roles. All current roles grant workspace.read. The query rechecks the grant. No registry grants or schema changes. /central searches name and slug locally. /central/sites/[slug] resolves only a returned site. Management links use existing site settings and team authorization.

## GCS-171 · Independent staff assignments

The /central/staff screen submits an exact email in the body of POST /api/v1/staff/central/staff for one owned site at a time. The server requires a live global grant and staff.invite, staff.roles.manage or staff.remove as applicable. It rechecks the grant and locks active owners inside the tenant transaction, validates the target membership and delegates to the existing role, invitation, outbox and revocation commands. Matching live invitations reuse their membership without another email. Mismatched roles, ambiguous matches and self changes return conflict. Active lookup relies on the verified notification email recorded at sign-in. Addresses are never returned. No migration.

## GCS-172 · UTC sales overview

POST /api/v1/staff/central/sales accepts 1–32 unique assigned site UUIDs, a 1–366 day inclusive UTC range and all, incomplete or submitted form status. Each workspace.read check precedes a read-only tenant aggregate. Batches run at most three sites concurrently. Any refused site or failed query fails the entire response. New leads follow dashboard creation and exclusion rules. Won leads use current won stage and first won transition with creation fallback. Orders and sales are the orderLeadTypes subsets of new and won leads, respectively. Archived and restricted leads are excluded. No revenue, currency, contacts or schema changes.

## GCS-173 · Sales report exports and shared preferences

POST /api/v1/staff/central/sales with exportCsv true rechecks workspace.read and export.bulk per site before producing CSV from the same count rows. The file uses UUIDs and validated date, status and numeric fields. POST /api/v1/staff/central/report-settings accepts read or save. Every live central grant can manage only central report defaults. Migrations 0062 and 0063 store days (7, 30 or 90) and form status in append-only revisions. Actor and request IDs identify each change. A transaction lock and expected revision prevent stale saves. The default is 30 days and all statuses. Site secrets and settings are untouched.

## GCS-174 · Security verification and release review

The browser harness can toggle only its seeded owner’s grant. No production API or schema changes. The audited per-user grant controls enablement. Preserve additive migrations and history on application rollback.

## Revocation during central requests

The central switcher lists the sites of the latest access check. The sign-in snapshot supplies branding only. After aggregating the selected sites, the server rechecks every membership and action in one statement using the existing staff snapshot function and decision rules. It rechecks the grant through the audit function before returning totals or CSV. The final decision uses `central.report` or `central.export` with no site ID. Earlier per-site decisions alone do not establish that the report was delivered.

Staff commands lock current owners in membership order and read the requesting actor's permissions again after acquiring those locks. A concurrent role edit can change the role assignments without updating the locked membership row. The final `central.staff.check` records the decision and holds the grant through commit. These checks do not recall responses already delivered or files saved by the user.

## Directory and model administration

See the [admin review](ADMIN-REVIEW.md) for the operator flows and design references. During navigation and focus checks a previously allowed layout stays visible only for the same staff token. Server checks still run on every central request. Denials and errors hide the layout. Changing or dropping the token immediately hides the old content.

Under `/api/v1/staff/central/workspaces/{workspaceId}`, GET `/members` requires the central grant and staff.invite. It reuses the active assignee projection without email. GET and PUT `/ai/model-settings` use the existing AI owner action and Gateway catalogue validation. The model save locks owners and rechecks the site permission and central grant in its tenant transaction. The central decision is recorded as `central.models.save` and the site change as `ai.models_updated`.

The browser submits one confirmed model list to each selected site sequentially. Each site commits independently. Partial failure leaves successful writes in place. No new migrations or provider credentials are required. Deploy the API before the admin. Rolling back the UI leaves saved models in place and site owners can still change them in site settings.

## Speed

The backend and the database are about 64 ms apart, so a central request costs what its round trips cost.

- `central/sites` is both the layout's access check and its site list (`apps/admin/src/components/central-context.tsx`). It still runs on every route change, focus and page restoration, behind what is on screen. Pages read the list from there instead of asking again. `central/session` remains for the site switcher's menu.
- A page opens with its last answer and refreshes it in the background (`useCentralResource`). Answers live in memory, belong to one token's access and go when the token changes or access is refused.
- `recordDecision` locks and checks the live grant before it records an allow, so `createCentralAuthorize` reads the grant separately only to explain a refusal. A refused or failed decision still returns nothing. If the decision itself cannot be recorded the request fails closed with no `unavailable` event.
- The sales report works on four sites at a time, half of the default connection pool.
- Browser preflights are cached for two hours (`access-control-max-age`) for every staff route.

## Layout and overview

`/central` uses the site shell's sidebar, top bar and content area (`components/central-sidebar.tsx`); `components/central-nav.ts` holds the menu, only with pages that exist. `/central` is the overview and `/central/sites` the site directory.

GET `/api/v1/staff/central/overview` returns counts per assigned site: new leads of the last 30 UTC days (the sales report's rule, all form statuses), active staff, pending and expired invitations, unsettled background jobs, active plans priced at zero and whether the site saved its own AI models. The decision is recorded once as `central.overview` with no site ID. Each site is one statement in its own tenant transaction (`central-admin/overview.ts`) that also reads the live grant and the actor's membership, so a site lost meanwhile is left out. Invitation counts need `staff.invite` and the AI models flag `integration.manage`; otherwise they are null. A failed job counts until staff settle it: `staff_confirmed_not_delivered` is settled. No names, addresses or amounts are returned. No migration.

## People

`/central/staff` lists each person once, by account ID, with their roles on every site, and the invitations nobody accepted (`components/central-people.tsx`). GET `/api/v1/staff/central/people` covers only sites where the caller has `staff.invite`; other sites are left out. The decision is recorded once as `central.people` with no site ID, and each site is one statement that also reads the live grant and the caller's membership (`central-admin/people.ts`). Members carry no address; an invited address is returned, as on the site's Team page. Expired invitations are included and marked `expired`.

Changes use existing commands, each checked and audited by the site: roles, removal and resending a live invitation are the site routes; a new invitation, and replacing an expired one, is the central `invite` operation.

## Shared settings

`/central/email`, `/central/plans` and `/central/branding` show one setting for every site the caller may change it on, and add no API: they read and save through each site's own routes, which check and audit there (`components/central-settings.tsx`). A site that cannot be read is named and the others still show. A copy runs one site at a time; refused sites stay selected for a retry.

- Email copies style, colours and footer text only, onto the target's settings as read just before the save. Sender, reply address, logo and website link are the site's own, and a site with no settings is no target.
- A copied plan starts inactive and leaves out custom plan properties (the website slug among them) and commission, so the website never offers it before someone finishes it.
- Branding has no copy, because the look exists to tell sites apart; sites sharing a colour are pointed out.

There is no stored central default a site would inherit. Only AI models have one, the deployment's.

## Monitoring

`/central/ai-usage` and `/central/jobs` add no API: they read each site's own usage and jobs routes through `useSiteSettings` and act through the site's retry and resolve routes, so permissions and the audit log are the site's. AI usage adds a person up across sites by account ID. Jobs lists only failed and unconfirmed ones; those staff marked "not delivered" are settled and hidden until asked for, as on the overview.

GET `/api/v1/staff/central/activity` is the audit log of the sites the caller owns (`staff.remove`, the AI usage page's action), 50 at a time. `kind` is `settings` (default), `people` or `records`; `records` holds only what a staff member did, because website intake alone writes thousands of rows. The decision is recorded once as `central.activity` with no site ID and each site is one statement that also reads the live grant and the caller's membership (`central-admin/activity.ts`). Pages follow a keyset cursor of microseconds and id over all sites. Recorded before and after values are never returned, except whether an automation was switched on; a row names the plan, automation, template, field, job post or member, never a customer. No migration.

`/central/staff/activity` (the People section's second page) reads the same endpoint with `kind=staff`, everything a staff member added or changed plus their sign-ins, or `kind=sign_ins`; `actorId` narrows both to one person. Opening a document, viewing an ID number and exporting are left out there and stay under `records`. A stage move also returns the new stage's label. A sign-in is one row of `app.staff_sign_ins` per Supabase Auth session, written by the first `GET /staff/workspaces` that carries it (`staff/sign-ins.ts`), so a person who stays signed in shows one. It belongs to no site: `workspaceId` is null, and `app.central_staff_sign_ins` answers only for people on sites the caller owns. Needs migrations 0066 and 0067.
