import {
  EMAIL_TEMPLATE_MAX_SITE_MADE,
  type CreateEmailTemplateRequest,
  type EmailTemplateKey,
  type PreviewEmailTemplateRequest,
  type PreviewEmailTemplateResponse,
  type SiteEmailTemplate,
  type UpdateEmailTemplateRequest,
} from '@gt-sales/contracts';

import {
  BackendError,
  createEmailTemplate,
  previewEmailTemplate,
  sendTestEmail,
  updateEmailTemplate,
} from '../../lib/api';
import { describeError } from '../../lib/error-text';
import { INTEGRATIONS_PERMISSION_MESSAGE, templateProblem } from './template-editor';
import { isForbidden } from './use-email-settings';

const CONFLICT_MESSAGE =
  'Someone else saved this template. The latest version is loaded and your draft is kept. Check it, then save again.';

export const TEMPLATE_LIMIT_MESSAGE = `This site already has ${EMAIL_TEMPLATE_MAX_SITE_MADE} custom email templates. Archive one before adding another.`;

export type CallOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Makes one call for the signed-in member on the open website, answering its result or its error. */
export type EmailCall = <T>(
  action: (token: string, workspaceId: string) => Promise<T>,
) => Promise<CallOutcome<T>>;

export interface EmailActions {
  create(
    input: CreateEmailTemplateRequest,
  ): Promise<{ ok: true; template: SiteEmailTemplate } | { ok: false; reason: string }>;
  /** Answers why the save was refused, or nothing when it worked. */
  save(key: EmailTemplateKey, input: UpdateEmailTemplateRequest): Promise<string | undefined>;
  preview(
    key: EmailTemplateKey,
    input: PreviewEmailTemplateRequest,
  ): Promise<PreviewEmailTemplateResponse>;
  /** Mails the saved words to the signed-in member and answers what happened. */
  sendTest(key: EmailTemplateKey): Promise<string>;
}

/**
 * What staff can do with a customer email's words, in Settings → Email and
 * inside an automation alike. `reload` reads the emails again after a change.
 */
export function emailActions(call: EmailCall, reload: () => Promise<void>): EmailActions {
  return {
    async create(input) {
      const outcome = await call((token, id) => createEmailTemplate(token, id, input));
      if (outcome.ok) {
        await reload();
        return { ok: true, template: outcome.value.template };
      }
      const { error } = outcome;
      if (error instanceof BackendError && error.code === 'email_template_limit_reached') {
        return { ok: false, reason: TEMPLATE_LIMIT_MESSAGE };
      }
      return {
        ok: false,
        reason: templateProblem(error) ?? describeError(error, 'create the email'),
      };
    },

    async save(key, input) {
      const outcome = await call((token, id) => updateEmailTemplate(token, id, key, input));
      if (outcome.ok) {
        await reload();
        return undefined;
      }
      const { error } = outcome;
      if (error instanceof BackendError && error.code === 'version_conflict') {
        // The newest version, so the next Save can go over it; the editor keeps
        // the draft (it stays mounted under the same key).
        void reload();
        return CONFLICT_MESSAGE;
      }
      return templateProblem(error) ?? describeError(error, 'save the email');
    },

    async preview(key, input) {
      const outcome = await call((token, id) => previewEmailTemplate(token, id, key, input));
      if (!outcome.ok) throw outcome.error;
      return outcome.value;
    },

    async sendTest(key) {
      const outcome = await call((token, id) => sendTestEmail(token, id, key));
      if (outcome.ok) {
        return outcome.value.queued
          ? 'Sent to your address: check your inbox.'
          : 'A test was already sent this minute.';
      }
      const { error } = outcome;
      if (isForbidden(error)) return INTEGRATIONS_PERMISSION_MESSAGE;
      if (error instanceof BackendError && error.code === 'feature_not_ready') {
        return 'There is no sender to mail from yet. Save the sender settings first.';
      }
      return describeError(error, 'send the test email');
    },
  };
}
