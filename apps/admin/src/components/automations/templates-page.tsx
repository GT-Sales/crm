'use client';

import { useState, type JSX } from 'react';
import { DEFAULT_CAMPAIGN_RULES } from '@gt-sales/contracts';
import { Button } from '@gt-sales/ui';

import { describeError } from '../../lib/error-text';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { PageHeader } from '../page-header';
import { AskAiButton } from './ask-ai-button';
import { CAMPAIGN_RECIPES } from './campaign-recipes';
import { ModuleTabs } from './module-tabs';
import { RECIPES, type Recipe } from './recipes';
import { useCatalog, useCreateAutomation } from './use-site';

/** Automations › Templates: ready-made campaigns and automations to start from. */
export function TemplatesPage({ workspaceSlug }: { workspaceSlug: string }): JSX.Element {
  const catalog = useCatalog(workspaceSlug);
  const create = useCreateAutomation(workspaceSlug);
  const [creating, setCreating] = useState<string>();
  const [message, setMessage] = useState<string>();

  async function use(id: string, name: string, draft: Parameters<typeof create>[1]) {
    if (creating) return;
    setCreating(id);
    setMessage(undefined);
    const refusal = await create(name, draft);
    setCreating(undefined);
    setMessage(refusal);
  }

  const cards = (recipes: readonly Recipe[]) => (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {recipes
        .filter((recipe) => recipe.fits?.(catalog.data) ?? true)
        .map(({ id, icon: Icon, title, hint, build }) => (
          <li key={id}>
            <button
              type="button"
              disabled={creating !== undefined}
              aria-busy={creating === id}
              className="flex h-full w-full items-start gap-3 rounded-xl border bg-card p-4 text-left transition-colors outline-none hover:border-primary/50 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
              onClick={() => void use(id, title, build(catalog.data))}
            >
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-crm-chip text-crm-chip-foreground"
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
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Templates"
        description="Start from one of these. You can change everything, and nothing runs until you turn it on."
        actions={<AskAiButton>Describe it to AI</AskAiButton>}
      />
      <ModuleTabs workspaceSlug={workspaceSlug} current="templates" />
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {!catalog.data && !catalog.error ? (
        <LoadingSkeleton label="Loading the templates…" variant="list" />
      ) : (
        <>
          {catalog.error ? (
            <p role="alert" className="text-sm text-destructive">
              {describeError(catalog.failure, 'load this website’s choices')}
            </p>
          ) : null}
          <section aria-labelledby="campaign-templates" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="campaign-templates" className="text-base font-semibold">
                Campaigns
              </h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={creating !== undefined}
                onClick={() =>
                  void use('blank-campaign', 'New campaign', {
                    schemaVersion: 1,
                    trigger: {
                      kind: 'tag_added',
                      leadTypes: (catalog.data?.leadTypes ?? [])
                        .filter((type) => type.used)
                        .map((type) => type.key),
                      tag: null,
                      when: null,
                    },
                    campaign: DEFAULT_CAMPAIGN_RULES,
                    steps: [],
                  })
                }
              >
                Empty campaign
              </Button>
            </div>
            {cards(CAMPAIGN_RECIPES)}
          </section>
          <section aria-labelledby="automation-templates" className="flex flex-col gap-3">
            <h2 id="automation-templates" className="text-base font-semibold">
              Automations
            </h2>
            {cards(RECIPES)}
          </section>
        </>
      )}
    </div>
  );
}
