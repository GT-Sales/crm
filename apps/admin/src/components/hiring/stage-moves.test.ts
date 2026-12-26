import { describe, expect, it, vi } from 'vitest';
import type { JobApplicationDetail, JobApplicationStage } from '@gt-sales/contracts';

import { saveStage } from './stage-moves';

const detail: JobApplicationDetail = {
  id: '30000000-0000-4000-8000-000000000001',
  jobId: null,
  jobTitle: 'Cold caller',
  fullName: 'Rahim Uddin',
  email: 'rahim@example.com',
  phone: '+880 1712 345678',
  stage: 'new',
  flagged: false,
  hasVoiceNote: false,
  submittedAt: '2026-12-01T10:00:00.000Z',
  version: 1,
  answers: {
    availability: null,
    joinWhen: 'within_week',
    screeningAnswer: null,
    skills: '',
    heardFrom: 'other',
  },
  screeningQuestion: null,
  consentVersion: 'careers-2026-12',
  files: [],
  notes: [],
  alsoApplied: [],
};

/** A backend that saves when told to, refusing a version it has moved past. */
function backend() {
  let version = 1;
  const waiting: (() => void)[] = [];
  const save = vi.fn(
    (body: { stage: JobApplicationStage; version: number }) =>
      new Promise<{ application: JobApplicationDetail }>((resolve, reject) => {
        waiting.push(() => {
          if (body.version !== version) return reject(new Error('version_conflict'));
          version += 1;
          resolve({ application: { ...detail, stage: body.stage, version } });
        });
      }),
  );
  return {
    save,
    async answer() {
      waiting.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe('saveStage', () => {
  it('saves the newest of several quick picks, each with the version before it', async () => {
    const { save, answer } = backend();
    const first = saveStage(detail, 'shortlisted', save);
    await expect(saveStage(detail, 'rejected', save)).resolves.toBeUndefined();
    await expect(saveStage(detail, 'hired', save)).resolves.toBeUndefined();
    await answer();
    await answer();
    await expect(first).resolves.toMatchObject({ stage: 'hired', version: 3 });
    // The pick in between was never sent: nobody was mailed a rejection.
    expect(save.mock.calls.map(([body]) => body)).toEqual([
      { stage: 'shortlisted', version: 1 },
      { stage: 'hired', version: 2 },
    ]);
  });

  it('lets the next pick start afresh after a refusal', async () => {
    const refused = vi.fn().mockRejectedValue(new Error('version_conflict'));
    await expect(saveStage(detail, 'hired', refused)).rejects.toThrow('version_conflict');
    const { save, answer } = backend();
    const again = saveStage(detail, 'hired', save);
    await answer();
    await expect(again).resolves.toMatchObject({ stage: 'hired' });
  });
});
