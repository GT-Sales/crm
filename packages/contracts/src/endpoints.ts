import {
  centralActivityQuerySchema,
  centralActivityResponseSchema,
  centralOverviewResponseSchema,
  centralPeopleResponseSchema,
} from './central-sales';
import { centralSettingsRequestSchema, centralSettingsResponseSchema } from './central-sales';
import { centralSalesRequestSchema, centralSalesResponseSchema } from './central-sales';
import {
  aiAutomationTokenRequestSchema,
  aiAutomationReviseRequestSchema,
  aiAutomationSimulateRequestSchema,
  aiAutomationProposalSchema,
  aiAutomationSaveResponseSchema,
  aiAutomationSimulationSchema,
} from './ai-automations';
import type { z } from 'zod';

import {
  createDownloadLinkRequestSchema,
  createDownloadLinkResponseSchema,
  reviewFileRequestSchema,
  reviewFileResponseSchema,
} from './files';
import {
  archiveConnectionResponseSchema,
  connectionResponseSchema,
  listConnectionsResponseSchema,
  saveConnectionRequestSchema,
  testConnectionResponseSchema,
} from './automation-connections';
import {
  activateFlowRequestSchema,
  createFlowRequestSchema,
  flowCatalogResponseSchema,
  flowDetailResponseSchema,
  flowListQuerySchema,
  flowListResponseSchema,
  flowRunResponseSchema,
  flowToggleResponseSchema,
  flowVersionResponseSchema,
  listFlowRunsQuerySchema,
  listFlowRunsResponseSchema,
  saveFlowDraftRequestSchema,
  testFlowRequestSchema,
  testFlowResponseSchema,
  toggleFlowRequestSchema,
  updateFlowDetailsRequestSchema,
} from './automation-api';
import {
  createEmailTemplateRequestSchema,
  siteEmailTemplateResponseSchema,
  emailDeliveryResponseSchema,
  emailSettingsResponseSchema,
  listEmailTemplatesQuerySchema,
  listSiteEmailTemplatesResponseSchema,
  previewEmailTemplateRequestSchema,
  previewEmailTemplateResponseSchema,
  sendTestEmailResponseSchema,
  updateEmailSettingsRequestSchema,
  updateEmailTemplateRequestSchema,
} from './customer-email';
import { siteBrandingResponseSchema, updateSiteBrandingRequestSchema } from './site-branding';
import {
  IDEMPOTENCY_KEY_HEADER,
  createLeadRequestSchema,
  createLeadResponseSchema,
  updateLeadRequestSchema,
  updateLeadResponseSchema,
  readLeadResponseSchema,
} from './leads';
import {
  createServiceCredentialRequestSchema,
  createServiceCredentialResponseSchema,
  listServiceCredentialsResponseSchema,
  revokeServiceCredentialResponseSchema,
  updateServiceCredentialRequestSchema,
  updateServiceCredentialResponseSchema,
} from './website-auth';
import { createExportRequestSchema, createExportResponseSchema } from './exports';
import { LEAD_EXPORT_CONTENT_TYPE, exportLeadsRequestSchema } from './lead-export';
import { healthResponseSchema, readyResponseSchema } from './health';
import {
  createIdentityUploadRequestSchema,
  revealLeadIdentityResponseSchema,
  submitLeadIdentityRequestSchema,
  submitLeadIdentityResponseSchema,
} from './lead-identity';
import {
  listWorkspaceJobsResponseSchema,
  resolveUncertainJobRequestSchema,
  resolveUncertainJobResponseSchema,
  retryWorkspaceJobResponseSchema,
} from './jobs';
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
  listWorkspaceTasksQuerySchema,
  markLeadOpenedResponseSchema,
  listWorkspaceTasksResponseSchema,
  updateLeadTaskRequestSchema,
  updateWorkspaceLeadRequestSchema,
  updateWorkspaceLeadResponseSchema,
  resolveChangeRequestRequestSchema,
  resolveChangeRequestResponseSchema,
} from './lead-work';
import {} from './document-review';
import { mailboxQuerySchema, mailboxResponseSchema } from './mailbox';
import { webAnalyticsQuerySchema, webAnalyticsResponseSchema } from './web-analytics';
import {
  TRACKING_GRANT_HEADER,
  createTrackedChangeRequestSchema,
  trackedChangeResponseSchema,
  trackedUploadResponseSchema,
  trackingCodeRequestSchema,
  trackingCodeResponseSchema,
  trackingOrderLinkRequestSchema,
  trackingOrderLinkResponseSchema,
  trackingOrderVerifyRequestSchema,
  trackingOrderVerifyResponseSchema,
  trackingOrdersResponseSchema,
  trackingUploadIntentRequestSchema,
  trackingVerifyRequestSchema,
  trackingVerifyResponseSchema,
} from './tracking';
import { createCustomPropertySchema, updatePropertySchema } from './properties';
import {
  deletePropertyResponseSchema,
  propertyLayoutResponseSchema,
  propertyModelResponseSchema,
  propertyObjectQuerySchema,
  propertyResponseSchema,
  savePropertyLayoutRequestSchema,
} from './property-layouts';
import {
  createPlanRequestSchema,
  listPlansQuerySchema,
  listPlansResponseSchema,
  listWebsitePlansQuerySchema,
  listWebsitePlansResponseSchema,
  planResponseSchema,
  updatePlanRequestSchema,
} from './plans';
import {
  createSavedViewRequestSchema,
  deleteSavedViewResponseSchema,
  listSavedViewsQuerySchema,
  listSavedViewsResponseSchema,
  savedViewResponseSchema,
  updateSavedViewRequestSchema,
} from './saved-views';
import {
  listAssignableMembersResponseSchema,
  listStaffPhotosResponseSchema,
  updateStaffProfileRequestSchema,
  updateStaffProfileResponseSchema,
} from './members';
import {
  inviteStaffRequestSchema,
  inviteStaffResponseSchema,
  joinCheckRequestSchema,
  joinCheckResponseSchema,
  listInvitationsResponseSchema,
  resendInvitationResponseSchema,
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
} from './staff-auth';
import {
  createUploadIntentRequestSchema,
  createUploadIntentResponseSchema,
  finalizeUploadRequestSchema,
  finalizeUploadResponseSchema,
} from './uploads';
import {
  APPLICATION_GRANT_HEADER,
  addJobApplicationNoteRequestSchema,
  applicationUploadIntentRequestSchema,
  createApplicationRequestSchema,
  createApplicationResponseSchema,
  createJobPostingRequestSchema,
  jobApplicationFileLinkQuerySchema,
  jobApplicationFileLinkResponseSchema,
  jobApplicationResponseSchema,
  jobPostingResponseSchema,
  eraseJobApplicationResponseSchema,
  listJobApplicationsQuerySchema,
  listJobApplicationsResponseSchema,
  listJobPostingsResponseSchema,
  listWebsiteJobsResponseSchema,
  submitApplicationResponseSchema,
  updateJobApplicationStageRequestSchema,
  updateJobPostingRequestSchema,
  websiteJobResponseSchema,
} from './hiring';
import { sourceReportQuerySchema, sourceReportResponseSchema } from './reports';
import {
  reviseAiCardRequestSchema,
  aiActionCardSchema,
  confirmAiCardRequestSchema,
  confirmAiCardResponseSchema,
  aiCapabilitiesResponseSchema,
  aiChatRequestSchema,
  aiWirePartSchema,
} from './ai-assistant';
import {
  aiAttachmentLinkResponseSchema,
  aiConversationResponseSchema,
  aiUsageQuerySchema,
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
} from './ai-conversations';
import {
  aiModelSettingsResponseSchema,
  updateAiModelSettingsRequestSchema,
  updateAiModelSettingsResponseSchema,
} from './ai-models';
import { analyticsQuerySchema, analyticsResponseSchema } from './analytics';
import {
  leadBoardQuerySchema,
  leadBoardResponseSchema,
  leadsSummaryQuerySchema,
  leadsSummaryResponseSchema,
  leadStatsQuerySchema,
  leadStatsResponseSchema,
  listWorkspaceLeadsQuerySchema,
  listWorkspaceLeadsResponseSchema,
  searchLeadBoardRequestSchema,
  searchWorkspaceLeadsRequestSchema,
} from './workspace-leads';

/**
 * The single registry of every `/api/v1` operation. It drives OpenAPI
 * generation (`openapi.ts`) and is the coverage backstop for the typed client
 * (`client.ts`). Each entry pairs a route with the exact request/response Zod
 * schemas the backend must honour, so a schema change surfaces in the generated
 * document and the client together.
 */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** How the operation is authenticated. Drives the OpenAPI security requirement. */
export type EndpointAuth = 'public' | 'staff' | 'website' | 'customer' | 'machine';

export interface EndpointHeader {
  readonly name: string;
  readonly required: boolean;
  readonly description: string;
}

/**
 * A streaming success body, described beside the ordinary JSON error envelope.
 * Only the staff AI chat uses one today: the response is server-sent events,
 * each frame one `data:` JSON object matching `schema`. The registry still owns
 * the shape, so OpenAPI and the typed client keep a single source of truth.
 */
export interface EndpointStream {
  readonly contentType: 'text/event-stream';
  /** The payload of one decoded frame. */
  readonly schema: z.ZodType;
  /** The SSE `event:` name every frame carries. */
  readonly event: string;
  readonly summary: string;
}

/**
 * A file as the success body (the leads export's workbook): the bytes are not
 * JSON, so the registry names the media type and OpenAPI publishes it as a
 * binary string. Errors stay the ordinary JSON envelope.
 */
export interface EndpointFile {
  readonly contentType: string;
  readonly summary: string;
}

export interface EndpointDef {
  readonly operationId: string;
  readonly method: HttpMethod;
  /** OpenAPI path template with `{param}` placeholders, always under `/api/v1`. */
  readonly path: string;
  readonly summary: string;
  readonly auth: EndpointAuth;
  readonly successStatus: number;
  readonly request?: z.ZodType;
  readonly query?: z.ZodType;
  /** The JSON success body; omitted exactly when `stream` or `file` describes it instead. */
  readonly response?: z.ZodType;
  /** The file success body, when the operation answers with a download. */
  readonly file?: EndpointFile;
  /** The streaming success body, when the operation answers with SSE. */
  readonly stream?: EndpointStream;
  readonly headers?: readonly EndpointHeader[];
}

const DRAFT_GRANT: EndpointHeader = {
  name: 'X-Draft-Grant',
  required: true,
  description: 'Scoped grant token that authorises resuming this draft.',
};

const CUSTOMER_GRANT: EndpointHeader = {
  name: TRACKING_GRANT_HEADER,
  required: true,
  description: 'A 30-minute grant for a verified email or a single order on this site.',
};

const APPLICATION_GRANT: EndpointHeader = {
  name: APPLICATION_GRANT_HEADER,
  required: true,
  description: 'The two-hour grant `createWebsiteApplication` answered, for this application only.',
};

const IDEMPOTENCY_KEY: EndpointHeader = {
  name: IDEMPOTENCY_KEY_HEADER,
  required: false,
  description:
    'Optional; with submit, a retry with the same key and body within 24 hours returns the lead already created (replayed: true).',
};

export const endpoints: readonly EndpointDef[] = [
  {
    operationId: 'getHealth',
    method: 'GET',
    path: '/api/v1/health',
    summary: 'Liveness check.',
    auth: 'public',
    successStatus: 200,
    response: healthResponseSchema,
  },
  {
    operationId: 'getReady',
    method: 'GET',
    path: '/api/v1/ready',
    summary:
      'Readiness check: 200 once the database answers, 503 with ok: false otherwise (the deploy health check).',
    auth: 'public',
    successStatus: 200,
    response: readyResponseSchema,
  },
  {
    operationId: 'checkStaffJoin',
    method: 'POST',
    path: '/api/v1/join/check',
    summary:
      'Whether an address has a staff invitation it can still claim (the /join page asks before a one-time code is sent). Rate limited per IP.',
    auth: 'public',
    successStatus: 200,
    request: joinCheckRequestSchema,
    response: joinCheckResponseSchema,
  },

  {
    operationId: 'centralSites',
    method: 'GET',
    path: '/api/v1/staff/central/sites',
    summary: 'List the active sites assigned to the central operator without claiming invitations.',
    auth: 'staff',
    successStatus: 200,
    response: staffWorkspacesResponseSchema,
  },
  {
    operationId: 'centralOverview',
    method: 'GET',
    path: '/api/v1/staff/central/overview',
    summary:
      'Per assigned site: new leads of the last 30 UTC days, staff, invitations, unsettled background jobs, unpriced plans and whether it saved its own AI models. Counts only; null where the site role does not allow the figure.',
    auth: 'staff',
    successStatus: 200,
    response: centralOverviewResponseSchema,
  },
  {
    operationId: 'centralPeople',
    method: 'GET',
    path: '/api/v1/staff/central/people',
    summary:
      'Active staff and unaccepted invitations, expired ones included, on each assigned site where the caller may invite staff. Members carry no email address.',
    auth: 'staff',
    successStatus: 200,
    response: centralPeopleResponseSchema,
  },
  {
    operationId: 'centralActivity',
    method: 'GET',
    path: '/api/v1/staff/central/activity',
    summary:
      'The audit log of the assigned sites the caller owns, newest first, 50 at a time: who, what, when and on which plan, automation, template, field, job post, member or lead. Recorded values and customer details are never returned.',
    auth: 'staff',
    successStatus: 200,
    query: centralActivityQuerySchema,
    response: centralActivityResponseSchema,
  },
  {
    operationId: 'centralStaff',
    method: 'POST',
    path: '/api/v1/staff/central/staff',
    summary: 'Find, invite, update or revoke one staff membership on an assigned site.',
    auth: 'staff',
    successStatus: 200,
    request: centralStaffRequestSchema,
    response: centralStaffResponseSchema,
  },
  {
    operationId: 'centralInvite',
    method: 'POST',
    path: '/api/v1/staff/central/invitations',
    summary: 'Invite one address to one or more assigned sites with one email.',
    auth: 'staff',
    successStatus: 200,
    request: centralInviteRequestSchema,
    response: centralInviteResponseSchema,
  },
  {
    operationId: 'centralSales',
    method: 'POST',
    path: '/api/v1/staff/central/sales',
    summary: 'Count new leads, orders, won leads and sales by UTC day and assigned site.',
    auth: 'staff',
    successStatus: 200,
    request: centralSalesRequestSchema,
    response: centralSalesResponseSchema,
  },
  {
    operationId: 'centralSettings',
    method: 'POST',
    path: '/api/v1/staff/central/report-settings',
    summary: 'Read or change shared report defaults with revision checking.',
    auth: 'staff',
    successStatus: 200,
    request: centralSettingsRequestSchema,
    response: centralSettingsResponseSchema,
  },
  {
    operationId: 'centralAdminSession',
    method: 'GET',
    path: '/api/v1/staff/central/session',
    summary: 'Verify the active central admin grant. Site permissions are checked separately.',
    auth: 'staff',
    successStatus: 200,
    response: centralAdminSessionResponseSchema,
  },

  // Staff — bootstrap and workspace access
  {
    operationId: 'listStaffWorkspaces',
    method: 'GET',
    path: '/api/v1/staff/workspaces',
    summary: "List the actor's active memberships.",
    auth: 'staff',
    successStatus: 200,
    response: staffWorkspacesResponseSchema,
  },
  {
    operationId: 'updateStaffProfile',
    method: 'PATCH',
    path: '/api/v1/staff/profile',
    summary: "Set the caller's own display name and photo on every site they belong to.",
    auth: 'staff',
    successStatus: 200,
    request: updateStaffProfileRequestSchema,
    response: updateStaffProfileResponseSchema,
  },
  {
    operationId: 'listStaffPhotos',
    method: 'GET',
    path: '/api/v1/staff/photos',
    summary: "List the photos of the caller and of the active staff on the caller's sites.",
    auth: 'staff',
    successStatus: 200,
    response: listStaffPhotosResponseSchema,
  },
  {
    operationId: 'updateSiteBranding',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/branding',
    summary:
      "Save the site's accent colour and logo inside the admin (integration management); nulls reset them.",
    auth: 'staff',
    successStatus: 200,
    request: updateSiteBrandingRequestSchema,
    response: siteBrandingResponseSchema,
  },
  {
    operationId: 'getStaffWorkspaceAccess',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/access',
    summary: "Re-read the actor's membership, roles and permissions for a workspace.",
    auth: 'staff',
    successStatus: 200,
    response: staffWorkspaceAccessResponseSchema,
  },
  {
    operationId: 'inviteStaff',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/invitations',
    summary: 'Invite a staff member (Owner).',
    auth: 'staff',
    successStatus: 201,
    request: inviteStaffRequestSchema,
    response: inviteStaffResponseSchema,
  },
  {
    operationId: 'listStaffInvitations',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/invitations',
    summary: 'Staff invitations not yet accepted and not expired (Owner).',
    auth: 'staff',
    successStatus: 200,
    response: listInvitationsResponseSchema,
  },
  {
    operationId: 'resendStaffInvitation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/invitations/{membershipId}/resend',
    summary: 'Email a pending invitation again; its 14 days are not reset (Owner).',
    auth: 'staff',
    successStatus: 202,
    response: resendInvitationResponseSchema,
  },
  {
    operationId: 'revokeStaff',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/memberships/{membershipId}',
    summary: 'Revoke a membership (Owner).',
    auth: 'staff',
    successStatus: 200,
    response: revokeStaffResponseSchema,
  },
  {
    operationId: 'setMemberRoles',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/memberships/{membershipId}/roles',
    summary: "Replace an active member's roles; not your own, and a site keeps an owner (Owner).",
    auth: 'staff',
    successStatus: 200,
    request: setMemberRolesRequestSchema,
    response: setMemberRolesResponseSchema,
  },
  {
    operationId: 'listWorkspaceMembers',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/members',
    summary: 'List the active staff members of this workspace as assignee options.',
    auth: 'staff',
    successStatus: 200,
    response: listAssignableMembersResponseSchema,
  },
  {
    operationId: 'listServiceCredentials',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/service-credentials',
    summary: 'List website service credentials (Owner).',
    auth: 'staff',
    successStatus: 200,
    response: listServiceCredentialsResponseSchema,
  },
  {
    operationId: 'createServiceCredential',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/service-credentials',
    summary: 'Create a website service credential; the secret is returned once (Owner).',
    auth: 'staff',
    successStatus: 201,
    request: createServiceCredentialRequestSchema,
    response: createServiceCredentialResponseSchema,
  },
  {
    operationId: 'updateServiceCredential',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/service-credentials/{credentialId}',
    summary:
      'Set the lead types a website service credential may send; a revoked credential is refused (Owner).',
    auth: 'staff',
    successStatus: 200,
    request: updateServiceCredentialRequestSchema,
    response: updateServiceCredentialResponseSchema,
  },
  {
    operationId: 'revokeServiceCredential',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/service-credentials/{credentialId}',
    summary: 'Revoke a website service credential (Owner).',
    auth: 'staff',
    successStatus: 200,
    response: revokeServiceCredentialResponseSchema,
  },

  // Staff — leads
  {
    operationId: 'listWorkspaceLeads',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads',
    summary:
      'List leads with filters (type, stage, assignee, archive, follow-ups due) and attribution. A free-text search is `POST …/leads/search`; `q` here is refused.',
    auth: 'staff',
    successStatus: 200,
    query: listWorkspaceLeadsQuerySchema,
    response: listWorkspaceLeadsResponseSchema,
  },
  {
    operationId: 'searchWorkspaceLeads',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/search',
    summary:
      "The leads list, searched: the free-text search (name, email, phone, reference) with the list filters in the body, so customer text is never in a URL. Reads only; the list's authorization and response.",
    auth: 'staff',
    successStatus: 200,
    request: searchWorkspaceLeadsRequestSchema,
    response: listWorkspaceLeadsResponseSchema,
  },
  {
    operationId: 'exportWorkspaceLeads',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/export',
    summary:
      'Export leads to Excel: the ticked ids or the list filters, the main fields plus the chosen ones, at most 5,000 leads (`lead.export`).',
    auth: 'staff',
    successStatus: 200,
    request: exportLeadsRequestSchema,
    file: {
      contentType: LEAD_EXPORT_CONTENT_TYPE,
      summary:
        'The workbook (.xlsx), one sheet per lead type, as an attachment; `X-Export-Row-Count` carries the number of leads.',
    },
  },
  {
    operationId: 'getWorkspaceLeadsSummary',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/summary',
    summary:
      'Count active leads per type (unopened ones, and with `dueBy` those with a follow-up due), and the archive.',
    auth: 'staff',
    successStatus: 200,
    query: leadsSummaryQuerySchema,
    response: leadsSummaryResponseSchema,
  },
  {
    operationId: 'getWorkspaceLeadStats',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/stats',
    summary:
      "The dashboard's counts for one lead type: by stage, per day and by partner, over 7, 30 or 90 days or all time.",
    auth: 'staff',
    successStatus: 200,
    query: leadStatsQuerySchema,
    response: leadStatsResponseSchema,
  },
  {
    operationId: 'getWorkspaceAnalytics',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/analytics',
    summary:
      "The analytics dashboard: one range's leads against a comparison range, with filters. Money figures only for the owner (`revenue.view`).",
    auth: 'staff',
    successStatus: 200,
    query: analyticsQuerySchema,
    response: analyticsResponseSchema,
  },
  {
    operationId: 'getWorkspaceSourceReport',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/reports/sources',
    summary:
      'Leads per source for one lead type: received, submitted and made it, over 7, 30 or 90 days or all time.',
    auth: 'staff',
    successStatus: 200,
    query: sourceReportQuerySchema,
    response: sourceReportResponseSchema,
  },
  {
    operationId: 'getWorkspaceLeadBoard',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/board',
    summary: "One lead type's active leads by stage, a column per stage.",
    auth: 'staff',
    successStatus: 200,
    query: leadBoardQuerySchema,
    response: leadBoardResponseSchema,
  },
  {
    operationId: 'searchWorkspaceLeadBoard',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/board/search',
    summary:
      "The board, searched: the free-text search and the board's filters in the body. Reads only; the board's authorization and response.",
    auth: 'staff',
    successStatus: 200,
    request: searchLeadBoardRequestSchema,
    response: leadBoardResponseSchema,
  },
  {
    operationId: 'getWorkspaceLead',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}',
    summary: 'Read one lead with its form, timeline and tasks.',
    auth: 'staff',
    successStatus: 200,
    response: getWorkspaceLeadResponseSchema,
  },
  {
    operationId: 'updateWorkspaceLead',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}',
    summary: "Change a lead's stage, assignee or contact details (lead management).",
    auth: 'staff',
    successStatus: 200,
    request: updateWorkspaceLeadRequestSchema,
    response: updateWorkspaceLeadResponseSchema,
  },
  {
    operationId: 'approveLeadChangeRequest',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/change-requests/{changeRequestId}/approve',
    summary:
      "Apply the customer's pending change request to the lead and email them (lead management).",
    auth: 'staff',
    successStatus: 200,
    request: resolveChangeRequestRequestSchema,
    response: resolveChangeRequestResponseSchema,
  },
  {
    operationId: 'rejectLeadChangeRequest',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/change-requests/{changeRequestId}/reject',
    summary:
      "Turn down the customer's pending change request, discard its files and email them (lead management).",
    auth: 'staff',
    successStatus: 200,
    request: resolveChangeRequestRequestSchema,
    response: resolveChangeRequestResponseSchema,
  },
  {
    operationId: 'archiveWorkspaceLead',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/archive',
    summary: 'Archive a lead; it can be restored (lead management).',
    auth: 'staff',
    successStatus: 200,
    response: leadTrashResponseSchema,
  },
  {
    operationId: 'trashWorkspaceLead',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/trash',
    summary: 'Deprecated alias of archiveWorkspaceLead (lead management).',
    auth: 'staff',
    successStatus: 200,
    response: leadTrashResponseSchema,
  },
  {
    operationId: 'revealLeadIdentity',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/identities/{identityId}/reveal',
    summary: "Reveal a lead's sealed SIN (owner only); every reveal is audited.",
    auth: 'staff',
    successStatus: 200,
    response: revealLeadIdentityResponseSchema,
  },
  {
    operationId: 'markWorkspaceLeadOpened',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/opened',
    summary:
      'Record that someone who works leads opened the lead, which clears its "New" badge (lead management; idempotent).',
    auth: 'staff',
    successStatus: 200,
    response: markLeadOpenedResponseSchema,
  },
  {
    operationId: 'restoreWorkspaceLead',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/restore',
    summary: 'Bring a lead back from the archive (lead management).',
    auth: 'staff',
    successStatus: 200,
    response: leadTrashResponseSchema,
  },
  {
    operationId: 'queueLeadCustomerEmail',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/customer-emails',
    summary:
      "Queue a mail to the lead's customer from the site's own sender, such as a SIM order's number (lead management).",
    auth: 'staff',
    successStatus: 202,
    request: queueCustomerEmailRequestSchema,
    response: queueCustomerEmailResponseSchema,
  },
  {
    operationId: 'createLeadNote',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/notes',
    summary: "Add a note to a lead's timeline (lead management).",
    auth: 'staff',
    successStatus: 201,
    request: createLeadNoteRequestSchema,
    response: createLeadNoteResponseSchema,
  },
  {
    operationId: 'createLeadTask',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/leads/{leadId}/tasks',
    summary: 'Add a follow-up task to a lead (lead management).',
    auth: 'staff',
    successStatus: 201,
    request: createLeadTaskRequestSchema,
    response: leadTaskResponseSchema,
  },
  {
    operationId: 'createPlainTask',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/tasks',
    summary:
      'Add a plain task, a task with no lead (lead management); 503 `plain_tasks_unavailable` until migration 0038 is applied.',
    auth: 'staff',
    successStatus: 201,
    request: createPlainTaskRequestSchema,
    response: leadTaskResponseSchema,
  },
  {
    operationId: 'updateLeadTask',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/tasks/{taskId}',
    summary: 'Edit, complete, reopen or cancel a task (lead management).',
    auth: 'staff',
    successStatus: 200,
    request: updateLeadTaskRequestSchema,
    response: leadTaskResponseSchema,
  },
  {
    operationId: 'listWorkspaceTasks',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/tasks',
    summary:
      "List tasks across the workspace's active leads, and with `plain=include` its plain tasks (no lead): the caller's, unassigned, everyone's or one member's, optionally only those due by a day; defaults to the caller's open ones.",
    auth: 'staff',
    successStatus: 200,
    query: listWorkspaceTasksQuerySchema,
    response: listWorkspaceTasksResponseSchema,
  },
  {
    operationId: 'listMailbox',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/mail',
    summary:
      "The site's sent box: every mail queued to a customer of an active lead, newest first, with what was written (when kept) and how the send went. Needs contact access.",
    auth: 'staff',
    successStatus: 200,
    query: mailboxQuerySchema,
    response: mailboxResponseSchema,
  },
  {
    operationId: 'getWebAnalytics',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/web-analytics',
    summary:
      "The site's website traffic for the last 7, 30 (default) or 90 days, read from its Umami website: totals with the period before, per-day visitors and views, top pages, referrers, countries and devices. `report` is null with `unavailable` when there is no connection, no website for the site, or Umami did not answer.",
    auth: 'staff',
    successStatus: 200,
    query: webAnalyticsQuerySchema,
    response: webAnalyticsResponseSchema,
  },

  // Staff — properties, record layouts and saved views
  {
    operationId: 'getPropertyModel',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties',
    summary: "The site's property catalogue and saved record layouts.",
    auth: 'staff',
    successStatus: 200,
    query: propertyObjectQuerySchema,
    response: propertyModelResponseSchema,
  },
  {
    operationId: 'createProperty',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties',
    summary: 'Add a custom property (property management).',
    auth: 'staff',
    successStatus: 201,
    query: propertyObjectQuerySchema,
    request: createCustomPropertySchema,
    response: propertyResponseSchema,
  },
  {
    operationId: 'updateProperty',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties/{key}',
    summary:
      'Change a property: a custom one fully, a built-in only its label and whether it is hidden (property management).',
    auth: 'staff',
    successStatus: 200,
    query: propertyObjectQuerySchema,
    request: updatePropertySchema,
    response: propertyResponseSchema,
  },
  {
    operationId: 'deleteProperty',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties/{key}',
    summary:
      'Delete a custom property, leaving a tombstone so its key is never reused; refused with 409 `property_in_use` while any lead (trashed and restricted included) holds a value (property management).',
    auth: 'staff',
    successStatus: 200,
    query: propertyObjectQuerySchema,
    response: deletePropertyResponseSchema,
  },
  {
    operationId: 'savePropertyLayout',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties/layouts/{leadType}',
    summary:
      'Save the record layout of one lead type, or with `object=plan` the plan record layout (no lead type in the path) (property management).',
    auth: 'staff',
    successStatus: 200,
    query: propertyObjectQuerySchema,
    request: savePropertyLayoutRequestSchema,
    response: propertyLayoutResponseSchema,
  },
  {
    operationId: 'savePlanPropertyLayout',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/properties/layouts',
    summary:
      'Save the plan record layout: the same as `savePropertyLayout` with `object=plan`, with no lead type in the path (property management).',
    auth: 'staff',
    successStatus: 200,
    query: propertyObjectQuerySchema,
    request: savePropertyLayoutRequestSchema,
    response: propertyLayoutResponseSchema,
  },
  {
    operationId: 'listSavedViews',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/views',
    summary: "List the caller's own saved views of the leads list.",
    auth: 'staff',
    successStatus: 200,
    query: listSavedViewsQuerySchema,
    response: listSavedViewsResponseSchema,
  },
  {
    operationId: 'createSavedView',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/views',
    summary: 'Save the current leads list as a private view.',
    auth: 'staff',
    successStatus: 201,
    request: createSavedViewRequestSchema,
    response: savedViewResponseSchema,
  },
  {
    operationId: 'updateSavedView',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/views/{viewId}',
    summary: "Rename one of the caller's saved views or replace its state.",
    auth: 'staff',
    successStatus: 200,
    request: updateSavedViewRequestSchema,
    response: savedViewResponseSchema,
  },
  {
    operationId: 'deleteSavedView',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/views/{viewId}',
    summary: "Delete one of the caller's saved views.",
    auth: 'staff',
    successStatus: 200,
    response: deleteSavedViewResponseSchema,
  },

  // Staff — plans
  {
    operationId: 'listPlans',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/plans',
    summary: "List the site's plans, active only unless asked for inactive ones too.",
    auth: 'staff',
    successStatus: 200,
    query: listPlansQuerySchema,
    response: listPlansResponseSchema,
  },
  {
    operationId: 'createPlan',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/plans',
    summary: 'Add a plan the site sells for one order lead type.',
    auth: 'staff',
    successStatus: 201,
    request: createPlanRequestSchema,
    response: planResponseSchema,
  },
  {
    operationId: 'updatePlan',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/plans/{planId}',
    summary: 'Change, reorder, deactivate or reactivate one of the site plans.',
    auth: 'staff',
    successStatus: 200,
    request: updatePlanRequestSchema,
    response: planResponseSchema,
  },

  // Staff — hiring (owner only: `hiring.manage`)
  {
    operationId: 'listJobPostings',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/jobs',
    summary: "List the site's job posts, every status, with their application counts.",
    auth: 'staff',
    successStatus: 200,
    response: listJobPostingsResponseSchema,
  },
  {
    operationId: 'createJobPosting',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/jobs',
    summary: 'Write a new job post; it starts as a draft.',
    auth: 'staff',
    successStatus: 201,
    request: createJobPostingRequestSchema,
    response: jobPostingResponseSchema,
  },
  {
    operationId: 'getJobPosting',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/jobs/{jobId}',
    summary: 'Read one job post.',
    auth: 'staff',
    successStatus: 200,
    response: jobPostingResponseSchema,
  },
  {
    operationId: 'updateJobPosting',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/jobs/{jobId}',
    summary: 'Change a job post, open or close it, or move it in the list.',
    auth: 'staff',
    successStatus: 200,
    request: updateJobPostingRequestSchema,
    response: jobPostingResponseSchema,
  },
  {
    operationId: 'listJobApplications',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications',
    summary: 'List submitted job applications, newest first, by job, stage or flag.',
    auth: 'staff',
    successStatus: 200,
    query: listJobApplicationsQuerySchema,
    response: listJobApplicationsResponseSchema,
  },
  {
    operationId: 'getJobApplication',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications/{applicationId}',
    summary: 'Read one application: answers, files, notes and the same email’s other applications.',
    auth: 'staff',
    successStatus: 200,
    response: jobApplicationResponseSchema,
  },
  {
    operationId: 'updateJobApplicationStage',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications/{applicationId}',
    summary: 'Move an application to another stage.',
    auth: 'staff',
    successStatus: 200,
    request: updateJobApplicationStageRequestSchema,
    response: jobApplicationResponseSchema,
  },
  {
    operationId: 'addJobApplicationNote',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications/{applicationId}/notes',
    summary: 'Add a note to an application.',
    auth: 'staff',
    successStatus: 201,
    request: addJobApplicationNoteRequestSchema,
    response: jobApplicationResponseSchema,
  },
  {
    operationId: 'eraseJobApplication',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications/{applicationId}',
    summary:
      'Erase an application on the applicant’s request: answers, notes, CV, voice note and unsent email.',
    auth: 'staff',
    successStatus: 200,
    response: eraseJobApplicationResponseSchema,
  },
  {
    operationId: 'createJobApplicationFileLink',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/hiring/applications/{applicationId}/files/{fileId}/link',
    summary: 'A two-minute link to an application’s CV or voice note, to open or download.',
    auth: 'staff',
    successStatus: 200,
    query: jobApplicationFileLinkQuerySchema,
    response: jobApplicationFileLinkResponseSchema,
  },

  // Staff — customer email and automations
  {
    operationId: 'getEmailSettings',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/settings',
    summary:
      "Read the site's email sender and look, or the deployment's sender while none is saved.",
    auth: 'staff',
    successStatus: 200,
    response: emailSettingsResponseSchema,
  },
  {
    operationId: 'updateEmailSettings',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/settings',
    summary: "Save the site's email sender and look (integration management).",
    auth: 'staff',
    successStatus: 200,
    request: updateEmailSettingsRequestSchema,
    response: emailSettingsResponseSchema,
  },
  {
    operationId: 'getEmailDelivery',
    method: 'GET',
    path: '/api/v1/email/staff/workspaces/{workspaceId}/delivery',
    summary:
      "The site's newest 200 customer mails with how each went, and the delivery counters (queued, sent, delivered, failed, uncertain), for roles that may see mail delivery.",
    auth: 'staff',
    successStatus: 200,
    response: emailDeliveryResponseSchema,
  },
  {
    operationId: 'listEmailTemplates',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates',
    summary:
      "List the site's nine email templates (starter text where none is saved) and its own, or a page of the archived ones.",
    auth: 'staff',
    successStatus: 200,
    query: listEmailTemplatesQuerySchema,
    response: listSiteEmailTemplatesResponseSchema,
  },
  {
    operationId: 'updateEmailTemplate',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates/{key}',
    summary:
      "Save a template's subject and body against the version the editor loaded (integration management).",
    auth: 'staff',
    successStatus: 200,
    request: updateEmailTemplateRequestSchema,
    response: siteEmailTemplateResponseSchema,
  },
  {
    operationId: 'previewEmailTemplate',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates/{key}/preview',
    summary: 'Render an unsaved subject and body with sample values (integration management).',
    auth: 'staff',
    successStatus: 200,
    request: previewEmailTemplateRequestSchema,
    response: previewEmailTemplateResponseSchema,
  },
  {
    operationId: 'sendTestEmail',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates/{key}/test',
    summary: 'Queue the saved template to the caller as a test (integration management).',
    auth: 'staff',
    successStatus: 202,
    response: sendTestEmailResponseSchema,
  },
  {
    operationId: 'createEmailTemplate',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates',
    summary: 'Create a site-made email template (integration management).',
    auth: 'staff',
    successStatus: 201,
    request: createEmailTemplateRequestSchema,
    response: siteEmailTemplateResponseSchema,
  },
  {
    operationId: 'archiveEmailTemplate',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates/{key}/archive',
    summary: 'Archive a site-made email template (integration management).',
    auth: 'staff',
    successStatus: 200,
    response: siteEmailTemplateResponseSchema,
  },
  {
    operationId: 'restoreEmailTemplate',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/email/templates/{key}/restore',
    summary: 'Restore an archived site-made email template (integration management).',
    auth: 'staff',
    successStatus: 200,
    response: siteEmailTemplateResponseSchema,
  },
  {
    operationId: 'listAutomations',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations',
    summary:
      "List the site's flows (the six built-ins seeded first) with their overlap warnings, or a page of the archived ones.",
    auth: 'staff',
    successStatus: 200,
    query: flowListQuerySchema,
    response: flowListResponseSchema,
  },
  {
    operationId: 'updateAutomation',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}',
    summary:
      'Switch a flow on or off (integration management); on needs an active version, off cancels its waiting runs.',
    auth: 'staff',
    successStatus: 200,
    request: toggleFlowRequestSchema,
    response: flowToggleResponseSchema,
  },
  {
    operationId: 'listAutomationRuns',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/runs',
    summary: "List a flow's runs, newest first, with each step's outcome.",
    auth: 'staff',
    successStatus: 200,
    query: listFlowRunsQuerySchema,
    response: listFlowRunsResponseSchema,
  },
  {
    operationId: 'createAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations',
    summary: 'Create a custom flow with an empty draft (integration management).',
    auth: 'staff',
    successStatus: 201,
    request: createFlowRequestSchema,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'getAutomationCatalog',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/catalog',
    summary:
      'What a flow may name on this site: lead types and stages, templates, members, plans and properties.',
    auth: 'staff',
    successStatus: 200,
    response: flowCatalogResponseSchema,
  },
  {
    operationId: 'listAutomationConnections',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automation-connections',
    summary:
      'The apps the site’s automations can send a lead to (integration management); a key is never in the answer.',
    auth: 'staff',
    successStatus: 200,
    response: listConnectionsResponseSchema,
  },
  {
    operationId: 'createAutomationConnection',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automation-connections',
    summary: 'Add an app to send leads to (integration management). Its key is stored sealed.',
    auth: 'staff',
    successStatus: 201,
    request: saveConnectionRequestSchema,
    response: connectionResponseSchema,
  },
  {
    operationId: 'updateAutomationConnection',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/automation-connections/{connectionId}',
    summary:
      'Change an app (integration management). Without a new key the stored one stays, unless the address moves to another host.',
    auth: 'staff',
    successStatus: 200,
    request: saveConnectionRequestSchema,
    response: connectionResponseSchema,
  },
  {
    operationId: 'archiveAutomationConnection',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automation-connections/{connectionId}/archive',
    summary: 'Remove an app and erase its key; steps that send to it are skipped.',
    auth: 'staff',
    successStatus: 200,
    response: archiveConnectionResponseSchema,
  },
  {
    operationId: 'testAutomationConnection',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automation-connections/{connectionId}/test',
    summary: 'Send one made-up lead to an app now and answer whether it arrived.',
    auth: 'staff',
    successStatus: 200,
    response: testConnectionResponseSchema,
  },
  {
    operationId: 'getAutomation',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}',
    summary:
      'Read one flow: its draft with the site warnings, its active definition and its versions.',
    auth: 'staff',
    successStatus: 200,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'updateAutomationDetails',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}',
    summary: 'Rename a flow or change its description (integration management).',
    auth: 'staff',
    successStatus: 200,
    request: updateFlowDetailsRequestSchema,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'saveAutomationDraft',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/draft',
    summary: "Save a flow's draft against the revision the editor loaded (integration management).",
    auth: 'staff',
    successStatus: 200,
    request: saveFlowDraftRequestSchema,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'discardAutomationDraft',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/draft/discard',
    summary: "Discard a flow's draft (integration management).",
    auth: 'staff',
    successStatus: 200,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'activateAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/activate',
    summary:
      "Make a flow's draft its active version (integration management; lead management too for a flow that changes leads).",
    auth: 'staff',
    successStatus: 200,
    request: activateFlowRequestSchema,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'resetAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/reset',
    summary: "Replace a built-in flow's draft with its default (integration management).",
    auth: 'staff',
    successStatus: 200,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'archiveAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/archive',
    summary: 'Switch a custom flow off and archive it (integration management).',
    auth: 'staff',
    successStatus: 200,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'restoreAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/restore',
    summary: 'Restore an archived custom flow, off (integration management).',
    auth: 'staff',
    successStatus: 200,
    response: flowDetailResponseSchema,
  },
  {
    operationId: 'getAutomationVersion',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/versions/{version}',
    summary: 'Read one version of a flow, its definition as stored.',
    auth: 'staff',
    successStatus: 200,
    response: flowVersionResponseSchema,
  },
  {
    operationId: 'getAutomationRun',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/runs/{runId}',
    summary: "Read one run of a flow with every step's outcome.",
    auth: 'staff',
    successStatus: 200,
    response: flowRunResponseSchema,
  },
  {
    operationId: 'testAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/automations/{key}/test',
    summary:
      "Run a test of a flow against sample lead data; with sendEmail, email steps are queued to the caller's own verified address only (integration management, rate limited).",
    auth: 'staff',
    successStatus: 200,
    request: testFlowRequestSchema,
    response: testFlowResponseSchema,
  },

  // Staff — AI assistant ("Ask AI"). Reads plus explicitly confirmed tasks/notes; the capability document is
  // ordinary JSON, the chat answers as server-sent events.
  {
    operationId: 'getAiCapabilities',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/capabilities',
    summary:
      'Whether Ask AI is available for this site and caller, with the input limits the composer needs.',
    auth: 'staff',
    successStatus: 200,
    response: aiCapabilitiesResponseSchema,
  },
  {
    operationId: 'askAiAssistant',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/chat',
    summary:
      'Ask the staff assistant; answers and confirmation proposals stream as typed server-sent events.',
    auth: 'staff',
    successStatus: 200,
    request: aiChatRequestSchema,
    stream: {
      contentType: 'text/event-stream',
      schema: aiWirePartSchema,
      event: 'part',
      summary:
        'One typed part: progress, text, sources, actions, automation proposals, follow-up, error, done, and for a stored conversation the conversation part.',
    },
  },

  // Staff — Ask AI as a saved chat. Every route is guarded like capabilities
  // (session, live membership, decideAiAccess, the feature on for the site) and
  // answers no-store. Conversations and files are the caller's own: another
  // member's id is conversation_not_found, never a 403.
  {
    operationId: 'listAiConversations',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/conversations',
    summary:
      "The caller's own Ask AI conversations on this site, newest message first, a page at a time (keyset cursor); `q` matches the title.",
    auth: 'staff',
    successStatus: 200,
    query: listAiConversationsQuerySchema,
    response: listAiConversationsResponseSchema,
  },
  {
    operationId: 'getAiConversation',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/conversations/{conversationId}',
    summary:
      "One of the caller's conversations with every message, oldest first, and each message's file summaries; another member's is 404 `conversation_not_found`.",
    auth: 'staff',
    successStatus: 200,
    response: getAiConversationResponseSchema,
  },
  {
    operationId: 'renameAiConversation',
    method: 'PATCH',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/conversations/{conversationId}',
    summary: "Rename one of the caller's conversations.",
    auth: 'staff',
    successStatus: 200,
    request: renameAiConversationRequestSchema,
    response: aiConversationResponseSchema,
  },
  {
    operationId: 'deleteAiConversation',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/conversations/{conversationId}',
    summary:
      "Delete one of the caller's conversations for good, with its messages and files (the stored files are removed after the commit).",
    auth: 'staff',
    successStatus: 200,
    response: deleteAiConversationResponseSchema,
  },
  {
    operationId: 'createAiAttachmentIntent',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/attachments/intents',
    summary:
      'Authorise a direct-to-storage upload of one file to attach to an Ask AI message; 503 `attachments_unavailable` when uploads are off, 400 `attachment_rejected` for a refused file.',
    auth: 'staff',
    successStatus: 201,
    request: createAiAttachmentIntentRequestSchema,
    response: createAiAttachmentIntentResponseSchema,
  },
  {
    operationId: 'finalizeAiAttachment',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/attachments/{attachmentId}/finalize',
    summary:
      'Verify an uploaded attachment by its bytes (type, size) and checksum, making it ready to send; 400 `attachment_rejected` with `details.reason` otherwise.',
    auth: 'staff',
    successStatus: 200,
    request: finalizeAiAttachmentRequestSchema,
    response: finalizeAiAttachmentResponseSchema,
  },
  {
    operationId: 'deleteAiAttachment',
    method: 'DELETE',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/attachments/{attachmentId}',
    summary: "Remove one of the caller's attachments that has not been sent yet.",
    auth: 'staff',
    successStatus: 200,
    response: deleteAiAttachmentResponseSchema,
  },
  {
    operationId: 'getAiAttachmentLink',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/attachments/{attachmentId}/link',
    summary: "A short-lived signed link to one of the caller's own attachments.",
    auth: 'staff',
    successStatus: 200,
    response: aiAttachmentLinkResponseSchema,
  },
  {
    operationId: 'getAiUsage',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/usage',
    summary:
      "The site's Ask AI usage over the last 7, 30 (default) or 90 Toronto calendar days: turns and tokens per member, how turns ended, the models that served them, a daily series, failure reasons, the assistant's current configuration and an approximate cost at the Gateway catalogue's current list prices (per model, day and member; turns it cannot price are counted, never guessed); counts, amounts and configuration names only, never content (owner only, the Team page's action).",
    auth: 'staff',
    successStatus: 200,
    query: aiUsageQuerySchema,
    response: aiUsageResponseSchema,
  },
  {
    operationId: 'centralDirectory',
    method: 'GET',
    path: '/api/v1/staff/central/workspaces/{workspaceId}/members',
    summary: 'List active staff on an owned site with a live central grant.',
    auth: 'staff',
    successStatus: 200,
    response: listAssignableMembersResponseSchema,
  },
  {
    operationId: 'centralModels',
    method: 'GET',
    path: '/api/v1/staff/central/workspaces/{workspaceId}/ai/model-settings',
    summary:
      "Central owners only. The site's Ask AI models: the allowed list and default it saved, the Gateway catalogue's language models to choose from (name, vendor, short description, price per million tokens), the deployment's own models and hosts, and whether migration 0040 is applied; ids and names only (owner only, the AI usage page's action).",
    auth: 'staff',
    successStatus: 200,
    response: aiModelSettingsResponseSchema,
  },
  {
    operationId: 'saveCentralModels',
    method: 'PUT',
    path: '/api/v1/staff/central/workspaces/{workspaceId}/ai/model-settings',
    summary:
      "Central owners only. Save the site's Ask AI models: 1 to 8 Gateway ids, each checked against the catalogue read for the save, and the default among them (owner only). 400 `invalid_request` (`details.reason: 'model_unavailable'`) for an id the catalogue does not hold; 503 `ai_models_unavailable` (`details.reason` `storage` or `catalogue`).",
    auth: 'staff',
    successStatus: 200,
    request: updateAiModelSettingsRequestSchema,
    response: updateAiModelSettingsResponseSchema,
  },

  {
    operationId: 'getAiModelSettings',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/model-settings',
    summary:
      "The site's Ask AI models: the allowed list and default it saved, the Gateway catalogue's language models to choose from (name, vendor, short description, price per million tokens), the deployment's own models and hosts, and whether migration 0040 is applied; ids and names only (owner only, the AI usage page's action).",
    auth: 'staff',
    successStatus: 200,
    response: aiModelSettingsResponseSchema,
  },
  {
    operationId: 'updateAiModelSettings',
    method: 'PUT',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/model-settings',
    summary:
      "Save the site's Ask AI models: 1 to 8 Gateway ids, each checked against the catalogue read for the save, and the default among them (owner only). 400 `invalid_request` (`details.reason: 'model_unavailable'`) for an id the catalogue does not hold; 503 `ai_models_unavailable` (`details.reason` `storage` or `catalogue`).",
    auth: 'staff',
    successStatus: 200,
    request: updateAiModelSettingsRequestSchema,
    response: updateAiModelSettingsResponseSchema,
  },

  {
    operationId: 'saveAiAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/automations/save',
    summary: 'Confirm and save an AI automation draft without activating it',
    auth: 'staff',
    successStatus: 200,
    request: aiAutomationTokenRequestSchema,
    response: aiAutomationSaveResponseSchema,
  },
  {
    operationId: 'reviseAiAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/automations/revise',
    summary: 'Revise an unsaved automation proposal',
    auth: 'staff',
    successStatus: 200,
    request: aiAutomationReviseRequestSchema,
    response: aiAutomationProposalSchema,
  },
  {
    operationId: 'simulateAiAutomation',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/automations/simulate',
    summary: 'Simulate an automation with synthetic data and no side effects',
    auth: 'staff',
    successStatus: 200,
    request: aiAutomationSimulateRequestSchema,
    response: aiAutomationSimulationSchema,
  },
  {
    operationId: 'reviseAiAction',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/actions/revise',
    summary: 'Revise an unsaved action card without writing business data.',
    auth: 'staff',
    successStatus: 200,
    request: reviseAiCardRequestSchema,
    response: aiActionCardSchema,
  },
  {
    operationId: 'confirmAiAction',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/ai/actions/confirm',
    summary:
      'Confirm a signed task, note, lead update or reviewed customer email; requires lead.manage and is safe to retry.',
    auth: 'staff',
    successStatus: 200,
    request: confirmAiCardRequestSchema,
    response: confirmAiCardResponseSchema,
  },

  // Staff — outbox jobs
  {
    operationId: 'listWorkspaceJobs',
    method: 'GET',
    path: '/api/v1/staff/workspaces/{workspaceId}/jobs',
    summary: 'List pending and failed workspace outbox jobs.',
    auth: 'staff',
    successStatus: 200,
    response: listWorkspaceJobsResponseSchema,
  },
  {
    operationId: 'retryWorkspaceJob',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/jobs/{jobId}/retry',
    summary: 'Retry a failed workspace outbox job (integration management).',
    auth: 'staff',
    successStatus: 200,
    response: retryWorkspaceJobResponseSchema,
  },
  {
    operationId: 'resolveUncertainWorkspaceJob',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/jobs/{jobId}/resolve',
    summary:
      'Record whether an uncertain outbox job reached the provider (integration management).',
    auth: 'staff',
    successStatus: 200,
    request: resolveUncertainJobRequestSchema,
    response: resolveUncertainJobResponseSchema,
  },

  // Staff — exports (seam only)
  {
    operationId: 'createExport',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/exports',
    summary: 'Queue a controlled data export (Owner or export permission).',
    auth: 'staff',
    successStatus: 202,
    request: createExportRequestSchema,
    response: createExportResponseSchema,
  },

  // Staff — documents
  {
    operationId: 'reviewWorkspaceFile',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/files/{fileId}/review',
    summary: 'Approve or reject a document with an optional note.',
    auth: 'staff',
    successStatus: 200,
    request: reviewFileRequestSchema,
    response: reviewFileResponseSchema,
  },
  {
    operationId: 'createWorkspaceFileDownloadLink',
    method: 'POST',
    path: '/api/v1/staff/workspaces/{workspaceId}/files/{fileId}/download-link',
    summary:
      'Issue a short-lived signed URL to download or view a file after a document-download permission check.',
    auth: 'staff',
    successStatus: 200,
    request: createDownloadLinkRequestSchema,
    response: createDownloadLinkResponseSchema,
  },

  // Website — lead intake
  {
    operationId: 'createLead',
    method: 'POST',
    path: '/api/v1/website/leads',
    summary: 'Create a lead draft with attribution.',
    auth: 'website',
    successStatus: 201,
    request: createLeadRequestSchema,
    response: createLeadResponseSchema,
    headers: [IDEMPOTENCY_KEY],
  },
  {
    operationId: 'updateLead',
    method: 'PATCH',
    path: '/api/v1/website/leads/{leadId}',
    summary: 'Resume and update a draft.',
    auth: 'website',
    successStatus: 200,
    request: updateLeadRequestSchema,
    response: updateLeadResponseSchema,
    headers: [DRAFT_GRANT, IDEMPOTENCY_KEY],
  },
  {
    operationId: 'readLead',
    method: 'GET',
    path: '/api/v1/website/leads/{leadId}',
    summary: 'Read an unfinished draft with its scoped grant.',
    auth: 'website',
    successStatus: 200,
    response: readLeadResponseSchema,
    headers: [DRAFT_GRANT],
  },

  // Website — plans
  {
    operationId: 'listWebsitePlans',
    method: 'GET',
    path: '/api/v1/website/plans',
    summary: "List the site's active plans with their website-visible values, for its storefront.",
    auth: 'website',
    successStatus: 200,
    query: listWebsitePlansQuerySchema,
    response: listWebsitePlansResponseSchema,
  },

  // Website — careers (leads:write; files uploads:customer)
  {
    operationId: 'listWebsiteJobs',
    method: 'GET',
    path: '/api/v1/website/jobs',
    summary: "List the site's open jobs for its careers page, in the order staff set.",
    auth: 'website',
    successStatus: 200,
    response: listWebsiteJobsResponseSchema,
  },
  {
    operationId: 'getWebsiteJob',
    method: 'GET',
    path: '/api/v1/website/jobs/{slug}',
    summary: 'One job by its address: open with everything, closed with its title; a draft is 404.',
    auth: 'website',
    successStatus: 200,
    response: websiteJobResponseSchema,
  },
  {
    operationId: 'createWebsiteApplication',
    method: 'POST',
    path: '/api/v1/website/applications',
    summary:
      'Start a job application (an open job, or null for a general one); answers a two-hour grant.',
    auth: 'website',
    successStatus: 201,
    request: createApplicationRequestSchema,
    response: createApplicationResponseSchema,
    headers: [
      {
        name: IDEMPOTENCY_KEY_HEADER,
        required: false,
        description:
          'Optional UUID per form attempt. Retrying with the same site credential, key and answers returns the original application and grant until expiry.',
      },
    ],
  },
  {
    operationId: 'createWebsiteApplicationUpload',
    method: 'POST',
    path: '/api/v1/website/applications/{applicationId}/uploads/intents',
    summary: 'Authorise a direct-to-storage upload of the application’s CV or voice note.',
    auth: 'website',
    successStatus: 201,
    request: applicationUploadIntentRequestSchema,
    response: createUploadIntentResponseSchema,
    headers: [APPLICATION_GRANT],
  },
  {
    operationId: 'finalizeWebsiteApplicationUpload',
    method: 'POST',
    path: '/api/v1/website/applications/{applicationId}/uploads/{uploadId}/finalize',
    summary: 'Verify the uploaded CV or voice note by signature and checksum and attach it.',
    auth: 'website',
    successStatus: 200,
    request: finalizeUploadRequestSchema,
    response: finalizeUploadResponseSchema,
    headers: [APPLICATION_GRANT],
  },
  {
    operationId: 'submitWebsiteApplication',
    method: 'POST',
    path: '/api/v1/website/applications/{applicationId}/submit',
    summary:
      'Submit the application once its files are in; a repeat answers the same with `replayed`.',
    auth: 'website',
    successStatus: 200,
    response: submitApplicationResponseSchema,
    headers: [APPLICATION_GRANT],
  },

  // Website — customer documents
  {
    operationId: 'createWebsiteLeadIdentityUpload',
    method: 'POST',
    path: '/api/v1/website/leads/{leadId}/identity/uploads',
    summary:
      "Authorise the upload of a recent mobility lead's licence photo for the credit check (leads:write).",
    auth: 'website',
    successStatus: 201,
    request: createIdentityUploadRequestSchema,
    response: createUploadIntentResponseSchema,
  },
  {
    operationId: 'submitWebsiteLeadIdentity',
    method: 'POST',
    path: '/api/v1/website/leads/{leadId}/identity',
    summary:
      'Record the credit-check identity of a recent mobility lead: its verified licence photo, or a SIN, stored sealed (leads:write).',
    auth: 'website',
    successStatus: 201,
    request: submitLeadIdentityRequestSchema,
    response: submitLeadIdentityResponseSchema,
  },
  {
    operationId: 'createUploadIntent',
    method: 'POST',
    path: '/api/v1/website/uploads/intents',
    summary: 'Authorise a direct-to-storage document upload.',
    auth: 'website',
    successStatus: 201,
    request: createUploadIntentRequestSchema,
    response: createUploadIntentResponseSchema,
    headers: [DRAFT_GRANT],
  },
  {
    operationId: 'finalizeUpload',
    method: 'POST',
    path: '/api/v1/website/uploads/{uploadId}/finalize',
    summary: 'Verify and attach an uploaded document by signature and checksum.',
    auth: 'website',
    successStatus: 200,
    request: finalizeUploadRequestSchema,
    response: finalizeUploadResponseSchema,
    headers: [DRAFT_GRANT],
  },
  {
    operationId: 'createDownloadLink',
    method: 'POST',
    path: '/api/v1/website/files/{fileId}/download-link',
    summary: 'Issue a short-lived signed download URL after a permission check.',
    auth: 'website',
    successStatus: 200,
    response: createDownloadLinkResponseSchema,
    headers: [DRAFT_GRANT],
  },

  // Website — customer order tracking (the `tracking` scope)
  {
    operationId: 'requestTrackingCode',
    method: 'POST',
    path: '/api/v1/website/tracking/code',
    summary:
      'Email a six-digit tracking code; the answer is the same whether or not the email has orders.',
    auth: 'website',
    successStatus: 200,
    request: trackingCodeRequestSchema,
    response: trackingCodeResponseSchema,
  },
  {
    operationId: 'verifyTrackingCode',
    method: 'POST',
    path: '/api/v1/website/tracking/verify',
    summary: 'Trade a tracking code for a 30-minute grant bound to this site and email.',
    auth: 'website',
    successStatus: 200,
    request: trackingVerifyRequestSchema,
    response: trackingVerifyResponseSchema,
  },
  {
    operationId: 'redeemOrderLink',
    method: 'POST',
    path: '/api/v1/website/tracking/order-links/redeem',
    summary: 'Redeem a confirmation link for a 30-minute grant for one order.',
    auth: 'website',
    successStatus: 200,
    request: trackingOrderLinkRequestSchema,
    response: trackingOrderLinkResponseSchema,
    headers: [
      {
        ...CUSTOMER_GRANT,
        required: false,
        description: 'An existing full grant, kept if it already covers this order.',
      },
    ],
  },
  {
    operationId: 'requestTrackedOrderCode',
    method: 'POST',
    path: '/api/v1/website/tracking/orders/{reference}/code',
    summary: 'Send a verification code to the contact of the order covered by a link grant.',
    auth: 'customer',
    successStatus: 200,
    response: trackingCodeResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
  {
    operationId: 'verifyTrackedOrderCode',
    method: 'POST',
    path: '/api/v1/website/tracking/orders/{reference}/verify',
    summary: 'Verify an order contact’s code and return a full tracking grant.',
    auth: 'customer',
    successStatus: 200,
    request: trackingOrderVerifyRequestSchema,
    response: trackingOrderVerifyResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
  {
    operationId: 'listTrackedOrders',
    method: 'GET',
    path: '/api/v1/website/tracking/orders',
    summary: 'List the submitted orders covered by the tracking grant, newest first.',
    auth: 'customer',
    successStatus: 200,
    response: trackingOrdersResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
  {
    operationId: 'createTrackedOrderChange',
    method: 'POST',
    path: '/api/v1/website/tracking/orders/{reference}/changes',
    summary: "Ask for a change to one of the verified email's SIM orders, for staff to decide.",
    auth: 'customer',
    successStatus: 201,
    request: createTrackedChangeRequestSchema,
    response: trackedChangeResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
  {
    operationId: 'createTrackedOrderUpload',
    method: 'POST',
    path: '/api/v1/website/tracking/orders/{reference}/uploads/intents',
    summary: 'Authorise a passport or visa upload for the order’s pending change request.',
    auth: 'customer',
    successStatus: 201,
    request: trackingUploadIntentRequestSchema,
    response: createUploadIntentResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
  {
    operationId: 'finalizeTrackedOrderUpload',
    method: 'POST',
    path: '/api/v1/website/tracking/orders/{reference}/uploads/{uploadId}/finalize',
    summary:
      'Verify the uploaded document: the order’s first of its type becomes its document, any other joins the pending change request.',
    auth: 'customer',
    successStatus: 200,
    request: finalizeUploadRequestSchema,
    response: trackedUploadResponseSchema,
    headers: [CUSTOMER_GRANT],
  },
];
