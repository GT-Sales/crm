'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, CopyIcon, type LucideIcon } from 'lucide-react';
import { cn, Skeleton } from '@gt-sales/ui';

import { toast } from '../../lib/toast';

/**
 * The lead's details as one quiet list: a small heading with a rule beside
 * it, then one fact per line (icon, label, value, copy). What staff need on
 * every lead is always open; the rest waits in dropdowns
 * (`CollapsibleSection`), closed until asked for.
 */

/** Copies one value; the icon turns into a tick for a moment. */
export function CopyValueButton({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      toast('The browser did not allow copying. Select the text and copy it instead.', {
        tone: 'error',
      });
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
      title={copied ? 'Copied' : 'Copy'}
      className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {copied ? (
        <CheckIcon className="size-4" aria-hidden="true" />
      ) : (
        <CopyIcon className="size-4" aria-hidden="true" />
      )}
    </button>
  );
}

const ROW =
  'group/row grid min-h-9 grid-cols-[1rem_5.5rem_minmax(0,1fr)_auto] items-center gap-x-2 py-1 text-[13px] sm:grid-cols-[1rem_7.5rem_minmax(0,1fr)_auto] sm:gap-x-3';

/** A row's icon and name, which light up while the row is pointed at or in use. */
const ROW_NAME =
  'text-muted-foreground transition-colors group-focus-within/row:text-foreground group-hover/row:text-foreground';

/** Holds a value's place, at a text line's height, while the value is read. */
export function ValueSkeleton({ className }: { className?: string }) {
  return (
    <span className="flex h-5 items-center" aria-hidden="true">
      <Skeleton className={cn('h-3 w-32 max-w-full', className)} />
    </span>
  );
}

/**
 * One fact in a `<dl>`: icon, label, value and, with `copy`, a copy button.
 * `children` is what is shown; `copy` the plain text that is copied.
 */
export function RecordRow({
  icon: Icon,
  label,
  copy,
  children,
}: {
  icon: LucideIcon;
  label: string;
  copy?: string;
  children: ReactNode;
}) {
  return (
    <div className={ROW}>
      <Icon className={cn('size-4', ROW_NAME)} aria-hidden="true" />
      <dt className={ROW_NAME}>{label}</dt>
      <dd className={cn('min-w-0 font-medium break-words', copy ? undefined : 'col-span-2')}>
        {children}
      </dd>
      {copy ? (
        <dd className="-my-1">
          <CopyValueButton label={label} value={copy} />
        </dd>
      ) : null}
    </div>
  );
}

/**
 * A row of the panel's property list. One that holds a control is its label,
 * so the control keeps the row's name.
 */
export function PropertyRow({
  icon: Icon,
  label,
  control = false,
  children,
}: {
  icon: LucideIcon;
  label: string;
  control?: boolean;
  children: ReactNode;
}) {
  const Row = control ? 'label' : 'div';
  return (
    <Row data-slot="panel-property" className={ROW}>
      <Icon className={cn('size-4', ROW_NAME)} aria-hidden="true" />
      <span className={ROW_NAME}>{label}</span>
      <span className={cn('col-span-2 min-w-0', control ? undefined : 'truncate font-medium')}>
        {children}
      </span>
    </Row>
  );
}

/** A small capital heading with a rule running to the edge, or to its action. */
export function SectionHeading({
  id,
  children,
  action,
}: {
  id?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center gap-3">
      <h2 id={id} className="text-[13px] font-semibold text-foreground">
        {children}
      </h2>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      {action}
    </div>
  );
}

/** A section that is always open. */
export function RecordSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-1">
      <SectionHeading id={headingId} action={action}>
        {title}
      </SectionHeading>
      {children}
    </section>
  );
}

/** The dropdowns, as one bordered group of rows. */
export const DROPDOWN_GROUP = 'flex min-w-0 flex-col divide-y overflow-hidden rounded-lg border';

/**
 * A section behind a dropdown, closed until its heading is pressed. Its
 * content stays mounted, so an edit in progress survives closing it.
 * `summary` says how much is inside. A new `openSignal` opens it from outside.
 */
export function CollapsibleSection({
  title,
  summary,
  action,
  openSignal = 0,
  children,
}: {
  title: string;
  summary?: string;
  /** Shown beside the heading while the section is open. */
  action?: ReactNode;
  openSignal?: number;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(openSignal > 0);
  const [seenSignal, setSeenSignal] = useState(openSignal);
  if (seenSignal !== openSignal) {
    setSeenSignal(openSignal);
    setOpen(true);
  }
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0">
      <div className="flex items-center gap-1 pr-2">
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            aria-describedby={summary ? `${id}-summary` : undefined}
            onClick={() => setOpen((current) => !current)}
            className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left text-sm font-medium outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                open ? undefined : '-rotate-90',
              )}
            />
            <span id={`${id}-title`}>{title}</span>
          </button>
        </h2>
        {summary ? (
          <span
            id={`${id}-summary`}
            className={cn('px-2 text-xs text-muted-foreground', open && action ? 'hidden' : null)}
          >
            {summary}
          </span>
        ) : null}
        {open ? action : null}
      </div>
      <div id={`${id}-body`} hidden={!open} className="px-4 pb-3">
        {children}
      </div>
    </section>
  );
}
