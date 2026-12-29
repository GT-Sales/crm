'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { SavedView } from '@gt-sales/contracts';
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
  Popover,
  PopoverTrigger,
} from '@gt-sales/ui';
import {
  BookmarkIcon,
  ChevronDownIcon,
  PencilIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from 'lucide-react';

import { BarButton, MenuItem, MenuLabel, MenuPanel, MenuSeparator } from '../crm/menu';
import { MenuSection, TOOLBAR_BUTTON, TOOLBAR_ICON, TOOLBAR_LABEL } from './inbox-controls';

/**
 * Every callback that can fail resolves to the message to show (the inbox
 * turns the backend's error into words) or to `undefined` on success.
 */
export interface SavedViewSwitcherProps {
  /** Icon trigger with saving actions inside its menu, for the compact inbox header. */
  compact?: boolean;
  display?: { layout: ReactNode; settings: ReactNode };
  views: readonly SavedView[];
  /** The view the list was opened from; `undefined` is "All leads", the unsaved default. */
  activeViewId: string | undefined;
  /** The list differs from the saved view (or, on All leads, from the default). */
  dirty: boolean;
  /** How many leads the view matches, when that is known. */
  total?: number | undefined;
  onSelect(viewId: string | undefined): void;
  onSave(): Promise<string | undefined>;
  onSaveAs(name: string): Promise<string | undefined>;
  onRename(view: SavedView, name: string): Promise<string | undefined>;
  onDelete(view: SavedView): Promise<string | undefined>;
}

type DialogState =
  { kind: 'saveAs' } | { kind: 'rename'; view: SavedView } | { kind: 'delete'; view: SavedView };

/** A small dialog with one labelled name field; stays open and shows the message when refused. */
function NameDialog({
  title,
  description,
  submitLabel,
  initialName,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  submitLabel: string;
  initialName: string;
  onSubmit(name: string): Promise<string | undefined>;
  onClose(): void;
}) {
  const [name, setName] = useState(initialName);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage(undefined);
    const failure = await onSubmit(trimmed);
    setBusy(false);
    if (failure === undefined) onClose();
    else setMessage(failure);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-sm font-medium">
            View name
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={60}
              autoComplete="off"
              autoFocus
            />
          </label>
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed || busy}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  view,
  onDelete,
  onClose,
}: {
  view: SavedView;
  onDelete(view: SavedView): Promise<string | undefined>;
  onClose(): void;
}) {
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setMessage(undefined);
    const failure = await onDelete(view);
    setBusy(false);
    if (failure === undefined) onClose();
    else setMessage(failure);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete view</DialogTitle>
          <DialogDescription>
            “{view.name}” will be removed from your saved views. The leads are not affected.
          </DialogDescription>
        </DialogHeader>
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={confirm}>
            Delete view
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The active saved view (or "All leads") as a menu
 * of the viewer's own views, and, while the list differs from the saved view,
 * a dirty dot with "Save" (the view itself) and "Save as new view". The inbox
 * also supplies layout and display settings for the same popover.
 */
export function SavedViewSwitcher({
  compact = false,
  display,
  views,
  activeViewId,
  dirty,
  total,
  onSelect,
  onSave,
  onSaveAs,
  onRename,
  onDelete,
}: SavedViewSwitcherProps) {
  const unsavedId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>();
  const active = views.find((view) => view.id === activeViewId);

  function choose(viewId: string | undefined) {
    setMenuOpen(false);
    setMessage(undefined);
    onSelect(viewId);
  }

  function openDialog(next: DialogState) {
    setMenuOpen(false);
    setDialog(next);
  }

  async function save() {
    setSaving(true);
    setMessage(undefined);
    const failure = await onSave();
    setSaving(false);
    setMessage(failure);
  }

  const saveControls = dirty ? (
    <>
      {active ? (
        <BarButton disabled={saving} onClick={save}>
          Save
        </BarButton>
      ) : null}
      <BarButton onClick={() => openDialog({ kind: 'saveAs' })}>Save as new view</BarButton>
    </>
  ) : null;

  const viewItems = (
    <>
      <MenuItem selected={active === undefined} onClick={() => choose(undefined)}>
        All leads
      </MenuItem>
      {!display && views.length > 0 ? (
        <>
          <MenuSeparator />
          <MenuLabel>Saved views</MenuLabel>
        </>
      ) : null}
      {views.map((view) => (
        <div key={view.id} className="flex items-center gap-0.5">
          <MenuItem
            selected={view.id === active?.id}
            className="min-w-0 flex-1"
            onClick={() => choose(view.id)}
          >
            <span className="truncate">{view.name}</span>
          </MenuItem>
          <button
            type="button"
            aria-label={`Rename ${view.name}`}
            className="grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => openDialog({ kind: 'rename', view })}
          >
            <PencilIcon aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`Delete ${view.name}`}
            className="grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => openDialog({ kind: 'delete', view })}
          >
            <Trash2Icon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      ))}
    </>
  );

  return (
    <div className="flex items-center gap-1">
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          {display ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Display"
              aria-describedby={dirty ? unsavedId : undefined}
              title={`Display · ${active?.name ?? 'All leads'}`}
              className={TOOLBAR_BUTTON}
            >
              <SlidersHorizontalIcon aria-hidden="true" className={TOOLBAR_ICON} />
              <span aria-hidden="true" className={TOOLBAR_LABEL}>
                Display
              </span>
              {dirty ? (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background"
                  />
                  <span id={unsavedId} className="sr-only">
                    Unsaved changes
                  </span>
                </>
              ) : null}
            </Button>
          ) : (
            <BarButton
              aria-label={compact ? 'Saved views' : undefined}
              title={compact ? `Saved views: ${active?.name ?? 'All leads'}` : undefined}
              className={
                compact
                  ? 'relative h-8 w-8 justify-center gap-1.5 rounded-(--aui-radius) border p-0 text-muted-foreground xl:w-auto xl:px-2.5'
                  : 'text-foreground'
              }
            >
              {compact ? (
                <>
                  <BookmarkIcon aria-hidden="true" />
                  <span aria-hidden="true" className="hidden text-[13px] font-medium xl:inline">
                    Views
                  </span>
                </>
              ) : (
                <span className="max-w-48 truncate">{active?.name ?? 'All leads'}</span>
              )}
              {dirty ? (
                <>
                  <span
                    aria-hidden="true"
                    className={
                      compact
                        ? 'absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background'
                        : 'size-1.5 rounded-full bg-primary'
                    }
                  />
                  <span className="sr-only">Unsaved changes</span>
                </>
              ) : null}
              {!compact && total !== undefined ? (
                <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
                  {total}
                </span>
              ) : null}
              {compact ? null : <ChevronDownIcon aria-hidden="true" />}
            </BarButton>
          )}
        </PopoverTrigger>
        <MenuPanel
          align="end"
          aria-label={display ? 'Display' : 'Saved views'}
          className={cn(
            'overflow-y-auto',
            display
              ? 'max-h-[min(70svh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] rounded-xl p-2'
              : 'max-h-96 w-64',
          )}
        >
          {display ? (
            <>
              {display.layout}
              <div className="mt-1.5">
                <MenuSection
                  icon={BookmarkIcon}
                  title="Saved views"
                  summary={active?.name ?? 'All leads'}
                >
                  {viewItems}
                </MenuSection>
              </div>
            </>
          ) : (
            viewItems
          )}
          {(compact || display) && saveControls ? (
            <div
              className={
                display
                  ? 'flex flex-wrap gap-1 px-1 pb-1'
                  : 'mt-1 flex flex-col items-start gap-1 border-t pt-1'
              }
            >
              {saveControls}
            </div>
          ) : null}
          {(compact || display) && message ? (
            <p role="alert" className="px-2 py-1 text-xs text-destructive">
              {message}
            </p>
          ) : null}
          {display ? <div className="mt-1 border-t pt-1">{display.settings}</div> : null}
        </MenuPanel>
      </Popover>

      {compact || display ? null : saveControls}
      {!compact && !display && message ? (
        <span role="alert" className="text-[12px] text-destructive">
          {message}
        </span>
      ) : null}

      {dialog?.kind === 'saveAs' ? (
        <NameDialog
          title="Save as new view"
          description="Saves the current filters, sort and columns. Only you can see your views."
          submitLabel="Save view"
          initialName=""
          onSubmit={onSaveAs}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'rename' ? (
        <NameDialog
          title="Rename view"
          description="Only the name changes; the view’s filters stay as saved."
          submitLabel="Rename"
          initialName={dialog.view.name}
          onSubmit={(name) => onRename(dialog.view, name)}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteDialog view={dialog.view} onDelete={onDelete} onClose={() => setDialog(undefined)} />
      ) : null}
    </div>
  );
}
