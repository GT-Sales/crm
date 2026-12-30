# Admin browser checks

Two suites, both run in CI.

## Shell (`shell.spec.ts`)

The public sign-in, invitation, denial and recovery routes at desktop and
mobile widths, and proof that a deployment without an authenticated,
configured staff session never renders the workspace shell. Run
`pnpm --filter admin build`, then `pnpm run test:e2e` from the repository root;
Playwright starts the production server itself.

## Lead journeys (`leads.spec.ts`)

Staff working leads in a real browser against the real backend: the inbox's
type tabs, counts and search; a board move that survives a reload; the lead
page's assignment, note and task; completing that task from My tasks; the
Tasks board moving a task by status and by date and keeping its layout; the
archive and restore; ticked SIM orders exported to Excel (a real download);
custom properties, saved views and plans; and a SIM order
taken from Pending to Activated: the passport approved, the Dispatched and
Activated automations switched on and queuing their emails, and a template
edited, previewed and saved; and a customer's change request from the website's
tracking (a new phone and arrival date, seeded as the website's credential)
approved on the lead page.

`pnpm --filter admin test:e2e:leads` builds the admin into `.next-e2e` with a
browser-test session seam, then `playwright.leads.config.ts` starts two
servers: the backend harness (`apps/backend/tests/e2e/harness.ts`) on 4100
against the disposable `gt_sales_crm_e2e_test` database, and the e2e admin
build on 3101. The harness runs the real app, routes, authorization store,
stores and RLS; its one seam is a stub session verifier that admits one seeded
owner for a fixed token, because CI has no Supabase Auth project. Email goes
through the fake provider and documents are reviewed against an in-memory object
store (nothing is uploaded or opened). Each start resets and reseeds the e2e
sites.

The seam is compiled out of every normal build (CI greps for it), and
`next.config.ts` refuses to build it for a deployment. Locally the suite needs
Postgres on `localhost:5432` with a `gt_sales_crm_e2e_test` database
(`createdb gt_sales_crm_e2e_test`). A journey with real Supabase sign-in still
belongs in a staging run.

## AI assistant (`ai-assistant.spec.ts`)

Included in `test:e2e:leads`, using that suite's real backend and disposable
database. Only the model is synthetic. Covers both themes at 375/1440 px,
streaming and sources, Stop/New chat, repeated focus restoration, and preserving
an unsaved note behind desktop/mobile lead panels. The normal shell config
excludes this authenticated suite. No Gateway key or live model is needed.

## Automation builder (`automation-builder.spec.ts`)

Included in `test:e2e:leads`, on the seeded "Verified follow-up" flow. It sets
the flow's switch itself and leaves it off, so it depends on no lead journey.
It stays out of the serial lead journeys because a serial retry reruns the
whole file against data the first pass already changed: one slow step there
would fail journeys that cannot pass a second time.

## Mail (`zz-mail.spec.ts`)

Included in `test:e2e:leads`, last. It makes its own customers and emails
(`POST /__e2e/mail` on the harness): replies first, search by an email's
words, the AI summary and reply, a kept draft, sending, and the phone layout.

## Ask AI's wider cards (`zz-ai-wide-cards.spec.ts`)

Included in `test:e2e:leads` (and kept out of the shell config). One journey
per wider card kind, each ending in the app itself: a stage move with its
dispatch or activation details (the card shows the default date as today and
no unchanged detail), lead details (a card with nothing to type offers no
Edit), task assignment and edit, a template email, archive and restore (the
restore from the archived lead's own page), an automation switched off, an
email naming another customer, a member whose role changes while a card is
open (only the card is refused; the chat stays), and the wider reads. Every
journey makes its own leads through the website's intake, and the file sorts
last (`zz-`) so the lead counts the other suites assert are unchanged when it
runs. Besides the session verifier the harness has a second token for the
seeded colleague (an Agent, stored as `leads`) and one test-only route in front of the app,
`POST /__e2e/colleague-role`, that changes that colleague's role on CanadaWide.

## Google redirect rehearsal

The optional Google tests use only reserved test domains, intercept the Auth and CRM calls in Playwright and run the installed browser SDK. Use a clean local checkout with no deployment or test bearer variables. Run from the repository root with Playwright Chromium installed.

```sh
export NEXT_PUBLIC_GOOGLE_SIGN_IN=true
export NEXT_PUBLIC_SUPABASE_URL=https://staff-auth.example.test
export NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-only
export NEXT_PUBLIC_API_BASE_URL=https://staff-api.example.test
pnpm --filter admin build
pnpm --filter admin exec playwright test google-sign-in.spec.ts
```

Unset these variables and rebuild before using real services.
