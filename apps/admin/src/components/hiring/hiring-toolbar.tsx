'use client';

import { useMemo } from 'react';
import { Columns3Icon, FilterIcon, Table2Icon } from 'lucide-react';
import {
  JOB_APPLICATION_STAGES,
  JOB_APPLICATION_STAGE_LABELS,
  type ListJobApplicationsQuery,
} from '@gt-sales/contracts';
import { Button, NativeSelect, Popover, PopoverTrigger, TabsList, TabsTrigger } from '@gt-sales/ui';
import { listJobPostings } from '../../lib/api';
import { keptJobs, keptKey } from '../../lib/kept-screens';
import { useResource } from '../../lib/use-resource';
import { MenuPanel } from '../crm/menu';
import {
  ActiveFilterChip,
  TOOLBAR_BUTTON,
  TOOLBAR_ICON,
  TOOLBAR_LABEL,
} from '../leads/inbox-controls';
import { useStaffSession } from '../staff-session-provider';
import { oneOf } from './job-editor';

export type ApplicationView = 'table' | 'board';
export type ApplicationFilters = Pick<ListJobApplicationsQuery, 'job' | 'stage' | 'flagged'>;

export function HiringToolbar({
  workspaceId,
  showApplicationControls,
  filters,
  onFiltersChange,
  view,
  onViewChange,
}: {
  workspaceId: string;
  showApplicationControls: boolean;
  filters: ApplicationFilters;
  onFiltersChange(filters: ApplicationFilters): void;
  view: ApplicationView;
  onViewChange(view: ApplicationView): void;
}) {
  const { accessToken } = useStaffSession();
  const loadJobs = useMemo(
    () =>
      accessToken && showApplicationControls
        ? () => listJobPostings(accessToken, workspaceId)
        : undefined,
    [accessToken, showApplicationControls, workspaceId],
  );
  const { data } = useResource(loadJobs, undefined, {
    store: keptJobs,
    key: keptKey(workspaceId),
  });
  const jobs = data?.jobs ?? [];
  const { job, flagged } = filters;
  const stage = view === 'table' ? filters.stage : undefined;
  const applied = [
    ...(job
      ? [
          {
            label: 'Job',
            value:
              job === 'general'
                ? 'General applications'
                : (jobs.find((item) => item.id === job)?.title ?? 'Selected job'),
            remove: () => onFiltersChange({ ...filters, job: undefined }),
          },
        ]
      : []),
    ...(stage
      ? [
          {
            label: 'Stage',
            value: JOB_APPLICATION_STAGE_LABELS[stage],
            remove: () => onFiltersChange({ ...filters, stage: undefined }),
          },
        ]
      : []),
    ...(flagged
      ? [
          {
            label: 'Screening',
            value: 'Answered “No”',
            remove: () => onFiltersChange({ ...filters, flagged: undefined }),
          },
        ]
      : []),
  ];
  const filterLabel = applied.length ? `Filters, ${applied.length} applied` : 'Filters';

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b">
        <TabsList aria-label="Hiring" className="border-b-0">
          <TabsTrigger value="applications">Applications</TabsTrigger>
          <TabsTrigger value="jobs">Job posts</TabsTrigger>
        </TabsList>
        {showApplicationControls ? (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 pb-2 sm:pb-0">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label={filterLabel}
                  title={filterLabel}
                  className={TOOLBAR_BUTTON}
                >
                  <FilterIcon aria-hidden="true" className={TOOLBAR_ICON} />
                  <span aria-hidden="true" className={TOOLBAR_LABEL}>
                    Filter
                  </span>
                  {applied.length ? (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums ring-2 ring-background"
                    >
                      {applied.length}
                    </span>
                  ) : null}
                </Button>
              </PopoverTrigger>
              <MenuPanel
                align="end"
                aria-label="Filters"
                className="max-h-[70svh] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto rounded-xl p-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium">Filters</h2>
                  {applied.length ? (
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => onFiltersChange({})}
                    >
                      Reset filters
                    </button>
                  ) : null}
                </div>
                <label className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 text-xs font-medium">
                  <span className="text-muted-foreground">Job</span>
                  <NativeSelect
                    className="w-full"
                    value={job ?? ''}
                    onChange={(event) =>
                      onFiltersChange({ ...filters, job: event.target.value || undefined })
                    }
                  >
                    <option value="">All jobs</option>
                    {job && job !== 'general' && !jobs.some((item) => item.id === job) ? (
                      <option value={job}>Selected job</option>
                    ) : null}
                    {jobs.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                    <option value="general">General applications</option>
                  </NativeSelect>
                </label>
                {view === 'table' ? (
                  <label className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 text-xs font-medium">
                    <span className="text-muted-foreground">Stage</span>
                    <NativeSelect
                      className="w-full"
                      value={stage ?? ''}
                      onChange={(event) =>
                        onFiltersChange({
                          ...filters,
                          stage: oneOf(JOB_APPLICATION_STAGES, event.target.value),
                        })
                      }
                    >
                      <option value="">All stages</option>
                      {JOB_APPLICATION_STAGES.map((item) => (
                        <option key={item} value={item}>
                          {JOB_APPLICATION_STAGE_LABELS[item]}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ) : null}
                <label className="flex items-center gap-2 py-1 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={flagged === 'true'}
                    onChange={(event) =>
                      onFiltersChange({
                        ...filters,
                        flagged: event.target.checked ? 'true' : undefined,
                      })
                    }
                  />
                  Answered “No” only
                </label>
              </MenuPanel>
            </Popover>
            <div
              role="group"
              aria-label="Application view"
              className="flex items-center gap-0.5 rounded-lg border bg-muted/40 p-0.5"
            >
              <Button
                variant="ghost"
                size="sm"
                className="h-7 rounded-md px-2.5 text-[13px] aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                aria-pressed={view === 'table'}
                onClick={() => onViewChange('table')}
              >
                <Table2Icon aria-hidden="true" />
                Table
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 rounded-md px-2.5 text-[13px] aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                aria-pressed={view === 'board'}
                onClick={() => onViewChange('board')}
              >
                <Columns3Icon aria-hidden="true" />
                Board
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {showApplicationControls && applied.length ? (
        <div
          role="region"
          aria-label="Active filters"
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          {applied.map(({ label, value, remove }) => (
            <ActiveFilterChip key={label} label={label} value={value} onRemove={remove} />
          ))}
          {applied.length > 1 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onFiltersChange({})}
              className="h-7 px-2 text-xs"
            >
              Clear all
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
