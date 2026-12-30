'use client';
import { useCallback, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Button,
  Input,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  cn,
} from '@gt-sales/ui';
import {
  leadTypeCatalog,
  goalPeriodSchema,
  commissionModelSchema,
  type AgentGoalAdministrationResponse as Admin,
  type AgentTeamGoalsResponse as Team,
  type AgentGoalWithCommission,
  type CommissionTerms,
  type GoalPeriod,
} from '@gt-sales/contracts';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { torontoDay } from '../../lib/dates';
import { ReportLoadError, reportDay, useReportRefresh } from './report-elements';
import { card, agentName, models, money, Progress, type PerformanceProps } from './performance';
import { StaffAvatar } from '../staff-photos';

const select =
  'h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm text-foreground';
const modelOptions = Object.entries(models);
const periods: GoalPeriod[] = ['daily', 'weekly', 'monthly', 'custom'];
const termLabel = (terms: CommissionTerms) =>
  money(terms.amountMinor) + ' · ' + models[terms.model];
type Save = (form: FormData) => Promise<unknown>;
function Submit({
  children,
  label,
  save,
  onSaved,
  className,
}: {
  children?: ReactNode;
  label: string;
  save: Save;
  onSaved: () => Promise<void>;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  return (
    <form
      className={className}
      onChange={() => setDone(false)}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const values = new FormData(e.currentTarget);
        setBusy(true);
        setError('');
        setDone(false);
        void save(values)
          .then(onSaved)
          .then(() => setDone(true))
          .catch((reason: unknown) =>
            setError(
              reason instanceof RangeError
                ? reason.message
                : describeError(reason, 'save this change'),
            ),
          )
          .finally(() => setBusy(false));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? 'Saving…' : label}
        </Button>
        {done ? (
          <span role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
            Saved
          </span>
        ) : null}
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  );
}
function Terms({ terms }: { terms: CommissionTerms }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
      <Field label="Commission model">
        <select className={select} name="model" defaultValue={terms.model}>
          {modelOptions.map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Amount (CAD)">
        <Input
          name="amount"
          type="number"
          step="0.01"
          required
          min="0"
          max="100000"
          defaultValue={(terms.amountMinor / 100).toFixed(2)}
        />
      </Field>
    </div>
  );
}
function readTerms(f: FormData): CommissionTerms {
  return {
    model: commissionModelSchema.parse(f.get('model')),
    amountMinor: Math.round(Number(f.get('amount')) * 100),
  };
}

type Common = PerformanceProps & { reload: () => Promise<void> };
function Settings({ api, workspaceId, data, reload }: Common & { data: Admin }) {
  const [actor, setActor] = useState(data.agents[0]?.actorId ?? '');
  const agent = data.agents.find((a) => a.actorId === actor);
  const { rules, defaultCommission } = data.settings;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <Submit
        className={cn(card, 'grid gap-4')}
        label="Save workspace settings"
        onSaved={reload}
        save={async (f) => {
          const next = Object.fromEntries(
            Object.entries(leadTypeCatalog).map(([type, def]) => {
              const keys = (value: string) =>
                def.stages
                  .filter((stage) => f.get(type + ':' + stage.key) === value)
                  .map((s) => s.key);
              return [type, { qualifying: keys('qualify'), reversals: keys('reverse') }];
            }),
          );
          return api.saveAgentPerformanceSettings(workspaceId, {
            rules: next,
            defaultCommission: readTerms(f),
          });
        }}
      >
        <h2 className="font-semibold">Workspace default</h2>
        <Terms terms={defaultCommission} />
        <p className="text-xs text-muted-foreground">
          Applies to new goals unless an agent or goal has its own terms. Edit an active goal
          directly to recalculate earnings.
        </p>
        <h2 className="mt-1 font-semibold">Conversion stages</h2>
        <p className="text-sm text-muted-foreground">
          Only future stage changes count. Each lead earns credit once. Mark every stage that comes
          after a sale as Convert too, or an earlier sale can count again. Reversing a conversion
          leaves paid amounts untouched.
        </p>
        {Object.entries(leadTypeCatalog).map(([type, def]) => (
          <details key={type} className="rounded-lg border" open={type === 'internet'}>
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{def.label}</summary>
            <div className="divide-y px-3">
              {def.stages.map((s) => (
                <label key={s.key} className="flex items-center justify-between gap-2 py-2 text-sm">
                  {s.label}
                  <select
                    name={type + ':' + s.key}
                    className={select}
                    defaultValue={
                      rules[type]?.qualifying.includes(s.key)
                        ? 'qualify'
                        : rules[type]?.reversals.includes(s.key)
                          ? 'reverse'
                          : 'none'
                    }
                  >
                    <option value="none">No change</option>
                    <option value="qualify">Convert</option>
                    <option value="reverse">Reverse</option>
                  </select>
                </label>
              ))}
            </div>
          </details>
        ))}
      </Submit>
      <div className={cn(card, 'grid gap-4')}>
        <h2 className="font-semibold">Individual commission</h2>
        {agent ? (
          <>
            <Field label="Agent">
              <select value={actor} className={select} onChange={(e) => setActor(e.target.value)}>
                {data.agents.map((a) => (
                  <option value={a.actorId} key={a.actorId}>
                    {agentName(a)}
                  </option>
                ))}
              </select>
            </Field>
            <p className="text-xs text-muted-foreground">
              {agent.override ? 'Individual rate' : 'Workspace default'} ·{' '}
              {termLabel(agent.override ?? defaultCommission)}
            </p>
            <Submit
              key={actor + JSON.stringify(agent.override ?? defaultCommission)}
              className="grid gap-4"
              label="Save agent rate"
              onSaved={reload}
              save={async (f) =>
                api.saveAgentCommissionOverride(workspaceId, actor, { commission: readTerms(f) })
              }
            >
              <Terms terms={agent.override ?? defaultCommission} />
            </Submit>
            {agent.override ? (
              <Submit
                label="Use workspace default"
                onSaved={reload}
                save={async () =>
                  api.saveAgentCommissionOverride(workspaceId, actor, { commission: null })
                }
              />
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No active agents.</p>
        )}
      </div>
    </div>
  );
}

function GoalForm({
  data,
  edit,
  api,
  workspaceId,
  reload,
}: Common & { data: Admin | Team; edit: AgentGoalWithCommission | null }) {
  const [actor, setActor] = useState(edit?.actorId ?? data.agents[0]?.actorId ?? '');
  const [period, setPeriod] = useState<GoalPeriod>('monthly');
  const [custom, setCustom] = useState(false);
  const terms =
    edit?.terms ??
    ('settings' in data
      ? (data.agents.find((a) => a.actorId === actor)?.override ?? data.settings.defaultCommission)
      : null);
  return (
    <Submit
      className="grid gap-4"
      label={edit ? 'Recalculate goal' : 'Assign goal'}
      onSaved={reload}
      save={async (f) => {
        const target = Number(f.get('target'));
        if (edit)
          return api.editAgentGoal(workspaceId, edit.id, { target, commission: readTerms(f) });
        return api.createAgentGoal(workspaceId, {
          actorId: actor,
          target,
          period,
          renew: f.has('renew'),
          ...(period === 'custom'
            ? { startDay: String(f.get('start')), throughDay: String(f.get('end')) }
            : {}),
          ...(terms && custom ? { commission: readTerms(f) } : {}),
        });
      }}
    >
      {!edit ? (
        <Field label="Agent">
          <select className={select} value={actor} onChange={(e) => setActor(e.target.value)}>
            {data.agents.map((a) => (
              <option key={a.actorId} value={a.actorId}>
                {agentName(a)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Conversion target">
        <Input
          type="number"
          name="target"
          required
          min="1"
          max="100000"
          defaultValue={edit?.target ?? 20}
        />
      </Field>
      {!edit ? (
        <>
          <Field label="Period">
            <select
              className={select}
              value={period}
              onChange={(e) => setPeriod(goalPeriodSchema.parse(e.target.value))}
            >
              {periods.map((p) => (
                <option key={p} value={p}>
                  {p[0]?.toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>
          </Field>
          {period === 'custom' ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Start">
                <Input type="date" required name="start" defaultValue={torontoDay()} />
              </Field>
              <Field label="Through">
                <Input type="date" name="end" required min={torontoDay()} />
              </Field>
            </div>
          ) : null}
          <label className="flex gap-2 text-sm">
            <input type="checkbox" name="renew" />
            Repeat each period
          </label>
        </>
      ) : null}
      {terms && !edit ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={custom}
            onChange={(e) => setCustom(e.target.checked)}
          />
          Override {termLabel(terms)}
        </label>
      ) : null}
      {terms && (edit || custom) ? <Terms key={actor} terms={terms} /> : null}
    </Submit>
  );
}

export function Goals(props: PerformanceProps & { owner: boolean; settings: boolean }) {
  const { owner, settings, api, workspaceId, workspaceSlug } = props;
  const load = useCallback(
    (): Promise<Admin | Team> =>
      owner ? api.agentGoalAdministration(workspaceId) : api.agentTeamGoals(workspaceId),
    [owner, api, workspaceId],
  );
  const resource = useResource(load);
  const [editor, setEditor] = useState<AgentGoalWithCommission | null | undefined>();
  const [payment, setPayment] = useState<AgentGoalWithCommission>();
  const [filter, setFilter] = useState('current');
  useReportRefresh(resource.reload, !settings && editor === undefined && !payment);
  const data = resource.data;
  // A failed refresh keeps the goals that were already on screen.
  if (resource.error && !data) return <ReportLoadError resource={resource} action="load goals" />;
  if (!data)
    return (
      <p className="p-6 text-sm" role="status">
        Loading goals…
      </p>
    );
  const common = { ...props, reload: resource.reload };
  const goals: (Team['goals'][number] | AgentGoalWithCommission)[] = data.goals;
  const name = (id: string) =>
    agentName(
      data.agents.find((a) => a.actorId === id) ?? {
        name: goals.find((g) => g.actorId === id)?.agentName ?? null,
        actorId: id,
      },
    );
  const rows = goals.filter((g) =>
    filter === 'current'
      ? g.status !== 'ended'
      : g.status === 'ended' &&
        (filter === 'history' || ('paidAt' in g && !g.paidAt && g.earnedMinor > 0)),
  );
  return (
    <section className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {settings ? 'Commission settings' : 'Team goals'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {settings
              ? 'Manage how your workspace credits conversions and calculates commission.'
              : 'One goal per agent across all lead types · Toronto time'}
          </p>
        </div>
        {!settings ? (
          <Button disabled={!data.agents.length} onClick={() => setEditor(null)}>
            Assign goal
          </Button>
        ) : null}
      </header>
      {settings && 'settings' in data ? (
        <Settings {...common} data={data} />
      ) : (
        <>
          <div className="flex flex-wrap gap-1">
            {['current', ...(owner ? ['pending'] : []), 'history'].map((f) => (
              <Button
                key={f}
                aria-pressed={filter === f}
                variant={filter === f ? 'outline' : 'ghost'}
                size="sm"
                onClick={() => setFilter(f)}
              >
                {f === 'current'
                  ? 'Current & scheduled'
                  : f === 'pending'
                    ? 'Pending payments'
                    : 'History'}
              </Button>
            ))}
          </div>
          <div className="divide-y overflow-hidden rounded-xl border bg-card">
            {!rows.length ? (
              <p className="p-6 text-sm text-muted-foreground">
                {data.agents.length
                  ? 'No goals in this view.'
                  : 'No active agents in this workspace.'}
              </p>
            ) : null}
            {rows.map((g) => (
              <div
                key={g.id}
                className="grid items-center gap-4 p-4 text-sm sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]"
              >
                <div className="flex items-center gap-2">
                  <StaffAvatar
                    actorId={g.actorId}
                    name={name(g.actorId)}
                    className="size-8 shrink-0"
                  />
                  <div>
                    <strong>{name(g.actorId)}</strong>
                    <p className="text-xs capitalize text-muted-foreground">
                      {g.period} · {g.status}
                      {g.renew ? ' · Repeats' : ''}
                    </p>
                  </div>
                </div>
                <div>
                  <Progress goal={g} />
                  <p className="mt-2 text-xs text-muted-foreground">
                    {reportDay(g.startDay)} – {reportDay(g.throughDay)}
                  </p>
                </div>
                {'terms' in g ? (
                  <div>
                    <strong>{money(g.earnedMinor)}</strong>{' '}
                    {g.paidAt ? 'paid' : g.status === 'ended' ? 'earned' : 'estimated'}
                    <p className="text-xs text-muted-foreground">{termLabel(g.terms)}</p>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {'terms' in g && g.status !== 'ended' ? (
                    <Button variant="outline" size="sm" onClick={() => setEditor(g)}>
                      Edit
                    </Button>
                  ) : null}
                  {g.renew && g.status !== 'ended' ? (
                    <Submit
                      label="Stop renewal"
                      save={async () => api.stopAgentGoalRenewal(workspaceId, g.id)}
                      onSaved={resource.reload}
                    />
                  ) : null}
                  {'terms' in g && g.status === 'ended' && !g.paidAt && g.earnedMinor > 0 ? (
                    <Button size="sm" onClick={() => setPayment(g)}>
                      Mark paid
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {'uncredited' in data && data.uncredited.length ? (
            <section className={cn(card, 'grid gap-3')}>
              <h2 className="font-semibold">Unassigned conversions</h2>
              {data.uncredited.map((c) => (
                <Submit
                  key={c.leadId}
                  className="flex flex-wrap items-center gap-3 text-sm"
                  label="Assign credit"
                  save={async (f) =>
                    api.assignAgentConversionCredit(workspaceId, c.leadId, {
                      actorId: String(f.get('agent')),
                    })
                  }
                  onSaved={resource.reload}
                >
                  <Link
                    className="mr-auto underline"
                    href={'/w/' + encodeURIComponent(workspaceSlug) + '/leads/' + c.leadId}
                  >
                    {c.leadType} · {c.stage} · {c.leadId.slice(0, 8)}{' '}
                    {c.reversed ? '(reversed)' : ''}
                  </Link>
                  <select
                    required
                    aria-label="Credit agent"
                    className={select}
                    name="agent"
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Select agent
                    </option>
                    {data.agents.map((a) => (
                      <option key={a.actorId} value={a.actorId}>
                        {agentName(a)}
                      </option>
                    ))}
                  </select>
                </Submit>
              ))}
            </section>
          ) : null}
        </>
      )}
      <Dialog
        open={editor !== undefined}
        onOpenChange={(open) => {
          if (!open) setEditor(undefined);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-auto">
          <DialogTitle>
            {editor ? 'Edit goal for ' + name(editor.actorId) : 'Assign goal'}
          </DialogTitle>
          <DialogDescription>
            {editor
              ? 'Changes recalculate the entire goal period.'
              : 'Progress starts at assignment or the scheduled start, whichever comes later. Calendar periods end at midnight Toronto time.'}
          </DialogDescription>
          {editor !== undefined ? (
            <GoalForm
              {...common}
              data={data}
              edit={editor}
              reload={async () => {
                setEditor(undefined);
                await resource.reload();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!payment}
        onOpenChange={(open) => {
          if (!open) setPayment(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>Confirm payment</DialogTitle>
          {payment ? (
            <>
              <DialogDescription>
                Record {money(payment.earnedMinor)} as paid to {name(payment.actorId)} through{' '}
                {reportDay(payment.throughDay)}? No funds will be transferred. This record is final.
              </DialogDescription>
              <Submit
                label="Confirm paid"
                save={async () =>
                  api.payAgentGoal(workspaceId, payment.id, { expectedMinor: payment.earnedMinor })
                }
                onSaved={async () => {
                  setPayment(undefined);
                  await resource.reload();
                }}
              />
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
