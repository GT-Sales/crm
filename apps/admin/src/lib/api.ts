import type {
  AiMailRequest,
  AiMailResponse,
  AnalyticsQueryInput,
  AnalyticsResponse,
  MailboxQuery,
  MailboxResponse,
  SearchMailboxRequest,
  WebAnalyticsQuery,
  WebAnalyticsResponse,
  AiAutomationDraft,
  AiAutomationProposal,
  AiAutomationSaveResponse,
  AiAutomationSimulation,
} from '@gt-sales/contracts';
import type { AssignableStaffRoleName } from '@gt-sales/types';
import type { AiAutomationSimulateRequest } from '@gt-sales/contracts';
import type {
  AiAttachmentLinkResponse,
  AiConversationResponse,
  AiModelSettingsResponse,
  AiUsageQueryInput,
  AiUsageResponse,
  CreateAiAttachmentIntentRequest,
  CreateAiAttachmentIntentResponse,
  DeleteAiAttachmentResponse,
  DeleteAiConversationResponse,
  FinalizeAiAttachmentResponse,
  GetAiConversationResponse,
  ListAiConversationsQueryInput,
  ListAiConversationsResponse,
  UpdateAiModelSettingsRequest,
  UpdateAiModelSettingsResponse,
} from '@gt-sales/contracts';
import {
  BackendError,
  createBackendClient,
  type AiCapabilitiesResponse,
  type AiCardDraft,
  type AiActionCard,
  type ConfirmAiCardResponse,
  type AiChatRequest,
  type AiStreamPart,
  type CampaignAudienceRequest,
  type CampaignAudienceResponse,
  type CampaignLeadsQuery,
  type CampaignLeadsResponse,
  type CampaignListResponse,
  type CampaignSettings,
  type CampaignSettingsResponse,
  type FlowLeadCountsResponse,
  type FlowStatsResponse,
  type LeadCampaignResponse,
  type CreateLeadTagResponse,
  type DeleteLeadTagResponse,
  type LeadTagsResponse,
  type AutomationKey,
  type ActivateFlowRequest,
  type ArchiveConnectionResponse,
  type ConnectionResponse,
  type ListConnectionsResponse,
  type SaveConnectionRequest,
  type TestConnectionResponse,
  type CreateEmailTemplateRequest,
  type CreateFlowRequest,
  type FlowCatalogResponse,
  type FlowDetailResponse,
  type FlowListQuery,
  type FlowListResponse,
  type FlowRunResponse,
  type FlowToggleResponse,
  type FlowVersionResponse,
  type ListEmailTemplatesQuery,
  type ListFlowRunsQuery,
  type ListFlowRunsResponse,
  type SaveFlowDraftRequest,
  type TestFlowRequest,
  type TestFlowResponse,
  type ToggleFlowRequest,
  type UpdateFlowDetailsRequest,
  type CreateDownloadLinkResponse,
  type CreateSavedViewRequestInput,
  type CreatePlanRequestInput,
  type EmailTemplateKey,
  type EmailSettingsResponse,
  type ListSiteEmailTemplatesResponse,
  type SiteEmailTemplateResponse,
  type PreviewEmailTemplateRequest,
  type PreviewEmailTemplateResponse,
  type SendTestEmailResponse,
  type UpdateEmailSettingsRequestInput,
  type UpdateSiteBrandingRequestInput,
  type SiteBrandingResponse,
  type UpdateEmailTemplateRequest,
  type DeletePropertyResponse,
  type ListPlansQueryInput,
  type ListPlansResponse,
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
  type PlanResponse,
  type PropertyObject,
  type UpdatePlanRequest,
  type DeleteSavedViewResponse,
  type ListSavedViewsResponse,
  type PropertyLayoutResponse,
  type PropertyModelResponse,
  type PropertyResponse,
  type SavePropertyLayoutRequest,
  type SavedViewResponse,
  type UpdateProperty,
  type UpdateSavedViewRequest,
  type CreateLeadNoteResponse,
  type CreateLeadTaskRequest,
  type CreatePlainTaskRequest,
  type GetWorkspaceLeadResponse,
  type ExportLeadsRequest,
  type LeadExportFile,
  type LeadBoardQueryInput,
  type LeadBoardResponse,
  type LeadsSummaryQuery,
  type LeadsSummaryResponse,
  type SourceReportQuery,
  type SourceReportResponse,
  type LeadTaskResponse,
  type LeadTrashResponse,
  type MarkLeadOpenedResponse,
  type QueueCustomerEmailRequest,
  type QueueCustomerEmailResponse,
  type ListWorkspaceTasksQuery,
  type ListWorkspaceTasksResponse,
  type UpdateLeadTaskRequest,
  type ListStaffPhotosResponse,
  type UpdateStaffProfileRequest,
  type UpdateStaffProfileResponse,
  type UpdateWorkspaceLeadRequest,
  type UpdateWorkspaceLeadResponse,
  type AppKeyResponse,
  type AppSubscriptionResponse,
  type ConnectedAppOptionsResponse,
  type ConnectedAppsResponse,
  type ListAppMessagesResponse,
  type CreateAppKeyRequest,
  type CreateAppKeyResponse,
  type SaveAppSubscriptionRequest,
  type CreateServiceCredentialRequest,
  type CreateServiceCredentialResponse,
  type HealthResponse,
  type InviteStaffRequest,
  type InviteStaffResponse,
  type JoinCheckResponse,
  type ListInvitationsResponse,
  type ResendInvitationResponse,
  type ListAssignableMembersResponse,
  type ListServiceCredentialsResponse,
  type ListWorkspaceJobsResponse,
  type ListWorkspaceLeadsQueryInput,
  type ListWorkspaceLeadsResponse,
  type ResolveChangeRequestResponse,
  type ResolveUncertainJobResponse,
  type RetryWorkspaceJobResponse,
  type RevealLeadIdentityResponse,
  type ReviewFileRequest,
  type ReviewFileResponse,
  type RevokeServiceCredentialResponse,
  type RevokeStaffResponse,
  type SetMemberRolesResponse,
  type UpdateServiceCredentialRequest,
  type UpdateServiceCredentialResponse,
  type StaffWorkspaceAccessResponse,
  type StaffWorkspacesResponse,
} from '@gt-sales/contracts';

import { trackedFetch } from './activity';
import { clearPrefetchedLead, prefetchLead, takePrefetchedLead } from './lead-prefetch';
import {
  clearReferenceReads,
  membersInFlight,
  plansInFlight,
  propertiesInFlight,
} from './reference-reads';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_DEPLOYMENT_ENV === 'preview' && typeof window !== 'undefined'
    ? window.location.origin
    : (process.env['NEXT_PUBLIC_API_BASE_URL'] ??
      process.env['API_BASE_URL'] ??
      'http://localhost:4000');

/**
 * Admin's staff-facing calls. Every request goes through the one typed client
 * in `@gt-sales/contracts` (createBackendClient), so the admin and the
 * websites share request/response types, response validation and transport
 * hardening. The staff Supabase access token is the client's bearer credential.
 */
export { BackendError };

function client(accessToken: string, options: { quiet?: boolean } = {}) {
  // trackedFetch drives the top loading bar (components/top-loading-bar.tsx).
  // A quiet client leaves the bar alone: Ask AI shows its own "thinking" line,
  // a lead opened in the inbox's side panel fills in there, and nobody waits
  // for a read ahead of a click or for a lead marked opened.
  return createBackendClient({
    baseUrl: API_BASE_URL,
    credential: accessToken,
    ...(options.quiet ? {} : { fetch: trackedFetch }),
  });
}

type StaffClient = ReturnType<typeof client>['staff'];

/** The `object` query of the property calls; nothing for a lead's, which is the backend's default. */
function objectQuery(object: PropertyObject | undefined): { object: PropertyObject } | undefined {
  return object === undefined ? undefined : { object };
}

/** Public liveness check; no session required. */
export async function getHealth(): Promise<HealthResponse> {
  return createBackendClient({ baseUrl: API_BASE_URL, credential: '' }).health();
}

export async function getStaffWorkspaces(accessToken: string): Promise<StaffWorkspacesResponse> {
  return client(accessToken).staff.listWorkspaces();
}

export async function getStaffWorkspaceAccess(
  accessToken: string,
  workspaceId: string,
): Promise<StaffWorkspaceAccessResponse> {
  return client(accessToken).staff.workspaceAccess(workspaceId);
}

/** A write can change roster access, property options or plans. */
async function afterReferenceChange<T>(change: Promise<T>): Promise<T> {
  try {
    return await change;
  } finally {
    // Plan edits also change the options in property catalogues.
    clearReferenceReads();
  }
}

export async function inviteStaff(
  accessToken: string,
  workspaceId: string,
  input: InviteStaffRequest,
): Promise<InviteStaffResponse> {
  return afterReferenceChange(client(accessToken).staff.invite(workspaceId, input));
}

export async function revokeStaff(
  accessToken: string,
  workspaceId: string,
  membershipId: string,
): Promise<RevokeStaffResponse> {
  return afterReferenceChange(
    client(accessToken).staff.revokeMembership(workspaceId, membershipId),
  );
}

/** An owner replaces another member's roles (Settings → Team, "Edit access"). */
export async function setMemberRoles(
  accessToken: string,
  workspaceId: string,
  membershipId: string,
  roles: readonly AssignableStaffRoleName[],
): Promise<SetMemberRolesResponse> {
  return afterReferenceChange(
    client(accessToken).staff.setMemberRoles(workspaceId, membershipId, { roles: [...roles] }),
  );
}

export async function listWorkspaceMembers(
  accessToken: string,
  workspaceId: string,
): Promise<ListAssignableMembersResponse> {
  return membersInFlight.read(accessToken, workspaceId, null, () =>
    client(accessToken).staff.listMembers(workspaceId),
  );
}

export async function listServiceCredentials(
  accessToken: string,
  workspaceId: string,
): Promise<ListServiceCredentialsResponse> {
  return client(accessToken).staff.listServiceCredentials(workspaceId);
}

export async function createServiceCredential(
  accessToken: string,
  workspaceId: string,
  input: CreateServiceCredentialRequest,
): Promise<CreateServiceCredentialResponse> {
  return client(accessToken).staff.createServiceCredential(workspaceId, input);
}

export async function updateServiceCredential(
  accessToken: string,
  workspaceId: string,
  credentialId: string,
  input: UpdateServiceCredentialRequest,
): Promise<UpdateServiceCredentialResponse> {
  return client(accessToken).staff.updateServiceCredential(workspaceId, credentialId, input);
}

export async function revokeServiceCredential(
  accessToken: string,
  workspaceId: string,
  credentialId: string,
): Promise<RevokeServiceCredentialResponse> {
  return client(accessToken).staff.revokeServiceCredential(workspaceId, credentialId);
}

export async function getStaffLeads(
  accessToken: string,
  workspaceId: string,
  query?: ListWorkspaceLeadsQueryInput,
): Promise<ListWorkspaceLeadsResponse> {
  return client(accessToken).staff.listLeads(workspaceId, query);
}

/**
 * Leads as an Excel file: the ticked ids or the inbox's filters, the main
 * fields and the chosen ones. Resolves with the workbook's bytes; a refusal
 * (`export_too_large`, `rate_limited`, `permission_denied`) is a `BackendError`.
 */
export async function exportLeads(
  accessToken: string,
  workspaceId: string,
  body: ExportLeadsRequest,
  options?: { signal?: AbortSignal },
): Promise<LeadExportFile> {
  return client(accessToken).staff.exportLeads(workspaceId, body, options);
}

export async function getLeadsSummary(
  accessToken: string,
  workspaceId: string,
  query?: LeadsSummaryQuery,
  options?: { quiet?: boolean },
): Promise<LeadsSummaryResponse> {
  return client(accessToken, options).staff.leadsSummary(workspaceId, query);
}

/** The analytics dashboard: one range against a comparison, with filters (money for the owner only). */
export async function getAnalytics(
  accessToken: string,
  workspaceId: string,
  query: AnalyticsQueryInput,
): Promise<AnalyticsResponse> {
  return client(accessToken).staff.analytics(workspaceId, query);
}

/** Reports → Sources: one lead type's leads per source over a window. */
export async function getSourceReport(
  accessToken: string,
  workspaceId: string,
  query: SourceReportQuery,
): Promise<SourceReportResponse> {
  return client(accessToken).staff.sourceReport(workspaceId, query);
}

/** Daily work reports share the regular staff client and its session handling. */
export function dailyReportsClient(accessToken: string) {
  return client(accessToken, { quiet: true }).staff;
}

/** Ask AI: whether the assistant is available for this site and caller, and its limits. */
export async function getAiCapabilities(
  accessToken: string,
  workspaceId: string,
): Promise<AiCapabilitiesResponse> {
  return client(accessToken).staff.aiCapabilities(workspaceId);
}

/** Ask AI inside Mail: a draft, a changed draft or a summary. Nothing is saved or sent. */
export async function assistAiMail(
  accessToken: string,
  workspaceId: string,
  body: AiMailRequest,
  options?: { signal?: AbortSignal },
): Promise<AiMailResponse> {
  return client(accessToken, { quiet: true }).staff.assistAiMail(workspaceId, body, options);
}

/**
 * Ask AI: the answer streams back as typed parts. The caller owns cancellation
 * through `options.signal`; a failure before the stream starts throws
 * `BackendError`, and a failure after it arrives as an `error` part.
 */
export function askAiAssistant(
  accessToken: string,
  workspaceId: string,
  body: AiChatRequest,
  options?: { signal?: AbortSignal },
): AsyncGenerator<AiStreamPart, void, undefined> {
  return client(accessToken, { quiet: true }).staff.askAi(workspaceId, body, options);
}

/** Ask AI: the member's own saved conversations on this site, newest first, a page at a time. */
export async function listAiConversations(
  accessToken: string,
  workspaceId: string,
  query?: ListAiConversationsQueryInput,
): Promise<ListAiConversationsResponse> {
  return client(accessToken).staff.listAiConversations(workspaceId, query);
}

/** Ask AI: one saved conversation with its messages, oldest first. */
export async function getAiConversation(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
): Promise<GetAiConversationResponse> {
  return client(accessToken).staff.getAiConversation(workspaceId, conversationId);
}

export async function renameAiConversation(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  title: string,
): Promise<AiConversationResponse> {
  return client(accessToken).staff.renameAiConversation(workspaceId, conversationId, { title });
}

/** Ask AI: removes the conversation, its messages and its files for good. */
export async function deleteAiConversation(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
): Promise<DeleteAiConversationResponse> {
  return client(accessToken).staff.deleteAiConversation(workspaceId, conversationId);
}

/** Ask AI: a signed PUT for one file to attach; `uploadId` is the attachment's id. */
export async function createAiAttachmentIntent(
  accessToken: string,
  workspaceId: string,
  body: CreateAiAttachmentIntentRequest,
): Promise<CreateAiAttachmentIntentResponse> {
  return client(accessToken).staff.createAiAttachmentIntent(workspaceId, body);
}

/** Ask AI: verifies the uploaded file against the SHA-256 of what the browser sent. */
export async function finalizeAiAttachment(
  accessToken: string,
  workspaceId: string,
  attachmentId: string,
  checksumSha256: string,
): Promise<FinalizeAiAttachmentResponse> {
  return client(accessToken).staff.finalizeAiAttachment(workspaceId, attachmentId, {
    checksumSha256,
  });
}

/** Ask AI: removes a file that has not been sent yet. */
export async function deleteAiAttachment(
  accessToken: string,
  workspaceId: string,
  attachmentId: string,
): Promise<DeleteAiAttachmentResponse> {
  return client(accessToken).staff.deleteAiAttachment(workspaceId, attachmentId);
}

/** Ask AI: a short-lived signed link to one of the member's own files. */
export async function getAiAttachmentLink(
  accessToken: string,
  workspaceId: string,
  attachmentId: string,
): Promise<AiAttachmentLinkResponse> {
  return client(accessToken).staff.getAiAttachmentLink(workspaceId, attachmentId);
}

/** Settings → AI usage: turns and tokens per member, never content (owner only). */
export async function getAiUsage(
  accessToken: string,
  workspaceId: string,
  query?: AiUsageQueryInput,
): Promise<AiUsageResponse> {
  return client(accessToken).staff.getAiUsage(workspaceId, query);
}

/** Settings → AI models: the site's allowed models and the Gateway catalogue (owner only). */
export async function getAiModelSettings(
  accessToken: string,
  workspaceId: string,
): Promise<AiModelSettingsResponse> {
  return client(accessToken).staff.getAiModelSettings(workspaceId);
}

/** Saves the site's allowed Ask AI models and its default (owner only). */
export async function updateAiModelSettings(
  accessToken: string,
  workspaceId: string,
  body: UpdateAiModelSettingsRequest,
): Promise<UpdateAiModelSettingsResponse> {
  return client(accessToken).staff.updateAiModelSettings(workspaceId, body);
}

export async function getLeadBoard(
  accessToken: string,
  workspaceId: string,
  query: LeadBoardQueryInput,
): Promise<LeadBoardResponse> {
  return client(accessToken).staff.leadBoard(workspaceId, query);
}

/** The session is part of the key: another sign-in never sees what this one read. */
const leadKey = (accessToken: string, workspaceId: string, leadId: string) =>
  [accessToken, workspaceId, leadId].join(' ');

/** Reads a lead before it is clicked, for the next `getStaffLead` to use. */
export function prefetchStaffLead(accessToken: string, workspaceId: string, leadId: string): void {
  prefetchLead(leadKey(accessToken, workspaceId, leadId), () =>
    client(accessToken, { quiet: true }).staff.getLead(workspaceId, leadId),
  );
}

/** The lead page: as just read ahead of the click (lead-prefetch.ts), else read now. */
export async function getStaffLead(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  options?: { quiet?: boolean },
): Promise<GetWorkspaceLeadResponse> {
  return takePrefetchedLead(
    leadKey(accessToken, workspaceId, leadId),
    () => client(accessToken, options).staff.getLead(workspaceId, leadId),
    options,
  );
}

export async function updateStaffLead(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  body: UpdateWorkspaceLeadRequest,
): Promise<UpdateWorkspaceLeadResponse> {
  try {
    return await client(accessToken).staff.updateLead(workspaceId, leadId, body);
  } finally {
    clearPrefetchedLead();
  }
}

/** Queues a mail to the lead's customer (a SIM order's number, or a message staff wrote), sent within a minute. */
export async function emailLeadCustomer(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  mail: QueueCustomerEmailRequest,
): Promise<QueueCustomerEmailResponse> {
  return client(accessToken).staff.emailLeadCustomer(workspaceId, leadId, mail);
}

/** Clears the lead's "New" badge for the team; idempotent. */
export async function markLeadOpened(
  accessToken: string,
  workspaceId: string,
  leadId: string,
): Promise<MarkLeadOpenedResponse> {
  return client(accessToken, { quiet: true }).staff.markLeadOpened(workspaceId, leadId);
}

/** Moves the lead to the archive (`POST …/archive`) or back (`POST …/restore`); both idempotent. */
export async function setLeadArchived(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  archived: boolean,
): Promise<LeadTrashResponse> {
  const staff = client(accessToken).staff;
  try {
    return await (archived
      ? staff.archiveLead(workspaceId, leadId)
      : staff.restoreLead(workspaceId, leadId));
  } finally {
    clearPrefetchedLead();
  }
}

export async function addLeadNote(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  body: string,
): Promise<CreateLeadNoteResponse> {
  return client(accessToken).staff.createLeadNote(workspaceId, leadId, { body });
}

export async function createLeadTask(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  body: CreateLeadTaskRequest,
): Promise<LeadTaskResponse> {
  return client(accessToken).staff.createLeadTask(workspaceId, leadId, body);
}

/** A plain task: a task with no lead. */
export async function createPlainTask(
  accessToken: string,
  workspaceId: string,
  body: CreatePlainTaskRequest,
): Promise<LeadTaskResponse> {
  return client(accessToken).staff.createPlainTask(workspaceId, body);
}

export async function updateLeadTask(
  accessToken: string,
  workspaceId: string,
  taskId: string,
  body: UpdateLeadTaskRequest,
): Promise<LeadTaskResponse> {
  return client(accessToken).staff.updateTask(workspaceId, taskId, body);
}

export async function listStaffTasks(
  accessToken: string,
  workspaceId: string,
  query?: ListWorkspaceTasksQuery,
): Promise<ListWorkspaceTasksResponse> {
  return client(accessToken).staff.listTasks(workspaceId, query);
}

/**
 * The public /join check: whether the address has a staff invitation it can
 * still claim. No session yet, so the bearer is a placeholder the backend
 * ignores on this route.
 */
export async function checkJoin(email: string): Promise<JoinCheckResponse> {
  return createBackendClient({ baseUrl: API_BASE_URL, credential: 'join' }).join.check({ email });
}

export async function listInvitations(
  accessToken: string,
  workspaceId: string,
): Promise<ListInvitationsResponse> {
  return client(accessToken).staff.listInvitations(workspaceId);
}

export async function resendInvitation(
  accessToken: string,
  workspaceId: string,
  membershipId: string,
): Promise<ResendInvitationResponse> {
  return client(accessToken).staff.resendInvitation(workspaceId, membershipId);
}

export async function updateStaffProfile(
  accessToken: string,
  profile: UpdateStaffProfileRequest,
): Promise<UpdateStaffProfileResponse> {
  return afterReferenceChange(client(accessToken).staff.updateProfile(profile));
}

export async function listStaffPhotos(accessToken: string): Promise<ListStaffPhotosResponse> {
  return client(accessToken).staff.listPhotos();
}

export async function listWorkspaceJobs(
  accessToken: string,
  workspaceId: string,
): Promise<ListWorkspaceJobsResponse> {
  return client(accessToken).staff.listJobs(workspaceId);
}

export async function retryWorkspaceJob(
  accessToken: string,
  workspaceId: string,
  jobId: string,
): Promise<RetryWorkspaceJobResponse> {
  return client(accessToken).staff.retryJob(workspaceId, jobId);
}

export async function resolveUncertainWorkspaceJob(
  accessToken: string,
  workspaceId: string,
  jobId: string,
  delivered: boolean,
): Promise<ResolveUncertainJobResponse> {
  return client(accessToken).staff.resolveUncertainJob(workspaceId, jobId, { delivered });
}

// ---- Site properties and their record layouts; who may change them is
// checked server-side. `object` names whose properties: a lead's (the default)
// or a plan's. ----

/** The site's property catalogue (hidden and sensitive included) and its saved layouts. */
export async function getPropertyModel(
  accessToken: string,
  workspaceId: string,
  object?: PropertyObject,
): Promise<PropertyModelResponse> {
  return propertiesInFlight.read(accessToken, workspaceId, object ?? 'lead', () =>
    client(accessToken).staff.getPropertyModel(workspaceId, objectQuery(object)),
  );
}

export async function createProperty(
  accessToken: string,
  workspaceId: string,
  body: Parameters<StaffClient['createProperty']>[1],
  object?: PropertyObject,
): Promise<PropertyResponse> {
  return afterReferenceChange(
    client(accessToken).staff.createProperty(workspaceId, body, objectQuery(object)),
  );
}

export async function updateProperty(
  accessToken: string,
  workspaceId: string,
  key: string,
  body: UpdateProperty,
  object?: PropertyObject,
): Promise<PropertyResponse> {
  return afterReferenceChange(
    client(accessToken).staff.updateProperty(workspaceId, key, body, objectQuery(object)),
  );
}

export async function deleteProperty(
  accessToken: string,
  workspaceId: string,
  key: string,
  object?: PropertyObject,
): Promise<DeletePropertyResponse> {
  return afterReferenceChange(
    client(accessToken).staff.deleteProperty(workspaceId, key, objectQuery(object)),
  );
}

export async function savePropertyLayout(
  accessToken: string,
  workspaceId: string,
  leadType: string,
  body: SavePropertyLayoutRequest,
  object?: PropertyObject,
): Promise<PropertyLayoutResponse> {
  return afterReferenceChange(
    client(accessToken).staff.savePropertyLayout(workspaceId, leadType, body, objectQuery(object)),
  );
}

// ---- Plans the site sells. Reading needs workspace access; adding and
// changing need order.manage, checked server-side. ----

export async function listPlans(
  accessToken: string,
  workspaceId: string,
  query?: ListPlansQueryInput,
): Promise<ListPlansResponse> {
  return plansInFlight.read(accessToken, workspaceId, query, () =>
    client(accessToken).staff.listPlans(workspaceId, query),
  );
}

export async function createPlan(
  accessToken: string,
  workspaceId: string,
  body: CreatePlanRequestInput,
): Promise<PlanResponse> {
  return afterReferenceChange(client(accessToken).staff.createPlan(workspaceId, body));
}

export async function updatePlan(
  accessToken: string,
  workspaceId: string,
  planId: string,
  body: UpdatePlanRequest,
): Promise<PlanResponse> {
  return afterReferenceChange(client(accessToken).staff.updatePlan(workspaceId, planId, body));
}

// ---- Hiring: job posts and the careers page's applications. Owner only
// (`hiring.manage`), checked server-side on every call. ----

export async function listJobPostings(
  accessToken: string,
  workspaceId: string,
): Promise<ListJobPostingsResponse> {
  return client(accessToken).staff.listJobPostings(workspaceId);
}

export async function createJobPosting(
  accessToken: string,
  workspaceId: string,
  body: CreateJobPostingRequest,
): Promise<JobPostingResponse> {
  return client(accessToken).staff.createJobPosting(workspaceId, body);
}

export async function updateJobPosting(
  accessToken: string,
  workspaceId: string,
  jobId: string,
  body: UpdateJobPostingRequest,
): Promise<JobPostingResponse> {
  return client(accessToken).staff.updateJobPosting(workspaceId, jobId, body);
}

export async function listJobApplications(
  accessToken: string,
  workspaceId: string,
  query?: ListJobApplicationsQuery,
): Promise<ListJobApplicationsResponse> {
  return client(accessToken).staff.listJobApplications(workspaceId, query);
}

export async function getJobApplication(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
): Promise<JobApplicationResponse> {
  return client(accessToken).staff.getJobApplication(workspaceId, applicationId);
}

/** The same read ahead of a click: it leaves the loading bar alone. */
export async function readJobApplicationAhead(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
): Promise<JobApplicationResponse> {
  return client(accessToken, { quiet: true }).staff.getJobApplication(workspaceId, applicationId);
}

export async function updateJobApplicationStage(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
  body: UpdateJobApplicationStageRequest,
): Promise<JobApplicationResponse> {
  return client(accessToken).staff.updateJobApplicationStage(workspaceId, applicationId, body);
}

export async function eraseJobApplication(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
): Promise<EraseJobApplicationResponse> {
  return client(accessToken).staff.eraseJobApplication(workspaceId, applicationId);
}

export async function addJobApplicationNote(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
  body: string,
): Promise<JobApplicationResponse> {
  return client(accessToken).staff.addJobApplicationNote(workspaceId, applicationId, { body });
}

export async function createJobApplicationFileLink(
  accessToken: string,
  workspaceId: string,
  applicationId: string,
  fileId: string,
  disposition: 'inline' | 'attachment' = 'inline',
): Promise<JobApplicationFileLinkResponse> {
  return client(accessToken).staff.createJobApplicationFileLink(
    workspaceId,
    applicationId,
    fileId,
    disposition,
  );
}

// ---- Automation flows. Reading them and their runs needs workspace access
// (lead names only with contact access); every change needs
// integration.manage, checked server-side. ----

export async function listAutomations(
  accessToken: string,
  workspaceId: string,
  query?: FlowListQuery,
): Promise<FlowListResponse> {
  return query
    ? client(accessToken).staff.listAutomations(workspaceId, query)
    : client(accessToken).staff.listAutomations(workspaceId);
}

export async function updateAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  body: ToggleFlowRequest,
): Promise<FlowToggleResponse> {
  return client(accessToken).staff.updateAutomation(workspaceId, key, body);
}

export async function getAutomationLeadCounts(
  accessToken: string,
  workspaceId: string,
): Promise<FlowLeadCountsResponse> {
  return client(accessToken).staff.getAutomationLeadCounts(workspaceId);
}

export async function getAutomationStats(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowStatsResponse> {
  return client(accessToken).staff.getAutomationStats(workspaceId, key);
}

// ---- Campaigns: automations a lead is in, one at a time. ----

export async function listCampaigns(
  accessToken: string,
  workspaceId: string,
): Promise<CampaignListResponse> {
  return client(accessToken).staff.listCampaigns(workspaceId);
}

export async function saveCampaignSettings(
  accessToken: string,
  workspaceId: string,
  body: CampaignSettings,
): Promise<CampaignSettingsResponse> {
  return client(accessToken).staff.saveCampaignSettings(workspaceId, body);
}

export async function listCampaignLeads(
  accessToken: string,
  workspaceId: string,
  key: string,
  query?: CampaignLeadsQuery,
): Promise<CampaignLeadsResponse> {
  return client(accessToken).staff.listCampaignLeads(workspaceId, key, query);
}

export async function addCampaignAudience(
  accessToken: string,
  workspaceId: string,
  key: string,
  body: CampaignAudienceRequest,
): Promise<CampaignAudienceResponse> {
  return client(accessToken).staff.addCampaignAudience(workspaceId, key, body);
}

/** The tags in use on the site, with what each one starts. */
export async function listLeadTags(
  accessToken: string,
  workspaceId: string,
  options?: { quiet?: boolean },
): Promise<LeadTagsResponse> {
  return client(accessToken, options).staff.listLeadTags(workspaceId);
}

export async function createLeadTag(
  accessToken: string,
  workspaceId: string,
  tag: string,
): Promise<CreateLeadTagResponse> {
  return client(accessToken).staff.createLeadTag(workspaceId, { tag });
}

export async function deleteLeadTag(
  accessToken: string,
  workspaceId: string,
  tag: string,
): Promise<DeleteLeadTagResponse> {
  return client(accessToken).staff.deleteLeadTag(workspaceId, { tag });
}

export async function getLeadCampaign(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  options?: { quiet?: boolean },
): Promise<LeadCampaignResponse> {
  return client(accessToken, options).staff.getLeadCampaign(workspaceId, leadId);
}

/** A key starts or switches the lead's campaign; null takes it out. */
export async function pickLeadCampaign(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  campaign: AutomationKey | null,
  /** With no campaign: the one the lead leaves, instead of all of them. */
  from?: AutomationKey,
): Promise<LeadCampaignResponse> {
  return client(accessToken).staff.pickLeadCampaign(workspaceId, leadId, {
    campaign,
    ...(from ? { from } : {}),
  });
}

export async function listAutomationRuns(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  query?: ListFlowRunsQuery,
): Promise<ListFlowRunsResponse> {
  return query
    ? client(accessToken).staff.listAutomationRuns(workspaceId, key, query)
    : client(accessToken).staff.listAutomationRuns(workspaceId, key);
}

export async function createAutomation(
  accessToken: string,
  workspaceId: string,
  body: CreateFlowRequest,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.createAutomation(workspaceId, body);
}

export async function getAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.getAutomation(workspaceId, key);
}

export async function getAutomationCatalog(
  accessToken: string,
  workspaceId: string,
): Promise<FlowCatalogResponse> {
  return client(accessToken).staff.getAutomationCatalog(workspaceId);
}

export async function listAutomationConnections(
  accessToken: string,
  workspaceId: string,
): Promise<ListConnectionsResponse> {
  return client(accessToken).staff.listAutomationConnections(workspaceId);
}

/** Connects a new app (`connectionId` null), or changes the one it names. */
export async function saveAutomationConnection(
  accessToken: string,
  workspaceId: string,
  connectionId: string | null,
  body: SaveConnectionRequest,
): Promise<ConnectionResponse> {
  const { staff } = client(accessToken);
  return connectionId === null
    ? staff.createAutomationConnection(workspaceId, body)
    : staff.updateAutomationConnection(workspaceId, connectionId, body);
}

export async function archiveAutomationConnection(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
): Promise<ArchiveConnectionResponse> {
  return client(accessToken).staff.archiveAutomationConnection(workspaceId, connectionId);
}

export async function testAutomationConnection(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
): Promise<TestConnectionResponse> {
  return client(accessToken).staff.testAutomationConnection(workspaceId, connectionId);
}

/** What the site's connected apps are told, and the keys apps work leads with. */
export async function getConnectedApps(
  accessToken: string,
  workspaceId: string,
): Promise<ConnectedAppsResponse> {
  return client(accessToken).staff.getConnectedApps(workspaceId);
}

/** The names an app uses for a site's statuses, fields and saved emails. */
export async function getConnectedAppOptions(
  accessToken: string,
  workspaceId: string,
): Promise<ConnectedAppOptionsResponse> {
  return client(accessToken).staff.getConnectedAppOptions(workspaceId);
}

export async function listAppMessages(
  accessToken: string,
  workspaceId: string,
): Promise<ListAppMessagesResponse> {
  return client(accessToken).staff.listAppMessages(workspaceId);
}

export async function saveAppSubscription(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
  body: SaveAppSubscriptionRequest,
): Promise<AppSubscriptionResponse> {
  return client(accessToken).staff.saveAppSubscription(workspaceId, connectionId, body);
}

export async function createAppKey(
  accessToken: string,
  workspaceId: string,
  body: CreateAppKeyRequest,
): Promise<CreateAppKeyResponse> {
  return client(accessToken).staff.createAppKey(workspaceId, body);
}

export async function revokeAppKey(
  accessToken: string,
  workspaceId: string,
  keyId: string,
): Promise<AppKeyResponse> {
  return client(accessToken).staff.revokeAppKey(workspaceId, keyId);
}

export async function updateAutomationDetails(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  body: UpdateFlowDetailsRequest,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.updateAutomationDetails(workspaceId, key, body);
}

export async function saveAutomationDraft(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  body: SaveFlowDraftRequest,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.saveAutomationDraft(workspaceId, key, body);
}

export async function discardAutomationDraft(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.discardAutomationDraft(workspaceId, key);
}

export async function activateAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  body: ActivateFlowRequest,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.activateAutomation(workspaceId, key, body);
}

export async function resetAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.resetAutomation(workspaceId, key);
}

export async function archiveAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.archiveAutomation(workspaceId, key);
}

export async function restoreAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
): Promise<FlowDetailResponse> {
  return client(accessToken).staff.restoreAutomation(workspaceId, key);
}

export async function getAutomationVersion(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  version: number,
): Promise<FlowVersionResponse> {
  return client(accessToken).staff.getAutomationVersion(workspaceId, key, version);
}

export async function getAutomationRun(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  runId: string,
): Promise<FlowRunResponse> {
  return client(accessToken).staff.getAutomationRun(workspaceId, key, runId);
}

export async function testAutomation(
  accessToken: string,
  workspaceId: string,
  key: AutomationKey,
  body?: TestFlowRequest,
): Promise<TestFlowResponse> {
  return client(accessToken).staff.testAutomation(workspaceId, key, body);
}

// ---- Settings → Email: the site's sender and its nine templates. Every
// call needs integration.manage (the owner has it), checked server-side. ----

export async function getEmailSettings(
  accessToken: string,
  workspaceId: string,
): Promise<EmailSettingsResponse> {
  return client(accessToken).staff.getEmailSettings(workspaceId);
}

/** Settings → Branding: the site's accent colour and logo inside the admin. */
export async function updateSiteBranding(
  accessToken: string,
  workspaceId: string,
  body: UpdateSiteBrandingRequestInput,
): Promise<SiteBrandingResponse> {
  return client(accessToken).staff.updateSiteBranding(workspaceId, body);
}

export async function updateEmailSettings(
  accessToken: string,
  workspaceId: string,
  body: UpdateEmailSettingsRequestInput,
): Promise<EmailSettingsResponse> {
  return client(accessToken).staff.updateEmailSettings(workspaceId, body);
}

export async function listEmailTemplates(
  accessToken: string,
  workspaceId: string,
  query?: ListEmailTemplatesQuery,
): Promise<ListSiteEmailTemplatesResponse> {
  return query
    ? client(accessToken).staff.listEmailTemplates(workspaceId, query)
    : client(accessToken).staff.listEmailTemplates(workspaceId);
}

export async function createEmailTemplate(
  accessToken: string,
  workspaceId: string,
  body: CreateEmailTemplateRequest,
): Promise<SiteEmailTemplateResponse> {
  return client(accessToken).staff.createEmailTemplate(workspaceId, body);
}

export async function archiveEmailTemplate(
  accessToken: string,
  workspaceId: string,
  key: EmailTemplateKey,
): Promise<SiteEmailTemplateResponse> {
  return client(accessToken).staff.archiveEmailTemplate(workspaceId, key);
}

export async function restoreEmailTemplate(
  accessToken: string,
  workspaceId: string,
  key: EmailTemplateKey,
): Promise<SiteEmailTemplateResponse> {
  return client(accessToken).staff.restoreEmailTemplate(workspaceId, key);
}

export async function updateEmailTemplate(
  accessToken: string,
  workspaceId: string,
  key: EmailTemplateKey,
  body: UpdateEmailTemplateRequest,
): Promise<SiteEmailTemplateResponse> {
  return client(accessToken).staff.updateEmailTemplate(workspaceId, key, body);
}

/** The unsaved subject and body rendered with sample values; nothing is stored or sent. */
export async function previewEmailTemplate(
  accessToken: string,
  workspaceId: string,
  key: EmailTemplateKey,
  body: PreviewEmailTemplateRequest,
): Promise<PreviewEmailTemplateResponse> {
  return client(accessToken).staff.previewEmailTemplate(workspaceId, key, body);
}

/** The saved template mailed to the signed-in staff member; at most one per template a minute. */
export async function sendTestEmail(
  accessToken: string,
  workspaceId: string,
  key: EmailTemplateKey,
): Promise<SendTestEmailResponse> {
  return client(accessToken).staff.sendTestEmail(workspaceId, key);
}

// ---- Private saved views: the caller's own, never anyone else's. ----

export async function listSavedViews(
  accessToken: string,
  workspaceId: string,
): Promise<ListSavedViewsResponse> {
  return client(accessToken).staff.listSavedViews(workspaceId, { object: 'lead' });
}

export async function createSavedView(
  accessToken: string,
  workspaceId: string,
  body: CreateSavedViewRequestInput,
): Promise<SavedViewResponse> {
  return client(accessToken).staff.createSavedView(workspaceId, body);
}

export async function updateSavedView(
  accessToken: string,
  workspaceId: string,
  viewId: string,
  body: UpdateSavedViewRequest,
): Promise<SavedViewResponse> {
  return client(accessToken).staff.updateSavedView(workspaceId, viewId, body);
}

export async function deleteSavedView(
  accessToken: string,
  workspaceId: string,
  viewId: string,
): Promise<DeleteSavedViewResponse> {
  return client(accessToken).staff.deleteSavedView(workspaceId, viewId);
}

// ---- Documents. Downloading an original requires the document.download
// permission, checked server-side. ----

export async function reviewFile(
  accessToken: string,
  workspaceId: string,
  fileId: string,
  body: ReviewFileRequest,
): Promise<ReviewFileResponse> {
  return client(accessToken).staff.reviewFile(workspaceId, fileId, body);
}

/** Analytics: the site's website traffic from Umami, for the last 7, 30 or 90 days. */
export async function getWebAnalytics(
  accessToken: string,
  workspaceId: string,
  query?: WebAnalyticsQuery,
): Promise<WebAnalyticsResponse> {
  return client(accessToken).staff.getWebAnalytics(workspaceId, query);
}

/** Mail: one page of the site's sent box, newest first. */
export async function listMailbox(
  accessToken: string,
  workspaceId: string,
  query?: MailboxQuery,
): Promise<MailboxResponse> {
  return client(accessToken).staff.listMailbox(workspaceId, query);
}

/** Mail, searched by a customer's name or email, or by words in their mails. */
export async function searchMailbox(
  accessToken: string,
  workspaceId: string,
  body: SearchMailboxRequest,
): Promise<MailboxResponse> {
  return client(accessToken).staff.searchMailbox(workspaceId, body);
}

/** A download link, or with `inline` one that opens the file in a tab of its own. */
export async function createFileDownloadLink(
  accessToken: string,
  workspaceId: string,
  fileId: string,
  disposition: 'attachment' | 'inline' = 'attachment',
): Promise<CreateDownloadLinkResponse> {
  return client(accessToken).staff.fileDownloadLink(workspaceId, fileId, { disposition });
}

/**
 * Applies the customer's pending change request. `expectedVersion` is the
 * version staff were shown: a customer who changed the request meanwhile gets
 * `version_conflict` instead.
 */
export async function approveChangeRequest(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  changeRequestId: string,
  expectedVersion: number,
): Promise<ResolveChangeRequestResponse> {
  return client(accessToken).staff.approveChangeRequest(workspaceId, leadId, changeRequestId, {
    expectedVersion,
  });
}

/** Turns down the customer's pending change request (same `expectedVersion` rule). */
export async function rejectChangeRequest(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  changeRequestId: string,
  expectedVersion: number,
): Promise<ResolveChangeRequestResponse> {
  return client(accessToken).staff.rejectChangeRequest(workspaceId, leadId, changeRequestId, {
    expectedVersion,
  });
}

/** An owner opening a lead's sealed SIN. The backend audits it; nothing here keeps it. */
export async function revealLeadIdentity(
  accessToken: string,
  workspaceId: string,
  leadId: string,
  identityId: string,
): Promise<RevealLeadIdentityResponse> {
  return client(accessToken).staff.revealLeadIdentity(workspaceId, leadId, identityId);
}

/** `acknowledged` only for a card whose mention warning the person ticked (B1). */
export async function confirmAiAction(
  accessToken: string,
  workspaceId: string,
  token: string,
  acknowledged = false,
): Promise<ConfirmAiCardResponse> {
  return client(accessToken).staff.confirmAiAction(workspaceId, {
    token,
    ...(acknowledged ? { acknowledged: true } : {}),
  });
}

/** `wide` only against a backend whose capabilities list `cardActions` (an older one refuses the key). */
export async function reviseAiAction(
  accessToken: string,
  workspaceId: string,
  token: string,
  draft: AiCardDraft,
  wide = false,
): Promise<AiActionCard> {
  return client(accessToken).staff.reviseAiAction(workspaceId, {
    token,
    draft,
    ...(wide ? { wide: true } : {}),
  });
}

export function saveAiAutomation(
  accessToken: string,
  workspaceId: string,
  token: string,
): Promise<AiAutomationSaveResponse> {
  return client(accessToken).staff.saveAiAutomation(workspaceId, { token });
}
export function reviseAiAutomation(
  accessToken: string,
  workspaceId: string,
  token: string,
  draft: AiAutomationDraft,
): Promise<AiAutomationProposal> {
  return client(accessToken).staff.reviseAiAutomation(workspaceId, { token, draft });
}
export function simulateAiAutomation(
  accessToken: string,
  workspaceId: string,
  body: AiAutomationSimulateRequest,
): Promise<AiAutomationSimulation> {
  return client(accessToken).staff.simulateAiAutomation(workspaceId, body);
}

export function getCentralSession(token: string) {
  return client(token, { quiet: true }).staff.centralSession();
}

export function getCentralSites(token: string) {
  return client(token).staff.centralSites();
}

export function centralOverview(token: string) {
  return client(token).staff.centralOverview();
}

export function centralActivity(
  token: string,
  query: Parameters<StaffClient['centralActivity']>[0],
) {
  return client(token).staff.centralActivity(query);
}

export function centralPeople(token: string) {
  return client(token).staff.centralPeople();
}

export function centralStaff(token: string, body: Parameters<StaffClient['centralStaff']>[0]) {
  return client(token).staff.centralStaff(body);
}

export function centralInvite(token: string, body: Parameters<StaffClient['centralInvite']>[0]) {
  return client(token).staff.centralInvite(body);
}

export function centralSales(token: string, body: Parameters<StaffClient['centralSales']>[0]) {
  return client(token).staff.centralSales(body);
}

export function centralSettings(
  token: string,
  body: Parameters<StaffClient['centralSettings']>[0],
) {
  return client(token).staff.centralSettings(body);
}

export function centralModels(token: string, id: string) {
  return client(token).staff.centralModels(id);
}
export function saveCentralModels(token: string, id: string, body: UpdateAiModelSettingsRequest) {
  return client(token).staff.saveCentralModels(id, body);
}

export function leadImportClient(accessToken: string) {
  return client(accessToken, { quiet: true }).staff;
}
