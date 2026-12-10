'use client';

import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { DownloadIcon, ExternalLinkIcon, FlagIcon } from 'lucide-react';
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
import { Badge, Button, Textarea } from '@gt-sales/ui';

import {
  BackendError,
  addJobApplicationNote,
  createJobApplicationFileLink,
  eraseJobApplication,
  getJobApplication,
  updateJobApplicationStage,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { useResource } from '../../lib/use-resource';
import { LoadingSkeleton } from '../crm/loading-skeleton';
import { useStaffSession } from '../staff-session-provider';
import { stageVariant } from './applications-view';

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
 */
export function ApplicationDetail({
  workspaceId,
  applicationId,
  onChange,
  onOpen,
  onErased,
  fullPage = false,
}: {
  fullPage?: boolean;
  workspaceId: string;
  applicationId: string;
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
  const resource = useResource(load);
  const [actionError, setActionError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [confirmErase, setConfirmErase] = useState(false);

  const application = resource.data?.application;

  const replace = useCallback(
    (next: JobApplicationDetail) => {
      resource.mutate((current) => ({ ...current, application: next }));
      onChange?.(next);
    },
    [resource, onChange],
  );

  const setStage = async (stage: JobApplicationStage) => {
    if (!accessToken || !application || application.stage === stage) return;
    setBusy(true);
    setActionError(undefined);
    try {
      const answer = await updateJobApplicationStage(accessToken, workspaceId, application.id, {
        stage,
        version: application.version,
      });
      replace(answer.application);
    } catch (error) {
      setActionError(
        error instanceof BackendError && error.code === 'version_conflict'
          ? 'Someone else changed this application. The latest version is loaded; try again.'
          : describeError(error, 'change the stage'),
      );
      await resource.reload();
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async () => {
    if (!accessToken || !application || note.trim() === '') return;
    setBusy(true);
    setActionError(undefined);
    try {
      const answer = await addJobApplicationNote(accessToken, workspaceId, application.id, note);
      replace(answer.application);
      setNote('');
    } catch (error) {
      setActionError(describeError(error, 'save the note'));
    } finally {
      setBusy(false);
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
  if (!application) return <LoadingSkeleton label="Loading the application…" variant="record" />;

  const cv = application.files.find((file) => file.documentType === 'cv');
  const voice = application.files.find((file) => file.documentType === 'voice_note');
  const answers = application.answers;

  const Heading = fullPage ? 'h1' : 'h3';
  const SectionHeading = fullPage ? 'h2' : 'h4';
  return (
    <div
      className={
        fullPage
          ? 'grid min-w-0 items-start gap-4 text-sm lg:grid-cols-2 [&>section]:min-w-0 [&>section]:rounded-xl [&>section]:border [&>section]:bg-card [&>section]:p-5 [&>section]:shadow-sm'
          : 'flex min-w-0 flex-col gap-5 p-2 text-sm'
      }
    >
      <section className="flex flex-col gap-1">
        <Heading className="break-words text-2xl font-semibold tracking-tight">
          {application.fullName}
        </Heading>
        <p className="text-muted-foreground">
          {application.jobTitle} · applied {dateFormat.format(new Date(application.submittedAt))}
        </p>
        <p className="break-words">
          <a className="underline-offset-4 hover:underline" href={`mailto:${application.email}`}>
            {application.email}
          </a>
          {' · '}
          <a
            className="underline-offset-4 hover:underline"
            href={`tel:${application.phone.replace(/[^+0-9]/g, '')}`}
          >
            {application.phone}
          </a>
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeading className="font-semibold">Stage</SectionHeading>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Stage">
          {JOB_APPLICATION_STAGES.map((stage) => (
            <Button
              key={stage}
              size="sm"
              variant={application.stage === stage ? 'default' : 'outline'}
              aria-pressed={application.stage === stage}
              disabled={busy}
              onClick={() => void setStage(stage)}
            >
              {JOB_APPLICATION_STAGE_LABELS[stage]}
            </Button>
          ))}
        </div>
      </section>

      {actionError ? (
        <p role="alert" className="col-span-full text-destructive">
          {actionError}
        </p>
      ) : null}

      <section className="flex flex-col gap-2">
        <SectionHeading className="font-semibold">Files</SectionHeading>
        {cv ? (
          <FileRow workspaceId={workspaceId} applicationId={application.id} file={cv} label="CV" />
        ) : (
          <p className="text-muted-foreground">No CV.</p>
        )}
        {voice ? (
          <VoiceNote workspaceId={workspaceId} applicationId={application.id} file={voice} />
        ) : (
          <p className="text-muted-foreground">No voice note.</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeading className="font-semibold">Answers</SectionHeading>
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-2">
          {application.screeningQuestion ? (
            <>
              <dt className="text-muted-foreground">{application.screeningQuestion}</dt>
              <dd>
                {answers.screeningAnswer === 'no' ? (
                  <Badge variant="destructive">
                    <FlagIcon aria-hidden="true" className="size-3" />
                    No
                  </Badge>
                ) : answers.screeningAnswer === 'yes' ? (
                  'Yes'
                ) : (
                  'Not given'
                )}
              </dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Availability</dt>
          <dd>
            {answers.availability
              ? APPLICATION_AVAILABILITY_LABELS[answers.availability]
              : 'Not given'}
          </dd>
          <dt className="text-muted-foreground">Can join</dt>
          <dd>{APPLICATION_JOIN_WHEN_LABELS[answers.joinWhen]}</dd>
          <dt className="text-muted-foreground">Heard about us</dt>
          <dd>{APPLICATION_HEARD_FROM_LABELS[answers.heardFrom]}</dd>
        </dl>
        <div>
          <p className="text-muted-foreground">Skills and experience</p>
          <p className="whitespace-pre-wrap break-words">{answers.skills || 'Not given'}</p>
        </div>
      </section>

      {application.alsoApplied.length > 0 ? (
        <section className="flex flex-col gap-2">
          <SectionHeading className="font-semibold">Also applied for</SectionHeading>
          <ul className="flex flex-col gap-1">
            {application.alsoApplied.map((other) => (
              <li key={other.id} className="flex items-center gap-2">
                <button
                  type="button"
                  className="underline-offset-4 hover:underline"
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
        {application.notes.length === 0 ? (
          <p className="text-muted-foreground">No notes yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {application.notes.map((item) => (
              <li key={item.id} className="rounded-md border p-2">
                <p className="whitespace-pre-wrap break-words">{item.body}</p>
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
          <Button size="sm" disabled={busy || note.trim() === ''} onClick={() => void saveNote()}>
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
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void erase()}>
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
  const [error, setError] = useState<string>();

  const open = async (disposition: 'inline' | 'attachment') => {
    setError(undefined);
    // Open the tab now, while the click still counts as the user's, then point it at the link.
    const tab = disposition === 'inline' ? window.open('about:blank', '_blank') : null;
    try {
      const url = await link(disposition);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.assign(url);
      }
    } catch (failure) {
      tab?.close();
      setError(describeError(failure, 'open the file'));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {file.mediaType.split('/')[1]?.toUpperCase() ?? file.mediaType} ·{' '}
          {sizeLabel(file.sizeBytes)}
        </span>
        <Button size="sm" variant="outline" onClick={() => void open('inline')}>
          <ExternalLinkIcon aria-hidden="true" />
          Open
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void open('attachment')}>
          <DownloadIcon aria-hidden="true" />
          Download
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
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
    <div className="flex flex-col gap-1">
      <span className="font-medium">Voice note</span>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : url ? (
        <audio controls preload="metadata" src={url} className="w-full">
          <track kind="captions" />
        </audio>
      ) : (
        <span className="text-muted-foreground">Loading the voice note…</span>
      )}
    </div>
  );
}
