'use client';

import { useId, useState, type FormEvent, type JSX } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Textarea,
} from '@gt-sales/ui';

export function RenameDialog({
  name: currentName,
  description: currentDescription,
  onRename,
  onClose,
}: {
  name: string;
  description: string | null;
  /** Answers why it could not, or undefined once saved. */
  onRename(name: string, description: string | null): Promise<string | undefined>;
  onClose(): void;
}): JSX.Element {
  const id = useId();
  const [name, setName] = useState(currentName);
  const [description, setDescription] = useState(currentDescription ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || name.trim() === '') return;
    setBusy(true);
    setMessage(undefined);
    const refusal = await onRename(name.trim(), description.trim() || null);
    setBusy(false);
    if (refusal === undefined) onClose();
    else setMessage(refusal);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Rename</DialogTitle>
            <DialogDescription>Only your team sees this.</DialogDescription>
          </DialogHeader>
          <FormField id={`${id}-name`} label="Name">
            <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </FormField>
          <FormField id={`${id}-description`} label="Note for the team (optional)">
            <Textarea
              rows={2}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || name.trim() === ''}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
