'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import {
  EMPTY_FLOW_DRAFT,
  automationKeySchema,
  flowDefinitionSchemaFor,
  flowDraftSchemaFor,
  flowIssueSchema,
  type AutomationKey,
  type FlowCatalogResponse,
  type FlowDefinition,
  type FlowDetailResponse,
  type FlowDraft,
  type FlowIssue,
  type FlowOverlapWarning,
  type FlowRun,
} from '@gt-sales/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@gt-sales/ui';
import {
  ArchiveIcon,
  ArrowLeftIcon,
  EllipsisIcon,
  HistoryIcon,
  PencilIcon,
  PlayIcon,
  Redo2Icon,
  RotateCcwIcon,
  Undo2Icon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import {
  BackendError,
  activateAutomation,
  archiveAutomation,
  discardAutomationDraft,
  getAutomation,
  getAutomationCatalog,
  getAutomationRun,
  getAutomationStats,
  getAutomationVersion,
  listAutomationRuns,
  listAutomations,
  resetAutomation,
  restoreAutomation,
  saveAutomationDraft,
  testAutomation,
  updateAutomation,
  updateAutomationDetails,
} from '../../lib/api';
import { dateTimeLabel } from '../../lib/dates';
import { describeError } from '../../lib/error-text';
import { currentRole } from '../../lib/people';
import { toast } from '../../lib/toast';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { AutomationRuns } from './automation-runs';
import { NEEDS_INTEGRATIONS, SIGNED_OUT, changeError } from './change-error';
import { definitionToDraft, findStepById } from './draft-mutations';
import { FlowLeadsPanel, useLeadCounts } from './flow-leads';
import { FlowStatusBar, type FlowState } from './flow-status-bar';
import { FlowCanvas } from './flow-canvas';
import { FlowSteps, type FlowStepsEditor } from './flow-steps';
import { FlowTestDialog } from './flow-test-dialog';
import {
  customerEmails,
  describeSteps,
  describeTrigger,
  flowTitle,
  namesFromCatalog,
  namesFromCode,
  overlapText,
  type FlowNames,
} from './flow-words';
import { Notice } from './notice';
import { RenameDialog } from './rename-dialog';
import { SequencePeople } from './sequence-people';
import {
  CUSTOMER_EMAIL_STEPS,
  hasStep,
  problemIds,
  schemaIssue,
  siteIssue,
  type CardIssue,
} from './step-status';
import { TurnOffDialog } from './turn-off-dialog';
import { TurnOnDialog } from './turn-on-dialog';
import { useWideScreen } from './use-wide-screen';
import './automation-ui.css';

const AUTOSAVE_DELAY_MS = 600;
export const NEEDS_LEADS_FOR_ACTIVATION =
  'It changes leads, creates tasks or emails customer details, so making it live needs a role that works leads (Owner, Manager or Agent).';
// UI-4: Reload replaces this page's unsaved edits with the saved automation; say so.
export const CONFLICT_RELOAD_MESSAGE =
  'Someone else changed this automation. Reload to see their changes; your unsaved edits here will be lost.';
/** Problems nothing on the page can fix but making it live again (someone else then stands behind it). */
const REPUBLISH_FIXES: ReadonlySet<string> = new Set(['activator_unavailable']);
const BUSY = 'Wait for the current change to finish.';

interface FlowPageData {
  detail: FlowDetailResponse;
  catalog: FlowCatalogResponse | undefined;
  runs: FlowRun[];
  runsNextBefore: string | null;
  warnings: FlowOverlapWarning[];
}

/** `held`: an edit the backend would refuse as it stands (a text too long); it is saved once that is put right. */
type SaveStatus = 'idle' | 'unsaved' | 'held' | 'saving' | 'saved' | 'conflict' | 'error';

const SAVE_TEXT: Readonly<Record<SaveStatus, string>> = {
  idle: '',
  unsaved: 'Saving…',
  held: 'Not saved yet',
  saving: 'Saving…',
  saved: 'Saved',
  conflict: 'Not saved',
  error: 'Not saved',
};

function initialDraftFromDetail(detail: FlowDetailResponse): FlowDraft {
  if (detail.draft?.definition) return definitionToDraft(detail.draft.definition);
  if (detail.active?.definition) return definitionToDraft(detail.active.definition);
  return EMPTY_FLOW_DRAFT;
}

export function FlowPage(props: { workspaceSlug: string; flowKey: string }): JSX.Element {
  return <FlowPageEditor key={`${props.workspaceSlug}:${props.flowKey}`} {...props} />;
}

/**
 * One automation: its name, one bar that says how it stands and offers the one
 * next thing to do, and what it does from top to bottom. Every edit is saved
 * as a draft; what runs changes only with "Turn on" or "Make changes live".
 */
function FlowPageEditor({
  workspaceSlug,
  flowKey,
}: {
  workspaceSlug: string;
  flowKey: string;
}): JSX.Element {
  const staff = useStaffSession();
  const router = useRouter();
  const workspace = staff.workspaces.find((item) => item.slug === workspaceSlug);
  const workspaceId = workspace?.id;
  const accessToken = staff.accessToken;
  const canManageLeads = currentRole(workspace?.roles) !== undefined;

  const parsedKey = automationKeySchema.safeParse(flowKey);
  const key: AutomationKey | undefined = parsedKey.success ? parsedKey.data : undefined;

  const load = useMemo(
    () =>
      accessToken && workspaceId && key
        ? async (): Promise<FlowPageData> => {
            const [detail, catalog, runsPage, list] = await Promise.all([
              getAutomation(accessToken, workspaceId, key),
              getAutomationCatalog(accessToken, workspaceId).catch(() => undefined),
              listAutomationRuns(accessToken, workspaceId, key),
              listAutomations(accessToken, workspaceId).catch(() => undefined),
            ]);
            const warnings = (list?.warnings ?? []).filter((warning) =>
              warning.flows.some((flow) => flow.key === key),
            );
            return {
              detail,
              catalog,
              runs: runsPage.runs,
              runsNextBefore: runsPage.nextBefore,
              warnings,
            };
          }
        : undefined,
    [accessToken, workspaceId, key],
  );
  const { data, error, failure, reload, mutate } = useResource(load);
  const wide = useWideScreen();
  // Without the counts the page shows the steps alone.
  const loadStats = useMemo(
    () =>
      accessToken && workspaceId && key
        ? () => getAutomationStats(accessToken, workspaceId, key)
        : undefined,
    [accessToken, workspaceId, key],
  );
  const stats = useResource(loadStats);
  const leadCounts = useLeadCounts(workspaceSlug);
  const names: FlowNames = useMemo(
    () => (data?.catalog ? namesFromCatalog(data.catalog) : namesFromCode()),
    [data?.catalog],
  );

  const onChoicesChanged = useCallback(async () => {
    if (!accessToken || !workspaceId) return;
    // Without it a new email or app still works; only its name waits for the next load.
    const catalog = await getAutomationCatalog(accessToken, workspaceId).catch(() => undefined);
    if (catalog) mutate((current) => ({ ...current, catalog }));
  }, [accessToken, workspaceId, mutate]);

  const [tab, setTab] = useState<'steps' | 'history'>('steps');
  const [openId, setOpenId] = useState<string>();
  // An automation still being set up opens on the first thing it needs.
  const openedFirst = useRef(false);
  useEffect(() => {
    if (!data || openedFirst.current) return;
    openedFirst.current = true;
    const { automation, canManage, draft } = data.detail;
    if (!canManage || automation.archived || automation.activeVersion !== null) return;
    setOpenId(problemIds(draft?.definition ?? EMPTY_FLOW_DRAFT, [])[0]);
  }, [data]);
  const [localDraft, setLocalDraft] = useState<FlowDraft>();
  const [past, setPast] = useState<FlowDraft[]>([]);
  const [future, setFuture] = useState<FlowDraft[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveErrorText, setSaveErrorText] = useState<string>();
  const [confirmingTurnOn, setConfirmingTurnOn] = useState(false);
  const [confirmingTurnOff, setConfirmingTurnOff] = useState(false);
  const [dialog, setDialog] = useState<'rename' | 'archive' | 'versions' | 'test'>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [serverIssues, setServerIssues] = useState<FlowIssue[]>([]);
  const [viewingHistoryVersion, setViewingHistoryVersion] = useState<{
    version: number;
    definition: FlowDefinition | FlowDraft | null;
  }>();
  const [loadingMoreRuns, setLoadingMoreRuns] = useState(false);
  const revisionRef = useRef<number>(0);
  // Save requests share a queue: every write uses the revision returned by
  // its predecessor, and a response only marks the edit it saved as clean.
  const saveQueueRef = useRef<Promise<FlowDetailResponse | undefined>>(Promise.resolve(undefined));
  const editGenerationRef = useRef(0);
  const actionBusyRef = useRef(false);
  const historyRequestRef = useRef(0);
  const saveConflictRef = useRef(false);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!data?.detail) return;
    revisionRef.current = data.detail.revision;
    if (!isDirty) {
      setLocalDraft(initialDraftFromDetail(data.detail));
    }
  }, [data?.detail, isDirty]);

  // The draft an autosave is still waiting to send, for the unmount flush below.
  const pendingDraftRef = useRef<FlowDraft | null>(null);
  const persistDraftRef = useRef<((draft: FlowDraft) => Promise<unknown>) | null>(null);

  // UI-3: leaving the page inside the autosave delay still saves the last
  // edit, unless the draft is in conflict (Reload decides then).
  useEffect(
    () => () => {
      if (!autosaveTimerRef.current) return;
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
      const pending = pendingDraftRef.current;
      if (pending && !saveConflictRef.current) void persistDraftRef.current?.(pending);
    },
    [],
  );

  const replaceDetail = useCallback(
    (detail: FlowDetailResponse, resetLocal = false) => {
      revisionRef.current = detail.revision;
      mutate((current) => ({ ...current, detail }));
      if (resetLocal) {
        setPast([]);
        setFuture([]);
        saveConflictRef.current = false;
        setServerIssues([]);
        setLocalDraft(initialDraftFromDetail(detail));
        setIsDirty(false);
      }
    },
    [mutate],
  );

  const persistDraft = useCallback(
    (draftToSave: FlowDraft): Promise<FlowDetailResponse | undefined> => {
      if (!accessToken || !workspaceId || !key) return Promise.resolve(undefined);
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const editGeneration = editGenerationRef.current;
      const save = saveQueueRef.current.then(async () => {
        if (saveConflictRef.current) return undefined;
        setSaveStatus('saving');
        setSaveErrorText(undefined);
        try {
          const updated = await saveAutomationDraft(accessToken, workspaceId, key, {
            expectedRevision: revisionRef.current,
            definition: draftToSave,
          });
          revisionRef.current = updated.revision;
          mutate((current) => ({ ...current, detail: updated }));
          if (editGeneration === editGenerationRef.current) {
            setIsDirty(false);
            setSaveStatus('saved');
          } else {
            setSaveStatus('unsaved');
          }
          return updated;
        } catch (caught) {
          if (caught instanceof BackendError && caught.code === 'revision_conflict') {
            saveConflictRef.current = true;
            setSaveStatus('conflict');
            setSaveErrorText(CONFLICT_RELOAD_MESSAGE);
            return undefined;
          }
          if (caught instanceof BackendError) {
            const parsed = flowIssueSchema.array().safeParse(caught.details?.issues);
            if (parsed.success) setServerIssues(parsed.data);
          }
          setSaveStatus('error');
          setSaveErrorText(changeError(caught, 'save your changes'));
          return undefined;
        }
      });
      saveQueueRef.current = save;
      return save;
    },
    [accessToken, workspaceId, key, mutate],
  );
  useEffect(() => {
    persistDraftRef.current = persistDraft;
  }, [persistDraft]);

  // A tab closed or reloaded with an edit not yet saved asks first.
  const unsaved = isDirty;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function beginAction(): boolean {
    if (actionBusyRef.current) return false;
    actionBusyRef.current = true;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    setActionBusy(true);
    setActionError(undefined);
    return true;
  }

  function endAction() {
    actionBusyRef.current = false;
    setActionBusy(false);
  }

  function scheduleAutosave(nextDraft: FlowDraft, remember = true) {
    if (actionBusyRef.current) return;
    if (remember) {
      setPast((history) => [...history.slice(-29), workingDraft]);
      setFuture([]);
    }
    editGenerationRef.current += 1;
    setServerIssues([]);
    setLocalDraft(nextDraft);
    setIsDirty(true);
    if (saveConflictRef.current) return;
    setSaveStatus('unsaved');
    setSaveErrorText(undefined);
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    if (
      !flowDraftSchemaFor(data?.detail.automation.origin ?? 'custom').safeParse(nextDraft).success
    ) {
      autosaveTimerRef.current = null;
      pendingDraftRef.current = null;
      setSaveStatus('held');
      return;
    }
    pendingDraftRef.current = nextDraft;
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      pendingDraftRef.current = null;
      void persistDraft(nextDraft);
    }, AUTOSAVE_DELAY_MS);
  }

  async function refreshWarnings() {
    if (!accessToken || !workspaceId || !key) return;
    try {
      const list = await listAutomations(accessToken, workspaceId);
      const warnings = list.warnings.filter((warning) =>
        warning.flows.some((flow) => flow.key === key),
      );
      mutate((current) => ({ ...current, warnings }));
    } catch {
      // The mutation already succeeded. Keep the last known warnings if the
      // optional list refresh fails; never report a successful write as failed.
    }
  }

  async function toggle(enabled: boolean, paused?: boolean): Promise<string | undefined> {
    if (!accessToken || !workspaceId || !key) return SIGNED_OUT;
    if (!beginAction()) return BUSY;
    try {
      await saveQueueRef.current;
      // ENG-L4: switching on acts on the flow as this page last saw it;
      // switching off is always allowed, conflict or not.
      const { automation } = await updateAutomation(accessToken, workspaceId, key, {
        enabled,
        ...(paused === undefined ? {} : { paused }),
        ...(enabled && !saveConflictRef.current ? { expectedRevision: revisionRef.current } : {}),
      });
      mutate((current) => ({ ...current, detail: { ...current.detail, automation } }));
      await refreshWarnings();
      // Turning it off takes out everyone inside.
      void leadCounts.reload();
      void stats.reload();
      return undefined;
    } catch (caught) {
      return changeError(caught);
    } finally {
      endAction();
      // The switch acts on the active version independently of draft validity.
      // Resume a cancelled debounce without making the switch depend on it.
      if (isDirty && localDraft && saveStatus !== 'held' && !saveConflictRef.current)
        void persistDraft(localDraft);
    }
  }

  async function onArchive(): Promise<string | undefined> {
    if (!accessToken || !workspaceId || !key) return SIGNED_OUT;
    if (!beginAction()) return BUSY;
    try {
      await saveQueueRef.current;
      if (isDirty && localDraft) {
        const saved = await persistDraft(localDraft);
        if (!saved) return 'Your last changes were not saved, so it was not archived.';
      }
      replaceDetail(await archiveAutomation(accessToken, workspaceId, key), true);
      // An archived flow is done with: back to the list (Restore lives in its Archived view).
      router.push(`/w/${workspaceSlug}/automations`);
      return undefined;
    } catch (caught) {
      return changeError(caught, 'archive the automation');
    } finally {
      endAction();
    }
  }

  async function onRestore(): Promise<string | undefined> {
    if (!accessToken || !workspaceId || !key) return SIGNED_OUT;
    try {
      replaceDetail(await restoreAutomation(accessToken, workspaceId, key), true);
      return undefined;
    } catch (caught) {
      return changeError(caught, 'restore the automation');
    }
  }

  /** Makes the draft the version that runs, and with `turnOn` starts it: the two calls behind one button. */
  async function publish(turnOn: boolean): Promise<void> {
    if (!accessToken || !workspaceId || !key || !data) return;
    const draftToPublish = localDraft ?? initialDraftFromDetail(data.detail);
    if (!beginAction()) return;
    let live = false;
    try {
      await saveQueueRef.current;
      if (isDirty || data.detail.draft === null) {
        const saved = await persistDraft(draftToPublish);
        if (!saved) return;
      }
      const activated = await activateAutomation(accessToken, workspaceId, key, {
        expectedRevision: revisionRef.current,
      });
      live = true;
      replaceDetail(activated, true);
      if (turnOn && !activated.automation.enabled) {
        const { automation } = await updateAutomation(accessToken, workspaceId, key, {
          enabled: true,
          expectedRevision: revisionRef.current,
        });
        mutate((current) => ({ ...current, detail: { ...current.detail, automation } }));
      }
      await refreshWarnings();
      setSaveStatus('idle');
      setConfirmingTurnOn(false);
      setOpenId(undefined);
      toast(turnOn ? 'It’s on.' : 'Your changes are live.');
    } catch (caught) {
      if (caught instanceof BackendError && caught.code === 'revision_conflict') {
        setActionError(CONFLICT_RELOAD_MESSAGE);
      } else {
        if (caught instanceof BackendError) {
          const parsed = flowIssueSchema.array().safeParse(caught.details?.issues);
          if (parsed.success) setServerIssues(parsed.data);
        }
        setActionError(changeError(caught, live ? 'turn it on' : 'make it live'));
      }
    } finally {
      endAction();
    }
  }

  async function turnOn(): Promise<void> {
    const refusal = await toggle(true);
    setActionError(refusal);
    if (refusal === undefined) {
      setConfirmingTurnOn(false);
      toast('It’s on.');
    }
  }

  async function turnOff(): Promise<void> {
    const refusal = await toggle(false);
    setActionError(refusal);
    if (refusal === undefined) {
      setConfirmingTurnOff(false);
      toast('It’s off.');
    }
  }

  async function pause(paused: boolean): Promise<void> {
    const refusal = await toggle(true, paused);
    setActionError(refusal);
    if (refusal === undefined) {
      setConfirmingTurnOff(false);
      toast(paused ? 'It’s paused.' : 'It’s on again. Leads go on within a few minutes.');
    }
  }

  async function rename(name: string, description: string | null): Promise<string | undefined> {
    if (!accessToken || !workspaceId || !key) return SIGNED_OUT;
    if (!beginAction()) return BUSY;
    try {
      await saveQueueRef.current;
      const updated = await updateAutomationDetails(accessToken, workspaceId, key, {
        expectedRevision: revisionRef.current,
        name,
        description,
      });
      replaceDetail(updated);
      return undefined;
    } catch (caught) {
      if (caught instanceof BackendError && caught.code === 'revision_conflict') {
        return CONFLICT_RELOAD_MESSAGE;
      }
      return changeError(caught, 'rename the automation');
    } finally {
      endAction();
      if (isDirty && localDraft && saveStatus !== 'held' && !saveConflictRef.current)
        void persistDraft(localDraft);
    }
  }

  async function handleDiscardDraft(): Promise<void> {
    if (!accessToken || !workspaceId || !key || !data) return;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (!beginAction()) return;
    try {
      const lastSaved = await saveQueueRef.current;
      if ((lastSaved?.draft ?? data.detail.draft) !== null) {
        const updated = await discardAutomationDraft(accessToken, workspaceId, key);
        replaceDetail(updated, true);
      } else {
        setLocalDraft(initialDraftFromDetail(data.detail));
        setIsDirty(false);
      }
      setPast([]);
      setFuture([]);
      setSaveStatus('idle');
      setOpenId(undefined);
    } catch (caught) {
      setActionError(changeError(caught, 'discard the changes'));
    } finally {
      endAction();
    }
  }

  async function handleResetBuiltIn(): Promise<void> {
    if (!accessToken || !workspaceId || !key) return;
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (!beginAction()) return;
    try {
      await saveQueueRef.current;
      const updated = await resetAutomation(accessToken, workspaceId, key);
      replaceDetail(updated, true);
      setSaveStatus('saved');
      setOpenId(undefined);
    } catch (caught) {
      setActionError(changeError(caught, 'reset the automation'));
    } finally {
      endAction();
    }
  }

  async function handleSelectVersion(verNum: number | null): Promise<void> {
    const request = ++historyRequestRef.current;
    if (verNum === null || !accessToken || !workspaceId || !key) {
      setViewingHistoryVersion(undefined);
      return;
    }
    try {
      const response = await getAutomationVersion(accessToken, workspaceId, key, verNum);
      if (request !== historyRequestRef.current) return;
      const parsed = flowDraftSchemaFor('builtin').safeParse(response.version.definition);
      setViewingHistoryVersion({
        version: verNum,
        definition: parsed.success ? parsed.data : null,
      });
      setOpenId(undefined);
    } catch (caught) {
      if (request === historyRequestRef.current) {
        setActionError(changeError(caught, 'open that version'));
      }
    }
  }

  async function handleLoadRun(run: FlowRun) {
    if (!accessToken || !workspaceId || !key) throw new Error('signed_out');
    const [response, version] = await Promise.all([
      getAutomationRun(accessToken, workspaceId, key, run.id),
      run.version === null
        ? Promise.resolve(null)
        : getAutomationVersion(accessToken, workspaceId, key, run.version),
    ]);
    const parsed = flowDraftSchemaFor(data?.detail.automation.origin ?? 'custom').safeParse(
      version?.version.definition,
    );
    return { run: response.run, definition: parsed.success ? parsed.data : null };
  }

  async function handleLoadMoreRuns(): Promise<void> {
    if (!accessToken || !workspaceId || !key || !data?.runsNextBefore) return;
    setLoadingMoreRuns(true);
    try {
      const page = await listAutomationRuns(accessToken, workspaceId, key, {
        before: data.runsNextBefore,
      });
      mutate((current) => ({
        ...current,
        runs: [...current.runs, ...page.runs],
        runsNextBefore: page.nextBefore,
      }));
    } catch (caught) {
      setActionError(changeError(caught, 'load more history'));
    } finally {
      setLoadingMoreRuns(false);
    }
  }

  const back = (
    <Link
      className="inline-flex min-h-7 w-fit items-center gap-1.5 rounded-md text-[13px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      href={`/w/${workspaceSlug}/automations`}
    >
      <ArrowLeftIcon className="size-4" aria-hidden="true" />
      All automations
    </Link>
  );

  if (!key) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p role="alert" className="text-sm text-destructive">
          There is no such automation on this website.
        </p>
      </div>
    );
  }

  if (!data) {
    return error ? (
      <div className="flex flex-col items-start gap-2">
        {back}
        <p role="alert" className="text-sm text-destructive">
          {error === 'automation_not_found'
            ? 'This automation no longer exists. Go back to Automations and pick another one.'
            : describeError(failure, 'load the automation')}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    ) : (
      <LoadingSkeleton label="Loading the automation…" variant="flow" />
    );
  }

  const { detail } = data;
  const flow = detail.automation;
  // What is running now decides, not the draft.
  const liveCampaign = flow.enabled && Boolean(detail.active?.definition?.campaign);
  const title = flowTitle(flow);
  const viewingVersion = viewingHistoryVersion !== undefined;
  const canEdit = detail.canManage && !flow.archived && !viewingVersion;
  const workingDraft = localDraft ?? initialDraftFromDetail(detail);
  const hasChanges = detail.draft !== null || isDirty;

  function travel(direction: 'undo' | 'redo') {
    const undo = direction === 'undo';
    const stack = undo ? past : future;
    const target = stack.at(-1);
    if (!target || actionBusyRef.current || saveConflictRef.current) return;
    (undo ? setPast : setFuture)(stack.slice(0, -1));
    (undo ? setFuture : setPast)((values) => [...values, workingDraft]);
    if (openId && openId !== 'trigger' && !findStepById(target.steps, openId)) setOpenId(undefined);
    scheduleAutosave(target, false);
  }

  const shown: FlowDefinition | FlowDraft | null = viewingHistoryVersion
    ? viewingHistoryVersion.definition
    : canEdit
      ? workingDraft
      : (detail.draft?.definition ?? detail.active?.definition ?? null);

  const check = flowDefinitionSchemaFor(flow.origin).safeParse(workingDraft);
  // What the site said about the saved draft holds until the next edit.
  const siteIssues = isDirty
    ? []
    : (detail.draft?.issues ?? (flow.needsAttention ? [flow.needsAttention] : []));
  const issues: CardIssue[] = viewingVersion
    ? []
    : [
        ...(canEdit && !check.success ? check.error.issues.map(schemaIssue) : []),
        ...[...siteIssues, ...serverIssues]
          .filter((issue) => !REPUBLISH_FIXES.has(issue.code))
          .map(siteIssue),
        // No steps yet is the status bar's to say; the start's own card is fine.
      ].filter(({ path }) => path !== 'steps' || workingDraft.steps.length > 0);
  const problems = problemIds(workingDraft, issues);
  const ready = check.success && problems.length === 0;
  const needsLeadsRole =
    !canManageLeads &&
    hasStep(workingDraft.steps, ['assign_lead', 'update_lead', 'create_task', 'send_data']);
  const emailsCustomers = hasStep(workingDraft.steps, CUSTOMER_EMAIL_STEPS);
  const needsRepublish =
    flow.needsAttention !== null && REPUBLISH_FIXES.has(flow.needsAttention.code);
  const unreadable =
    detail.active !== null &&
    detail.active.definition === null &&
    detail.draft?.definition == null &&
    !isDirty;

  const state: FlowState = flow.archived
    ? 'archived'
    : viewingVersion
      ? 'version'
      : flow.enabled
        ? hasChanges || needsRepublish
          ? 'on-changed'
          : 'on'
        : flow.activeVersion === null || hasChanges || needsRepublish
          ? 'off-changed'
          : 'off';

  function showMissing() {
    setTab('steps');
    // Closed first, so a card that is already open is brought into view again.
    setOpenId(undefined);
    setTimeout(() => {
      const addFirst = document.querySelector<HTMLElement>('[data-first-step]');
      if (problems.length === 0 && addFirst) addFirst.click();
      else setOpenId(problems[0] ?? 'trigger');
    }, 0);
  }

  /** Turning on asks first when customers will get email; everything else just starts. */
  function startOrAsk() {
    setActionError(undefined);
    if (emailsCustomers) setConfirmingTurnOn(true);
    else if (state === 'off') void turnOn();
    else void publish(true);
  }

  function applyVersion() {
    const definition = viewingHistoryVersion?.definition;
    if (!definition) return;
    setViewingHistoryVersion(undefined);
    scheduleAutosave(definitionToDraft(definition));
  }

  const saveText = canEdit ? SAVE_TEXT[saveStatus] : '';
  const editor: FlowStepsEditor | undefined =
    canEdit && !actionBusy
      ? {
          draft: workingDraft,
          site: { workspaceSlug, catalog: data.catalog, names, onChoicesChanged },
          openId,
          onOpen: setOpenId,
          onChange: (next) => scheduleAutosave(next),
        }
      : undefined;
  const historyDisabled = actionBusy || saveStatus === 'conflict';

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {back}

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
          {flow.description ? (
            <p className="text-sm text-muted-foreground">{flow.description}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <span role="status" className="mr-2 text-sm text-muted-foreground empty:mr-0">
            {saveText}
          </span>
          {canEdit ? (
            <>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Undo"
                title="Undo"
                disabled={past.length === 0 || historyDisabled}
                onClick={() => travel('undo')}
              >
                <Undo2Icon aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Redo"
                title="Redo"
                disabled={future.length === 0 || historyDisabled}
                onClick={() => travel('redo')}
              >
                <Redo2Icon aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!check.success || actionBusy}
                title={check.success ? undefined : 'Fill in what is missing first'}
                onClick={() => setDialog('test')}
              >
                <PlayIcon aria-hidden="true" />
                Test
              </Button>
            </>
          ) : null}
          {detail.canManage && !flow.archived ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="icon" variant="ghost" aria-label="More">
                  <EllipsisIcon aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onSelect={() => setDialog('rename')}>
                  <PencilIcon aria-hidden="true" />
                  Rename
                </DropdownMenuItem>
                {detail.versions.some((version) => version.status !== 'draft') ? (
                  <DropdownMenuItem onSelect={() => setDialog('versions')}>
                    <HistoryIcon aria-hidden="true" />
                    Earlier versions
                  </DropdownMenuItem>
                ) : null}
                {flow.origin === 'builtin' ? (
                  <DropdownMenuItem
                    disabled={!canEdit || actionBusy}
                    onSelect={() => void handleResetBuiltIn()}
                  >
                    <RotateCcwIcon aria-hidden="true" />
                    Go back to the original
                  </DropdownMenuItem>
                ) : (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setDialog('archive')}>
                      <ArchiveIcon aria-hidden="true" />
                      Archive
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </header>

      {saveErrorText ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <p role="alert" className="text-sm text-destructive">
            {saveErrorText}
          </p>
          {saveStatus === 'conflict' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setPast([]);
                setFuture([]);
                saveConflictRef.current = false;
                setIsDirty(false);
                setSaveStatus('idle');
                setSaveErrorText(undefined);
                setActionError(undefined);
                void reload();
              }}
            >
              Reload
            </Button>
          ) : saveStatus === 'error' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void persistDraft(workingDraft)}
            >
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}

      <FlowStatusBar
        state={state}
        neverLive={flow.activeVersion === null}
        version={viewingHistoryVersion?.version}
        problemCount={problems.length}
        needsStep={problems.length === 0 && workingDraft.steps.length === 0}
        ready={ready}
        busy={actionBusy}
        blockedReason={
          !detail.canManage
            ? NEEDS_INTEGRATIONS
            : needsLeadsRole && (state === 'on-changed' || state === 'off-changed')
              ? NEEDS_LEADS_FOR_ACTIVATION
              : saveStatus === 'conflict' && state !== 'on'
                ? 'Reload first.'
                : undefined
        }
        canManage={detail.canManage}
        attention={
          needsRepublish && flow.needsAttention ? siteIssue(flow.needsAttention).text : undefined
        }
        canDiscard={hasChanges && flow.activeVersion !== null}
        canUseVersion={viewingHistoryVersion?.definition != null}
        onShowMissing={showMissing}
        onTurnOn={startOrAsk}
        onTurnOff={() => (liveCampaign ? setConfirmingTurnOff(true) : void turnOff())}
        paused={liveCampaign || flow.paused ? flow.paused : undefined}
        onPause={(paused) => void pause(paused)}
        onPublish={() => void publish(false)}
        onDiscard={() => void handleDiscardDraft()}
        onUseVersion={applyVersion}
        onLeaveVersion={() => void handleSelectVersion(null)}
        onRestore={() =>
          void onRestore().then((refusal) => {
            setActionError(refusal);
          })
        }
      />

      {actionError && !confirmingTurnOn && !confirmingTurnOff ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}
      {data.warnings.map((warning) => (
        <Notice
          key={`${warning.event.kind}:${warning.event.leadType}:${
            warning.event.kind === 'stage_entered' ? warning.event.stage : ''
          }`}
        >
          {overlapText(warning, names)}
        </Notice>
      ))}

      {flow.activeVersion === null || viewingVersion ? null : (
        <>
          <FlowLeadsPanel counts={leadCounts.data} flowKey={key} />
          {detail.active?.definition?.campaign ? (
            <SequencePeople
              workspaceSlug={workspaceSlug}
              flowKey={key}
              catalog={data.catalog}
              onChanged={() => {
                void leadCounts.reload();
                void stats.reload();
              }}
            />
          ) : null}
        </>
      )}

      <Tabs value={tab} onValueChange={(next) => setTab(next === 'history' ? 'history' : 'steps')}>
        <TabsList>
          <TabsTrigger value="steps">Steps</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="steps" className="pt-3">
          {unreadable || shown === null ? (
            <Notice>
              {viewingVersion
                ? 'That version can no longer be read.'
                : 'This automation can no longer be read, so it cannot run.'}
            </Notice>
          ) : (
            <section
              aria-label="Automation canvas"
              className={wide ? undefined : 'crm-flow-canvas rounded-xl border p-3 sm:p-5'}
            >
              {wide ? (
                <FlowCanvas
                  definition={shown}
                  names={names}
                  issues={issues}
                  stats={stats.data}
                  editor={editor}
                />
              ) : (
                <div
                  className={
                    hasStep(shown.steps, ['if_else']) ? 'mx-auto max-w-5xl' : 'mx-auto max-w-2xl'
                  }
                >
                  <FlowSteps
                    definition={shown}
                    names={names}
                    issues={issues}
                    stats={stats.data}
                    editor={editor}
                  />
                </div>
              )}
            </section>
          )}
        </TabsContent>
        <TabsContent value="history" className="pt-3">
          <AutomationRuns
            workspaceSlug={workspaceSlug}
            runs={data.runs}
            definition={detail.active?.definition ?? workingDraft}
            names={names}
            definitionVersion={detail.active?.version}
            onLoadRun={handleLoadRun}
            nextBefore={data.runsNextBefore}
            loadingMore={loadingMoreRuns}
            onLoadMore={handleLoadMoreRuns}
          />
        </TabsContent>
      </Tabs>

      <TurnOnDialog
        open={confirmingTurnOn}
        title={title}
        emails={customerEmails(workingDraft.steps, names)}
        sentence={
          workingDraft.trigger
            ? `${describeTrigger(workingDraft.trigger, names)}: ${lowerFirst(
                describeSteps(workingDraft.steps, names),
              )}`
            : ''
        }
        builtIn={flow.origin === 'builtin'}
        busy={actionBusy}
        error={actionError}
        onConfirm={() => void (state === 'off' ? turnOn() : publish(true))}
        onClose={() => {
          setConfirmingTurnOn(false);
          setActionError(undefined);
        }}
      />
      <TurnOffDialog
        open={confirmingTurnOff}
        title={title}
        paused={flow.paused}
        busy={actionBusy}
        error={actionError}
        onPause={() => void pause(true)}
        onTurnOff={() => void turnOff()}
        onClose={() => {
          setConfirmingTurnOff(false);
          setActionError(undefined);
        }}
      />
      {dialog === 'test' && check.success ? (
        <FlowTestDialog
          definition={check.data}
          names={names}
          email={staff.email}
          onRun={async (request) => {
            if (!accessToken || !workspaceId) throw new Error('signed_out');
            return testAutomation(accessToken, workspaceId, key, {
              ...request,
              definition: check.data,
            });
          }}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === 'rename' ? (
        <RenameDialog
          name={title}
          description={flow.description}
          onRename={rename}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      <ArchiveDialog
        open={dialog === 'archive'}
        title={title}
        onArchive={onArchive}
        onClose={() => setDialog(undefined)}
      />
      <Dialog open={dialog === 'versions'} onOpenChange={(open) => !open && setDialog(undefined)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Earlier versions</DialogTitle>
            <DialogDescription>
              Every time changes are made live, the version before is kept here.
            </DialogDescription>
          </DialogHeader>
          <ul className="divide-y rounded-lg border text-sm">
            {detail.versions
              .filter((version) => version.status !== 'draft')
              .map((version) => (
                <li key={version.version} className="flex items-center gap-3 px-3 py-2">
                  <span className="mr-auto">
                    Version {version.version}
                    <span className="block text-muted-foreground">
                      {version.status === 'active' ? 'Live now' : 'Earlier'}
                      {version.activatedAt ? `, from ${dateTimeLabel(version.activatedAt)}` : ''}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Look at version ${version.version}`}
                    onClick={() => {
                      setDialog(undefined);
                      setTab('steps');
                      void handleSelectVersion(version.version);
                    }}
                  >
                    Look
                  </Button>
                </li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Asks before archiving: it stops everything, and can be undone. */
function ArchiveDialog({
  open,
  title,
  onArchive,
  onClose,
}: {
  open: boolean;
  title: string;
  onArchive(): Promise<string | undefined>;
  onClose(): void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  async function archive() {
    setBusy(true);
    setMessage(undefined);
    const refusal = await onArchive();
    setBusy(false);
    if (refusal === undefined) onClose();
    else setMessage(refusal);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive “{title}”?</DialogTitle>
          <DialogDescription>
            It is turned off, and anything it is waiting to do is cancelled. You can restore it
            later from the bottom of the list.
          </DialogDescription>
        </DialogHeader>
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => void archive()}
          >
            {busy ? 'Archiving…' : 'Archive'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
