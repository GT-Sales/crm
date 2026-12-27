'use client';

import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import {
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FlagIcon,
  MailIcon,
  MicIcon,
  PhoneIcon,
} from 'lucide-react';
import {
  APPLICATION_AVAILABILITY_LABELS,
  APPLICATION_HEARD_FROM_LABELS,
  APPLICATION_JOIN_WHEN_LABELS,
  JOB_APPLICATION_STAGES,
  JOB_APPLICATION_STAGE_LABELS,
  type JobApplicationDetail,
  type JobApplicationFile,
  type JobApplicationStage,
  type JobApplicationSummary,
} from '@gt-sales/contracts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Textarea,
} from '@gt-sales/ui';

import {
  BackendError,
  addJobApplicationNote,
  createJobApplicationFileLink,
  eraseJobApplication,
  getJobApplication,
  updateJobApplicationStage,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { downloadNavigation } from '../../lib/file-links';
import { keptApplications, keptKey } from '../../lib/kept-screens';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { stageVariant } from './applications-view';
import { RejectDialog } from './reject-dialog';
import { saveStage } from './stage-moves';

const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * One application: contact, answers, the CV and voice note, the stage, notes
 * and the same person's other applications. File links are short-lived and
 * fetched when asked for, never kept in the list.
 *
 * Opened from the list, its row (`summary`) fills in who it is and the stage
 * at once; the answers, files and notes follow when they arrive.
 */
export function ApplicationDetail({
  workspaceId,
  applicationId,
  summary,
  onChange,
  onOpen,
  onErased,
  fullPage = false,
}: {
  fullPage?: boolean;
  workspaceId: string;
  applicationId: string;
  summary?: JobApplicationSummary | undefined;
  onChange?(summary: JobApplicationSummary): void;
  onOpen(id: string): void;
  /** After an erasure request is carried out: the list drops it and the panel closes. */
  onErased(id: string): void;
}): JSX.Element {
  const { accessToken } = useStaffSession();
  const load = useMemo(
    () =>
      accessToken ? () => getJobApplication(accessToken, workspaceId, applicationId) : undefined,
    [accessToken, workspaceId, applicationId],
  );
  const resource = useResource(load, undefined, {
    store: keptApplications,
    key: keptKey(workspaceId, applicationId),
  });
  const [actionError, setActionError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [askReject, setAskReject] = useState(false);
  const [confirmErase, setConfirmErase] = useState(false);

  const [note, setNote] = useState('');
  // A note on its way, in the list at once.
  const [savingNote, setSavingNote] = useState<string>();
  // The stage just picked, shown until the application comes back with it.
  const [picked, setPicked] = useState<JobApplicationStage>();

  const application = resource.data?.application;
  // A move made on the board since the application was read is on its row first.
  const head: JobApplicationSummary | undefined =
    application && summary && summary.version >= application.version
      ? { ...application, stage: summary.stage, version: summary.version }
      : (application ?? summary);
  const headVersion = head?.version;
  useEffect(() => setPicked(undefined), [headVersion]);
  const shownStage = picked ?? head?.stage;

  const replace = useCallback(
    (next: JobApplicationDetail) => {
      resource.mutate((current) => {
        // A note's answer can be older than a stage saved meanwhile.
        const { stage, version } = current.application;
        return {
          ...current,
          application: version > next.version ? { ...next, stage, version } : next,
        };
      });
      onChange?.(next);
    },
    [resource, onChange],
  );

  const setStage = async (stage: JobApplicationStage) => {
    if (!accessToken || !head || shownStage === stage) return;
    setPicked(stage);
    setActionError(undefined);
    try {
      const saved = await saveStage(head, stage, (body) =>
        updateJobApplicationStage(accessToken, workspaceId, applicationId, body),
      );
      if (!saved) return;
      replace(saved);
      setPicked(undefined);
    } catch (error) {
      setPicked(undefined);
      setActionError(
        error instanceof BackendError && error.code === 'version_conflict'
          ? 'Someone else changed this application. The latest version is loaded; try again.'
          : describeError(error, 'change the stage'),
      );
      await resource.reload();
    }
  };

  /** Rejecting is asked about first: it can mail the applicant. */
  const pickStage = (stage: JobApplicationStage) => {
    if (stage === 'rejected' && shownStage !== 'rejected') setAskReject(true);
    else void setStage(stage);
  };

  const saveNote = async () => {
    if (!accessToken || !application || savingNote !== undefined || note.trim() === '') return;
    setSavingNote(note);
    setNote('');
    setActionError(undefined);
    try {
      const answer = await addJobApplicationNote(accessToken, workspaceId, application.id, note);
      replace(answer.application);
    } catch (error) {
      // The words go back in the box, ahead of anything typed since.
      setNote((typed) => (typed === '' ? note : `${note}\n${typed}`));
      setActionError(describeError(error, 'save the note'));
    } finally {
      setSavingNote(undefined);
    }
  };

  const erase = async () => {
    if (!accessToken || !application) return;
    setBusy(true);
    setActionError(undefined);
    try {
      await eraseJobApplication(accessToken, workspaceId, application.id);
      onErased(application.id);
    } catch (error) {
      setActionError(describeError(error, 'erase the application'));
      setBusy(false);
    }
  };

  if (resource.error && !application) {
    return (
      <p role="alert" className="px-4 text-sm text-destructive">
        {describeError(resource.failure, 'load the application')}
      </p>
    );
  }
  if (!head) return <LoadingSkeleton label="Loading the application…" variant="record" />;

  const cv = application?.files.find((file) => file.documentType === 'cv');
  const voice = application?.files.find((file) => file.documentType === 'voice_note');

  const Heading = fullPage ? 'h1' : 'h3';
  const SectionHeading = fullPage ? 'h2' : 'h4';
  return (
    <div
      className={
        fullPage
          ? 'grid min-w-0 items-start gap-4 text-sm lg:grid-cols-2 [&>section]:min-w-0 [&>section]:rounded-xl [&>section]:border [&>section]:bg-card [&>section]:p-5 [&>section]:shadow-sm'
          : 'flex min-w-0 flex-col gap-3 p-1 text-sm [&>section+section]:border-t [&>section+section]:pt-3'
      }
    >
      <section className="flex flex-col gap-3">
        <div className="space-y-1">
          <Heading className="text-2xl leading-tight font-semibold tracking-tight wrap-anywhere">
            {head.fullName}
          </Heading>
          <p className="font-medium wrap-anywhere">{head.jobTitle}</p>
          <p className="text-xs text-muted-foreground">
            Applied{' '}
            <time dateTime={head.submittedAt}>{dateFormat.format(new Date(head.submittedAt))}</time>
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-[13px]">
          <a
            className="inline-flex min-w-0 items-start gap-2 underline-offset-4 hover:underline"
            href={`mailto:${head.email}`}
          >
            <MailIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="wrap-anywhere">{head.email}</span>
          </a>
          <a
            className="inline-flex min-w-0 items-start gap-2 underline-offset-4 hover:underline"
            href={`tel:${head.phone.replace(/[^+0-9]/g, '')}`}
          >
            <PhoneIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="wrap-anywhere">{head.phone}</span>
          </a>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeading className="font-semibold">Stage</SectionHeading>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Stage">
          {JOB_APPLICATION_STAGES.map((stage) => (
            <Button
              key={stage}
              size="sm"
              variant={shownStage === stage ? 'default' : 'outline'}
              aria-pressed={shownStage === stage}
              onClick={() => pickStage(stage)}
            >
              {JOB_APPLICATION_STAGE_LABELS[stage]}
            </Button>
          ))}
        </div>
        <RejectDialog
          name={askReject ? head.fullName : undefined}
          onCancel={() => setAskReject(false)}
          onConfirm={() => {
            setAskReject(false);
            void setStage('rejected');
          }}
        />
      </section>

      {actionError ? (
        <p role="alert" className="col-span-full text-destructive">
          {actionError}
        </p>
      ) : null}

      {application ? (
        <>
          <section className="flex flex-col gap-3">
            <SectionHeading className="font-semibold">Answers</SectionHeading>
            <div className="grid gap-3 rounded-lg border bg-muted/20 p-3">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {application.screeningQuestion ? (
                  <div>
                    <dt className="text-xs text-muted-foreground">Screening</dt>
                    <dd className="mt-1">
                      <Badge
                        variant={
                          application.answers.screeningAnswer === 'no' ? 'destructive' : 'secondary'
                        }
                      >
                        {application.answers.screeningAnswer === 'no' ? (
                          <>
                            <FlagIcon aria-hidden="true" className="size-3" />
                            No
                          </>
                        ) : application.answers.screeningAnswer === 'yes' ? (
                          'Yes'
                        ) : (
                          'Not given'
                        )}
                      </Badge>
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-muted-foreground">Availability</dt>
                  <dd className="mt-0.5 font-medium">
                    {application.answers.availability
                      ? APPLICATION_AVAILABILITY_LABELS[application.answers.availability]
                      : 'Not given'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Can join</dt>
                  <dd className="mt-0.5 font-medium">
                    {APPLICATION_JOIN_WHEN_LABELS[application.answers.joinWhen]}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Heard about us</dt>
                  <dd className="mt-0.5 font-medium">
                    {APPLICATION_HEARD_FROM_LABELS[application.answers.heardFrom]}
                  </dd>
                </div>
              </dl>
              {application.screeningQuestion ? (
                // The question they answered, as they saw it: folded away until asked for.
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer hover:text-foreground">
                    Show the screening question
                  </summary>
                  <p className="mt-1 wrap-anywhere text-foreground">
                    {application.screeningQuestion}
                  </p>
                </details>
              ) : null}
              <dl className="border-t pt-3">
                <dt className="text-xs text-muted-foreground">Skills and experience</dt>
                <dd
                  className={
                    application.answers.skills
                      ? 'mt-0.5 wrap-anywhere whitespace-pre-wrap'
                      : 'mt-0.5 text-muted-foreground'
                  }
                >
                  {application.answers.skills || 'Not given'}
                </dd>
              </dl>
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <SectionHeading className="font-semibold">Files</SectionHeading>
            {cv ? (
              <FileRow
                workspaceId={workspaceId}
                applicationId={application.id}
                file={cv}
                label="CV"
              />
            ) : (
              <p className="text-muted-foreground">No CV.</p>
            )}
            {voice ? (
              <VoiceNote workspaceId={workspaceId} applicationId={application.id} file={voice} />
            ) : (
              <p className="text-muted-foreground">No voice note.</p>
            )}
          </section>

          {application.alsoApplied.length > 0 ? (
            <section className="flex flex-col gap-2">
              <SectionHeading className="font-semibold">Also applied for</SectionHeading>
              <ul className="flex flex-col gap-1">
                {application.alsoApplied.map((other) => (
                  <li key={other.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button
                      type="button"
                      className="text-left wrap-anywhere underline-offset-4 hover:underline"
                      onClick={() => onOpen(other.id)}
                    >
                      {other.jobTitle}
                    </button>
                    <span className="text-muted-foreground">
                      {dateFormat.format(new Date(other.submittedAt))}
                    </span>
                    <Badge variant={stageVariant(other.stage)}>
                      {JOB_APPLICATION_STAGE_LABELS[other.stage]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="flex flex-col gap-2">
            <SectionHeading className="font-semibold">Notes</SectionHeading>
            {application.notes.length === 0 && savingNote === undefined ? (
              <p className="text-muted-foreground">No notes yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {savingNote === undefined ? null : (
                  <li className="rounded-md border p-2 text-muted-foreground" aria-busy="true">
                    <p className="wrap-anywhere whitespace-pre-wrap">{savingNote}</p>
                    <p className="mt-1 text-xs">Saving…</p>
                  </li>
                )}
                {application.notes.map((item) => (
                  <li key={item.id} className="rounded-md border p-2">
                    <p className="wrap-anywhere whitespace-pre-wrap">{item.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.authorName ?? 'A former member'} ·{' '}
                      {dateFormat.format(new Date(item.createdAt))}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <label className="sr-only" htmlFor="application-note">
              New note
            </label>
            <Textarea
              id="application-note"
              placeholder="Add a note for the team"
              maxLength={4000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div>
              <Button
                size="sm"
                disabled={busy || savingNote !== undefined || note.trim() === ''}
                onClick={() => void saveNote()}
              >
                Add note
              </Button>
            </div>
          </section>

          <section className="flex flex-col gap-2 border-t pt-4">
            <SectionHeading className="font-semibold">Erase on request</SectionHeading>
            <p className="text-xs text-muted-foreground">Consent: {application.consentVersion}</p>
            {confirmErase ? (
              <>
                <p>
                  This permanently deletes {application.fullName}’s application: answers, notes, CV,
                  voice note and any unsent email. It cannot be undone.
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void erase()}
                  >
                    Erase permanently
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmErase(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            ) : (
              <div>
                <Button size="sm" variant="outline" onClick={() => setConfirmErase(true)}>
                  Erase application…
                </Button>
              </div>
            )}
          </section>
        </>
      ) : (
        <LoadingSkeleton label="Loading the application…" variant="record" />
      )}
    </div>
  );
}

function useFileLink(workspaceId: string, applicationId: string, file: JobApplicationFile) {
  const { accessToken } = useStaffSession();
  return useCallback(
    async (disposition: 'inline' | 'attachment') => {
      if (!accessToken) throw new Error('signed_out');
      const answer = await createJobApplicationFileLink(
        accessToken,
        workspaceId,
        applicationId,
        file.id,
        disposition,
      );
      return answer.url;
    },
    [accessToken, workspaceId, applicationId, file.id],
  );
}

function FileRow({
  workspaceId,
  applicationId,
  file,
  label,
}: {
  workspaceId: string;
  applicationId: string;
  file: JobApplicationFile;
  label: string;
}): JSX.Element {
  const link = useFileLink(workspaceId, applicationId, file);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string>();
  const mediaLabel =
    file.mediaType === 'application/msword'
      ? 'DOC'
      : file.mediaType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ? 'DOCX'
        : (file.mediaType.split('/')[1]?.toUpperCase() ?? file.mediaType);
  const metadata = `${mediaLabel} · ${sizeLabel(file.sizeBytes)}`;

  async function download() {
    setDownloadError(undefined);
    setDownloading(true);
    try {
      downloadNavigation.open(await link('attachment'));
    } catch (failure) {
      setDownloadError(describeError(failure, 'download the file'));
    } finally {
      setDownloading(false);
    }
  }

  const downloadButton = (variant: 'outline' | 'ghost') => (
    <Button size="sm" variant={variant} disabled={downloading} onClick={() => void download()}>
      <DownloadIcon aria-hidden="true" />
      Download
    </Button>
  );
  const downloadMessage = downloadError ? (
    <p role="alert" className="text-sm text-destructive">
      {downloadError}
    </p>
  ) : null;

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium">{label}</p>
            <p className="text-xs text-muted-foreground">{metadata}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline">
                <EyeIcon aria-hidden="true" />
                Open
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-5xl sm:p-6">
              <DialogHeader className="pr-8 text-left">
                <DialogTitle>{label} preview</DialogTitle>
                <DialogDescription>{metadata}</DialogDescription>
              </DialogHeader>
              {previewOpen ? (
                <FilePreview label={label} mediaType={file.mediaType} link={link} />
              ) : null}
              {downloadMessage}
              <DialogFooter>{downloadButton('outline')}</DialogFooter>
            </DialogContent>
          </Dialog>
          {downloadButton('ghost')}
        </div>
      </div>
      {!previewOpen ? downloadMessage : null}
    </div>
  );
}

function FilePreview({
  label,
  mediaType,
  link,
}: {
  label: string;
  mediaType: JobApplicationFile['mediaType'];
  link(disposition: 'inline'): Promise<string>;
}): JSX.Element {
  const pdf = mediaType === 'application/pdf';
  const canPreview =
    mediaType.startsWith('image/') || (pdf && navigator.pdfViewerEnabled !== false);
  const load = useMemo(() => (canPreview ? () => link('inline') : undefined), [canPreview, link]);
  const preview = useResource(load);
  const [failed, setFailed] = useState(false);

  if (!canPreview || failed) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        This file can’t be previewed in your browser. Download it to view it.
      </p>
    );
  }
  if (preview.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {describeError(preview.failure, 'load the file preview')}
      </p>
    );
  }
  if (!preview.data) return <LoadingSkeleton label="Loading file preview…" />;
  const previewLabel = `${label} document`;
  if (pdf) {
    return (
      <iframe
        src={preview.data}
        title={previewLabel}
        className="h-[70dvh] w-full rounded-md border"
        onError={() => setFailed(true)}
      />
    );
  }
  // Private signed URLs go directly to the browser's image viewer.
  return (
    <img
      src={preview.data}
      alt={previewLabel}
      className="max-h-[70dvh] w-full rounded-md bg-muted object-contain"
      onError={() => setFailed(true)}
    />
  );
}

/** The voice note in a player; its short-lived link is fetched when the panel opens. */
function VoiceNote({
  workspaceId,
  applicationId,
  file,
}: {
  workspaceId: string;
  applicationId: string;
  file: JobApplicationFile;
}): JSX.Element {
  const link = useFileLink(workspaceId, applicationId, file);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    link('inline').then(
      (value) => {
        if (live) setUrl(value);
      },
      (failure: unknown) => {
        if (live) setError(describeError(failure, 'load the voice note'));
      },
    );
    return () => {
      live = false;
    };
  }, [link]);

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-center gap-2.5">
        <MicIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="font-medium">Voice note</span>
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : url ? (
        <audio
          controls
          aria-label="Voice note"
          preload="metadata"
          src={url}
          className="h-10 w-full"
        >
          <track kind="captions" />
        </audio>
      ) : (
        <span className="text-muted-foreground">Loading the voice note…</span>
      )}
    </div>
  );
}
