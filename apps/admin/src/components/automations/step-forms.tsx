'use client';

import { useId, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  AUTOMATION_MAX_DATE_OFFSET_DAYS,
  AUTOMATION_MAX_DETAIL_WAIT_DAYS,
  AUTOMATION_MAX_HOURS,
  AUTOMATION_MAX_TRIGGER_DAYS,
  AUTOMATION_MAX_WAIT_DAYS,
  FLOW_TASK_VARIABLES,
  MAX_NOTIFY_EMAILS,
  NON_LEAD_TEMPLATES,
  automationKeySchema,
  emailTemplateKeySchema,
  notifyEmailsSchema,
  statusDestinations,
  type Duration,
  type FlowCatalogResponse,
  type FlowDraftStep,
  type FlowDraftTrigger,
  type FlowLeadChange,
  type FlowTriggerKind,
} from '@gt-sales/contracts';
import { Button, FormField, Input, Label, NativeSelect, Textarea } from '@gt-sales/ui';
import {
  ArrowRightLeftIcon,
  CalendarClockIcon,
  HourglassIcon,
  InboxIcon,
  ListTodoIcon,
  MegaphoneIcon,
  MessageSquareReplyIcon,
  PencilIcon,
  PencilLineIcon,
  PlusIcon,
  TagIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';

import { NEW_EMAIL_KEY } from '../email/new-email-form';
import { EmailWords } from '../email/template-editor';
import { AutomationEmailDialog } from './automation-email-dialog';
import { SendDataForm } from './send-data-form';
import { TagSelect } from '../leads/lead-tags';
import { ChoiceChips } from './choice-chips';
import { ConditionBuilder } from './condition-builder';
import { hourText, leadTypePlural, type FlowNames } from './flow-words';
import { catalogLeadTypes, stagesOf, triggerLeadTypes, usedLeadTypes } from './lead-type-choices';
import { NumberInput } from './number-input';

export interface FormSite {
  readonly workspaceSlug: string;
  readonly catalog: FlowCatalogResponse | undefined;
  readonly names: FlowNames;
  /**
   * Reads the website's choices again after an email was written or an app
   * connected here. Absent where that cannot be done in place; the email step
   * then links to the emails.
   */
  readonly onChoicesChanged?: () => Promise<void>;
}

const OWNER = 'owner';
const NO_ONE = 'none';

/** Every way an automation can start, as the first choice shows them. */
export const TRIGGER_CHOICES: readonly {
  kind: FlowTriggerKind;
  icon: LucideIcon;
  title: string;
  hint: string;
}[] = [
  {
    kind: 'lead_submitted',
    icon: InboxIcon,
    title: 'A new lead or order comes in',
    hint: 'Right after someone sends a form or places an order.',
  },
  {
    kind: 'tag_added',
    icon: TagIcon,
    title: 'A lead gets a tag',
    hint: 'For example, someone adds the tag “No answer”.',
  },
  {
    kind: 'stage_entered',
    icon: ArrowRightLeftIcon,
    title: 'A status changes',
    hint: 'For example, an order moves to Dispatched.',
  },
  {
    kind: 'time_in_stage',
    icon: HourglassIcon,
    title: 'A lead stays in one status too long',
    hint: 'For example, still Pending after 2 days.',
  },
  {
    kind: 'after_submitted',
    icon: CalendarClockIcon,
    title: 'Some time after a lead comes in',
    hint: 'For example, 3 days later.',
  },
  {
    kind: 'date_near',
    icon: CalendarClockIcon,
    title: 'A date on the lead is near',
    hint: 'For example, the day before the delivery date.',
  },
  {
    kind: 'property_changed',
    icon: PencilLineIcon,
    title: 'A detail changes',
    hint: 'For example, someone adds a tracking number.',
  },
  {
    kind: 'customer_replied',
    icon: MessageSquareReplyIcon,
    title: 'A customer replies',
    hint: 'When they answer an email from the CRM.',
  },
  {
    kind: 'campaign_picked',
    icon: MegaphoneIcon,
    title: 'Another automation moves a lead here',
    hint: 'Only through the step “Move to another email sequence”.',
  },
  {
    kind: 'task_overdue',
    icon: ListTodoIcon,
    title: 'A task is overdue',
    hint: 'When a task on a lead passes its due date.',
  },
];

/** A status change to one status, from any: a tag can complete its filter later. */
const startsWithTags = (trigger: FlowDraftTrigger): boolean =>
  trigger.kind === 'stage_entered' &&
  trigger.stage !== null &&
  trigger.stage !== 'any' &&
  (trigger.fromStage === undefined || trigger.fromStage === 'any');

/** What a new start can be: leads are never put in by hand any more. */
const OFFERED_TRIGGERS = TRIGGER_CHOICES.filter((entry) => entry.kind !== 'campaign_picked');

/** A trigger of `kind`, keeping what the last one already said about which leads. */
export function triggerOfKind(
  kind: FlowTriggerKind,
  previous: FlowDraftTrigger | null,
  catalog: FlowCatalogResponse | undefined,
): FlowDraftTrigger {
  const all = catalogLeadTypes(catalog).map((type) => type.key);
  const kept = triggerLeadTypes(previous);
  const likely = kept.length > 0 ? kept : (usedLeadTypes(catalog) ?? all).slice(0, 1);
  const when = previous?.when ?? null;
  const leadType = likely[0] ?? null;
  switch (kind) {
    case 'lead_submitted':
      return { kind, leadTypes: likely, when };
    case 'stage_entered':
      return { kind, leadType, fromStage: 'any', stage: null, when };
    case 'time_in_stage':
      return { kind, leadType, stage: null, after: { amount: 2, unit: 'days' }, when };
    case 'after_submitted':
      return { kind, leadTypes: likely, after: { amount: 3, unit: 'days' }, when };
    case 'task_overdue':
      return { kind, leadTypes: [], after: null, when };
    case 'tag_added':
      return { kind, leadTypes: likely, tag: null, when };
    case 'campaign_picked':
    case 'customer_replied':
      return { kind, leadTypes: likely, when };
    case 'property_changed':
      return { kind, leadTypes: likely, key: null, value: null, when };
    case 'date_near':
      return { kind, leadTypes: likely, key: null, days: -1, hour: 9, when };
  }
}

export function CheckRow({
  checked,
  disabled = false,
  onChange,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
  children: ReactNode;
}): JSX.Element {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

function DurationFields({
  label,
  value,
  maxDays,
  onChange,
}: {
  label: string;
  value: Duration | null;
  maxDays: number;
  onChange(next: Duration): void;
}): JSX.Element {
  const id = useId();
  const unit = value?.unit ?? 'days';
  const most = unit === 'hours' ? AUTOMATION_MAX_HOURS : maxDays;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <NumberInput
          id={id}
          className="w-24"
          whole
          min={1}
          max={most}
          value={value?.amount ?? null}
          onChange={(amount) => {
            if (amount !== null) onChange({ amount: Math.round(amount), unit });
          }}
        />
        <NativeSelect
          aria-label={`${label}: hours or days`}
          className="w-auto"
          value={unit}
          onChange={(event) => {
            const next = event.target.value === 'hours' ? 'hours' : 'days';
            const limit = next === 'hours' ? AUTOMATION_MAX_HOURS : maxDays;
            onChange({ amount: Math.min(value?.amount ?? 1, limit), unit: next });
          }}
        >
          <option value="hours">hours</option>
          <option value="days">days</option>
        </NativeSelect>
      </div>
    </div>
  );
}

/** Which leads, for a trigger that takes one type: the ones this website gets come first. */
function LeadTypeSelect({
  value,
  site,
  onChange,
}: {
  value: string | null;
  site: FormSite;
  onChange(leadType: string): void;
}): JSX.Element {
  const id = useId();
  const types = catalogLeadTypes(site.catalog);
  const used = usedLeadTypes(site.catalog);
  const option = ({ key }: { key: string }) => (
    <option key={key} value={key}>
      {leadTypePlural(key, site.names)}
    </option>
  );
  return (
    <FormField id={id} label="Which leads?">
      <NativeSelect value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled>
          Choose…
        </option>
        {used ? (
          <>
            {types.filter((type) => used.includes(type.key)).map(option)}
            <optgroup label="Not received on this website yet">
              {types.filter((type) => !used.includes(type.key)).map(option)}
            </optgroup>
          </>
        ) : (
          types.map(option)
        )}
      </NativeSelect>
    </FormField>
  );
}

/** Which leads, for a trigger that takes several types. */
function LeadTypeChips({
  label,
  value,
  site,
  onChange,
}: {
  label: string;
  value: readonly string[];
  site: FormSite;
  onChange(leadTypes: string[]): void;
}): JSX.Element {
  const [showAll, setShowAll] = useState(false);
  const types = catalogLeadTypes(site.catalog);
  const used = usedLeadTypes(site.catalog);
  const visible =
    showAll || !used
      ? types
      : types.filter((type) => used.includes(type.key) || value.includes(type.key));
  return (
    <div className="flex flex-col items-start gap-2">
      <ChoiceChips
        label={label}
        choices={visible.map((type) => ({
          value: type.key,
          label: leadTypePlural(type.key, site.names),
        }))}
        value={value}
        onChange={onChange}
      />
      {visible.length < types.length ? (
        <button
          type="button"
          className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onClick={() => setShowAll(true)}
        >
          Show other lead types
        </button>
      ) : null}
    </div>
  );
}

function StatusSelect({
  label,
  value,
  stages,
  any,
  onChange,
}: {
  label: string;
  value: string | null;
  stages: readonly { key: string; label: string }[];
  /** The words for "any status", where that is a choice. */
  any?: string;
  onChange(stage: string): void;
}): JSX.Element {
  const id = useId();
  const known = value === null || value === 'any' || stages.some((stage) => stage.key === value);
  return (
    <FormField id={id} label={label}>
      <NativeSelect value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled>
          Choose a status…
        </option>
        {any ? <option value="any">{any}</option> : null}
        {stages.map((stage) => (
          <option key={stage.key} value={stage.key}>
            {stage.label}
          </option>
        ))}
        {known ? null : <option value={value ?? ''}>{value} (no longer available)</option>}
      </NativeSelect>
    </FormField>
  );
}

/**
 * "From" and "To", as one question. The API knows two versions of this
 * trigger: without `fromStage` it also starts for a lead that comes in with
 * the status already; with it, only for a real change. The checkbox is that
 * difference in words.
 */
function StatusChangeFields({
  trigger,
  site,
  onChange,
}: {
  trigger: Extract<FlowDraftTrigger, { kind: 'stage_entered' }>;
  site: FormSite;
  onChange(next: FlowDraftTrigger): void;
}): JSX.Element {
  const leadType = trigger.leadType ?? '';
  const stages = stagesOf(site.catalog, trigger.leadType === null ? [] : [trigger.leadType]).filter(
    (stage) => stage.key !== 'incomplete',
  );
  const from = trigger.fromStage ?? 'any';
  const reachable = statusDestinations(leadType, from);
  // A status a lead only ever starts in cannot be moved to: only "comes in with it" fits.
  const startsOnly =
    trigger.stage !== null && trigger.stage !== 'any' && !reachable.includes(trigger.stage);
  const { fromStage: _from, ...base } = trigger;

  return (
    <>
      <LeadTypeSelect
        value={trigger.leadType}
        site={site}
        onChange={(next) => onChange({ ...base, leadType: next, fromStage: 'any', stage: null })}
      />
      {trigger.leadType === null ? null : (
        <>
          <div className="grid gap-4 @md:grid-cols-2">
            <StatusSelect
              label="From"
              any="Any status"
              value={from}
              stages={stagesOf(site.catalog, [leadType]).filter(
                (stage) => statusDestinations(leadType, stage.key).length > 0,
              )}
              onChange={(next) => {
                const keeps =
                  trigger.stage === 'any' ||
                  (trigger.stage !== null &&
                    statusDestinations(leadType, next).includes(trigger.stage));
                onChange({ ...base, fromStage: next, stage: keeps ? trigger.stage : null });
              }}
            />
            <StatusSelect
              label="To"
              any="Any other status"
              value={trigger.stage}
              stages={
                from === 'any' ? stages : stages.filter((stage) => reachable.includes(stage.key))
              }
              onChange={(next) => {
                const onlyStarts = next !== 'any' && !reachable.includes(next);
                const keepsEntry = trigger.fromStage === undefined && trigger.stage !== null;
                onChange(
                  onlyStarts || (keepsEntry && next !== 'any')
                    ? { ...base, stage: next }
                    : { ...base, fromStage: from, stage: next },
                );
              }}
            />
          </div>
          {from === 'any' && trigger.stage !== null && trigger.stage !== 'any' ? (
            <CheckRow
              checked={trigger.fromStage === undefined}
              disabled={startsOnly && trigger.fromStage === undefined}
              onChange={(checked) => onChange(checked ? base : { ...base, fromStage: 'any' })}
            >
              Also when a lead comes in with this status already
            </CheckRow>
          ) : null}
        </>
      )}
    </>
  );
}

/** The lead details this automation's leads have, as one choice. */
function DetailSelect({
  label,
  value,
  dates = false,
  site,
  leadTypes,
  onChange,
}: {
  label: string;
  value: string | null;
  /** Dates only. */
  dates?: boolean;
  site: FormSite;
  leadTypes: readonly string[];
  onChange(key: string): void;
}): JSX.Element {
  const id = useId();
  const details = detailsOf(site.catalog, leadTypes, dates);
  const known = value === null || details.some((entry) => entry.key === value);
  return (
    <FormField
      id={id}
      label={label}
      {...(dates && details.length === 0
        ? { hint: 'These leads have no date field yet. Add one in Settings, under Lead details.' }
        : {})}
    >
      <NativeSelect value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled>
          Choose…
        </option>
        {details.map((entry) => (
          <option key={entry.key} value={entry.key}>
            {entry.label}
          </option>
        ))}
        {known ? null : <option value={value ?? ''}>{site.names.property(value ?? '')}</option>}
      </NativeSelect>
    </FormField>
  );
}

function detailsOf(
  catalog: FlowCatalogResponse | undefined,
  leadTypes: readonly string[],
  dates: boolean,
): FlowCatalogResponse['properties'] {
  return (catalog?.properties ?? []).filter(
    (entry) =>
      (!dates || entry.kind === 'date') &&
      (leadTypes.length === 0 ||
        entry.leadTypes.length === 0 ||
        entry.leadTypes.some((type) => leadTypes.includes(type))),
  );
}

/** For a choice or a yes/no detail: any change, or only one value. */
function ChangedValueField({
  trigger,
  site,
  onChange,
}: {
  trigger: Extract<FlowDraftTrigger, { kind: 'property_changed' }>;
  site: FormSite;
  onChange(next: FlowDraftTrigger): void;
}): JSX.Element | null {
  const id = useId();
  const detail = site.catalog?.properties.find((entry) => entry.key === trigger.key);
  const yesNo = detail?.kind === 'yesNo';
  const options = yesNo
    ? [
        { value: 'true', label: 'Yes' },
        { value: 'false', label: 'No' },
      ]
    : detail?.kind === 'choice'
      ? (detail.options ?? [])
      : [];
  if (options.length === 0) return null;
  return (
    <FormField id={id} label="Changed to what?">
      <NativeSelect
        value={trigger.value === null ? '' : String(trigger.value)}
        onChange={(event) => {
          const picked = event.target.value;
          onChange({
            ...trigger,
            value: picked === '' ? null : yesNo ? picked === 'true' : picked,
          });
        }}
      >
        <option value="">Anything</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </FormField>
  );
}

/** A moment around a date: "2 days before, at 9 AM". */
function DateMomentFields({
  days,
  hour,
  onChange,
}: {
  days: number;
  hour: number;
  onChange(next: { days: number; hour: number }): void;
}): JSX.Element {
  const id = useId();
  const side = days < 0 ? 'before' : days > 0 ? 'after' : 'on';
  return (
    <div className="grid gap-4 @md:grid-cols-2">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-side`}>On which day?</Label>
        <div className="flex items-center gap-2">
          {side === 'on' ? null : (
            <NumberInput
              aria-label="How many days"
              className="w-20"
              whole
              min={1}
              max={AUTOMATION_MAX_DATE_OFFSET_DAYS}
              value={Math.abs(days)}
              onChange={(amount) => {
                if (amount !== null) onChange({ days: side === 'before' ? -amount : amount, hour });
              }}
            />
          )}
          <NativeSelect
            id={`${id}-side`}
            value={side}
            onChange={(event) => {
              const amount = Math.abs(days) || 1;
              const picked = event.target.value;
              onChange({
                days: picked === 'on' ? 0 : picked === 'before' ? -amount : amount,
                hour,
              });
            }}
          >
            <option value="before">days before</option>
            <option value="on">On the date</option>
            <option value="after">days after</option>
          </NativeSelect>
        </div>
      </div>
      <FormField id={`${id}-hour`} label="At what time?">
        <NativeSelect
          value={String(hour)}
          onChange={(event) => onChange({ days, hour: Number(event.target.value) })}
        >
          {Array.from({ length: 24 }, (_, value) => (
            <option key={value} value={value}>
              {hourText(value)}
            </option>
          ))}
        </NativeSelect>
      </FormField>
    </div>
  );
}

/** When the automation starts: the kind, then only the settings that kind has. */
export function TriggerForm({
  trigger,
  site,
  onChange,
}: {
  trigger: FlowDraftTrigger | null;
  site: FormSite;
  onChange(next: FlowDraftTrigger): void;
}): JSX.Element {
  const id = useId();

  if (trigger === null) {
    return (
      <div role="group" aria-label="When should it start?" className="grid gap-2">
        {OFFERED_TRIGGERS.map(({ kind, icon: Icon, title, hint }) => (
          <button
            key={kind}
            type="button"
            className="flex items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors outline-none hover:border-primary/50 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onClick={() => onChange(triggerOfKind(kind, null, site.catalog))}
          >
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{title}</span>
              <span className="block text-sm text-muted-foreground">{hint}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <>
      <FormField id={`${id}-kind`} label="When should it start?">
        <NativeSelect
          value={trigger.kind}
          onChange={(event) => {
            const choice = TRIGGER_CHOICES.find((entry) => entry.kind === event.target.value);
            if (choice) onChange(triggerOfKind(choice.kind, trigger, site.catalog));
          }}
        >
          {TRIGGER_CHOICES.filter(
            (entry) => entry.kind !== 'campaign_picked' || trigger.kind === entry.kind,
          ).map(({ kind, title }) => (
            <option key={kind} value={kind}>
              {title}
            </option>
          ))}
        </NativeSelect>
      </FormField>

      {trigger.kind === 'stage_entered' ? (
        <StatusChangeFields trigger={trigger} site={site} onChange={onChange} />
      ) : null}
      {trigger.kind === 'time_in_stage' ? (
        <>
          <LeadTypeSelect
            value={trigger.leadType}
            site={site}
            onChange={(leadType) => onChange({ ...trigger, leadType, stage: null })}
          />
          <StatusSelect
            label="Which status?"
            value={trigger.stage}
            stages={stagesOf(
              site.catalog,
              trigger.leadType === null ? [] : [trigger.leadType],
            ).filter((stage) => stage.key !== 'incomplete')}
            onChange={(stage) => onChange({ ...trigger, stage })}
          />
          <DurationFields
            label="For how long?"
            value={trigger.after}
            maxDays={AUTOMATION_MAX_TRIGGER_DAYS}
            onChange={(after) => onChange({ ...trigger, after })}
          />
        </>
      ) : null}
      {trigger.kind !== 'stage_entered' &&
      trigger.kind !== 'time_in_stage' &&
      trigger.kind !== 'task_overdue' ? (
        <LeadTypeChips
          label="Which leads?"
          value={trigger.leadTypes}
          site={site}
          onChange={(leadTypes) => onChange({ ...trigger, leadTypes })}
        />
      ) : null}
      {trigger.kind === 'tag_added' ? (
        <TagSelect
          workspaceSlug={site.workspaceSlug}
          label="Which tag?"
          value={trigger.tag}
          onChange={(tag) => onChange({ ...trigger, tag })}
        />
      ) : null}
      {trigger.kind === 'after_submitted' ? (
        <DurationFields
          label="How long after?"
          value={trigger.after}
          maxDays={AUTOMATION_MAX_TRIGGER_DAYS}
          onChange={(after) => onChange({ ...trigger, after })}
        />
      ) : null}
      {trigger.kind === 'property_changed' ? (
        <>
          <DetailSelect
            label="Which detail?"
            value={trigger.key}
            site={site}
            leadTypes={trigger.leadTypes}
            onChange={(key) => onChange({ ...trigger, key, value: null })}
          />
          <ChangedValueField trigger={trigger} site={site} onChange={onChange} />
        </>
      ) : null}
      {trigger.kind === 'date_near' ? (
        <>
          <DetailSelect
            label="Which date?"
            dates
            value={trigger.key}
            site={site}
            leadTypes={trigger.leadTypes}
            onChange={(key) => onChange({ ...trigger, key })}
          />
          <DateMomentFields
            days={trigger.days}
            hour={trigger.hour}
            onChange={(moment) => onChange({ ...trigger, ...moment })}
          />
        </>
      ) : null}
      {trigger.kind === 'task_overdue' ? (
        <>
          <LeadTypeChips
            label="Which leads? (none chosen means all)"
            value={trigger.leadTypes}
            site={site}
            onChange={(leadTypes) => onChange({ ...trigger, leadTypes })}
          />
          <CheckRow
            checked={trigger.after !== null}
            onChange={(checked) =>
              onChange({ ...trigger, after: checked ? { amount: 1, unit: 'days' } : null })
            }
          >
            Wait a bit longer before it starts
          </CheckRow>
          {trigger.after === null ? null : (
            <DurationFields
              label="How long overdue?"
              value={trigger.after}
              maxDays={AUTOMATION_MAX_TRIGGER_DAYS}
              onChange={(after) => onChange({ ...trigger, after })}
            />
          )}
        </>
      ) : null}

      <div className="flex flex-col gap-2 border-t pt-4">
        <p className="text-sm font-medium">
          Only for some of them? <span className="font-normal text-muted-foreground">Optional</span>
        </p>
        <p className="text-xs text-muted-foreground">
          Filter by status, tags, plan or any detail.
          {startsWithTags(trigger)
            ? ' A lead already in this status also starts when it gets a tag the filter asks for.'
            : ''}
        </p>
        <ConditionBuilder
          workspaceSlug={site.workspaceSlug}
          label="Only when"
          allowNull
          addLabel="Only when…"
          value={trigger.when}
          catalog={site.catalog}
          leadTypes={triggerLeadTypes(trigger)}
          onChange={(when) => onChange({ ...trigger, when })}
        />
      </div>
    </>
  );
}

/** The teammates as options, with one who has left still shown while chosen. */
function MemberOptions({
  catalog,
  chosen,
}: {
  catalog: FlowCatalogResponse | undefined;
  chosen: string | null;
}): JSX.Element {
  const members = catalog?.members ?? [];
  return (
    <>
      {members.map((member) => (
        <option key={member.actorId} value={member.actorId}>
          {member.displayName ?? 'Unnamed teammate'}
        </option>
      ))}
      {chosen !== null && !members.some((member) => member.actorId === chosen) ? (
        <option value={chosen}>A former teammate</option>
      ) : null}
    </>
  );
}

type StepOf<K extends FlowDraftStep['kind']> = Extract<FlowDraftStep, { kind: K }>;

function WriteEmailForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'write_email'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  // Empty is "not written yet": a draft may hold that, never ''.
  const orNull = (text: string) => (text.trim() === '' ? null : text);
  return (
    <EmailWords
      templateKey={NEW_EMAIL_KEY}
      subject={step.subject ?? ''}
      body={step.body ?? ''}
      errors={{}}
      properties={(site.catalog?.properties ?? []).filter((entry) => entry.emailVariable)}
      onSubject={(subject) => onChange({ ...step, subject: orNull(subject) })}
      onBody={(body) => onChange({ ...step, body: orNull(body) })}
    />
  );
}

function WaitForForm({
  step,
  site,
  leadTypes,
  onChange,
}: {
  step: StepOf<'wait_for'>;
  site: FormSite;
  leadTypes: readonly string[];
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const details = detailsOf(site.catalog, leadTypes, false);
  return (
    <>
      <ChoiceChips
        label="Wait until one of these is filled in"
        max={5}
        choices={[
          ...details.map((entry) => ({ value: entry.key, label: entry.label })),
          ...step.keys
            .filter((key) => !details.some((entry) => entry.key === key))
            .map((key) => ({ value: key, label: site.names.property(key) })),
        ]}
        value={step.keys}
        onChange={(keys) => onChange({ ...step, keys })}
      />
      <FormField
        id={id}
        label="For how many days at most?"
        hint="If none is filled in by then, it ends for this lead."
      >
        <NumberInput
          whole
          min={1}
          max={AUTOMATION_MAX_DETAIL_WAIT_DAYS}
          value={step.maxDays}
          onChange={(maxDays) => {
            if (maxDays !== null) onChange({ ...step, maxDays: Math.round(maxDays) });
          }}
        />
      </FormField>
    </>
  );
}

function MoveCampaignForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'move_campaign'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const campaigns = site.catalog?.campaigns ?? [];
  const { flowKey } = step;
  return (
    <FormField
      id={id}
      label="Which email sequence?"
      hint="The lead leaves the sequence it is in and starts this one."
    >
      <NativeSelect
        value={flowKey ?? ''}
        onChange={(event) => {
          const parsed = automationKeySchema.safeParse(event.target.value);
          onChange({ ...step, flowKey: parsed.success ? parsed.data : null });
        }}
      >
        <option value="" disabled>
          Choose an email sequence…
        </option>
        {campaigns.map((campaign) => (
          <option key={campaign.key} value={campaign.key}>
            {campaign.name}
          </option>
        ))}
        {flowKey !== null && !campaigns.some((campaign) => campaign.key === flowKey) ? (
          <option value={flowKey}>{site.names.campaign(flowKey)}</option>
        ) : null}
      </NativeSelect>
    </FormField>
  );
}

function EmailForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'send_email'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const templates = (site.catalog?.templates ?? []).filter(
    (template) =>
      (!template.archived && !NON_LEAD_TEMPLATES.some((key) => key === template.key)) ||
      template.key === step.template,
  );
  const settings = `/w/${site.workspaceSlug}/settings/email`;
  const { onChoicesChanged } = site;
  const [writing, setWriting] = useState<'new' | 'chosen'>();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Which email?</Label>
      <NativeSelect
        id={id}
        value={step.template ?? ''}
        onChange={(event) => {
          const parsed = emailTemplateKeySchema.safeParse(event.target.value);
          onChange({ ...step, template: parsed.success ? parsed.data : null });
        }}
      >
        <option value="" disabled>
          Choose an email…
        </option>
        {templates.map((template) => (
          <option key={template.key} value={template.key}>
            {template.name}
          </option>
        ))}
        {step.template !== null && !templates.some((entry) => entry.key === step.template) ? (
          <option value={step.template}>{site.names.template(step.template)}</option>
        ) : null}
      </NativeSelect>
      {onChoicesChanged ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setWriting('new')}>
            <PlusIcon aria-hidden="true" />
            Write a new email
          </Button>
          {step.template ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setWriting('chosen')}>
              <PencilIcon aria-hidden="true" />
              See or change this email
            </Button>
          ) : null}
        </div>
      ) : (
        <Link
          className="w-fit text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
          href={step.template ? `${settings}?template=${step.template}` : settings}
        >
          {step.template ? 'See or change this email' : 'See or write emails'}
        </Link>
      )}
      {writing && onChoicesChanged ? (
        <AutomationEmailDialog
          workspaceSlug={site.workspaceSlug}
          template={writing === 'chosen' ? step.template : null}
          properties={(site.catalog?.properties ?? []).filter((entry) => entry.emailVariable)}
          onCreated={async (template) => {
            // The list first, so the step shows the new email by its name.
            await onChoicesChanged();
            onChange({ ...step, template });
            setWriting(undefined);
          }}
          onClose={() => setWriting(undefined)}
        />
      ) : null}
    </div>
  );
}

function TaskForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'create_task'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const title = step.title ?? '';
  // An empty title is "not written yet": a draft may hold that, never ''.
  const setTitle = (next: string) =>
    onChange({ ...step, title: next.trim() === '' ? null : next.slice(0, 200) });

  return (
    <>
      <div className="flex flex-col gap-2">
        <FormField id={`${id}-title`} label="What needs to be done?">
          <Input
            ref={titleRef}
            maxLength={200}
            placeholder="Call {first name} about their order"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </FormField>
        <NativeSelect
          aria-label="Add a detail from the lead"
          className="h-8 w-auto max-w-full self-start text-muted-foreground"
          value=""
          onChange={(event) => {
            if (!event.target.value) return;
            const from = titleRef.current?.selectionStart ?? title.length;
            const to = titleRef.current?.selectionEnd ?? title.length;
            setTitle(`${title.slice(0, from)}{${event.target.value}}${title.slice(to)}`);
          }}
        >
          <option value="">Add a detail from the lead…</option>
          {FLOW_TASK_VARIABLES.map((name) => (
            <option key={name} value={name}>
              {name.charAt(0).toUpperCase() + name.slice(1)}
            </option>
          ))}
          {(site.catalog?.properties ?? [])
            .filter((property) => property.taskVariable)
            .map((property) => (
              <option key={property.key} value={`prop:${property.key}`}>
                {property.label}
              </option>
            ))}
        </NativeSelect>
      </div>
      <div className="grid gap-4 @md:grid-cols-2">
        <FormField id={`${id}-assignee`} label="Who does it?">
          <NativeSelect
            value={
              step.assignee.kind === 'member'
                ? step.assignee.actorId
                : step.assignee.kind === 'none'
                  ? NO_ONE
                  : OWNER
            }
            onChange={(event) => {
              const picked = event.target.value;
              onChange({
                ...step,
                assignee:
                  picked === OWNER
                    ? { kind: 'lead_assignee' }
                    : picked === NO_ONE
                      ? { kind: 'none' }
                      : { kind: 'member', actorId: picked },
              });
            }}
          >
            <option value={OWNER}>The lead’s owner</option>
            <MemberOptions
              catalog={site.catalog}
              chosen={step.assignee.kind === 'member' ? step.assignee.actorId : null}
            />
            <option value={NO_ONE}>No one yet</option>
          </NativeSelect>
        </FormField>
        <FormField
          id={`${id}-due`}
          label="Due in how many days?"
          hint="0 is the same day. Leave empty for no due date."
        >
          <NumberInput
            whole
            min={0}
            max={365}
            allowEmpty
            value={step.dueInDays}
            onChange={(days) =>
              onChange({ ...step, dueInDays: days === null ? null : Math.round(days) })
            }
          />
        </FormField>
      </div>
    </>
  );
}

function AssignForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'assign_lead'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  return (
    <>
      <FormField id={id} label="Who gets the lead?">
        <NativeSelect
          value={step.actorId ?? ''}
          onChange={(event) => onChange({ ...step, actorId: event.target.value || null })}
        >
          <option value="" disabled>
            Choose a person…
          </option>
          <MemberOptions catalog={site.catalog} chosen={step.actorId} />
        </NativeSelect>
      </FormField>
      <CheckRow checked={step.reassign} onChange={(reassign) => onChange({ ...step, reassign })}>
        Even if someone else already owns the lead
      </CheckRow>
    </>
  );
}

/** The addresses typed so far: each once, and what is not an address left out. */
function typedAddresses(text: string): { emails: string[]; refused: string | undefined } {
  const typed = [
    ...new Set(
      text
        .toLowerCase()
        .split(/[\s,;]+/)
        .filter(Boolean),
    ),
  ];
  const wrong = typed.find((entry) => !notifyEmailsSchema.safeParse([entry]).success);
  const emails = typed.filter((entry) => notifyEmailsSchema.safeParse([entry]).success);
  return {
    emails: emails.slice(0, MAX_NOTIFY_EMAILS),
    refused:
      wrong !== undefined
        ? `“${wrong}” is not an email address.`
        : emails.length > MAX_NOTIFY_EMAILS
          ? `${MAX_NOTIFY_EMAILS} addresses at most.`
          : undefined,
  };
}

/** People with no account here, typed as one line. */
function OtherAddresses({
  emails,
  onChange,
}: {
  emails: readonly string[];
  onChange(emails: string[]): void;
}): JSX.Element {
  const id = useId();
  const [text, setText] = useState(emails.join(', '));
  const [left, setLeft] = useState(false);
  const typed = typedAddresses(text);
  // Undo, redo and discard change the step under the typed line; it then follows the step.
  const shown = typed.emails.join() === emails.join() ? text : emails.join(', ');
  const refused = left ? typedAddresses(shown).refused : undefined;
  return (
    <FormField
      id={id}
      label="Anyone else? (optional)"
      hint="Email addresses of people without a CRM login, separated by commas."
      {...(refused ? { error: refused } : {})}
    >
      <Input
        inputMode="email"
        value={shown}
        onChange={(event) => {
          setText(event.target.value);
          setLeft(false);
          const next = typedAddresses(event.target.value).emails;
          if (next.join() !== emails.join()) onChange(next);
        }}
        onBlur={() => setLeft(true)}
      />
    </FormField>
  );
}

function NotifyForm({
  step,
  site,
  onChange,
}: {
  step: StepOf<'notify_staff'>;
  site: FormSite;
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const members = site.catalog?.members ?? [];
  const former = step.actorIds.filter(
    (actorId) => !members.some((member) => member.actorId === actorId),
  );
  return (
    <>
      <ChoiceChips
        label="Who gets it?"
        max={step.toAssignee ? 11 : 10}
        choices={[
          { value: OWNER, label: 'The lead’s owner' },
          ...members.map((member) => ({
            value: member.actorId,
            label: member.displayName ?? 'Unnamed teammate',
          })),
          ...former.map((actorId) => ({ value: actorId, label: 'A former teammate' })),
        ]}
        value={[...(step.toAssignee ? [OWNER] : []), ...step.actorIds]}
        onChange={(chosen) =>
          onChange({
            ...step,
            toAssignee: chosen.includes(OWNER),
            actorIds: chosen.filter((entry) => entry !== OWNER),
          })
        }
      />
      <OtherAddresses
        emails={step.emails ?? []}
        onChange={(emails) => onChange({ ...step, emails: emails.length > 0 ? emails : undefined })}
      />
      <CheckRow
        checked={step.includeDetails ?? false}
        onChange={(checked) => onChange({ ...step, includeDetails: checked || undefined })}
      >
        Include everything the customer submitted
        <span className="block text-muted-foreground">
          Their contact details, address and date of birth will be in the email.
        </span>
      </CheckRow>
      <FormField
        id={id}
        label="Add a message (optional)"
        hint="The email already links to the lead."
      >
        <Textarea
          rows={2}
          maxLength={300}
          value={step.note}
          onChange={(event) => onChange({ ...step, note: event.target.value })}
        />
      </FormField>
    </>
  );
}

type CatalogProperty = FlowCatalogResponse['properties'][number];
type PropertyValue = Extract<FlowLeadChange, { kind: 'property' }>['value'];

function firstPropertyValue(property: CatalogProperty | undefined): PropertyValue {
  if (property?.kind === 'yesNo') return true;
  if (property?.kind === 'number' || property?.kind === 'money') return 0;
  if (property?.kind === 'choice') return property.options?.[0]?.value ?? null;
  return null;
}

function PropertyValueField({
  property,
  value,
  onChange,
}: {
  property: CatalogProperty | undefined;
  value: PropertyValue;
  onChange(value: PropertyValue): void;
}): JSX.Element {
  const id = useId();
  const text = value === null ? '' : String(value);
  const kind = property?.kind;
  const label = kind === 'money' ? 'To how much ($)?' : 'To what?';
  if (kind === 'yesNo' || kind === 'choice') {
    const options =
      kind === 'yesNo'
        ? [
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ]
        : (property?.options ?? []);
    return (
      <FormField id={id} label={label}>
        <NativeSelect
          value={text}
          onChange={(event) => {
            const picked = event.target.value;
            onChange(picked === '' ? null : kind === 'yesNo' ? picked === 'true' : picked);
          }}
        >
          <option value="">Empty it</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </FormField>
    );
  }
  const hint = 'Leave empty to clear it.';
  if (kind === 'number' || kind === 'money') {
    return (
      <FormField id={id} label={label} hint={hint}>
        <NumberInput
          allowEmpty
          cents={kind === 'money'}
          value={typeof value === 'number' ? value : null}
          onChange={onChange}
        />
      </FormField>
    );
  }
  if (kind === 'longText') {
    return (
      <FormField id={id} label={label} hint={hint}>
        <Textarea value={text} onChange={(event) => onChange(event.target.value || null)} />
      </FormField>
    );
  }
  const inputType =
    kind === 'date' || kind === 'email' || kind === 'url'
      ? kind
      : kind === 'phone'
        ? 'tel'
        : 'text';
  return (
    <FormField id={id} label={label} hint={hint}>
      <Input
        type={inputType}
        value={text}
        onChange={(event) => onChange(event.target.value || null)}
      />
    </FormField>
  );
}

function UpdateForm({
  step,
  site,
  leadTypes,
  onChange,
}: {
  step: StepOf<'update_lead'>;
  site: FormSite;
  leadTypes: readonly string[];
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  const id = useId();
  const { change } = step;
  const properties = (site.catalog?.properties ?? []).filter(
    (property) =>
      property.update &&
      (leadTypes.length === 0 ||
        property.leadTypes.length === 0 ||
        property.leadTypes.some((type) => leadTypes.includes(type)) ||
        (change?.kind === 'property' && change.key === property.key)),
  );
  // Picked but not which one yet: the step itself still holds nothing.
  const [picking, setPicking] = useState<'stage' | 'add_tag' | 'remove_tag'>();
  const status = change?.kind === 'stage' || (change === null && picking === 'stage');
  const tagging =
    change?.kind === 'add_tag' || change?.kind === 'remove_tag'
      ? change.kind
      : change === null && picking !== 'stage'
        ? picking
        : undefined;
  const setChange = (next: FlowLeadChange | null) => onChange({ ...step, change: next });

  return (
    <>
      <FormField id={id} label="What should change?">
        <NativeSelect
          value={status ? 'stage' : (tagging ?? (change?.kind === 'property' ? change.key : ''))}
          onChange={(event) => {
            const picked = event.target.value;
            const later =
              picked === 'stage' || picked === 'add_tag' || picked === 'remove_tag'
                ? picked
                : undefined;
            setPicking(later);
            setChange(
              later
                ? null
                : {
                    kind: 'property',
                    key: picked,
                    value: firstPropertyValue(properties.find((entry) => entry.key === picked)),
                  },
            );
          }}
        >
          <option value="" disabled>
            Choose…
          </option>
          <option value="stage">Status</option>
          <option value="add_tag">Add a tag</option>
          <option value="remove_tag">Remove a tag</option>
          <optgroup label="Lead details">
            {properties.map((property) => (
              <option key={property.key} value={property.key}>
                {property.label}
              </option>
            ))}
            {change?.kind === 'property' &&
            !properties.some((property) => property.key === change.key) ? (
              <option value={change.key}>{site.names.property(change.key)}</option>
            ) : null}
          </optgroup>
        </NativeSelect>
      </FormField>
      {status ? (
        <StatusSelect
          label="To which status?"
          value={change?.kind === 'stage' ? change.stage : null}
          stages={stagesOf(site.catalog, leadTypes)}
          onChange={(stage) => setChange({ kind: 'stage', stage })}
        />
      ) : null}
      {tagging ? (
        <TagSelect
          workspaceSlug={site.workspaceSlug}
          label="Which tag?"
          value={change?.kind === 'add_tag' || change?.kind === 'remove_tag' ? change.tag : null}
          onChange={(tag) => setChange({ kind: tagging, tag })}
        />
      ) : null}
      {change?.kind === 'property' ? (
        <PropertyValueField
          key={change.key}
          property={properties.find((property) => property.key === change.key)}
          value={change.value}
          onChange={(value) => setChange({ ...change, value })}
        />
      ) : null}
    </>
  );
}

/** One step's settings, each asked as a plain question. */
export function StepForm({
  step,
  site,
  leadTypes,
  onChange,
}: {
  step: FlowDraftStep;
  site: FormSite;
  /** The lead types the automation starts for. */
  leadTypes: readonly string[];
  onChange(next: FlowDraftStep): void;
}): JSX.Element {
  switch (step.kind) {
    case 'write_email':
      return <WriteEmailForm step={step} site={site} onChange={onChange} />;
    case 'wait_until':
      return (
        <>
          <DetailSelect
            label="Which date?"
            dates
            value={step.key}
            site={site}
            leadTypes={leadTypes}
            onChange={(key) => onChange({ ...step, key })}
          />
          <DateMomentFields
            days={step.days}
            hour={step.hour}
            onChange={(moment) => onChange({ ...step, ...moment })}
          />
        </>
      );
    case 'wait_for':
      return <WaitForForm step={step} site={site} leadTypes={leadTypes} onChange={onChange} />;
    case 'move_campaign':
      return <MoveCampaignForm step={step} site={site} onChange={onChange} />;
    case 'send_email':
      return <EmailForm step={step} site={site} onChange={onChange} />;
    case 'create_task':
      return <TaskForm step={step} site={site} onChange={onChange} />;
    case 'assign_lead':
      return <AssignForm step={step} site={site} onChange={onChange} />;
    case 'notify_staff':
      return <NotifyForm step={step} site={site} onChange={onChange} />;
    case 'send_data':
      return <SendDataForm step={step} site={site} leadTypes={leadTypes} onChange={onChange} />;
    case 'update_lead':
      return <UpdateForm step={step} site={site} leadTypes={leadTypes} onChange={onChange} />;
    case 'wait':
      return (
        <DurationFields
          label="How long?"
          value={step.for}
          maxDays={AUTOMATION_MAX_WAIT_DAYS}
          onChange={(duration) => onChange({ ...step, for: duration })}
        />
      );
    case 'if_else':
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">What should it check?</p>
          <ConditionBuilder
            workspaceSlug={site.workspaceSlug}
            label="Check"
            value={step.condition}
            catalog={site.catalog}
            leadTypes={leadTypes}
            onChange={(condition) => onChange({ ...step, condition })}
          />
        </div>
      );
  }
}
