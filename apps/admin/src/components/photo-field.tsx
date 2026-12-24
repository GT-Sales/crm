'use client';

import { useId, useRef, useState } from 'react';
import { Button } from '@gt-sales/ui';
import { UserRoundIcon } from 'lucide-react';

import { PHOTO_ACCEPT, photoFromFile } from '../lib/staff-photo';
import { StaffAvatar } from './staff-photos';

/** Choosing one's own photo: a preview, the button, and why a file was refused. */
export function PhotoField({
  name,
  photo,
  disabled,
  onChange,
}: {
  name: string;
  photo: string | undefined;
  disabled?: boolean;
  onChange(photo: string): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [error, setError] = useState<string>();

  async function choose(file: File | undefined) {
    if (!file) return;
    setError(undefined);
    try {
      onChange(await photoFromFile(file));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That photo could not be read.');
    }
  }

  return (
    <div className="flex items-center gap-4">
      <StaffAvatar
        name={name}
        photo={photo}
        className="size-16 shrink-0"
        fallbackClassName="text-lg"
        {...(name.trim() ? {} : { fallback: <UserRoundIcon className="size-6" /> })}
      />
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <input
          ref={input}
          type="file"
          accept={PHOTO_ACCEPT}
          aria-label="Your photo"
          className="sr-only"
          tabIndex={-1}
          disabled={disabled}
          onChange={(event) => {
            void choose(event.target.files?.[0]);
            // The same file can be chosen again after an error.
            event.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-describedby={id}
          onClick={() => input.current?.click()}
        >
          {photo ? 'Change photo' : 'Add your photo'}
        </Button>
        <p
          id={id}
          role={error ? 'alert' : undefined}
          className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {error ?? 'A clear photo of your face. JPG, PNG or WebP.'}
        </p>
      </div>
    </div>
  );
}
