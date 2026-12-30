'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowRightFromLineIcon, Clock3Icon, LogInIcon } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Textarea,
} from '@gt-sales/ui';
import {
  DAILY_REPORT_NOTES_LIMIT,
  DAILY_REPORT_OVERDUE_HOURS,
  type DailyReportNotes,
  type DailyReportSession,
} from '@gt-sales/contracts';

import type { dailyReportsClient } from '../../lib/api';
import { torontoDay } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import {
  ActivityTimeline,
  DateControl,
  LiveDuration,
  ReportLoadError,
  ReportMetrics,
  ReportStatus,
  reportAccessLost,
  SessionDetails,
  StageBreakdown,
  reportDay,
  reportDuration,
  reportTime,
  useReportRefresh,
} from './report-elements';

type StaffApi = Pick<
  ReturnType<typeof dailyReportsClient>,
  'myDailyReport' | 'dailyReportCheckIn' | 'saveDailyReportDraft' | 'dailyReportCheckout'
>;
const blankNotes: DailyReportNotes = { challenges: '', nextSteps: '' };

function sameNotes(a: DailyReportNotes, b: DailyReportNotes) {
  return a.challenges === b.challenges && a.nextSteps === b.nextSteps;
}

function ActiveSession({
  api,
  workspaceId,
  workspaceSlug,
  active,
  asOf,
  onCheckout,
}: {
  api: StaffApi;
  workspaceId: string;
  workspaceSlug: string;
  active: DailyReportSession;
  asOf: string;
  onCheckout(date: string): void;
}) {
  const [notes, setNotes] = useState(active.notes ?? blankNotes);
  const [saved, setSaved] = useState(active.notes ?? blankNotes);
  const [draftError, setDraftError] = useState<string>();
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string>();
  const writeQueue = useRef<Promise<void>>(Promise.resolve());
  const draftVersion = useRef(0);
  const challengesId = useId();
  const nextStepsId = useId();
  const overdue = active.durationSeconds >= DAILY_REPORT_OVERDUE_HOURS * 3600;
  const challenges = notes.challenges.trim();
  const nextSteps = notes.nextSteps.trim();
  const cleanNotes = { challenges, nextSteps };
  const changed = !sameNotes(cleanNotes, saved);

  const save = useCallback(
    (values: DailyReportNotes) => {
      const version = ++draftVersion.current;
      setDraftError(undefined);
      writeQueue.current = writeQueue.current.then(async () => {
        if (version !== draftVersion.current) return;
        try {
          const response = await api.saveDailyReportDraft(workspaceId, active.id, values);
          setSaved(response.notes);
        } catch (error) {
          if (version === draftVersion.current)
            setDraftError(describeError(error, 'save the draft'));
        }
      });
    },
    [active.id, api, workspaceId],
  );

  useEffect(() => {
    if (!changed || checkingOut) return;
    const timer = window.setTimeout(() => save({ challenges, nextSteps }), 500);
    return () => window.clearTimeout(timer);
  }, [changed, challenges, checkingOut, nextSteps, save]);

  function noteChanged(field: keyof DailyReportNotes, value: string) {
    draftVersion.current++;
    setNotes((current) => ({ ...current, [field]: value }));
  }

  async function checkout() {
    if (checkingOut) return;
    setCheckingOut(true);
    setCheckoutError(undefined);
    draftVersion.current++;
    try {
      // Final report includes the form as shown, including edits awaiting the draft timer.
      const report = await api.dailyReportCheckout(workspaceId, active.id, cleanNotes);
      setShowCheckout(false);
      onCheckout(report.session.date);
    } catch (error) {
      setCheckoutError(describeError(error, 'check out'));
    } finally {
      setCheckingOut(false);
    }
  }

  return (
    <section className="grid gap-4" aria-label="Active work session">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4 sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">Current session</h2>
            <ReportStatus status={overdue ? 'overdue' : 'working'} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Checked in {reportDay(active.date)} at {reportTime(active.checkedInAt)} (Toronto)
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            setCheckoutError(undefined);
            setShowCheckout(true);
          }}
        >
          <ArrowRightFromLineIcon aria-hidden /> Check out
        </Button>
        {overdue ? (
          <p className="basis-full text-sm text-amber-900 dark:text-amber-300">
            This session has been open for at least {DAILY_REPORT_OVERDUE_HOURS} hours. Review your
            activity and check out when you finish.
          </p>
        ) : null}
      </div>
      <ReportMetrics
        items={[
          ['Session duration', <LiveDuration key={asOf} seconds={active.durationSeconds} />],
          ['Leads worked', active.totals.leadsWorked],
          ['Stage moves', active.totals.stageMoves],
          ['Follow-ups completed', active.totals.tasksCompleted],
        ]}
      />
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="grid content-start gap-3 rounded-xl border bg-card p-4">
          <h3 className="text-sm font-semibold">Stage breakdown</h3>
          <StageBreakdown stages={active.totals.stages} />
        </section>
        <section className="grid min-w-0 content-start gap-3 rounded-xl border bg-card p-4">
          <h3 className="text-sm font-semibold">Recent activity</h3>
          <ActivityTimeline activity={active.activity} workspaceSlug={workspaceSlug} />
        </section>
      </div>
      <section className="grid gap-3 rounded-xl border bg-card p-4" aria-label="Private draft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Checkout notes</h3>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {draftError
              ? 'Draft could not be saved'
              : changed
                ? 'Saving draft…'
                : 'Private until checkout'}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor={challengesId} className="text-sm font-medium">
              Challenges <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id={challengesId}
              value={notes.challenges}
              maxLength={DAILY_REPORT_NOTES_LIMIT}
              onChange={(event) => noteChanged('challenges', event.target.value)}
              placeholder="What got in your way?"
              rows={3}
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={nextStepsId} className="text-sm font-medium">
              Next steps <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id={nextStepsId}
              value={notes.nextSteps}
              maxLength={DAILY_REPORT_NOTES_LIMIT}
              onChange={(event) => noteChanged('nextSteps', event.target.value)}
              placeholder="What will you work on or improve next?"
              rows={3}
            />
          </div>
        </div>
        {draftError ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <p>{draftError}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => save(cleanNotes)}>
              Retry
            </Button>
          </div>
        ) : null}
      </section>
      <Dialog
        open={showCheckout}
        onOpenChange={(open) => {
          if (!checkingOut) setShowCheckout(open);
        }}
      >
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Review and check out</DialogTitle>
            <DialogDescription>
              Your work session will end and its report will be shared with the site owner.
            </DialogDescription>
          </DialogHeader>
          <ReportMetrics
            items={[
              ['Time', reportDuration(active.durationSeconds)],
              ['Leads', active.totals.leadsWorked],
              ['Stage moves', active.totals.stageMoves],
              ['Actions', active.totals.actions],
            ]}
          />
          <dl className="grid gap-3 text-sm">
            <div>
              <dt className="font-medium">Challenges</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
                {cleanNotes.challenges || 'No challenges added.'}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Next steps</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
                {cleanNotes.nextSteps || 'No next steps added.'}
              </dd>
            </div>
          </dl>
          {checkoutError ? (
            <p role="alert" className="text-sm text-destructive">
              {checkoutError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={checkingOut}
              onClick={() => setShowCheckout(false)}
            >
              Keep working
            </Button>
            <Button type="button" disabled={checkingOut} onClick={() => void checkout()}>
              {checkingOut ? 'Submitting…' : 'Submit report and check out'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function MyReports({
  api,
  workspaceId,
  workspaceSlug,
}: {
  api: StaffApi;
  workspaceId: string;
  workspaceSlug: string;
}) {
  const [date, setDate] = useState<string>();
  const [checkingIn, setCheckingIn] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const load = useCallback(
    () => api.myDailyReport(workspaceId, date ? { date } : {}),
    [api, workspaceId, date],
  );
  const report = useResource(load);
  useReportRefresh(report.reload, true);
  const today = report.data?.today ?? torontoDay();
  const selected = date ?? today;
  const accessible = !reportAccessLost(report.error);
  const day = report.data?.date === selected ? report.data.day : undefined;
  const active = report.data?.active;
  const submitted = day?.sessions.filter((session) => session.checkedOutAt) ?? [];

  async function checkIn() {
    if (checkingIn) return;
    setCheckingIn(true);
    setActionError(undefined);
    try {
      await api.dailyReportCheckIn(workspaceId);
      await report.reload();
    } catch (error) {
      setActionError(describeError(error, 'check in'));
    } finally {
      setCheckingIn(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 p-4 sm:p-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">My reports</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Check in to record your CRM work and submit a report when you finish.
        </p>
      </header>
      {report.error ? <ReportLoadError resource={report} action="load your report" /> : null}
      {!report.data && !report.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading your work sessions…
        </p>
      ) : null}
      {report.data && accessible ? (
        active ? (
          <ActiveSession
            key={active.id}
            active={active}
            asOf={report.data.asOf}
            api={api}
            workspaceId={workspaceId}
            workspaceSlug={workspaceSlug}
            onCheckout={(reportDate) => {
              if (date === reportDate || (date === undefined && reportDate === today))
                void report.reload();
              else setDate(reportDate);
            }}
          />
        ) : (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                <Clock3Icon className="size-4" aria-hidden />
              </span>
              <div>
                <h2 className="font-semibold">Ready to start</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  You’re currently checked out.
                </p>
              </div>
            </div>
            <Button type="button" disabled={checkingIn} onClick={() => void checkIn()}>
              <LogInIcon aria-hidden /> {checkingIn ? 'Checking in…' : 'Check in'}
            </Button>
            {actionError ? (
              <p role="alert" className="basis-full text-sm text-destructive">
                {actionError}
              </p>
            ) : null}
          </section>
        )
      ) : null}
      {report.data && accessible ? (
        <section className="grid gap-3 rounded-xl border bg-card p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Report history</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Reporting dates use Toronto time.
              </p>
            </div>
            <DateControl
              date={selected}
              today={today}
              onChange={(next) => setDate(next === today ? undefined : next)}
            />
          </header>
          {!day && !report.error ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading this day…
            </p>
          ) : null}
          {day && day.sessions.length > 1 ? (
            <ReportMetrics
              items={[
                ['Time for the day', reportDuration(day.durationSeconds)],
                ['Leads worked', day.totals.leadsWorked],
                ['Stage moves', day.totals.stageMoves],
                ['Total actions', day.totals.actions],
              ]}
            />
          ) : null}
          {day && submitted.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              No submitted reports for {reportDay(selected)}.
            </p>
          ) : null}
          {[...submitted].reverse().map((session) => (
            <details className="rounded-lg border" key={session.id}>
              <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">
                {reportTime(session.checkedInAt)} · {reportDuration(session.durationSeconds)} ·{' '}
                {session.totals.leadsWorked} leads
              </summary>
              <div className="border-t p-3">
                <SessionDetails session={session} workspaceSlug={workspaceSlug} />
              </div>
            </details>
          ))}
        </section>
      ) : null}
    </div>
  );
}
