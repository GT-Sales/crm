import { configDefaults, defineConfig } from 'vitest/config';
import { baseTestConfig } from '@gt-sales/config/vitest.base';

// Suites that use the real test database. Several share site ids, so two of
// them side by side delete each other's rows. They run one file at a time,
// after every other project, like packages/db.
const databaseSuites = ['tests/**/*.integration.test.ts', 'tests/isolation.spec.ts'];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...baseTestConfig,
          name: 'backend',
          environment: 'node',
          exclude: [...configDefaults.exclude, ...databaseSuites],
        },
      },
      {
        test: {
          ...baseTestConfig,
          name: 'backend-db',
          environment: 'node',
          include: databaseSuites,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
