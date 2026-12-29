import { clearWithKeptAnswers } from './kept-answers';

/** An email being written and not sent; `subject` is absent until someone changes the suggested one. */
export interface MailDraft {
  subject?: string;
  body: string;
}

/**
 * Unsent emails on the Mail page, one per customer, so opening another
 * conversation or the lead does not lose what was typed. In memory only (it is
 * customer mail): a reload, or signing out, drops them.
 */
const drafts = new Map<string, MailDraft>();
clearWithKeptAnswers(drafts);

const keyOf = (workspaceId: string, leadId: string) => `${workspaceId}:${leadId}`;

export function mailDraft(workspaceId: string, leadId: string): MailDraft | undefined {
  return drafts.get(keyOf(workspaceId, leadId));
}

/** Keeps the draft; one with nothing written in it is forgotten. */
export function keepMailDraft(workspaceId: string, leadId: string, draft: MailDraft): void {
  if (draft.body.trim() || draft.subject?.trim()) drafts.set(keyOf(workspaceId, leadId), draft);
  else drafts.delete(keyOf(workspaceId, leadId));
}

export function dropMailDraft(workspaceId: string, leadId: string): void {
  drafts.delete(keyOf(workspaceId, leadId));
}
