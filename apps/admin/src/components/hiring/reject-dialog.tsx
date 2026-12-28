'use client';

import { useState } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';

/**
 * Asked before an application is moved to Rejected, on the board and in the
 * panel: that move mails the applicant (`application_rejected`), and a mail
 * cannot be taken back by moving them again.
 */
export function RejectDialog({
  name,
  onConfirm,
  onCancel,
}: {
  /** The applicant asked about; nothing is asked without one. */
  name: string | undefined;
  onConfirm(): void;
  onCancel(): void;
}) {
  // The name stays in the title while the dialog fades out.
  const [shown, setShown] = useState(name);
  if (name !== undefined && name !== shown) setShown(name);
  return (
    <Dialog open={name !== undefined} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject {shown}?</DialogTitle>
          <DialogDescription>
            This can email them that they were not selected. An email can’t be taken back, even if
            you move them again.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
