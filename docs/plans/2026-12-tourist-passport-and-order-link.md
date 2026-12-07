# Plan: tourists need only a passport, and one-click order links

Status: **agreed with the owner on 7 Dec 2026, not started.** Written for the
AI agent (or person) who builds it. Every decision below was put to the owner
and accepted; do not reopen one without asking them.

Two repositories are involved:

| Short name | Repository                     | Local clone (in the planning session) | Rules to read first                     |
| ---------- | ------------------------------ | ------------------------------------- | --------------------------------------- |
| **CRM**    | `GT-Sales/crm`                 | `/home/user/crm`                      | `AGENTS.md`, `docs/ARCHITECTURE.md`     |
| **GCS**    | `Md-Takibuddin/Get-Canada-Sim` | `/home/user/get-canada-sim`           | `AGENTS.md` (Next.js 16 warning on top) |

Paths below start with the short name (`CRM:` or `GCS:`). Line numbers were
true on 7 Dec 2026 (CRM `fc949ab`, GCS `ef72a59`); search by name if they
moved.

---

## 0. Ground rules for the builder

1. Read both `AGENTS.md` files before touching code. They hold rules that
   are easy to break (CRM rules 1–9; GCS critical invariants 1–8).
2. Work on a feature branch in each repository (`claude/<topic>`), open **one
   PR per repository**, and stop there. **Never push or merge to `main`**:
   pushing `main` deploys to production in both repositories.
3. **Never apply the CRM migration yourself.** Write it, test it locally,
   and document it in `CRM: docs/RUNBOOKS/database.md` and `CRM:
docs/HANDOFF.md` §3 for the owner to apply.
4. Release order: **CRM first** (migration, then deploy), **GCS second**. The
   GCS changes must be harmless while the CRM is still on the old version
   (see §3.7).
5. Before each commit: CRM `pnpm run typecheck && pnpm run lint && pnpm run
format` and the tests; GCS `npm run lint && npm test && npm run build`.
   Regenerate `CRM: docs/api/openapi.json` after a contract change
   (`pnpm --filter @gt-sales/contracts build`); CI diffs it.
6. One change per commit, messages that explain why. No customer data, keys
   or internal URLs in code, comments, tests or commits.
7. Two tasks, independent of each other. Build and ship **Task 1 first** (it
   is small); Task 2 can follow in the same PRs or separate ones.

---

## 1. Background the builder needs

### 1.1 How documents work today

- A Get Canada Sim order is a CRM lead of type `sim_order`. Its form payload
  holds `permitType`, one of `newcomer`, `student`, `worker`, `tourist`
  (`CRM: packages/contracts/src/lead-types.ts:48`,
  `SIM_ORDER_PERMIT_TYPES`).
- **Super Visa is stored as `tourist`.** The checkout shows both cards but
  sends the same value (`GCS: src/app/order/OrderForm.tsx:29-30`). The owner
  decided both get the new rule, so **no new permit type** is added.
- The documents are `passport` and `visa` (the website calls the visa
  `permit` in its own code: `GCS: src/app/order/actions.ts:876` maps
  `permit → visa`).
- Three places decide which documents an order needs:
  1. **What the customer is asked for on `/track`:** the CRM lists, per
     order, the document states it wants. For every `sim_order` it lists
     both `passport` and `visa`, whatever the plan says
     (`CRM: apps/backend/src/tracking/store.ts:219`,
     `customerRequiredDocuments`, used at `:293`). The website shows a
     document the CRM does not list as **Optional**, but only when the order
     has a frozen plan; with no frozen plan (imported orders) it shows both
     as required (`GCS: src/lib/crm-tracking-map.ts:56-67`,
     `documentState`).
  2. **The staff documents check:** a move into a gated stage (`delivered`,
     `activated`) needs every type in the frozen plan's
     `requiredDocuments` to have an approved current file
     (`CRM: apps/backend/src/leads/documents-check.ts`,
     `findMissingDocuments`). It is called from
     `CRM: apps/backend/src/leads/work-writes.ts:597`,
     `CRM: apps/backend/src/leads/work-store.ts:416` and
     `CRM: apps/backend/src/ai/card-store.ts:605`, each with
     `required: plan?.requiredDocuments ?? []`.
  3. **Staff screens that say what is missing:**
     `CRM: apps/admin/src/components/leads/lead-attention.tsx:69`
     ("Missing: …") and the review queue's `required` flag
     (`CRM: apps/backend/src/documents/review-queue.ts:45`, in SQL).
- **Checkout** asks for documents only on the partner variant (a visitor
  with a valid `?ref=`): passport and "Photo of your Visa", both required
  (`GCS: src/app/order/OrderForm.tsx:611-628`, server check
  `GCS: src/app/order/actions.ts:476-491`).
- The confirmation page and the confirmation email both say "a copy of your
  passport and your visa or permit"
  (`GCS: src/app/order/confirmation/page.tsx:60-79`,
  `GCS: src/lib/email.ts` around lines 469, 503, 653-672, 788-791).

### 1.2 How signing in to `/track` works today

- `CRM_ORDERS=on` in production since about 12 Nov 2026: the checkout writes
  orders to the CRM. Whether `CRM_TRACKING=on` is set is not recorded; the
  owner said to build Task 2 for CRM tracking only.
- With `CRM_TRACKING=on`, `/track` signs in with a CRM code: the website asks
  the CRM to email a six-digit code, the customer types it, and the CRM
  answers a **grant**: a stateless HMAC-signed token valid 30 minutes, bound
  to the site and the verified email
  (`CRM: apps/backend/src/tracking/secrets.ts:106`, `signTrackingGrant`;
  `TRACKING_GRANT_TTL_MS` in `CRM: packages/contracts/src/tracking.ts:56`).
  The website keeps it in the httpOnly cookie `canadaesim_track_grant`
  (`GCS: src/app/track/auth.ts`, `setTrackGrant`) and sends it as
  `X-Customer-Grant`. The CRM lists every submitted order of that email on
  that site (`CRM: apps/backend/src/routes/tracking.ts:350`).
- **Document uploads on `/track`** are part of a change request: the
  upload intent is created `held: true`, finalize joins it to the order's
  pending change request, and staff approve it on the lead page
  (`CRM: apps/backend/src/routes/tracking.ts:393-470`;
  `GCS: src/app/track/crm-track.ts:327-380`). Uploads are allowed only
  while the order is changeable (`isChangeable`: `pending`, `verified`,
  `on_hold`).
- **The confirmation email's button** points to
  `/track/continue?t=<token>` (`GCS: src/lib/email.ts:506-512`). The token is
  a website JWT (`scope: track-link`, 14 days, `createTrackLinkToken` in
  `GCS: src/app/track/auth.ts`). Since audit GCS-10 it **does not sign in**:
  it only remembers the email, and `/track` shows "Send my code"
  (`GCS: src/app/track/crm-track.ts:125`, `redeemTrackLink`). It was
  removed because a reusable 14-day link in a URL opened every order of the
  email (forwarded mail, logs), and because an attacker could send a victim
  the attacker's own link so the victim uploaded their passport into the
  attacker's order.
- **The confirmation page's button** is a plain link to `/track`
  (`GCS: src/app/order/confirmation/page.tsx:157`). The page knows the order
  from the `ms_order` cookie, which lives **15 minutes** (`maxAge: 900`,
  `GCS: src/app/order/actions.ts:803`).
- A draft grant (`gtdg_…`) stops working once the lead is submitted
  (`CRM: apps/backend/src/leads/store.ts:545-547`, `draft_submitted`), so a
  link cannot be asked for with the draft grant after the submit. It must
  come back **in the submit's own answer**.

---

## 2. Task 1: a tourist needs only a passport

### 2.1 What the owner decided

| #   | Decision                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------- |
| T-1 | `permitType = tourist` (which includes Super Visa) needs **only the passport**. No new permit type.                     |
| T-2 | Checkout (partner variant): the visa upload is **hidden** for tourists.                                                 |
| T-3 | `/track`: the visa still shows for tourists, labelled **Optional**; a tourist may upload one.                           |
| T-4 | Staff can move a tourist's order into Delivered or Activated with **only the passport approved**: no visa, no override. |
| T-5 | The rule applies to **existing** tourist orders too, imported ones included. It is computed every time, never stored.   |
| T-6 | The confirmation page and email say **"your passport"** for tourists instead of "passport and visa / permit".           |
| T-7 | The checkout question "Have you got your visa?" **stays as it is**.                                                     |
| T-8 | If a change request changes the permit type, the rule follows the new value (it is computed from the current form).     |

### 2.2 CRM changes

**One shared rule, in contracts.** Add to
`CRM: packages/contracts/src/lead-types.ts` (next to
`SIM_ORDER_PERMIT_TYPES`):

```ts
/** Permit types for which a SIM order needs no visa (owner, 7 Dec 2026). Super Visa is sent as `tourist`. */
export const SIM_ORDER_PASSPORT_ONLY_PERMIT_TYPES = ['tourist'] as const;

/**
 * The document types one lead must have, after the permit-type rule: a
 * `sim_order` whose form says `permitType: tourist` needs no `visa`.
 * Every other lead type and permit type: `required` unchanged.
 */
export function requiredDocumentsFor(
  leadType: string,
  form: unknown, // the lead's form payload; read `permitType` defensively
  required: readonly string[],
): string[];
```

Keep it pure, order-preserving and deduplicated. Read `permitType` with a
type check (`typeof form === 'object' && form !== null`), never trust its
shape. Export it from the contracts index. Unit-test it in
`CRM: packages/contracts/src/lead-types.test.ts` (or the nearest existing
test file): tourist drops `visa` and keeps `passport`; other permit types
and a missing or odd `permitType` keep everything; other lead types are
untouched; order and duplicates.

**Use it everywhere a required list is built:**

1. `CRM: apps/backend/src/tracking/store.ts:219` `customerRequiredDocuments`:
   pass the lead's form and return
   `requiredDocumentsFor('sim_order', form, CHANGE_REQUEST_DOCUMENTS)` for a
   `sim_order`. The order's form is already read at `:284`
   (`permitType: read(permitTypeValue, form['permitType'])`); reuse that row.
   Result: a tourist's order lists only `passport`, so the website shows the
   visa as Optional (T-3).
2. `CRM: apps/backend/src/leads/work-writes.ts:597`,
   `CRM: apps/backend/src/leads/work-store.ts:416`,
   `CRM: apps/backend/src/ai/card-store.ts:605`: wrap
   `plan?.requiredDocuments ?? []` in `requiredDocumentsFor(lead.leadType,
lead.form/payload, …)`. Find the variable holding the lead's form payload
   in each function; load it if the query does not select it yet (add it to
   the select, do not add a second query). T-4.
3. `CRM: apps/backend/src/documents/review-queue.ts:45`: the SQL `required`
   flag. Add the same rule in SQL:
   `and not (l.lead_type = 'sim_order' and l.payload->>'permitType' = 'tourist' and f.document_type = 'visa')`
   (check the real column names: the form payload column on `app.leads`).
   Add a comment pointing to `requiredDocumentsFor` so the two stay in
   step.
4. `CRM: apps/admin/src/components/leads/lead-attention.tsx:69`: compute
   `required` with `requiredDocumentsFor(lead.leadType, <form>, …)` using
   whatever form data the lead page already has. If the admin's lead object
   does not carry the form's `permitType` there, read it from the same
   place the lead record shows the "Visa / permit type" property.
5. Anything else that lists required documents: run
   `grep -rn "requiredDocuments" apps packages --include=*.ts --include=*.tsx`
   and check each hit. The plan editor (Settings → Plans) is **not**
   changed: a plan still lists passport and visa; the permit rule is applied
   on top.

**Tests (CRM):**

- `CRM: apps/backend/tests/tracking-store.integration.test.ts`: a tourist
  `sim_order` lists only `passport`; a student's lists both.
- The stage-move tests (search `findMissingDocuments` or `documents` in
  `apps/backend/tests/`, for example the work-store integration suite): a
  tourist order with only an approved passport moves to `delivered`; a
  student's does not (`documents` gate refusal unchanged).
- Admin: `lead-attention.test.tsx`: a tourist missing only the visa shows
  no "Missing" chip.
- Integration tests must stay re-runnable (AGENTS.md rule 9).

**Docs (CRM):** `docs/ARCHITECTURE.md` §6.3 (documents check) and §6.6
(what tracking lists): one sentence each about the tourist rule.
`docs/PLAN.md` §1.2: a row "7 Dec 2026 | A SIM order whose permit type is
Tourist (Super Visa included) needs only the passport."

No migration for Task 1.

### 2.3 GCS changes

1. **Checkout form**, `GCS: src/app/order/OrderForm.tsx` around 611-628: in
   the partner variant, render the `permit` `FileField` only when the
   permit type chosen in step 1 is not `tourist` (the step-1 value is
   already in the component as `mappedPermitType` / the draft; Super Visa
   maps to `tourist`, line 39). Change the section note to say "your
   passport" when the visa is hidden.
2. **Checkout server check**, `GCS: src/app/order/actions.ts:476-491`: the
   `permit` file is required on the partner variant **unless**
   `values.permitType === "tourist"`. For a tourist, ignore a `permit` file
   if one is sent anyway (do not upload it, in either the CRM path at
   `:875-886` or the old Supabase path at `:578`). Server-side validation
   stays the source of truth (GCS invariant 3).
3. **`/track`, orders with no frozen plan**, `GCS: src/lib/crm-tracking-map.ts`
   `documentState`: today an unlisted document of an order with no frozen
   plan is `missing`. Make the visa `null` (Optional) when
   `order.details.permitType === "tourist"`. Passport stays required.
   (Orders with a frozen plan need no website change: the CRM stops listing
   the visa.)
4. **`/track` copy**, `GCS: src/app/track/TrackOrders.tsx:165-180` and the
   upload hint near `:1122`: when the visa is optional for a tourist, the
   hint says something like "Not needed for tourist visas. Upload it only
   if you have one." Check `readiness()` (`:194`) counts only required
   items, so a tourist with an approved passport shows 100% for documents.
5. **Confirmation page**, `GCS: src/app/order/confirmation/page.tsx`: the
   page needs to know the order is a tourist's. Add `permitType` (or a
   boolean `passportOnly`) to the `ms_order` cookie written at
   `GCS: src/app/order/actions.ts:790-803`. Then `docsAsk` and the "Upload
   your documents" step say "a copy of your passport" for tourists. Read
   the cookie defensively (an old cookie has no such field: fall back to
   today's text).
6. **Confirmation email**, `GCS: src/lib/email.ts`: add the same flag to the
   `order_confirmation` payload (built at `GCS: src/app/order/actions.ts:755-767`)
   and use it in both the HTML and the plain-text versions (around lines
   469, 503-504, 653-672, 788-791). An outbox row queued before the release
   has no flag: default to today's text.
7. **Old Supabase `/track` mode** (`CRM_TRACKING` off) only shows old orders
   read-only: no change.

**Tests (GCS):** extend `scripts/test-crm-checkout.mts` (tourist partner
order submits with a passport only; a non-tourist without a visa is still
refused; a tourist's stray visa is not uploaded) and
`scripts/test-crm-tracking.mts` (tourist with no frozen plan: visa Optional,
passport required). If the email has a test, extend it; otherwise add checks
to the closest existing file.

**Docs (GCS):** `AGENTS.md` "Data flow" (documents paragraph) and the tests
table rows you touched.

---

## 3. Task 2: one-click sign-in from the confirmation page and email

### 3.1 What the owner decided

| #    | Decision                                                                                                                                                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L-1  | Built for `CRM_TRACKING=on` only. The old website-only `/track` keeps today's behaviour.                                                                                                                         |
| L-2  | A link opens **only its own order**, never the other orders of the same email.                                                                                                                                   |
| L-3  | Clicking the email button **signs in directly**, no extra page. The link works every time until it expires (mail scanners that open links cannot use it up).                                                     |
| L-4  | The order page then shows a clear banner: **"Order MS-123 · j•••@gmail.com · Not you?"**; "Not you?" signs out.                                                                                                  |
| L-5  | A link session can **see the order and upload documents**. Changing details (name, phone, plan, delivery, addresses, dates, permit type) still needs the emailed code.                                           |
| L-6  | When a link-session customer asks to change details, the page says **"To change your details, we'll email a code to j•••@gmail.com"** and sends it from there; after the code they have the normal full session. |
| L-7  | A link works for **30 days**, or until the order is **completed or cancelled**, whichever is first. Each click gives a **30-minute** session, like a code sign-in.                                               |
| L-8  | The **CRM issues** the link when the order is submitted, stores only a hash, ties it to the one order and can revoke it.                                                                                         |
| L-9  | Only the **confirmation page** button and the **order confirmation email** button use it, and they land on **that order's documents**. Other emails ("View your order") stay plain `/track`.                     |
| L-10 | Emails already sent keep today's behaviour (`/track/continue`: remember the email, "Send my code").                                                                                                              |
| L-11 | The lead's CRM timeline records **"Customer opened their order from the email link"**, at most once an hour per order.                                                                                           |
| L-12 | A website switch `CRM_ORDER_LINKS=on`. Off (or unset) = exactly today's behaviour.                                                                                                                               |
| L-13 | The confirmation page button signs in with one click **for the 15 minutes** the page knows the order (`ms_order`). The cookie is **not** made longer-lived.                                                      |

Security rule added in planning (not a separate owner question, but follows
from L-2/L-8): **when staff change an order's contact email, every link of
that order is revoked** (a link sent to a mistyped address must stop
working once the address is corrected).

### 3.2 Flow, end to end

```
checkout step 2 (GCS submitOrder, CRM path)
  └─ PATCH /api/v1/website/leads/:id   { submit: true, issueOrderLink: true, … }
        CRM: submit as today; in the same transaction create one row in
             app.tracking_order_links and answer orderLink { token, expiresAt }
  ├─ email payload.orderLinkToken = token   → button  https://getcanadasim.com/track/open?l=<token>
  └─ cookie  ms_order_link = token (httpOnly, path /track, maxAge 900)
                                             → page button  /track/open   (no token in the URL)

GET /track/open[?l=…]   (GCS route handler)
  └─ POST /api/v1/website/tracking/order-links/redeem  { token }
        CRM: check hash, site, not revoked, not expired, order still open;
             record the timeline entry (≤ 1/hour); answer
             { grant { token, expiresAt }, reference, maskedEmail }
  ├─ setTrackGrant(grant, …, { orderOnly: true, reference, maskedEmail })
  └─ redirect 303 → /track#order-<reference>-documents
```

### 3.3 CRM changes

**Migration `0050`** (0048 and 0049 are not applied yet; this one follows
them so the tracker stays in order). Generated part from
`packages/db/src/schema.ts`, plus the custom companion
(`drizzle-kit generate --custom`) with grants, `FORCE ROW LEVEL SECURITY`
and the backup reader policy, exactly like the other tenant tables (rule 3;
copy the pattern from the most recent table added).

```
app.tracking_order_links
  id              uuid pk default gen_random_uuid()
  workspace_id    uuid not null  → workspaces, (workspace_id, lead_id) → leads on delete cascade
  lead_id         uuid not null
  token_hash      text not null   unique   -- keyed hash, never the token
  expires_at      timestamptz not null      -- created_at + 30 days
  last_opened_at  timestamptz null          -- drives the once-an-hour timeline entry
  revoked_at      timestamptz null
  created_at      timestamptz not null default clock_timestamp()
  index (workspace_id, lead_id)
  tenantPolicy + backupReadPolicy, FORCE RLS, grants to app_runtime (select, insert, update)
```

Add it to the operational pruning (`app.prune_operational_rows`, only runs
with `OPERATIONAL_RETENTION_ENABLED`) to delete rows expired for more than
30 days, if that function is the place similar rows are pruned; otherwise
note it as a follow-up in HANDOFF §4. Add the table to
`ARCHITECTURE.md` §3 (CRM group) and the table count. Add a seed/test that
touches it (rule 3).

**Token.** `gtol_` + 32 random bytes, base64url (same style as `gtdg_`).
Store `token_hash` with the same keyed-hash helper the draft grants or the
site credentials use (find it in `CRM: apps/backend/src/leads/store.ts`
around `:405` or `CRM: apps/backend/src/website/`), never a plain SHA of
the token. The token is never logged.

**Issue on submit.** `CRM: apps/backend/src/routes/website.ts` `PATCH
/leads/:leadId` (`:375`) and the update path in
`CRM: apps/backend/src/leads/store.ts` (`:830-892`):

- Request: optional `issueOrderLink: true` in the body schema
  (`CRM: packages/contracts/src/leads.ts`, the website update request). It
  is only honoured when `submit: true`, the lead type is `sim_order`, and
  the site key has the `tracking` scope; otherwise it is ignored (not an
  error), so a website on an old key still submits.
- Response: `orderLink: { token, expiresAt } | null` added to the website
  update response schema. `null` when not asked for, not allowed, or the
  tracking secret is unset.
- Created **in the submit's transaction**, after the submit succeeded.
- **Idempotent replay** (`replayed: true`): issue a **new** link (a new
  row); the earlier one stays valid. Do not store the token to replay it.
- Also allowed for a rescued checkout? No: only the website's own submit
  asks for one.

**Redeem.** New route in `CRM: apps/backend/src/routes/tracking.ts`, same
guard as the others (`requireWebsiteCredential`, `requireScope('tracking')`,
rate limits):

```
POST /api/v1/website/tracking/order-links/redeem
  body    { token: string }                         (strict schema, max length)
  200     { grant: { token, expiresAt }, reference, maskedEmail, requestId }
  404     order_link_invalid   (unknown, wrong site, revoked, expired, order archived/restricted,
                               order at completed or cancelled, not a submitted sim_order)
  409     feature_not_ready    (TRACKING_HASH_SECRET unset, as the other tracking routes)
  429     rate_limited
```

- Every refusal looks the same (`404 order_link_invalid`), as the grant
  check already does for forged and expired grants.
- Rate limits: per visitor and per endpoint, like `/tracking/verify` (add
  `RATE_LIMIT_TRACKING_*`-style budget or reuse the verify bucket; document
  any new variable in `docs/ENV.md`).
- `reference` is the lead's `externalRef` (`MS-<n>`).
- `maskedEmail`: first character of the local part, `•••`, `@`, the full
  domain (`j•••@gmail.com`). Built server-side from the contact's current
  email; the full email is **not** returned.
- Timeline: when `last_opened_at` is null or more than an hour old, write a
  `lead_activities` row `kind: 'system'`,
  `data: { event: 'order_link_opened' }`, no `body`, and set
  `last_opened_at`, in one transaction. No email or token in `data`, logs or
  audit (rule 7). Add the event's words to the admin timeline
  (`CRM: apps/admin/src/components/leads/lead-timeline.tsx`, where
  `customer_replied` is worded) and to Ask AI's event words
  (`CRM: apps/backend/src/ai/lead-record.ts:94-96`):
  "Customer opened their order from the email link".

**An order-only grant.** Extend the grant
(`CRM: apps/backend/src/tracking/secrets.ts`):

- `signTrackingGrant` takes an optional `leadId`; the body becomes
  `{ v: 2, workspaceId, emailHash, sealedEmail, exp, leadId? }`. Keep
  accepting `v: 1` grants (they are in customers' cookies for up to 30
  minutes across the deploy).
- `TrackingGrantIdentity` gains `leadId?: string`. Present = an order-only
  grant.
- The email sealed into an order-only grant is the lead's current contact
  email at redeem time (it keeps the per-email write limits working).
- Unit tests in `CRM: apps/backend/tests/tracking-secrets.test.ts`: v1 still
  verifies; v2 with `leadId` round-trips; a tampered `leadId` fails.

**Enforce it** in `CRM: apps/backend/src/tracking/service.ts` and the routes:

| Route                                                  | Full grant (code) | Order-only grant (link)                                   |
| ------------------------------------------------------ | ----------------- | --------------------------------------------------------- |
| `GET /tracking/orders`                                 | all orders        | only `leadId` (filter in `listOrders` / the store query)  |
| `POST /tracking/orders/:ref/uploads/intents`, finalize | allowed           | allowed only when `:ref` resolves to `leadId`             |
| `POST /tracking/orders/:ref/changes`                   | allowed           | **`403 verification_required`**, nothing written          |
| any route, another order's reference                   | as today          | `404 order_not_found` (`resolveLead` must match `leadId`) |

Add `verification_required` to the domain error codes in contracts.
Finalize with an order-only grant may create a change request **that holds
only documents** (that is how a document upload works today); it must not
carry field changes.

**Upgrade to a full session (L-6).** The website never learns the full
email from a link, so two routes let an order-only session ask for and use a
code by order reference. Same guard and limits as `/tracking/code` and
`/tracking/verify`:

```
POST /api/v1/website/tracking/orders/:reference/code     X-Customer-Grant: <order-only grant>
  200  { status: 'code_sent', requestId }   -- code mailed to the order's current contact email,
                                              same challenge table, lifetime, tries and limits as /tracking/code
POST /api/v1/website/tracking/orders/:reference/verify   X-Customer-Grant: <order-only grant>
  body { code }   (six digits, strict)
  200  { grant, email, requestId }          -- a full (email) grant, and the normalized email it is bound to
  4xx  as /tracking/verify
```

Both refuse a full grant or a reference other than the grant's `leadId`
(`404 order_not_found`). Returning the full email here is fine: the
customer has just proved they hold the inbox. Reuse the code-sending and
checking functions in `CRM: apps/backend/src/tracking/service.ts`; do not
copy them. Add both to the contracts and the OpenAPI document.

**Revocation.**

- When the order reaches `completed` or `cancelled`, redeem refuses (checked
  at redeem time; no job needed).
- When staff change the lead's contact email (the contact edit in
  `applyLeadUpdate`, `CRM: apps/backend/src/leads/work-writes.ts:506`, and
  any change-request approval that could touch it), set `revoked_at` on the
  lead's open links in the same transaction.
- Archive or restriction of the lead: redeem refuses (as the order listing
  already hides them).
- An order-only grant already handed out keeps working for its remaining
  30 minutes at most; that is accepted (grants are stateless).

**Tests (CRM):**

- `tracking-flow.integration.test.ts` / `tracking-routes.test.ts`: submit
  with `issueOrderLink` answers a link; without the `tracking` scope it
  answers `null`; redeem answers a grant whose listing holds one order; the
  same email's other order is not listed and `404`s by reference; changes
  are `403 verification_required`; an upload intent and finalize work;
  expired, revoked, completed, cancelled, archived and another site's link
  are all `404 order_link_invalid`; replayed submit gives a second working
  link; the timeline gets one entry for two redeems within the hour; a
  contact email change revokes.
- Upgrade: with an order-only grant, `/orders/:ref/code` sends a code to
  the order's email and `/orders/:ref/verify` with it answers a full grant
  and the email; a wrong code counts a try; another reference or a full
  grant is `404`.
- Re-runnable on a persistent local database (rule 9).

**Docs (CRM):** `ARCHITECTURE.md` §2 website routes table (the redeem row
and the `issueOrderLink` note), §3 tables, §6.6 (order links: one order,
30 days, upload only, revoked on email change). `PLAN.md` §1.2 rows for
the decisions L-2, L-3, L-5, L-7 (date 7 Dec 2026). `HANDOFF.md` §3:
"Migration 0050 not applied" with the how. `RUNBOOKS/database.md`: the
0050 section (paste instructions and tracker row, like 0048/0049).
Regenerate `docs/api/openapi.json`.

### 3.4 GCS changes

**Switch.** `GCS: src/lib/crm-switch.ts`: `crmOrderLinksEnabled(env)` is
true only when `CRM_ORDER_LINKS === "on"` **and** `crmTrackingMode(env) ===
"on"`. Anything else: today's behaviour everywhere, no `issueOrderLink`
sent, no new cookie, old email link.

**CRM client.**

- `GCS: src/lib/crm.ts` `submitSimOrder` (`:276`): when the switch is on,
  send `issueOrderLink: true`; parse `orderLink` by hand like the other
  fields (string token matching `^gtol_[A-Za-z0-9_-]{20,200}$`, ISO
  `expiresAt`); anything else is `null`, **never a failed submit**.
- `GCS: src/lib/crm-tracking.ts`: `redeemOrderLink(config, token, options)`
  → `CrmResult<{ grant: { token; expiresAt }; reference; maskedEmail }>`,
  hand-checked like `verifyTrackingCode` (`:265`). No logging of the token
  or grant.

**Checkout** (`GCS: src/app/order/actions.ts`, CRM path of `submitOrder`):

- Keep the returned `orderLink.token` (or null).
- Email payload (`:755-767`): add `orderLinkToken`. Keep `trackToken` too
  (the fallback).
- New cookie `ms_order_link` = the token, `httpOnly`, `secure` in
  production, `sameSite: "lax"`, **`path: "/track"`**, `maxAge: 900`
  (L-13). Only when the token is non-null.
- A replayed submit still gets a link (§3.3); use it.

**Email** (`GCS: src/lib/email.ts:506-512`): the button URL is
`${SITE_URL}/track/open?l=${encodeURIComponent(orderLinkToken)}` when the
payload has one, else today's `/track/continue?t=…`, else `/track`. Same in
the plain-text version (`:791`). Old outbox rows have no `orderLinkToken`:
they keep today's link (L-10).

**Confirmation page** (`GCS: src/app/order/confirmation/page.tsx:157` and
the inline link at `:77`): when the switch is on, link to `/track/open`
(no token in the URL; the route reads `ms_order_link`). When the cookie is
gone (after 15 minutes), `/track/open` simply goes to `/track` with a
notice "Open your order from the link in your confirmation email."

**New route** `GCS: src/app/track/open/route.ts` (GET, `dynamic =
"force-dynamic"`, `maxDuration = 60`, like `/track/continue`):

1. Switch off or CRM misconfigured: redirect to `/track` (no CRM call).
2. Token from `?l=` (email) or the `ms_order_link` cookie (page). Shape
   check; a bad one is "expired" without a CRM call.
3. Rate-limit per IP with the existing limiter (fail open, invariant 8),
   same scale as the email step.
4. `redeemOrderLink`. On `200`: `setTrackGrant(grant, maskedEmail, {
orderOnly: true, reference })`, clear `canadaesim_track_pending` and
   `canadaesim_track_link`, delete `ms_order_link` if it was used, redirect
   **303** to `/track#order-<reference>-documents`.
5. On `404`: redirect to `/track?link=expired` (reuse the existing expired
   notice; word it "This link has expired. Enter your email to get a
   code."). On `429`, network, timeout, 5xx: `/track` with the
   "Tracking isn't available right now" notice already used.
6. Never put the token anywhere but the request; the redirect URL is clean.
7. Existing full session for the **same order's** email: keep it (a full
   session is more than an order-only one).

**Grant cookie** (`GCS: src/app/track/auth.ts`): `setTrackGrant` gains
optional `{ orderOnly?: boolean; reference?: string }` written into the
signed JWT; `readTrackGrant` returns them. For an order-only session the
`email` stored is the **masked** email (the website never learns the full
one from a link), used only for display.

**`/track` page** (`GCS: src/app/track/page.tsx`, `crm-track.ts`
`loadCrmTrackView`, `TrackOrders.tsx`):

- Order-only session: the header shows **"Order MS-123 · j•••@gmail.com ·
  Not you?"** instead of "Signed in as …" (`TrackOrders.tsx:634`). "Not
  you?" is the existing `trackLogout` action (`actions.ts:368`).
- Each order card gets `id="order-<reference>"`, its documents section
  `id="order-<reference>-documents"`, so the redirect lands there.
- "Request a change" in an order-only session does not open the edit form;
  it shows "To change your details, we'll email a code to j•••@gmail.com"
  and a "Send my code" button. The website only knows the masked email, so
  it uses the two CRM routes of §3.3 "Upgrade to a full session": button →
  new server action `requestOrderCode` (calls
  `POST /tracking/orders/:ref/code` with the order-only grant) → the code
  step (reuse `TrackLogin`'s code UI) → new server action
  `verifyOrderCode` (calls `POST /tracking/orders/:ref/verify`) →
  `setTrackGrant` with the full grant and the email the CRM returns →
  normal session showing all the email's orders. Both actions keep the
  email step's and code step's existing throttles (fail open for
  throttles, fail closed for the code check, invariant 8).
- If the CRM answers `403 verification_required` to a change (an
  order-only grant), show the same code prompt.
- A CRM `401` in an order-only session clears the cookie exactly like
  today ("Your session expired…").

**Tests (GCS):** new `scripts/test-crm-order-link.mts` (+ a `test:crm-order-link`
script in `package.json`; `npm test` picks it up by its name):

- switch off: no `issueOrderLink`, no cookie, email keeps `/track/continue`;
- switch on: submit sends `issueOrderLink: true`; a link in the answer goes
  to the email payload and the `ms_order_link` cookie (path `/track`,
  900 s, httpOnly); an odd or missing `orderLink` still completes the order
  with the old link;
- `/track/open?l=` with a good token sets an order-only grant cookie and
  redirects 303 to the documents anchor; `404` → `?link=expired`; network
  failure → unavailable notice; misconfigured → no fetch;
- the page button path reads the cookie and deletes it after use;
- order-only session: banner text, "Request a change" shows the code
  prompt, the change server action refuses without calling the CRM's
  change route, uploads still go through;
- no token, grant or email in any log line (the suite already has helpers
  for that in `test-crm-tracking.mts`).

**Docs (GCS):** `AGENTS.md`: env table row for `CRM_ORDER_LINKS`; the
"Data flow" CRM-tracking paragraph (order links, order-only sessions,
`/track/open`); the GCS-10 note (links now sign in to one order, upload
only, with the reasons for why that is acceptable: CRM-issued, one order,
no detail changes, revocable, banner); the tests table.

### 3.5 What must stay true (check before opening the PRs)

- A link never opens a second order, never changes details, never returns
  the full email, and is refused once expired, revoked, completed,
  cancelled, archived or restricted.
- The site key alone can never mint a grant for an arbitrary email.
- No token, grant or email in logs, URLs other than the email link itself,
  audit events or timeline `data`.
- `CRM_ORDER_LINKS` unset: GCS behaves byte-for-byte as today (the tests
  prove it).
- `ms_order` stays 15 minutes.
- Old emails and old `v: 1` grants keep working.

### 3.6 Release checklist (for the owner, put it in both PR descriptions)

1. Merge the CRM PR; the owner applies migration 0050 (after 0048 and 0049)
   per `RUNBOOKS/database.md`; Railway deploys `main`.
2. Check the Get Canada Sim site key in CRM Settings → Integrations has the
   `tracking` scope (needed for `CRM_TRACKING` anyway).
3. Merge the GCS PR; Vercel deploys it with `CRM_ORDER_LINKS` still unset
   (no change in behaviour).
4. Set `CRM_ORDER_LINKS=on` for Production in Vercel, redeploy, place a
   test order with a test email address, and click both buttons.
5. To turn it off: unset `CRM_ORDER_LINKS` and redeploy. Links already sent
   then open plain `/track` (email and code), because `/track/open`
   redirects there without calling the CRM when the switch is off. Say so
   in GCS `AGENTS.md`.

### 3.7 Compatibility while the two releases are apart

- New GCS, old CRM: `issueOrderLink` is an unknown key. The CRM's
  `updateLeadRequestSchema` (`CRM: packages/contracts/src/leads.ts:~160-205`)
  is a plain `z.object` (not `.strict()`) on 7 Dec 2026, so an old CRM drops
  the key and answers no `orderLink`; GCS then keeps the old email link.
  Keep it that way (do not make that schema strict in this work). Still,
  GCS sends `issueOrderLink` only when `CRM_ORDER_LINKS=on`, and the owner
  turns that on only after the CRM is deployed (step 4 above).
- New CRM, old GCS: nothing changes (`issueOrderLink` not sent, `orderLink:
null` ignored by the old parser, which checks only the fields it reads).

---

## 4. Out of scope

- A new `super_visa` permit type.
- One-click links in other emails (SIM number, change decisions, CRM
  templates).
- The old website-only `/track` (`CRM_TRACKING` off).
- Making the checkout's inline document upload use signed uploads.
- Changing "Have you got your visa?".
