'use client';

import { useId, useRef, useState, type CSSProperties } from 'react';
import { ImageUpIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { DEFAULT_SITE_ACCENT, SITE_BRAND_PRESETS, type SiteBranding } from '@gt-sales/contracts';
import { Button, FormField, Input, cn } from '@gt-sales/ui';

import { updateSiteBranding } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { LOGO_ACCEPT, logoFromFile } from '../../lib/logo-image';
import { readableOn } from '../../lib/site-theme';
import { toast } from '../../lib/toast';
import { SiteMark } from '../site-mark';
import { useStaffSession } from '../staff-session-provider';

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const COLOR_HELP = `Enter a colour as #rrggbb, such as ${DEFAULT_SITE_ACCENT}.`;

/**
 * What the site looks like in the admin, drawn with the real palette for a
 * colour not saved yet (`.crm-brand-scope` re-derives the accent tokens).
 */
function BrandingPreview({ siteName, branding }: { siteName: string; branding: SiteBranding }) {
  const accent = branding.accentColor ?? DEFAULT_SITE_ACCENT;
  const scope: CSSProperties & Record<'--brand' | '--brand-foreground', string> = {
    '--brand': accent,
    '--brand-foreground': readableOn(accent),
  };
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="text-xs font-medium text-muted-foreground">Preview</figcaption>
      <div
        className="crm-brand-scope flex overflow-hidden rounded-lg border bg-background shadow-xs"
        style={scope}
        aria-hidden="true"
      >
        <div className="flex w-40 shrink-0 flex-col gap-1 border-r bg-sidebar p-2">
          <div className="flex min-w-0 items-center gap-2 px-1 pb-2">
            <SiteMark name={siteName} branding={branding} size="sm" />
            <span className="truncate text-xs font-medium">{siteName}</span>
          </div>
          <span className="rounded-md px-2 py-1 text-xs text-muted-foreground">Dashboard</span>
          <span className="rounded-md bg-sidebar-accent px-2 py-1 text-xs font-medium text-sidebar-accent-foreground">
            Leads
          </span>
          <span className="rounded-md px-2 py-1 text-xs text-muted-foreground">Tasks</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Leads</span>
            <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
              New lead
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full border border-crm-chip-border bg-crm-chip px-2 py-0.5 text-[11px] text-crm-chip-foreground">
              Stage: New
            </span>
            <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
              Owner: anyone
            </span>
          </div>
          <div className="rounded-md border bg-card p-2 text-xs shadow-xs">
            <span className="font-medium">Jordan Lee</span>
            <span className="text-muted-foreground"> · SIM order · </span>
            <span className="font-medium text-primary">Open</span>
          </div>
        </div>
      </div>
    </figure>
  );
}

/**
 * Settings → Branding's form: the site's logo and accent colour. `onSave`
 * answers a sentence when the save failed; nothing is saved until Save.
 */
export function BrandingForm({
  siteName,
  initial,
  onSave,
  readOnly = false,
}: {
  siteName: string;
  initial: SiteBranding | null;
  onSave(branding: SiteBranding): Promise<string | undefined>;
  readOnly?: boolean;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [accentColor, setAccentColor] = useState<string | null>(initial?.accentColor ?? null);
  const [hex, setHex] = useState(initial?.accentColor ?? '');
  const [logo, setLogo] = useState<string | null>(initial?.logo ?? null);
  const [logoError, setLogoError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  const hexInvalid = hex.trim() !== '' && !COLOR_PATTERN.test(hex.trim());
  const shown = accentColor ?? DEFAULT_SITE_ACCENT;
  const branding: SiteBranding = { accentColor, logo };

  function pick(color: string | null) {
    setAccentColor(color);
    setHex(color ?? '');
  }

  function typeHex(value: string) {
    setHex(value);
    const trimmed = value.trim();
    if (trimmed === '') setAccentColor(null);
    else if (COLOR_PATTERN.test(trimmed)) setAccentColor(trimmed.toLowerCase());
  }

  async function chooseLogo(file: File | undefined) {
    if (!file) return;
    setLogoError(undefined);
    try {
      setLogo(await logoFromFile(file));
    } catch (error) {
      setLogoError(error instanceof Error ? error.message : 'That image could not be read.');
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function save() {
    if (hexInvalid) return;
    setFailure(undefined);
    setBusy(true);
    const reason = await onSave(branding);
    setBusy(false);
    if (reason) setFailure(reason);
    else toast('Branding saved.');
  }

  return (
    <form
      noValidate
      aria-labelledby={`${id}-heading`}
      className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
        <div>
          <h2 id={`${id}-heading`} className="text-sm font-medium text-foreground">
            Look of this site
          </h2>
          <p className="text-xs text-muted-foreground">
            Shown to everyone who works on {siteName} in the CRM. Customer emails keep their own
            look (Settings → Email).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={readOnly || busy}
            onClick={() => {
              pick(null);
              setLogo(null);
              setLogoError(undefined);
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            Reset to default
          </Button>
          <Button type="submit" size="sm" disabled={readOnly || busy || hexInvalid}>
            Save branding
          </Button>
        </div>
      </div>

      <div className="grid gap-8 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <fieldset disabled={readOnly || busy} className="flex min-w-0 flex-col gap-6">
          <legend className="sr-only">Branding</legend>
          {readOnly ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/30 p-3 text-xs text-muted-foreground">
              Only an owner can change this site’s branding.
            </p>
          ) : null}

          <section className="flex flex-col gap-3" aria-labelledby={`${id}-logo`}>
            <h3 id={`${id}-logo`} className="text-sm font-medium">
              Logo
            </h3>
            <div className="flex items-center gap-4">
              <SiteMark name={siteName} branding={branding} size="lg" />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImageUpIcon aria-hidden="true" />
                    {logo ? 'Replace logo' : 'Upload logo'}
                  </Button>
                  {logo ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setLogo(null)}>
                      <Trash2Icon aria-hidden="true" />
                      Remove
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  PNG, JPG, WebP or SVG, up to 5 MB. It is fitted into a square, so a square logo or
                  icon looks best. Without one, the site’s initials are shown.
                </p>
                <input
                  ref={fileInput}
                  type="file"
                  accept={LOGO_ACCEPT}
                  aria-label="Upload logo"
                  className="sr-only"
                  tabIndex={-1}
                  onChange={(event) => void chooseLogo(event.target.files?.[0])}
                />
                {logoError ? (
                  <p role="alert" className="text-xs text-destructive">
                    {logoError}
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-3" aria-labelledby={`${id}-colour`}>
            <h3 id={`${id}-colour`} className="text-sm font-medium">
              Accent colour
            </h3>
            <div
              role="radiogroup"
              aria-labelledby={`${id}-colour`}
              className="flex flex-wrap gap-2"
            >
              {SITE_BRAND_PRESETS.map((preset) => {
                const checked = shown === preset.color;
                return (
                  <button
                    key={preset.color}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={preset.name}
                    title={preset.name}
                    onClick={() => pick(preset.color)}
                    className={cn(
                      'size-8 rounded-full ring-offset-2 ring-offset-card transition-shadow disabled:cursor-not-allowed disabled:opacity-50',
                      checked
                        ? 'ring-2 ring-foreground/70'
                        : 'ring-1 ring-black/10 hover:ring-2 hover:ring-foreground/30',
                    )}
                    style={{ backgroundColor: preset.color }}
                  />
                );
              })}
            </div>
            <div className="flex max-w-xs items-start gap-2">
              <div className="min-w-0 flex-1">
                <FormField
                  id={`${id}-hex`}
                  label="Custom colour"
                  hint="Any colour as #rrggbb. Text on it stays readable."
                  {...(hexInvalid ? { error: COLOR_HELP } : {})}
                >
                  <Input
                    value={hex}
                    placeholder={DEFAULT_SITE_ACCENT}
                    maxLength={7}
                    spellCheck={false}
                    onChange={(event) => typeHex(event.target.value)}
                  />
                </FormField>
              </div>
              <input
                type="color"
                aria-label="Colour picker"
                value={shown}
                className="mt-6 h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed disabled:opacity-50"
                onChange={(event) => pick(event.target.value.toLowerCase())}
              />
            </div>
          </section>

          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
        </fieldset>

        <BrandingPreview siteName={siteName} branding={branding} />
      </div>
    </form>
  );
}

/** Settings → Branding for the open site; the backend lets only an owner save. */
export function BrandingSettingsScreen({ workspaceSlug }: { workspaceSlug: string }) {
  const { workspaces, accessToken, setWorkspaceBranding } = useStaffSession();
  const site = workspaces.find((entry) => entry.slug === workspaceSlug);
  if (!site) return null;

  async function onSave(branding: SiteBranding): Promise<string | undefined> {
    if (!site || !accessToken) return describeError('missing_session', 'save the branding');
    try {
      const saved = await updateSiteBranding(accessToken, site.id, branding);
      setWorkspaceBranding(site.id, saved.branding);
      return undefined;
    } catch (error) {
      return describeError(error, 'save the branding');
    }
  }

  return (
    <BrandingForm
      key={site.id}
      siteName={site.name}
      initial={site.branding ?? null}
      onSave={onSave}
      readOnly={!site.roles.includes('owner')}
    />
  );
}
