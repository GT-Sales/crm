# Site branding (color + logo) and admin polish: design

Approved by the owner on 2026-12-17 ("Go for it").

## Intent

Each site (workspace) gets its own accent color and logo, set by an owner,
so staff see at a glance which site they are working in and each site feels
like its own brand's tool. Alongside it, a polish pass on the admin's
surfaces: clearer separation between page, sidebar, cards and tables.

## Goals

- Settings → Branding (owner only, under Workspace): pick a color from eight
  presets or a custom hex, upload a logo (PNG, JPEG, WebP or SVG, cropped to a
  square in the browser), live preview, Save and Reset to defaults.
- The color drives the admin's accent for that site: buttons, active menu
  item, focus rings, filter chips, the first chart color and the light tints
  derived from it, in light and dark mode, with readable text on it.
- The logo replaces the globe in the sidebar's site switcher, and each site in
  the switcher's menu shows its own mark. A site with no logo shows an
  initials badge in its color.
- Polish: page background a step darker than cards, cards with a thin border
  and a soft shadow, a distinct sidebar shade with a tinted active item,
  shaded table headers; the same layering in dark mode.

## Non-goals

- Customer emails keep Settings → Email's own brand color and logo URL.
- The websites themselves are not affected.
- No per-site favicon (possible later round).

## Anti-goals

- Never unreadable text: the text color on the accent is picked by contrast.
- The admin must not break if it deploys before the migration is applied: the
  backend probes for the new function and serves no branding until it exists.

## Constraints (from the repository)

- New tenant table with `workspace_id`, tenant policy, FORCE RLS and grants
  (AGENTS.md rules 2 and 3); migrations are applied by hand
  (docs/RUNBOOKS/database.md), listed in HANDOFF §3 until then.
- The admin's CSP allows images from `'self'`, `data:` and `blob:` only, so a
  pasted external logo URL would not render. The logo is stored as a small
  data URL (rasterised to at most 128×128 in the browser).
- Writes need the owner's `integration.manage`, as Settings → Email does.

## Approaches considered

1. **Logo URL field** (as Settings → Email): cheapest, but the CSP blocks
   external images; widening `img-src` weakens the admin's policy. Rejected.
2. **Upload to object storage** with signed links: the bucket is private, so
   each sign-in would need signed links that expire; heavy for a 10 KB image.
   Rejected.
3. **Picked: small data URL in a tenant table** `app.workspace_branding`,
   written through a tenant transaction and read for all of a person's sites
   through one SECURITY DEFINER function, returned with the workspace list.

## The how

- `app.workspace_branding(workspace_id pk, accent_color, logo_data,
  updated_by, updated_at)`; checks: color `^#[0-9a-f]{6}$` or null, logo a
  `data:image/(png|jpeg|webp);base64,` URL of at most 96 KB or null.
- `app.list_staff_workspace_branding()` (SECURITY DEFINER): branding of every
  site where the actor has an active staff membership.
- `StaffWorkspace` gains `branding: { accentColor, logo } | null`.
- `PUT /api/v1/staff/workspaces/{workspaceId}/branding` saves both fields
  (null clears), audits `workspace.branding_updated` with the names of the
  fields that changed only.
- The admin sets `--brand` and `--brand-foreground` on `<html>` for the open
  site; `crm-theme.css` derives primary, accent, chips, ring, sidebar accent
  and chart-1 from them with `color-mix`.

## Left to the builder

Preset colors, exact tint percentages, shadow values, and the copy on the
Branding page.
