'use client';

import type { JSX } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';

import { plural } from './campaign-words';

/**
 * Asked before an email sequence with leads in it is turned off, because that takes
 * every one of them out for good. Pausing it is the choice that keeps them.
 */
export function TurnOffDialog({
  open,
  title,
  leads,
  paused,
  busy,
  error,
  onPause,
  onTurnOff,
  onClose,
}: {
  open: boolean;
  title: string;
  /** How many are in it now; undefined when the page does not know. */
  leads?: number | undefined;
  /** Already paused: only turning it off is left to ask about. */
  paused: boolean;
  busy: boolean;
  error?: string | undefined;
  onPause(): void;
  onTurnOff(): void;
  onClose(): void;
}): JSX.Element {
  const who = leads === undefined ? 'every lead in it' : `the ${plural(leads, 'lead')} in it`;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{paused ? `Turn off “${title}”?` : 'Pause it, or turn it off?'}</DialogTitle>
          <DialogDescription>
            Turning it off takes {who} out for good. Turning it on again does not bring them back.
          </DialogDescription>
        </DialogHeader>
        {paused ? null : (
          <p className="rounded-lg border bg-muted/40 p-3 text-sm">
            Pausing sends nothing and keeps every lead in place. When you start it again, they go on
            from where they were.
          </p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onTurnOff}>
            Turn off
          </Button>
          {paused ? null : (
            <Button type="button" disabled={busy} onClick={onPause}>
              Pause
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
