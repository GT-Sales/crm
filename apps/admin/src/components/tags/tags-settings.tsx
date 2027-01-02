'use client';

import { useMemo, useState, type FormEvent, type JSX } from 'react';
import {
  LEAD_TAG_MAX_LENGTH,
  leadTagKey,
  leadTagSchema,
  type LeadTagSummary,
} from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@gt-sales/ui';

import { createLeadTag, deleteLeadTag, listLeadTags } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { TagChip } from '../leads/lead-tags';
import { useStaffSession } from '../staff-session-provider';

const countFormat = new Intl.NumberFormat('en');
const leadCount = (count: number) =>
  `${countFormat.format(count)} ${count === 1 ? 'lead' : 'leads'}`;

/**
 * Settings → Tags: the site's tags, with how many leads carry each. The owner
 * and managers create and delete them here (`tag.manage`, which the backend
 * checks again); a tag an automation names stays until it is taken out there.
 */
export function TagsSettings({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const staff = useStaffSession();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const workspaceId = workspace?.id;
  const accessToken = staff.accessToken;
  const canManage =
    workspace?.roles.some((role) => role === 'owner' || role === 'manager') ?? false;

  const load = useMemo(
    () => (accessToken && workspaceId ? () => listLeadTags(accessToken, workspaceId) : undefined),
    [accessToken, workspaceId],
  );
  const { data, error, failure, reload } = useResource(load);

  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<LeadTagSummary>();

  if (!data) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {describeError(failure ?? error, 'load the tags')}
      </p>
    ) : (
      <LoadingSkeleton label="Loading the tags…" variant="list" />
    );
  }

  const wanted = leadTagKey(search);
  const shown = data.tags.filter((entry) => leadTagKey(entry.tag).includes(wanted));

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!accessToken || !workspaceId) return;
    const parsed = leadTagSchema.safeParse(name);
    if (!parsed.success) {
      setProblem(`Type a name of up to ${LEAD_TAG_MAX_LENGTH} letters, with no comma.`);
      return;
    }
    setProblem(undefined);
    setPending(true);
    try {
      await createLeadTag(accessToken, workspaceId, parsed.data);
      setName('');
      await reload();
      toast(`Created “${parsed.data}”.`);
    } catch (caught) {
      setProblem(describeError(caught, 'create the tag'));
    } finally {
      setPending(false);
    }
  }

  async function remove(tag: string) {
    if (!accessToken || !workspaceId) return;
    setPending(true);
    try {
      const { leads } = await deleteLeadTag(accessToken, workspaceId, tag);
      toast(
        leads > 0 ? `Deleted “${tag}” and took it off ${leadCount(leads)}.` : `Deleted “${tag}”.`,
      );
    } catch (caught) {
      toast(describeError(caught, 'delete the tag'), { tone: 'error' });
    }
    await reload();
    setPending(false);
    setConfirm(undefined);
  }

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <form onSubmit={(event) => void create(event)} className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <Input
              aria-label="New tag name"
              placeholder="New tag, for example VIP"
              value={name}
              maxLength={LEAD_TAG_MAX_LENGTH}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(undefined);
              }}
              className="max-w-xs"
            />
            <Button type="submit" disabled={pending || name.trim() === ''}>
              Create tag
            </Button>
          </div>
          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
        </form>
      ) : null}

      <section
        aria-label="Tags"
        className="crm-settings-surface overflow-hidden rounded-xl border border-border/80 bg-card/30"
      >
        {data.tags.length > 8 ? (
          <div className="border-b border-border/70 px-5 py-3">
            <Input
              aria-label="Search tags"
              placeholder="Search tags"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="max-w-xs"
            />
          </div>
        ) : null}
        {shown.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            {data.tags.length === 0 ? 'No tags yet.' : 'No tag matches.'}
          </p>
        ) : (
          <ul className="divide-y divide-border/70">
            {shown.map((entry) => {
              const usedBy = entry.usedBy ?? [];
              return (
                <li
                  key={entry.tag}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3"
                >
                  <div className="mr-auto flex min-w-0 flex-col items-start gap-1">
                    <TagChip tag={entry.tag} />
                    <p className="text-xs text-muted-foreground">
                      {leadCount(entry.leads)}
                      {usedBy.length > 0 ? ` · Used by ${usedBy.join(', ')}` : ''}
                    </p>
                  </div>
                  {canManage ? (
                    usedBy.length > 0 ? (
                      <span className="text-xs text-muted-foreground">
                        Take it out of the automation to delete it
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        aria-label={`Delete ${entry.tag}`}
                        onClick={() => setConfirm(entry)}
                      >
                        Delete
                      </Button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog
        open={confirm !== undefined}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirm(undefined);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete the tag “{confirm?.tag}”?</DialogTitle>
            <DialogDescription>
              {confirm && confirm.leads > 0
                ? `It comes off ${leadCount(confirm.leads)}, and off any archived lead that has it.`
                : 'No active lead has it.'}{' '}
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(undefined)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => confirm && void remove(confirm.tag)}
            >
              Delete tag
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
