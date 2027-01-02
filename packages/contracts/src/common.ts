import { z } from 'zod';

/**
 * Shared scalar schemas and the canonical error envelope for every `/api/v1`
 * family. Defined once here so leads, quotes, orders, uploads, partners,
 * webhooks, exports and tracking never re-declare a `uuid`, an ISO timestamp,
 * a currency amount or an error shape.
 *
 * This module imports nothing from the family files, so it can be the base of
 * the dependency graph without a cycle.
 */

/** A server-generated request identifier, echoed in every response and error. */
export const requestIdSchema = z.uuid();
export type RequestId = z.infer<typeof requestIdSchema>;

/** ISO-8601 UTC timestamp, e.g. `2026-09-14T00:00:00.000Z`. */
export const isoDateTimeSchema = z.iso.datetime();
export type IsoDateTime = z.infer<typeof isoDateTimeSchema>;

/** ISO-4217 currency code, upper-case, e.g. `CAD`. */
export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'ISO-4217 currency code');
export type CurrencyCode = z.infer<typeof currencyCodeSchema>;

/** ISO-3166-1 alpha-2 country code, upper-case, e.g. `BD`. Customers are international. */
export const countryCodeSchema = z.string().regex(/^[A-Z]{2}$/, 'ISO-3166-1 alpha-2 country code');
export type CountryCode = z.infer<typeof countryCodeSchema>;

export const emailSchema = z.email().max(254);
export type Email = z.infer<typeof emailSchema>;

/**
 * A money amount in integer minor units plus its currency
 * (integer minor-unit amounts). Never a float. Signed so a charge
 * component can be a discount.
 */
export const moneySchema = z.object({
  amountMinor: z.int(),
  currency: currencyCodeSchema,
});
export type Money = z.infer<typeof moneySchema>;

/** Free-form structured context attached to an error. Never carries PII (AGENTS.md rule 7). */
export const errorDetailsSchema = z.record(z.string(), z.unknown());
export type ErrorDetails = z.infer<typeof errorDetailsSchema>;

/**
 * Domain error codes for the `/api/v1` request families beyond authentication.
 * The auth codes (staff / website / machine) live in `staff-auth.ts` and
 * `website-auth.ts`; `apiErrorCodeSchema` there unions both sets so one
 * envelope covers every caller. Codes already owned by the auth sets
 * (`internal_error`, `rate_limited`, `payload_too_large`) are not repeated.
 */
export const domainErrorCodeSchema = z.enum([
  'validation_error',
  'not_found',
  'conflict',
  'idempotency_conflict',
  'lead_import_not_found',
  'draft_not_found',
  'draft_expired',
  'draft_already_submitted',
  'offer_unavailable',
  'region_not_served',
  'unpriced_lead_required',
  'priced_checkout_disabled',
  'quote_not_found',
  'quote_expired',
  'quote_withdrawn',
  'quote_consumed',
  'order_not_found',
  'order_link_invalid',
  'verification_required',
  'job_not_found',
  'job_not_retryable',
  'job_not_uncertain',
  'version_conflict',
  'illegal_transition',
  'cancellation_reason_required',
  'dispatch_details_required',
  'documents_incomplete',
  'document_override_reason_required',
  'feature_not_ready',
  'work_session_not_found',
  'work_session_closed',
  'daily_reports_unavailable',
  'agent_performance_not_found',
  'goal_period_conflict',
  'goal_state_conflict',
  'lead_not_found',
  'lead_trashed',
  'identity_not_found',
  'identity_limit_reached',
  'task_not_found',
  'assignee_not_found',
  'reminder_not_found',
  'change_request_not_found',
  'change_request_resolved',
  'change_request_not_allowed',
  'external_ref_taken',
  'lead_id_taken',
  'persistence_unavailable',
  'terms_version_unsupported',
  'upload_not_found',
  'upload_invalid',
  'unsupported_media_type',
  'file_not_found',
  'file_not_available',
  'download_denied',
  'checklist_mismatch',
  'document_too_large',
  'document_verification_failed',
  'verification_in_progress',
  'upload_expired',
  'commission_not_found',
  'commission_state_invalid',
  'invoice_not_found',
  'invoice_conflict',
  'export_denied',
  // A lead export that would hold more than `LEAD_EXPORT_MAX_ROWS` leads.
  'export_too_large',
  'tracking_challenge_invalid',
  'tracking_expired',
  'tracking_attempts_exceeded',
  'webhook_rejected',
  'property_not_found',
  'property_limit',
  'builtin_property_locked',
  'property_option_in_use',
  'property_in_use',
  'unknown_property_key',
  'saved_view_not_found',
  'saved_view_name_taken',
  'saved_view_limit',
  'plan_not_available',
  'plan_not_found',
  'plan_name_taken',
  'plan_limit',
  // The site's tag list (`lead-tags.ts`): a tag already there (409), a full
  // list (409), a tag an automation names (409, `details.automations`), and a
  // new tag from someone who may only pick existing ones (403).
  'lead_tag_exists',
  'lead_tag_limit',
  'lead_tag_in_use',
  'lead_tag_not_allowed',
  'illegal_stage_move',
  'lead_stage_locked',
  'activation_details_required',
  'documents_override_not_allowed',
  'idempotency_in_progress',
  'invalid_fill_in',
  'invalid_email_markup',
  'automation_not_found',
  // `details.why` is a `CampaignRefusal`.
  'campaign_refused',
  'intake_check_off',
  'automation_limit_reached',
  'revision_conflict',
  'flow_invalid',
  'no_active_version',
  'automation_not_builtin',
  'automation_builtin',
  'activation_needs_lead_manage',
  'automation_version_not_found',
  'automation_run_not_found',
  'automation_archived',
  'connection_not_found',
  'connection_limit_reached',
  'connection_secret_required',
  // Connected apps (`connected-apps.ts`): a key that is missing, unknown or
  // revoked (401), one without the action's permission (403), a key that is
  // not on the site (404), a site at `APP_KEY_MAX` (409), a lead already sent
  // the day's mails by apps (429), and a deployment that cannot make an
  // unsubscribe link (503).
  'app_key_invalid',
  'app_permission_denied',
  'app_key_not_found',
  'app_key_limit_reached',
  'app_email_limit_reached',
  'unsubscribe_link_unavailable',
  'email_template_not_found',
  'email_template_builtin',
  'email_template_limit_reached',
  // Settings → Branding saved before its migration is applied (409).
  'branding_not_ready',
  // The staff AI assistant. `ai_unavailable` covers the owner's switch, a
  // deployment without its key or model, and a site outside the allowlist, so a
  // disabled feature tells a caller who may know nothing about the cause.
  // `ai_rate_limited` is the per-actor or per-site request budget.
  'ai_unavailable',
  'ai_rate_limited',
  // Ask AI's saved chat. `conversation_not_found` (404) is also the answer for
  // another member's conversation, so it never reveals one exists;
  // `conversation_full` (409) is a conversation at its message limit;
  // `attachment_rejected` (400) a file refused, with a safe `details.reason`
  // (`type`, `size`, `empty`, `unreadable`); `attachments_unavailable` (503) a
  // deployment with uploads switched off or no storage.
  'conversation_not_found',
  'conversation_full',
  // `conversation_limit_reached` (409): a new conversation past the member's
  // stored-conversation limit on the site (`AI_CHAT_LIMITS.maxConversationsPerActor`).
  'conversation_limit_reached',
  'attachment_rejected',
  'attachments_unavailable',
  // A plain task (a task with no lead) asked of a database without migration
  // 0038 (503): the backend is deployed before the owner applies it.
  'plain_tasks_unavailable',
  // Ask AI's model settings could not be saved (503): `details.reason`
  // `storage` (migration 0040 not applied) or `catalogue` (the Gateway's model
  // list could not be read). Never answered by the chat.
  'ai_models_unavailable',
  // A website key asked to create or save a lead of a type it is not
  // permitted (403, issue #84): no lead is created and none is changed.
  'lead_type_not_permitted',
  // A website key's lead types asked of a database without migration 0043
  // (503): the backend is deployed before the owner applies it.
  'credential_lead_types_unavailable',
  // Hiring (`hiring.ts`): a job post or application that is not on the site
  // (404); a slug another job uses, or that a job once opened keeps (409); a
  // site at `JOB_POSTING_LIMIT` (409); an application for a job that is not
  // open (409); a submit missing a required file, `details.missing` naming
  // it (409); an application grant past its two hours (401); and a database
  // without the hiring migration (503).
  'job_posting_not_found',
  'job_posting_slug_taken',
  'job_posting_slug_locked',
  'job_posting_limit',
  'job_not_open',
  'application_not_found',
  'application_incomplete',
  'application_expired',
  'application_submitted',
  'screening_question_changed',
  'hiring_unavailable',
]);
export type DomainErrorCode = z.infer<typeof domainErrorCodeSchema>;

/**
 * A form or order payload that carries its own schema version so websites can
 * migrate at their own pace (add before removing; keep old
 * behaviour until all websites migrate). The `payload` shape is a
 * per-plan Zod schema; this wrapper only fixes the versioning envelope.
 */
export const schemaVersionSchema = z.int().positive();
export type SchemaVersion = z.infer<typeof schemaVersionSchema>;

export function versionedFormSchema<TPayload extends z.ZodTypeAny>(payload: TPayload) {
  return z.object({
    schemaVersion: schemaVersionSchema,
    payload,
  });
}

export type VersionedForm<TPayload> = {
  schemaVersion: SchemaVersion;
  payload: TPayload;
};

/** Cursor/offset paging metadata returned by staff list endpoints. */
export const pageInfoSchema = z.object({
  page: z.int().positive(),
  pageSize: z.int().positive().max(200),
  total: z.int().nonnegative(),
});
export type PageInfo = z.infer<typeof pageInfoSchema>;
