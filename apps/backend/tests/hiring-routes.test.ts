import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiErrorResponseSchema,
  createApplicationResponseSchema,
  listWebsiteJobsResponseSchema,
  type CreateApplicationRequest,
  type WebsiteJob,
} from '@gt-sales/contracts';
import type { WebsiteCredentialResolution } from '@gt-sales/db';

import { createApp } from '../src/app.js';
import type { DocumentService } from '../src/documents/service.js';
import type { HiringStore } from '../src/hiring/store.js';
import type { LeadStore } from '../src/leads/store.js';
import type { StaffAccessSnapshot } from '../src/staff/authorization.js';
import type { StaffStore } from '../src/staff/store.js';
import { generateServiceSecret } from '../src/website/credential.js';

const WORKSPACE = '10000000-0000-4000-8000-000000000f71';
const CREDENTIAL = '80000000-0000-4000-8000-000000000f71';
const ACTOR = '20000000-0000-4000-8000-000000000f71';
const MEMBERSHIP = '30000000-0000-4000-8000-000000000f71';
const JOB = '70000000-0000-4000-8000-000000000f71';
const APPLICATION = '60000000-0000-4000-8000-000000000f71';
const FILE = '50000000-0000-4000-8000-000000000f71';
const GRANT = `gtag_${'A'.repeat(43)}`;

const { secret: SECRET, secretHash: SECRET_HASH } = generateServiceSecret();

const job: WebsiteJob = {
  id: JOB,
  title: 'Cold Callers (Canadian Project)',
  slug: 'cold-caller',
  summary: '',
  intro: '',
  keyDetails: [],
  sections: [],
  closing: '',
  voiceNote: 'required',
  voiceGuidelinesUrl: null,
  screeningQuestion: 'Night shift OK?',
  employmentType: 'full_time',
  workMode: 'on_site',
  location: { locality: 'Aftab Nagar, Dhaka', region: '', country: 'BD' },
  salary: null,
  openedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const unused = () => {
  throw new Error('unused');
};
const unusedLeadStore: LeadStore = {
  readLead: async () => ({ status: 'grant_invalid' }),
  createLead: unused,
  updateLead: unused,
  listLeads: unused,
};

function fakeHiring() {
  return {
    listOpenJobs: vi.fn<HiringStore['listOpenJobs']>(async () => [job]),
    jobBySlug: vi.fn<HiringStore['jobBySlug']>(async (_ctx, slug) =>
      slug === 'cold-caller' ? { status: 'open', job } : undefined,
    ),
    createApplication: vi.fn<HiringStore['createApplication']>(async () => ({
      kind: 'created',
      id: APPLICATION,
      grant: GRANT,
      voiceNote: 'required',
      expiresAt: new Date('2026-12-09T12:00:00.000Z'),
    })),
    verifyGrant: vi.fn<HiringStore['verifyGrant']>(async (_ctx, token) =>
      token === GRANT ? { id: APPLICATION, status: 'draft', voiceNote: 'required' } : undefined,
    ),
    submitApplication: vi.fn<HiringStore['submitApplication']>(async () => ({
      kind: 'incomplete',
      missing: ['voice_note'],
    })),
    listJobs: vi.fn<HiringStore['listJobs']>(async () => []),
    getJob: vi.fn<HiringStore['getJob']>(async () => undefined),
    createJob: vi.fn<HiringStore['createJob']>(async () => ({ kind: 'limit_reached' })),
    updateJob: vi.fn<HiringStore['updateJob']>(async () => ({ kind: 'not_found' })),
    listApplications: vi.fn<HiringStore['listApplications']>(async () => ({
      applications: [],
      nextCursor: null,
    })),
    getApplication: vi.fn<HiringStore['getApplication']>(async () => undefined),
    updateStage: vi.fn<HiringStore['updateStage']>(async () => ({ kind: 'not_found' })),
    addNote: vi.fn<HiringStore['addNote']>(async () => undefined),
    deleteApplication: vi.fn<HiringStore['deleteApplication']>(async () => false),
    eraseAbandonedDrafts: vi.fn<HiringStore['eraseAbandonedDrafts']>(async () => ({
      erased: 0,
      more: false,
      oldestRemainingAt: null,
    })),
  } satisfies HiringStore;
}

let server: Server;
let baseUrl: string;
let scopes: WebsiteCredentialResolution['scopes'];
let hiring: ReturnType<typeof fakeHiring>;
let access: StaffAccessSnapshot;
let documents: {
  createIntent: ReturnType<typeof vi.fn<DocumentService['createIntent']>>;
  finalize: ReturnType<typeof vi.fn<DocumentService['finalize']>>;
  issueDownload: ReturnType<typeof vi.fn<DocumentService['issueDownload']>>;
};

beforeEach(async () => {
  scopes = ['leads:write', 'uploads:customer'];
  hiring = fakeHiring();
  access = { membershipId: MEMBERSHIP, status: 'active', roles: ['owner'], permissions: [] };
  documents = {
    createIntent: vi.fn<DocumentService['createIntent']>(async () => ({
      status: 'created',
      uploadId: FILE,
      url: 'memory://put',
      headers: {},
      expiresAt: new Date(Date.now() + 300_000),
    })),
    finalize: vi.fn<DocumentService['finalize']>(async () => ({ status: 'not_found' })),
    issueDownload: vi.fn<DocumentService['issueDownload']>(async () => ({
      status: 'issued',
      url: 'memory://signed',
      expiresAt: new Date(Date.now() + 120_000),
    })),
  };
  const staffStore: StaffStore = {
    bootstrapStaff: async () => [],
    loadStaffAccess: async (actorId, workspaceId) =>
      actorId === ACTOR && workspaceId === WORKSPACE ? access : undefined,
    inviteStaff: unused,
    revokeStaff: async () => 'not_found',
    listAssignableMembers: async () => [],
    setDisplayName: async () => 0,
  };
  server = createApp({
    staff: {
      sessionVerifier: {
        verify: async (token: string) =>
          token === 'token' ? { actorId: ACTOR, verifiedEmail: 'owner@example.test' } : undefined,
      },
      store: staffStore,
      credentialStore: {
        createCredential: unused,
        listCredentials: async () => [],
        revokeCredential: async () => ({ status: 'not_found' }),
      },
      leadStore: unusedLeadStore,
      hiringStore: hiring,
      documentService: { review: unused, issueDownload: documents.issueDownload },
    },
    website: {
      auth: {
        resolveCredential: async (hash) =>
          hash === SECRET_HASH
            ? { credentialId: CREDENTIAL, workspaceId: WORKSPACE, scopes, revoked: false }
            : undefined,
        rateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
        botCheck: async () => true,
      },
      leads: { store: unusedLeadStore },
      hiring: { store: hiring },
      documents: {
        service: {
          createIntent: documents.createIntent,
          finalize: documents.finalize,
          issueDownload: unused,
          copyAvailableToBucket: unused,
          removeBucketCopy: unused,
        },
        grants: { verifyLead: async () => undefined },
      },
    },
  }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function site(path: string, init: { method?: string; body?: unknown; grant?: string } = {}) {
  return fetch(`${baseUrl}/api/v1/website${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${SECRET}`,
      'content-type': 'application/json',
      ...(init.grant ? { 'x-application-grant': init.grant } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

function staff(path: string, init: { method?: string; body?: unknown } = {}) {
  return fetch(`${baseUrl}/api/v1/staff/workspaces/${WORKSPACE}/hiring${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

async function codeOf(response: Response) {
  return apiErrorResponseSchema.parse(await response.json()).error.code;
}

const application: CreateApplicationRequest = {
  jobId: JOB,
  contact: { fullName: 'Rafi Ahmed', email: 'rafi@example.test', phone: '+880 1712 345678' },
  answers: {
    availability: 'full_time',
    joinWhen: 'within_week',
    screeningAnswer: 'yes',
    skills: '',
    heardFrom: 'facebook',
  },
  consentVersion: 'careers-2026-12',
  screeningQuestion: 'Do you understand this is an on-site night shift?',
};

describe('website careers routes', () => {
  it('lists open jobs and finds one by slug, with no-store', async () => {
    const list = await site('/jobs');
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    expect(listWebsiteJobsResponseSchema.parse(await list.json()).jobs).toEqual([job]);
    expect((await site('/jobs/cold-caller')).status).toBe(200);
    const missing = await site('/jobs/nope');
    expect(missing.status).toBe(404);
    expect(await codeOf(missing)).toBe('job_posting_not_found');
    expect((await site('/jobs/Not_A_Slug')).status).toBe(404);
  });

  it('starts an application and returns its grant; a bad body never reaches the store', async () => {
    const response = await site('/applications', { method: 'POST', body: application });
    expect(response.status).toBe(201);
    expect(createApplicationResponseSchema.parse(await response.json())).toMatchObject({
      application: { id: APPLICATION },
      grant: GRANT,
      voiceNote: 'required',
    });
    const bad = await site('/applications', {
      method: 'POST',
      body: { ...application, contact: { ...application.contact, email: 'nope' } },
    });
    expect(bad.status).toBe(400);
    expect(hiring.createApplication).toHaveBeenCalledTimes(1);
  });

  it('uploads and submits only with the grant of that same application', async () => {
    const intent = { documentType: 'cv', contentType: 'application/pdf', sizeBytes: 1000 };
    const path = `/applications/${APPLICATION}/uploads/intents`;
    expect((await site(path, { method: 'POST', body: intent })).status).toBe(401);
    expect(
      (await site(path, { method: 'POST', body: intent, grant: `gtag_${'B'.repeat(43)}` })).status,
    ).toBe(401);
    const other = `/applications/${JOB}/uploads/intents`;
    expect((await site(other, { method: 'POST', body: intent, grant: GRANT })).status).toBe(401);
    expect(documents.createIntent).not.toHaveBeenCalled();

    const created = await site(path, { method: 'POST', body: intent, grant: GRANT });
    expect(created.status).toBe(201);
    expect(documents.createIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        recordType: 'job_application',
        recordId: APPLICATION,
        documentType: 'cv',
      }),
    );

    await site(`/applications/${APPLICATION}/uploads/${FILE}/finalize`, {
      method: 'POST',
      body: { checksumSha256: 'a'.repeat(64) },
      grant: GRANT,
    });
    expect(documents.finalize).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: FILE, ownedApplicationId: APPLICATION }),
    );

    const submit = await site(`/applications/${APPLICATION}/submit`, {
      method: 'POST',
      body: {},
      grant: GRANT,
    });
    expect(submit.status).toBe(409);
    expect(await codeOf(submit)).toBe('application_incomplete');
  });

  it('names the current question when the job changed it under an open form', async () => {
    hiring.createApplication.mockResolvedValueOnce({
      kind: 'screening_question_changed',
      question: 'Can you start on Sunday?',
    });
    const response = await site('/applications', { method: 'POST', body: application });
    expect(response.status).toBe(409);
    const body = apiErrorResponseSchema.parse(await response.json());
    expect(body.error.code).toBe('screening_question_changed');
    expect(body.error.details).toMatchObject({ question: 'Can you start on Sunday?' });
  });

  it('refuses a file finalized after submit, and says whether the receipt mail was queued', async () => {
    documents.finalize.mockResolvedValueOnce({ status: 'parent_closed' });
    const late = await site(`/applications/${APPLICATION}/uploads/${FILE}/finalize`, {
      method: 'POST',
      body: { checksumSha256: 'a'.repeat(64) },
      grant: GRANT,
    });
    expect(late.status).toBe(409);
    expect(await codeOf(late)).toBe('application_submitted');

    hiring.submitApplication.mockResolvedValueOnce({
      kind: 'submitted',
      id: APPLICATION,
      submittedAt: new Date(),
      replayed: true,
      emailQueued: false,
    });
    const submit = await site(`/applications/${APPLICATION}/submit`, {
      method: 'POST',
      body: {},
      grant: GRANT,
    });
    expect(submit.status).toBe(200);
    expect(await submit.json()).toMatchObject({ replayed: true, confirmationEmail: 'not_sent' });
  });

  it('needs the key scopes it uses', async () => {
    scopes = ['uploads:customer'];
    expect((await site('/jobs')).status).toBe(403);
    scopes = ['leads:write'];
    const intent = await site(`/applications/${APPLICATION}/uploads/intents`, {
      method: 'POST',
      body: { documentType: 'cv', contentType: 'application/pdf', sizeBytes: 1000 },
      grant: GRANT,
    });
    expect(intent.status).toBe(403);
  });

  it('answers hiring_unavailable while the migration is missing', async () => {
    hiring.listOpenJobs.mockRejectedValueOnce(
      Object.assign(new Error('relation does not exist'), { code: '42P01' }),
    );
    const response = await site('/jobs');
    expect(response.status).toBe(503);
    expect(await codeOf(response)).toBe('hiring_unavailable');
  });
});

describe('staff hiring routes', () => {
  it('are the owner only: every other role is refused before the store', async () => {
    for (const role of ['leads', 'orders', 'finance', 'viewer'] as const) {
      access = { membershipId: MEMBERSHIP, status: 'active', roles: [role], permissions: [] };
      expect((await staff('/applications')).status).toBe(403);
      expect((await staff('/jobs')).status).toBe(403);
    }
    expect(hiring.listApplications).not.toHaveBeenCalled();
    expect(hiring.listJobs).not.toHaveBeenCalled();
    access = { membershipId: MEMBERSHIP, status: 'active', roles: ['owner'], permissions: [] };
    expect((await staff('/applications?stage=new&flagged=true')).status).toBe(200);
    expect(hiring.listApplications).toHaveBeenCalledWith(expect.anything(), {
      stage: 'new',
      flagged: 'true',
    });
  });

  it('opens a file only for a submitted application, through its own id', async () => {
    const link = `/applications/${APPLICATION}/files/${FILE}/link`;
    expect((await staff(link, { method: 'POST' })).status).toBe(404);
    expect(documents.issueDownload).not.toHaveBeenCalled();
    hiring.getApplication.mockResolvedValueOnce({
      id: APPLICATION,
      jobId: JOB,
      jobTitle: job.title,
      fullName: 'Rafi Ahmed',
      email: 'rafi@example.test',
      phone: '+880',
      stage: 'new',
      flagged: false,
      hasVoiceNote: false,
      submittedAt: '2026-12-09T00:00:00.000Z',
      version: 1,
      answers: application.answers,
      screeningQuestion: null,
      consentVersion: 'v',
      files: [],
      notes: [],
      alsoApplied: [],
    });
    const response = await staff(`${link}?disposition=inline`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(documents.issueDownload).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId: FILE,
        jobApplicationId: APPLICATION,
        disposition: 'inline',
      }),
    );
  });

  it('pages the list by cursor and erases an application on request', async () => {
    hiring.listApplications.mockResolvedValueOnce('bad_cursor');
    expect((await staff('/applications?cursor=forged')).status).toBe(400);
    expect(hiring.listApplications).toHaveBeenLastCalledWith(expect.anything(), {
      cursor: 'forged',
    });

    expect((await staff(`/applications/${APPLICATION}`, { method: 'DELETE' })).status).toBe(404);
    hiring.deleteApplication.mockResolvedValueOnce(true);
    const erased = await staff(`/applications/${APPLICATION}`, { method: 'DELETE' });
    expect(erased.status).toBe(200);
    expect(await erased.json()).toMatchObject({ applicationId: APPLICATION });
    access = { membershipId: MEMBERSHIP, status: 'active', roles: ['leads'], permissions: [] };
    expect((await staff(`/applications/${APPLICATION}`, { method: 'DELETE' })).status).toBe(403);
    expect(hiring.deleteApplication).toHaveBeenCalledTimes(2);
  });

  it('validates a job post before the store', async () => {
    const response = await staff('/jobs', { method: 'POST', body: { title: 'x' } });
    expect(response.status).toBe(400);
    expect(hiring.createJob).not.toHaveBeenCalled();
  });
});
