import type { JobApplicationDetail, JobApplicationStage } from '@gt-sales/contracts';

/** Each application whose move is being saved, and the stage last picked for it. */
const moving = new Map<string, JobApplicationStage>();

/**
 * Saves a stage picked on the board or in the panel, one save at a time per
 * application. A save takes over a second and each one needs the version the
 * last one left, so a stage picked meanwhile is not refused: the running save
 * takes it next, and only the newest pick is sent.
 *
 * Resolves with the application as saved, or with nothing when a running save
 * has taken the pick over (it reports the result).
 */
export async function saveStage(
  application: { id: string; stage: JobApplicationStage; version: number },
  next: JobApplicationStage,
  save: (body: {
    stage: JobApplicationStage;
    version: number;
  }) => Promise<{ application: JobApplicationDetail }>,
): Promise<JobApplicationDetail | undefined> {
  const { id } = application;
  const running = moving.has(id);
  moving.set(id, next);
  if (running) return undefined;
  try {
    let saved: JobApplicationDetail | undefined;
    let { stage, version } = application;
    for (;;) {
      const wanted = moving.get(id);
      if (wanted === undefined || wanted === stage) return saved;
      saved = (await save({ stage: wanted, version })).application;
      ({ stage, version } = saved);
      // The backend settled on another stage than asked: do not ask for ever.
      if (stage !== wanted) return saved;
    }
  } finally {
    moving.delete(id);
  }
}
