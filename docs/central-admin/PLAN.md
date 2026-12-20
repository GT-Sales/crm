# Central admin implementation plan

[Evidence](ARCHITECTURE.md) · [Status and handoff](PROGRESS.md)

The owner approved the authorization direction and sequential work on 2026-12-20. The names and interfaces below are proposals until verified in each implementation. Finish and review each issue before starting its successor.

## Authorization decision

Use an explicit, independently provisioned global grant tied to a verified Supabase UUID. No implicit grants to existing owners. A central request must pass the live grant check and each targeted site must pass its normal live membership and action checks. Unassigned sites remain inaccessible. A central operator with viewer access cannot invite people or view revenue there. Keep ordinary per-site routes unchanged.

- Propose an empty grant table with unique actor, grant and revocation timestamps and provisioner identity. Provision through a restricted operator procedure with an audit record. Never trust a posted ID, token metadata, email domain or frontend state as proof of privilege.
- Require a global guard on central handlers. Return minimal capabilities from a protected session endpoint. Fail closed on missing or revoked access and lookup errors. Recheck sensitive writes within their transaction and preserve the existing owner locks.
- Record actor, request, action, outcome and authorized scope without secrets, email or customer content. Existing `packages/db/src/schema.ts:807-825` requires a workspace for audit events. Provide separate restricted global events for decisions without a site. Never invent a workspace to log a denial.

## Delivery sequence and acceptance

Each row depends on the previous one. Paths and behavior in [the audit](ARCHITECTURE.md) are the starting points.

| Issue   | Proposed change                                                                                                        | Release test                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GCS-167 | Record both workspaces and trace invites and sales.                                                                    | Reviewer can reproduce the traces from the pinned source. Only documentation changes.                                           |
| GCS-168 | Add grant, guard, decision audit and protected GET under `/api/v1/staff/central`.                                      | Ordinary staff, site owners without grant, revoked users and unassigned targets fail. Existing site access remains intact.      |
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
