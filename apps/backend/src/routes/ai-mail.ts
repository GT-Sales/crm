import {
  AI_ASSISTANT_LIMITS,
  aiMailRequestSchema,
  aiMailResponseSchema,
  leadStageLabel,
  leadTypeLabel,
} from '@gt-sales/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { AssistantProviderError } from '../ai/engine.js';
import { logAiTurn, type AiTurnLog } from '../ai/logging.js';
import { mailAssistMessage, mailAssistSystem, readMailAnswer } from '../ai/mail-assist.js';
import { AI_PROMPT_VERSION } from '../ai/prompt.js';
import { AI_BUSINESS_TIME_ZONE, businessDayLabel } from '../ai/windows.js';
import type { MailboxStore } from '../email/mailbox.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { decideAccess, type StaffAccessSnapshot } from '../staff/authorization.js';
import {
  chatStoreFailure,
  decideAiAccess,
  reportableAssistantError,
  trackAssistantTurn,
  type AiAssistantRouteDependencies,
} from './ai-assistant.js';

/** Writing to customers with Ask AI needs what sending the mail needs. */
export const mayUseMailAssist = (access: StaffAccessSnapshot | undefined): boolean =>
  decideAiAccess(access).allowed && decideAccess(access, 'lead.manage').allowed;

/**
 * `POST …/ai/mail`: Ask AI inside Mail (`packages/contracts/src/ai-mail.ts`).
 * It spends the chat's own budgets and is recorded in `ai_turns` like a chat
 * turn; the request, the mails and the answer are never stored or logged.
 */
export function createAiMailRoutes(
  deps: AiAssistantRouteDependencies & { mailbox?: Pick<MailboxStore, 'list'> },
): Router {
  const router = Router();
  router.post('/workspaces/:workspaceId/ai/mail', async (req, res) => {
    const workspace = z.uuid().safeParse(req.params['workspaceId']);
    const actor = req.staffSession;
    const parsed = aiMailRequestSchema.safeParse(req.body);
    if (!workspace.success || !actor || !parsed.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    const request = parsed.data;
    const scope = { workspaceId: workspace.data, actorId: actor.actorId };
    const startedAt = Date.now();
    const controller = new AbortController();
    const untrack = trackAssistantTurn(controller);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, AI_ASSISTANT_LIMITS.requestTimeoutMs);
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      if (!mayUseMailAssist(await deps.loadAccess(actor.actorId, scope.workspaceId))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const { config, engine, mailbox } = deps;
      if (!config.enabled || !engine || !config.workspaceIds.has(scope.workspaceId)) {
        sendDomainError(res, req.id, 'ai_unavailable', 503);
        return;
      }
      const readsMail = config.mailText === true && mailbox !== undefined;
      if ((request.task === 'reply' || request.task === 'summary') && !readsMail) {
        sendDomainError(res, req.id, 'feature_not_ready', 409);
        return;
      }
      // The chat's budgets, in the chat's buckets: one limit on what a member
      // and a site may ask the model, wherever they ask. Failing closed.
      try {
        for (const [bucketKey, windowSeconds, maxCount] of [
          [
            `ai_actor:${scope.actorId}:${scope.workspaceId}`,
            60,
            AI_ASSISTANT_LIMITS.perActorPerMinute,
          ],
          [`ai_site:${scope.workspaceId}`, 60, AI_ASSISTANT_LIMITS.perSitePerMinute],
          [`ai_site_day:${scope.workspaceId}`, 86_400, AI_ASSISTANT_LIMITS.perSitePerDay],
        ] as const) {
          const limit = await deps.rateLimit({ bucketKey, windowSeconds, maxCount });
          if (!limit.allowed) {
            res.setHeader('retry-after', String(limit.retryAfterSeconds));
            sendDomainError(res, req.id, 'ai_rate_limited', 429);
            return;
          }
        }
      } catch (error) {
        deps.reportFailure(req, error);
        sendDomainError(res, req.id, 'ai_unavailable', 503);
        return;
      }
      const [site, lead, mails, savedModels] = await Promise.all([
        deps.siteContext.siteContext(scope),
        // Active, unrestricted leads only.
        deps.reads.leadHint(scope, request.leadId),
        readsMail && request.task !== 'improve'
          ? mailbox.list(scope, { page: 1, leadId: request.leadId }).then((page) => page.items)
          : undefined,
        deps.models?.settings.get(scope).catch((error: unknown) => {
          deps.reportFailure(req, chatStoreFailure('ai_model_settings_failed', error));
          return undefined;
        }),
      ]);
      if (!site || !lead) {
        sendDomainError(res, req.id, 'lead_not_found', 404);
        return;
      }
      if (request.task === 'reply' && !mails?.some((mail) => mail.direction === 'in')) {
        sendDomainError(res, req.id, 'conflict', 409, { reason: 'nothing_to_reply_to' });
        return;
      }
      if (request.task === 'summary' && !mails?.length) {
        sendDomainError(res, req.id, 'conflict', 409, { reason: 'no_mail' });
        return;
      }
      const context = {
        siteName: site.name,
        today: businessDayLabel((deps.now ?? (() => new Date()))(), AI_BUSINESS_TIME_ZONE),
        lead: {
          name: lead.name,
          reference: lead.reference,
          typeLabel: leadTypeLabel(lead.leadType),
          stageLabel: leadStageLabel(lead.leadType, lead.stage),
        },
        ...(mails ? { mails } : {}),
      };
      const message = mailAssistMessage(request, context);
      const modelId = savedModels?.defaultModel;
      let answer = '';
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      let outcome: AiTurnLog['outcome'] = 'failed';
      let failureCode: AiTurnLog['failureCode'];
      try {
        let finished = false;
        for await (const event of engine.stream({
          system: mailAssistSystem(request.task, context),
          messages: [{ role: 'user', text: message }],
          tools: {},
          signal: controller.signal,
          ...(modelId ? { modelId } : {}),
        })) {
          if (event.type === 'text') answer += event.text;
          if (event.type === 'finish') {
            finished = true;
            usage = event;
          }
        }
        if (controller.signal.aborted) throw new AssistantProviderError('cancelled');
        const read = finished ? readMailAnswer(request.task, answer) : undefined;
        if (!read) throw new AssistantProviderError();
        // A role taken away while the model wrote gets nothing of it.
        if (!mayUseMailAssist(await deps.loadAccess(actor.actorId, scope.workspaceId))) {
          outcome = 'access_lost';
          sendStaffAuthError(res, req.id, 'permission_denied', 403);
          return;
        }
        outcome = 'completed';
        res.json(aiMailResponseSchema.parse({ ...read, requestId: req.id }));
      } catch (error) {
        if (controller.signal.aborted && !timedOut) {
          outcome = 'cancelled';
          if (!res.headersSent && !res.destroyed)
            sendDomainError(res, req.id, 'ai_unavailable', 503);
          return;
        }
        failureCode = timedOut
          ? 'timeout'
          : error instanceof AssistantProviderError
            ? error.code
            : 'internal_error';
        outcome = 'failed';
        deps.reportFailure(req, reportableAssistantError(error, 'assistant_mail_failed'));
        if (failureCode === 'rate_limited') sendDomainError(res, req.id, 'ai_rate_limited', 429);
        else sendDomainError(res, req.id, 'ai_unavailable', 503);
      } finally {
        const turn: AiTurnLog = {
          requestId: req.id,
          ...scope,
          engine: engine.kind,
          modelId: modelId ?? config.modelId,
          promptVersion: AI_PROMPT_VERSION,
          outcome,
          durationMs: Date.now() - startedAt,
          ...(usage.inputTokens === undefined ? {} : { inputTokens: usage.inputTokens }),
          ...(usage.outputTokens === undefined ? {} : { outputTokens: usage.outputTokens }),
          ...(failureCode ? { failureCode } : {}),
          toolCalls: 0,
          records: mails?.length ?? 0,
          dataBytes: Buffer.byteLength(message),
        };
        logAiTurn(turn);
        await deps.turns?.record(turn).catch((error: unknown) => deps.reportFailure(req, error));
      }
    } catch (error) {
      deps.reportFailure(req, reportableAssistantError(error, 'assistant_mail_failed'));
      if (!res.headersSent) sendStaffAuthError(res, req.id, 'internal_error', 500);
    } finally {
      clearTimeout(timer);
      untrack();
      res.off('close', onClose);
    }
  });
  return router;
}
