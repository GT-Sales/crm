# Staff UI review on new-ui

## Scope and design decisions

The review covers the 47 staff page entries, including redirects, sign-in,
site workspaces and Central. The storefronts, API, permissions, outbox, schema
and migrations stay on the existing release. No new information is required
to open a page or use an existing workflow.

The source is [AffectUI](https://github.com/Md-Takibuddin/AffectUI/tree/b36db1dde0932012f642074d63e02772d9e1efa8).
The catalog at that revision contains 145 standalone components, 62 screens,
16 blocks, 31 illustrations and 11 motion examples. The Clean CRM and Kanban
screens guided record density, the inset shell guided navigation and the
metrics dashboard guided summary cards. The onboarding patterns inform the
split sign-in screen. Demo records and demo data operations stay out of the CRM.

- The Clean Badge, Empty State, Kbd, Segmented Control, Spinner, Stat Card
  and Thinking Loader in `apps/admin/src/components/affect` use the React
  adaptations from [Hermes UI](https://github.com/Md-Takibuddin/hermes-ui)
  with local typing, accessibility and theme adjustments.
- Shared Radix controls retain keyboard navigation, dialog focus and form
  behavior. The admin maps AffectUI tokens to CRM surfaces, borders, text,
  feedback and site-specific brand colors in `crm-theme.css`.
- Appearance offers Light, Dark and System. The choice stays in the browser
  and applies before paint. No business data belongs in that preference.
  Reduced motion follows the device setting.
- Dark surfaces are neutral grays, each layer a step lighter: frame and board
  columns, page, card, section title, menu, hover. The accent is lifted only
  about a third toward white, further where 4.5:1 text contrast needs it.

## Coverage and review sequence

Paths in the second and third groups are relative to `/w/[workspace]`.
The last group uses `/central`. Check layouts at phone and desktop widths,
in both themes, with the navigation expanded and collapsed.

| Group          | Routes                                                                                                                            | Check                                                                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry (7)      | `/`, `/login`, `/login/verify`, `/login/google/callback`, `/recovery`, `/join`, `/denied`                                         | Sign-in, verification, invite and recovery instructions, access feedback, keyboard focus and narrow screens. Keep callback tests local.                                  |
| Workspace (15) | root, `dashboard`, `analytics`, `reports`, `reports/sources`                                                                      | Site redirect, date and scope filters, totals, chart alternatives, source-report links and disconnected analytics.                                                       |
|                | `leads`, `leads/[leadId]`, `tasks`, `mail`                                                                                        | Search stays in a request body. Check saved views, board to filtered table, selection, record panel, full page, orders, export, follow-ups and focus after closing mail. |
|                | `hiring`, `hiring/applications/[applicationId]`                                                                                   | Jobs, applications, filters and reset, attachments and stage actions for authorized hiring staff.                                                                        |
|                | `automations`, `automations/[key]`, `chat`, `chat/[conversationId]`                                                               | Canvas, branches, drafts, archive retry, chat history, effort, streaming, attachments and cancellation. Both chat addresses share the layout.                            |
| Settings (11)  | `settings`, `settings/team`, `settings/branding`, `settings/integrations`, `settings/jobs`                                        | Section navigation, invitations, roles, brand preview, credentials and background-job state.                                                                             |
|                | `settings/plans`, `settings/plans/properties`, `settings/properties`, `settings/email`, `settings/ai-usage`, `settings/ai-models` | Plan and record editors, field order, email templates, usage periods and model selection.                                                                                |
| Central (14)   | root, `sales`, `activity`, `sites`, `sites/[slug]`, `staff`, `staff/activity`                                                     | Check the separate Central grant, cross-site totals, site and staff lists, detail links and activity filters.                                                            |
|                | `settings`, `ai-models`, `ai-usage`, `branding`, `email`, `jobs`, `plans`                                                         | Confirm Central scope and selected site when reusing settings screens.                                                                                                   |

## Working layout

- Leads: the Table and Board switch sits in the toolbar. The Saved views menu
  opens, renames, deletes and saves views.
- Open lead: Previous and Next follow the list on screen. In the table they
  cross pages; on the board they go column by column, skipping hidden and
  collapsed columns.
- Timeline: each entry shows its own icon, and a filter offers Notes, Emails
  and Changes where the lead has them.
- Dashboard: Follow-ups due comes first, above the figures. Board cards name
  the plan, which Display properties can hide.

## Answering a click at once

- A stage, assignee or note shows on the click and saves behind it; a refused or lost save puts it back with a message.
- Moving an applicant to Rejected asks first, in the panel and on the board, because it can email them.
- The first open of a new lead clears its badge and refreshes the counts. It does not read the list again.
- Leads, dashboard, tasks and hiring draw what they last showed and ask the backend again behind it. Kept answers live in memory and go when the signed-in person changes.
- Resting the pointer on a row reads that record ahead, except on a slow connection.

## Preview boundaries

The separate Railway project **GT Sales CRM UI Preview** uses the
`preview` environment, service `gtcl-crm-new-ui`, branch `new-ui` and
[generated login](https://gtcl-crm-new-ui-preview.up.railway.app/login).
The environment override in `railway.json` selects the admin Dockerfile,
port 3000 and the login health check. Sleep is enabled between reviews.

**Real records are connected.** Even opening a lead can mark it as read.
Saves, invitations, exports, messages, automation changes and deletions have
their normal effects. Use local disposable test data for write tests.

The preview uses the same public Supabase configuration and staff API as the
live app. Sign in with email and password and the usual verification step.
The Google button is visible but disabled on the preview for design review.
Use the live site for emailed account links. Production redirects are unchanged.

Only the preview uses a same-origin Next route for staff requests, join
checks and health. The destination comes from the configured HTTPS API
origin. The route forwards bearer and request metadata, strips cookies,
rejects redirects and disables response caching. Standard production builds
continue to contact the API directly. See [environment](../ENV.md) for
the build settings. Never give the admin database credentials.

To retire the review, remove the preview service and its domain in the
separate Railway project. Leave the production project, Coolify, Supabase
and the live Git branch alone.

## Separate proposals

- Per-staff synchronized display preferences would need preference storage.
- A sandbox with fake leads and outbound actions disabled would allow
  unattended exploratory testing without affecting customers.
- Approval history and rollback for automation and template versions would
  require an API and an audit model. They are outside this visual update.

## Review evidence

- Local browser runs covered 98 distinct journeys across reruns. These include
  72 staff workflows against the disposable backend, 16 public shell checks
  and 10 sign-in and recovery scenarios with intercepted synthetic services.
- The first repository test run had timeouts, outdated assertions, incomplete
  fixtures and local database configuration failures. All failed cases passed
  on targeted reruns. The local Postgres 17 cluster used UTC and password
  authentication. No production migrations or write tests were run.
- Live preview smoke checks covered the sign-in form at 390 and 1440 pixels,
  the live-data warning, the signed-out redirect, the health endpoint and a
  401 for an unauthenticated workspace request. Authenticated journeys were
  exercised with synthetic accounts locally.
