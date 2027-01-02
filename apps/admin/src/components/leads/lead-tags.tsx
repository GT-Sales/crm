'use client';

import { useMemo, useState, type JSX, type ReactNode } from 'react';
import {
  LEAD_TAGS_MAX,
  LEAD_TAG_MAX_LENGTH,
  hasLeadTag,
  leadTagKey,
  leadTagSchema,
  type LeadTagSummary,
} from '@gt-sales/contracts';
import { Button, Command, Popover, PopoverContent, PopoverTrigger, cn } from '@gt-sales/ui';
import { PlusIcon, TagIcon, XIcon } from 'lucide-react';

import { listLeadTags } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import { useLeadWorkspace } from './use-lead-workspace';

const NO_TAGS: readonly LeadTagSummary[] = [];

/** The website's tags; an empty list while they load or when they cannot be read. */
export function useSiteTags(
  accessToken: string | undefined,
  workspaceId: string | undefined,
  /** Changes when a tag may have been made or dropped. */
  stamp: string | number = '',
): readonly LeadTagSummary[] {
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () => {
            void stamp;
            return listLeadTags(accessToken, workspaceId, { quiet: true });
          }
        : undefined,
    [accessToken, workspaceId, stamp],
  );
  return useResource(load).data?.tags ?? NO_TAGS;
}

/** What typing `text` would make, or undefined when it is no tag. */
function typedTag(text: string): string | undefined {
  const parsed = leadTagSchema.safeParse(text.replaceAll(',', ' '));
  return parsed.success ? parsed.data : undefined;
}

export function TagChip({
  tag,
  onRemove,
  disabled = false,
}: {
  tag: string;
  onRemove?: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">
      <span className="truncate" title={tag}>
        {tag}
      </span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove tag ${tag}`}
          disabled={disabled}
          onClick={onRemove}
          className="relative -mr-1 grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground outline-none after:absolute after:-inset-1 hover:bg-primary/15 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <XIcon aria-hidden="true" className="size-3" />
        </button>
      ) : null}
    </span>
  );
}

/** A few of a lead's tags on one line, for a list row or a card. */
export function TagSummary({
  tags,
  max = 2,
  className,
}: {
  tags: readonly string[] | undefined;
  max?: number;
  className?: string;
}): JSX.Element | null {
  if (!tags || tags.length === 0) return null;
  const rest = tags.length - max;
  return (
    <span
      data-slot="lead-tags"
      title={tags.join(', ')}
      className={cn('flex min-w-0 items-center gap-1 overflow-hidden', className)}
    >
      {tags.slice(0, max).map((tag) => (
        <TagChip key={tag} tag={tag} />
      ))}
      {rest > 0 ? <span className="shrink-0 text-xs text-muted-foreground">+{rest}</span> : null}
    </span>
  );
}

/** A list of the website's tags in a popover; typing a new one offers to make it. */
export function TagPicker({
  label,
  known,
  taken = [],
  unfinished = false,
  children,
  align = 'start',
  onPick,
}: {
  label: string;
  known: readonly LeadTagSummary[];
  /** Tags already there, left out of the list. */
  taken?: readonly string[];
  /** The lead's form is not finished yet, so no tag starts an automation. */
  unfinished?: boolean;
  /** The button that opens it. */
  children: ReactNode;
  align?: 'start' | 'end';
  onPick(tag: string): void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const wanted = leadTagKey(text);
  const made = typedTag(text);
  const options = known
    .filter((entry) => !hasLeadTag(taken, entry.tag) && leadTagKey(entry.tag).includes(wanted))
    .map((entry) => ({
      value: entry.tag,
      label: entry.tag,
      ...(entry.automations.length > 0
        ? {
            description: unfinished
              ? 'Starts nothing yet: the form is not finished'
              : `Starts ${entry.automations.join(', ')}`,
          }
        : {}),
    }));
  const isNew =
    made !== undefined &&
    !hasLeadTag(taken, made) &&
    !known.some((entry) => leadTagKey(entry.tag) === leadTagKey(made));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setText('');
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} aria-label={label} className="w-72 max-w-[90vw] p-0">
        <Command
          label={label}
          placeholder="Find or type a new tag"
          shouldFilter={false}
          onQueryChange={setText}
          options={[
            ...options,
            ...(isNew
              ? [
                  {
                    value: made,
                    label: `New tag “${made}”`,
                    icon: <PlusIcon aria-hidden="true" className="size-4 shrink-0" />,
                  },
                ]
              : []),
          ]}
          emptyText={
            text.trim().length > LEAD_TAG_MAX_LENGTH
              ? `A tag has ${LEAD_TAG_MAX_LENGTH} letters at most.`
              : text.trim()
                ? 'This tag is already there.'
                : 'Type a tag, for example VIP.'
          }
          onSelect={(tag) => {
            setOpen(false);
            setText('');
            onPick(tag);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The lead's tags with a button to add one. An automation set for a tag starts when it is added. */
export function LeadTagsField({
  tags,
  known,
  unfinished = false,
  busy,
  onEdit,
}: {
  tags: readonly string[];
  known: readonly LeadTagSummary[];
  unfinished?: boolean;
  busy: boolean;
  onEdit(edit: { addTags: string[] } | { removeTags: string[] }): void;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label="Tags"
      className="flex min-h-8 min-w-0 flex-wrap items-center gap-1"
    >
      {tags.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          disabled={busy}
          onRemove={() => onEdit({ removeTags: [tag] })}
        />
      ))}
      {tags.length < LEAD_TAGS_MAX ? (
        <TagPicker
          label="Add a tag"
          known={known}
          taken={tags}
          unfinished={unfinished}
          onPick={(tag) => onEdit({ addTags: [tag] })}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            className="h-6 gap-1 rounded-full px-2 text-xs text-muted-foreground"
          >
            <PlusIcon aria-hidden="true" className="size-3" />
            Add tag
          </Button>
        </TagPicker>
      ) : null}
    </div>
  );
}

/** Several tags as a setting (an automation's tag filter). */
export function TagListField({
  workspaceSlug,
  label,
  value,
  onChange,
}: {
  workspaceSlug: string;
  label: string;
  value: readonly string[];
  onChange(tags: string[]): void;
}): JSX.Element {
  const { accessToken, workspaceId } = useLeadWorkspace(workspaceSlug);
  const known = useSiteTags(accessToken, workspaceId);
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1">
      {value.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          onRemove={() => onChange(value.filter((entry) => entry !== tag))}
        />
      ))}
      {value.length < LEAD_TAGS_MAX ? (
        <TagPicker
          label={label}
          known={known}
          taken={value}
          onPick={(tag) => onChange([...value, tag])}
        >
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 rounded-full">
            <PlusIcon aria-hidden="true" className="size-3" />
            {value.length === 0 ? 'Choose a tag' : 'Add tag'}
          </Button>
        </TagPicker>
      ) : null}
    </div>
  );
}

/** One tag as a setting (an automation's start or step). */
export function TagSelect({
  workspaceSlug,
  label,
  value,
  onChange,
}: {
  workspaceSlug: string;
  label: string;
  value: string | null;
  onChange(tag: string): void;
}): JSX.Element {
  const { accessToken, workspaceId } = useLeadWorkspace(workspaceSlug);
  const known = useSiteTags(accessToken, workspaceId);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      <TagPicker label={label} known={known} onPick={onChange}>
        <Button
          type="button"
          variant="outline"
          className="w-full justify-start font-normal"
          aria-label={value === null ? label : `${label} ${value}`}
        >
          <TagIcon aria-hidden="true" className="text-muted-foreground" />
          <span className={cn('truncate', value === null && 'text-muted-foreground')}>
            {value ?? 'Choose or type a tag…'}
          </span>
        </Button>
      </TagPicker>
    </div>
  );
}
