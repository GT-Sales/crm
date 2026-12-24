'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronsUpDownIcon } from 'lucide-react';
import type { StaffWorkspace } from '@gt-sales/contracts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@gt-sales/ui';

import { useCentralAccess } from './central-access';
import { SiteMark } from './site-mark';

export function WorkspaceSwitcher({
  accessToken,
  currentWorkspace,
  currentSection,
  workspaces,
  onSelect,
}: {
  accessToken?: string | undefined;
  currentWorkspace: StaffWorkspace;
  currentSection: string;
  workspaces: readonly StaffWorkspace[];
  onSelect?(): void;
}) {
  const router = useRouter();
  const [opened, setOpened] = useState(false);
  const [offered, setOffered] = useState(false);
  // Asked only once the menu opens: a normal site visit makes no central
  // request. An owner is offered the entry without waiting for the answer, so
  // it never pops in; after a "no" it is gone the next time, not mid-menu.
  const owner = workspaces.some((workspace) => workspace.roles.includes('owner'));
  const access = useCentralAccess(opened ? accessToken : undefined);
  const showCentral = accessToken && (offered || access === 'allowed');

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        setOpened(true);
        setOffered(owner && access !== 'denied');
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Switch site"
          title={currentWorkspace.name}
          className="h-10 w-full min-w-0 justify-start gap-2 px-2 group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:p-0"
        >
          <SiteMark name={currentWorkspace.name} branding={currentWorkspace.branding} />
          <span className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
            <span className="block truncate text-sm font-medium">{currentWorkspace.name}</span>
            <span className="block text-xs font-normal text-muted-foreground">Switch website</span>
          </span>
          <ChevronsUpDownIcon
            className="size-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {showCentral && (
          <DropdownMenuItem
            onSelect={() => {
              router.push('/central');
              onSelect?.();
            }}
          >
            Central admin
          </DropdownMenuItem>
        )}
        {workspaces.map((workspace) => (
          <DropdownMenuItem
            key={workspace.slug}
            onSelect={() => {
              router.push(`/w/${workspace.slug}/${currentSection}`);
              onSelect?.();
            }}
            className="gap-2"
          >
            <SiteMark name={workspace.name} branding={workspace.branding} size="sm" />
            <span className="truncate">{workspace.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
