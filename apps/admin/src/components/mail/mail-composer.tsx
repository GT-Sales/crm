'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AI_MAIL_LIMITS, type AiMailChange, type AiMailRequest } from '@gt-sales/contracts';
import { Button, Input, Label, Textarea } from '@gt-sales/ui';
import { SendIcon, SparklesIcon, Undo2Icon, XIcon } from 'lucide-react';

import { assistAiMail, emailLeadCustomer } from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { dropMailDraft, keepMailDraft, mailDraft, type MailDraft } from '../../lib/mail-drafts';
import { toast } from '../../lib/toast';
import { errorReason } from '../../lib/use-resource';
import { useOptionalAssistant } from '../ai/assistant-provider';

/** What Ask AI may do in Mail for this member and site; undefined where it is off. */
export function useMailAi(): { reads: boolean } | undefined {
  const capabilities = useOptionalAssistant()?.capabilities;
  return capabilities?.status === 'ready' && capabilities.data.available
    ? capabilities.data.mail
    : undefined;
}

const CHANGES: readonly { change: AiMailChange; label: string }[] = [
  { change: 'fix_grammar', label: 'Fix grammar' },
  { change: 'shorter', label: 'Shorter' },
  { change: 'clearer', label: 'Clearer' },
  { change: 'friendlier', label: 'Friendlier' },
  { change: 'more_formal', label: 'More formal' },
];

/** The places Ask AI left for a person to fill in, such as "[delivery date]". */
function gapsIn(text: string): string[] {
  return text.match(/\[[^[\]\n]{2,60}\]/g) ?? [];
}

/** "Re:" and the subject being answered, once, within a subject's length. */
export function replySubject(subject: string | undefined): string {
  const text = subject?.trim();
  if (!text) return '';
  return (/^re:/i.test(text) ? text : `Re: ${text}`).slice(0, AI_MAIL_LIMITS.maxSubjectChars);
}

function sendProblem(error: unknown): string {
  switch (errorReason(error)) {
    case 'conflict':
      return 'This customer has no usable email address. Add one on the lead first.';
    case 'feature_not_ready':
      return 'Emailing customers is not set up for this site yet. Ask the owner to set up Settings → Email.';
    case 'permission_denied':
      return "Your role can't email customers. It needs the Agent role.";
    case 'lead_trashed':
      return 'This lead is archived. Restore it to email the customer.';
    default:
      return describeError(error, 'send the email');
  }
}

/**
 * The writing box under a conversation. Ask AI writes straight into it: a
 * reply to what the customer said, an email from a few words, or a change to
 * what is there, each undone with one press. Only Send sends.
 */
export function MailComposer({
  accessToken,
  workspaceId,
  leadId,
  name,
  suggestedSubject,
  answering,
  suggestReply,
  onSent,
  onClose,
}: {
  accessToken: string;
  workspaceId: string;
  leadId: string;
  name: string;
  /** The subject until someone writes another ("Re: …"). */
  suggestedSubject: string;
  /** The customer wrote last, so there is something for Ask AI to answer. */
  answering: boolean;
  /** Opened with "Reply with AI": ask for the reply at once. */
  suggestReply: boolean;
  onSent: () => void;
  onClose: () => void;
}) {
  const formId = useId();
  const ai = useMailAi();
  const [draft, setDraft] = useState<MailDraft>(
    () => mailDraft(workspaceId, leadId) ?? { body: '' },
  );
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [brief, setBrief] = useState('');
  const [working, setWorking] = useState(false);
  const [aiMessage, setAiMessage] = useState<string>();
  /** What was there before Ask AI's last change, and what it wrote. */
  const [last, setLast] = useState<{ before: MailDraft; after: MailDraft }>();
  const running = useRef<AbortController | undefined>(undefined);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const subject = draft.subject ?? suggestedSubject;
  const written = Boolean(draft.body.trim());
  const canSuggest = Boolean(ai?.reads) && answering;
  const gaps = last ? gapsIn(last.after.body).filter((gap) => draft.body.includes(gap)) : [];

  function change(next: MailDraft) {
    setDraft(next);
    keepMailDraft(workspaceId, leadId, next);
  }

  async function ask(request: AiMailRequest) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setWorking(true);
    setAiMessage(undefined);
    try {
      const answer = await assistAiMail(accessToken, workspaceId, request, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || !answer.draft) return;
      const next: MailDraft = {
        ...draft,
        // A subject someone wrote, or the one being answered, stays.
        ...(answer.draft.subject && (!subject.trim() || subject === last?.after.subject)
          ? { subject: answer.draft.subject }
          : {}),
        body: answer.draft.body,
      };
      setLast({ before: draft, after: next });
      change(next);
      setBrief('');
      bodyRef.current?.focus();
    } catch (error) {
      if (!controller.signal.aborted) setAiMessage(describeError(error, 'write with AI'));
    } finally {
      if (running.current === controller) {
        running.current = undefined;
        setWorking(false);
      }
    }
  }

  function askFor(instruction: string) {
    void ask(
      canSuggest
        ? { task: 'reply', leadId, ...(instruction ? { instruction } : {}) }
        : { task: 'write', leadId, instruction },
    );
  }

  function stop() {
    running.current?.abort();
    running.current = undefined;
    setWorking(false);
  }

  useEffect(() => {
    // An answer with a draft already there would replace it unasked.
    if (suggestReply && canSuggest && !written) askFor('');
    else if (subject.trim()) bodyRef.current?.focus();
    else subjectRef.current?.focus();
    return () => {
      running.current?.abort();
      running.current = undefined;
    };
    // Once, when the box opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What Ask AI wrote, and Send under it, in view.
  useEffect(() => {
    if (last) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [last]);

  const ready = Boolean(subject.trim()) && written && !working && gaps.length === 0;

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (sending || !ready) return;
    setSending(true);
    setMessage(undefined);
    try {
      await emailLeadCustomer(accessToken, workspaceId, leadId, {
        subject: subject.trim(),
        body: draft.body.trim(),
      });
      dropMailDraft(workspaceId, leadId);
      toast(`Email to ${name} is on its way.`);
      onSent();
    } catch (error) {
      setMessage(sendProblem(error));
      setSending(false);
    }
  }

  return (
    <div className="mt-5 rounded-xl border bg-card shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <p className="truncate text-sm font-medium">To {name}</p>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label="Close composer"
          disabled={sending}
          onClick={onClose}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {ai ? (
        <form
          aria-label="Write with AI"
          className="flex flex-col gap-2 border-b bg-primary/5 px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            const instruction = brief.trim();
            if (instruction && !working && !sending) askFor(instruction);
          }}
        >
          <div className="flex items-center gap-2">
            <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <Label htmlFor={`${formId}-brief`} className="sr-only">
              What should the email say?
            </Label>
            <Input
              id={`${formId}-brief`}
              value={brief}
              maxLength={AI_MAIL_LIMITS.maxInstructionChars}
              autoComplete="off"
              disabled={working || sending}
              placeholder="Tell AI what to say, in a few words"
              className="h-9 min-w-0 flex-1 bg-background text-base sm:text-[13px]"
              onChange={(event) => setBrief(event.target.value)}
            />
            {working ? (
              <Button type="button" size="sm" variant="outline" onClick={stop}>
                Stop
              </Button>
            ) : (
              <Button type="submit" size="sm" variant="outline" disabled={!brief.trim() || sending}>
                Write
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canSuggest ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={working || sending}
                onClick={() => askFor('')}
              >
                Suggest a reply
              </Button>
            ) : null}
            {written
              ? CHANGES.map(({ change: how, label }) => (
                  <Button
                    key={how}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={working || sending}
                    onClick={() =>
                      void ask({ task: 'improve', leadId, change: how, body: draft.body.trim() })
                    }
                  >
                    {label}
                  </Button>
                ))
              : null}
            {last && !working && draft.body === last.after.body ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                disabled={sending}
                onClick={() => {
                  change(last.before);
                  setLast(undefined);
                }}
              >
                <Undo2Icon aria-hidden="true" className="size-3.5" />
                Undo AI
              </Button>
            ) : null}
            <span role="status" className="text-xs text-muted-foreground">
              {working ? 'AI is writing…' : last ? 'Check AI’s text before you send it.' : ''}
            </span>
          </div>
          {aiMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {aiMessage}
            </p>
          ) : null}
        </form>
      ) : null}
      <form
        onSubmit={(event) => void send(event)}
        aria-label="New email"
        className="flex flex-col gap-2 p-4"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void send();
          }
        }}
      >
        <Label htmlFor={`${formId}-subject`} className="sr-only">
          Subject
        </Label>
        <Input
          ref={subjectRef}
          id={`${formId}-subject`}
          value={subject}
          maxLength={AI_MAIL_LIMITS.maxSubjectChars}
          placeholder="Subject"
          readOnly={working || sending}
          onChange={(event) => change({ ...draft, subject: event.target.value })}
        />
        <Label htmlFor={`${formId}-body`} className="sr-only">
          Message
        </Label>
        <Textarea
          ref={bodyRef}
          id={`${formId}-body`}
          value={draft.body}
          rows={7}
          maxLength={AI_MAIL_LIMITS.maxBodyChars}
          placeholder={`Write to ${name}…`}
          readOnly={working || sending}
          aria-busy={working || undefined}
          className={working ? 'opacity-60' : undefined}
          onChange={(event) => change({ ...draft, body: event.target.value })}
        />
        {gaps.length > 0 ? (
          <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
            Fill in or remove {gaps.join(', ')} before sending.
          </p>
        ) : null}
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
        <div ref={endRef} className="flex scroll-mb-8 flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-muted-foreground">
            Sent from this site’s own sender, within a minute.
          </span>
          <Button type="submit" size="sm" title="Ctrl or ⌘ + Enter" disabled={sending || !ready}>
            <SendIcon aria-hidden="true" className="size-3.5" />
            {sending ? 'Sending…' : 'Send'}
          </Button>
        </div>
      </form>
    </div>
  );
}
