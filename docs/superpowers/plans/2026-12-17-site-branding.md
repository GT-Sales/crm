# Site branding and admin polish: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-site accent color and logo set by an owner in Settings → Branding, driving the admin's accent and site switcher, plus a surface polish pass.

**Architecture:** A tenant table `app.workspace_branding` written through `withTenantTx`; a SECURITY DEFINER function returns branding for every site the actor belongs to, merged into the staff workspace list. The admin sets `--brand`/`--brand-foreground` on `<html>` and `crm-theme.css` derives the palette with `color-mix`.

**Tech Stack:** Postgres + Drizzle, Express 5, Zod contracts, Next.js admin (Tailwind v4, shadcn), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-site-branding-design.md`

## Global Constraints

- Accent color: `^#[0-9a-f]{6}$` (lower-cased on save) or null; null = default blue `#2563eb`.
- Logo: `data:image/(png|jpeg|webp);base64,…`, at most 100,000 characters, or null.
- Writes need `integration.manage` (owner). Audit `workspace.branding_updated`, entity `workspace_branding`, `after: { fields: [...] }` names only.
- Presets: Blue `#2563eb`, Indigo `#4f46e5`, Violet `#7c3aed`, Teal `#0f766e`, Emerald `#059669`, Amber `#d97706`, Rose `#e11d48`, Red `#d72638`.
- The backend works without the migration (probe → no branding; a save answers 409 `branding_not_ready`).
- AGENTS.md rules 2, 3, 7, 8 hold; `pnpm run typecheck && pnpm run lint && pnpm run format` pass before each commit.

## Review Focus

1. A light preset or custom color (Amber, `#fde047`) must keep button text readable: foreground picked by contrast (Task 4 test).
2. A wide wordmark logo must not be cropped: fit inside the square (Task 6 test on the sizing math).
3. A huge or non-image file must be refused in the browser with a plain message, and by the API if sent anyway (Tasks 2 and 6).
4. A member of site A must never read site B's branding unless also a member of B (Task 1 test).
5. Admin deployed before the migration: the workspace list still loads, the page explains why saving is unavailable (Task 3 test).

---

### Task 1: Table, migration and the read function

**Files:** Modify `packages/db/src/schema.ts`; create `packages/db/drizzle/0057_*.sql` (generated), `0058_workspace_branding_runtime.sql` (custom); test `packages/db/tests/branding.integration.test.ts`.

**Produces:** table `app.workspace_branding(workspace_id uuid pk fk→workspaces on delete cascade, accent_color text null, logo_data text null, updated_by uuid not null, updated_at)`, checks per Global Constraints, tenant policy + backup read policy; `app.list_staff_workspace_branding() returns table(workspace_id uuid, accent_color text, logo_data text)`, SECURITY DEFINER, `search_path = ''`, rows only for the actor's active staff memberships; FORCE RLS; `GRANT SELECT, INSERT, UPDATE` to `app_runtime`; EXECUTE to `app_runtime` only.

- [ ] Test: runtime in site A's tenant tx upserts A's row; a tx in site B sees no row of A; the function returns A for a member of A only, not for a revoked membership; a bad color / an `svg+xml` logo / a 100,001-char logo violate the checks.
- [ ] Run it, see it fail; add the table, `pnpm --filter @gt-sales/db db:generate`, write 0058; run, see it pass; commit.

### Task 2: Contracts

**Files:** create `packages/contracts/src/site-branding.ts` (+ `.test.ts`); modify `staff-auth.ts`, `endpoints.ts`, `client.ts`, `index.ts`; regenerate `docs/api/openapi.json`.

**Produces:** `SITE_BRAND_PRESETS`, `DEFAULT_SITE_ACCENT = '#2563eb'`, `siteBrandingSchema = { accentColor: hex|null, logo: logoDataUrl|null }`, `StaffWorkspace.branding: SiteBranding | null` (default null), `updateSiteBrandingRequestSchema` (same shape), `siteBrandingResponseSchema = { branding, requestId }`, endpoint `updateSiteBranding` `PUT /api/v1/staff/workspaces/{workspaceId}/branding`, client `staff.updateSiteBranding(workspaceId, body)`.

- [ ] Test: accepts `#AA11cc` (parses lower-case), rejects `red`, accepts a png data URL, rejects svg data URL and over-length; `staffWorkspaceSchema` parses an old response without `branding` as `null`.
- [ ] Implement, build contracts (regenerates OpenAPI), commit.

### Task 3: Backend store, route and bootstrap

**Files:** create `apps/backend/src/branding/store.ts`, `branding/schema-probe.ts`, `routes/branding.ts`; modify `staff/store.ts` (bootstrap merges branding), `routes/staff.ts` (mount, dependency `brandingStore?`); tests `apps/backend/tests/branding-store.integration.test.ts`, `branding-routes.test.ts`.

**Produces:** `BrandingStore.save(ctx: WriteScope, input: SiteBranding): Promise<SiteBranding | 'not_ready'>`; `brandingReady(tx)` (cached catalogue probe like `leads/submitted-at-schema.ts`); `readStaffBranding(tx): Map<workspaceId, SiteBranding>`.

- [ ] Tests: save upserts and audits only changed field names (no values); bootstrap returns `branding` for sites with a row and `null` otherwise; route 403 for a non-owner, 400 for a bad body, 200 echoes saved branding, 409 `branding_not_ready` when the store says so.
- [ ] Implement, run backend tests, commit.

### Task 4: Admin theme engine

**Files:** create `apps/admin/src/lib/site-theme.ts` (+ `.test.ts`); modify `components/protected-workspace-shell.tsx`, `app/crm-theme.css`.

**Produces:** `readableOn(hex): '#ffffff' | '#0b1220'` (WCAG contrast, pick the higher), `useSiteTheme(branding: SiteBranding | null | undefined)` setting/removing `--brand` and `--brand-foreground` on `document.documentElement`.

- [ ] Test: `readableOn('#2563eb') === '#ffffff'`, `readableOn('#d97706')` and `readableOn('#fde047')` give the dark color.
- [ ] CSS: `--primary: var(--brand, #2563eb)`, `--primary-foreground: var(--brand-foreground, #fff)`; accent, chips, ring, sidebar accent, chart-1 via `color-mix(in oklch, var(--primary) N%, white|black)`; dark mode mixes toward white for primary and toward black for surfaces. Commit.

### Task 5: Site mark in the switcher

**Files:** create `apps/admin/src/components/site-mark.tsx` (+ test); modify `workspace-switcher.tsx`.

**Produces:** `<SiteMark name branding size="sm"|"md" />`: the logo `<img alt="">` on a white tile, else initials (first letters of the first two words) on the site's accent.

- [ ] Test: renders the logo when set, initials `GC` for "Get Canada Sim" otherwise; switcher items each show their mark. Commit.

### Task 6: Settings → Branding

**Files:** create `apps/admin/src/app/w/[workspace]/settings/branding/page.tsx`, `components/branding/branding-form.tsx` (+ test), `lib/logo-image.ts` (+ test); modify `settings-nav-items.ts` (Workspace group, `ownerOnly`), `lib/api.ts`, `lib/error-text.ts`.

**Produces:** `fitInSquare(w, h, box = 128): { width, height, x, y }`; `logoFromFile(file): Promise<string>` (rejects non-image or > 5 MB, rasterises with canvas to PNG, 96 px retry if over the limit); the form: presets, hex input, logo upload/remove, preview, Reset (both null) and Save with `toastPromise`, then `refreshWorkspaces()`.

- [ ] Tests: `fitInSquare(400, 100)` → `{ width: 128, height: 32, x: 0, y: 48 }`; form saves the picked preset and calls refresh; a bad hex disables Save with an inline error. Commit.

### Task 7: Surface polish

**Files:** `apps/admin/src/app/crm-theme.css` (and only class tweaks elsewhere if a surface has no hook).

- [ ] Page background a step darker than cards; cards: 1px border + soft two-layer shadow; sidebar its own shade with tinted active item; table headers shaded; same layering in dark. Before/after screenshots at 1440 px light and dark through the e2e harness. Commit.

### Task 8: Docs and full check

- [ ] HANDOFF §3 (0057/0058 not applied), RUNBOOKS/database.md entry, ARCHITECTURE and AGENTS "where things live"; full `typecheck`, `lint`, `format`, `test`, `build`; commit and push.
