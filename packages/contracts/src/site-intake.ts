import { createHash } from 'node:crypto';
import { z } from 'zod';

import { BackendError, createBackendClient, type BackendClientOptions } from './client';
import { createLeadRequestSchema, idempotencyKeySchema } from './leads';
import { websiteBotTokenSchema } from './website-bot';

type SiteOptions = Pick<BackendClientOptions, 'baseUrl' | 'credential' | 'fetch'> & {
  workspaceId: string;
  credentialHash: string;
  leadTypes: readonly string[];
};

const submission = z.object({
  body: createLeadRequestSchema.extend({
    submit: z.literal(true),
    consentVersion: z.string().trim().min(1).max(64),
  }),
  consentAccepted: z.literal(true),
  idempotencyKey: idempotencyKeySchema,
  turnstileToken: websiteBotTokenSchema.optional(),
});

type Receipt =
  | { status: 'submitted'; leadId: string; replayed: boolean }
  | { status: 'invalid' | 'rejected' | 'uncertain' | 'wrong_site' };

/** Server-only, final creates. Keep the site binding separate from customer input. */
export function createSiteIntake(options: SiteOptions) {
  const origin = new URL(options.baseUrl);
  const hash = createHash('sha256').update(options.credential).digest('hex');
  if (
    origin.protocol !== 'https:' ||
    origin.origin !== options.baseUrl ||
    !z.uuid().safeParse(options.workspaceId).success ||
    !options.credential.startsWith('gtsk_') ||
    hash !== options.credentialHash
  ) {
    throw new Error('Invalid website intake configuration');
  }
  const workspace = options.workspaceId;
  const permitted = new Set(options.leadTypes);
  const client = createBackendClient({ ...options, timeoutMs: 8000 });

  return async (input: z.input<typeof submission>): Promise<Receipt> => {
    const parsed = submission.safeParse(input);
    if (!parsed.success) return { status: 'invalid' };
    const { body, idempotencyKey, turnstileToken } = parsed.data;
    if (!permitted.has(body.leadType)) return { status: 'rejected' };
    try {
      const result = await client.leads.create(body, { idempotencyKey, turnstileToken });
      if (result.lead.workspaceId !== workspace) return { status: 'wrong_site' };
      if (result.lead.status !== 'submitted' || result.draftGrant !== null) {
        return { status: 'uncertain' };
      }
      return {
        status: 'submitted',
        leadId: result.lead.id,
        replayed: result.replayed === true,
      };
    } catch (error) {
      if (error instanceof BackendError && error.status >= 400 && error.status < 500) {
        if (error.status !== 408 && error.status !== 429) return { status: 'rejected' };
      }
      // Timeouts, server errors and unreadable successes may have committed.
      return { status: 'uncertain' };
    }
  };
}
