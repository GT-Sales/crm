'use client';

import { useState } from 'react';
import Link from 'next/link';
import type {
  EmailSettings,
  EmailSettingsResponse,
  EmailStyle,
  StaffWorkspace,
} from '@gt-sales/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { CentralTable } from './central-ui';
import { getEmailSettings, updateEmailSettings } from '../lib/api';
import { describeError } from '../lib/error-text';
import { toast } from '../lib/toast';
import type { CentralAnswers } from './central-context';
import {
  CentralSettingPage,
  CopyOutcome,
  SiteChoices,
  SiteName,
  UnreadSites,
  copyToSites,
  useSiteSettings,
  type SiteAnswer,
} from './central-settings';

const emailAnswers: CentralAnswers<SiteAnswer<EmailSettingsResponse>[]> = new WeakMap();
const OWNER = ['owner'];
const STYLES: Readonly<Record<EmailStyle, string>> = { classic: 'Classic', hero: 'Website hero' };

/** What a copy may carry. The sender, reply address, logo and website link are each site's own. */
const PARTS = [
  { key: 'style', label: 'Style' },
  { key: 'colors', label: 'Colours' },
  { key: 'footer', label: 'Footer text' },
] as const;
type Part = (typeof PARTS)[number]['key'];

/** `target` with the chosen parts taken from `source`, as the whole form a save sends. */
function withParts(target: EmailSettings, source: EmailSettings, parts: readonly Part[]) {
  const { updatedAt: _at, updatedBy: _by, ...form } = target;
  return {
    ...form,
    ...(parts.includes('style') ? { style: source.style } : {}),
    ...(parts.includes('colors')
      ? { brandColor: source.brandColor, accentColor: source.accentColor }
      : {}),
    ...(parts.includes('footer') ? { footerText: source.footerText } : {}),
  };
}

export function CentralEmail() {
  const { token, rows, reload } = useSiteSettings(emailAnswers, 'email', OWNER, getEmailSettings);
  const [copyId, setCopyId] = useState<string>();
  const ready = (rows ?? []).flatMap(({ site, value }) =>
    value?.settings ? [{ site, settings: value.settings }] : [],
  );
  const source = ready.find((row) => row.site.id === copyId);

  return (
    <CentralSettingPage
      title="Email"
      description="Who each site’s customer emails come from and how they look. Templates stay on each site."
      rows={rows}
      denied="You need the owner role on a site to change its emails."
    >
      <UnreadSites rows={rows ?? []} reload={reload} />
      <CentralTable aria-label="Email by site">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Site</TableHead>
            <TableHead>Sender</TableHead>
            <TableHead className="max-md:hidden">Look</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows
            ?.filter((row) => row.value !== undefined)
            .map(({ site, value }) => {
              const settings = value?.settings;
              return (
                <TableRow key={site.id}>
                  <TableCell className="pl-4 align-top font-medium">
                    <SiteName site={site} />
                  </TableCell>
                  <TableCell className="whitespace-normal align-top">
                    {settings ? (
                      <>
                        <div>{settings.fromName}</div>
                        <div className="break-all text-muted-foreground">
                          {settings.fromAddress}
                        </div>
                      </>
                    ) : (
                      <Badge
                        variant="outline"
                        className="whitespace-normal border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                      >
                        Not set up, no emails sent
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="align-top max-md:hidden">
                    {settings ? (
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-4 shrink-0 rounded-full border"
                          style={{ backgroundColor: settings.brandColor }}
                        />
                        {STYLES[settings.style]}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-wrap justify-end gap-2">
                      {settings && ready.length > 1 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Copy the look of ${site.name}`}
                          onClick={() => setCopyId(site.id)}
                        >
                          Copy look
                        </Button>
                      ) : null}
                      <Button variant="outline" size="sm" asChild>
                        <Link
                          href={`/w/${site.slug}/settings/email`}
                          aria-label={`${settings ? 'Edit' : 'Set up'} email, ${site.name}`}
                        >
                          {settings ? 'Edit' : 'Set up'}
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
        </TableBody>
      </CentralTable>
      {source && token ? (
        <CopyLookDialog
          source={source}
          targets={ready.filter((row) => row !== source).map((row) => row.site)}
          token={token}
          onClose={() => setCopyId(undefined)}
          onChanged={() => void reload()}
        />
      ) : null}
    </CentralSettingPage>
  );
}

function CopyLookDialog({
  source,
  targets,
  token,
  onClose,
  onChanged,
}: {
  source: { site: StaffWorkspace; settings: EmailSettings };
  targets: readonly StaffWorkspace[];
  token: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [parts, setParts] = useState<readonly Part[]>(['style']);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [completed, setCompleted] = useState<readonly string[]>([]);

  async function submit() {
    setBusy(true);
    setProblems([]);
    const sites = targets.filter((site) => chosen.includes(site.id));
    const failed = await copyToSites(
      sites,
      async (site) => {
        // A save sends the whole form, so it starts from what the site has now.
        const { settings } = await getEmailSettings(token, site.id);
        if (!settings) throw new Error('email is not set up');
        await updateEmailSettings(token, site.id, withParts(settings, source.settings, parts));
      },
      (error) => describeError(error, 'copy the look'),
    );
    onChanged();
    if (!failed.length) {
      toast(`Email look copied to ${sites.map((site) => site.name).join(', ')}.`);
      onClose();
      return;
    }
    setCompleted((previous) => [
      ...previous,
      ...sites.filter((site) => !failed.some(({ id }) => id === site.id)).map(({ name }) => name),
    ]);
    setChosen(failed.map((entry) => entry.id));
    setProblems(failed.map((entry) => entry.text));
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Copy the look of {source.site.name}</DialogTitle>
          <DialogDescription>
            This replaces the chosen parts on the other sites, starting with their next email. Their
            sender, logo and templates stay as they are.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy} className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">What to copy</legend>
            {PARTS.map(({ key, label }) => (
              <label key={key} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={parts.includes(key)}
                  onChange={(event) =>
                    setParts(
                      event.target.checked
                        ? [...parts, key]
                        : parts.filter((entry) => entry !== key),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="crm-insight-surface crm-insight-filter p-3 text-[13px]">
            <p className="font-medium">Copy preview</p>
            <p className="mt-1 text-muted-foreground">
              {parts.length
                ? PARTS.filter(({ key }) => parts.includes(key))
                    .map(({ label }) => label)
                    .join(' · ')
                : 'Choose which parts of the email look to copy.'}
            </p>
          </div>
          <SiteChoices sites={targets} chosen={chosen} disabled={busy} onChange={setChosen} />
          <CopyOutcome completed={completed} problems={problems} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={busy || !chosen.length || !parts.length}>
              {busy ? 'Copying…' : 'Copy'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
