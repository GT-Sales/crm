'use client';

import { useState } from 'react';
import { DEFAULT_SITE_ACCENT, type SiteBranding } from '@gt-sales/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gt-sales/ui';

import { CentralTable } from './central-ui';
import { updateSiteBranding } from '../lib/api';
import { describeError } from '../lib/error-text';
import { BrandingForm } from './branding/branding-settings';
import { CentralSettingPage, SiteName } from './central-settings';
import { useCentralSites } from './central-sites';
import { useStaffSession } from './staff-session-provider';

/**
 * Every site's colour and logo in the CRM, edited in place. There is no copy:
 * the look exists to tell sites apart, so sites sharing a colour are pointed out.
 */
export function CentralBranding() {
  const { accessToken, workspaces, setWorkspaceBranding } = useStaffSession();
  const list = useCentralSites().data?.workspaces;
  const [editing, setEditing] = useState<string>();
  const rows = list
    ?.filter((site) => site.roles.includes('owner'))
    .map((site) => ({
      site,
      value: workspaces.find((entry) => entry.id === site.id)?.branding ?? null,
    }));
  const colorOf = (branding: SiteBranding | null) =>
    (branding?.accentColor ?? DEFAULT_SITE_ACCENT).toLowerCase();
  const edited = rows?.find((row) => row.site.id === editing);

  async function save(id: string, branding: SiteBranding): Promise<string | undefined> {
    if (!accessToken) return describeError('missing_session', 'save the branding');
    try {
      const saved = await updateSiteBranding(accessToken, id, branding);
      setWorkspaceBranding(id, saved.branding);
      setEditing(undefined);
      return undefined;
    } catch (error) {
      return describeError(error, 'save the branding');
    }
  }

  return (
    <CentralSettingPage
      title="Branding"
      description="Each site’s colour and logo in the CRM. Customer emails keep their own look, under Email."
      rows={rows}
      denied="You need the owner role on a site to change its branding."
    >
      <CentralTable aria-label="Branding by site">
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Site</TableHead>
            <TableHead>Colour</TableHead>
            <TableHead className="max-sm:hidden">Logo</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows?.map(({ site, value }) => {
            const color = colorOf(value);
            const shared = rows
              .filter((other) => other.site.id !== site.id && colorOf(other.value) === color)
              .map((other) => other.site.name);
            return (
              <TableRow key={site.id}>
                <TableCell className="pl-4 font-medium">
                  <SiteName site={site} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span
                      aria-hidden="true"
                      className="size-4 shrink-0 rounded-full border"
                      style={{ backgroundColor: color }}
                    />
                    <span>{color}</span>
                    {value?.accentColor ? null : <Badge variant="secondary">Default</Badge>}
                  </span>
                  {shared.length ? (
                    <span className="text-xs text-muted-foreground">
                      Same colour as {shared.join(', ')}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="max-sm:hidden">
                  {value?.logo ? 'Own logo' : 'Initials'}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Edit branding, ${site.name}`}
                    onClick={() => setEditing(site.id)}
                  >
                    Edit
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </CentralTable>
      {edited ? (
        <Dialog open onOpenChange={(open) => !open && setEditing(undefined)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
            <DialogHeader>
              <DialogTitle>{edited.site.name}</DialogTitle>
              <DialogDescription>Nothing changes until you save.</DialogDescription>
            </DialogHeader>
            <BrandingForm
              siteName={edited.site.name}
              initial={edited.value}
              onSave={(branding) => save(edited.site.id, branding)}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </CentralSettingPage>
  );
}
