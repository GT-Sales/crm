'use client';

import type { JSX } from 'react';
import {
  CAMPAIGN_MAX_GOAL_STAGES,
  DEFAULT_CAMPAIGN_RULES,
  type CampaignRules,
  type FlowDraft,
} from '@gt-sales/contracts';

import { ChoiceChips } from './choice-chips';
import type { FlowStepsEditor } from './flow-steps';
import { stagesOf, triggerLeadTypes } from './lead-type-choices';
import { CheckRow } from './step-forms';

/** `draft` with these rules; without any it is a plain automation again. */
function withRules(draft: FlowDraft, rules: CampaignRules | undefined): FlowDraft {
  const { campaign: _campaign, ...rest } = draft;
  return rules ? { ...rest, campaign: rules } : rest;
}

/**
 * Under an automation's start: whether it is a campaign (leads are in it, one
 * campaign at a time) and what ends it early for a lead.
 */
export function CampaignRulesForm({ editor }: { editor: FlowStepsEditor }): JSX.Element {
  const { draft, site } = editor;
  const rules = draft.campaign;
  const set = (next: Partial<CampaignRules>) =>
    editor.onChange(withRules(draft, { ...(rules ?? DEFAULT_CAMPAIGN_RULES), ...next }));
  const stages = stagesOf(site.catalog, triggerLeadTypes(draft.trigger));
  const mustBe = draft.trigger?.kind === 'campaign_picked';

  return (
    <section aria-label="Email sequence rules" className="flex flex-col gap-3 border-t pt-4">
      <CheckRow
        checked={rules !== undefined}
        disabled={mustBe && rules !== undefined}
        onChange={(checked) =>
          editor.onChange(withRules(draft, checked ? DEFAULT_CAMPAIGN_RULES : undefined))
        }
      >
        <span className="font-medium">This is an email sequence</span>
        <span className="block text-muted-foreground">
          You can see which leads are in it, and choose what ends it early.
        </span>
      </CheckRow>
      {rules ? (
        <>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-2 text-sm font-medium">Stop the emails when</legend>
            <CheckRow checked={rules.stopOnReply} onChange={(stopOnReply) => set({ stopOnReply })}>
              The customer replies
            </CheckRow>
            <CheckRow
              checked={rules.stopOnStatusChange}
              onChange={(stopOnStatusChange) => set({ stopOnStatusChange })}
            >
              The lead’s status changes
            </CheckRow>
            <CheckRow checked disabled onChange={() => undefined}>
              The customer unsubscribes (always)
            </CheckRow>
          </fieldset>
          {stages.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <ChoiceChips
                label="It worked when the lead becomes"
                choices={stages.map((stage) => ({ value: stage.key, label: stage.label }))}
                value={rules.goalStages}
                max={CAMPAIGN_MAX_GOAL_STAGES}
                onChange={(keys) =>
                  set({
                    goalStages: stages
                      .map((stage) => stage.key)
                      .filter((stage) => keys.includes(stage)),
                  })
                }
              />
              <p className="text-xs text-muted-foreground">
                These end the sequence too, and count as finished.
              </p>
            </div>
          ) : null}
          <CheckRow checked={rules.allowAgain} onChange={(allowAgain) => set({ allowAgain })}>
            A lead can start it more than once
          </CheckRow>
        </>
      ) : null}
    </section>
  );
}
