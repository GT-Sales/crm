import type { UserWorkspaceConfig } from 'vitest/config';

/**
 * Shared per-project Vitest defaults. `passWithNoTests` (needed because
 * several packages have no test files yet) is a root-only option in Vitest
 * 5 — set once in the repo-root vitest.config.ts instead of here.
 */
export const baseTestConfig = {
  restoreMocks: true,
  clearMocks: true,
  // In CI, use every core. Vitest's default leaves one idle, which on a 2-core
  // runner means one test file at a time. Set here and not with
  // VITEST_MAX_WORKERS, which would also overrule the projects that must run
  // one file at a time (packages/db, backend-db).
  ...(process.env['CI'] ? { maxWorkers: '100%' } : {}),
} satisfies UserWorkspaceConfig['test'];
