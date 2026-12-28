import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobApplicationDetail, JobApplicationSummary, JobPosting } from '@gt-sales/contracts';

import { downloadNavigation } from '../../lib/file-links';
import { HiringPage } from './hiring-page';
import { slugify } from './job-editor';

const WORKSPACE = '10000000-0000-4000-8000-000000000001';
const JOB = '20000000-0000-4000-8000-000000000001';
const APP = '30000000-0000-4000-8000-000000000001';
const FILE = '40000000-0000-4000-8000-000000000001';
const STAMP = '2026-12-01T10:00:00.000Z';

const mocks = vi.hoisted(() => {
  class FakeBackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    FakeBackendError,
    roles: ['owner'],
    listJobPostings: vi.fn(),
    createJobPosting: vi.fn(),
    updateJobPosting: vi.fn(),
    listJobApplications: vi.fn(),
    getJobApplication: vi.fn(),
    readJobApplicationAhead: vi.fn(),
    updateJobApplicationStage: vi.fn(),
    addJobApplicationNote: vi.fn(),
    createJobApplicationFileLink: vi.fn(),
    eraseJobApplication: vi.fn(),
  };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

vi.mock('../../lib/api', () => ({
  listJobPostings: mocks.listJobPostings,
  createJobPosting: mocks.createJobPosting,
  updateJobPosting: mocks.updateJobPosting,
  listJobApplications: mocks.listJobApplications,
  getJobApplication: mocks.getJobApplication,
  readJobApplicationAhead: mocks.readJobApplicationAhead,
  updateJobApplicationStage: mocks.updateJobApplicationStage,
  addJobApplicationNote: mocks.addJobApplicationNote,
  createJobApplicationFileLink: mocks.createJobApplicationFileLink,
  eraseJobApplication: mocks.eraseJobApplication,
  BackendError: mocks.FakeBackendError,
}));

vi.mock('../staff-session-provider', () => ({
  useStaffSession: () => ({
    accessToken: 'staff-token',
    workspaces: [{ id: WORKSPACE, slug: 'getcanadasim', roles: mocks.roles }],
  }),
}));

const job: JobPosting & { applicationCount: number } = {
  id: JOB,
  title: 'Cold Callers (Canadian Project)',
  slug: 'cold-caller',
  summary: 'Sell Canadian SIM plans by phone.',
  intro: 'Are you a confident communicator?',
  keyDetails: [{ label: 'Salary', value: 'BDT 16,000–30,000' }],
  sections: [{ heading: 'Responsibilities', style: 'bullets', items: ['Make calls'] }],
  closing: '',
  voiceNote: 'required',
  voiceGuidelinesUrl: null,
  screeningQuestion: 'Can you work nights on-site?',
  employmentType: 'full_time',
  workMode: 'on_site',
  location: { locality: 'Aftab Nagar, Dhaka', region: 'Dhaka', country: 'BD' },
  salary: { min: 16000, max: 30000, currency: 'BDT', unit: 'month' },
  status: 'draft',
  position: 0,
  version: 1,
  openedAt: null,
  closedAt: null,
  createdAt: STAMP,
  updatedAt: STAMP,
  applicationCount: 1,
};

const summary: JobApplicationSummary = {
  id: APP,
  jobId: JOB,
  jobTitle: job.title,
  fullName: 'Rahim Uddin',
  email: 'rahim@example.com',
  phone: '+880 1712 345678',
  stage: 'new',
  flagged: true,
  hasVoiceNote: true,
  submittedAt: STAMP,
  version: 1,
};

const detail: JobApplicationDetail = {
  ...summary,
  answers: {
    availability: 'full_time',
    joinWhen: 'within_week',
    screeningAnswer: 'no',
    skills: 'Two years of telesales.',
    heardFrom: 'facebook',
  },
  screeningQuestion: 'Can you work nights on-site?',
  consentVersion: 'careers-2026-12',
  files: [],
  notes: [],
  alsoApplied: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.roles = ['owner'];
  mocks.listJobPostings.mockResolvedValue({ jobs: [job], requestId: 'r' });
  mocks.listJobApplications.mockResolvedValue({
    applications: [summary],
    nextCursor: null,
    requestId: 'r',
  });
  mocks.getJobApplication.mockResolvedValue({ application: detail, requestId: 'r' });
});

describe('HiringPage', () => {
  it('shows nothing of hiring to a member whose role does not work hiring', () => {
    mocks.roles = ['viewer'];
    render(<HiringPage workspaceSlug="getcanadasim" />);
    expect(screen.getByText("Your role can't see hiring")).toBeTruthy();
    expect(mocks.listJobApplications).not.toHaveBeenCalled();
    expect(mocks.listJobPostings).not.toHaveBeenCalled();
  });

  it('opens hiring for an agent', async () => {
    mocks.roles = ['leads'];
    render(<HiringPage workspaceSlug="getcanadasim" />);
    expect(await screen.findByRole('button', { name: 'Rahim Uddin' })).toBeTruthy();
    expect(screen.queryByText("Your role can't see hiring")).toBeNull();
  });

  it('lists applications with the "No" flag and opens one with its answers', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    const name = await screen.findByRole('button', { name: 'Rahim Uddin' });
    const row = name.closest('tr')!;
    expect(within(row).getByText('No')).toBeTruthy();
    expect(within(row).getByLabelText('Has a voice note')).toBeTruthy();

    fireEvent.click(within(row).getAllByText(job.title)[0]!);
    expect(screen.getByRole('link', { name: 'Open full page' }).getAttribute('href')).toBe(
      `/w/getcanadasim/hiring/applications/${APP}`,
    );
    expect(await screen.findByRole('heading', { name: summary.fullName })).toBeTruthy();
    expect(screen.getByRole('link', { name: summary.email }).getAttribute('href')).toBe(
      `mailto:${summary.email}`,
    );
    expect(await screen.findByText(detail.screeningQuestion!)).toBeTruthy();
    expect(screen.getByText('Two years of telesales.')).toBeTruthy();
    expect(mocks.getJobApplication).toHaveBeenCalledWith('staff-token', WORKSPACE, APP);
  });

  it('opens with the name and stage from its row while the rest is still on its way', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mocks.getJobApplication.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: summary.fullName }));
    expect(screen.getByRole('heading', { name: summary.fullName })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Two years of telesales.')).toBeNull();
    answer({ application: detail, requestId: 'r' });
    expect(await screen.findByText('Two years of telesales.')).toBeTruthy();
  });

  it('shows a picked stage and a new note at once, and puts them back when refused', async () => {
    let refuse: (error: unknown) => void = () => undefined;
    const held = () => new Promise((_resolve, reject) => (refuse = reject));
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: summary.fullName }));
    await screen.findByText('Two years of telesales.');
    const pressed = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed');

    mocks.updateJobApplicationStage.mockImplementation(held);
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted' }));
    expect(pressed('Shortlisted')).toBe('true');
    expect(pressed('New')).toBe('false');
    refuse(new mocks.FakeBackendError('internal_error'));
    await waitFor(() => expect(pressed('New')).toBe('true'));
    expect(screen.getByRole('alert')).toBeTruthy();

    mocks.addJobApplicationNote.mockImplementation(held);
    const box = screen.getByRole('textbox', { name: 'New note' });
    fireEvent.change(box, { target: { value: 'Call on Sunday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(screen.getByText('Call on Sunday').closest('li')).toBeTruthy();
    expect(screen.getByText('Saving…')).toBeTruthy();
    refuse(new mocks.FakeBackendError('internal_error'));
    await waitFor(() => expect(screen.getByDisplayValue('Call on Sunday')).toBeTruthy());
    expect(screen.queryByText('Saving…')).toBeNull();
  });

  it('asks before rejecting from the panel, and sends nothing on Cancel', async () => {
    mocks.updateJobApplicationStage.mockResolvedValue({
      application: { ...detail, stage: 'rejected', version: 2 },
      requestId: 'r',
    });
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: summary.fullName }));
    await screen.findByText('Two years of telesales.');

    fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    const asked = await screen.findByRole('dialog', { name: 'Reject Rahim Uddin?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Reject/ })).toBeNull());
    expect(mocks.updateJobApplicationStage).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    const again = await screen.findByRole('dialog', { name: 'Reject Rahim Uddin?' });
    fireEvent.click(within(again).getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(mocks.updateJobApplicationStage).toHaveBeenCalledWith('staff-token', WORKSPACE, APP, {
        stage: 'rejected',
        version: 1,
      }),
    );
    expect(mocks.updateJobApplicationStage).toHaveBeenCalledTimes(1);
  });

  it('asks before rejecting on the board, and rejects with the version saved meanwhile', async () => {
    let answer: (value: unknown) => void = () => undefined;
    mocks.updateJobApplicationStage.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    render(<HiringPage workspaceSlug="getcanadasim" />);
    await screen.findByRole('button', { name: summary.fullName });
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    const pick = async (value: string) =>
      fireEvent.change(await screen.findByRole('combobox', { name: 'Stage for Rahim Uddin' }), {
        target: { value },
      });

    await pick('rejected');
    const asked = await screen.findByRole('dialog', { name: 'Reject Rahim Uddin?' });
    fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Reject/ })).toBeNull());
    expect(mocks.updateJobApplicationStage).not.toHaveBeenCalled();

    await pick('shortlisted');
    await pick('rejected');
    const again = await screen.findByRole('dialog', { name: 'Reject Rahim Uddin?' });
    await act(async () =>
      answer({ application: { ...detail, stage: 'shortlisted', version: 2 }, requestId: 'r' }),
    );
    mocks.updateJobApplicationStage.mockResolvedValue({
      application: { ...detail, stage: 'rejected', version: 3 },
      requestId: 'r',
    });
    fireEvent.click(within(again).getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(mocks.updateJobApplicationStage).toHaveBeenLastCalledWith(
        'staff-token',
        WORKSPACE,
        APP,
        { stage: 'rejected', version: 2 },
      ),
    );
    expect(
      within(screen.getByRole('region', { name: 'Rejected' })).getByText('Rahim Uddin'),
    ).toBeTruthy();
  });

  it('never shows a late answer under the applicant opened after it', async () => {
    const people = ['Asha Ali', 'Bilal Bose', 'Chandra Das'].map((fullName, index) => ({
      ...summary,
      id: `30000000-0000-4000-8000-00000000001${index}`,
      fullName,
    }));
    mocks.listJobApplications.mockResolvedValue({
      applications: people,
      nextCursor: null,
      requestId: 'r',
    });
    const answers = new Map<string, () => void>();
    mocks.getJobApplication.mockImplementation(
      (_token: string, _workspace: string, id: string) =>
        new Promise((resolve) => {
          const person = people.find((row) => row.id === id)!;
          answers.set(id, () =>
            resolve({
              application: {
                ...detail,
                ...person,
                answers: { ...detail.answers, skills: `Skills of ${person.fullName}` },
              },
              requestId: 'r',
            }),
          );
        }),
    );
    render(<HiringPage workspaceSlug="getcanadasim" />);
    for (const person of people) {
      fireEvent.click(await screen.findByRole('button', { name: person.fullName }));
      expect(screen.getByRole('heading', { name: person.fullName })).toBeTruthy();
    }
    await waitFor(() => expect(answers.has(people[2]!.id)).toBe(true));

    // The last one opened answers first, the earlier ones after it.
    await act(async () => answers.get(people[2]!.id)?.());
    expect(await screen.findByText('Skills of Chandra Das')).toBeTruthy();
    await act(async () => {
      answers.get(people[1]!.id)?.();
      answers.get(people[0]!.id)?.();
    });
    expect(screen.getByRole('heading', { name: 'Chandra Das' })).toBeTruthy();
    expect(screen.getByText('Skills of Chandra Das')).toBeTruthy();
    expect(screen.queryByText('Skills of Asha Ali')).toBeNull();
    expect(screen.queryByText('Skills of Bilal Bose')).toBeNull();
  });

  it('puts a stage and a note back when the connection is lost', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: summary.fullName }));
    await screen.findByText('Two years of telesales.');

    mocks.updateJobApplicationStage.mockRejectedValue(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'New' }).getAttribute('aria-pressed')).toBe('true'),
    );
    expect(screen.getByRole('alert').textContent).not.toBe('');

    mocks.addJobApplicationNote.mockRejectedValue(new TypeError('Failed to fetch'));
    fireEvent.change(screen.getByRole('textbox', { name: 'New note' }), {
      target: { value: 'Call on Sunday' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.getByDisplayValue('Call on Sunday')).toBeTruthy());
    expect(screen.queryByText('Saving…')).toBeNull();
  });

  it.each(['application/pdf', 'image/jpeg'] as const)(
    'previews %s over the selected application',
    async (mediaType) => {
      const cv = { id: FILE, documentType: 'cv', mediaType, sizeBytes: 51200, uploadedAt: STAMP };
      const url = 'https://storage.example.com/signed-cv';
      const browserOpen = vi.spyOn(window, 'open');
      try {
        mocks.getJobApplication.mockResolvedValue({ application: { ...detail, files: [cv] } });
        mocks.createJobApplicationFileLink.mockResolvedValue({ url });
        render(<HiringPage workspaceSlug="getcanadasim" />);
        fireEvent.click(await screen.findByRole('button', { name: summary.fullName }));
        const trigger = await screen.findByRole('button', { name: 'Open' });
        expect(mocks.createJobApplicationFileLink).not.toHaveBeenCalled();
        fireEvent.click(trigger);

        const dialog = await screen.findByRole('dialog', { name: 'CV preview' });
        const document =
          mediaType === 'application/pdf'
            ? await within(dialog).findByTitle('CV document')
            : await within(dialog).findByRole('img', { name: 'CV document' });
        expect(document.getAttribute('src')).toBe(url);
        expect(mocks.createJobApplicationFileLink).toHaveBeenCalledWith(
          'staff-token',
          WORKSPACE,
          APP,
          FILE,
          'inline',
        );
        expect(browserOpen).not.toHaveBeenCalled();

        fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
        await waitFor(() =>
          expect(screen.queryByRole('dialog', { name: 'CV preview' })).toBeNull(),
        );
        expect(screen.getByRole('heading', { name: summary.fullName })).toBeTruthy();
      } finally {
        browserOpen.mockRestore();
      }
    },
  );

  it('offers an attachment download inside the preview for Word files', async () => {
    const cv = {
      id: FILE,
      documentType: 'cv',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 51200,
      uploadedAt: STAMP,
    };
    const url = 'https://storage.example.com/download-cv';
    const download = vi.spyOn(downloadNavigation, 'open').mockImplementation(() => {});
    try {
      mocks.getJobApplication.mockResolvedValue({ application: { ...detail, files: [cv] } });
      mocks.createJobApplicationFileLink.mockResolvedValue({ url });
      render(<HiringPage workspaceSlug="getcanadasim" applicationId={APP} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
      const dialog = await screen.findByRole('dialog', { name: 'CV preview' });
      expect(within(dialog).getByRole('status').textContent).toContain('Download it');
      expect(mocks.createJobApplicationFileLink).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
      await waitFor(() => expect(download).toHaveBeenCalledWith(url));
      expect(mocks.createJobApplicationFileLink).toHaveBeenCalledWith(
        'staff-token',
        WORKSPACE,
        APP,
        FILE,
        'attachment',
      );
    } finally {
      download.mockRestore();
    }
  });

  it('opens a standalone application for an owner only', async () => {
    mocks.roles = ['viewer'];
    const { rerender } = render(<HiringPage workspaceSlug="getcanadasim" applicationId={APP} />);
    expect(mocks.getJobApplication).not.toHaveBeenCalled();
    mocks.roles = ['owner'];
    rerender(<HiringPage workspaceSlug="getcanadasim" applicationId={APP} />);
    expect(await screen.findByRole('heading', { name: summary.fullName, level: 1 })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to applications' }).getAttribute('href')).toBe(
      '/w/getcanadasim/hiring',
    );
  });

  it('opens the applications for a job from its count', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Job posts' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Job posts' }));
    fireEvent.click(await screen.findByRole('button', { name: '1 application' }));
    await waitFor(() =>
      expect(mocks.listJobApplications).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
        job: JOB,
      }),
    );
  });

  it('filters by job, and moves a card between stages on the board', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    await screen.findByRole('button', { name: 'Rahim Uddin' });

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), {
      target: { value: 'general' },
    });
    await waitFor(() =>
      expect(mocks.listJobApplications).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
        job: 'general',
      }),
    );

    expect(screen.getByRole('button', { name: 'Filters, 1 applied' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filters' }), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filters, 1 applied' }));
    expect(screen.queryByRole('combobox', { name: 'Stage' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filters' }), { key: 'Escape' });
    mocks.updateJobApplicationStage.mockResolvedValue({
      application: { ...detail, stage: 'shortlisted', version: 2 },
      requestId: 'r',
    });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Stage for Rahim Uddin' }), {
      target: { value: 'shortlisted' },
    });
    // The card is in its new column before the save has answered.
    expect(
      within(screen.getByRole('region', { name: 'Shortlisted' })).getByText('Rahim Uddin'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(mocks.updateJobApplicationStage).toHaveBeenCalledWith('staff-token', WORKSPACE, APP, {
        stage: 'shortlisted',
        version: 1,
      }),
    );
    const column = await screen.findByRole('region', { name: 'Shortlisted' });
    await waitFor(() => expect(within(column).getByText('Rahim Uddin')).toBeTruthy());

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Job: General applications' }),
    );
    await waitFor(() =>
      expect(mocks.listJobApplications).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {}),
    );
  });

  it('resets the application filters from an empty result', async () => {
    mocks.listJobApplications.mockImplementation(async (_token, _site, query) => ({
      applications: query.job ? [] : [summary],
      nextCursor: null,
      requestId: 'r',
    }));
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Job' }), {
      target: { value: 'general' },
    });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filters' }), { key: 'Escape' });

    fireEvent.click(await screen.findByRole('button', { name: 'Reset filters' }));

    expect(await screen.findByRole('button', { name: summary.fullName })).toBeTruthy();
    expect(mocks.listJobApplications).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {});
  });

  it('drops a row that leaves the stage filter, and loads older pages', async () => {
    const OLDER = '30000000-0000-4000-8000-000000000002';
    mocks.listJobApplications.mockImplementation(
      async (_token: string, _workspace: string, query: { cursor?: string }) =>
        query.cursor
          ? {
              applications: [{ ...summary, id: OLDER, fullName: 'Karim Hasan' }],
              nextCursor: null,
              requestId: 'r',
            }
          : { applications: [summary], nextCursor: 'page-2', requestId: 'r' },
    );
    render(<HiringPage workspaceSlug="getcanadasim" />);
    await screen.findByRole('button', { name: 'Rahim Uddin' });
    fireEvent.click(screen.getByRole('button', { name: 'Load older applications' }));
    expect(await screen.findByRole('button', { name: 'Karim Hasan' })).toBeTruthy();
    expect(mocks.listJobApplications).toHaveBeenLastCalledWith('staff-token', WORKSPACE, {
      cursor: 'page-2',
    });
    expect(screen.queryByRole('button', { name: 'Load older applications' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Stage' }), {
      target: { value: 'new' },
    });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filters' }), { key: 'Escape' });
    await screen.findByRole('button', { name: 'Rahim Uddin' });
    fireEvent.click(screen.getByRole('button', { name: 'Rahim Uddin' }));
    mocks.updateJobApplicationStage.mockResolvedValue({
      application: { ...detail, stage: 'hired', version: 2 },
      requestId: 'r',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Hired' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rahim Uddin' })).toBeNull());
  });

  it('erases an application only after a second confirmation', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rahim Uddin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Erase application…' }));
    expect(mocks.eraseJobApplication).not.toHaveBeenCalled();
    mocks.eraseJobApplication.mockResolvedValue({ applicationId: APP, requestId: 'r' });
    fireEvent.click(screen.getByRole('button', { name: 'Erase permanently' }));
    await waitFor(() =>
      expect(mocks.eraseJobApplication).toHaveBeenCalledWith('staff-token', WORKSPACE, APP),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rahim Uddin' })).toBeNull());
  });

  it('opens a draft job with its version', async () => {
    render(<HiringPage workspaceSlug="getcanadasim" />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Job posts' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Job posts' }));
    expect(await screen.findByText('Cold Callers (Canadian Project)')).toBeTruthy();
    expect(screen.getByText('1 application')).toBeTruthy();

    mocks.updateJobPosting.mockResolvedValue({ job: { ...job, status: 'open' }, requestId: 'r' });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() =>
      expect(mocks.updateJobPosting).toHaveBeenCalledWith('staff-token', WORKSPACE, JOB, {
        status: 'open',
        version: 1,
      }),
    );
  });
});

describe('slugify', () => {
  it('turns a title into a web address', () => {
    expect(slugify('Cold Callers (Canadian Project)')).toBe('cold-callers-canadian-project');
    expect(slugify('  Café — Support Lead!  ')).toBe('cafe-support-lead');
  });
});
