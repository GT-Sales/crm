'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { CopyIcon, DownloadIcon } from 'lucide-react';
import {
  APP_EVENTS,
  type AppEvent,
  type AppPermission,
  type ConnectedAppOptionsResponse,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import { Button, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@gt-sales/ui';

import { API_BASE_URL, getConnectedAppOptions } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { centralSelectClass } from '../central-settings';
import { CentralNotice, CentralTable } from '../central-ui';
import { EVENT_LABELS, PERMISSION_LABELS } from '../connected-app-words';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';

const BASE = `${API_BASE_URL}/api/v1/apps`;

const CALLS: readonly { call: string; does: string; permission?: AppPermission }[] = [
  { call: 'GET /options', does: 'The names below, as data' },
  { call: 'GET /leads', does: 'A list of leads, oldest first', permission: 'leads:read' },
  { call: 'GET /leads/{id}', does: 'One lead', permission: 'leads:read' },
  {
    call: 'PATCH /leads/{id}',
    does: 'Change its status or details',
    permission: 'leads:write',
  },
  { call: 'POST /leads/{id}/notes', does: 'Add a note', permission: 'notes:write' },
  { call: 'POST /leads/{id}/tasks', does: 'Add a task', permission: 'tasks:write' },
  { call: 'POST /leads/{id}/emails', does: 'Email the customer', permission: 'emails:send' },
];

const REQUESTS = [
  {
    title: 'Change a status',
    text: `curl -X PATCH "${BASE}/leads/LEAD_ID" \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"status": "Installed"}'`,
  },
  {
    title: 'Send a follow-up email',
    note: 'The answer has “stop”. When it is true, end the series: the customer replied, unsubscribed or changed status.',
    text: `curl -X POST "${BASE}/leads/LEAD_ID/emails" \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: EVENT_ID-1" \\
  -d '{"template": "SAVED_EMAIL_NAME", "onlyIfStatus": "Won", "startedAt": "2026-12-25T05:00:00Z"}'`,
  },
] as const;

/** What `change` holds for each event (docs/RUNBOOKS/connected-apps.md). */
const CHANGES: Readonly<Record<AppEvent, unknown>> = {
  'lead.created': null,
  'lead.status_changed': { from: 'Qualified', fromKey: 'qualified', to: 'Won', toKey: 'won' },
  'lead.updated': { fields: [{ key: 'phone', label: 'Phone', value: '+16475550123' }] },
  'lead.replied': { reply: { subject: 'Re: Your router', text: 'It is installed, thanks.' } },
  'lead.unsubscribed': null,
};

const BY: Readonly<Record<AppEvent, string>> = {
  'lead.created': 'customer',
  'lead.status_changed': 'staff',
  'lead.updated': 'staff',
  'lead.replied': 'customer',
  'lead.unsubscribed': 'customer',
};

function exampleMessage(event: AppEvent, website: string): string {
  return JSON.stringify(
    {
      event,
      eventId: '7d0c5b1e-0000-4000-8000-000000000001',
      occurredAt: '2026-12-25T05:00:00.000Z',
      website,
      by: { kind: BY[event], name: null },
      lead: {
        id: '7d0c5b1e-0000-4000-8000-000000000002',
        type: 'Internet',
        typeKey: 'internet',
        status: 'Won',
        statusKey: 'won',
        name: 'Test Customer',
        email: 'customer@example.com',
        phone: '+16475550123',
        details: {},
      },
      change: CHANGES[event],
      test: false,
    },
    null,
    2,
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied.');
  } catch {
    toast('The browser did not allow copying. Select the text and copy it yourself.');
  }
}

/** The connected-app calls as an OpenAPI file, which Postman and most tools can import. */
async function downloadApiFile(): Promise<void> {
  const { buildOpenApiDocument } = await import('@gt-sales/contracts');
  const document = buildOpenApiDocument();
  const paths = Object.fromEntries(
    Object.entries(document['paths'] ?? {}).filter(([path]) => path.startsWith('/api/v1/apps')),
  );
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ ...document, servers: [{ url: API_BASE_URL }], paths }, null, 2)], {
      type: 'application/json',
    }),
  );
  const link = window.document.createElement('a');
  link.href = url;
  link.download = 'gt-sales-crm-api.json';
  link.click();
  URL.revokeObjectURL(url);
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function CodeBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="crm-insight-surface relative">
      <pre
        // Keyboard users scroll a long line too.
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto p-4 pr-12 font-mono text-xs leading-relaxed"
      >
        {text}
      </pre>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 size-8"
        aria-label={`Copy: ${label}`}
        onClick={() => void copyText(text)}
      >
        <CopyIcon aria-hidden="true" />
      </Button>
    </div>
  );
}

/** How a developer connects an app: the address, the calls, examples, and this site's own names. */
export function ApiGuide({ site }: { site: StaffWorkspace }) {
  const [event, setEvent] = useState<AppEvent>('lead.status_changed');
  return (
    <div className="flex flex-col gap-8">
      <Section
        title="Address and key"
        description="Send the key from Connected apps with every call. The key decides which site it works on."
        action={
          <Button type="button" size="sm" variant="outline" onClick={() => void downloadApiFile()}>
            <DownloadIcon aria-hidden="true" />
            API file for Postman
          </Button>
        }
      >
        <CodeBlock label="Address and key" text={`${BASE}\nAuthorization: Bearer YOUR_KEY`} />
      </Section>

      <Section
        title="What an app can do"
        description="Up to 300 calls a minute for each key, and 5 emails a day to one customer."
      >
        <CentralTable aria-label="What an app can do">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Call</TableHead>
              <TableHead>What it does</TableHead>
              <TableHead className="max-md:hidden">The key needs</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {CALLS.map(({ call, does, permission }) => (
              <TableRow key={call}>
                <TableCell className="pl-4 whitespace-normal">
                  <code className="text-xs">{call}</code>
                </TableCell>
                <TableCell className="whitespace-normal">{does}</TableCell>
                <TableCell className="text-muted-foreground max-md:hidden">
                  {permission ? PERMISSION_LABELS[permission] : 'Any key'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </CentralTable>
      </Section>

      <Section title="Examples">
        {REQUESTS.map((request) => (
          <div key={request.title} className="flex flex-col gap-2">
            <h3 className="text-[13px] font-medium">{request.title}</h3>
            <CodeBlock label={request.title} text={request.text} />
            {'note' in request ? (
              <p className="text-xs text-muted-foreground">{request.note}</p>
            ) : null}
          </div>
        ))}
      </Section>

      <Section
        title="What an app receives"
        description="The CRM sends this to the app’s web address. SIN, date of birth and documents are never in it."
        action={
          <select
            aria-label="Example of"
            className={centralSelectClass}
            value={event}
            onChange={(change) =>
              setEvent(APP_EVENTS.find((entry) => entry === change.target.value) ?? event)
            }
          >
            {APP_EVENTS.map((entry) => (
              <option key={entry} value={entry}>
                {EVENT_LABELS[entry]}
              </option>
            ))}
          </select>
        }
      >
        <CodeBlock label="Example message" text={exampleMessage(event, site.name)} />
      </Section>

      <SiteNames site={site} />
    </div>
  );
}

function SiteNames({ site }: { site: StaffWorkspace }) {
  const { accessToken } = useStaffSession();
  const load = useMemo(
    () => (accessToken ? () => getConnectedAppOptions(accessToken, site.id) : undefined),
    [accessToken, site.id],
  );
  const { data, error, failure, reload } = useResource(load);
  const [typeKey, setTypeKey] = useState<string>();
  const type = data?.leadTypes.find((entry) => entry.key === typeKey) ?? data?.leadTypes[0];
  return (
    <Section
      title={`Names on ${site.name}`}
      description="Use the code in a call. For a status or a saved email, its name works too."
      action={
        type ? (
          <select
            aria-label="Lead type"
            className={centralSelectClass}
            value={type.key}
            onChange={(event) => setTypeKey(event.target.value)}
          >
            {data?.leadTypes.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      {data && type ? (
        <Names type={type} emails={data.emails} />
      ) : error ? (
        <CentralNotice
          error
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
              Try again
            </Button>
          }
        >
          {describeError(failure ?? error, 'load the names')}
        </CentralNotice>
      ) : (
        <LoadingSkeleton label="Loading the names…" variant="table" />
      )}
    </Section>
  );
}

type Row = { key: string; label: string; note?: string };

function Names({
  type,
  emails,
}: {
  type: ConnectedAppOptionsResponse['leadTypes'][number];
  emails: ConnectedAppOptionsResponse['emails'];
}) {
  return (
    <div className="flex flex-col gap-6">
      <NameTable title="Statuses" rows={type.statuses} />
      <NameTable
        title="Details"
        rows={type.fields.map(({ key, label, canChange, options }) => ({
          key,
          label,
          note: [
            canChange ? 'An app can change it' : 'Read only',
            ...(options?.length ? [`One of: ${options.map((entry) => entry.key).join(', ')}`] : []),
          ].join('. '),
        }))}
      />
      <NameTable
        title="Saved emails"
        rows={emails.map(({ key, name }) => ({ key, label: name }))}
      />
    </div>
  );
}

function NameTable({ title, rows }: { title: string; rows: readonly Row[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[13px] font-medium">{title}</h3>
      <CentralTable aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-1/2 pl-4">Name</TableHead>
            <TableHead>Code</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, label, note }) => (
            <TableRow key={key}>
              <TableCell className="pl-4 align-top whitespace-normal">
                {label}
                {note ? (
                  <span className="block text-xs break-words text-muted-foreground">{note}</span>
                ) : null}
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                <code className="text-xs break-all">{key}</code>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </CentralTable>
    </div>
  );
}
