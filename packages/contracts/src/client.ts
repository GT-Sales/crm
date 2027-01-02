import {
  leadImportBatchResponseSchema,
  leadImportDetailResponseSchema,
  listLeadImportsResponseSchema,
  previewLeadImportRequestSchema,
  previewLeadImportResponseSchema,
  startLeadImportRequestSchema,
  type LeadImportBatchResponse,
  type LeadImportDetailResponse,
  type ListLeadImportsResponse,
  type PreviewLeadImportRequest,
  type PreviewLeadImportResponse,
  type StartLeadImportRequest,
} from './lead-import';
import {
  agentCommissionOverrideSchema,
  agentGoalAdministrationResponseSchema,
  agentLeaderboardQuerySchema,
  agentLeaderboardResponseSchema,
  agentPerformanceResponseSchema,
  agentPerformanceSettingsSchema,
  agentTeamGoalsResponseSchema,
  goalCreateSchema,
  goalEditSchema,
  goalPaymentSchema,
  goalMutationResponseSchema,
  manualConversionCreditSchema,
  type AgentCommissionOverride,
  type AgentGoalAdministrationResponse,
  type AgentLeaderboardQuery,
  type AgentLeaderboardResponse,
  type AgentPerformanceResponse,
  type AgentPerformanceSettings,
  type AgentTeamGoalsResponse,
  type GoalCreate,
  type GoalEdit,
  type GoalMutationResponse,
  type ManualConversionCredit,
} from './agent-performance';
import {
  campaignAudienceRequestSchema,
  campaignAudienceResponseSchema,
  campaignLeadsResponseSchema,
  campaignListResponseSchema,
  campaignSettingsResponseSchema,
  campaignSettingsSchema,
  leadCampaignResponseSchema,
  pickCampaignRequestSchema,
  type CampaignAudienceRequest,
  type CampaignAudienceResponse,
  type CampaignLeadsQuery,
  type CampaignLeadsResponse,
  type CampaignListResponse,
  type CampaignSettings,
  type CampaignSettingsResponse,
  type LeadCampaignResponse,
  type PickCampaignRequest,
} from './campaigns';
import {
  centralActivityQuerySchema,
  centralActivityResponseSchema,
  type CentralActivityQuery,
  type CentralActivityResponse,
  centralOverviewResponseSchema,
  type CentralOverviewResponse,
  centralPeopleResponseSchema,
  type CentralPeopleResponse,
  centralSettingsRequestSchema,
  centralSettingsResponseSchema,
  type CentralSettingsRequest,
  type CentralSettingsResponse,
} from './central-sales';
import {
  centralSalesRequestSchema,
  centralSalesResponseSchema,
  type CentralSalesRequest,
  type CentralSalesResponse,
} from './central-sales';
import {
  aiMailRequestSchema,
  aiMailResponseSchema,
  type AiMailRequest,
  type AiMailResponse,
} from './ai-mail';
import {
  mailboxResponseSchema,
  searchMailboxRequestSchema,
  type MailboxQuery,
  type MailboxResponse,
  type SearchMailboxRequest,
} from './mailbox';
import {
  createLeadTagRequestSchema,
  createLeadTagResponseSchema,
  deleteLeadTagRequestSchema,
  deleteLeadTagResponseSchema,
  leadTagsResponseSchema,
  type CreateLeadTagRequest,
  type CreateLeadTagResponse,
  type DeleteLeadTagRequest,
  type DeleteLeadTagResponse,
  type LeadTagsResponse,
} from './lead-tags';
import {
  webAnalyticsResponseSchema,
  type WebAnalyticsQuery,
  type WebAnalyticsResponse,
} from './web-analytics';
import {
  aiAutomationTokenRequestSchema,
  aiAutomationReviseRequestSchema,
  aiAutomationSimulateRequestSchema,
  aiAutomationProposalSchema,
  aiAutomationSaveResponseSchema,
  aiAutomationSimulationSchema,
  type AiAutomationDraft,
  type AiAutomationProposal,
  type AiAutomationSaveResponse,
  type AiAutomationSimulation,
} from './ai-automations';
import type { z as AutomationZod } from 'zod';
import { websiteBotTokenSchema, type WebsiteBotProof } from './website-bot';
import type { z } from 'zod';
import type { ErrorDetails } from './common';

import {
  reviseAiCardRequestSchema,
  aiActionCardSchema,
  type ReviseAiCardRequest,
  type AiActionCard,
  confirmAiCardRequestSchema,
  confirmAiCardResponseSchema,
  type ConfirmAiCardRequest,
  type ConfirmAiCardResponse,
  AI_ASSISTANT_LIMITS,
  aiCapabilitiesResponseSchema,
  aiChatRequestSchema,
  aiStreamPartSchema,
  aiWirePartSchema,
  type AiCapabilitiesResponse,
  type AiChatRequest,
  type AiStreamPart,
} from './ai-assistant';
import {
  aiAttachmentLinkResponseSchema,
  aiConversationResponseSchema,
  aiUsageResponseSchema,
  createAiAttachmentIntentRequestSchema,
  createAiAttachmentIntentResponseSchema,
  deleteAiAttachmentResponseSchema,
  deleteAiConversationResponseSchema,
  finalizeAiAttachmentRequestSchema,
  finalizeAiAttachmentResponseSchema,
  getAiConversationResponseSchema,
  listAiConversationsQuerySchema,
  listAiConversationsResponseSchema,
  renameAiConversationRequestSchema,
  aiUsageQuerySchema,
  type AiAttachmentLinkResponse,
  type AiConversationResponse,
  type AiUsageQueryInput,
  type AiUsageResponse,
  type CreateAiAttachmentIntentRequest,
  type CreateAiAttachmentIntentResponse,
  type DeleteAiAttachmentResponse,
  type DeleteAiConversationResponse,
  type FinalizeAiAttachmentRequest,
  type FinalizeAiAttachmentResponse,
  type GetAiConversationResponse,
  type ListAiConversationsQueryInput,
  type ListAiConversationsResponse,
  type RenameAiConversationRequest,
} from './ai-conversations';
import {
  aiModelSettingsResponseSchema,
  updateAiModelSettingsRequestSchema,
  updateAiModelSettingsResponseSchema,
  type AiModelSettingsResponse,
  type UpdateAiModelSettingsRequest,
  type UpdateAiModelSettingsResponse,
} from './ai-models';
import {
  createDownloadLinkRequestSchema,
  createDownloadLinkResponseSchema,
  reviewFileRequestSchema,
  reviewFileResponseSchema,
  type CreateDownloadLinkRequest,
  type CreateDownloadLinkResponse,
  type ReviewFileRequest,
  type ReviewFileResponse,
} from './files';
import { healthResponseSchema, type HealthResponse } from './health';
import {
  createIdentityUploadRequestSchema,
  revealLeadIdentityResponseSchema,
  submitLeadIdentityRequestSchema,
  submitLeadIdentityResponseSchema,
  type CreateIdentityUploadRequest,
  type RevealLeadIdentityResponse,
  type SubmitLeadIdentityRequest,
  type SubmitLeadIdentityResponse,
} from './lead-identity';
import {
  listWorkspaceJobsResponseSchema,
  resolveUncertainJobRequestSchema,
  resolveUncertainJobResponseSchema,
  retryWorkspaceJobResponseSchema,
  type ListWorkspaceJobsResponse,
  type ResolveUncertainJobRequest,
  type ResolveUncertainJobResponse,
  type RetryWorkspaceJobResponse,
} from './jobs';
import type { AutomationKey } from './automation-keys';
import {
  flowListResponseSchema,
  flowToggleResponseSchema,
  listFlowRunsResponseSchema,
  flowLeadCountsResponseSchema,
  flowStatsResponseSchema,
  type FlowLeadCountsResponse,
  type FlowStatsResponse,
  toggleFlowRequestSchema,
  type FlowListQuery,
  type FlowListResponse,
  type FlowToggleResponse,
  type ListFlowRunsQuery,
  type ListFlowRunsResponse,
  type ToggleFlowRequest,
  activateFlowRequestSchema,
  createFlowRequestSchema,
  flowCatalogResponseSchema,
  flowDetailResponseSchema,
  flowRunResponseSchema,
  flowVersionResponseSchema,
  saveFlowDraftRequestSchema,
  testFlowRequestSchema,
  testFlowResponseSchema,
  updateFlowDetailsRequestSchema,
  type ActivateFlowRequest,
  type CreateFlowRequest,
  type FlowCatalogResponse,
  type FlowDetailResponse,
  type FlowRunResponse,
  type FlowVersionResponse,
  type SaveFlowDraftRequest,
  type TestFlowRequest,
  type TestFlowResponse,
  type UpdateFlowDetailsRequest,
} from './automation-api';
import {
  emailSettingsResponseSchema,
  createEmailTemplateRequestSchema,
  siteEmailTemplateResponseSchema,
  type CreateEmailTemplateRequest,
  type SiteEmailTemplateResponse,
  listSiteEmailTemplatesResponseSchema,
  previewEmailTemplateRequestSchema,
  previewEmailTemplateResponseSchema,
  sendTestEmailResponseSchema,
  updateEmailSettingsRequestSchema,
  updateEmailTemplateRequestSchema,
  type EmailSettingsResponse,
  type EmailTemplateKey,
  type ListEmailTemplatesQuery,
  type ListSiteEmailTemplatesResponse,
  type PreviewEmailTemplateRequest,
  type PreviewEmailTemplateResponse,
  type SendTestEmailResponse,
  type UpdateEmailSettingsRequestInput,
  type UpdateEmailTemplateRequest,
} from './customer-email';
import {
  archiveConnectionResponseSchema,
  connectionResponseSchema,
  listConnectionsResponseSchema,
  saveConnectionRequestSchema,
  testConnectionResponseSchema,
  type ArchiveConnectionResponse,
  type ConnectionResponse,
  type ListConnectionsResponse,
  type SaveConnectionRequest,
  type TestConnectionResponse,
} from './automation-connections';
import {
  appKeyResponseSchema,
  appSubscriptionResponseSchema,
  connectedAppOptionsResponseSchema,
  connectedAppsResponseSchema,
  listAppMessagesResponseSchema,
  createAppKeyRequestSchema,
  createAppKeyResponseSchema,
  saveAppSubscriptionRequestSchema,
  type AppKeyResponse,
  type AppSubscriptionResponse,
  type ConnectedAppOptionsResponse,
  type ConnectedAppsResponse,
  type ListAppMessagesResponse,
  type CreateAppKeyRequest,
  type CreateAppKeyResponse,
  type SaveAppSubscriptionRequest,
} from './connected-apps';
import {
  siteBrandingResponseSchema,
  updateSiteBrandingRequestSchema,
  type SiteBrandingResponse,
  type UpdateSiteBrandingRequestInput,
} from './site-branding';
import {
  IDEMPOTENCY_KEY_HEADER,
  createLeadRequestSchema,
  createLeadResponseSchema,
  idempotencyKeySchema,
  updateLeadRequestSchema,
  updateLeadResponseSchema,
  readLeadResponseSchema,
  type ReadLeadResponse,
  type CreateLeadRequestInput,
  type CreateLeadResponse,
  type UpdateLeadRequestInput,
  type UpdateLeadResponse,
} from './leads';
import {
  createExportRequestSchema,
  createExportResponseSchema,
  type CreateExportRequest,
  type CreateExportResponse,
} from './exports';
import {
  createLeadNoteRequestSchema,
  createLeadNoteResponseSchema,
  createLeadTaskRequestSchema,
  createPlainTaskRequestSchema,
  getWorkspaceLeadResponseSchema,
  leadTaskResponseSchema,
  leadTrashResponseSchema,
  queueCustomerEmailRequestSchema,
  queueCustomerEmailResponseSchema,
  listWorkspaceTasksResponseSchema,
  markLeadOpenedResponseSchema,
  updateLeadTaskRequestSchema,
  updateWorkspaceLeadRequestSchema,
  updateWorkspaceLeadResponseSchema,
  resolveChangeRequestRequestSchema,
  resolveChangeRequestResponseSchema,
  type ResolveChangeRequestRequest,
  type ResolveChangeRequestResponse,
  type CreateLeadNoteRequest,
  type CreateLeadNoteResponse,
  type CreateLeadTaskRequest,
  type CreatePlainTaskRequest,
  type GetWorkspaceLeadResponse,
  type LeadTaskResponse,
  type LeadTrashResponse,
  type QueueCustomerEmailRequest,
  type QueueCustomerEmailResponse,
  type ListWorkspaceTasksQuery,
  type ListWorkspaceTasksResponse,
  type MarkLeadOpenedResponse,
  type UpdateLeadTaskRequest,
  type UpdateWorkspaceLeadRequest,
  type UpdateWorkspaceLeadResponse,
} from './lead-work';
import {
  listAssignableMembersResponseSchema,
  listStaffPhotosResponseSchema,
  updateStaffProfileRequestSchema,
  updateStaffProfileResponseSchema,
  type ListAssignableMembersResponse,
  type ListStaffPhotosResponse,
  type UpdateStaffProfileRequest,
  type UpdateStaffProfileResponse,
} from './members';
import {
  apiErrorResponseSchema,
  inviteStaffRequestSchema,
  inviteStaffResponseSchema,
  joinCheckRequestSchema,
  joinCheckResponseSchema,
  listInvitationsResponseSchema,
  resendInvitationResponseSchema,
  type JoinCheckRequest,
  type JoinCheckResponse,
  type ListInvitationsResponse,
  type ResendInvitationResponse,
  revokeStaffResponseSchema,
  setMemberRolesRequestSchema,
  setMemberRolesResponseSchema,
  staffWorkspaceAccessResponseSchema,
  centralStaffRequestSchema,
  centralStaffResponseSchema,
  centralInviteRequestSchema,
  centralInviteResponseSchema,
  centralAdminSessionResponseSchema,
  staffWorkspacesResponseSchema,
  type ApiErrorCode,
  type InviteStaffRequest,
  type InviteStaffResponse,
  type RevokeStaffResponse,
  type SetMemberRolesRequest,
  type SetMemberRolesResponse,
  type StaffWorkspaceAccessResponse,
  type CentralStaffRequest,
  type CentralStaffResponse,
  type CentralInviteRequest,
  type CentralInviteResponse,
  type CentralAdminSessionResponse,
  type StaffWorkspacesResponse,
} from './staff-auth';
import {
  createCustomPropertySchema,
  updatePropertySchema,
  type UpdateProperty,
} from './properties';
import {
  deletePropertyResponseSchema,
  propertyLayoutResponseSchema,
  propertyModelResponseSchema,
  propertyResponseSchema,
  savePropertyLayoutRequestSchema,
  type DeletePropertyResponse,
  type PropertyObjectQueryInput,
  type PropertyLayoutResponse,
  type PropertyModelResponse,
  type PropertyResponse,
  type SavePropertyLayoutRequest,
} from './property-layouts';
import {
  addJobApplicationNoteRequestSchema,
  createJobPostingRequestSchema,
  jobApplicationFileLinkResponseSchema,
  jobApplicationResponseSchema,
  jobPostingResponseSchema,
  eraseJobApplicationResponseSchema,
  listJobApplicationsResponseSchema,
  listJobPostingsResponseSchema,
  updateJobApplicationStageRequestSchema,
  updateJobPostingRequestSchema,
  type CreateJobPostingRequest,
  type EraseJobApplicationResponse,
  type JobApplicationFileLinkResponse,
  type JobApplicationResponse,
  type JobPostingResponse,
  type ListJobApplicationsQuery,
  type ListJobApplicationsResponse,
  type ListJobPostingsResponse,
  type UpdateJobApplicationStageRequest,
  type UpdateJobPostingRequest,
} from './hiring';
import {
  createPlanRequestSchema,
  listPlansResponseSchema,
  listWebsitePlansResponseSchema,
  planResponseSchema,
  updatePlanRequestSchema,
  type CreatePlanRequestInput,
  type ListPlansQueryInput,
  type ListPlansResponse,
  type ListWebsitePlansQuery,
  type ListWebsitePlansResponse,
  type PlanResponse,
  type UpdatePlanRequest,
} from './plans';
import {
  createSavedViewRequestSchema,
  deleteSavedViewResponseSchema,
  listSavedViewsResponseSchema,
  savedViewResponseSchema,
  updateSavedViewRequestSchema,
  type CreateSavedViewRequestInput,
  type DeleteSavedViewResponse,
  type ListSavedViewsQuery,
  type ListSavedViewsResponse,
  type SavedViewResponse,
  type UpdateSavedViewRequest,
} from './saved-views';
import {
  createUploadIntentRequestSchema,
  createUploadIntentResponseSchema,
  finalizeUploadRequestSchema,
  finalizeUploadResponseSchema,
  type CreateUploadIntentRequest,
  type CreateUploadIntentResponse,
  type FinalizeUploadRequest,
  type FinalizeUploadResponse,
} from './uploads';
import {
  createServiceCredentialRequestSchema,
  createServiceCredentialResponseSchema,
  listServiceCredentialsResponseSchema,
  revokeServiceCredentialResponseSchema,
  updateServiceCredentialRequestSchema,
  updateServiceCredentialResponseSchema,
  type CreateServiceCredentialRequest,
  type CreateServiceCredentialResponse,
  type ListServiceCredentialsResponse,
  type RevokeServiceCredentialResponse,
  type UpdateServiceCredentialRequest,
  type UpdateServiceCredentialResponse,
} from './website-auth';
import {
  analyticsResponseSchema,
  type AnalyticsQueryInput,
  type AnalyticsResponse,
} from './analytics';
import {
  LEAD_EXPORT_CONTENT_TYPE,
  LEAD_EXPORT_ROW_COUNT_HEADER,
  exportLeadsRequestSchema,
  type ExportLeadsRequest,
} from './lead-export';
import {
  dailyReportCheckoutResponseSchema,
  dailyReportCheckInResponseSchema,
  dailyReportMemberResponseSchema,
  dailyReportNotesSchema,
  dailyReportSaveDraftResponseSchema,
  dailyReportTeamResponseSchema,
  myDailyReportResponseSchema,
  type DailyReportCheckoutResponse,
  type DailyReportCheckInResponse,
  type DailyReportDateQuery,
  type DailyReportMemberResponse,
  type DailyReportNotes,
  type DailyReportSaveDraftResponse,
  type DailyReportTeamResponse,
  type MyDailyReportResponse,
} from './daily-reports';
import {
  sourceReportResponseSchema,
  type SourceReportQuery,
  type SourceReportResponse,
} from './reports';
import {
  leadBoardResponseSchema,
  searchLeadBoardRequestSchema,
  searchWorkspaceLeadsRequestSchema,
  leadsSummaryResponseSchema,
  leadStatsResponseSchema,
  listWorkspaceLeadsResponseSchema,
  type LeadBoardQuery,
  type LeadBoardQueryInput,
  type LeadBoardResponse,
  type LeadsSummaryQuery,
  type LeadsSummaryResponse,
  type LeadStatsQuery,
  type LeadStatsResponse,
  type ListWorkspaceLeadsQuery,
  type ListWorkspaceLeadsQueryInput,
  type ListWorkspaceLeadsResponse,
} from './workspace-leads';
import {
  createTrackedChangeRequestSchema,
  trackedChangeResponseSchema,
  trackingCodeRequestSchema,
  trackingCodeResponseSchema,
  trackingOrdersResponseSchema,
  trackingUploadIntentRequestSchema,
  trackingVerifyRequestSchema,
  trackingVerifyResponseSchema,
  type CreateTrackedChangeRequest,
  type TrackedChangeResponse,
  type TrackingCodeRequest,
  type TrackingCodeResponse,
  type TrackingOrdersResponse,
  type TrackingUploadIntentRequest,
  type TrackingVerifyRequest,
  type TrackingVerifyResponse,
} from './tracking';

/**
 * The one typed backend client, consumed by both the admin (staff session as the
 * credential) and the websites (service credential). Every method's request
 * and response types are `z.infer` of the same schemas the backend validates
 * against and the OpenAPI document is generated from, so a schema change breaks
 * both consumers at build time. Responses are validated at runtime, so a
 * backend that drifts from the contract fails loudly rather than silently.
 *
 * Transport is secure by default and safe for server-side website use: fixed
 * `/api/v1` paths only, bearer credential, no redirects, no caching, a request
 * timeout, a generated `x-request-id`, and no response-body leakage in thrown
 * errors.
 */

/** Thrown for any non-2xx response. Carries the contract error code, HTTP status and request id. */

/**
 * UI-8: `AbortSignal.timeout` and `AbortSignal.any` are missing from Safari
 * before 17.4 and Firefox before 124; these use them when present and an
 * equivalent `AbortController` otherwise.
 */
function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(
    () => controller.abort(new DOMException('The request timed out.', 'TimeoutError')),
    ms,
  );
  return controller.signal;
}

function anySignal(signals: readonly AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([...signals]);
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

/** A response's `retry-after` as whole seconds; undefined when absent or not a number of seconds. */
function retryAfterOf(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (raw === null || !/^\d{1,9}$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
}

export class BackendError extends Error {
  constructor(
    readonly code: ApiErrorCode | 'internal_error',
    readonly status: number,
    readonly requestId: string,
    /** The envelope's `details` (for example `{ leadCount }` on `property_in_use`), when the backend sent any. */
    readonly details?: ErrorDetails,
    /** The response's `retry-after`, in whole seconds, when it sent a readable one. */
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = 'BackendError';
  }
}

/** A finished leads export: the `.xlsx` bytes and what the backend said about them. */
export interface LeadExportFile {
  readonly blob: Blob;
  /** From `Content-Disposition`; undefined when the header was not readable. */
  readonly fileName: string | undefined;
  /** From `X-Export-Row-Count`; undefined when the header was not readable. */
  readonly rowCount: number | undefined;
}

export interface BackendClientOptions {
  /** Backend origin, e.g. `https://api.example.com`. Paths are always `/api/v1/*`. */
  readonly baseUrl: string;
  /** Bearer credential: a staff Supabase access token, or a website service credential. */
  readonly credential: string;
  /** Injectable fetch for tests; defaults to the global. */
  readonly fetch?: typeof fetch;
  /** Per-request timeout in milliseconds. Defaults to 10s. */
  readonly timeoutMs?: number;
  /**
   * Whole-turn timeout for a streamed assistant answer, in milliseconds.
   * Defaults to 90s: the backend's own 60s budget plus room for the transport.
   */
  readonly chatTimeoutMs?: number;
  /**
   * The same for a question asked at High effort (`effort: 'high'`). Defaults
   * to the backend's High budget (`requestTimeoutMsHigh`, 180s) plus the same
   * 30s of room.
   */
  readonly chatHighTimeoutMs?: number;
  /**
   * Timeout for a leads export, in milliseconds. Defaults to 60s: the backend
   * gives the export's own statements 30s, and the file still has to travel.
   */
  readonly exportTimeoutMs?: number;
  /** Server-owned visitor digest; never a raw browser forwarding header. */
  readonly websiteVisitorId?: () => string | undefined | Promise<string | undefined>;
}

type HeaderMap = Record<string, string | undefined>;
type QueryMap = Record<string, string | number | undefined>;

interface CallConfig<TResponse> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly responseSchema: z.ZodType<TResponse>;
  readonly body?: unknown;
  readonly query?: QueryMap;
  readonly headers?: HeaderMap;
  readonly signal?: AbortSignal;
}

/**
 * Yields the payload of each `data:` frame of a server-sent event body.
 * Comment lines (keep-alives), `event:` and `id:` fields are ignored, and a
 * frame split across transport chunks is reassembled before it is yielded.
 */
async function* readServerSentEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary) break;
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const payload = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice('data:'.length).trimStart())
          .join('\n');
        if (payload.length > 0) yield payload;
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      const payload = tail.slice('data:'.length).trimStart();
      if (payload.length > 0) yield payload;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function assertApiPath(url: URL, origin: string): void {
  if (
    url.origin !== origin ||
    !url.pathname.startsWith('/api/v1/') ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error('Invalid backend API path.');
  }
}

/**
 * Sent as the `Idempotency-Key` header, so a retried submission returns the
 * lead already created. A malformed key throws synchronously, before any request.
 */
export interface IdempotencyOption {
  readonly idempotencyKey?: string;
}

/** The grant `tracking.verify` returned, sent as `X-Customer-Grant`. */
export interface CustomerGrantOption {
  readonly customerGrant: string;
}

export interface BackendClient {
  health(): Promise<HealthResponse>;
  join: {
    /** Public: the bearer is ignored, so any placeholder credential will do. */
    check(body: JoinCheckRequest): Promise<JoinCheckResponse>;
  };
  leads: {
    read(leadId: string, options: { draftGrant: string }): Promise<ReadLeadResponse>;
    create(
      body: CreateLeadRequestInput,
      options?: WebsiteBotProof & IdempotencyOption,
    ): Promise<CreateLeadResponse>;
    update(
      leadId: string,
      body: UpdateLeadRequestInput,
      options: { draftGrant: string } & WebsiteBotProof & IdempotencyOption,
    ): Promise<UpdateLeadResponse>;
    /** The ID step: a signed PUT for the customer's licence photo. */
    createIdentityUpload(
      leadId: string,
      body: CreateIdentityUploadRequest,
      proof?: WebsiteBotProof,
    ): Promise<CreateUploadIntentResponse>;
    /** The ID step: the finished licence upload, or a SIN with the date of birth. */
    submitIdentity(
      leadId: string,
      body: SubmitLeadIdentityRequest,
      proof?: WebsiteBotProof,
    ): Promise<SubmitLeadIdentityResponse>;
  };
  plans: {
    /** The site's active plans, as its storefront shows them. */
    list(query?: ListWebsitePlansQuery): Promise<ListWebsitePlansResponse>;
  };
  uploads: {
    createIntent(
      body: CreateUploadIntentRequest,
      options: { draftGrant: string } & WebsiteBotProof,
    ): Promise<CreateUploadIntentResponse>;
    finalize(
      uploadId: string,
      body: FinalizeUploadRequest,
      options: { draftGrant: string } & WebsiteBotProof,
    ): Promise<FinalizeUploadResponse>;
  };
  files: {
    createDownloadLink(
      fileId: string,
      options: { draftGrant: string } & WebsiteBotProof,
    ): Promise<CreateDownloadLinkResponse>;
  };
  /** Customer order tracking: the code, then calls carrying the customer's grant. */
  tracking: {
    requestCode(body: TrackingCodeRequest, proof?: WebsiteBotProof): Promise<TrackingCodeResponse>;
    verify(body: TrackingVerifyRequest, proof?: WebsiteBotProof): Promise<TrackingVerifyResponse>;
    orders(options: CustomerGrantOption): Promise<TrackingOrdersResponse>;
    requestChange(
      reference: string,
      body: CreateTrackedChangeRequest,
      options: CustomerGrantOption & WebsiteBotProof,
    ): Promise<TrackedChangeResponse>;
    createUpload(
      reference: string,
      body: TrackingUploadIntentRequest,
      options: CustomerGrantOption & WebsiteBotProof,
    ): Promise<CreateUploadIntentResponse>;
    finalizeUpload(
      reference: string,
      uploadId: string,
      body: FinalizeUploadRequest,
      options: CustomerGrantOption & WebsiteBotProof,
    ): Promise<TrackedChangeResponse>;
  };
  staff: {
    centralDirectory(workspaceId: string): Promise<ListAssignableMembersResponse>;
    centralSites(): Promise<StaffWorkspacesResponse>;
    centralOverview(): Promise<CentralOverviewResponse>;
    centralPeople(): Promise<CentralPeopleResponse>;
    centralActivity(query: CentralActivityQuery): Promise<CentralActivityResponse>;
    centralStaff(body: CentralStaffRequest): Promise<CentralStaffResponse>;
    centralInvite(body: CentralInviteRequest): Promise<CentralInviteResponse>;
    centralSales(body: CentralSalesRequest): Promise<CentralSalesResponse>;
    centralSettings(body: CentralSettingsRequest): Promise<CentralSettingsResponse>;
    centralSession(): Promise<CentralAdminSessionResponse>;
    listWorkspaces(): Promise<StaffWorkspacesResponse>;
    updateProfile(body: UpdateStaffProfileRequest): Promise<UpdateStaffProfileResponse>;
    listPhotos(): Promise<ListStaffPhotosResponse>;
    workspaceAccess(workspaceId: string): Promise<StaffWorkspaceAccessResponse>;
    invite(workspaceId: string, body: InviteStaffRequest): Promise<InviteStaffResponse>;
    revokeMembership(workspaceId: string, membershipId: string): Promise<RevokeStaffResponse>;
    setMemberRoles(
      workspaceId: string,
      membershipId: string,
      body: SetMemberRolesRequest,
    ): Promise<SetMemberRolesResponse>;
    listMembers(workspaceId: string): Promise<ListAssignableMembersResponse>;
    listInvitations(workspaceId: string): Promise<ListInvitationsResponse>;
    resendInvitation(workspaceId: string, membershipId: string): Promise<ResendInvitationResponse>;
    listServiceCredentials(workspaceId: string): Promise<ListServiceCredentialsResponse>;
    createServiceCredential(
      workspaceId: string,
      body: CreateServiceCredentialRequest,
    ): Promise<CreateServiceCredentialResponse>;
    updateServiceCredential(
      workspaceId: string,
      credentialId: string,
      body: UpdateServiceCredentialRequest,
    ): Promise<UpdateServiceCredentialResponse>;
    revokeServiceCredential(
      workspaceId: string,
      credentialId: string,
    ): Promise<RevokeServiceCredentialResponse>;
    listLeads(
      workspaceId: string,
      query?: ListWorkspaceLeadsQuery | ListWorkspaceLeadsQueryInput,
    ): Promise<ListWorkspaceLeadsResponse>;
    /**
     * Export leads to Excel. Resolves with the workbook's bytes, the file
     * name the backend chose and how many leads it holds; a refusal (403, 422
     * `export_too_large`, 429) is a `BackendError` as on every other call.
     */
    previewLeadImport(
      workspaceId: string,
      body: PreviewLeadImportRequest,
    ): Promise<PreviewLeadImportResponse>;
    startLeadImport(
      workspaceId: string,
      body: StartLeadImportRequest,
    ): Promise<LeadImportBatchResponse>;
    processLeadImport(workspaceId: string, batchId: string): Promise<LeadImportBatchResponse>;
    listLeadImports(workspaceId: string): Promise<ListLeadImportsResponse>;
    getLeadImport(workspaceId: string, batchId: string): Promise<LeadImportDetailResponse>;
    exportLeads(
      workspaceId: string,
      body: ExportLeadsRequest,
      options?: { signal?: AbortSignal },
    ): Promise<LeadExportFile>;
    leadsSummary(workspaceId: string, query?: LeadsSummaryQuery): Promise<LeadsSummaryResponse>;
    leadStats(workspaceId: string, query: LeadStatsQuery): Promise<LeadStatsResponse>;
    sourceReport(workspaceId: string, query: SourceReportQuery): Promise<SourceReportResponse>;
    myDailyReport(
      workspaceId: string,
      query?: DailyReportDateQuery,
    ): Promise<MyDailyReportResponse>;
    agentLeaderboard(
      workspaceId: string,
      query: AgentLeaderboardQuery,
    ): Promise<AgentLeaderboardResponse>;
    myAgentPerformance(workspaceId: string): Promise<AgentPerformanceResponse>;
    agentTeamGoals(workspaceId: string): Promise<AgentTeamGoalsResponse>;
    agentGoalAdministration(workspaceId: string): Promise<AgentGoalAdministrationResponse>;
    createAgentGoal(workspaceId: string, body: GoalCreate): Promise<GoalMutationResponse>;
    editAgentGoal(
      workspaceId: string,
      goalId: string,
      body: GoalEdit,
    ): Promise<GoalMutationResponse>;
    stopAgentGoalRenewal(workspaceId: string, goalId: string): Promise<GoalMutationResponse>;
    payAgentGoal(
      workspaceId: string,
      goalId: string,
      body: { expectedMinor: number },
    ): Promise<GoalMutationResponse>;
    saveAgentPerformanceSettings(
      workspaceId: string,
      body: AgentPerformanceSettings,
    ): Promise<GoalMutationResponse>;
    saveAgentCommissionOverride(
      workspaceId: string,
      actorId: string,
      body: AgentCommissionOverride,
    ): Promise<GoalMutationResponse>;
    assignAgentConversionCredit(
      workspaceId: string,
      leadId: string,
      body: ManualConversionCredit,
    ): Promise<GoalMutationResponse>;
    dailyReportCheckIn(workspaceId: string): Promise<DailyReportCheckInResponse>;
    saveDailyReportDraft(
      workspaceId: string,
      sessionId: string,
      notes: DailyReportNotes,
    ): Promise<DailyReportSaveDraftResponse>;
    dailyReportCheckout(
      workspaceId: string,
      sessionId: string,
      notes: DailyReportNotes,
    ): Promise<DailyReportCheckoutResponse>;
    dailyReportTeam(
      workspaceId: string,
      query?: DailyReportDateQuery,
    ): Promise<DailyReportTeamResponse>;
    dailyReportMember(
      workspaceId: string,
      employeeId: string,
      date: string,
    ): Promise<DailyReportMemberResponse>;
    analytics(workspaceId: string, query: AnalyticsQueryInput): Promise<AnalyticsResponse>;
    leadBoard(
      workspaceId: string,
      query: LeadBoardQuery | LeadBoardQueryInput,
    ): Promise<LeadBoardResponse>;
    getLead(workspaceId: string, leadId: string): Promise<GetWorkspaceLeadResponse>;
    updateLead(
      workspaceId: string,
      leadId: string,
      body: UpdateWorkspaceLeadRequest,
    ): Promise<UpdateWorkspaceLeadResponse>;
    archiveLead(workspaceId: string, leadId: string): Promise<LeadTrashResponse>;
    /** @deprecated Use `archiveLead`. */
    trashLead(workspaceId: string, leadId: string): Promise<LeadTrashResponse>;
    markLeadOpened(workspaceId: string, leadId: string): Promise<MarkLeadOpenedResponse>;
    emailLeadCustomer(
      workspaceId: string,
      leadId: string,
      body: QueueCustomerEmailRequest,
    ): Promise<QueueCustomerEmailResponse>;
    restoreLead(workspaceId: string, leadId: string): Promise<LeadTrashResponse>;
    createLeadNote(
      workspaceId: string,
      leadId: string,
      body: CreateLeadNoteRequest,
    ): Promise<CreateLeadNoteResponse>;
    createLeadTask(
      workspaceId: string,
      leadId: string,
      body: CreateLeadTaskRequest,
    ): Promise<LeadTaskResponse>;
    /** A plain task: no lead. */
    createPlainTask(workspaceId: string, body: CreatePlainTaskRequest): Promise<LeadTaskResponse>;
    updateTask(
      workspaceId: string,
      taskId: string,
      body: UpdateLeadTaskRequest,
    ): Promise<LeadTaskResponse>;
    listTasks(
      workspaceId: string,
      query?: ListWorkspaceTasksQuery,
    ): Promise<ListWorkspaceTasksResponse>;
    listMailbox(workspaceId: string, query?: MailboxQuery): Promise<MailboxResponse>;
    /** The mail conversations, searched; the text travels in the body. */
    searchMailbox(workspaceId: string, body: SearchMailboxRequest): Promise<MailboxResponse>;
    getWebAnalytics(workspaceId: string, query?: WebAnalyticsQuery): Promise<WebAnalyticsResponse>;
    /** `query.object` picks lead (the default) or plan properties on these five. */
    getPropertyModel(
      workspaceId: string,
      query?: PropertyObjectQueryInput,
    ): Promise<PropertyModelResponse>;
    createProperty(
      workspaceId: string,
      body: z.input<typeof createCustomPropertySchema>,
      query?: PropertyObjectQueryInput,
    ): Promise<PropertyResponse>;
    updateProperty(
      workspaceId: string,
      key: string,
      body: UpdateProperty,
      query?: PropertyObjectQueryInput,
    ): Promise<PropertyResponse>;
    deleteProperty(
      workspaceId: string,
      key: string,
      query?: PropertyObjectQueryInput,
    ): Promise<DeletePropertyResponse>;
    /** For plans pass `leadType` `''`: the plan record has one layout. */
    savePropertyLayout(
      workspaceId: string,
      leadType: string,
      body: SavePropertyLayoutRequest,
      query?: PropertyObjectQueryInput,
    ): Promise<PropertyLayoutResponse>;
    /** The caller's own saved views; no one else's are ever returned. */
    listSavedViews(
      workspaceId: string,
      query?: Partial<ListSavedViewsQuery>,
    ): Promise<ListSavedViewsResponse>;
    createSavedView(
      workspaceId: string,
      body: CreateSavedViewRequestInput,
    ): Promise<SavedViewResponse>;
    updateSavedView(
      workspaceId: string,
      viewId: string,
      body: UpdateSavedViewRequest,
    ): Promise<SavedViewResponse>;
    deleteSavedView(workspaceId: string, viewId: string): Promise<DeleteSavedViewResponse>;
    listPlans(workspaceId: string, query?: ListPlansQueryInput): Promise<ListPlansResponse>;
    createPlan(workspaceId: string, body: CreatePlanRequestInput): Promise<PlanResponse>;
    updatePlan(workspaceId: string, planId: string, body: UpdatePlanRequest): Promise<PlanResponse>;
    /** Hiring (owner only): job posts and the careers page's applications. */
    listJobPostings(workspaceId: string): Promise<ListJobPostingsResponse>;
    createJobPosting(
      workspaceId: string,
      body: CreateJobPostingRequest,
    ): Promise<JobPostingResponse>;
    getJobPosting(workspaceId: string, jobId: string): Promise<JobPostingResponse>;
    updateJobPosting(
      workspaceId: string,
      jobId: string,
      body: UpdateJobPostingRequest,
    ): Promise<JobPostingResponse>;
    listJobApplications(
      workspaceId: string,
      query?: ListJobApplicationsQuery,
    ): Promise<ListJobApplicationsResponse>;
    getJobApplication(workspaceId: string, applicationId: string): Promise<JobApplicationResponse>;
    eraseJobApplication(
      workspaceId: string,
      applicationId: string,
    ): Promise<EraseJobApplicationResponse>;
    updateJobApplicationStage(
      workspaceId: string,
      applicationId: string,
      body: UpdateJobApplicationStageRequest,
    ): Promise<JobApplicationResponse>;
    addJobApplicationNote(
      workspaceId: string,
      applicationId: string,
      body: { body: string },
    ): Promise<JobApplicationResponse>;
    createJobApplicationFileLink(
      workspaceId: string,
      applicationId: string,
      fileId: string,
      disposition?: 'inline' | 'attachment',
    ): Promise<JobApplicationFileLinkResponse>;
    /** Settings → Branding: the site's accent colour and logo inside the admin. */
    updateSiteBranding(
      workspaceId: string,
      body: UpdateSiteBrandingRequestInput,
    ): Promise<SiteBrandingResponse>;
    getEmailSettings(workspaceId: string): Promise<EmailSettingsResponse>;
    updateEmailSettings(
      workspaceId: string,
      body: UpdateEmailSettingsRequestInput,
    ): Promise<EmailSettingsResponse>;
    listEmailTemplates(
      workspaceId: string,
      query?: ListEmailTemplatesQuery,
    ): Promise<ListSiteEmailTemplatesResponse>;
    updateEmailTemplate(
      workspaceId: string,
      key: EmailTemplateKey,
      body: UpdateEmailTemplateRequest,
    ): Promise<SiteEmailTemplateResponse>;
    previewEmailTemplate(
      workspaceId: string,
      key: EmailTemplateKey,
      body: PreviewEmailTemplateRequest,
    ): Promise<PreviewEmailTemplateResponse>;
    sendTestEmail(workspaceId: string, key: EmailTemplateKey): Promise<SendTestEmailResponse>;
    listAutomations(workspaceId: string, query?: FlowListQuery): Promise<FlowListResponse>;
    updateAutomation(
      workspaceId: string,
      key: AutomationKey,
      body: ToggleFlowRequest,
    ): Promise<FlowToggleResponse>;
    listAutomationRuns(
      workspaceId: string,
      key: AutomationKey,
      query?: ListFlowRunsQuery,
    ): Promise<ListFlowRunsResponse>;
    getAutomationLeadCounts(workspaceId: string): Promise<FlowLeadCountsResponse>;
    getAutomationStats(workspaceId: string, key: AutomationKey): Promise<FlowStatsResponse>;
    createAutomation(workspaceId: string, body: CreateFlowRequest): Promise<FlowDetailResponse>;
    listCampaigns(workspaceId: string): Promise<CampaignListResponse>;
    saveCampaignSettings(
      workspaceId: string,
      body: CampaignSettings,
    ): Promise<CampaignSettingsResponse>;
    listCampaignLeads(
      workspaceId: string,
      key: string,
      query?: CampaignLeadsQuery,
    ): Promise<CampaignLeadsResponse>;
    addCampaignAudience(
      workspaceId: string,
      key: string,
      body: CampaignAudienceRequest,
    ): Promise<CampaignAudienceResponse>;
    listLeadTags(workspaceId: string): Promise<LeadTagsResponse>;
    createLeadTag(workspaceId: string, body: CreateLeadTagRequest): Promise<CreateLeadTagResponse>;
    deleteLeadTag(workspaceId: string, body: DeleteLeadTagRequest): Promise<DeleteLeadTagResponse>;
    getLeadCampaign(workspaceId: string, leadId: string): Promise<LeadCampaignResponse>;
    pickLeadCampaign(
      workspaceId: string,
      leadId: string,
      body: PickCampaignRequest,
    ): Promise<LeadCampaignResponse>;
    getAutomationCatalog(workspaceId: string): Promise<FlowCatalogResponse>;
    getConnectedApps(workspaceId: string): Promise<ConnectedAppsResponse>;
    getConnectedAppOptions(workspaceId: string): Promise<ConnectedAppOptionsResponse>;
    listAppMessages(workspaceId: string): Promise<ListAppMessagesResponse>;
    saveAppSubscription(
      workspaceId: string,
      connectionId: string,
      body: SaveAppSubscriptionRequest,
    ): Promise<AppSubscriptionResponse>;
    createAppKey(workspaceId: string, body: CreateAppKeyRequest): Promise<CreateAppKeyResponse>;
    revokeAppKey(workspaceId: string, keyId: string): Promise<AppKeyResponse>;
    listAutomationConnections(workspaceId: string): Promise<ListConnectionsResponse>;
    createAutomationConnection(
      workspaceId: string,
      body: SaveConnectionRequest,
    ): Promise<ConnectionResponse>;
    updateAutomationConnection(
      workspaceId: string,
      connectionId: string,
      body: SaveConnectionRequest,
    ): Promise<ConnectionResponse>;
    archiveAutomationConnection(
      workspaceId: string,
      connectionId: string,
    ): Promise<ArchiveConnectionResponse>;
    testAutomationConnection(
      workspaceId: string,
      connectionId: string,
    ): Promise<TestConnectionResponse>;
    getAutomation(workspaceId: string, key: AutomationKey): Promise<FlowDetailResponse>;
    updateAutomationDetails(
      workspaceId: string,
      key: AutomationKey,
      body: UpdateFlowDetailsRequest,
    ): Promise<FlowDetailResponse>;
    saveAutomationDraft(
      workspaceId: string,
      key: AutomationKey,
      body: SaveFlowDraftRequest,
    ): Promise<FlowDetailResponse>;
    discardAutomationDraft(workspaceId: string, key: AutomationKey): Promise<FlowDetailResponse>;
    /** Needs `lead.manage` too when the draft assigns, updates or makes tasks. */
    activateAutomation(
      workspaceId: string,
      key: AutomationKey,
      body: ActivateFlowRequest,
    ): Promise<FlowDetailResponse>;
    /** Built-ins only: the draft becomes the default. */
    resetAutomation(workspaceId: string, key: AutomationKey): Promise<FlowDetailResponse>;
    archiveAutomation(workspaceId: string, key: AutomationKey): Promise<FlowDetailResponse>;
    restoreAutomation(workspaceId: string, key: AutomationKey): Promise<FlowDetailResponse>;
    getAutomationVersion(
      workspaceId: string,
      key: AutomationKey,
      version: number,
    ): Promise<FlowVersionResponse>;
    getAutomationRun(
      workspaceId: string,
      key: AutomationKey,
      runId: string,
    ): Promise<FlowRunResponse>;
    testAutomation(
      workspaceId: string,
      key: AutomationKey,
      body?: TestFlowRequest,
    ): Promise<TestFlowResponse>;
    createEmailTemplate(
      workspaceId: string,
      body: CreateEmailTemplateRequest,
    ): Promise<SiteEmailTemplateResponse>;
    archiveEmailTemplate(
      workspaceId: string,
      key: EmailTemplateKey,
    ): Promise<SiteEmailTemplateResponse>;
    restoreEmailTemplate(
      workspaceId: string,
      key: EmailTemplateKey,
    ): Promise<SiteEmailTemplateResponse>;
    listJobs(workspaceId: string): Promise<ListWorkspaceJobsResponse>;
    retryJob(workspaceId: string, jobId: string): Promise<RetryWorkspaceJobResponse>;
    resolveUncertainJob(
      workspaceId: string,
      jobId: string,
      body: ResolveUncertainJobRequest,
    ): Promise<ResolveUncertainJobResponse>;
    createExport(workspaceId: string, body: CreateExportRequest): Promise<CreateExportResponse>;
    reviewFile(
      workspaceId: string,
      fileId: string,
      body: ReviewFileRequest,
    ): Promise<ReviewFileResponse>;
    /** A download, or with `disposition: 'inline'` a link to view the file in a tab of its own. */
    fileDownloadLink(
      workspaceId: string,
      fileId: string,
      body?: CreateDownloadLinkRequest,
    ): Promise<CreateDownloadLinkResponse>;
    /** An owner opening a lead's sealed SIN; audited, never cached. */
    revealLeadIdentity(
      workspaceId: string,
      leadId: string,
      identityId: string,
    ): Promise<RevealLeadIdentityResponse>;
    /** Apply the customer's pending change request (`expectedVersion` as loaded). */
    approveChangeRequest(
      workspaceId: string,
      leadId: string,
      changeRequestId: string,
      body: ResolveChangeRequestRequest,
    ): Promise<ResolveChangeRequestResponse>; /** Turn down the customer's pending change request. */
    rejectChangeRequest(
      workspaceId: string,
      leadId: string,
      changeRequestId: string,
      body: ResolveChangeRequestRequest,
    ): Promise<ResolveChangeRequestResponse>;
    /** Whether Ask AI is available for this site and this caller, plus the composer's limits. */
    aiCapabilities(workspaceId: string): Promise<AiCapabilitiesResponse>;
    saveAiAutomation(
      workspaceId: string,
      body: { token: string },
    ): Promise<AiAutomationSaveResponse>;
    reviseAiAutomation(
      workspaceId: string,
      body: { token: string; draft: AiAutomationDraft },
    ): Promise<AiAutomationProposal>;
    simulateAiAutomation(
      workspaceId: string,
      body: AutomationZod.infer<typeof aiAutomationSimulateRequestSchema>,
    ): Promise<AiAutomationSimulation>;
    /** An older proposal parses as a card; `wide` asks for the card in full. */
    /** Ask AI inside Mail: text back, nothing saved or sent. */
    assistAiMail(
      workspaceId: string,
      body: AiMailRequest,
      options?: { signal?: AbortSignal },
    ): Promise<AiMailResponse>;
    reviseAiAction(workspaceId: string, body: ReviseAiCardRequest): Promise<AiActionCard>;
    confirmAiAction(
      workspaceId: string,
      body: ConfirmAiCardRequest,
    ): Promise<ConfirmAiCardResponse>;
    /**
     * Ask the assistant. Yields text, sources and confirmation proposals in order;
     * the caller aborts through `options.signal`. A rejected promise means the
     * request failed before its stream began (an ordinary JSON API error).
     */
    askAi(
      workspaceId: string,
      body: AiChatRequest,
      options?: { signal?: AbortSignal },
    ): AsyncGenerator<AiStreamPart, void, undefined>;
    /** The caller's own stored conversations on this site, newest first, a page at a time. */
    listAiConversations(
      workspaceId: string,
      query?: ListAiConversationsQueryInput,
    ): Promise<ListAiConversationsResponse>;
    /** One of the caller's conversations with its messages, oldest first. */
    getAiConversation(
      workspaceId: string,
      conversationId: string,
    ): Promise<GetAiConversationResponse>;
    renameAiConversation(
      workspaceId: string,
      conversationId: string,
      body: RenameAiConversationRequest,
    ): Promise<AiConversationResponse>;
    /** Removes the conversation, its messages and its files for good. */
    deleteAiConversation(
      workspaceId: string,
      conversationId: string,
    ): Promise<DeleteAiConversationResponse>;
    /** A signed PUT for one file to attach; `uploadId` is the attachment's id. */
    createAiAttachmentIntent(
      workspaceId: string,
      body: CreateAiAttachmentIntentRequest,
    ): Promise<CreateAiAttachmentIntentResponse>;
    /** Verifies the uploaded file (bytes and checksum) and makes it ready to send. */
    finalizeAiAttachment(
      workspaceId: string,
      attachmentId: string,
      body: FinalizeAiAttachmentRequest,
    ): Promise<FinalizeAiAttachmentResponse>;
    /** Removes an attachment that has not been sent. */
    deleteAiAttachment(
      workspaceId: string,
      attachmentId: string,
    ): Promise<DeleteAiAttachmentResponse>;
    /** A short-lived signed link to one of the caller's own attachments. */
    getAiAttachmentLink(
      workspaceId: string,
      attachmentId: string,
    ): Promise<AiAttachmentLinkResponse>;
    /** The site's Ask AI usage per member: counts only (owner only). */
    getAiUsage(workspaceId: string, query?: AiUsageQueryInput): Promise<AiUsageResponse>;
    /** The site's allowed Ask AI models and the Gateway catalogue to pick from (owner only). */
    centralModels(workspaceId: string): Promise<AiModelSettingsResponse>;
    /** Saves the site's allowed Ask AI models and default (owner only). */
    saveCentralModels(
      workspaceId: string,
      body: UpdateAiModelSettingsRequest,
    ): Promise<UpdateAiModelSettingsResponse>;
    getAiModelSettings(workspaceId: string): Promise<AiModelSettingsResponse>;
    /** Saves the site's allowed Ask AI models and default (owner only). */
    updateAiModelSettings(
      workspaceId: string,
      body: UpdateAiModelSettingsRequest,
    ): Promise<UpdateAiModelSettingsResponse>;
  };
}

const encode = encodeURIComponent;

/** A JSON string's value, unknown until a schema reads it. */
function jsonValue(raw: string): unknown {
  const value: unknown = JSON.parse(raw);
  return value;
}

export function createBackendClient(options: BackendClientOptions): BackendClient {
  const origin = new URL(options.baseUrl).origin;
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const chatTimeoutMs = options.chatTimeoutMs ?? 90_000;
  const chatHighTimeoutMs =
    options.chatHighTimeoutMs ?? AI_ASSISTANT_LIMITS.requestTimeoutMsHigh + 30_000;
  const exportTimeoutMs = options.exportTimeoutMs ?? 60_000;

  async function call<TResponse>(config: CallConfig<TResponse>): Promise<TResponse> {
    const url = new URL(config.path, origin);
    assertApiPath(url, origin);
    for (const [key, value] of Object.entries(config.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }

    const requestId = globalThis.crypto.randomUUID();
    const headers = new Headers({
      authorization: `Bearer ${options.credential}`,
      accept: 'application/json',
      'x-request-id': requestId,
    });
    if (config.body !== undefined) {
      headers.set('content-type', 'application/json');
    }
    for (const [key, value] of Object.entries(config.headers ?? {})) {
      if (value !== undefined) {
        headers.set(key, value);
      }
    }

    const visitor = await options.websiteVisitorId?.();
    if (visitor !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(visitor)) throw new Error('Invalid website visitor assertion.');
      headers.set('x-website-visitor-id', visitor);
    }
    const response = await doFetch(url, {
      method: config.method,
      headers,
      body: config.body === undefined ? undefined : JSON.stringify(config.body),
      cache: 'no-store',
      redirect: 'error',
      signal: config.signal ?? timeoutSignal(timeoutMs),
    });

    // An edge 502/504, an unknown path (Express's HTML 404) or an empty body is
    // not JSON. That is still an HTTP answer, so it becomes a BackendError with
    // the real status rather than a SyntaxError. Transport failures and
    // timeouts deliberately stay non-BackendErrors: callers treat those as
    // "outcome unknown" and retry with the same idempotency key.
    const text = await response.text();
    let payload: unknown;
    try {
      payload = text.length === 0 ? undefined : JSON.parse(text);
    } catch {
      payload = undefined;
    }
    if (!response.ok) {
      const parsed = apiErrorResponseSchema.safeParse(payload);
      if (parsed.success) {
        throw new BackendError(
          parsed.data.error.code,
          response.status,
          parsed.data.error.requestId,
          parsed.data.error.details,
          retryAfterOf(response),
        );
      }
      throw new BackendError('internal_error', response.status, requestId);
    }
    if (payload === undefined) throw new BackendError('internal_error', response.status, requestId);
    return config.responseSchema.parse(payload);
  }

  function proofHeader(proof?: WebsiteBotProof): HeaderMap {
    return {
      'x-turnstile-token':
        proof?.turnstileToken === undefined
          ? undefined
          : websiteBotTokenSchema.parse(proof.turnstileToken),
    };
  }

  function idempotencyHeader(option?: IdempotencyOption): HeaderMap {
    return {
      [IDEMPOTENCY_KEY_HEADER]:
        option?.idempotencyKey === undefined
          ? undefined
          : idempotencyKeySchema.parse(option.idempotencyKey),
    };
  }

  /**
   * The one streaming call. A failure before the first frame is an ordinary
   * JSON error envelope and is thrown as `BackendError`, exactly as `call`
   * does; while streaming, everything is a validated typed part and an unknown
   * part is skipped rather than rendered.
   */
  async function* streamAiChat(
    path: string,
    body: AiChatRequest,
    streamOptions?: { signal?: AbortSignal },
  ): AsyncGenerator<AiStreamPart, void, undefined> {
    const url = new URL(path, origin);
    assertApiPath(url, origin);
    const requestId = globalThis.crypto.randomUUID();
    const signals: AbortSignal[] = [
      timeoutSignal(body.effort === 'high' ? chatHighTimeoutMs : chatTimeoutMs),
    ];
    if (streamOptions?.signal) signals.push(streamOptions.signal);

    const response = await doFetch(url, {
      method: 'POST',
      headers: new Headers({
        authorization: `Bearer ${options.credential}`,
        accept: 'text/event-stream',
        'content-type': 'application/json',
        'x-request-id': requestId,
      }),
      body: JSON.stringify(aiChatRequestSchema.parse(body)),
      cache: 'no-store',
      redirect: 'error',
      signal: anySignal(signals),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.startsWith('text/event-stream') || !response.body) {
      const text = await response.text();
      let payload: unknown;
      try {
        payload = text.length === 0 ? undefined : JSON.parse(text);
      } catch {
        payload = undefined;
      }
      const parsed = apiErrorResponseSchema.safeParse(payload);
      if (parsed.success) {
        throw new BackendError(
          parsed.data.error.code,
          response.status,
          parsed.data.error.requestId,
          parsed.data.error.details,
          retryAfterOf(response),
        );
      }
      throw new BackendError('internal_error', response.status, requestId);
    }

    for await (const frame of readServerSentEvents(response.body)) {
      // `frame` is the raw `data:` text of the event, which is one JSON object
      // of the part schema; anything else (a malformed frame, a future part
      // kind) is skipped rather than thrown or rendered.
      let payload: unknown;
      try {
        payload = JSON.parse(frame);
      } catch {
        continue;
      }
      const wire = aiWirePartSchema.safeParse(payload);
      // Accept the previous release while frontend/backend roll independently.
      const parsed = aiStreamPartSchema.safeParse(wire.success ? wire.data.data : payload);
      if (parsed.success) yield parsed.data;
    }
  }

  /**
   * The one call whose success body is a file. A failure is the ordinary JSON
   * error envelope and is thrown as `BackendError`, exactly as `call` does; a
   * 200 that is not the workbook's media type is an error too, never a file.
   */
  async function downloadLeadExport(
    path: string,
    body: ExportLeadsRequest,
    exportOptions?: { signal?: AbortSignal },
  ): Promise<LeadExportFile> {
    const url = new URL(path, origin);
    assertApiPath(url, origin);
    const requestId = globalThis.crypto.randomUUID();
    const signals: AbortSignal[] = [timeoutSignal(exportTimeoutMs)];
    if (exportOptions?.signal) signals.push(exportOptions.signal);

    const response = await doFetch(url, {
      method: 'POST',
      headers: new Headers({
        authorization: `Bearer ${options.credential}`,
        accept: `${LEAD_EXPORT_CONTENT_TYPE}, application/json`,
        'content-type': 'application/json',
        'x-request-id': requestId,
      }),
      body: JSON.stringify(exportLeadsRequestSchema.parse(body)),
      cache: 'no-store',
      redirect: 'error',
      signal: anySignal(signals),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || !contentType.startsWith(LEAD_EXPORT_CONTENT_TYPE)) {
      const text = await response.text();
      let payload: unknown;
      try {
        payload = text.length === 0 ? undefined : JSON.parse(text);
      } catch {
        payload = undefined;
      }
      const parsed = apiErrorResponseSchema.safeParse(payload);
      if (parsed.success) {
        throw new BackendError(
          parsed.data.error.code,
          response.status,
          parsed.data.error.requestId,
          parsed.data.error.details,
          retryAfterOf(response),
        );
      }
      throw new BackendError('internal_error', response.status, requestId);
    }

    const blob = await response.blob();
    // Only the name the backend builds (`[a-z0-9-]` and `.xlsx`) is taken from the header.
    const named = /filename="([a-z0-9-]{1,200}\.xlsx)"/.exec(
      response.headers.get('content-disposition') ?? '',
    );
    const rows = Number(response.headers.get(LEAD_EXPORT_ROW_COUNT_HEADER) ?? '');
    return {
      blob,
      fileName: named?.[1],
      rowCount:
        response.headers.has(LEAD_EXPORT_ROW_COUNT_HEADER) &&
        Number.isSafeInteger(rows) &&
        rows >= 0
          ? rows
          : undefined,
    };
  }

  return {
    health: () =>
      call({ method: 'GET', path: '/api/v1/health', responseSchema: healthResponseSchema }),
    join: {
      check: (body) =>
        call({
          method: 'POST',
          path: '/api/v1/join/check',
          body: joinCheckRequestSchema.parse(body),
          responseSchema: joinCheckResponseSchema,
        }),
    },

    leads: {
      read: (leadId, opts) =>
        call({
          method: 'GET',
          path: `/api/v1/website/leads/${encode(leadId)}`,
          headers: { 'x-draft-grant': opts.draftGrant },
          responseSchema: readLeadResponseSchema,
        }),
      create: (body, opts) =>
        call({
          method: 'POST',
          path: '/api/v1/website/leads',
          body: createLeadRequestSchema.parse(body),
          headers: { ...proofHeader(opts), ...idempotencyHeader(opts) },
          responseSchema: createLeadResponseSchema,
        }),
      update: (leadId, body, opts) =>
        call({
          method: 'PATCH',
          path: `/api/v1/website/leads/${encode(leadId)}`,
          body: updateLeadRequestSchema.parse(body),
          headers: {
            'x-draft-grant': opts.draftGrant,
            ...proofHeader(opts),
            ...idempotencyHeader(opts),
          },
          responseSchema: updateLeadResponseSchema,
        }),
      createIdentityUpload: (leadId, body, proof) =>
        call({
          method: 'POST',
          path: `/api/v1/website/leads/${encode(leadId)}/identity/uploads`,
          body: createIdentityUploadRequestSchema.parse(body),
          headers: proofHeader(proof),
          responseSchema: createUploadIntentResponseSchema,
        }),
      submitIdentity: (leadId, body, proof) =>
        call({
          method: 'POST',
          path: `/api/v1/website/leads/${encode(leadId)}/identity`,
          body: submitLeadIdentityRequestSchema.parse(body),
          headers: proofHeader(proof),
          responseSchema: submitLeadIdentityResponseSchema,
        }),
    },

    plans: {
      list: (query) =>
        call({
          method: 'GET',
          path: '/api/v1/website/plans',
          query: { leadType: query?.leadType },
          responseSchema: listWebsitePlansResponseSchema,
        }),
    },

    uploads: {
      createIntent: (body, opts) =>
        call({
          method: 'POST',
          path: '/api/v1/website/uploads/intents',
          body: createUploadIntentRequestSchema.parse(body),
          headers: { 'x-draft-grant': opts.draftGrant, ...proofHeader(opts) },
          responseSchema: createUploadIntentResponseSchema,
        }),
      finalize: (uploadId, body, opts) =>
        call({
          method: 'POST',
          path: `/api/v1/website/uploads/${encode(uploadId)}/finalize`,
          body: finalizeUploadRequestSchema.parse(body),
          headers: { 'x-draft-grant': opts.draftGrant, ...proofHeader(opts) },
          responseSchema: finalizeUploadResponseSchema,
        }),
    },

    files: {
      createDownloadLink: (fileId, opts) =>
        call({
          method: 'POST',
          path: `/api/v1/website/files/${encode(fileId)}/download-link`,
          headers: { 'x-draft-grant': opts.draftGrant, ...proofHeader(opts) },
          responseSchema: createDownloadLinkResponseSchema,
        }),
    },

    tracking: {
      requestCode: (body, proof) =>
        call({
          method: 'POST',
          path: '/api/v1/website/tracking/code',
          body: trackingCodeRequestSchema.parse(body),
          headers: proofHeader(proof),
          responseSchema: trackingCodeResponseSchema,
        }),
      verify: (body, proof) =>
        call({
          method: 'POST',
          path: '/api/v1/website/tracking/verify',
          body: trackingVerifyRequestSchema.parse(body),
          headers: proofHeader(proof),
          responseSchema: trackingVerifyResponseSchema,
        }),
      orders: (opts) =>
        call({
          method: 'GET',
          path: '/api/v1/website/tracking/orders',
          headers: { 'x-customer-grant': opts.customerGrant },
          responseSchema: trackingOrdersResponseSchema,
        }),
      requestChange: (reference, body, opts) =>
        call({
          method: 'POST',
          path: `/api/v1/website/tracking/orders/${encode(reference)}/changes`,
          body: createTrackedChangeRequestSchema.parse(body),
          headers: { 'x-customer-grant': opts.customerGrant, ...proofHeader(opts) },
          responseSchema: trackedChangeResponseSchema,
        }),
      createUpload: (reference, body, opts) =>
        call({
          method: 'POST',
          path: `/api/v1/website/tracking/orders/${encode(reference)}/uploads/intents`,
          body: trackingUploadIntentRequestSchema.parse(body),
          headers: { 'x-customer-grant': opts.customerGrant, ...proofHeader(opts) },
          responseSchema: createUploadIntentResponseSchema,
        }),
      finalizeUpload: (reference, uploadId, body, opts) =>
        call({
          method: 'POST',
          path: `/api/v1/website/tracking/orders/${encode(reference)}/uploads/${encode(
            uploadId,
          )}/finalize`,
          body: finalizeUploadRequestSchema.parse(body),
          headers: { 'x-customer-grant': opts.customerGrant, ...proofHeader(opts) },
          responseSchema: trackedChangeResponseSchema,
        }),
    },

    staff: {
      centralDirectory: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/central/workspaces/${encode(workspaceId)}/members`,
          responseSchema: listAssignableMembersResponseSchema,
        }),
      centralSites: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/central/sites',
          responseSchema: staffWorkspacesResponseSchema,
        }),
      centralOverview: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/central/overview',
          responseSchema: centralOverviewResponseSchema,
        }),
      centralActivity: (query) =>
        call({
          method: 'GET',
          path: '/api/v1/staff/central/activity',
          query: centralActivityQuerySchema.parse(query),
          responseSchema: centralActivityResponseSchema,
        }),
      centralPeople: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/central/people',
          responseSchema: centralPeopleResponseSchema,
        }),
      centralStaff: (body) =>
        call({
          method: 'POST',
          path: '/api/v1/staff/central/staff',
          body: centralStaffRequestSchema.parse(body),
          responseSchema: centralStaffResponseSchema,
        }),
      centralInvite: (body) =>
        call({
          method: 'POST',
          path: '/api/v1/staff/central/invitations',
          body: centralInviteRequestSchema.parse(body),
          responseSchema: centralInviteResponseSchema,
        }),
      centralSales: (body) =>
        call({
          method: 'POST',
          path: '/api/v1/staff/central/sales',
          body: centralSalesRequestSchema.parse(body),
          responseSchema: centralSalesResponseSchema,
        }),
      centralSettings: (body) =>
        call({
          method: 'POST',
          path: '/api/v1/staff/central/report-settings',
          body: centralSettingsRequestSchema.parse(body),
          responseSchema: centralSettingsResponseSchema,
        }),
      centralSession: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/central/session',
          responseSchema: centralAdminSessionResponseSchema,
        }),
      listWorkspaces: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/workspaces',
          responseSchema: staffWorkspacesResponseSchema,
        }),
      updateProfile: (body) =>
        call({
          method: 'PATCH',
          path: '/api/v1/staff/profile',
          body: updateStaffProfileRequestSchema.parse(body),
          responseSchema: updateStaffProfileResponseSchema,
        }),
      listPhotos: () =>
        call({
          method: 'GET',
          path: '/api/v1/staff/photos',
          responseSchema: listStaffPhotosResponseSchema,
        }),
      workspaceAccess: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/access`,
          responseSchema: staffWorkspaceAccessResponseSchema,
        }),
      invite: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/invitations`,
          body: inviteStaffRequestSchema.parse(body),
          responseSchema: inviteStaffResponseSchema,
        }),
      revokeMembership: (workspaceId, membershipId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/memberships/${encode(membershipId)}`,
          responseSchema: revokeStaffResponseSchema,
        }),
      setMemberRoles: (workspaceId, membershipId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/memberships/${encode(membershipId)}/roles`,
          body: setMemberRolesRequestSchema.parse(body),
          responseSchema: setMemberRolesResponseSchema,
        }),
      listMembers: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/members`,
          responseSchema: listAssignableMembersResponseSchema,
        }),
      listInvitations: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/invitations`,
          responseSchema: listInvitationsResponseSchema,
        }),
      resendInvitation: (workspaceId, membershipId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/invitations/${encode(membershipId)}/resend`,
          responseSchema: resendInvitationResponseSchema,
        }),
      listServiceCredentials: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/service-credentials`,
          responseSchema: listServiceCredentialsResponseSchema,
        }),
      createServiceCredential: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/service-credentials`,
          body: createServiceCredentialRequestSchema.parse(body),
          responseSchema: createServiceCredentialResponseSchema,
        }),
      updateServiceCredential: (workspaceId, credentialId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/service-credentials/${encode(credentialId)}`,
          body: updateServiceCredentialRequestSchema.parse(body),
          responseSchema: updateServiceCredentialResponseSchema,
        }),
      revokeServiceCredential: (workspaceId, credentialId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/service-credentials/${encode(credentialId)}`,
          responseSchema: revokeServiceCredentialResponseSchema,
        }),
      previewLeadImport: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/import/preview`,
          body: previewLeadImportRequestSchema.parse(body),
          responseSchema: previewLeadImportResponseSchema,
        }),
      startLeadImport: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/import`,
          body: startLeadImportRequestSchema.parse(body),
          responseSchema: leadImportBatchResponseSchema,
        }),
      processLeadImport: (workspaceId, batchId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/import/${encode(batchId)}/process`,
          body: {},
          responseSchema: leadImportBatchResponseSchema,
        }),
      listLeadImports: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/import`,
          responseSchema: listLeadImportsResponseSchema,
        }),
      getLeadImport: (workspaceId, batchId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/import/${encode(batchId)}`,
          responseSchema: leadImportDetailResponseSchema,
        }),
      exportLeads: (workspaceId, body, exportOptions) =>
        downloadLeadExport(
          `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/export`,
          body,
          exportOptions,
        ),
      listLeads: (workspaceId, query) => {
        const where =
          typeof query?.where === 'string'
            ? query.where
            : query?.where && query.where.length > 0
              ? JSON.stringify(query.where)
              : undefined;
        const columns =
          typeof query?.columns === 'string'
            ? query.columns
            : query?.columns && query.columns.length > 0
              ? query.columns.join(',')
              : undefined;
        const q = query && 'q' in query ? query.q : undefined;
        // A search is a customer's name, email or phone: in the body, never the URL (#83).
        if (q !== undefined) {
          return call({
            method: 'POST',
            path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/search`,
            body: searchWorkspaceLeadsRequestSchema.parse({
              q,
              status: query?.status,
              type: query?.type,
              stage: query?.stage,
              assignee: query?.assignee,
              view: query?.view,
              dueBy: query?.dueBy,
              importBatchId: query?.importBatchId,
              where: where === undefined ? undefined : jsonValue(where),
              sort: query?.sort,
              columns: columns?.split(','),
              page: query?.page,
              pageSize: query?.pageSize,
            }),
            responseSchema: listWorkspaceLeadsResponseSchema,
          });
        }
        return call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads`,
          query: {
            status: query?.status,
            type: query?.type,
            stage: query?.stage,
            assignee: query?.assignee,
            view: query?.view,
            dueBy: query?.dueBy,
            importBatchId: query?.importBatchId,
            where,
            sort: query?.sort,
            columns,
            page: query?.page,
            pageSize: query?.pageSize,
          },
          responseSchema: listWorkspaceLeadsResponseSchema,
        });
      },
      leadsSummary: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/summary`,
          query: { dueBy: query?.dueBy, usedProperties: query?.usedProperties },
          responseSchema: leadsSummaryResponseSchema,
        }),
      leadStats: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/stats`,
          query: { leadType: query.leadType, days: query.days },
          responseSchema: leadStatsResponseSchema,
        }),
      analytics: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/analytics`,
          query: {
            from: query.from,
            to: query.to,
            compare: query.compare,
            group: query.group,
            leadType: query.leadType,
            source: query.source,
            partner: query.partner,
            assignee: query.assignee,
            paymentStatus: query.paymentStatus,
            planId: query.planId,
            delivery: query.delivery,
            where: query.where,
          },
          responseSchema: analyticsResponseSchema,
        }),
      sourceReport: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/sources`,
          query: { leadType: query.leadType, days: query.days },
          responseSchema: sourceReportResponseSchema,
        }),
      myDailyReport: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/mine`,
          query: { date: query?.date },
          responseSchema: myDailyReportResponseSchema,
        }),
      agentLeaderboard: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/leaderboard`,
          query: agentLeaderboardQuerySchema.parse(query),
          responseSchema: agentLeaderboardResponseSchema,
        }),
      myAgentPerformance: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/mine`,
          responseSchema: agentPerformanceResponseSchema,
        }),
      agentTeamGoals: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/team`,
          responseSchema: agentTeamGoalsResponseSchema,
        }),
      agentGoalAdministration: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/administration`,
          responseSchema: agentGoalAdministrationResponseSchema,
        }),
      createAgentGoal: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/goals`,
          body: goalCreateSchema.parse(body),
          responseSchema: goalMutationResponseSchema,
        }),
      editAgentGoal: (workspaceId, goalId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/goals/${encode(goalId)}`,
          body: goalEditSchema.parse(body),
          responseSchema: goalMutationResponseSchema,
        }),
      stopAgentGoalRenewal: (workspaceId, goalId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/goals/${encode(goalId)}/stop-renewal`,
          responseSchema: goalMutationResponseSchema,
        }),
      payAgentGoal: (workspaceId, goalId, body) =>
        call({
          body: goalPaymentSchema.parse(body),
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/goals/${encode(goalId)}/mark-paid`,
          responseSchema: goalMutationResponseSchema,
        }),
      saveAgentPerformanceSettings: (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/settings`,
          body: agentPerformanceSettingsSchema.parse(body),
          responseSchema: goalMutationResponseSchema,
        }),
      saveAgentCommissionOverride: (workspaceId, actorId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/settings/agents/${encode(actorId)}`,
          body: agentCommissionOverrideSchema.parse(body),
          responseSchema: goalMutationResponseSchema,
        }),
      assignAgentConversionCredit: (workspaceId, leadId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/performance/conversions/${encode(leadId)}/credit`,
          body: manualConversionCreditSchema.parse(body),
          responseSchema: goalMutationResponseSchema,
        }),
      dailyReportCheckIn: (workspaceId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/check-in`,
          responseSchema: dailyReportCheckInResponseSchema,
        }),
      saveDailyReportDraft: (workspaceId, sessionId, notes) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/sessions/${encode(sessionId)}/draft`,
          body: dailyReportNotesSchema.parse(notes),
          responseSchema: dailyReportSaveDraftResponseSchema,
        }),
      dailyReportCheckout: (workspaceId, sessionId, notes) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/sessions/${encode(sessionId)}/checkout`,
          body: dailyReportNotesSchema.parse(notes),
          responseSchema: dailyReportCheckoutResponseSchema,
        }),
      dailyReportTeam: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/team`,
          query: { date: query?.date },
          responseSchema: dailyReportTeamResponseSchema,
        }),
      dailyReportMember: (workspaceId, employeeId, date) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/reports/daily/team/${encode(employeeId)}`,
          query: { date },
          responseSchema: dailyReportMemberResponseSchema,
        }),
      leadBoard: (workspaceId, query) => {
        const where =
          typeof query.where === 'string'
            ? query.where
            : query.where && query.where.length > 0
              ? JSON.stringify(query.where)
              : undefined;
        const q = 'q' in query ? query.q : undefined;
        if (q !== undefined) {
          return call({
            method: 'POST',
            path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/board/search`,
            body: searchLeadBoardRequestSchema.parse({
              q,
              type: query.type,
              assignee: query.assignee,
              importBatchId: query.importBatchId,
              where: where === undefined ? undefined : jsonValue(where),
              perStage: query.perStage,
            }),
            responseSchema: leadBoardResponseSchema,
          });
        }
        return call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/board`,
          query: {
            type: query.type,
            assignee: query.assignee,
            importBatchId: query.importBatchId,
            where,
            perStage: query.perStage,
          },
          responseSchema: leadBoardResponseSchema,
        });
      },
      getLead: (workspaceId, leadId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}`,
          responseSchema: getWorkspaceLeadResponseSchema,
        }),
      updateLead: (workspaceId, leadId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}`,
          body: updateWorkspaceLeadRequestSchema.parse(body),
          responseSchema: updateWorkspaceLeadResponseSchema,
        }),
      markLeadOpened: (workspaceId, leadId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/opened`,
          responseSchema: markLeadOpenedResponseSchema,
        }),
      emailLeadCustomer: (workspaceId, leadId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/customer-emails`,
          body: queueCustomerEmailRequestSchema.parse(body),
          responseSchema: queueCustomerEmailResponseSchema,
        }),
      archiveLead: (workspaceId, leadId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/archive`,
          responseSchema: leadTrashResponseSchema,
        }),
      trashLead: (workspaceId, leadId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/trash`,
          responseSchema: leadTrashResponseSchema,
        }),
      restoreLead: (workspaceId, leadId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/restore`,
          responseSchema: leadTrashResponseSchema,
        }),
      createLeadNote: (workspaceId, leadId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/notes`,
          body: createLeadNoteRequestSchema.parse(body),
          responseSchema: createLeadNoteResponseSchema,
        }),
      createLeadTask: (workspaceId, leadId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/tasks`,
          body: createLeadTaskRequestSchema.parse(body),
          responseSchema: leadTaskResponseSchema,
        }),
      createPlainTask: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/tasks`,
          body: createPlainTaskRequestSchema.parse(body),
          responseSchema: leadTaskResponseSchema,
        }),
      updateTask: (workspaceId, taskId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/tasks/${encode(taskId)}`,
          body: updateLeadTaskRequestSchema.parse(body),
          responseSchema: leadTaskResponseSchema,
        }),
      listTasks: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/tasks`,
          query: {
            assignee: query?.assignee,
            status: query?.status,
            dueBy: query?.dueBy,
            plain: query?.plain,
            page: query?.page,
            pageSize: query?.pageSize,
          },
          responseSchema: listWorkspaceTasksResponseSchema,
        }),
      listMailbox: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/mail`,
          query: { page: query?.page, box: query?.box, tag: query?.tag, leadId: query?.leadId },
          responseSchema: mailboxResponseSchema,
        }),
      searchMailbox: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/mail/search`,
          body: searchMailboxRequestSchema.parse(body),
          responseSchema: mailboxResponseSchema,
        }),
      getWebAnalytics: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/web-analytics`,
          query: { days: query?.days },
          responseSchema: webAnalyticsResponseSchema,
        }),
      getPropertyModel: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/properties`,
          query: { object: query?.object },
          responseSchema: propertyModelResponseSchema,
        }),
      createProperty: (workspaceId, body, query) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/properties`,
          query: { object: query?.object },
          body: createCustomPropertySchema.parse(body),
          responseSchema: propertyResponseSchema,
        }),
      updateProperty: (workspaceId, key, body, query) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/properties/${encode(key)}`,
          query: { object: query?.object },
          body: updatePropertySchema.parse(body),
          responseSchema: propertyResponseSchema,
        }),
      deleteProperty: (workspaceId, key, query) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/properties/${encode(key)}`,
          query: { object: query?.object },
          responseSchema: deletePropertyResponseSchema,
        }),
      savePropertyLayout: (workspaceId, leadType, body, query) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/properties/layouts/${encode(leadType)}`,
          query: { object: query?.object },
          body: savePropertyLayoutRequestSchema.parse(body),
          responseSchema: propertyLayoutResponseSchema,
        }),
      listSavedViews: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/views`,
          query: { object: query?.object },
          responseSchema: listSavedViewsResponseSchema,
        }),
      createSavedView: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/views`,
          body: createSavedViewRequestSchema.parse(body),
          responseSchema: savedViewResponseSchema,
        }),
      updateSavedView: (workspaceId, viewId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/views/${encode(viewId)}`,
          body: updateSavedViewRequestSchema.parse(body),
          responseSchema: savedViewResponseSchema,
        }),
      deleteSavedView: (workspaceId, viewId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/views/${encode(viewId)}`,
          responseSchema: deleteSavedViewResponseSchema,
        }),
      listPlans: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/plans`,
          query: { leadType: query?.leadType, includeInactive: query?.includeInactive },
          responseSchema: listPlansResponseSchema,
        }),
      createPlan: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/plans`,
          body: createPlanRequestSchema.parse(body),
          responseSchema: planResponseSchema,
        }),
      updatePlan: (workspaceId, planId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/plans/${encode(planId)}`,
          body: updatePlanRequestSchema.parse(body),
          responseSchema: planResponseSchema,
        }),
      listJobPostings: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/jobs`,
          responseSchema: listJobPostingsResponseSchema,
        }),
      createJobPosting: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/jobs`,
          body: createJobPostingRequestSchema.parse(body),
          responseSchema: jobPostingResponseSchema,
        }),
      getJobPosting: (workspaceId, jobId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/jobs/${encode(jobId)}`,
          responseSchema: jobPostingResponseSchema,
        }),
      updateJobPosting: (workspaceId, jobId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/jobs/${encode(jobId)}`,
          body: updateJobPostingRequestSchema.parse(body),
          responseSchema: jobPostingResponseSchema,
        }),
      listJobApplications: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications`,
          query: {
            job: query?.job,
            stage: query?.stage,
            flagged: query?.flagged,
            cursor: query?.cursor,
          },
          responseSchema: listJobApplicationsResponseSchema,
        }),
      getJobApplication: (workspaceId, applicationId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications/${encode(applicationId)}`,
          responseSchema: jobApplicationResponseSchema,
        }),
      eraseJobApplication: (workspaceId, applicationId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications/${encode(applicationId)}`,
          responseSchema: eraseJobApplicationResponseSchema,
        }),
      updateJobApplicationStage: (workspaceId, applicationId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications/${encode(applicationId)}`,
          body: updateJobApplicationStageRequestSchema.parse(body),
          responseSchema: jobApplicationResponseSchema,
        }),
      addJobApplicationNote: (workspaceId, applicationId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications/${encode(applicationId)}/notes`,
          body: addJobApplicationNoteRequestSchema.parse(body),
          responseSchema: jobApplicationResponseSchema,
        }),
      createJobApplicationFileLink: (workspaceId, applicationId, fileId, disposition) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/hiring/applications/${encode(applicationId)}/files/${encode(fileId)}/link`,
          query: { disposition },
          responseSchema: jobApplicationFileLinkResponseSchema,
        }),
      getEmailSettings: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/settings`,
          responseSchema: emailSettingsResponseSchema,
        }),
      updateSiteBranding: (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/branding`,
          body: updateSiteBrandingRequestSchema.parse(body),
          responseSchema: siteBrandingResponseSchema,
        }),
      updateEmailSettings: (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/settings`,
          body: updateEmailSettingsRequestSchema.parse(body),
          responseSchema: emailSettingsResponseSchema,
        }),
      listEmailTemplates: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates`,
          query: { archived: query?.archived, before: query?.before },
          responseSchema: listSiteEmailTemplatesResponseSchema,
        }),
      updateEmailTemplate: (workspaceId, key, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates/${encode(key)}`,
          body: updateEmailTemplateRequestSchema.parse(body),
          responseSchema: siteEmailTemplateResponseSchema,
        }),
      previewEmailTemplate: (workspaceId, key, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates/${encode(key)}/preview`,
          body: previewEmailTemplateRequestSchema.parse(body),
          responseSchema: previewEmailTemplateResponseSchema,
        }),
      sendTestEmail: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates/${encode(key)}/test`,
          responseSchema: sendTestEmailResponseSchema,
        }),
      listAutomations: (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations`,
          query: { archived: query?.archived, before: query?.before },
          responseSchema: flowListResponseSchema,
        }),
      updateAutomation: (workspaceId, key, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}`,
          body: toggleFlowRequestSchema.parse(body),
          responseSchema: flowToggleResponseSchema,
        }),
      listAutomationRuns: (workspaceId, key, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/runs`,
          query: { before: query?.before },
          responseSchema: listFlowRunsResponseSchema,
        }),
      getAutomationLeadCounts: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/lead-counts`,
          responseSchema: flowLeadCountsResponseSchema,
        }),
      getAutomationStats: (workspaceId, key) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/stats`,
          responseSchema: flowStatsResponseSchema,
        }),
      createAutomation: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations`,
          body: createFlowRequestSchema.parse(body),
          responseSchema: flowDetailResponseSchema,
        }),
      listCampaigns: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/campaigns`,
          responseSchema: campaignListResponseSchema,
        }),
      saveCampaignSettings: (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/campaigns/settings`,
          body: campaignSettingsSchema.parse(body),
          responseSchema: campaignSettingsResponseSchema,
        }),
      listCampaignLeads: (workspaceId, key, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/campaigns/${encode(key)}/leads`,
          query: { status: query?.status, offset: query?.offset },
          responseSchema: campaignLeadsResponseSchema,
        }),
      addCampaignAudience: (workspaceId, key, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/campaigns/${encode(key)}/audience`,
          body: campaignAudienceRequestSchema.parse(body),
          responseSchema: campaignAudienceResponseSchema,
        }),
      listLeadTags: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/lead-tags`,
          responseSchema: leadTagsResponseSchema,
        }),
      createLeadTag: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/lead-tags`,
          body: createLeadTagRequestSchema.parse(body),
          responseSchema: createLeadTagResponseSchema,
        }),
      deleteLeadTag: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/lead-tags/delete`,
          body: deleteLeadTagRequestSchema.parse(body),
          responseSchema: deleteLeadTagResponseSchema,
        }),
      getLeadCampaign: (workspaceId, leadId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/campaign`,
          responseSchema: leadCampaignResponseSchema,
        }),
      pickLeadCampaign: (workspaceId, leadId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(leadId)}/campaign`,
          body: pickCampaignRequestSchema.parse(body),
          responseSchema: leadCampaignResponseSchema,
        }),
      getAutomationCatalog: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/catalog`,
          responseSchema: flowCatalogResponseSchema,
        }),
      getConnectedApps: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps`,
          responseSchema: connectedAppsResponseSchema,
        }),
      getConnectedAppOptions: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps/options`,
          responseSchema: connectedAppOptionsResponseSchema,
        }),
      listAppMessages: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps/messages`,
          responseSchema: listAppMessagesResponseSchema,
        }),
      saveAppSubscription: (workspaceId, connectionId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps/subscriptions/${encode(connectionId)}`,
          body: saveAppSubscriptionRequestSchema.parse(body),
          responseSchema: appSubscriptionResponseSchema,
        }),
      createAppKey: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps/keys`,
          body: createAppKeyRequestSchema.parse(body),
          responseSchema: createAppKeyResponseSchema,
        }),
      revokeAppKey: (workspaceId, keyId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/connected-apps/keys/${encode(keyId)}/revoke`,
          responseSchema: appKeyResponseSchema,
        }),
      listAutomationConnections: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automation-connections`,
          responseSchema: listConnectionsResponseSchema,
        }),
      createAutomationConnection: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automation-connections`,
          body: saveConnectionRequestSchema.parse(body),
          responseSchema: connectionResponseSchema,
        }),
      updateAutomationConnection: (workspaceId, connectionId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automation-connections/${encode(connectionId)}`,
          body: saveConnectionRequestSchema.parse(body),
          responseSchema: connectionResponseSchema,
        }),
      archiveAutomationConnection: (workspaceId, connectionId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automation-connections/${encode(connectionId)}/archive`,
          responseSchema: archiveConnectionResponseSchema,
        }),
      testAutomationConnection: (workspaceId, connectionId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automation-connections/${encode(connectionId)}/test`,
          responseSchema: testConnectionResponseSchema,
        }),
      getAutomation: (workspaceId, key) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}`,
          responseSchema: flowDetailResponseSchema,
        }),
      updateAutomationDetails: (workspaceId, key, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}`,
          body: updateFlowDetailsRequestSchema.parse(body),
          responseSchema: flowDetailResponseSchema,
        }),
      saveAutomationDraft: (workspaceId, key, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/draft`,
          body: saveFlowDraftRequestSchema.parse(body),
          responseSchema: flowDetailResponseSchema,
        }),
      discardAutomationDraft: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/draft/discard`,
          responseSchema: flowDetailResponseSchema,
        }),
      activateAutomation: (workspaceId, key, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/activate`,
          body: activateFlowRequestSchema.parse(body),
          responseSchema: flowDetailResponseSchema,
        }),
      resetAutomation: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/reset`,
          responseSchema: flowDetailResponseSchema,
        }),
      archiveAutomation: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/archive`,
          responseSchema: flowDetailResponseSchema,
        }),
      restoreAutomation: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/restore`,
          responseSchema: flowDetailResponseSchema,
        }),
      getAutomationVersion: (workspaceId, key, version) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/versions/${encode(String(version))}`,
          responseSchema: flowVersionResponseSchema,
        }),
      getAutomationRun: (workspaceId, key, runId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/runs/${encode(runId)}`,
          responseSchema: flowRunResponseSchema,
        }),
      testAutomation: (workspaceId, key, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/automations/${encode(key)}/test`,
          body: testFlowRequestSchema.parse(body ?? {}),
          responseSchema: testFlowResponseSchema,
        }),
      createEmailTemplate: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates`,
          body: createEmailTemplateRequestSchema.parse(body),
          responseSchema: siteEmailTemplateResponseSchema,
        }),
      archiveEmailTemplate: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates/${encode(key)}/archive`,
          responseSchema: siteEmailTemplateResponseSchema,
        }),
      restoreEmailTemplate: (workspaceId, key) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/email/templates/${encode(key)}/restore`,
          responseSchema: siteEmailTemplateResponseSchema,
        }),
      listJobs: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/jobs`,
          responseSchema: listWorkspaceJobsResponseSchema,
        }),
      retryJob: (workspaceId, jobId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/jobs/${encode(jobId)}/retry`,
          responseSchema: retryWorkspaceJobResponseSchema,
        }),
      resolveUncertainJob: (workspaceId, jobId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/jobs/${encode(jobId)}/resolve`,
          body: resolveUncertainJobRequestSchema.parse(body),
          responseSchema: resolveUncertainJobResponseSchema,
        }),
      createExport: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/exports`,
          body: createExportRequestSchema.parse(body),
          responseSchema: createExportResponseSchema,
        }),
      reviewFile: (workspaceId, fileId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/files/${encode(fileId)}/review`,
          body: reviewFileRequestSchema.parse(body),
          responseSchema: reviewFileResponseSchema,
        }),
      fileDownloadLink: (workspaceId, fileId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/files/${encode(fileId)}/download-link`,
          body: createDownloadLinkRequestSchema.parse(body ?? {}),
          responseSchema: createDownloadLinkResponseSchema,
        }),
      revealLeadIdentity: (workspaceId, leadId, identityId) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(
            leadId,
          )}/identities/${encode(identityId)}/reveal`,
          responseSchema: revealLeadIdentityResponseSchema,
        }),
      approveChangeRequest: (workspaceId, leadId, changeRequestId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(
            leadId,
          )}/change-requests/${encode(changeRequestId)}/approve`,
          body: resolveChangeRequestRequestSchema.parse(body),
          responseSchema: resolveChangeRequestResponseSchema,
        }),
      rejectChangeRequest: (workspaceId, leadId, changeRequestId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/leads/${encode(
            leadId,
          )}/change-requests/${encode(changeRequestId)}/reject`,
          body: resolveChangeRequestRequestSchema.parse(body),
          responseSchema: resolveChangeRequestResponseSchema,
        }),
      saveAiAutomation: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/automations/save`,
          body: aiAutomationTokenRequestSchema.parse(body),
          responseSchema: aiAutomationSaveResponseSchema,
        }),
      reviseAiAutomation: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/automations/revise`,
          body: aiAutomationReviseRequestSchema.parse(body),
          responseSchema: aiAutomationProposalSchema,
        }),
      simulateAiAutomation: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/automations/simulate`,
          body: aiAutomationSimulateRequestSchema.parse(body),
          responseSchema: aiAutomationSimulationSchema,
        }),
      assistAiMail: (workspaceId, body, options) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/mail`,
          body: aiMailRequestSchema.parse(body),
          responseSchema: aiMailResponseSchema,
          signal: anySignal([
            timeoutSignal(chatTimeoutMs),
            ...(options?.signal ? [options.signal] : []),
          ]),
        }),
      reviseAiAction: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/actions/revise`,
          body: reviseAiCardRequestSchema.parse(body),
          responseSchema: aiActionCardSchema,
        }),
      confirmAiAction: (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/actions/confirm`,
          body: confirmAiCardRequestSchema.parse(body),
          responseSchema: confirmAiCardResponseSchema,
        }),
      aiCapabilities: (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/capabilities`,
          responseSchema: aiCapabilitiesResponseSchema,
        }),
      askAi: (workspaceId, body, streamOptions) =>
        streamAiChat(
          `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/chat`,
          body,
          streamOptions,
        ),
      listAiConversations: async (workspaceId, query) => {
        const parsed = listAiConversationsQuerySchema.parse(query ?? {});
        return call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/conversations`,
          query: { cursor: parsed.cursor, limit: parsed.limit, q: parsed.q },
          responseSchema: listAiConversationsResponseSchema,
        });
      },
      getAiConversation: async (workspaceId, conversationId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/conversations/${encode(conversationId)}`,
          responseSchema: getAiConversationResponseSchema,
        }),
      renameAiConversation: async (workspaceId, conversationId, body) =>
        call({
          method: 'PATCH',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/conversations/${encode(conversationId)}`,
          body: renameAiConversationRequestSchema.parse(body),
          responseSchema: aiConversationResponseSchema,
        }),
      deleteAiConversation: async (workspaceId, conversationId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/conversations/${encode(conversationId)}`,
          responseSchema: deleteAiConversationResponseSchema,
        }),
      createAiAttachmentIntent: async (workspaceId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/attachments/intents`,
          body: createAiAttachmentIntentRequestSchema.parse(body),
          responseSchema: createAiAttachmentIntentResponseSchema,
        }),
      finalizeAiAttachment: async (workspaceId, attachmentId, body) =>
        call({
          method: 'POST',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/attachments/${encode(attachmentId)}/finalize`,
          body: finalizeAiAttachmentRequestSchema.parse(body),
          responseSchema: finalizeAiAttachmentResponseSchema,
        }),
      deleteAiAttachment: async (workspaceId, attachmentId) =>
        call({
          method: 'DELETE',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/attachments/${encode(attachmentId)}`,
          responseSchema: deleteAiAttachmentResponseSchema,
        }),
      getAiAttachmentLink: async (workspaceId, attachmentId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/attachments/${encode(attachmentId)}/link`,
          responseSchema: aiAttachmentLinkResponseSchema,
        }),
      getAiUsage: async (workspaceId, query) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/usage`,
          query: { period: aiUsageQuerySchema.parse(query ?? {}).period },
          responseSchema: aiUsageResponseSchema,
        }),
      centralModels: async (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/central/workspaces/${encode(workspaceId)}/ai/model-settings`,
          responseSchema: aiModelSettingsResponseSchema,
        }),
      saveCentralModels: async (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/central/workspaces/${encode(workspaceId)}/ai/model-settings`,
          body: updateAiModelSettingsRequestSchema.parse(body),
          responseSchema: updateAiModelSettingsResponseSchema,
        }),
      getAiModelSettings: async (workspaceId) =>
        call({
          method: 'GET',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/model-settings`,
          responseSchema: aiModelSettingsResponseSchema,
        }),
      updateAiModelSettings: async (workspaceId, body) =>
        call({
          method: 'PUT',
          path: `/api/v1/staff/workspaces/${encode(workspaceId)}/ai/model-settings`,
          body: updateAiModelSettingsRequestSchema.parse(body),
          responseSchema: updateAiModelSettingsResponseSchema,
        }),
    },
  };
}
