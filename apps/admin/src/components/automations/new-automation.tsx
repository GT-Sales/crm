'use client';

import { useState, type JSX } from 'react';
import type { FlowCatalogResponse, FlowDraft } from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@gt-sales/ui';
import { PlusIcon, SparklesIcon } from 'lucide-react';

import { useOptionalAssistant } from '../ai/assistant-provider';
import { CAMPAIGN_RECIPES } from './campaign-recipes';
import { RECIPES } from './recipes';

/** What a new automation made from nothing is called until it is renamed. */
export const UNTITLED = 'New automation';

/**
 * "New automation": pick what you want to happen and land on an automation
 * that is already filled in, instead of naming an empty one.
 */
export function NewAutomation({
  catalog,
  onCreate,
}: {
  catalog: FlowCatalogResponse | undefined;
  /** Makes the automation (off) and opens it; answers why when it could not. */
  onCreate(name: string, draft: FlowDraft | null): Promise<string | undefined>;
}): JSX.Element {
  const assistant = useOptionalAssistant();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string>();
  const [message, setMessage] = useState<string>();
  const canAskAi =
    assistant?.capabilities.status === 'ready' &&
    assistant.capabilities.data.available &&
    assistant.capabilities.data.automationAuthoring === true;

  async function create(id: string, name: string, draft: FlowDraft | null) {
    if (creating) return;
    setCreating(id);
    setMessage(undefined);
    const refusal = await onCreate(name, draft);
    setCreating(undefined);
    if (refusal === undefined) setOpen(false);
    else setMessage(refusal);
  }

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <PlusIcon aria-hidden="true" />
        New automation
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setMessage(undefined);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>What do you want to happen?</DialogTitle>
            <DialogDescription>
              Pick the closest one. You can change everything, and nothing runs until you turn it
              on.
            </DialogDescription>
          </DialogHeader>
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <ul className="grid gap-2 sm:grid-cols-2">
            {[...RECIPES, ...CAMPAIGN_RECIPES]
              .filter((recipe) => recipe.fits?.(catalog) ?? true)
              .map(({ id, icon: Icon, title, hint, build }) => (
                <li key={id}>
                  <button
                    type="button"
                    disabled={creating !== undefined}
                    aria-busy={creating === id}
                    className="flex h-full w-full items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors outline-none hover:border-primary/50 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
                    onClick={() => void create(id, title, build(catalog))}
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-crm-chip text-crm-chip-foreground"
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{title}</span>
                      <span className="block text-sm text-muted-foreground">{hint}</span>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={creating !== undefined}
              onClick={() => void create('scratch', UNTITLED, null)}
            >
              Start from scratch
            </Button>
            {canAskAi && assistant ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  assistant.open();
                }}
              >
                <SparklesIcon aria-hidden="true" />
                Describe it to Ask AI
              </Button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
