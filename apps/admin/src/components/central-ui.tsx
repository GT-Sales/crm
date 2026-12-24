import { AlertCircleIcon, type LucideIcon } from 'lucide-react';
import { Table, cn } from '@gt-sales/ui';
import type { ComponentProps, ReactNode } from 'react';
import { StatCard } from './affect/stat-card-clean';
import './analytics/insights.css';
import './central-ui.css';

export function CentralHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions}
    </header>
  );
}

export function CentralMetrics({
  label,
  metrics,
}: {
  label: string;
  metrics: readonly { label: string; value: number; icon: LucideIcon }[];
}) {
  return (
    <section aria-label={label} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {metrics.map(({ label: name, value, icon: Icon }) => (
        <StatCard
          key={name}
          label={name}
          value={value.toLocaleString()}
          icon={<Icon />}
          className="crm-insight-stat-card"
        />
      ))}
    </section>
  );
}

export function CentralTable(props: ComponentProps<typeof Table>) {
  return (
    <div className="crm-insight-surface crm-central-table">
      <Table {...props} className={cn('text-[13px]', props.className)} />
    </div>
  );
}

export function CentralNotice({
  children,
  action,
  error = false,
}: {
  children: ReactNode;
  action?: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={cn(
        'crm-insight-surface flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]',
        error ? 'crm-central-error' : 'text-muted-foreground',
      )}
    >
      {error ? <AlertCircleIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
