import type {
  AnalyticsResponse,
  GetWorkspaceLeadResponse,
  JobApplicationResponse,
  LeadBoardResponse,
  LeadsSummaryResponse,
  ListAssignableMembersResponse,
  ListJobApplicationsResponse,
  ListJobPostingsResponse,
  ListPlansResponse,
  ListWorkspaceLeadsResponse,
  ListWorkspaceTasksResponse,
  PropertyModelResponse,
  WebAnalyticsResponse,
} from '@gt-sales/contracts';

import { KeptAnswers } from './kept-answers';

/** What each screen last showed (`KeptAnswers`), one store per kind of answer. */
export const keptMembers = new KeptAnswers<ListAssignableMembersResponse>();
export const keptPlans = new KeptAnswers<ListPlansResponse>();
export const keptPropertyModels = new KeptAnswers<PropertyModelResponse>();
export const keptLeadSummaries = new KeptAnswers<LeadsSummaryResponse>();
export const keptLeadLists = new KeptAnswers<ListWorkspaceLeadsResponse>();
export const keptLeadBoards = new KeptAnswers<LeadBoardResponse>();
export const keptLeads = new KeptAnswers<GetWorkspaceLeadResponse>();
export const keptTasks = new KeptAnswers<ListWorkspaceTasksResponse>();
export const keptAnalytics = new KeptAnswers<AnalyticsResponse>();
export const keptWebAnalytics = new KeptAnswers<WebAnalyticsResponse>();
export const keptJobs = new KeptAnswers<ListJobPostingsResponse>();
export const keptApplicationLists = new KeptAnswers<ListJobApplicationsResponse>();
export const keptApplications = new KeptAnswers<JobApplicationResponse>();

/** A key of everything an answer depends on; undefined until the site is known. */
export function keptKey(
  site: string | undefined,
  ...parts: readonly unknown[]
): string | undefined {
  return site === undefined ? undefined : JSON.stringify([site, ...parts]);
}
