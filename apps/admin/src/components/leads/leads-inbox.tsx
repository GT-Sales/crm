'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  DEFAULT_LEAD_VIEW_STATE,
  hasLeadTag,
  isValidLeadListFilter,
  leadCountdownField,
  leadExportPropertyField,
  leadPropertyOperators,
  leadTypeCatalog,
  leadTypeEntry,
  leadTypeLabel,
  type FilterableLeadProperty,
  type LeadExportFilter,
  type LeadOwnFilterKey,
  type LeadPropertyFilter,
  type LeadPropertyOperator,
  type LeadStageDefinition,
  type LeadTableColumn,
  type SavedView,
  type SavedViewState,
  type LeadAccess,
  type LeadBoardResponse,
  type LeadListItem,
} from '@gt-sales/contracts';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NativeSelect,
  Popover,
  PopoverTrigger,
  Skeleton,
  Switch,
} from '@gt-sales/ui';
import { TableSkeleton } from '../crm/loading-skeleton';
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  BellRingIcon,
  Columns3Icon,
  DownloadIcon,
  ExternalLinkIcon,
  FilterIcon,
  KanbanSquareIcon,
  ListPlusIcon,
  RotateCcwIcon,
  Rows3Icon,
  SearchIcon,
  SquareStackIcon,
  TableIcon,
  TagIcon,
  XIcon,
} from 'lucide-react';
import {
  getLeadsSummary,
  prefetchStaffLead,
  setLeadArchived,
  updateStaffLead,
} from '../../lib/api';
import { todayDay } from '../../lib/dates';
import { replaceAddress } from '../../lib/shallow-url';
import { memberName } from '../../lib/people';
import { describeError } from '../../lib/error-text';
import { keptKey, keptLeadSummaries } from '../../lib/kept-screens';
import { useResource } from '../../lib/use-resource';
import { MenuItem, MenuPanel } from '../crm/menu';
import { SidePanel } from '../crm/side-panel';
import { dollarsToCents } from '../properties/property-value';
import { usePropertyModel } from '../properties/use-property-model';
import {
  filterQueryForLeadType,
  inboxSearch,
  legacySearchParam,
  type InboxQuery,
} from './inbox-query';
import { useInboxViews } from './use-inbox-views';
import { useInboxQuery } from './use-inbox-query';
import {
  localDayStart,
  offeredProperties,
  offeredSources,
  propertyFilterParts,
  propertyOperatorLabel,
  sortedByLabel,
} from './lead-fields';
import { LeadImportDialog } from './lead-import-dialog';
import { LeadExportDialog } from './lead-export-dialog';
import { LeadPanelRecord, type ListedLead } from './lead-record';
import { SegmentedControl } from '../affect/segmented-control-clean';
import { LeadStepButtons, leadSteps, type LeadListing, type LeadStep } from './lead-steps';
import { LeadsBoard } from './leads-board';
import { LeadsTable, NO_LEAD_SELECTION, type LeadSelection } from './leads-table';
import { SavedViewSwitcher } from './saved-view-switcher';
import { useLeadWorkspace } from './use-lead-workspace';
import { LEAD_WORK_SAVED } from '../../lib/lead-work-events';
import { toast, toastPromise } from '../../lib/toast';
import {
  BOARD_CARD_FIELDS,
  TABLE_COLUMNS,
  TABLE_DENSITIES,
  TABLE_DENSITY_KEY,
  useStoredChoice,
  useStoredList,
  type TableDensity,
} from './view-preferences';
import {
  allLeadsQuery,
  appliedViewState,
  inboxQueryToViewState,
  isViewDirty,
  viewStateToInboxQuery,
} from './view-state';
import {
  ActiveFilterChip,
  CheckRow,
  MenuSection,
  PropertyColumnList,
  Count,
  TOOLBAR_BUTTON,
  TOOLBAR_ICON,
  TOOLBAR_LABEL,
  TabButton,
  assigneeFilterWords,
  defaultDraftMultiFor,
  defaultDraftValueFor,
  optionLabel,
} from './inbox-controls';
import { TagPicker, useSiteTags } from './lead-tags';
import {
  SORT_FIELDS,
  keepUnreadProperties,
  splitSort,
  takeLegacyHiddenColumns,
  openingTableColumns,
  rememberTableColumns,
  siteTableDefaults,
  type TableColumnChoice,
} from './inbox-url';

const SEARCH_DELAY_MS = 300;

/** The filter list's keys for the lead's own fields; no property has them. */
const STAGE_FIELD = 'stage';
const ASSIGNEE_FIELD = 'assignee';
const SOURCE_FIELD = 'source' satisfies LeadOwnFilterKey;
const TAG_FIELD = 'tag' satisfies LeadOwnFilterKey;
const RECEIVED_FIELD = 'createdAt' satisfies LeadOwnFilterKey;

/** How each of the lead's own fields is matched; a property by its kind's operators. */
function filterOperators(field: FilterableLeadProperty): readonly LeadPropertyOperator[] {
  switch (field.key) {
    case STAGE_FIELD:
    case ASSIGNEE_FIELD:
      return ['eq'];
    case SOURCE_FIELD:
      return ['eq', 'in'];
    case TAG_FIELD:
      return ['in'];
    case RECEIVED_FIELD:
      return ['gte', 'lte', 'eq'];
    default:
      return leadPropertyOperators(field.kind);
  }
}

/** The stages of these lead types in catalogue order, each key once. */
function stagesOf(leadTypes: readonly string[]): LeadStageDefinition[] {
  const byKey = new Map<string, LeadStageDefinition>();
  for (const leadType of leadTypes) {
    for (const stage of leadTypeEntry(leadType)?.stages ?? []) {
      if (!byKey.has(stage.key)) byKey.set(stage.key, stage);
    }
  }
  return [...byKey.values()];
}

/** The same columns, in any order. */
function sameColumnSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key) => b.includes(key));
}

const countFormat = new Intl.NumberFormat('en-CA');
/** The most leads one bulk change (archive, restore, tag) covers. */
const BULK_MAX = 100;

/**
 * Reads the inbox's lead counts. Only the first read runs the top loading bar:
 * the counts are read again when a lead is opened, which nobody waits for.
 */
function countedLeads(accessToken: string, workspaceId: string, dueBy: string) {
  let asked = false;
  return () => {
    const quiet = asked;
    asked = true;
    return getLeadsSummary(
      accessToken,
      workspaceId,
      { dueBy, usedProperties: '1' },
      ...(quiet ? [{ quiet }] : []),
    );
  };
}

/**
 * The leads inbox: a tab per lead type, the archive, and a toolbar for search,
 * filters and saved views. A table or (for one lead type) a board follows.
 * The URL holds the view and filters. Search text stays in page state (#83).
 */
/** The most property columns a list may ask the backend for. */
const MAX_PROPERTY_COLUMNS = 6;

/** Each site's one lead type (or none), as last seen this session: see `soleType`. */
const soleTypeBySite = new Map<string, string | undefined>();

export function LeadsInbox({ workspaceSlug }: { workspaceSlug: string }) {
  const pathname = usePathname();
  const workspace = useLeadWorkspace(workspaceSlug);
  const { workspaceId, accessToken, members } = workspace;
  const properties = usePropertyModel(workspaceId);
  const catalog = properties.catalog;
  const { query, urlKey, catalogSettled, waitingForCatalog, setSearchTerm } =
    useInboxQuery(properties);

  // Follow-ups count as due by the viewer's own today.
  const today = todayDay();
  const loadSummary = useMemo(
    () => (accessToken && workspaceId ? countedLeads(accessToken, workspaceId, today) : undefined),
    [accessToken, workspaceId, today],
  );
  const summary = useResource(loadSummary, undefined, {
    store: keptLeadSummaries,
    key: keptKey(workspaceId, 'inbox', today),
  });
  const types = summary.data?.types ?? [];
  const tabTypes = [...types].sort(
    (a, b) => Number(b.leadType === 'sim_order') - Number(a.leadType === 'sim_order'),
  );
  // A site that holds one lead type opens on that type's tab: an "All leads"
  // tab beside it would only repeat the same list, without the board.
  const knownSoleType = summary.data && tabTypes.length === 1 ? tabTypes[0]?.leadType : undefined;
  useEffect(() => {
    if (summary.data) soleTypeBySite.set(workspaceSlug, knownSoleType);
  }, [summary.data, knownSoleType, workspaceSlug]);
  // On a later visit the answer from the last one stands in until the summary
  // is back, so the type's list starts loading at once.
  const soleType = summary.data ? knownSoleType : soleTypeBySite.get(workspaceSlug);
  // Until the site's lead types are known, a bare `/leads` cannot tell whether
  // it will open on "All leads" or on the site's one type. Loading "All leads"
  // first and then the type showed two lists in a row, so it waits.
  const decidingType =
    !query.type &&
    !query.archived &&
    !query.view &&
    !summary.error &&
    (!summary.data || soleType !== undefined);
  const access = summary.data?.access;
  const canUseProperties = access?.contacts === true && !query.archived;
  const totalActive = types.reduce((sum, entry) => sum + entry.total, 0);
  const followUpsDue = types
    .filter((entry) => !query.type || entry.leadType === query.type)
    .reduce((sum, entry) => sum + (entry.followUpsDue ?? 0), 0);

  // Every change merges into the filters as they are when it lands, not as
  // they were when it was scheduled: the delayed search below must not undo a
  // tab clicked while it waited.
  const latestQuery = useRef(query);
  const latestUrl = useRef(urlKey);
  useEffect(() => {
    latestQuery.current = query;
    latestUrl.current = urlKey;
  }, [query, urlKey]);
  // The site's catalogue could not be read and there is no earlier copy:
  // only the built-in properties are understood.
  const catalogFailed = properties.error !== undefined && properties.model === undefined;
  const { savedViews, views, viewsRef, saveView, saveViewAs, renameView, removeView } =
    useInboxViews(accessToken, workspaceId, latestQuery, update);

  function openQuery(next: InboxQuery, search: string) {
    latestQuery.current = next;
    latestUrl.current = search.slice(1);
    replaceAddress(`${pathname}${search}`);
  }
  function update(patch: Partial<InboxQuery>) {
    const base = latestQuery.current;
    const known = viewsRef.current;
    // A view id the list does not have is let go once the user changes something.
    const view =
      'view' in patch
        ? patch.view
        : known && base.view && !known.some((entry) => entry.id === base.view)
          ? undefined
          : base.view;
    const next: InboxQuery = { ...base, page: 1, ...patch, view };
    if ('q' in patch) setSearchTerm(patch.q);
    openQuery(
      next,
      catalogFailed && !next.archived
        ? keepUnreadProperties(inboxSearch(next), latestUrl.current, patch)
        : inboxSearch(next),
    );
  }
  // The toolbar's Archived button: the archived list, and back again.
  function toggleArchived() {
    if (latestQuery.current.archived) {
      update({ archived: false });
      return;
    }
    update({
      archived: true,
      lead: undefined,
      type: undefined,
      stage: undefined,
      due: false,
      where: undefined,
      sort: undefined,
      columns: undefined,
      layout: 'table',
    });
  }
  // Previous and Next in the panel follow the list on screen; a step onto
  // another page of the table opens its lead once that page is here.
  const [listing, setListing] = useState<LeadListing>();
  // The rows on screen, which the panel opens with while it reads the whole lead.
  const [listed, setListed] = useState<ReadonlyMap<string, ListedLead>>(() => new Map());
  const pendingStep = useRef<Extract<LeadStep, { kind: 'page' }> | undefined>(undefined);
  function openStep(step: LeadStep) {
    if (step.kind === 'lead') {
      setPanelLead(step.leadId);
      return;
    }
    pendingStep.current = step;
    update({ page: step.page });
  }
  /** Opens a lead in the side panel (`?lead=`), or closes it, leaving the list as it is. */
  function setPanelLead(lead: string | undefined) {
    pendingStep.current = undefined;
    const next: InboxQuery = { ...latestQuery.current, lead };
    openQuery(
      next,
      catalogFailed && !next.archived
        ? keepUnreadProperties(inboxSearch(next), latestUrl.current, {})
        : inboxSearch(next),
    );
  }
  // A lead clicked again while its panel slides out: the address already names it.
  const [openRequest, setOpenRequest] = useState(0);
  function openPanelLead(lead: string) {
    if (lead === latestQuery.current.lead) setOpenRequest((request) => request + 1);
    setPanelLead(lead);
  }
  /** Reads the lead the pointer rests on, so the panel opens filled in. */
  function prefetchPanelLead(lead: string) {
    if (accessToken && workspaceId && lead !== latestQuery.current.lead) {
      prefetchStaffLead(accessToken, workspaceId, lead);
    }
  }
  const closedLead = useRef<string | undefined>(undefined);
  const [listVersion, setListVersion] = useState(0);
  const { reload: reloadSummary } = summary;
  const refreshInbox = useCallback(() => {
    setListVersion((version) => version + 1);
    void reloadSummary();
  }, [reloadSummary]);

  // Opening a new lead takes its badge off the row and changes the counts; the
  // list itself is as it was, so it is not read again.
  const [openedLead, setOpenedLead] = useState<string>();
  const leadOpened = useCallback(
    (lead: string) => {
      setOpenedLead(lead);
      void reloadSummary();
    },
    [reloadSummary],
  );

  useEffect(() => {
    const saved = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.workspaceId === workspaceId) {
        refreshInbox();
      }
    };
    window.addEventListener(LEAD_WORK_SAVED, saved);
    return () => window.removeEventListener(LEAD_WORK_SAVED, saved);
  }, [workspaceId, refreshInbox]);

  function closePanel(record: string | undefined) {
    // Another lead was clicked while this one slid out, and is about to show.
    if (record !== latestQuery.current.lead) return;
    closedLead.current = record;
    setPanelLead(undefined);
  }
  const restorePanelFocus = useCallback(() => {
    const id = closedLead.current;
    if (latestQuery.current.lead || !id) return;
    // `?lead=` only ever holds a uuid, so it is safe in a selector as it is.
    const link = document.querySelector<HTMLElement>(`a[data-lead-id="${id}"]`);
    if (link) {
      closedLead.current = undefined;
      link.focus();
    }
  }, []);
  useEffect(() => {
    restorePanelFocus();
  }, [query.lead, restorePanelFocus]);

  /** What a switch to `nextType` keeps of the property filters, sort and columns. */
  function propertiesFor(nextType: string | undefined) {
    // Without the site's catalogue nothing can be judged; leave them as they are.
    if (catalogFailed) return {};
    const current = latestQuery.current;
    // A tab without the chosen columns (the archive, a type that lacks them)
    // must not lose them for the next one. A saved view keeps its own.
    const columns =
      current.columns ??
      (workspaceId && catalogSettled && !current.view
        ? openingTableColumns(workspaceId, workspaceSlug).columns
        : undefined);
    return filterQueryForLeadType({ ...current, columns }, nextType, catalog);
  }

  // An address that names no columns gets the viewer's last choice, else the
  // site's default. Three old addresses are rewritten in the same change, so
  // none undoes another: hidden table columns an older build kept in this
  // browser move into the URL (`?hide=`) and the viewer's choice; links from
  // before Archive replaced Trash said `?trash=1`, which opens the archive
  // and is rewritten to `?archived=1`; and links from before #83 carried the
  // search (`?q=`), which is taken out of the address.
  const migratedFor = useRef<string | undefined>(undefined);
  const rewrittenUrl = useRef<string | undefined>(undefined);
  useEffect(() => {
    const params = new URLSearchParams(urlKey);
    let changed = false;
    // Once per site: the URL it reads is the one the inbox opened on.
    if (workspaceId && migratedFor.current !== workspaceId) {
      migratedFor.current = workspaceId;
      const legacyHide = takeLegacyHiddenColumns(workspaceId);
      const opening = openingTableColumns(workspaceId, workspaceSlug);
      const hide = legacyHide ?? opening.hide;
      if (legacyHide) rememberTableColumns(workspaceId, { ...opening, hide: legacyHide });
      // A saved view's address says all it hides and adds, even when that is nothing.
      if (!latestQuery.current.view && hide.length > 0 && !params.has('hide')) {
        params.set('hide', hide.join(','));
        latestQuery.current = { ...latestQuery.current, hide };
        changed = true;
      }
    }
    let archivedFirst = false;
    if (params.has('trash') && rewrittenUrl.current !== urlKey) {
      rewrittenUrl.current = urlKey;
      archivedFirst = params.get('trash') === '1' || params.get('archived') === '1';
      params.delete('trash');
      params.delete('archived');
      changed = true;
    }
    // A link from before #83 carried the search (`?q=`): it is page state
    // now (taken above, or here when the link arrives while the inbox is
    // open), and the address is rewritten without it.
    if (params.has('q')) {
      const legacy = legacySearchParam(params);
      if (legacy !== undefined) setSearchTerm(legacy);
      params.delete('q');
      changed = true;
    }
    if (!changed) return;
    const rest = params.toString();
    const search = archivedFirst ? `?archived=1${rest ? `&${rest}` : ''}` : rest ? `?${rest}` : '';
    latestUrl.current = search.slice(1);
    replaceAddress(`${pathname}${search}`);
  }, [urlKey, workspaceId, workspaceSlug, pathname, setSearchTerm]);

  // The property columns wait for the site's catalogue: the backend refuses a
  // list that asks for one the site has hidden (City on a site without it).
  const [columnsOpenedFor, setColumnsOpenedFor] = useState<string>();
  const namesColumns = /(^|&)(cols|columns)=/.test(urlKey);
  const openingColumns =
    workspaceId &&
    columnsOpenedFor !== workspaceId &&
    !namesColumns &&
    !query.view &&
    !query.archived &&
    query.layout === 'table'
      ? openingTableColumns(workspaceId, workspaceSlug).columns
      : [];
  const columnsPending = openingColumns.length > 0 && !catalogSettled;
  useEffect(() => {
    if (!workspaceId || !catalogSettled || columnsOpenedFor === workspaceId) return;
    setColumnsOpenedFor(workspaceId);
    if (catalogFailed || openingColumns.length === 0) return;
    const current = latestQuery.current;
    const { columns } = filterQueryForLeadType(
      { ...current, columns: openingColumns },
      current.type,
      catalog,
    );
    if (!columns) return;
    const next = { ...current, columns };
    openQuery(next, inboxSearch(next));
    // Runs once per site, when its catalogue is here; the rest is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, catalogSettled, columnsOpenedFor]);

  // The search box answers as staff type, without a request per keystroke.
  // Always on screen: the most used control should not hide behind an icon.
  const [searchText, setSearchText] = useState(query.q ?? '');
  useEffect(() => {
    setSearchText(query.q ?? '');
  }, [query.q]);
  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === (query.q ?? '')) return;
    const timer = setTimeout(
      () => update({ q: trimmed === '' ? undefined : trimmed.slice(0, 100) }),
      SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
    // `update` reads the latest filters through the ref; the text and the
    // current search are what should restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText, query.q]);

  useEffect(() => {
    // A saved view or the archive keeps the address it was opened with.
    if (!soleType || query.type || query.archived || query.view || !catalogSettled) return;
    update({ type: soleType, ...propertiesFor(soleType) });
    // `update` and `propertiesFor` read the latest query through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soleType, query.type, query.archived, query.view, catalogSettled]);

  // A saved view as the inbox would open it: before the site's catalogue is
  // here nothing can be judged, so the state goes in as saved.
  const catalogReady = catalogSettled && !catalogFailed;
  function openedState(view: SavedView) {
    return catalogReady ? appliedViewState(view.state, catalog) : view.state;
  }
  /** The site's default table as a view, with the columns `leadType` has. */
  function siteDefaultState(leadType?: string): SavedViewState {
    const { hide, columns } = siteTableDefaults(workspaceSlug);
    const allowed = new Set(catalog.filterable(leadType).map((entry) => entry.key));
    return {
      ...DEFAULT_LEAD_VIEW_STATE,
      hiddenColumns: [...hide],
      columns: columns.filter((key) => allowed.has(key)),
    };
  }
  function selectView(viewId: string | undefined) {
    const target = viewId ? viewsRef.current?.find((entry) => entry.id === viewId) : undefined;
    if (viewId && !target) return;
    // The search is not part of a view.
    setSearchText('');
    const next: InboxQuery = {
      ...(target
        ? viewStateToInboxQuery(openedState(target), target.id)
        : allLeadsQuery(siteDefaultState())),
      // The lead open in the side panel stays open.
      lead: latestQuery.current.lead,
    };
    openQuery(next, inboxSearch(next));
  }
  const activeView = views.find((entry) => entry.id === query.view);
  const viewsPending = query.view !== undefined && savedViews.data === undefined;
  const dirty =
    catalogReady &&
    !viewsPending &&
    isViewDirty(
      activeView ? appliedViewState(activeView.state, catalog) : siteDefaultState(query.type),
      inboxQueryToViewState(query),
    );

  const summaryTypes = summary.data?.types;
  const siteProperties = useMemo(
    () => sortedByLabel(catalog.filterable(query.type)),
    [catalog, query.type],
  );
  const availableProperties = useMemo(
    () => offeredProperties(catalog, query.type, summaryTypes),
    [catalog, query.type, summaryTypes],
  );
  // "All leads" offers every stage of the site's types, a shared one (New) once.
  const stages = stagesOf(
    query.type ? [query.type] : query.archived ? [] : tabTypes.map((entry) => entry.leadType),
  );
  const sources = offeredSources(query.type, summaryTypes);
  const siteTags = useSiteTags(
    accessToken,
    canUseProperties ? workspaceId : undefined,
    listVersion,
  );
  // Stage, assignee, source, tags and the received date are the lead's own, not form
  // properties: staff look for them in the same list. Stage and assignee set
  // the same filter as the menu's own controls.
  const filterFields: FilterableLeadProperty[] = sortedByLabel([
    ...availableProperties,
    ...(query.layout === 'table' && stages.length > 0
      ? [
          {
            key: STAGE_FIELD,
            label: 'Stage',
            kind: 'choice' as const,
            options: stages.map((entry) => ({ value: entry.key, label: entry.label })),
          },
        ]
      : []),
    ...(sources.size > 0
      ? [
          {
            key: SOURCE_FIELD,
            label: 'Source',
            kind: 'choice' as const,
            options: sortedByLabel(
              [...sources.keys()].map((name) => ({ value: name, label: name })),
            ),
          },
        ]
      : []),
    ...(siteTags.length > 0
      ? [
          {
            key: TAG_FIELD,
            label: 'Tag',
            kind: 'choice' as const,
            options: siteTags.map(({ tag }) => ({ value: tag, label: tag })),
          },
        ]
      : []),
    { key: RECEIVED_FIELD, label: 'Received date', kind: 'date' as const },
    {
      key: ASSIGNEE_FIELD,
      label: 'Assignee',
      kind: 'choice' as const,
      options: [
        { value: 'me', label: 'Assigned to me' },
        { value: 'none', label: 'Unassigned' },
        ...members
          .filter((member) => !member.isSelf)
          .map((member) => ({ value: member.actorId, label: memberName(member) })),
      ],
    },
  ]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>(filterFields[0]?.key ?? '');
  const selectedProperty =
    filterFields.find((entry) => entry.key === selectedKey) ?? filterFields[0];
  const operators = selectedProperty ? filterOperators(selectedProperty) : [];
  const [selectedOp, setSelectedOp] = useState<LeadPropertyOperator>(operators[0] ?? 'eq');
  const [draftValue, setDraftValue] = useState<string>(() =>
    defaultDraftValueFor(selectedProperty),
  );
  const [draftMulti, setDraftMulti] = useState<string[]>([]);

  useEffect(() => {
    const nextProp = filterFields.find((entry) => entry.key === selectedKey) ?? filterFields[0];
    if (!nextProp) return;
    if (nextProp.key !== selectedKey) setSelectedKey(nextProp.key);
    const nextOps = filterOperators(nextProp);
    if (!nextOps.includes(selectedOp)) setSelectedOp(nextOps[0] ?? 'eq');
    setDraftValue(defaultDraftValueFor(nextProp));
    setDraftMulti(defaultDraftMultiFor(nextProp));
    // Reset draft controls when the active lead type changes, or when the
    // property they were for is no longer offered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.type, selectedProperty?.key]);

  function onSelectProperty(nextKey: string) {
    setSelectedKey(nextKey);
    const nextProp = filterFields.find((entry) => entry.key === nextKey);
    if (!nextProp) return;
    const nextOps = filterOperators(nextProp);
    setSelectedOp(nextOps[0] ?? 'eq');
    setDraftValue(defaultDraftValueFor(nextProp));
    setDraftMulti(defaultDraftMultiFor(nextProp));
  }

  function onSubmitFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProperty) return;
    if (selectedProperty.key === STAGE_FIELD || selectedProperty.key === ASSIGNEE_FIELD) {
      if (!draftValue) return;
      update(
        selectedProperty.key === STAGE_FIELD ? { stage: draftValue } : { assignee: draftValue },
      );
      setFilterOpen(false);
      return;
    }
    let candidate: LeadPropertyFilter;
    if (selectedProperty.key === SOURCE_FIELD) {
      const names = selectedOp === 'in' ? draftMulti : [draftValue];
      candidate = {
        key: SOURCE_FIELD,
        op: 'in',
        value: names.flatMap((name) => sources.get(name) ?? []),
      };
    } else if (selectedProperty.key === RECEIVED_FIELD) {
      const start = localDayStart(draftValue);
      if (!start) return;
      candidate = { key: RECEIVED_FIELD, op: selectedOp, value: start };
    } else if (selectedOp === 'empty' || selectedOp === 'notEmpty') {
      candidate = { key: selectedProperty.key, op: selectedOp };
    } else if (selectedProperty.kind === 'yesNo') {
      candidate = { key: selectedProperty.key, op: selectedOp, value: draftValue !== 'false' };
    } else if (selectedProperty.kind === 'count') {
      const parsedCount = Number.parseInt(draftValue, 10);
      if (!Number.isInteger(parsedCount)) return;
      candidate = { key: selectedProperty.key, op: selectedOp, value: parsedCount };
    } else if (selectedProperty.kind === 'number') {
      const parsedNumber = Number(draftValue.trim());
      if (draftValue.trim() === '' || !Number.isFinite(parsedNumber)) return;
      candidate = { key: selectedProperty.key, op: selectedOp, value: parsedNumber };
    } else if (selectedProperty.kind === 'money') {
      // Typed in dollars, compared in cents.
      const cents = dollarsToCents(draftValue);
      if (cents === undefined) return;
      candidate = { key: selectedProperty.key, op: selectedOp, value: cents };
    } else if (selectedProperty.kind === 'dateTime') {
      const iso =
        draftValue.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(draftValue)
          ? draftValue
          : Number.isNaN(Date.parse(draftValue))
            ? ''
            : new Date(draftValue).toISOString();
      candidate = { key: selectedProperty.key, op: selectedOp, value: iso };
    } else if (selectedProperty.kind === 'choice' && selectedOp === 'in') {
      const values =
        selectedProperty.options && selectedProperty.options.length > 0
          ? draftMulti
          : draftValue
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean);
      candidate = { key: selectedProperty.key, op: 'in', value: values };
    } else {
      candidate = { key: selectedProperty.key, op: selectedOp, value: draftValue.trim() };
    }
    if (!isValidLeadListFilter(candidate, query.type, catalog)) return;
    const current = latestQuery.current.where ?? [];
    if (current.length >= 10) return;
    const next = [...current, candidate];
    // The backend reads `where` as a JSON string of at most 2000 characters.
    if (JSON.stringify(next).length > 2000) return;
    update({ where: next });
    setFilterOpen(false);
  }

  const pickedTags = (query.where ?? []).filter((filter) => filter.key === TAG_FIELD);
  const pickedTag =
    pickedTags.length === 1 &&
    Array.isArray(pickedTags[0]?.value) &&
    pickedTags[0].value.length === 1
      ? pickedTags[0].value[0]
      : undefined;
  /** The Tag row of the menu: one tag, in place of any chosen before. */
  function filterByTag(tag: string) {
    const rest = (latestQuery.current.where ?? []).filter((filter) => filter.key !== TAG_FIELD);
    const next: LeadPropertyFilter[] = tag
      ? [...rest, { key: TAG_FIELD, op: 'in', value: [tag] }]
      : rest;
    if (next.length > 10 || JSON.stringify(next).length > 2000) return;
    update({ where: next.length > 0 ? next : undefined });
  }

  function removePropertyFilter(index: number) {
    const current = latestQuery.current.where ?? [];
    const next = current.filter((_, idx) => idx !== index);
    update({ where: next.length > 0 ? next : undefined });
  }

  function clearAllFilters() {
    setSearchText('');
    update({
      where: undefined,
      importBatchId: undefined,
      stage: undefined,
      assignee: undefined,
      q: undefined,
    });
  }

  /** Keeps a change to the columns for the next visit; one made on a saved view is that view's. */
  function rememberColumns(change: (choice: TableColumnChoice) => TableColumnChoice) {
    if (!workspaceId || latestQuery.current.view) return;
    rememberTableColumns(workspaceId, change(openingTableColumns(workspaceId, workspaceSlug)));
  }

  function togglePropertyColumn(key: string) {
    const current = latestQuery.current.columns ?? [];
    const next = current.includes(key)
      ? current.filter((item) => item !== key)
      : current.length < MAX_PROPERTY_COLUMNS
        ? [...current, key]
        : current;
    rememberColumns((choice) => ({
      ...choice,
      columns: next.includes(key)
        ? [...choice.columns.filter((item) => item !== key), key].slice(-MAX_PROPERTY_COLUMNS)
        : choice.columns.filter((item) => item !== key),
    }));
    update({ columns: next.length > 0 ? next : undefined });
  }

  function toggleTableColumn(key: LeadTableColumn) {
    const current = latestQuery.current.hide;
    const hide = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
    rememberColumns((choice) => ({ ...choice, hide }));
    update({ hide });
  }

  const boardType = query.type ?? tabTypes[0]?.leadType;
  const activeBoardType = query.type ?? boardType ?? '';

  const [boardOrder, setBoardOrder] = useStoredList(
    `gt-board-order:${workspaceId ?? ''}:${activeBoardType}`,
  );
  const [boardCollapsed, setBoardCollapsed] = useStoredList(
    `gt-board-collapsed:${workspaceId ?? ''}:${activeBoardType}`,
  );
  const [boardHidden, setBoardHidden] = useStoredList(
    `gt-board-hidden:${workspaceId ?? ''}:${activeBoardType}`,
  );
  const [boardHiddenFields, setBoardHiddenFields] = useStoredList(
    `gt-board-fields:${workspaceId ?? ''}:${activeBoardType}`,
  );

  const [density, setDensity] = useStoredChoice<TableDensity>(
    TABLE_DENSITY_KEY,
    TABLE_DENSITIES,
    'comfortable',
  );

  function toggleListEntry(current: string[], save: (next: string[]) => void, key: string) {
    save(current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  const onBoard = query.layout === 'board' && query.type !== undefined;
  const selectedColumns = useMemo(() => query.columns ?? [], [query.columns]);
  const activeWhere = query.where ?? [];
  const needsFilterValue = selectedOp !== 'empty' && selectedOp !== 'notEmpty';
  const canSort = canUseProperties && !onBoard;
  const sort = splitSort(query.sort);
  /** The offered properties plus any the open view already uses, so it can still be changed or cleared. */
  const offeredWith = (inUse: readonly (string | undefined)[]) =>
    siteProperties.filter(
      (prop) =>
        inUse.includes(prop.key) || availableProperties.some((entry) => entry.key === prop.key),
    );
  const sortFields = [
    ...SORT_FIELDS,
    ...offeredWith([sort.field?.replace(/^prop\./, '')]).map((prop) => ({
      field: `prop.${prop.key}`,
      label: prop.label,
      first: 'asc' as const,
    })),
  ];

  function chooseSortField(field: string, first: 'asc' | 'desc') {
    update({ sort: `${field}:${sort.field === field ? (sort.direction ?? first) : first}` });
  }

  const filterCount =
    activeWhere.length +
    Number(Boolean(query.importBatchId)) +
    Number(Boolean(query.stage)) +
    Number(Boolean(query.assignee)) +
    Number(Boolean(query.due));
  /**
   * Every filter that narrows the list, one chip each under the toolbar, in the
   * Filters menu's own words; removing one changes the query as unticking it
   * in the menu does. The search text and the type tabs show themselves.
   */
  const appliedFilters: { key: string; label: string; value: string; remove(): void }[] = [
    ...(query.importBatchId
      ? [
          {
            key: 'importBatch',
            label: 'Import',
            value: query.importBatchId.slice(0, 8),
            remove: () => update({ importBatchId: undefined }),
          },
        ]
      : []),
    ...(query.stage && !onBoard
      ? [
          {
            key: 'stage',
            label: 'Stage',
            value: stages.find((entry) => entry.key === query.stage)?.label ?? query.stage,
            remove: () => update({ stage: undefined }),
          },
        ]
      : []),
    ...(query.assignee
      ? [
          {
            key: 'assignee',
            label: 'Assignee',
            value: assigneeFilterWords(query.assignee, members),
            remove: () => update({ assignee: undefined }),
          },
        ]
      : []),
    ...(query.due && !query.archived
      ? [
          {
            key: 'due',
            label: 'Follow-ups',
            value: 'Due',
            remove: () => update({ due: false }),
          },
        ]
      : []),
    ...(canUseProperties
      ? activeWhere.map((filter, index) => {
          const { label, condition } = propertyFilterParts(query.type, filter, catalog);
          return {
            key: `${filter.key}-${filter.op}-${index}`,
            label,
            value: condition,
            remove: () => removePropertyFilter(index),
          };
        })
      : []),
  ];
  const filtersLabel =
    appliedFilters.length > 0 ? `Filters, ${appliedFilters.length} applied` : 'Filters';
  function clearAppliedFilters() {
    update({
      importBatchId: undefined,
      where: undefined,
      stage: undefined,
      assignee: undefined,
      due: false,
    });
  }
  const defaultTable = siteDefaultState(query.type);
  const viewChanged =
    query.layout === 'board' ||
    Boolean(query.sort) ||
    !sameColumnSet(query.hide, defaultTable.hiddenColumns) ||
    (!query.archived && !sameColumnSet(selectedColumns, defaultTable.columns));

  const filterMenu = (
    <Popover open={filterOpen} onOpenChange={setFilterOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={filtersLabel}
          title={filtersLabel}
          className={TOOLBAR_BUTTON}
        >
          <FilterIcon aria-hidden="true" className={TOOLBAR_ICON} />
          <span aria-hidden="true" className={TOOLBAR_LABEL}>
            Filter
          </span>
          {appliedFilters.length > 0 ? (
            <span
              aria-hidden="true"
              data-slot="filter-count"
              className="absolute -top-1.5 -right-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums ring-2 ring-background"
            >
              {appliedFilters.length}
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
          {filterCount > 0 ? (
            <button
              type="button"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={clearAppliedFilters}
            >
              Reset filters
            </button>
          ) : null}
        </div>
        {query.layout === 'table' && stages.length > 0 ? (
          <label className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 text-xs font-medium">
            <span className="text-muted-foreground">Stage</span>
            <NativeSelect
              value={query.stage ?? ''}
              onChange={(event) => update({ stage: event.target.value || undefined })}
            >
              <option value="">All stages</option>
              {stages.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}
        <label className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 text-xs font-medium">
          <span className="text-muted-foreground">Assignee</span>
          <NativeSelect
            value={query.assignee ?? ''}
            onChange={(event) => update({ assignee: event.target.value || undefined })}
          >
            <option value="">Anyone</option>
            <option value="me">Assigned to me</option>
            <option value="none">Unassigned</option>
            {members
              .filter((member) => !member.isSelf)
              .map((member) => (
                <option key={member.actorId} value={member.actorId}>
                  {memberName(member)}
                </option>
              ))}
          </NativeSelect>
        </label>

        {canUseProperties && siteTags.length > 0 ? (
          <label className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 text-xs font-medium">
            <span className="text-muted-foreground">Tag</span>
            <NativeSelect
              value={
                pickedTag
                  ? (siteTags.find((entry) => hasLeadTag([pickedTag], entry.tag))?.tag ?? '')
                  : ''
              }
              onChange={(event) => filterByTag(event.target.value)}
            >
              <option value="">
                {pickedTags.length > 0 && !pickedTag ? 'Several' : 'Any tag'}
              </option>
              {siteTags.map((entry) => (
                <option key={entry.tag} value={entry.tag}>
                  {entry.tag}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}

        {/* "Who do I call today": shown while there is something due, or while on. */}
        {!query.archived && (followUpsDue > 0 || query.due) ? (
          <button
            type="button"
            aria-pressed={query.due}
            onClick={() => update(query.due ? { due: false } : { due: true, layout: 'table' })}
            className={cn(
              'inline-flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm transition-colors',
              query.due
                ? 'border-primary bg-primary text-primary-foreground'
                : 'text-foreground hover:bg-muted',
            )}
          >
            <BellRingIcon className="size-4" aria-hidden="true" /> Follow-ups due
            {summary.data ? (
              <span
                className={cn(
                  'rounded-sm px-1 text-xs tabular-nums',
                  query.due ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground',
                )}
              >
                {followUpsDue}
              </span>
            ) : null}
          </button>
        ) : null}

        {canUseProperties && selectedProperty ? (
          <div className="space-y-3 border-t pt-3">
            <h3 className="text-xs font-medium text-muted-foreground">Property filter</h3>
            <form aria-label="Add filter" onSubmit={onSubmitFilter} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                Property
                <NativeSelect
                  aria-label="Property"
                  value={selectedProperty.key}
                  onChange={(event) => onSelectProperty(event.target.value)}
                >
                  {filterFields.map((prop) => (
                    <option key={prop.key} value={prop.key}>
                      {prop.label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                Operator
                <NativeSelect
                  aria-label="Operator"
                  value={selectedOp}
                  onChange={(event) => {
                    const next = operators.find((op) => op === event.target.value);
                    if (next) setSelectedOp(next);
                  }}
                >
                  {operators.map((op) => (
                    <option key={op} value={op}>
                      {propertyOperatorLabel(selectedProperty.kind, op)}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              {needsFilterValue ? (
                selectedProperty.kind === 'choice' &&
                selectedOp === 'in' &&
                selectedProperty.options ? (
                  <fieldset className="flex max-h-40 flex-col gap-1 overflow-y-auto text-xs">
                    <legend className="mb-1 font-medium text-muted-foreground">Values</legend>
                    {selectedProperty.options.map((option) => {
                      const checked = draftMulti.includes(option.value);
                      return (
                        <label
                          key={option.value}
                          className="flex cursor-pointer items-center gap-2 py-0.5 text-sm text-foreground"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setDraftMulti((current) =>
                                checked
                                  ? current.filter((item) => item !== option.value)
                                  : [...current, option.value],
                              )
                            }
                          />
                          <span>{optionLabel(option)}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : selectedProperty.kind === 'choice' && selectedProperty.options ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Value
                    <NativeSelect
                      aria-label="Value"
                      value={draftValue}
                      onChange={(event) => setDraftValue(event.target.value)}
                    >
                      {selectedProperty.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {optionLabel(option)}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ) : selectedProperty.kind === 'yesNo' ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Value
                    <NativeSelect
                      aria-label="Value"
                      value={draftValue === 'false' ? 'false' : 'true'}
                      onChange={(event) => setDraftValue(event.target.value)}
                    >
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </NativeSelect>
                  </label>
                ) : selectedProperty.kind === 'date' ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Value
                    <Input
                      aria-label="Value"
                      type="date"
                      value={draftValue}
                      onChange={(event) => setDraftValue(event.target.value)}
                    />
                  </label>
                ) : selectedProperty.kind === 'dateTime' ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Value
                    <Input
                      aria-label="Value"
                      type="datetime-local"
                      value={draftValue}
                      onChange={(event) => setDraftValue(event.target.value)}
                    />
                  </label>
                ) : selectedProperty.kind === 'count' ||
                  selectedProperty.kind === 'number' ||
                  selectedProperty.kind === 'money' ? (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    {selectedProperty.kind === 'money' ? 'Value in dollars' : 'Value'}
                    <Input
                      aria-label="Value"
                      type="number"
                      min={selectedProperty.kind === 'count' ? 0 : undefined}
                      max={selectedProperty.kind === 'count' ? 10000 : undefined}
                      step={
                        selectedProperty.kind === 'money'
                          ? 0.01
                          : selectedProperty.kind === 'count'
                            ? 1
                            : 'any'
                      }
                      value={draftValue}
                      onChange={(event) => setDraftValue(event.target.value)}
                    />
                  </label>
                ) : (
                  <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                    Value
                    <Input
                      aria-label="Value"
                      type="text"
                      maxLength={200}
                      value={draftValue}
                      onChange={(event) => setDraftValue(event.target.value)}
                    />
                  </label>
                )
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setFilterOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  Apply filter
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </MenuPanel>
    </Popover>
  );

  const layoutSwitch = (
    <SegmentedControl<'table' | 'board'>
      aria-label="Layout"
      variant="tray"
      fullWidth
      value={onBoard ? 'board' : 'table'}
      onChange={(layout) =>
        update(
          layout === 'table'
            ? { layout }
            : {
                layout,
                type: boardType,
                stage: undefined,
                archived: false,
                due: false,
                ...(boardType ? propertiesFor(boardType) : {}),
              },
        )
      }
      options={[
        { value: 'table', label: 'Table', icon: <TableIcon /> },
        {
          value: 'board',
          label: 'Board',
          icon: <KanbanSquareIcon />,
          disabled: !boardType || query.archived,
          ...(query.archived ? { title: 'The archive has no board' } : {}),
        },
      ]}
    />
  );

  const shownOf = (total: number, hidden: number) => `${String(total - hidden)} shown`;
  const tableColumns = TABLE_COLUMNS.filter((col) => !(query.type && col.key === 'type'));
  const offeredColumns = canUseProperties ? offeredWith(selectedColumns) : [];
  const displaySettings = (
    <>
      {canSort ? (
        <div className="flex min-h-9 items-center gap-2.5 px-2">
          <ArrowUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="shrink-0 text-[13px] font-medium" aria-hidden="true">
            Sort by
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <NativeSelect
              aria-label="Sort by"
              className="h-8 w-40 px-2 md:text-[13px]"
              value={sort.field ?? ''}
              onChange={(event) => {
                const selected = sortFields.find((entry) => entry.field === event.target.value);
                if (selected) chooseSortField(selected.field, selected.first);
                else update({ sort: undefined });
              }}
            >
              <option value="">Default order</option>
              {sortFields.map((entry) => (
                <option key={entry.field} value={entry.field}>
                  {entry.label}
                </option>
              ))}
            </NativeSelect>
            {sort.field ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-8 shrink-0"
                aria-label={
                  sort.direction === 'asc'
                    ? 'Ascending, change to descending'
                    : 'Descending, change to ascending'
                }
                title={sort.direction === 'asc' ? 'Ascending' : 'Descending'}
                onClick={() =>
                  update({
                    sort: `${sort.field ?? ''}:${sort.direction === 'asc' ? 'desc' : 'asc'}`,
                  })
                }
              >
                {sort.direction === 'asc' ? (
                  <ArrowUpIcon aria-hidden="true" />
                ) : (
                  <ArrowDownIcon aria-hidden="true" />
                )}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {onBoard ? (
        <>
          <MenuSection
            icon={SquareStackIcon}
            title="Card details"
            summary={shownOf(
              BOARD_CARD_FIELDS.length,
              BOARD_CARD_FIELDS.filter((field) => boardHiddenFields.includes(field.key)).length,
            )}
          >
            {BOARD_CARD_FIELDS.map((field) => (
              <CheckRow
                key={field.key}
                id={`board-field-${field.key}`}
                label={field.label}
                checked={!boardHiddenFields.includes(field.key)}
                onToggle={() => toggleListEntry(boardHiddenFields, setBoardHiddenFields, field.key)}
              />
            ))}
          </MenuSection>
          <MenuSection
            icon={Columns3Icon}
            title="Board columns"
            summary={shownOf(
              stages.length,
              stages.filter((stage) => boardHidden.includes(stage.key)).length,
            )}
          >
            {stages.map((stage) => {
              const visible = !boardHidden.includes(stage.key);
              const count = stages.filter((entry) => !boardHidden.includes(entry.key)).length;
              return (
                <CheckRow
                  key={stage.key}
                  id={`board-stage-${stage.key}`}
                  label={stage.label}
                  checked={visible}
                  disabled={visible && count <= 1}
                  onToggle={() => toggleListEntry(boardHidden, setBoardHidden, stage.key)}
                />
              );
            })}
          </MenuSection>
        </>
      ) : (
        <>
          <label className="flex min-h-9 items-center gap-2.5 rounded-md px-2 text-[13px] hover:bg-accent pointer-coarse:min-h-10">
            <Rows3Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium">Compact rows</span>
            <Switch
              className="ml-auto"
              checked={density === 'compact'}
              onCheckedChange={(compact) => setDensity(compact ? 'compact' : 'comfortable')}
            />
          </label>
          <MenuSection
            icon={Columns3Icon}
            title="Columns"
            summary={shownOf(
              tableColumns.length,
              tableColumns.filter((col) => query.hide.includes(col.key)).length,
            )}
          >
            <div className="grid grid-cols-2">
              {tableColumns.map((col) => (
                <CheckRow
                  key={col.key}
                  id={`table-column-${col.key}`}
                  label={col.key === 'activity' && query.archived ? 'Archived' : col.label}
                  checked={!query.hide.includes(col.key)}
                  onToggle={() => toggleTableColumn(col.key)}
                />
              ))}
            </div>
          </MenuSection>
          {offeredColumns.length > 0 ? (
            <MenuSection
              icon={ListPlusIcon}
              title="Property columns"
              summary={`${String(selectedColumns.length)} of ${String(MAX_PROPERTY_COLUMNS)}`}
            >
              <PropertyColumnList
                properties={offeredColumns}
                selected={selectedColumns}
                max={MAX_PROPERTY_COLUMNS}
                onToggle={togglePropertyColumn}
              />
            </MenuSection>
          ) : null}
        </>
      )}
      {viewChanged ||
      density !== 'comfortable' ||
      boardOrder.length > 0 ||
      boardCollapsed.length > 0 ||
      boardHidden.length > 0 ||
      boardHiddenFields.length > 0 ? (
        <div className="mt-1 border-t pt-1">
          <MenuItem
            onClick={() => {
              if (workspaceId && !query.view) rememberTableColumns(workspaceId, undefined);
              update({
                layout: 'table',
                sort: undefined,
                columns: defaultTable.columns,
                hide: defaultTable.hiddenColumns,
              });
              setDensity('comfortable');
              setBoardOrder([]);
              setBoardCollapsed([]);
              setBoardHidden([]);
              setBoardHiddenFields([]);
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            Reset view
          </MenuItem>
        </div>
      ) : null}
    </>
  );

  // Export: the ticked leads, or every lead matching the filters as the list reads them.
  const canExport = access?.export === true;
  // Archive the ticked leads (owner and managers) or, in the archived list, restore
  // them (anyone who works leads). An older backend does not say; there, restore
  // goes with archive, and archive with managing leads.
  const canArchive = (access?.archive ?? access?.manage) === true;
  const canRestore = access?.restore ?? canArchive;
  const canMove = query.archived ? canRestore : canArchive;
  const canTag = access?.manage === true && !query.archived;
  const canSelect = canExport || canMove || canTag;
  const [selection, setSelection] = useState<LeadSelection>(NO_LEAD_SELECTION);
  const [exportOpen, setExportOpen] = useState(false);
  const [tableTotal, setTableTotal] = useState<number>();
  const [pageRowIds, setPageRowIds] = useState<readonly string[]>([]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const whereKey = JSON.stringify(query.where ?? []);
  const filterKey = [
    workspaceId,
    query.type,
    query.archived,
    query.layout,
    query.stage,
    query.assignee,
    query.importBatchId,
    query.q,
    query.due,
    whereKey,
  ].join('|');
  // Ticks belong to one list: a change of filters lets them go (a page or a sort does not).
  useEffect(() => {
    setSelection(NO_LEAD_SELECTION);
    setTableTotal(undefined);
  }, [filterKey]);
  const exportFilter = useMemo<LeadExportFilter>(
    () => ({
      ...(query.type ? { type: query.type } : {}),
      ...(query.stage && !onBoard ? { stage: query.stage } : {}),
      ...(query.importBatchId ? { importBatchId: query.importBatchId } : {}),
      ...(query.assignee ? { assignee: query.assignee } : {}),
      ...(query.q ? { q: query.q } : {}),
      view: query.archived ? 'archived' : 'active',
      // Due by the viewer's own today, as the table asks for it.
      ...(query.due && !onBoard ? { dueBy: today } : {}),
      ...(query.where && query.where.length > 0 ? { where: [...query.where] } : {}),
      ...(query.sort && !onBoard ? { sort: query.sort } : {}),
    }),
    [
      query.type,
      query.stage,
      query.assignee,
      query.importBatchId,
      query.q,
      query.archived,
      query.due,
      query.sort,
      query.where,
      onBoard,
      today,
    ],
  );
  // The export fields behind the columns the table shows now: pre-ticked in the dialog.
  const exportTableFields = useMemo(() => {
    if (onBoard) return [];
    const shown = (key: LeadTableColumn) => !query.hide.includes(key);
    const countdown = query.type ? leadCountdownField(query.type) : undefined;
    return [
      ...(shown('nextTask') ? ['nextTaskDueAt', 'openTaskCount'] : []),
      ...(countdown && shown('countdown') ? [leadExportPropertyField(countdown.key)] : []),
      ...(canUseProperties ? selectedColumns.map(leadExportPropertyField) : []),
      ...(shown('source') ? ['source'] : []),
      ...(shown('activity') ? [query.archived ? 'archivedAt' : 'updatedAt'] : []),
    ];
  }, [onBoard, query.hide, query.type, query.archived, canUseProperties, selectedColumns]);
  const exportLeadTypes = useMemo(
    () =>
      query.type
        ? [query.type]
        : query.archived || tabTypes.length === 0
          ? Object.keys(leadTypeCatalog)
          : tabTypes.map((entry) => entry.leadType),
    // `tabTypes` is rebuilt on every render; the summary it is sorted from is not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.type, query.archived, summary.data],
  );
  // The board loads no total; the tab's count is right while nothing narrows it.
  const matchingTotal = onBoard
    ? !query.importBatchId && !query.q && !query.assignee && activeWhere.length === 0
      ? types.find((entry) => entry.leadType === query.type)?.total
      : undefined
    : tableTotal;
  const selectedIds = useMemo(
    () => (selection.allMatching ? [] : [...selection.selected]),
    [selection],
  );
  function onTableLoaded(info: {
    total: number;
    rowIds: readonly string[];
    leads: readonly LeadListItem[];
    access: LeadAccess;
    page: number;
    pageSize: number;
  }) {
    setTableTotal(info.total);
    setListed(new Map(info.leads.map((lead) => [lead.id, { lead, access: info.access }])));
    setPageRowIds(info.rowIds);
    setListing({
      layout: 'table',
      ids: info.rowIds,
      offset: (info.page - 1) * info.pageSize,
      total: info.total,
      page: info.page,
      pages: Math.max(1, Math.ceil(info.total / info.pageSize)),
    });
    const step = pendingStep.current;
    if (!step || step.page !== info.page) return;
    pendingStep.current = undefined;
    const lead = step.edge === 'first' ? info.rowIds[0] : info.rowIds.at(-1);
    if (lead && latestQuery.current.lead) setPanelLead(lead);
  }
  const onBoardLoaded = useCallback((ids: readonly string[], board: LeadBoardResponse) => {
    setListed(
      new Map(
        board.columns.flatMap((column) =>
          column.leads.map((lead) => [lead.id, { lead, access: board.access }] as const),
        ),
      ),
    );
    setListing({ layout: 'board', ids, offset: 0, total: ids.length, page: 1, pages: 1 });
  }, []);
  const tickedCount = selection.allMatching ? (tableTotal ?? 0) : selection.selected.size;
  const pageAllTicked =
    !selection.allMatching &&
    pageRowIds.length > 0 &&
    pageRowIds.every((id) => selection.selected.has(id));
  const canTakeAllMatching =
    pageAllTicked && tableTotal !== undefined && tableTotal > selection.selected.size;
  const restoring = query.archived;
  /** One change on every ticked lead, with a toast that says how it went. */
  async function changeSelected(
    change: (accessToken: string, workspaceId: string, leadId: string) => Promise<unknown>,
    { doing, verb }: { doing: string; verb: string },
  ) {
    if (!accessToken || !workspaceId || selection.allMatching) return;
    const ids = [...selection.selected].slice(0, BULK_MAX);
    const count = (n: number) => `${countFormat.format(n)} ${n === 1 ? 'lead' : 'leads'}`;
    setChanging(true);
    setArchiveOpen(false);
    // A few at a time: each one also stops the lead's automations on the server.
    const work = (async () => {
      let failed = 0;
      for (let start = 0; start < ids.length; start += 4) {
        const results = await Promise.allSettled(
          ids.slice(start, start + 4).map((id) => change(accessToken, workspaceId, id)),
        );
        failed += results.filter((result) => result.status === 'rejected').length;
      }
      if (failed > 0) {
        throw new Error(
          `${verb} ${countFormat.format(ids.length - failed)} of ${countFormat.format(ids.length)}. ${countFormat.format(failed)} couldn’t be changed; try those again.`,
        );
      }
      return ids.length;
    })();
    try {
      await toastPromise(work, {
        loading: `${doing} ${count(ids.length)}…`,
        success: (done) => `${verb} ${count(done)}.`,
        error: (error) => (error instanceof Error ? error.message : `${verb} some leads.`),
      });
    } catch {
      // The toast says what was left; the list reloads either way.
    } finally {
      setChanging(false);
      setSelection(NO_LEAD_SELECTION);
      refreshInbox();
    }
  }
  const archiveSelected = () =>
    changeSelected(
      (token, workspace, id) => setLeadArchived(token, workspace, id, !restoring),
      restoring
        ? { doing: 'Restoring', verb: 'Restored' }
        : { doing: 'Archiving', verb: 'Archived' },
    );
  const tagSelected = (tag: string) =>
    changeSelected(
      (token, workspace, id) => updateStaffLead(token, workspace, id, { addTags: [tag] }),
      { doing: `Adding “${tag}” to`, verb: `Added “${tag}” to` },
    );
  const selectedActions =
    canSelect && tickedCount > 0 && !onBoard ? (
      <div
        role="group"
        aria-label="Selected leads"
        className="sticky top-0 z-20 flex min-h-10 flex-wrap items-center gap-1 rounded-lg border border-primary/20 bg-card px-2.5 py-1 text-[13px] shadow-xs"
      >
        <span
          className="mr-auto pr-1 font-medium whitespace-nowrap tabular-nums"
          aria-live="polite"
        >
          {selection.allMatching
            ? `All ${countFormat.format(tickedCount)}`
            : `${countFormat.format(tickedCount)} selected`}
        </span>
        {canTakeAllMatching ? (
          <button
            type="button"
            className="h-7 rounded-md px-2 whitespace-nowrap text-primary outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setSelection({ selected: new Set(), allMatching: true })}
          >
            Select all {countFormat.format(tableTotal ?? 0)}
          </button>
        ) : null}
        {canTag ? (
          <TagPicker
            label="Add a tag to the selected leads"
            align="end"
            known={siteTags}
            canCreate={workspace.canManageTags}
            onPick={(tag) => void tagSelected(tag)}
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 rounded-md px-2 text-xs"
              disabled={selection.allMatching || changing}
              title={
                selection.allMatching
                  ? `Tick leads on the page (up to ${BULK_MAX}) to tag them`
                  : undefined
              }
            >
              <TagIcon aria-hidden="true" className="size-3.5" /> Add tag
            </Button>
          </TagPicker>
        ) : null}
        {canExport ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 rounded-md px-2 text-xs"
            onClick={() => setExportOpen(true)}
          >
            <DownloadIcon aria-hidden="true" className="size-3.5" /> Export
          </Button>
        ) : null}
        {canMove ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 gap-1 rounded-md px-2 text-xs"
            disabled={selection.allMatching}
            title={
              selection.allMatching
                ? `Tick leads on the page (up to ${BULK_MAX}) to ${restoring ? 'restore' : 'archive'} them`
                : undefined
            }
            onClick={() => setArchiveOpen(true)}
          >
            {restoring ? (
              <RotateCcwIcon aria-hidden="true" className="size-3.5" />
            ) : (
              <ArchiveIcon aria-hidden="true" className="size-3.5" />
            )}
            {restoring ? 'Restore' : 'Archive'}
          </Button>
        ) : null}
        <button
          type="button"
          aria-label="Clear selection"
          title="Clear selection"
          className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setSelection(NO_LEAD_SELECTION)}
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    ) : null;

  function moveTypeTab(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    );
    const current = tabs.findIndex((tab) => tab === event.target);
    if (current < 0) return;
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : direction
            ? (current + direction + tabs.length) % tabs.length
            : -1;
    if (next < 0) return;
    event.preventDefault();
    tabs[next]?.focus();
    tabs[next]?.click();
  }

  const panelOpen = query.lead !== undefined;
  const steps = leadSteps(
    listing?.layout === (onBoard ? 'board' : 'table') ? listing : undefined,
    query.lead,
  );
  return (
    // The table's layout fills the page down to its bottom padding; every box from here to
    // the table's rows passes that height on. The board is as tall as its columns.
    <div
      className={cn(
        'flex min-w-0',
        onBoard ? 'items-start' : 'crm-leads-table-layout grow items-stretch',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-card p-2">
          <div
            role="tablist"
            aria-label="Lead types"
            onKeyDown={moveTypeTab}
            className="flex min-w-0 max-w-full gap-1 overflow-x-auto overflow-y-hidden empty:hidden"
          >
            {decidingType ? (
              <Skeleton aria-hidden="true" className="my-1 h-8 w-28" />
            ) : soleType ? null : (
              <TabButton
                active={!query.type && !query.archived}
                onClick={() =>
                  update({
                    type: undefined,
                    archived: false,
                    stage: undefined,
                    layout: 'table',
                    ...propertiesFor(undefined),
                  })
                }
              >
                All leads <Count value={summary.data ? totalActive : undefined} />
              </TabButton>
            )}
            {tabTypes.map((entry) => (
              <TabButton
                key={entry.leadType}
                active={query.type === entry.leadType}
                onClick={() =>
                  update({
                    type: entry.leadType,
                    archived: false,
                    stage: undefined,
                    ...propertiesFor(entry.leadType),
                  })
                }
              >
                {leadTypeLabel(entry.leadType)} <Count value={entry.total} />
              </TabButton>
            ))}
          </div>
          {/* Keep the toolbar mounted so opening a record preserves the search. */}
          <div
            data-slot="inbox-toolbar"
            className={cn(
              'ml-auto flex min-w-0 flex-[1_1_19rem] items-center justify-end gap-1.5 sm:max-w-[36rem] sm:gap-2',
              onBoard && panelOpen && 'md:hidden',
            )}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search leads</span>
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder={
                  access && !access.contacts
                    ? 'Search needs contact access'
                    : 'Search name, email, phone…'
                }
                disabled={access ? !access.contacts : false}
                className="h-8 pl-8 text-base sm:text-[13px]"
                maxLength={100}
              />
            </label>
            {filterMenu}
            {workspace.canImport && accessToken && workspaceId ? (
              <LeadImportDialog
                key={workspaceId}
                accessToken={accessToken}
                workspaceId={workspaceId}
                workspaceSlug={workspaceSlug}
                members={members}
                refresh={refreshInbox}
              />
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Archived"
              aria-pressed={query.archived}
              title={query.archived ? 'Back to active leads' : 'Archived leads'}
              onClick={toggleArchived}
              className={cn(TOOLBAR_BUTTON, query.archived && 'border-primary/30 bg-primary/10')}
            >
              <ArchiveIcon aria-hidden="true" className={TOOLBAR_ICON} />
              <span aria-hidden="true" className={TOOLBAR_LABEL}>
                Archived
              </span>
            </Button>
            <SavedViewSwitcher
              display={{ layout: layoutSwitch, settings: displaySettings }}
              views={views}
              activeViewId={activeView?.id}
              dirty={dirty}
              onSelect={selectView}
              onSave={saveView}
              onSaveAs={saveViewAs}
              onRename={renameView}
              onDelete={removeView}
            />
          </div>
        </div>

        {appliedFilters.length > 0 ? (
          <div
            role="region"
            aria-label="Active filters"
            className="flex flex-wrap items-center gap-2"
          >
            {appliedFilters.map((filter) => (
              <ActiveFilterChip
                key={filter.key}
                label={filter.label}
                value={filter.value}
                onRemove={filter.remove}
              />
            ))}
            {appliedFilters.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearAppliedFilters}
                className="h-7 px-2 text-xs"
              >
                Clear all
              </Button>
            ) : null}
          </div>
        ) : null}

        {summary.error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {describeError(summary.failure, 'load the lead counts')}
          </p>
        ) : null}
        {savedViews.error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {describeError(savedViews.failure, 'load your saved views')}
          </p>
        ) : null}
        {catalogFailed ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {describeError(properties.failure ?? properties.error, "load the site's properties")}{' '}
            Showing the built-in properties for now.
          </p>
        ) : null}

        {selectedActions}
        <div data-slot="lead-list" className={cn('min-w-0', !onBoard && 'flex grow flex-col')}>
          {!accessToken || !workspaceId ? null : decidingType ? (
            <div role="status" aria-busy="true" aria-label="Loading leads…">
              <span className="sr-only">Loading leads…</span>
              <TableSkeleton />
            </div>
          ) : onBoard && query.type ? (
            <LeadsBoard
              reloadToken={listVersion}
              openedLead={openedLead}
              workspaceSlug={workspaceSlug}
              workspaceId={workspaceId}
              accessToken={accessToken}
              members={members}
              query={{ ...query, type: query.type }}
              waiting={waitingForCatalog}
              onReady={restorePanelFocus}
              onLoaded={onBoardLoaded}
              stageTable={{
                href: (stage) =>
                  `${pathname}${inboxSearch({ ...query, stage, layout: 'table', page: 1, lead: undefined })}`,
                onOpen: (stage) => update({ stage, layout: 'table', lead: undefined }),
              }}
              panel={{
                openId: query.lead,
                href: (leadId) => `${pathname}${inboxSearch({ ...query, lead: leadId })}`,
                onOpen: openPanelLead,
                onHover: prefetchPanelLead,
              }}
            />
          ) : (
            <LeadsTable
              workspaceSlug={workspaceSlug}
              workspaceId={workspaceId}
              accessToken={accessToken}
              members={members}
              query={query}
              catalog={catalog}
              waiting={waitingForCatalog || columnsPending}
              canUseProperties={canUseProperties}
              tagging={{
                known: siteTags,
                canCreate: workspace.canManageTags,
                onTagged: refreshInbox,
              }}
              onPage={(page) => update({ page })}
              onSort={(next) => update({ sort: next })}
              onClearFilters={clearAllFilters}
              reloadToken={listVersion}
              openedLead={openedLead}
              {...(canSelect
                ? { selection, onSelectionChange: setSelection, selectionBar: false }
                : {})}
              onLoaded={onTableLoaded}
              density={density}
              panel={{
                openId: query.lead,
                href: (leadId) => `${pathname}${inboxSearch({ ...query, lead: leadId })}`,
                onOpen: openPanelLead,
                onHover: prefetchPanelLead,
              }}
            />
          )}
        </div>
      </div>
      {/* On a computer the panel is docked: from under the top bar to the bottom of the
          window, fixed while the list scrolls. A phone gets a sheet. */}
      <SidePanel
        docked
        recordKey={query.lead}
        openRequest={openRequest}
        padded={false}
        open={panelOpen}
        // A stable title: the panel keeps focus while one lead replaces another.
        title="Lead"
        onClose={closePanel}
        actions={
          query.lead ? (
            <>
              <LeadStepButtons steps={steps} onStep={openStep} onHover={prefetchPanelLead} />
              <Link
                href={`/w/${workspaceSlug}/leads/${query.lead}`}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                Open full page
              </Link>
            </>
          ) : undefined
        }
      >
        {query.lead ? (
          <LeadPanelRecord
            listed={listed.get(query.lead)}
            workspace={workspace}
            properties={properties}
            workspaceSlug={workspaceSlug}
            leadId={query.lead}
            onChange={refreshInbox}
            onOpened={leadOpened}
          />
        ) : null}
      </SidePanel>
      {canMove ? (
        <Dialog open={archiveOpen} onOpenChange={(open) => !changing && setArchiveOpen(open)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {restoring ? 'Restore' : 'Archive'}{' '}
                {countFormat.format(Math.min(tickedCount, BULK_MAX))}{' '}
                {tickedCount === 1 ? 'lead' : 'leads'}?
              </DialogTitle>
              <DialogDescription>
                {restoring
                  ? 'They go back to the active list where they were.'
                  : 'They leave the active list and stop their automations. You can restore them from the archived list.'}
                {tickedCount > BULK_MAX ? ` Only the first ${BULK_MAX} are changed at once.` : ''}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={changing}
                onClick={() => setArchiveOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={restoring ? 'default' : 'destructive'}
                disabled={changing}
                onClick={() => void archiveSelected()}
              >
                {changing ? 'Working…' : restoring ? 'Restore' : 'Archive'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {canExport && accessToken && workspaceId ? (
        <LeadExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          workspaceId={workspaceId}
          workspaceSlug={workspaceSlug}
          accessToken={accessToken}
          catalog={catalog}
          leadType={query.type}
          leadTypes={exportLeadTypes}
          access={{ contacts: access?.contacts === true, revenue: access?.revenue === true }}
          selectedIds={selectedIds}
          filter={exportFilter}
          matchingTotal={matchingTotal}
          tableFields={exportTableFields}
          onExported={({ rowCount, fileName }) =>
            toast(
              rowCount === undefined
                ? `Exported to ${fileName}.`
                : `Exported ${rowCount} lead${rowCount === 1 ? '' : 's'} to ${fileName}.`,
            )
          }
        />
      ) : null}
    </div>
  );
}
