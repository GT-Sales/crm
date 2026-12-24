'use client';

import type { JSX, ReactNode } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';
import { MailIcon, ZapIcon } from 'lucide-react';

/**
 * The one question before customers start getting email: what they will get
 * and when. Automations that email no customer
 * are asked about only when there is a `note` to read first.
 */
export function TurnOnDialog({
  open,
  title,
  sentence,
  emails = [],
  builtIn,
  emailsCustomers = true,
  busy,
  error,
  confirmLabel = 'Turn on',
  note,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  /** "When a SIM order moves to Dispatched: send the customer the Dispatched email". */
  sentence: string;
  /** The emails a customer can get; the ones the sentence leaves out are named. */
  emails?: readonly string[];
  /** Ready-made emails are ones a website often sends itself. */
  builtIn: boolean;
  /** False when only `note` needs saying. */
  emailsCustomers?: boolean;
  busy: boolean;
  error?: string | undefined;
  confirmLabel?: string;
  note?: ReactNode;
  onConfirm(): void;
  onClose(): void;
}): JSX.Element {
  const unnamed = emails.some((email) => !sentence.includes(email));
  const Icon = emailsCustomers ? MailIcon : ZapIcon;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {emailsCustomers ? 'This will email customers' : `Turn on “${title}”?`}
          </DialogTitle>
          <DialogDescription>
            It starts with the next one. Nothing is done about leads and changes from before.
          </DialogDescription>
        </DialogHeader>
        <p className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>
            {sentence}
            {unnamed ? (
              <span className="mt-1 block text-muted-foreground">
                {emails.length === 1 ? 'The email' : 'The emails'} a customer can get:{' '}
                {emails.join(', ')}
              </span>
            ) : null}
          </span>
        </p>
        {builtIn && emailsCustomers ? (
          <p className="text-sm text-muted-foreground">
            If the website already sends this email itself, customers would get it twice.
          </p>
        ) : null}
        {note ? <div className="text-sm text-muted-foreground">{note}</div> : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={onConfirm}>
            {busy ? 'One moment…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
