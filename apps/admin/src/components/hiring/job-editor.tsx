'use client';

import { useState, type JSX } from 'react';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import {
  JOB_EMPLOYMENT_TYPES,
  JOB_EMPLOYMENT_TYPE_LABELS,
  JOB_SALARY_UNITS,
  JOB_SECTION_STYLES,
  JOB_VOICE_NOTE_RULES,
  JOB_WORK_MODES,
  JOB_WORK_MODE_LABELS,
  createJobPostingRequestSchema,
  type JobEmploymentType,
  type JobPosting,
  type JobPostingContent,
  type JobSalaryUnit,
  type JobSectionStyle,
  type JobVoiceNoteRule,
  type JobWorkMode,
} from '@gt-sales/contracts';
import { Button, FormField, Input, NativeSelect, Textarea } from '@gt-sales/ui';

import { describeInvalid } from '../../lib/error-text';

const FIELD_LABELS: Readonly<Record<string, string>> = {
  title: 'The title',
  slug: 'The web address',
  summary: 'The summary',
  intro: 'The introduction',
  keyDetails: 'A key detail',
  label: 'A key detail label',
  value: 'A key detail value',
  sections: 'A section',
  heading: 'A section heading',
  items: 'A section point',
  closing: 'The closing line',
  voiceGuidelinesUrl: 'The voice note guidelines link',
  screeningQuestion: 'The yes/no question',
  location: 'The location',
  locality: 'The city or area',
  region: 'The region',
  country: 'The country code',
  salary: 'The salary',
  min: 'The lowest salary',
  max: 'The highest salary',
  currency: 'The currency code',
};

const SALARY_UNIT_LABELS: Readonly<Record<JobSalaryUnit, string>> = {
  hour: 'per hour',
  day: 'per day',
  week: 'per week',
  month: 'per month',
  year: 'per year',
};

const VOICE_LABELS: Readonly<Record<JobVoiceNoteRule, string>> = {
  required: 'Required',
  optional: 'Optional',
  off: 'Not asked',
};

/** `value` when it is one of `options` (a `<select>`'s value), else undefined. */
export function oneOf<T extends string>(options: readonly T[], value: string): T | undefined {
  return options.find((option) => option === value);
}

const VOICE_RULES = JOB_VOICE_NOTE_RULES;
const SECTION_STYLES = JOB_SECTION_STYLES;

/** A job title as its address: "Cold Callers (Canadian Project)" → "cold-callers-canadian-project". */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

interface SectionDraft {
  heading: string;
  style: JobSectionStyle;
  /** One point per line. */
  items: string;
}

interface Draft {
  title: string;
  slug: string;
  slugTouched: boolean;
  summary: string;
  intro: string;
  keyDetails: { label: string; value: string }[];
  sections: SectionDraft[];
  closing: string;
  voiceNote: JobVoiceNoteRule;
  voiceGuidelinesUrl: string;
  screeningQuestion: string;
  employmentType: JobEmploymentType;
  workMode: JobWorkMode;
  locality: string;
  region: string;
  country: string;
  salaryOn: boolean;
  salaryMin: string;
  salaryMax: string;
  currency: string;
  unit: JobSalaryUnit;
}

const EMPTY: Draft = {
  title: '',
  slug: '',
  slugTouched: false,
  summary: '',
  intro: '',
  keyDetails: [],
  sections: [
    { heading: 'Responsibilities', style: 'bullets', items: '' },
    { heading: 'Requirements', style: 'bullets', items: '' },
  ],
  closing: '',
  voiceNote: 'off',
  voiceGuidelinesUrl: '',
  screeningQuestion: '',
  employmentType: 'full_time',
  workMode: 'on_site',
  locality: '',
  region: '',
  country: '',
  salaryOn: false,
  salaryMin: '',
  salaryMax: '',
  currency: '',
  unit: 'month',
};

function draftOf(job: JobPosting | undefined): Draft {
  if (!job) return EMPTY;
  return {
    title: job.title,
    slug: job.slug,
    slugTouched: true,
    summary: job.summary,
    intro: job.intro,
    keyDetails: job.keyDetails.map((detail) => ({ ...detail })),
    sections: job.sections.map((section) => ({
      heading: section.heading,
      style: section.style,
      items: section.items.join('\n'),
    })),
    closing: job.closing,
    voiceNote: job.voiceNote,
    voiceGuidelinesUrl: job.voiceGuidelinesUrl ?? '',
    screeningQuestion: job.screeningQuestion ?? '',
    employmentType: job.employmentType,
    workMode: job.workMode,
    locality: job.location.locality,
    region: job.location.region,
    country: job.location.country,
    salaryOn: job.salary !== null,
    salaryMin: job.salary ? String(job.salary.min) : '',
    salaryMax: job.salary ? String(job.salary.max) : '',
    currency: job.salary?.currency ?? '',
    unit: job.salary?.unit ?? 'month',
  };
}

function contentOf(draft: Draft): unknown {
  return {
    title: draft.title,
    slug: draft.slug.trim(),
    summary: draft.summary,
    intro: draft.intro,
    keyDetails: draft.keyDetails.filter((detail) => detail.label.trim() || detail.value.trim()),
    sections: draft.sections.map((section) => ({
      heading: section.heading,
      style: section.style,
      items: section.items
        .split('\n')
        .map((line) => line.replace(/^\s*(?:[-*•»]|\d+[.)])\s*/, '').trim())
        .filter((line) => line !== ''),
    })),
    closing: draft.closing,
    voiceNote: draft.voiceNote,
    voiceGuidelinesUrl:
      draft.voiceNote === 'off' || draft.voiceGuidelinesUrl.trim() === ''
        ? null
        : draft.voiceGuidelinesUrl.trim(),
    screeningQuestion: draft.screeningQuestion.trim() === '' ? null : draft.screeningQuestion,
    employmentType: draft.employmentType,
    workMode: draft.workMode,
    location: {
      locality: draft.locality,
      region: draft.region,
      country: draft.country.trim().toUpperCase(),
    },
    salary: draft.salaryOn
      ? {
          min: Number(draft.salaryMin),
          max: Number(draft.salaryMax),
          currency: draft.currency.trim().toUpperCase(),
          unit: draft.unit,
        }
      : null,
  };
}

/**
 * The job post form: title and address, the card summary, the page's intro,
 * key details, bullet sections and closing line, then what the apply form
 * asks (voice note, one yes/no question) and what Google reads (type, work
 * mode, location, salary). `slugLocked` keeps the address of a job that was
 * ever open, so links already shared keep working.
 */
export function JobEditor({
  job,
  slugLocked,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  job?: JobPosting;
  slugLocked: boolean;
  busy: boolean;
  error?: string;
  onSubmit(content: JobPostingContent): void;
  onCancel(): void;
}): JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => draftOf(job));
  const [invalid, setInvalid] = useState<string>();

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = () => {
    const parsed = createJobPostingRequestSchema.safeParse(contentOf(draft));
    if (!parsed.success) {
      setInvalid(describeInvalid(parsed.error, FIELD_LABELS));
      return;
    }
    setInvalid(undefined);
    onSubmit(parsed.data);
  };

  const moveSection = (index: number, by: -1 | 1) =>
    setDraft((current) => {
      const sections = [...current.sections];
      const target = index + by;
      if (target < 0 || target >= sections.length) return current;
      [sections[index], sections[target]] = [sections[target]!, sections[index]!];
      return { ...current, sections };
    });

  const message = invalid ?? error;

  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-medium">The post</legend>
        <FormField id="job-title" label="Title" required>
          <Input
            value={draft.title}
            maxLength={120}
            onChange={(event) => {
              const title = event.target.value;
              setDraft((current) => ({
                ...current,
                title,
                ...(current.slugTouched || slugLocked ? {} : { slug: slugify(title) }),
              }));
            }}
          />
        </FormField>
        <FormField
          id="job-slug"
          label="Web address"
          hint={
            slugLocked
              ? 'Fixed once a job has been open, so shared links keep working.'
              : `/careers/${draft.slug || 'job-name'}`
          }
          required
        >
          <Input
            value={draft.slug}
            maxLength={80}
            disabled={slugLocked}
            onChange={(event) => {
              set('slug', event.target.value.toLowerCase());
              set('slugTouched', true);
            }}
          />
        </FormField>
        <div className="sm:col-span-2">
          <FormField
            id="job-summary"
            label="Summary"
            hint="One or two lines for the careers list and search results."
          >
            <Textarea
              rows={2}
              maxLength={300}
              value={draft.summary}
              onChange={(event) => set('summary', event.target.value)}
            />
          </FormField>
        </div>
        <div className="sm:col-span-2">
          <FormField id="job-intro" label="Introduction">
            <Textarea
              rows={3}
              maxLength={2000}
              value={draft.intro}
              onChange={(event) => set('intro', event.target.value)}
            />
          </FormField>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">Key details</legend>
        <p className="text-sm text-muted-foreground">
          Short label and value pairs, such as Salary, Working hours or Market.
        </p>
        {draft.keyDetails.map((detail, index) => (
          <div key={index} className="flex gap-2">
            <Input
              aria-label={`Key detail ${index + 1} label`}
              className="w-40"
              placeholder="Label"
              maxLength={40}
              value={detail.label}
              onChange={(event) =>
                set(
                  'keyDetails',
                  draft.keyDetails.map((item, at) =>
                    at === index ? { ...item, label: event.target.value } : item,
                  ),
                )
              }
            />
            <Input
              aria-label={`Key detail ${index + 1} value`}
              placeholder="Value"
              maxLength={200}
              value={detail.value}
              onChange={(event) =>
                set(
                  'keyDetails',
                  draft.keyDetails.map((item, at) =>
                    at === index ? { ...item, value: event.target.value } : item,
                  ),
                )
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove key detail ${index + 1}`}
              onClick={() =>
                set(
                  'keyDetails',
                  draft.keyDetails.filter((_, at) => at !== index),
                )
              }
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={draft.keyDetails.length >= 12}
            onClick={() => set('keyDetails', [...draft.keyDetails, { label: '', value: '' }])}
          >
            <PlusIcon aria-hidden="true" />
            Add key detail
          </Button>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 font-medium">Sections</legend>
        {draft.sections.map((section, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-md border p-3">
            <div className="flex flex-wrap gap-2">
              <Input
                aria-label={`Section ${index + 1} heading`}
                className="min-w-48 flex-1"
                placeholder="Heading"
                maxLength={80}
                value={section.heading}
                onChange={(event) =>
                  set(
                    'sections',
                    draft.sections.map((item, at) =>
                      at === index ? { ...item, heading: event.target.value } : item,
                    ),
                  )
                }
              />
              <NativeSelect
                aria-label={`Section ${index + 1} style`}
                className="w-48"
                value={section.style}
                onChange={(event) =>
                  set(
                    'sections',
                    draft.sections.map((item, at) =>
                      at === index
                        ? {
                            ...item,
                            style: oneOf(SECTION_STYLES, event.target.value) ?? item.style,
                          }
                        : item,
                    ),
                  )
                }
              >
                <option value="bullets">Bullet points</option>
                <option value="do_not">Warnings (✕)</option>
              </NativeSelect>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move section ${index + 1} up`}
                disabled={index === 0}
                onClick={() => moveSection(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move section ${index + 1} down`}
                disabled={index === draft.sections.length - 1}
                onClick={() => moveSection(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove section ${index + 1}`}
                onClick={() =>
                  set(
                    'sections',
                    draft.sections.filter((_, at) => at !== index),
                  )
                }
              >
                <Trash2Icon />
              </Button>
            </div>
            <Textarea
              aria-label={`Section ${index + 1} points, one per line`}
              rows={5}
              placeholder="One point per line"
              value={section.items}
              onChange={(event) =>
                set(
                  'sections',
                  draft.sections.map((item, at) =>
                    at === index ? { ...item, items: event.target.value } : item,
                  ),
                )
              }
            />
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={draft.sections.length >= 10}
            onClick={() =>
              set('sections', [...draft.sections, { heading: '', style: 'bullets', items: '' }])
            }
          >
            <PlusIcon aria-hidden="true" />
            Add section
          </Button>
        </div>
        <FormField id="job-closing" label="Closing line">
          <Textarea
            rows={2}
            maxLength={1000}
            value={draft.closing}
            onChange={(event) => set('closing', event.target.value)}
          />
        </FormField>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-medium">The apply form</legend>
        <FormField id="job-voice" label="Voice note">
          <NativeSelect
            value={draft.voiceNote}
            onChange={(event) =>
              set('voiceNote', oneOf(VOICE_RULES, event.target.value) ?? draft.voiceNote)
            }
          >
            {VOICE_RULES.map((rule) => (
              <option key={rule} value={rule}>
                {VOICE_LABELS[rule]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {draft.voiceNote !== 'off' ? (
          <FormField
            id="job-voice-guidelines"
            label="Voice note guidelines link"
            hint="Optional. An https link, such as a Google Drive file."
          >
            <Input
              type="url"
              maxLength={500}
              value={draft.voiceGuidelinesUrl}
              onChange={(event) => set('voiceGuidelinesUrl', event.target.value)}
            />
          </FormField>
        ) : (
          <div />
        )}
        <div className="sm:col-span-2">
          <FormField
            id="job-screening"
            label="Yes/no question"
            hint="Optional. Applicants who answer “No” can still apply; their application is flagged."
          >
            <Textarea
              rows={2}
              maxLength={300}
              value={draft.screeningQuestion}
              onChange={(event) => set('screeningQuestion', event.target.value)}
            />
          </FormField>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-medium">For Google job search</legend>
        <FormField id="job-type" label="Employment type">
          <NativeSelect
            value={draft.employmentType}
            onChange={(event) =>
              set(
                'employmentType',
                oneOf(JOB_EMPLOYMENT_TYPES, event.target.value) ?? draft.employmentType,
              )
            }
          >
            {JOB_EMPLOYMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {JOB_EMPLOYMENT_TYPE_LABELS[type]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="job-mode" label="Work mode">
          <NativeSelect
            value={draft.workMode}
            onChange={(event) =>
              set('workMode', oneOf(JOB_WORK_MODES, event.target.value) ?? draft.workMode)
            }
          >
            {JOB_WORK_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {JOB_WORK_MODE_LABELS[mode]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="job-locality" label="City or area" required>
          <Input
            maxLength={80}
            placeholder="Aftab Nagar, Dhaka"
            value={draft.locality}
            onChange={(event) => set('locality', event.target.value)}
          />
        </FormField>
        <div className="grid grid-cols-2 gap-2">
          <FormField id="job-region" label="Region">
            <Input
              maxLength={80}
              value={draft.region}
              onChange={(event) => set('region', event.target.value)}
            />
          </FormField>
          <FormField id="job-country" label="Country code" hint="Two letters, e.g. BD" required>
            <Input
              maxLength={2}
              value={draft.country}
              onChange={(event) => set('country', event.target.value.toUpperCase())}
            />
          </FormField>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input
            type="checkbox"
            checked={draft.salaryOn}
            onChange={(event) => set('salaryOn', event.target.checked)}
          />
          Give a salary range to Google
        </label>
        {draft.salaryOn ? (
          <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-4">
            <FormField id="job-salary-min" label="From">
              <Input
                inputMode="numeric"
                value={draft.salaryMin}
                onChange={(event) => set('salaryMin', event.target.value.replace(/[^0-9]/g, ''))}
              />
            </FormField>
            <FormField id="job-salary-max" label="To">
              <Input
                inputMode="numeric"
                value={draft.salaryMax}
                onChange={(event) => set('salaryMax', event.target.value.replace(/[^0-9]/g, ''))}
              />
            </FormField>
            <FormField id="job-currency" label="Currency" hint="e.g. BDT">
              <Input
                maxLength={3}
                value={draft.currency}
                onChange={(event) => set('currency', event.target.value.toUpperCase())}
              />
            </FormField>
            <FormField id="job-unit" label="Per">
              <NativeSelect
                value={draft.unit}
                onChange={(event) =>
                  set('unit', oneOf(JOB_SALARY_UNITS, event.target.value) ?? draft.unit)
                }
              >
                {JOB_SALARY_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {SALARY_UNIT_LABELS[unit]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
        ) : null}
      </fieldset>

      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {job ? 'Save changes' : 'Save as draft'}
        </Button>
      </div>
    </form>
  );
}
