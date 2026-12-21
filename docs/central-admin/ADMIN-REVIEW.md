# Central admin review

## What the operator should be able to do

Start with a site, a person, or a decision that affects several sites. Keep those destinations visible while moving between them. Keep sales reports and shared report preferences separate from changes to site behavior.

| Operator task                 | Problem found                                                                                                         | Change and acceptance check                                                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move from Sites to Staff      | High impact. The layout discarded its successful access decision on every route change and hid the entire navigation. | Keep the same navigation mounted during revalidation for the same token. A direct visit or token change still waits for verification. Revocation or an error removes the protected view.                          |
| Check who works on a site     | High impact. Exact email was the only entry point, so the page looked empty until the owner supplied an address.      | Load active staff automatically. Search by display name, site or role. Count people separately from memberships. Show unavailable sites explicitly and link to each site's team page.                             |
| Check a particular invitation | A directory of email addresses would disclose more than the existing staff API permits.                               | Keep exact email lookup and pending invitation actions separate. Display a short staff identifier when a display name is absent. Never use a display name as the identity for an edit.                            |
| Standardize Ask AI            | Repeating edits across sites risks missed sites and lost exceptions.                                                  | Inspect current defaults, select one or more eligible sites, preview the proposed model list and removals, then confirm. Keep unsuccessful targets selected for retry. No selection changes data until confirmed. |

## Product research

- [Microsoft 365 admin center](https://learn.microsoft.com/en-us/microsoft-365/admin/admin-overview/admin-center-overview?view=o365-worldwide) puts user creation alongside a browsable active user list. The CRM now has a directory even before an owner starts a lookup. One row per site membership keeps different roles for the same person visible.
- [Google Workspace account search](https://support.google.com/a/answer/33324?hl=en) offers several ways to find a user. The CRM separates discovery by name from verified email lookup for access changes. Search and filters run locally on data the operator may read.
- [IBM Carbon data tables](https://carbondesignsystem.com/components/data-table/usage/) distinguish row actions from selected-row operations. The directory links to one site's team. The model editor shows the selected count and the affected sites before applying changes. Mobile rows stack to avoid horizontal scrolling.
- [Google Workspace organizational structure](https://support.google.com/a/answer/4352075?hl=en) distinguishes inherited settings from local overrides. CRM sites have independent saved lists. A one-time copy preserves local editing and avoids silently applying changes to future sites. True inheritance would need explicit override and reset controls.
- [GitHub Copilot enterprise policies](https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-copilot-in-your-enterprise) distinguish feature availability from how a feature is governed. Selecting models leaves Ask AI enablement, credentials, providers and high-effort model configuration intact.

## Decisions for further work

1. Add an owner-only pending invitation queue if administrators need to find expiring invitations without knowing an email. Keep addresses out of URLs and limit resends to a specific site.
2. Add a cross-site usage report before introducing AI budgets. Report the time range, site and currency explicitly. An unavailable measurement must remain distinguishable from zero usage.
3. Consider inherited model defaults only with explicit site opt-in, an exception list, a preview of affected sites and versioned rollback. The current flow writes independently to each selected site. A retry can overwrite another owner's intervening edit, so refresh before retrying if others are editing.
4. Keep service credentials, domains, mail senders, billing, customer data and role assignments site-specific. They have different owners, approval requirements or security consequences.
