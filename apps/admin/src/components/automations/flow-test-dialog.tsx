'use client';

import { useId, useState, type JSX } from 'react';
import {
  leadTypeEntry,
  statusDestinations,
  type FlowDefinition,
  type TestFlowRequest,
  type TestFlowResponse,
} from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  NativeSelect,
} from '@gt-sales/ui';

import { changeError } from './change-error';
import { findStepById } from './draft-mutations';
import {
  describeStep,
  reasonText,
  stepKindLabel,
  testStepOutcomeText,
  type FlowNames,
} from './flow-words';
import { STEP_ICONS } from './step-icons';
import { CUSTOMER_EMAIL_STEPS, hasStep } from './step-status';

/** The status changes that would start it, for the ones that need a real change. */
function sampleChanges({ trigger }: FlowDefinition): { from: string; to: string }[] {
  if (trigger.kind !== 'stage_entered' || trigger.fromStage === undefined) return [];
  const { leadType, fromStage, stage } = trigger;
  return (leadTypeEntry(leadType)?.stages ?? [])
    .filter((entry) => fromStage === 'any' || entry.key === fromStage)
    .flatMap((entry) =>
      statusDestinations(leadType, entry.key)
        .filter((to) => stage === 'any' || stage === to)
        .map((to) => ({ from: entry.key, to })),
    );
}

/** Tries the automation on a made-up lead and says what each step would do. */
export function FlowTestDialog({
  definition,
  names,
  email,
  onRun,
  onClose,
}: {
  definition: FlowDefinition;
  names: FlowNames;
  /** The signed-in member's own address: test email goes nowhere else. */
  email: string | undefined;
  onRun(request: Omit<TestFlowRequest, 'definition'>): Promise<TestFlowResponse>;
  onClose(): void;
}): JSX.Element {
  const id = useId();
  const [sendEmail, setSendEmail] = useState(false);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<TestFlowResponse>();
  const samples = sampleChanges(definition);
  const sample = samples[sampleIndex];
  const emails = hasStep(definition.steps, CUSTOMER_EMAIL_STEPS);
  const leadType = definition.trigger.kind === 'stage_entered' ? definition.trigger.leadType : '';

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      setResult(
        await onRun({
          ...(emails && sendEmail ? { sendEmail: true } : {}),
          ...(sample ? { transition: sample } : {}),
        }),
      );
    } catch (caught) {
      setError(changeError(caught, 'run the test'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Test it</DialogTitle>
          <DialogDescription>
            It runs on a made-up lead. No real lead changes and no customer is emailed.
          </DialogDescription>
        </DialogHeader>
        {samples.length > 1 ? (
          <FormField id={id} label="Pretend this happens">
            <NativeSelect
              disabled={busy}
              value={sampleIndex}
              onChange={(event) => {
                setSampleIndex(Number(event.target.value));
                setResult(undefined);
              }}
            >
              {samples.map(({ from, to }, index) => (
                <option key={`${from}:${to}`} value={index}>
                  {names.stage(leadType, from)} to {names.stage(leadType, to)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        ) : null}
        {emails ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              disabled={busy}
              checked={sendEmail}
              onChange={(event) => {
                setSendEmail(event.target.checked);
                setResult(undefined);
              }}
            />
            <span>
              Send me the email, at <strong>{email || 'your sign-in address'}</strong>
            </span>
          </label>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {result ? (
          <section
            aria-label="Test result"
            aria-live="polite"
            className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3 text-sm"
          >
            <p className="font-medium">
              {result.conditionsMatched === false
                ? 'The made-up lead does not match your “Only when”, so nothing would happen.'
                : result.status === 'completed'
                  ? 'It works. This is what would happen:'
                  : `It would stop${
                      result.reason ? `: ${reasonText(result.reason, result.detail)}` : '.'
                    }`}
            </p>
            {result.steps.length > 0 ? (
              <ol className="flex flex-col gap-2">
                {result.steps.map((step, index) => {
                  const Icon = STEP_ICONS[step.stepKind];
                  const found = findStepById(definition.steps, step.stepId);
                  return (
                    <li key={`${step.stepId}:${index}`} className="flex items-start gap-2.5">
                      <Icon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0">
                        <span className="block break-words">
                          {found ? describeStep(found.step, names) : stepKindLabel(step.stepKind)}
                        </span>
                        <span className="block text-muted-foreground">
                          {testStepOutcomeText(step)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : null}
          </section>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button type="button" disabled={busy} onClick={() => void run()}>
            {busy ? 'Testing…' : result ? 'Test again' : 'Run the test'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
