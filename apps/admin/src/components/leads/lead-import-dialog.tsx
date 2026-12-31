'use client';

import { useState, useId, useRef } from 'react';
import {
  FileSpreadsheetIcon,
  UploadIcon,
  HistoryIcon,
  DownloadIcon,
  CircleCheckIcon,
} from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Input,
  cn,
} from '@gt-sales/ui';
import {
  startLeadImportRequestSchema,
  LEAD_IMPORT_BODY_LIMIT,
  type AssignableMember,
  type LeadImportBatch,
  type LeadImportRowResult,
  type LeadImportCounts,
  type StartLeadImportRequest,
} from '@gt-sales/contracts';
import { leadImportClient } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { memberName } from '../../lib/people';
import type { openWorkbook } from './import-workbook';

type Props = {
  workspaceId: string;
  workspaceSlug: string;
  members: readonly AssignableMember[];
  accessToken: string;
  refresh: () => void;
};
type Book = ReturnType<typeof openWorkbook>;
type Step = 'upload' | 'review' | 'progress' | 'complete' | 'history';
const labels = {
  unique: 'Unique',
  duplicate_existing: 'Already in CRM',
  duplicate_in_file: 'Repeated in file',
  invalid: 'Invalid',
};
const select = 'h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm text-foreground';
const number = (value: number) => value.toLocaleString('en-CA');
const duplicates = (c: LeadImportCounts) => c.duplicateExisting + c.duplicateInFile;

function Summary({ counts, added }: { counts: LeadImportCounts; added?: number }) {
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 divide-x overflow-hidden rounded-lg border sm:grid-cols-4">
        {(
          [
            ['Total rows', counts.total],
            [added === undefined ? 'Unique' : 'Imported', added ?? counts.unique],
            ['Duplicates', duplicates(counts)],
            ['Invalid', counts.invalid],
          ] as const
        ).map(([name, value], i) => (
          <div className={cn('px-3 py-2.5', i > 1 && 'border-t sm:border-t-0')} key={name}>
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd
              className={cn(
                'mt-1 text-xl font-semibold tabular-nums',
                i === 1 && 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              {number(value)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {number(counts.duplicateExisting)} already in CRM · {number(counts.duplicateInFile)}{' '}
        repeated in file. Duplicates and invalid rows are always skipped.
      </p>
    </div>
  );
}

async function downloadIssues(rows: LeadImportRowResult[]) {
  const { issueWorkbook } = await import('./import-workbook');
  const data = issueWorkbook(rows.filter((r) => r.status !== 'unique'));
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(data)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Lead-import-issues.xlsx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function Review({
  request,
  results,
}: {
  request: StartLeadImportRequest;
  results: LeadImportRowResult[];
}) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const matching = results.filter(
    (r) =>
      filter === 'all' ||
      filter === r.status ||
      (filter === 'duplicates' && r.status.startsWith('duplicate_')),
  );
  const byNumber = new Map(request.rows.map((r) => [r.rowNumber, r]));
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          aria-label="Show rows"
          className={cn(select, 'w-auto')}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All rows</option>
          <option value="duplicates">All duplicates</option>
          {Object.entries(labels).map(([status, label]) => (
            <option key={status} value={status}>
              {label}
            </option>
          ))}
        </select>
        {results.some((r) => r.status !== 'unique') ? (
          <Button variant="outline" size="sm" onClick={() => void downloadIssues(results)}>
            <DownloadIcon className="size-4" />
            Download issues
          </Button>
        ) : null}
      </div>
      <div className="max-h-64 overflow-auto rounded-lg border">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {['Row', 'Name', 'Contact', 'Status'].map((label) => (
                <th
                  className={cn(
                    'px-3 py-2 font-medium',
                    label === 'Contact' && 'hidden sm:table-cell',
                  )}
                  scope="col"
                  key={label}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {matching.slice(page * 50, page * 50 + 50).map((r) => {
              const lead = byNumber.get(r.rowNumber);
              return (
                <tr key={r.rowNumber}>
                  <td className="px-3 py-2 text-muted-foreground">{r.rowNumber}</td>
                  <td className="max-w-44 [overflow-wrap:anywhere] px-3 py-2">
                    {lead?.firstName} {lead?.lastName}
                    <div className="text-muted-foreground sm:hidden">
                      <div>{lead?.phone}</div>
                      <div>{lead?.email}</div>
                    </div>
                  </td>
                  <td className="hidden max-w-56 break-all px-3 py-2 sm:table-cell">
                    {lead?.phone}
                    <br />
                    {lead?.email}
                  </td>
                  <td className="w-2/5 px-3 py-2 sm:w-auto sm:min-w-36">
                    <span
                      className={cn(
                        'font-medium',
                        r.status === 'unique'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : r.status === 'invalid'
                            ? 'text-destructive'
                            : 'text-amber-700 dark:text-amber-400',
                      )}
                    >
                      {labels[r.status]}
                    </span>
                    <p className="text-muted-foreground">{r.messages.join(' ')}</p>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!matching.length ? (
          <p className="p-4 text-sm text-muted-foreground">No rows in this category.</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="mr-auto">
          {matching.length ? page * 50 + 1 : 0}–{Math.min((page + 1) * 50, matching.length)} of{' '}
          {number(matching.length)}
        </span>
        <Button size="sm" variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={(page + 1) * 50 >= matching.length}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function LeadImportDialog({
  workspaceId,
  workspaceSlug,
  members,
  accessToken,
  refresh,
}: Props) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('upload');
  const [book, setBook] = useState<Book>();
  const [fileName, setFileName] = useState('');
  const [sheet, setSheet] = useState('');
  const [agent, setAgent] = useState('');
  const [tags, setTags] = useState('');
  const [review, setReview] = useState<{
    request: StartLeadImportRequest;
    counts: LeadImportCounts;
    rows: LeadImportRowResult[];
  }>();
  const [batch, setBatch] = useState<LeadImportBatch>();
  const [history, setHistory] = useState<LeadImportBatch[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const fileId = useId();
  const active = useRef(false);
  const href = (id: string) =>
    '/w/' + encodeURIComponent(workspaceSlug) + '/leads?type=internet&importBatchId=' + id;
  function reset() {
    setStep('upload');
    setBook(undefined);
    setFileName('');
    setSheet('');
    setError('');
    setReview(undefined);
    setBatch(undefined);
    setTags('');
    setAgent('');
  }
  async function run(label: string, action: () => Promise<void>) {
    if (active.current) return;
    active.current = true;
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof RangeError ? e.message : describeError(e, label));
    } finally {
      active.current = false;
      setBusy('');
    }
  }
  function choose(file: File) {
    void run('open the workbook', async () => {
      setBook(undefined);
      setSheet('');
      setFileName('');
      if (!/\.xlsx$/i.test(file.name) || file.size > 8 * 1024 * 1024)
        throw new RangeError('Choose an Excel .xlsx file up to 8 MB.');
      const { openWorkbook } = await import('./import-workbook');
      try {
        const workbook = openWorkbook(new Uint8Array(await file.arrayBuffer()));
        setBook(workbook);
        setFileName(file.name);
        setSheet(
          workbook.sheets.find((s) => s.name.toLowerCase() === 'leads')?.path ??
            workbook.sheets[0]?.path ??
            '',
        );
      } catch (e) {
        throw new RangeError(e instanceof Error ? e.message : 'Could not open the workbook.');
      }
    });
  }
  function preview() {
    if (!book) return;
    void run('check leads', async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      let rows;
      try {
        rows = book.read(sheet);
      } catch (e) {
        throw new RangeError(e instanceof Error ? e.message : 'Cannot read worksheet.');
      }
      const parsed = startLeadImportRequestSchema.safeParse({
        batchId: crypto.randomUUID(),
        fileName,
        rows,
        ...(agent ? { assignedActorId: agent } : {}),
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      if (!parsed.success)
        throw new RangeError(
          'Check the file name (up to 200 characters), cell lengths (up to 4,096) and tags (20 maximum, 40 characters each).',
        );
      const request = parsed.data;
      if (new TextEncoder().encode(JSON.stringify(request)).length > LEAD_IMPORT_BODY_LIMIT)
        throw new RangeError('The worksheet is too large. Split it into smaller files.');
      const result = await leadImportClient(accessToken).previewLeadImport(workspaceId, {
        rows: request.rows,
      });
      setReview({ request, counts: result.counts, rows: result.rows });
      setStep('review');
    });
  }
  function processBatch(resume?: LeadImportBatch) {
    void run('import leads', async () => {
      const api = leadImportClient(accessToken);
      let current = resume;
      if (!current && review)
        current = (await api.startLeadImport(workspaceId, review.request)).batch;
      if (!current) return;
      setBatch(current);
      setStep('progress');
      setReview(undefined);
      setBook(undefined);
      while (current.status === 'pending') {
        const next: LeadImportBatch = (await api.processLeadImport(workspaceId, current.id)).batch;
        if (next.processed <= current.processed && next.status === 'pending')
          throw new RangeError('Import paused. Resume it here or from import history.');
        current = next;
        setBatch(next);
      }
      setStep('complete');
      refresh();
    });
  }
  function showHistory() {
    void run('load import history', async () => {
      const result = await leadImportClient(accessToken).listLeadImports(workspaceId);
      setHistory(result.batches);
      setStep('history');
    });
  }
  function issues(id: string) {
    void run('download issues', async () => {
      const result = await leadImportClient(accessToken).getLeadImport(workspaceId, id);
      await downloadIssues(result.rows);
    });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy && step !== 'progress') return;
        setOpen(value);
        if (!value && !busy && step !== 'progress') reset();
      }}
    >
      <Button
        variant="outline"
        size="sm"
        className="h-8 shrink-0 px-2"
        title="Import leads"
        aria-label="Import leads"
        onClick={() => setOpen(true)}
      >
        <UploadIcon className="size-4" aria-hidden />
        <span className="hidden xl:inline">{step === 'progress' ? 'Importing…' : 'Import'}</span>
      </Button>
      <DialogContent className="max-h-[92dvh] min-w-0 gap-4 overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {step === 'history'
              ? 'Import history'
              : step === 'review'
                ? 'Review leads'
                : step === 'complete'
                  ? 'Import complete'
                  : step === 'progress'
                    ? 'Import progress'
                    : 'Import leads'}
          </DialogTitle>
          <DialogDescription>
            {step === 'history'
              ? 'Recent imports in this workspace.'
              : step === 'upload'
                ? 'Add Internet leads from Excel. Review every match before saving.'
                : step === 'review'
                  ? 'Only unique leads will be added. Existing leads won’t change.'
                  : batch?.fileName}
          </DialogDescription>
        </DialogHeader>
        {step === 'upload' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <a
                href="/CRM-Leads-Template.xlsx"
                download
                className="inline-flex items-center gap-1.5 text-primary hover:underline"
              >
                <DownloadIcon className="size-4" />
                Download Excel template
              </a>
              <Button disabled={!!busy} variant="ghost" size="sm" onClick={showHistory}>
                <HistoryIcon className="size-4" />
                Import history
              </Button>
            </div>
            <label
              htmlFor={fileId}
              className="grid min-w-0 cursor-pointer justify-items-center gap-1.5 rounded-xl border border-dashed bg-muted/30 px-3 py-6 text-center text-sm hover:bg-muted focus-within:ring-2 focus-within:ring-primary"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files[0];
                if (file) choose(file);
              }}
            >
              <FileSpreadsheetIcon className="mb-1 size-7 text-emerald-600" aria-hidden />
              <span className="max-w-full truncate font-semibold">
                {fileName || 'Drop your Excel file here or browse'}
              </span>
              <span className="text-xs text-muted-foreground">
                {book ? 'Choose a different file' : 'XLSX · 8 MB maximum · Up to 10,000 leads'}
              </span>
              <input
                type="file"
                className="sr-only"
                aria-label="Excel file"
                id={fileId}
                disabled={!!busy}
                accept=".xlsx"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) choose(file);
                  e.target.value = '';
                }}
              />
            </label>
            {book ? (
              <label className="grid gap-1 text-sm">
                Worksheet
                <select
                  className={select}
                  value={sheet}
                  disabled={!!busy}
                  onChange={(e) => setSheet(e.target.value)}
                >
                  {book.sheets.map((s) => (
                    <option key={s.path} value={s.path}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-sm">
                Assign to
                <select
                  className={select}
                  disabled={!!busy}
                  value={agent}
                  onChange={(e) => setAgent(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.actorId} value={m.actorId}>
                      {memberName(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Tags (optional)
                <Input
                  placeholder="Separate with commas"
                  disabled={!!busy}
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                />
              </label>
            </div>
            <details className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer font-medium">
                How to format your Excel file
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                <li>
                  Use the eight headers from the template in row 1, in any order. Start leads on row
                  2.
                </li>
                <li>
                  Include First Name, Last Name and either Phone or email. Use text for phone
                  numbers.
                </li>
                <li>
                  Address, Package, Price and Purefibre/Copper may be blank. Use a nonnegative
                  number for Price in CAD.
                </li>
                <li>Paste values only. Hidden sheets, Example and Instructions are ignored.</li>
                <li>
                  Matching phone or email in this workspace, including archived leads, counts as a
                  duplicate.
                </li>
              </ul>
            </details>
            <p className="text-xs text-muted-foreground">
              New stage · Excel import source · No customer emails
            </p>
            <div className="flex justify-end">
              <Button disabled={!book || !!busy} onClick={preview}>
                Review leads
              </Button>
            </div>
          </>
        ) : null}
        {step === 'review' && review ? (
          <>
            <Summary counts={review.counts} />
            <Review request={review.request} results={review.rows} />
            <div className="flex flex-wrap justify-between gap-2">
              <Button
                variant="outline"
                disabled={!!busy}
                onClick={() => {
                  setError('');
                  setReview(undefined);
                  setStep('upload');
                }}
              >
                Back
              </Button>
              <Button disabled={!!busy || !review.counts.unique} onClick={() => processBatch()}>
                Import {number(review.counts.unique)} unique{' '}
                {review.counts.unique === 1 ? 'lead' : 'leads'}
              </Button>
            </div>
          </>
        ) : null}
        {step === 'progress' && batch ? (
          <>
            <progress
              className="w-full accent-primary"
              aria-label="Import progress"
              max={batch.counts.total}
              value={batch.processed}
            />
            <p role="status" className="text-sm">
              {number(batch.processed)} of {number(batch.counts.total)} checked ·{' '}
              {number(batch.imported)} added
            </p>
            <p className="text-xs text-muted-foreground">
              You can close this dialog. If you leave the page, resume unfinished work from import
              history.
            </p>
            {!busy ? <Button onClick={() => processBatch(batch)}>Resume import</Button> : null}
          </>
        ) : null}
        {step === 'complete' && batch ? (
          <>
            <p className="flex items-center gap-2 text-sm font-medium">
              <CircleCheckIcon className="size-5 text-emerald-600" />
              {number(batch.imported)} added to Internet leads
            </p>
            <Summary counts={batch.counts} added={batch.imported} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {duplicates(batch.counts) + batch.counts.invalid > 0 ? (
                <Button variant="outline" onClick={() => issues(batch.id)}>
                  Download issues
                </Button>
              ) : null}
              <Button variant="outline" onClick={reset}>
                New import
              </Button>
              <a
                className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
                href={href(batch.id)}
              >
                View leads
              </a>
            </div>
          </>
        ) : null}
        {step === 'history' ? (
          <>
            <div className="divide-y overflow-auto rounded-lg border">
              {!history.length ? (
                <p className="p-4 text-sm text-muted-foreground">No imports yet.</p>
              ) : null}
              {history.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
                >
                  <div className="min-w-0">
                    <strong className="break-all">{b.fileName}</strong>
                    <p className="text-xs text-muted-foreground">
                      {new Date(b.createdAt).toLocaleString()} ·{' '}
                      {members.find((m) => m.actorId === b.actorId)?.displayName ?? 'Owner'}
                    </p>
                    <p className="mt-1 text-xs">
                      {number(b.imported)} added · {number(duplicates(b.counts))} duplicates ·{' '}
                      {number(b.counts.invalid)} invalid
                    </p>
                  </div>
                  {b.status === 'pending' ? (
                    <Button size="sm" disabled={!!busy} onClick={() => processBatch(b)}>
                      Resume import
                    </Button>
                  ) : (
                    <div className="flex items-center gap-2">
                      {duplicates(b.counts) + b.counts.invalid ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!!busy}
                          onClick={() => issues(b.id)}
                        >
                          Issues
                        </Button>
                      ) : null}
                      <a className="text-primary hover:underline" href={href(b.id)}>
                        View leads
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <Button variant="outline" onClick={reset}>
              Back
            </Button>
          </>
        ) : null}
        {busy && step !== 'progress' ? (
          <p role="status" className="text-sm text-muted-foreground">
            Working…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
