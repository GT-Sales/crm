'use client';

import { useCallback, useRef, useState } from 'react';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
} from '@gt-sales/ui';
import { ChevronRightIcon } from 'lucide-react';
import type {
  DailyReportMember,
  DailyReportStatus,
  DailyReportTeamResponse,
} from '@gt-sales/contracts';

import type { dailyReportsClient } from '../../lib/api';
import { torontoDay } from '../../lib/dates';
import { useResource } from '../../lib/use-resource';
import {
  DateControl,
  ReportLoadError,
  ReportMetrics,
  ReportStatus,
  SessionDetails,
  StageBreakdown,
  reportAccessLost,
  reportDay,
  reportDuration,
  reportStatusLabel,
  reportTime,
  useReportRefresh,
} from './report-elements';

type StaffApi = ReturnType<typeof dailyReportsClient>;
type TeamRow = DailyReportTeamResponse['members'][number];
const roleNames = { manager: 'Manager', leads: 'Agent' } as const;
const statusValues: DailyReportStatus[] = ['working', 'submitted', 'missing', 'overdue'];
const selectClass =
  'h-8 min-w-0 rounded-md border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring';
const names = new Intl.Collator(undefined, { sensitivity: 'base' });

function memberName(member: DailyReportMember) {
  return member.displayName ?? `${roleNames[member.role]} ${member.actorId.slice(0, 8)}`;
}

function rowStatus(row: TeamRow): DailyReportStatus {
  return row.carryover?.status ?? row.day.status;
}

function EmployeeReport({
  api,
  workspaceId,
  workspaceSlug,
  member,
  date,
  close,
  focusTrigger,
}: {
  api: StaffApi;
  workspaceId: string;
  workspaceSlug: string;
  member: DailyReportMember;
  date: string;
  close(): void;
  focusTrigger(): void;
}) {
  const load = useCallback(
    () => api.dailyReportMember(workspaceId, member.actorId, date),
    [api, workspaceId, member.actorId, date],
  );
  const report = useResource(load);
  const day = reportAccessLost(report.error) ? undefined : report.data?.day;
  useReportRefresh(report.reload, day?.status === 'working' || day?.status === 'overdue');
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        side="right"
        className="flex h-dvh w-full flex-col gap-0 sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusTrigger();
        }}
      >
        <SheetHeader className="shrink-0 border-b px-4 pb-3 pr-12 pt-4 sm:px-6">
          <SheetTitle>{memberName(member)}</SheetTitle>
          <SheetDescription>
            {roleNames[member.role]} · {reportDay(date)} · Toronto time
          </SheetDescription>
        </SheetHeader>
        <div className="grid min-h-0 auto-rows-max content-start gap-4 overflow-y-auto p-4 sm:p-6">
          {report.error ? (
            <ReportLoadError resource={report} action="load this employee’s report" />
          ) : null}
          {!day && !report.error ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading employee report…
            </p>
          ) : null}
          {day ? (
            <>
              <div>
                <ReportStatus status={day.status} />
              </div>
              {day.sessions.length > 1 ? (
                <ReportMetrics
                  items={[
                    ['Session time', reportDuration(day.durationSeconds)],
                    ['Leads worked', day.totals.leadsWorked],
                    ['Stage moves', day.totals.stageMoves],
                    ['Follow-ups completed', day.totals.tasksCompleted],
                  ]}
                />
              ) : null}
              {day.sessions.length > 1 ? (
                <section className="grid gap-2">
                  <h3 className="text-sm font-semibold">Daily stage breakdown</h3>
                  <StageBreakdown stages={day.totals.stages} />
                </section>
              ) : null}
              {day.sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  This employee did not check in on this date.
                </p>
              ) : null}
              {day.sessions.map((session) => (
                <section className="grid gap-3 rounded-lg border bg-card p-3" key={session.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">
                      Session at {reportTime(session.checkedInAt)}
                    </h2>
                    <ReportStatus status={session.checkedOutAt ? 'submitted' : day.status} />
                  </div>
                  <SessionDetails session={session} workspaceSlug={workspaceSlug} />
                </section>
              ))}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function TeamReports({
  api,
  workspaceId,
  workspaceSlug,
}: {
  api: StaffApi;
  workspaceId: string;
  workspaceSlug: string;
}) {
  const [date, setDate] = useState<string>();
  const [employee, setEmployee] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [detail, setDetail] = useState<{ member: DailyReportMember; date: string }>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const load = useCallback(
    () => api.dailyReportTeam(workspaceId, date ? { date } : {}),
    [api, workspaceId, date],
  );
  const report = useResource(load);
  const today = report.data?.today ?? torontoDay();
  const selected = date ?? today;
  useReportRefresh(report.reload, selected === today);
  const reportDayData =
    report.data?.date === selected && !reportAccessLost(report.error) ? report.data : undefined;
  const members = reportDayData
    ? [...reportDayData.members].sort((a, b) => names.compare(memberName(a), memberName(b)))
    : [];
  const rows = members.filter(
    (row) =>
      (employee === '' || row.actorId === employee) &&
      (role === '' || row.role === role) &&
      (status === '' || rowStatus(row) === status),
  );

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Team reports</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review staff check-ins, CRM activity, and submitted reports. Dates use Toronto time.
          </p>
        </div>
        <DateControl
          date={selected}
          today={today}
          onChange={(next) => setDate(next === today ? undefined : next)}
        />
      </header>
      {report.error ? <ReportLoadError resource={report} action="load team reports" /> : null}
      {!reportDayData && !report.error ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading team reports…
        </p>
      ) : null}
      {reportDayData ? (
        <>
          <ReportMetrics
            items={[
              ['Team members', members.length],
              ['Working', members.filter((row) => rowStatus(row) === 'working').length],
              ['Submitted', members.filter((row) => rowStatus(row) === 'submitted').length],
              ['Checkout overdue', members.filter((row) => rowStatus(row) === 'overdue').length],
            ]}
          />
          <section
            className="min-w-0 overflow-hidden rounded-xl border bg-card"
            aria-label="Team activity"
          >
            <div className="flex flex-wrap items-end gap-2 p-3">
              <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
                Employee
                <select
                  aria-label="Filter by employee"
                  className={cn(selectClass, 'max-w-52 text-foreground')}
                  value={employee}
                  onChange={(event) => setEmployee(event.target.value)}
                >
                  <option value="">All employees</option>
                  {employee && !members.some((row) => row.actorId === employee) ? (
                    <option value={employee}>Previously selected employee</option>
                  ) : null}
                  {members.map((row) => (
                    <option key={row.actorId} value={row.actorId}>
                      {memberName(row)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
                Role
                <select
                  aria-label="Filter by role"
                  className={cn(selectClass, 'text-foreground')}
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                >
                  <option value="">All roles</option>
                  <option value="leads">Agent</option>
                  <option value="manager">Manager</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-medium text-muted-foreground">
                Status
                <select
                  aria-label="Filter by status"
                  className={cn(selectClass, 'text-foreground')}
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  <option value="">All statuses</option>
                  {statusValues.map((value) => (
                    <option key={value} value={value}>
                      {reportStatusLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              {employee || role || status ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEmployee('');
                    setRole('');
                    setStatus('');
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  Employee work reports for {reportDay(selected)}
                </caption>
                <thead className="border-y bg-muted/45 text-xs font-medium text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Employee
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Status
                    </th>
                    <th scope="col" className="hidden px-3 py-2.5 text-left sm:table-cell">
                      Check-in
                    </th>
                    <th scope="col" className="hidden px-3 py-2.5 text-right sm:table-cell">
                      Time
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Leads
                    </th>
                    <th scope="col" className="hidden px-3 py-2.5 text-right md:table-cell">
                      Moves
                    </th>
                    <th scope="col" className="w-9">
                      <span className="sr-only">Open report</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((row) => (
                    <tr key={row.actorId} className="relative hover:bg-muted/30">
                      <th scope="row" className="min-w-24 px-3 py-2.5 text-left">
                        <span className="block break-words font-medium">{memberName(row)}</span>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {roleNames[row.role]}
                        </span>
                      </th>
                      <td className="px-3 py-2.5">
                        <ReportStatus status={rowStatus(row)} />
                        {row.carryover ? (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            From {reportDay(row.carryover.date)}
                          </span>
                        ) : null}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 tabular-nums sm:table-cell">
                        {row.day.checkedInAt ? reportTime(row.day.checkedInAt) : '—'}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-right tabular-nums sm:table-cell">
                        {row.day.checkedInAt ? reportDuration(row.day.durationSeconds) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {row.day.totals.leadsWorked}
                      </td>
                      <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">
                        {row.day.totals.stageMoves}
                      </td>
                      <td className="pr-1 sm:pr-2">
                        <Button
                          type="button"
                          size="icon"
                          className="static size-8 after:absolute after:inset-0"
                          variant="ghost"
                          aria-label={`Open report for ${memberName(row)}`}
                          onClick={(event) => {
                            trigger.current = event.currentTarget;
                            setDetail({ member: row, date: row.carryover?.date ?? selected });
                          }}
                        >
                          <ChevronRightIcon aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 ? (
                <p className="p-5 text-center text-sm text-muted-foreground">
                  {members.length
                    ? 'No employees match these filters.'
                    : 'No employees to report for this date.'}
                </p>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
      {detail ? (
        <EmployeeReport
          key={`${detail.member.actorId}:${detail.date}`}
          api={api}
          workspaceId={workspaceId}
          workspaceSlug={workspaceSlug}
          member={detail.member}
          date={detail.date}
          close={() => setDetail(undefined)}
          focusTrigger={() => trigger.current?.focus()}
        />
      ) : null}
    </div>
  );
}
