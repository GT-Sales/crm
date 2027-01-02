'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  allowedStageMoves,
  defaultPropertyLayout,
  leadOrderEditSchema,
  orderStorageKey,
  isActiveTaskStatus,
  leadCountdownField,
  leadTypeEntry,
  leadTypeLabel,
  stageGates,
  type EmailSkipped,
  type GetWorkspaceLeadResponse,
  type LeadAccess,
  type LeadActivity,
  type LeadListItem,
  type LeadTask,
  type ResolveChangeRequestResponse,
  type StaffChangeRequest,
  type UpdateWorkspaceLeadRequest,
  type UpdateWorkspaceLeadResponse,
} from '@gt-sales/contracts';
import {
  Button,
  Card,
  CardContent,
  cn,
  NativeSelect,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@gt-sales/ui';
import {
  ArchiveIcon,
  MailIcon,
  PhoneIcon,
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  FilesIcon,
  HistoryIcon,
  HouseIcon,
  ListTodoIcon,
  StickyNoteIcon,
  RotateCcwIcon,
  CalendarIcon,
  CircleDotIcon,
  FileCheckIcon,
  FlagIcon,
  GlobeIcon,
  InfoIcon,
  MapPinIcon,
  PackageIcon,
  PlaneLandingIcon,
  ClockIcon,
  TagIcon,
  UserIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  approveChangeRequest,
  createFileDownloadLink,
  emailLeadCustomer,
  getStaffLead,
  markLeadOpened,
  rejectChangeRequest,
  setLeadArchived,
  updateStaffLead,
} from '../../lib/api';
import { dateTimeLabel, dayLabel, followUpLabel, relativeTime } from '../../lib/dates';
import { downloadNavigation } from '../../lib/file-links';
import { memberName } from '../../lib/people';
import { describeError } from '../../lib/error-text';
import { keptKey, keptLeads } from '../../lib/kept-screens';
import { errorDetailList, errorReason, useResource } from '../../lib/use-resource';
import { PropertySections } from '../properties/property-sections';
import { usePropertyModel } from '../properties/use-property-model';
import { ChangeRequestCard } from './change-request-card';
import { CountdownLabel, leadDisplayName, StageBadge } from './lead-display';
import { IdentityCheck } from './identity-check';
import { LeadDocuments, linkFailure } from './lead-documents';
import type { PropertyEdits } from './lead-form-editor';
import { leadSummaryText } from './lead-summary';
import { LeadAttentionStrip, leadAttention, type LeadAttentionTarget } from './lead-attention';
import { LeadMail } from './lead-mail';
import { LeadCampaigns, useLeadCampaign } from './lead-campaign';
import { LeadTagsField, TagChip, useSiteTags } from './lead-tags';
import { LeadTasks } from './lead-tasks';
import { changeRequestText, LeadTimeline, pendingChangeRequest } from './lead-timeline';
import { RelatedRequests } from './related-requests';
import { emailSkippedText, StageMoveDialog, stageMoveRefusal } from './stage-move-dialog';
import { useLeadWorkspace } from './use-lead-workspace';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { LEAD_WORK_SAVED } from '../../lib/lead-work-events';
import { countryName } from '../../lib/countries';
import { readableSource } from '../../lib/source-label';
import { leadEssentials } from './lead-essentials';
import {
  CollapsibleSection,
  ValueSkeleton,
  DROPDOWN_GROUP,
  PropertyRow,
  RecordRow,
  RecordSection,
  SectionHeading,
} from './record-section';
import { ContactEditor, contactConflictText } from './lead-contact-editor';

const ATTRIBUTION_LABELS: Record<string, string> = {
  utmSource: 'UTM source',
  utmMedium: 'UTM medium',
  utmCampaign: 'UTM campaign',
  utmTerm: 'UTM term',
  utmContent: 'UTM content',
  partnerCode: 'Partner code',
  landingPath: 'Landing page',
  referrerHost: 'Referrer',
};

/** A header action as an icon alone; its name shows on hover and on keyboard focus. */
function HeaderIconButton({
  label,
  icon: Icon,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & { label: string; icon: LucideIcon }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          className={cn('size-8 text-muted-foreground hover:text-foreground', className)}
          {...props}
        >
          <Icon className="size-4" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** `not_needed` as staff read it: "Not needed". */
function words(value: string): string {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The details on the full page: one card holding the same list as the panel. */
const DETAILS_SIDEBAR = 'flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-4 sm:p-5';

export interface KeyFact {
  icon?: LucideIcon;
  /** Only in the full page's strip: the panel has it in a dropdown or a tab. */
  pageOnly?: boolean;
  label: string;
  value: ReactNode;
}

/**
 * The handful of facts staff look for first, as one strip of cells. The cells
 * wrap and grow to fill their row (a basis of 9rem each), so no row is ever
 * left with an empty cell, whatever the width and however many facts there are.
 */
export function KeyFacts({ facts }: { facts: readonly KeyFact[] }) {
  return (
    <div role="group" aria-label="Key facts">
      <dl className="flex flex-wrap gap-px overflow-hidden rounded-lg border bg-border text-[13px]">
        {facts.map((fact) => (
          <div
            key={fact.label}
            data-slot="key-fact"
            className="min-w-0 flex-[1_1_9rem] bg-card px-3 py-2"
          >
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="truncate font-medium">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A select that reads as a value until pointed at, as a property does in Linear. */
const PANEL_SELECT =
  'h-8 -ml-3 border-transparent bg-transparent! px-2 font-medium shadow-none hover:bg-muted/70! dark:hover:bg-muted/60!';

/**
 * The lead page, laid out like a CRM record: the stage, owner and archive in
 * the header; contact, the site's property sections and source on the left;
 * tasks and the timeline on the right. Roles that only read leads see the
 * stage and source without the customer's details. In the inbox's side panel
 * (`variant="panel"`) the same record goes without the page's chrome, in one
 * column: who the lead is and the actions first, then Home, Tasks, Notes, Files
 * and Activity tabs, Home opening on one list of the lead's properties. Drafts stay mounted
 * while switching sections.
 */
interface LeadRecordProps {
  workspaceSlug: string;
  leadId: string;
  variant?: 'page' | 'panel';
  /** After any change saved here (stage, owner, properties, notes, tasks, archive). */
  onChange?(): void;
  /** After the first open cleared the lead's "New" badge. */
  onOpened?(leadId: string): void;
}

export function LeadRecord(props: LeadRecordProps) {
  const workspace = useLeadWorkspace(props.workspaceSlug);
  const properties = usePropertyModel(workspace.workspaceId);
  return <LeadRecordContent {...props} workspace={workspace} properties={properties} />;
}

/** A lead as the list on screen has it, and what the viewer may do there. */
export interface ListedLead {
  lead: LeadListItem;
  access: LeadAccess;
}

/** The rows a lead's Home had, by name and never by value. */
interface HomeRows {
  dateOfBirth: string | undefined;
  plan: boolean;
  serviceAddress: boolean;
  places: readonly { key: string; label: string }[];
  order: boolean;
}

/** What a lead not read yet is expected to have, until one of its type has been seen. */
const USUAL_ROWS: HomeRows = {
  dateOfBirth: undefined,
  plan: false,
  serviceAddress: true,
  places: [],
  order: true,
};

/** The plan's name: the order's, else the site's plan, else what the form says. */
function planOf(
  lead: GetWorkspaceLeadResponse['lead'],
  essentials: ReturnType<typeof leadEssentials>,
): string | undefined {
  return lead.order?.plan?.name ?? lead.planName ?? essentials.plan?.value;
}

/** The record as far as the list tells it; the rest waits for the lead itself. */
function listedRecord({ lead, access }: ListedLead): GetWorkspaceLeadResponse {
  return {
    lead: { ...lead, form: null },
    activities: [],
    tasks: [],
    related: [],
    identities: [],
    documents: [],
    allowedMoves: [],
    changeRequest: null,
    access,
    requestId: '',
  };
}

/**
 * The record in the inbox's side panel, which stays open from lead to lead:
 * the tab in use is kept, and a lead being read shows at once with what its
 * row says and the last such lead's rows, so only the values change.
 * Each lead still has its own record, so no draft follows to the next one.
 */
export function LeadPanelRecord(
  props: Omit<LeadRecordProps, 'variant'> & {
    workspace: ReturnType<typeof useLeadWorkspace>;
    properties: ReturnType<typeof usePropertyModel>;
    listed: ListedLead | undefined;
  },
) {
  const [tab, setTab] = useState('home');
  const [rows, setRows] = useState<Readonly<Record<string, HomeRows>>>({});
  const onRows = useCallback((leadType: string, seen: Partial<HomeRows>) => {
    setRows((current) => ({
      ...current,
      [leadType]: { ...(current[leadType] ?? USUAL_ROWS), ...seen },
    }));
  }, []);
  return (
    <LeadRecordContent
      {...props}
      key={props.leadId}
      variant="panel"
      panel={{ listed: props.listed, tab, onTab: setTab, rows, onRows }}
    />
  );
}

/** The inbox already owns these resources. Its panel only fetches the selected record. */
function LeadRecordContent({
  workspaceSlug,
  leadId,
  variant = 'page',
  onChange,
  onOpened,
  workspace,
  properties,
  panel,
}: LeadRecordProps & {
  /** What the panel keeps from one lead to the next. */
  panel?: {
    listed: ListedLead | undefined;
    tab: string;
    onTab(tab: string): void;
    rows: Readonly<Record<string, HomeRows>>;
    onRows(leadType: string, seen: Partial<HomeRows>): void;
  };
  workspace: ReturnType<typeof useLeadWorkspace>;
  properties: ReturnType<typeof usePropertyModel>;
}) {
  const { workspaceId, accessToken, members } = workspace;
  const catalog = properties.catalog;
  // The panel opens at once and fills in: the top loading bar would only
  // flash on every lead clicked. The full page is a page change and shows it.
  const quiet = variant === 'panel';
  const load = useMemo(
    () =>
      accessToken && workspaceId
        ? () =>
            quiet
              ? getStaffLead(accessToken, workspaceId, leadId, { quiet })
              : getStaffLead(accessToken, workspaceId, leadId)
        : undefined,
    [accessToken, workspaceId, leadId, quiet],
  );
  const record = useResource(load, undefined, {
    store: keptLeads,
    key: keptKey(workspaceId, leadId),
  });
  const campaign = useLeadCampaign(
    accessToken,
    record.data ? workspaceId : undefined,
    leadId,
    record.data?.lead.updatedAt ?? '',
    quiet,
  );
  const siteTags = useSiteTags(
    accessToken,
    record.data?.access.manage ? workspaceId : undefined,
    (record.data?.lead.tags ?? []).join(),
  );
  const [saving, setSaving] = useState(false);
  const opening = useRef<string>(undefined);
  // The caller hears of each saved change; its callback may change every render.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const onOpenedRef = useRef(onOpened);
  useEffect(() => {
    onOpenedRef.current = onOpened;
  }, [onOpened]);

  const { reload } = record;
  useEffect(() => {
    const saved = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail?.workspaceId === workspaceId &&
        event.detail?.leadId === leadId
      ) {
        void reload();
      }
    };
    window.addEventListener(LEAD_WORK_SAVED, saved);
    return () => window.removeEventListener(LEAD_WORK_SAVED, saved);
  }, [workspaceId, leadId, reload]);

  // The first open by someone who works leads clears the "New" badge for the
  // whole team. Best effort: a failure leaves the badge for the next open.
  const shouldMarkOpened =
    record.data?.lead.isNew === true && record.data.access.manage && Boolean(accessToken);
  const { mutate } = record;
  useEffect(() => {
    if (!shouldMarkOpened || !accessToken || !workspaceId || opening.current === leadId) return;
    opening.current = leadId;
    markLeadOpened(accessToken, workspaceId, leadId)
      .then((result) => {
        mutate((current) => ({
          ...current,
          lead: { ...current.lead, isNew: false },
          activities: result.activity
            ? [result.activity, ...current.activities]
            : current.activities,
        }));
        onOpenedRef.current?.(leadId);
      })
      .catch(() => undefined);
  }, [shouldMarkOpened, accessToken, workspaceId, leadId, mutate]);
  // Get Canada Sim's "email the customer this number?" after a SIM number is saved.
  const [simEmail, setSimEmail] = useState<'ask' | 'sending' | 'sent'>();
  const [simEmailMessage, setSimEmailMessage] = useState<string>();
  const [editingContact, setEditingContact] = useState(false);
  const [ownTab, setOwnTab] = useState('home');
  const panelTab = panel?.tab ?? ownTab;
  const selectTab = panel?.onTab ?? setOwnTab;
  // Counts the jumps to the order's details, which open their dropdowns.
  const [orderJumps, setOrderJumps] = useState(0);
  // Avoid mounting hidden editors and the timeline until the first visit.
  // Keep visited tabs mounted so an unsaved draft survives tab changes.
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set(['home', panelTab]));
  function setPanelTab(tab: string) {
    selectTab(tab);
    setVisited((previous) => (previous.has(tab) ? previous : new Set(previous).add(tab)));
  }
  const [message, setMessage] = useState<string>();
  // The stage a move waits on details for (the dispatch or activation dialog).
  const [moveTo, setMoveTo] = useState<string>();
  // The mails the last change's automations did not send, and why.
  const [emailSkipped, setEmailSkipped] = useState<readonly EmailSkipped[]>([]);
  const [copied, setCopied] = useState(false);
  // Staff closed the notice of the last failed refresh.
  const [refreshDismissed, setRefreshDismissed] = useState(false);
  // The change request staff just decided: its card stays to say what happened.
  const [decided, setDecided] = useState<{ leadId: string; request: StaffChangeRequest }>();

  // "Copied" reads for a moment, then the button is itself again.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  // The next lead of the type is laid out as this one while it is read.
  const onRows = panel?.onRows;
  const loadedLead = record.data?.lead;
  useEffect(() => {
    if (!onRows || !loadedLead) return;
    const seen = leadEssentials(loadedLead.leadType, loadedLead.form?.payload ?? {}, catalog);
    onRows(loadedLead.leadType, {
      dateOfBirth: seen.dateOfBirth?.label,
      plan: planOf(loadedLead, seen) !== undefined,
      serviceAddress: seen.serviceAddress !== undefined,
      places: seen.places.map(({ key, label }) => ({ key, label })),
      order: loadedLead.order !== undefined,
    });
  }, [onRows, loadedLead, catalog]);

  const inPanel = variant === 'panel';
  const Title = inPanel ? 'h2' : 'h1';

  // A refresh that fails keeps the lead on screen with a notice; only a lead
  // that could not be loaded at all shows the error.
  if (record.error && !record.data) {
    return (
      <div className={cn('flex flex-col items-start gap-3', inPanel ? 'py-4' : 'py-10')}>
        <Title className="text-xl font-semibold">
          {record.error === 'lead_not_found' ? 'Lead not found' : 'The lead could not be loaded'}
        </Title>
        <p className="text-sm text-muted-foreground">
          {record.error === 'lead_not_found'
            ? 'This lead no longer exists, or it is on another site. Go back to the leads list and reload it.'
            : describeError(record.failure, 'load the lead')}
        </p>
        {inPanel ? null : (
          <Link href={`/w/${workspaceSlug}/leads`} className="text-sm underline">
            Back to leads
          </Link>
        )}
      </div>
    );
  }
  const shownRecord = record.data ?? (panel?.listed ? listedRecord(panel.listed) : undefined);
  if (!shownRecord || !accessToken || !workspaceId) {
    return (
      <LoadingSkeleton
        label="Loading the lead…"
        variant="record"
        panel={inPanel}
        className={inPanel ? 'p-4' : undefined}
      />
    );
  }

  // Only what the list knows is shown yet: the rest holds its place, and nothing can be changed.
  const pending = record.data === undefined;
  const expected = panel?.rows[shownRecord.lead.leadType] ?? USUAL_ROWS;
  const { lead, activities, tasks, related, identities, documents, access } = shownRecord;
  const waitingChange = pendingChangeRequest(activities);
  const shownRequest =
    shownRecord.changeRequest ?? (decided?.leadId === leadId ? decided.request : undefined);
  // An older backend does not say who may archive; there, whoever manages leads may.
  const canArchive = access.archive ?? access.manage;
  const canRestore = access.restore ?? canArchive;
  const canWrite = access.manage && lead.deletedAt === null;
  const stages = leadTypeEntry(lead.leadType)?.stages ?? [];
  const stageListed = stages.some((entry) => entry.key === lead.stage);
  // The stage it is at and the moves allowed from there, in board order; the
  // catalogue's moves for a backend that sends none.
  const moves =
    shownRecord.allowedMoves.length > 0
      ? shownRecord.allowedMoves
      : allowedStageMoves(lead.leadType, lead.stage);
  const stageChoices = stages.filter(
    (entry) => entry.key === lead.stage || moves.includes(entry.key),
  );
  const payload = lead.form?.payload ?? {};
  const customValues = lead.customValues ?? {};
  const layout =
    properties.model?.layouts[lead.leadType]?.layout ??
    defaultPropertyLayout(lead.leadType, catalog);
  // A SIM order's number can be emailed to its customer once it is saved.
  const offersSimEmail = catalog
    .forType(lead.leadType)
    .some((property) => property.key === 'simNumber');
  const savedSimNumber =
    typeof payload.simNumber === 'string' && payload.simNumber.trim() !== ''
      ? payload.simNumber
      : undefined;
  const attribution = Object.entries(lead.attribution).filter(
    ([key, value]) => value !== undefined && key !== 'partnerCodeMatched' && key !== 'partnerCode',
  );
  const self = members.find((member) => member.isSelf);

  /** A change the backend confirmed: shown here, and told to the caller. */
  function changeRecord(update: (current: GetWorkspaceLeadResponse) => GetWorkspaceLeadResponse) {
    record.mutate(update);
    onChangeRef.current?.();
  }

  function addActivities(entries: readonly LeadActivity[]) {
    changeRecord((current) => ({
      ...current,
      activities: [...entries, ...current.activities],
    }));
  }

  /** A saved change: the lead as the backend has it, its new entries, its moves and skipped mails. */
  function applyUpdate(result: UpdateWorkspaceLeadResponse) {
    changeRecord((current) => ({
      ...current,
      lead: result.lead,
      activities: [...result.activities, ...current.activities],
      allowedMoves: result.allowedMoves,
    }));
    setEmailSkipped(result.emailSkipped ?? []);
  }

  async function update(
    body: UpdateWorkspaceLeadRequest,
  ): Promise<UpdateWorkspaceLeadResponse | undefined> {
    if (!accessToken || !workspaceId) return undefined;
    setSaving(true);
    setMessage(undefined);
    // Stage and assignee answer the click; the saved lead replaces them, and a
    // refused change springs back.
    const show = (change: Partial<Pick<typeof lead, 'stage' | 'assignedActorId'>>) =>
      record.mutate((current) => ({ ...current, lead: { ...current.lead, ...change } }));
    const quick = {
      ...(body.stage !== undefined ? { stage: body.stage } : {}),
      ...(body.assignedActorId !== undefined ? { assignedActorId: body.assignedActorId } : {}),
    };
    const isQuick = Object.keys(quick).length > 0;
    if (isQuick) show(quick);
    try {
      const result = await updateStaffLead(accessToken, workspaceId, leadId, body);
      applyUpdate(result);
      setEditingContact(false);
      return result;
    } catch (error) {
      if (isQuick) show({ stage: lead.stage, assignedActorId: lead.assignedActorId });
      const code = errorReason(error);
      if (code === 'version_conflict' && body.contact) {
        // #89: the editor stays open with the typing; the reload shows what is saved now.
        setMessage(contactConflictText(errorDetailList(error, 'fields')));
        void record.reload();
        return undefined;
      }
      const refusal =
        body.stage === undefined ? undefined : stageMoveRefusal(code, lead.leadType, lead.stage);
      setMessage(refusal ?? describeError(error, 'save the change'));
      return undefined;
    } finally {
      setSaving(false);
    }
  }

  /** A stage that asks for details first opens the dialog; any other moves at once. */
  function changeStage(to: string) {
    if (stageGates(lead.leadType, to).length > 0) setMoveTo(to);
    else void update({ stage: to });
  }

  /** The dialog's move: it shows the refusals itself, so they are not caught here. */
  async function moveWithDetails(
    body: UpdateWorkspaceLeadRequest,
  ): Promise<UpdateWorkspaceLeadResponse> {
    if (!accessToken || !workspaceId) throw new Error('signed out');
    setMessage(undefined);
    return updateStaffLead(accessToken, workspaceId, leadId, body);
  }

  /** Reads the lead again; a failure keeps what is shown and says so. */
  async function refresh() {
    setRefreshDismissed(false);
    await record.reload();
  }

  /** The customer's request, decided: the answer is shown, then the record is read again for its documents. */
  async function decideChange(
    request: StaffChangeRequest,
    decision: 'approve' | 'reject',
    expectedVersion: number,
  ): Promise<ResolveChangeRequestResponse> {
    if (!accessToken || !workspaceId) throw new Error('signed out');
    const decide = decision === 'approve' ? approveChangeRequest : rejectChangeRequest;
    return decide(accessToken, workspaceId, leadId, request.id, expectedVersion);
  }

  async function changeDecided(request: StaffChangeRequest, result: ResolveChangeRequestResponse) {
    setDecided({ leadId, request });
    changeRecord((current) => ({
      ...current,
      lead: result.lead,
      activities: [...result.activities, ...current.activities],
      allowedMoves: result.allowedMoves,
      changeRequest: null,
    }));
    // An approval changed the lead's fields and made the held documents current.
    await refresh();
  }

  /**
   * Opens a document that came with the request in a tab of its own. The tab
   * opens inside the click (a popup blocker would refuse it later); a failure
   * is thrown with the words staff read.
   */
  async function openRequestDocument(fileId: string): Promise<void> {
    if (!accessToken || !workspaceId) throw new Error('Sign in again to open documents.');
    const tab = downloadNavigation.openTab();
    if (!tab) {
      throw new Error(
        'Your browser blocked the new tab. Allow pop-ups for this site, or download it.',
      );
    }
    try {
      const link = await createFileDownloadLink(accessToken, workspaceId, fileId, 'inline');
      tab.show(link.url);
    } catch (error) {
      tab.close();
      throw new Error(linkFailure(error));
    }
  }

  /** An inline link for a change request document's thumbnail on its card. */
  async function previewRequestDocument(fileId: string): Promise<string> {
    if (!accessToken || !workspaceId) throw new Error('signed out');
    return (await createFileDownloadLink(accessToken, workspaceId, fileId, 'inline')).url;
  }

  async function reviewed() {
    await refresh();
    onChangeRef.current?.();
  }

  /**
   * A section's save: its built-in answers, custom values and order details
   * in one change. Order edits come keyed by property and go out under their
   * stored names (`orderStorageKey`: the order's `plan` is sent as `planId`,
   * which re-freezes the plan).
   */
  async function saveProperties(edits: PropertyEdits): Promise<string | undefined> {
    if (!accessToken || !workspaceId) return 'The change was not saved. Sign in again.';
    let order: UpdateWorkspaceLeadRequest['order'];
    if (edits.order) {
      const parsed = leadOrderEditSchema.safeParse(
        Object.fromEntries(
          Object.entries(edits.order).map(([key, value]) => [orderStorageKey(key) ?? key, value]),
        ),
      );
      if (!parsed.success) return 'Check the order: a quantity and both statuses are needed.';
      order = parsed.data;
    }
    const body: UpdateWorkspaceLeadRequest = {
      ...(edits.form ? { form: edits.form } : {}),
      ...(edits.customValues ? { customValues: edits.customValues } : {}),
      ...(order ? { order } : {}),
    };
    try {
      const result = await updateStaffLead(accessToken, workspaceId, leadId, body);
      applyUpdate(result);
      const saved = result.lead.form?.payload.simNumber;
      if (edits.form && 'simNumber' in edits.form && typeof saved === 'string' && saved.trim()) {
        setSimEmail('ask');
      }
      return undefined;
    } catch (error) {
      return describeError(error, 'save the change');
    }
  }

  async function emailSimNumber() {
    if (!accessToken || !workspaceId) return;
    setSimEmail('sending');
    setSimEmailMessage(undefined);
    try {
      const result = await emailLeadCustomer(accessToken, workspaceId, leadId, {
        template: 'sim_number_ready',
      });
      addActivities([result.activity]);
      setSimEmail('sent');
    } catch (error) {
      const reason = errorReason(error);
      // What the mail lacks: its fill-ins, or the customer's address.
      const missing = errorDetailList(error, 'missing');
      setSimEmail(undefined);
      setSimEmailMessage(
        reason === 'conflict' && missing.includes('SIM number')
          ? 'Add the SIM number first.'
          : reason === 'conflict' && missing.includes('customer email')
            ? 'The customer has no email address.'
            : reason === 'conflict'
              ? 'The order needs the customer’s email address and a SIM number first.'
              : reason === 'feature_not_ready'
                ? 'Emailing customers is not set up for this site yet. Ask the owner to set up Settings → Email.'
                : describeError(error, 'send the email'),
      );
    }
  }

  /** A message written in the Mail tab; throws the words to show when it cannot go. */
  async function sendWrittenMail(mail: { subject: string; body: string }) {
    if (!accessToken || !workspaceId) throw new Error('Sign in again to send email.');
    try {
      const result = await emailLeadCustomer(accessToken, workspaceId, leadId, mail);
      addActivities([result.activity]);
    } catch (error) {
      const reason = errorReason(error);
      throw new Error(
        reason === 'conflict'
          ? 'The customer has no usable email address.'
          : reason === 'feature_not_ready'
            ? 'Emailing customers is not set up for this site yet. Ask the owner to set up Settings → Email.'
            : describeError(error, 'send the email'),
        { cause: error },
      );
    }
  }

  async function copySummary() {
    if (!record.data) return;
    setMessage(undefined);
    try {
      await navigator.clipboard.writeText(
        leadSummaryText(record.data, {
          layout,
          catalog,
          // As the record shows them: everyone who sees the customer's details sees these.
          canRevealSensitive: record.data.access.contacts,
        }),
      );
      setCopied(true);
    } catch {
      setMessage('The browser did not allow copying. Select the details and copy them instead.');
    }
  }

  async function setArchived(archived: boolean) {
    if (!accessToken || !workspaceId) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await setLeadArchived(accessToken, workspaceId, leadId, archived);
      changeRecord((current) => ({
        ...current,
        lead: result.lead,
        activities: result.activity ? [result.activity, ...current.activities] : current.activities,
      }));
    } catch (error) {
      setMessage(describeError(error, archived ? 'archive the lead' : 'restore the lead'));
    } finally {
      setSaving(false);
    }
  }

  function upsertTask(task: LeadTask) {
    changeRecord((current) => {
      const exists = current.tasks.some((entry) => entry.id === task.id);
      const nextTasks = exists
        ? current.tasks.map((entry) => (entry.id === task.id ? task : entry))
        : [task, ...current.tasks];
      const open = nextTasks.filter((entry) => isActiveTaskStatus(entry.status));
      const due = open
        .map((entry) => entry.dueAt)
        .filter((value): value is string => value !== null)
        .sort();
      return {
        ...current,
        tasks: nextTasks,
        lead: { ...current.lead, openTaskCount: open.length, nextTaskDueAt: due[0] ?? null },
      };
    });
  }

  function noteAdded(activity: LeadActivity) {
    addActivities([activity]);
    changeRecord((current) => ({
      ...current,
      lead: { ...current.lead, updatedAt: activity.createdAt },
    }));
  }

  const attention = pending
    ? []
    : leadAttention({
        lead,
        formPayload: payload,
        documents,
        tasks,
        changeRequestNo: shownRecord.changeRequest?.requestNo,
        contacts: access.contacts,
      });
  // The handful of facts staff look for first, drawn from what is recorded.
  const countdownField = leadCountdownField(lead.leadType);
  const countdownDay =
    countdownField && typeof payload[countdownField.key] === 'string'
      ? String(payload[countdownField.key])
      : undefined;
  const essentials = leadEssentials(lead.leadType, payload, catalog);
  // The order's plan, else the site's plan the form matches (as the leads table names it),
  // else the plan as the form sent it.
  const planName = planOf(lead, essentials);
  // A row may leave out a plan that only the form names.
  const planExpected = pending && expected.plan;
  const nextTask = tasks
    .filter((task) => isActiveTaskStatus(task.status) && task.dueAt !== null)
    .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))[0];
  const openTaskCount = tasks.filter((task) => isActiveTaskStatus(task.status)).length;
  const unreviewed = documents.filter((document) => document.review === null).length;
  const keyFacts: KeyFact[] = access.contacts
    ? [
        // The panel names the plan under Service details.
        ...(planName ? [{ pageOnly: true, label: 'Plan', value: planName }] : []),
        ...(countdownField && countdownDay
          ? [
              {
                icon: PlaneLandingIcon,
                label: countdownField.label,
                value: (
                  <>
                    {dayLabel(countdownDay)} <CountdownLabel day={countdownDay} />
                  </>
                ),
              },
            ]
          : []),
        ...(lead.order
          ? [{ pageOnly: true, label: 'Payment', value: words(lead.order.paymentStatus) }]
          : []),
        ...(documents.length > 0
          ? [
              {
                icon: FilesIcon,
                label: 'Documents',
                value: unreviewed > 0 ? `${String(unreviewed)} to review` : 'All reviewed',
              },
            ]
          : []),
        {
          pageOnly: true,
          label: 'Next task',
          value: nextTask?.dueAt
            ? followUpLabel(nextTask.dueAt)
            : openTaskCount > 0
              ? `${String(openTaskCount)} open, no due date`
              : 'None',
        },
        { pageOnly: true, label: 'Source', value: readableSource(lead.source) },
      ]
    : [];
  const keyFactsRow = keyFacts.length > 1 ? <KeyFacts facts={keyFacts} /> : null;
  const anchorId = (target: LeadAttentionTarget) => `lead-${lead.id}-${target}`;
  // In the panel a card may sit on another tab: open it first, then scroll
  // once that tab has rendered. Focus moves to the card for keyboard users.
  function jumpTo(target: LeadAttentionTarget) {
    if (target === 'order') setOrderJumps((count) => count + 1);
    if (inPanel)
      setPanelTab(
        target === 'documents' || (target === 'change-request' && requestOnFilesOnly)
          ? 'files'
          : target === 'tasks'
            ? 'tasks'
            : 'home',
      );
    requestAnimationFrame(() => {
      const element = document.getElementById(anchorId(target));
      if (!element) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      element.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      element.focus({ preventScroll: true });
    });
  }
  const anchored = (target: LeadAttentionTarget, node: ReactNode) =>
    node ? (
      <div id={anchorId(target)} tabIndex={-1} className="scroll-mt-16 outline-none">
        {node}
      </div>
    ) : null;

  const activeTab = !access.contacts && panelTab !== 'files' ? 'home' : panelTab;
  const headerChips = (
    <>
      <span className="rounded-md border bg-muted/50 px-2 py-0.5 font-medium text-foreground">
        {leadTypeLabel(lead.leadType)}
      </span>
      {lead.externalRef ? (
        <span className="max-w-full break-words rounded-md border px-2 py-0.5 font-mono text-[11px]">
          {lead.externalRef}
        </span>
      ) : null}
      <span>
        Received{' '}
        <time dateTime={lead.createdAt} title={dateTimeLabel(lead.createdAt)}>
          {relativeTime(lead.createdAt)}
        </time>
      </span>
    </>
  );
  const stageSelect = (
    <NativeSelect
      value={lead.stage}
      disabled={saving}
      className={inPanel ? PANEL_SELECT : 'sm:h-8 sm:w-52'}
      onChange={(event) => changeStage(event.target.value)}
    >
      {stageListed ? null : <option value={lead.stage}>{lead.stage}</option>}
      {stageChoices.map((entry) => (
        <option key={entry.key} value={entry.key}>
          {entry.label}
        </option>
      ))}
    </NativeSelect>
  );
  const assigneeSelect = (
    <NativeSelect
      value={lead.assignedActorId ?? ''}
      disabled={saving}
      className={inPanel ? PANEL_SELECT : 'sm:h-8 sm:w-52'}
      onChange={(event) => void update({ assignedActorId: event.target.value || null })}
    >
      <option value="">Unassigned</option>
      {self ? <option value={self.actorId}>{memberName(self)} (you)</option> : null}
      {members
        .filter((member) => !member.isSelf)
        .map((member) => (
          <option key={member.actorId} value={member.actorId}>
            {memberName(member)}
          </option>
        ))}
      {lead.assignedActorId &&
      !members.some((member) => member.actorId === lead.assignedActorId) ? (
        <option value={lead.assignedActorId}>Former teammate</option>
      ) : null}
    </NativeSelect>
  );
  const tags = lead.tags ?? [];
  const tagsField = (
    <div className="flex min-w-0 flex-col gap-1">
      <LeadTagsField
        tags={tags}
        known={siteTags}
        unfinished={lead.status === 'incomplete'}
        canCreate={workspace.canManageTags}
        busy={saving}
        onEdit={(edit) => void update(edit)}
      />
      <LeadCampaigns
        resource={campaign}
        accessToken={accessToken}
        workspaceId={workspaceId}
        leadId={lead.id}
      />
    </div>
  );
  const assignee = lead.assignedActorId
    ? members.find((member) => member.actorId === lead.assignedActorId)
    : undefined;
  // The panel lists Stage, Assignee and the key facts as one column of properties;
  // the page puts the controls in one quiet row under the title, label beside
  // control from `sm` and stacked in two columns on a phone.
  const workControls = inPanel ? (
    <div
      role="group"
      aria-label="Properties"
      data-slot="lead-properties"
      className="flex flex-col gap-1 rounded-xl border bg-card px-3 pt-1 pb-2"
    >
      <SectionHeading>Overview</SectionHeading>
      <div>
        {canWrite ? (
          <>
            <PropertyRow icon={CircleDotIcon} label="Stage" control>
              {stageSelect}
            </PropertyRow>
            <PropertyRow icon={UserIcon} label="Assignee" control>
              {assigneeSelect}
            </PropertyRow>
            <PropertyRow icon={TagIcon} label="Tags" control>
              {tagsField}
            </PropertyRow>
          </>
        ) : (
          <>
            <PropertyRow icon={CircleDotIcon} label="Stage">
              <StageBadge leadType={lead.leadType} stage={lead.stage} />
            </PropertyRow>
            {access.contacts ? (
              <PropertyRow icon={UserIcon} label="Assignee">
                {assignee
                  ? memberName(assignee)
                  : lead.assignedActorId
                    ? 'Former teammate'
                    : 'Unassigned'}
              </PropertyRow>
            ) : null}
            {tags.length > 0 ? (
              <PropertyRow icon={TagIcon} label="Tags">
                <span className="flex flex-wrap gap-1">
                  {tags.map((tag) => (
                    <TagChip key={tag} tag={tag} />
                  ))}
                </span>
              </PropertyRow>
            ) : null}
          </>
        )}
        {keyFacts
          .filter((fact) => !fact.pageOnly)
          .map((fact) => (
            <PropertyRow key={fact.label} icon={fact.icon ?? InfoIcon} label={fact.label}>
              {fact.value}
            </PropertyRow>
          ))}
      </div>
    </div>
  ) : canWrite ? (
    <div
      data-slot="lead-work-controls"
      className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-2"
    >
      <label className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
        <span className="text-xs font-medium text-muted-foreground">Stage</span>
        {stageSelect}
      </label>
      <label className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
        <span className="text-xs font-medium text-muted-foreground">Assignee</span>
        {assigneeSelect}
      </label>
      <div className="col-span-2 flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
        <span className="text-xs font-medium text-muted-foreground">Tags</span>
        {tagsField}
      </div>
    </div>
  ) : (
    <div data-slot="lead-work-controls">
      <StageBadge leadType={lead.leadType} stage={lead.stage} />
    </div>
  );

  const header = (
    <div
      className={cn(
        'flex flex-col',
        inPanel ? 'gap-3' : 'gap-4 rounded-xl border bg-card p-4 sm:p-5',
      )}
      data-slot="lead-record-header"
    >
      {inPanel ? null : (
        <Link
          href={`/w/${workspaceSlug}/leads?type=${lead.leadType}`}
          className="inline-flex w-fit items-center gap-1.5 rounded-sm text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        >
          <ArrowLeftIcon className="size-4" aria-hidden="true" /> {leadTypeLabel(lead.leadType)}{' '}
          leads
        </Link>
      )}
      <div className={cn('flex gap-x-4', inPanel ? 'items-start' : 'items-center')}>
        {inPanel ? (
          <div className="min-w-0 flex-1">
            <Title className="text-xl leading-7 font-semibold tracking-tight text-balance break-words">
              {leadDisplayName(lead.contact)}
            </Title>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {headerChips}
            </div>
          </div>
        ) : (
          // Name, type, reference and received time on one line; they wrap on a phone.
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
            <Title className="text-2xl font-semibold tracking-tight break-words">
              {leadDisplayName(lead.contact)}
            </Title>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {headerChips}
            </div>
          </div>
        )}
        <TooltipProvider delayDuration={200}>
          <div className="flex shrink-0 items-center gap-1">
            {access.contacts ? (
              <HeaderIconButton
                label={copied ? 'Copied' : 'Copy info'}
                icon={copied ? CheckIcon : CopyIcon}
                onClick={() => void copySummary()}
              />
            ) : null}
            {canArchive && lead.deletedAt === null ? (
              <HeaderIconButton
                label="Archive"
                icon={ArchiveIcon}
                className="hover:bg-destructive/10 hover:text-destructive"
                disabled={saving}
                onClick={() => void setArchived(true)}
              />
            ) : null}
            {canRestore && lead.deletedAt !== null ? (
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void setArchived(false)}
              >
                <RotateCcwIcon className="size-4" aria-hidden="true" /> Restore
              </Button>
            ) : null}
          </div>
        </TooltipProvider>
      </div>
      {inPanel ? null : (
        <>
          <LeadAttentionStrip items={attention} onJump={jumpTo} />
          {workControls}
          {keyFactsRow}
        </>
      )}
      {lead.deletedAt ? (
        <p
          role="status"
          className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm"
        >
          This lead is archived (since {dateTimeLabel(lead.deletedAt)}).{' '}
          {canRestore
            ? 'Restore it to work on it again.'
            : 'Ask a manager or the owner to restore it.'}
        </p>
      ) : null}
      {waitingChange ? (
        <p
          role="status"
          className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm"
        >
          Waiting in the old admin: the customer{' '}
          {changeRequestText(waitingChange, lead.leadType, catalog)}, received{' '}
          <time dateTime={waitingChange.createdAt} title={dateTimeLabel(waitingChange.createdAt)}>
            {relativeTime(waitingChange.createdAt)}
          </time>
          . Approve or reject it there until staff move to the CRM.
        </p>
      ) : null}
      {!access.contacts ? (
        <p role="status" className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
          Your role shows a lead’s stage and source, not the customer’s details, notes or tasks.
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {record.error && !refreshDismissed ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm">
          <p role="alert" className="mr-auto">
            Couldn't refresh this lead. Try again.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
            Retry
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRefreshDismissed(true)}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {emailSkipped.length > 0 ? (
        <div role="status">
          <ul
            aria-label="Emails not sent"
            className="flex flex-col gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm"
          >
            {emailSkipped.map((skipped, index) => (
              <li key={`${skipped.automation}:${index}`}>{emailSkippedText(skipped)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {moveTo ? (
        <StageMoveDialog
          lead={lead}
          to={moveTo}
          gates={stageGates(lead.leadType, moveTo)}
          canOverride={access.overrideDocuments === true}
          onMove={moveWithDetails}
          onDone={(result) => {
            applyUpdate(result);
            setMoveTo(undefined);
          }}
          onCancel={() => setMoveTo(undefined)}
        />
      ) : null}
    </div>
  );

  const contactSection = access.contacts ? (
    <RecordSection
      title="Contact & customer"
      action={
        canWrite && !editingContact ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditingContact(true)}>
            Edit
          </Button>
        ) : null
      }
    >
      {editingContact ? (
        <ContactEditor
          contact={lead.contact}
          saving={saving}
          onSave={(contact, expectedContact) => void update({ contact, expectedContact })}
          onCancel={() => setEditingContact(false)}
        />
      ) : (
        <dl>
          <RecordRow icon={MailIcon} label="Email" copy={lead.contact.email ?? undefined}>
            {lead.contact.email ? (
              <a
                className="underline-offset-2 hover:underline"
                href={`mailto:${lead.contact.email}`}
              >
                {lead.contact.email}
              </a>
            ) : (
              '—'
            )}
          </RecordRow>
          <RecordRow icon={PhoneIcon} label="Phone" copy={lead.contact.phone ?? undefined}>
            {lead.contact.phone ? (
              <a className="underline-offset-2 hover:underline" href={`tel:${lead.contact.phone}`}>
                {lead.contact.phone}
              </a>
            ) : (
              '—'
            )}
          </RecordRow>
          {essentials.dateOfBirth ? (
            <RecordRow icon={CalendarIcon} label={essentials.dateOfBirth.label}>
              {essentials.dateOfBirth.value}
            </RecordRow>
          ) : pending && expected.dateOfBirth ? (
            <RecordRow icon={CalendarIcon} label={expected.dateOfBirth}>
              <ValueSkeleton className="w-20" />
            </RecordRow>
          ) : null}
        </dl>
      )}
    </RecordSection>
  ) : null;

  const { serviceAddress } = essentials;
  const places: readonly { key: string; label: string; value?: string }[] = pending
    ? expected.places
    : essentials.places;
  const addressExpected = pending && expected.serviceAddress;
  const serviceSection =
    access.contacts &&
    (planName || planExpected || serviceAddress || addressExpected || places.length > 0) ? (
      <RecordSection title="Service details">
        <dl>
          {planName || planExpected ? (
            <RecordRow icon={PackageIcon} label="Plan">
              {planName ?? <ValueSkeleton className="w-24" />}
            </RecordRow>
          ) : null}
          {serviceAddress ? (
            <RecordRow
              icon={MapPinIcon}
              label="Service address"
              copy={serviceAddress.lines.join(', ')}
            >
              {serviceAddress.lines.map((line, index) => (
                <span
                  key={line}
                  className={cn('block', index > 0 && 'font-normal text-muted-foreground')}
                >
                  {line}
                </span>
              ))}
            </RecordRow>
          ) : addressExpected ? (
            <RecordRow icon={MapPinIcon} label="Service address">
              <ValueSkeleton className="w-40" />
              <ValueSkeleton className="w-28" />
            </RecordRow>
          ) : null}
          {places.map((place) => (
            <RecordRow
              key={place.key}
              icon={place.key === 'landingCity' ? PlaneLandingIcon : MapPinIcon}
              label={place.label}
              copy={place.key === 'landingCity' ? undefined : place.value}
            >
              {place.value ?? <ValueSkeleton className="w-20" />}
            </RecordRow>
          ))}
        </dl>
      </RecordSection>
    ) : null;

  const identitySection = (
    <IdentityCheck
      accessToken={accessToken}
      workspaceId={workspaceId}
      leadId={lead.id}
      identities={identities}
      canReveal={access.revealSensitive === true}
    />
  );

  const documentsSection = (
    <LeadDocuments
      accessToken={accessToken}
      workspaceId={workspaceId}
      documents={documents}
      canDownload={access.downloadDocuments === true}
      canReview={access.reviewDocuments === true && lead.deletedAt === null}
      onReviewed={reviewed}
      embedded={!inPanel}
    />
  );

  const relatedSection = <RelatedRequests workspaceSlug={workspaceSlug} related={related} />;

  const propertiesSection = access.contacts ? (
    <PropertySections
      leadType={lead.leadType}
      layout={layout}
      catalog={catalog}
      form={payload}
      customValues={customValues}
      order={lead.order}
      canEdit={canWrite}
      // Everyone who sees the customer's details sees these (the SIN keeps its own reveal).
      canRevealSensitive={access.contacts}
      openSignal={orderJumps}
      pending={pending}
      orderExpected={expected.order}
      onSave={saveProperties}
    />
  ) : null;

  const simEmailSection =
    access.contacts && offersSimEmail && canWrite && savedSimNumber ? (
      <Card>
        <CardContent className="flex flex-col gap-2">
          {access.emailCustomer ? (
            simEmail === 'ask' ? (
              <div
                role="group"
                aria-label="Email the customer this number?"
                className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
              >
                <span className="mr-auto">Email the customer this number?</span>
                <Button type="button" size="sm" onClick={() => void emailSimNumber()}>
                  Email the customer
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSimEmail(undefined)}
                >
                  Not now
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="mr-auto text-muted-foreground">SIM number {savedSimNumber}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={simEmail === 'sending'}
                  onClick={() => void emailSimNumber()}
                >
                  {simEmail === 'sending' ? 'Sending…' : 'Email it to the customer'}
                </Button>
                {simEmail === 'sent' ? (
                  <span role="status" className="w-full text-muted-foreground">
                    Queued: the customer gets it within a minute.
                  </span>
                ) : null}
              </div>
            )
          ) : (
            <p className="text-xs text-muted-foreground">
              Emailing the customer is not set up for this site yet.
            </p>
          )}
          {simEmailMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {simEmailMessage}
            </p>
          ) : null}
        </CardContent>
      </Card>
    ) : null;

  const sourceSection = (
    <CollapsibleSection title="Source" summary={readableSource(lead.source)}>
      <dl>
        <RecordRow icon={GlobeIcon} label="Source">
          <span title={lead.source}>{readableSource(lead.source)}</span>
        </RecordRow>
        {attribution.map(([key, value]) => (
          <RecordRow key={key} icon={TagIcon} label={ATTRIBUTION_LABELS[key] ?? key}>
            {String(value)}
          </RecordRow>
        ))}
        {lead.consentVersion ? (
          <RecordRow icon={FileCheckIcon} label="Consent">
            {lead.consentVersion}
          </RecordRow>
        ) : null}
        {access.contacts && lead.contact.countryCode ? (
          <RecordRow icon={FlagIcon} label="Country">
            <span title={lead.contact.countryCode}>{countryName(lead.contact.countryCode)}</span>
          </RecordRow>
        ) : null}
        <RecordRow icon={ClockIcon} label="Received">
          {dateTimeLabel(lead.createdAt)}
        </RecordRow>
        <RecordRow icon={HistoryIcon} label="Last activity">
          {dateTimeLabel(lead.updatedAt)}
        </RecordRow>
      </dl>
    </CollapsibleSection>
  );

  // Everything past the essentials, each closed until it is asked for.
  const dropdowns = (
    <div className={DROPDOWN_GROUP}>
      {anchored('order', propertiesSection)}
      {sourceSection}
    </div>
  );

  const tasksSection = (
    <Card>
      <CardContent>
        <LeadTasks
          workspaceId={workspaceId}
          leadId={lead.id}
          tasks={tasks}
          members={members}
          canWrite={canWrite}
          accessToken={accessToken}
          onChange={upsertTask}
        />
      </CardContent>
    </Card>
  );

  const changeRequestSection = shownRequest ? (
    <ChangeRequestCard
      // A new version (the customer replaced it, or staff reloaded) starts the card afresh.
      key={`${shownRequest.id}:${shownRequest.version}`}
      lead={lead}
      changeRequest={shownRequest}
      catalog={catalog}
      canDecide={access.decideChanges === true}
      canDownload={access.downloadDocuments === true}
      onDecide={(decision, expectedVersion) =>
        decideChange(shownRequest, decision, expectedVersion)
      }
      onDone={(result) => void changeDecided(shownRequest, result)}
      openDocument={openRequestDocument}
      previewDocument={previewRequestDocument}
      onReload={() => void refresh()}
    />
  ) : null;

  // A request that brings documents is decided from the Files tab too, where
  // staff look for an order's files; one that only sends documents lives there.
  const requestHasDocuments = (shownRequest?.documents.length ?? 0) > 0;
  const requestHasFields = shownRequest ? Object.keys(shownRequest.fields).length > 0 : false;
  const requestOnFilesOnly = requestHasDocuments && !requestHasFields;
  const waitingDocuments = shownRequest?.status === 'pending' ? shownRequest.documents.length : 0;

  const customerEmail = lead.contact.email?.trim() || undefined;
  const mailSection = (
    <Card>
      <CardContent>
        <LeadMail
          activities={activities}
          members={members}
          customerEmail={customerEmail}
          canSend={access.emailCustomer === true && canWrite && customerEmail !== undefined}
          cannotSendReason={
            !canWrite
              ? undefined
              : !access.emailCustomer
                ? 'Emailing customers is not set up for this site yet. The owner sets it up in Settings → Email.'
                : customerEmail === undefined
                  ? 'This customer has no email address. Add one to write to them.'
                  : undefined
          }
          repliesEnabled={access.emailReplies === true}
          onSend={sendWrittenMail}
        />
      </CardContent>
    </Card>
  );

  const timelineSection = (
    <Card>
      <CardContent>
        <LeadTimeline
          lead={lead}
          activities={activities}
          members={members}
          canWrite={canWrite && !inPanel}
          accessToken={accessToken}
          workspaceSlug={workspaceSlug}
          catalog={catalog}
          onNoteAdded={noteAdded}
        />
      </CardContent>
    </Card>
  );

  if (inPanel) {
    return (
      <Tabs
        value={activeTab}
        onValueChange={setPanelTab}
        // The panel is narrow: cards sit closer, with less padding and no shadow.
        className="min-w-0 [&_[data-slot=card-content]]:px-4 [&_[data-slot=card]]:gap-3 [&_[data-slot=card]]:rounded-lg [&_[data-slot=card]]:py-4 [&_[data-slot=card]]:shadow-none"
      >
        {/* Who the lead is and what can be done with it stay above the sections, as a
            record's header does in Linear, Asana and Attio; the tabs stick under it. */}
        <div className="bg-card px-4 pt-4 pb-3 sm:px-5" inert={pending}>
          {header}
        </div>
        {pending ? (
          <span role="status" aria-label="Loading the lead…" className="sr-only">
            Loading the lead…
          </span>
        ) : null}
        <TabsList
          aria-label="Lead sections"
          className="sticky top-0 z-10 min-h-10 w-full justify-start overflow-x-auto rounded-none border-b bg-card px-3"
        >
          <TabsTrigger value="home" className="gap-1.5 px-2 text-xs">
            <HouseIcon className="size-3.5" aria-hidden="true" />
            Home
          </TabsTrigger>
          {access.contacts ? (
            <>
              <TabsTrigger value="tasks" className="gap-1.5 px-2 text-xs">
                <ListTodoIcon className="size-3.5" aria-hidden="true" />
                Tasks
              </TabsTrigger>
              <TabsTrigger value="notes" className="gap-1.5 px-2 text-xs">
                <StickyNoteIcon className="size-3.5" aria-hidden="true" />
                Notes
              </TabsTrigger>
              <TabsTrigger value="mail" className="gap-1.5 px-2 text-xs">
                <MailIcon className="size-3.5" aria-hidden="true" />
                Mail
              </TabsTrigger>
            </>
          ) : null}
          <TabsTrigger value="files" className="gap-1.5 px-2 text-xs">
            <FilesIcon className="size-3.5" aria-hidden="true" />
            Files
            {access.contacts && waitingDocuments > 0 ? (
              <span
                className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-700 tabular-nums dark:text-amber-300"
                aria-label={`${String(waitingDocuments)} waiting for approval`}
              >
                {waitingDocuments}
              </span>
            ) : null}
          </TabsTrigger>
          {access.contacts ? (
            <TabsTrigger value="activity" className="gap-1.5 px-2 text-xs">
              <HistoryIcon className="size-3.5" aria-hidden="true" />
              Activity
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent
          value="home"
          hidden={activeTab !== 'home'}
          forceMount
          inert={pending}
          className="flex flex-col gap-4 p-4 sm:px-5"
        >
          <LeadAttentionStrip items={attention} onJump={jumpTo} />
          {workControls}
          {access.contacts && !requestOnFilesOnly
            ? anchored('change-request', changeRequestSection)
            : null}
          {contactSection}
          {serviceSection}
          {identitySection}
          {relatedSection}
          {simEmailSection}
          {dropdowns}
        </TabsContent>
        {pending && activeTab !== 'home' ? (
          <TabsContent value={activeTab} forceMount aria-hidden="true" className="space-y-3 p-4">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}
          </TabsContent>
        ) : null}
        {access.contacts && !pending ? (
          <>
            {visited.has('tasks') ? (
              <TabsContent value="tasks" hidden={activeTab !== 'tasks'} forceMount className="p-4">
                {anchored('tasks', tasksSection)}
              </TabsContent>
            ) : null}
            {visited.has('notes') ? (
              <TabsContent value="notes" hidden={activeTab !== 'notes'} forceMount className="p-4">
                <Card>
                  <CardContent>
                    <LeadTimeline
                      mode="notes"
                      lead={lead}
                      activities={activities}
                      members={members}
                      canWrite={canWrite}
                      accessToken={accessToken}
                      workspaceSlug={workspaceSlug}
                      catalog={catalog}
                      onNoteAdded={noteAdded}
                    />
                  </CardContent>
                </Card>
              </TabsContent>
            ) : null}
          </>
        ) : null}
        {!pending && visited.has('files') ? (
          <TabsContent
            value="files"
            hidden={activeTab !== 'files'}
            forceMount
            className="flex flex-col gap-3 p-4"
          >
            {/* The customer's uploads waiting for a decision come first, with Approve and Reject. */}
            {access.contacts && requestHasDocuments
              ? requestOnFilesOnly
                ? anchored('change-request', changeRequestSection)
                : changeRequestSection
              : null}
            {documents.length > 0 ? (
              anchored('documents', documentsSection)
            ) : access.contacts && requestHasDocuments ? null : (
              <Card>
                <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
                  <FilesIcon className="size-6 text-muted-foreground" aria-hidden="true" />
                  <h2 className="text-sm font-medium">No files yet</h2>
                  <p className="text-sm text-muted-foreground">
                    Documents uploaded for this lead will appear here.
                  </p>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        ) : null}
        {access.contacts && !pending && visited.has('mail') ? (
          <TabsContent value="mail" hidden={activeTab !== 'mail'} forceMount className="p-4">
            {mailSection}
          </TabsContent>
        ) : null}
        {access.contacts && !pending && visited.has('activity') ? (
          <TabsContent
            value="activity"
            hidden={activeTab !== 'activity'}
            forceMount
            className="p-4"
          >
            {timelineSection}
          </TabsContent>
        ) : null}
      </Tabs>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {header}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] [&_[data-slot=card]]:gap-4 [&_[data-slot=card]]:py-5">
        {/* The work gets the wide side; the details sit beside it as one divided card. */}
        {access.contacts ? (
          <div className="flex min-w-0 flex-col gap-4">
            {anchored('change-request', changeRequestSection)}
            {anchored('tasks', tasksSection)}
            {mailSection}
            {timelineSection}
          </div>
        ) : null}
        <div className={DETAILS_SIDEBAR}>
          {contactSection}
          {serviceSection}
          {identitySection}
          {anchored('documents', documentsSection)}
          {relatedSection}
          {simEmailSection}
          {dropdowns}
        </div>
      </div>
    </div>
  );
}
