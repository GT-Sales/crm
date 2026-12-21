# Central admin implementation plan

[Evidence](ARCHITECTURE.md) · [Status and handoff](PROGRESS.md)

The owner approved the authorization direction and sequential work on 2026-12-20. The table records the original scope. Issue notes below describe the implementation submitted for review. See [release checks](ROLLOUT.md) for remaining gates.

## Authorization decision

Use an explicit, independently provisioned global grant tied to a verified Supabase UUID. No implicit grants to existing owners. A central request must pass the live grant check and each targeted site must pass its normal live membership and action checks. Unassigned sites remain inaccessible. A central operator with viewer access cannot invite people or view revenue there. Keep ordinary per-site routes unchanged.

- Migrations 0060 and 0061 create an empty grant table keyed by Supabase actor UUID. The [database runbook](../RUNBOOKS/database.md#0060-and-0061-central-admin-authorization) documents owner-only provisioning and revocation. The verifier supplies the actor UUID from the existing Supabase session.
- GET `/api/v1/staff/central/session` returns `{ capabilities: { centralAccess: true }, requestId }` after authorization and successful audit. Missing or revoked grants return HTTP 403 with `permission_denied`. Lookup or audit failures return HTTP 500 with `internal_error`. Site operations must use the same guard with a validated site ID and existing staff action. Recheck sensitive writes within their transaction and preserve the existing owner locks.
- The restricted `app.central_admin_audit_events` table records actor UUID, server request UUID, action, outcome and authorized scope. Denials omit the workspace ID. Grant changes record the operator and subject UUIDs. Records carry no emails, credentials or customer content.

## Delivery sequence and acceptance

Each row depends on the previous one. Paths and behavior in [the audit](ARCHITECTURE.md) are the starting points.

| Issue   | Proposed change                                                                                                        | Release test                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GCS-167 | Record both workspaces and trace invites and sales.                                                                    | Reviewer can reproduce the traces from the pinned source. Only documentation changes.                                           |
| GCS-168 | Add the grant, guard, decision audit and protected GET `/api/v1/staff/central/session`.                                | Ordinary staff, site owners without grant, revoked users and unassigned targets fail. Existing site access remains intact.      |
| GCS-169 | Add protected central navigation and site switcher using the existing session.                                         | Direct links and stale sessions fail safely. Existing site dashboards still work.                                               |
| GCS-170 | Search and read assigned sites through guarded directory and detail operations. Allow only explicitly supported edits. | Unknown or unassigned IDs disclose nothing. Validate and audit edits. Never return keys.                                        |
| GCS-171 | Add a multi-site staff view and guarded commands per site using existing memberships, roles and invitation outbox.     | One identity, independent site roles. Test partial success, retries, expiry, concurrent removal and last-owner protection.      |
| GCS-172 | Aggregate authorized per-site analytics server-side with bounded concurrency.                                          | Reconcile totals to site views, filter money before combining, label partial results and avoid mixed currencies.                |
| GCS-173 | Add guarded report, export and shared-setting operations with explicit allowlists.                                     | Reauthorize exports, audit changes, isolate site integrations and prevent cached results crossing users.                        |
| GCS-174 | Exercise isolation, negative permissions, revocation, rollback and staging.                                            | Record reproducible checks, staged enablement, monitoring and disable steps. Require explicit production release authorization. |

## Migration and recovery

1. Recheck the migration head and runtime roles. Use generated Drizzle schema changes and a new custom companion for grants, forced RLS and narrow functions with fixed search paths and PUBLIC execution revoked. Give runtime no grant-management power. Keep old migrations intact.
2. Apply first on a disposable local database ending in `_test`. Verify default denial, least privilege, positive access, revocation and rollback with the runtime role. Regenerate contracts and OpenAPI for API changes. Follow [the database runbook](../RUNBOOKS/database.md) for manual application and account for mixed versions.
3. Ship disabled, apply additive changes before enabling, provision one approved test operator and verify audit records. If checks fail, disable entry points, revoke grants, roll back app versions and retain history. Remove unused privileges or objects only via a reviewed follow-up migration after dependency checks. Never widen tenant policies for reporting.
4. Before later phases, confirm the operator roster, mutable site fields, report definitions, timezone and currency treatment, export policy and shared-setting list. Keep unresolved actions unavailable.

### GCS-169 · Protected navigation

Keep login destinations unchanged and expose /central through the existing switcher. Revert the admin changes to remove central navigation. Backend authorization is independently deployable.

### GCS-170 · Assigned site directory

Directory and detail views are read-only. No new site lifecycle operations. Restore the prior admin before removing the additive API. Review the nonempty-role predicate if workspace.read ever becomes individually deniable.

### GCS-171 · Independent staff assignments

Use independent per-site commands so retries do not repeat successful invites. Existing sign-in claims invitations. Existing members without an up-to-date verified email may need to sign in again. Revert UI then remove the additive route to roll back. Existing membership changes persist and must be reversed explicitly through site settings.

### GCS-172 · UTC sales overview

Use counts only and apply status to the current form lifecycle. Each query has its own transaction, so a live multi-site total may span slightly different read times. Roll back the dashboard before removing the additive sales endpoint.

### GCS-173 · Sales report exports and shared preferences

Apply migrations 0062/0063 together before release. Operators reset defaults by saving a new revision. Restore the previous UI and API in that order to roll back, leaving revision history protected. Verify permissions and retention on staging before release.

### GCS-174 · Security verification and release review

Follow [the release checklist](ROLLOUT.md). Hosted verification and release approval remain open.
