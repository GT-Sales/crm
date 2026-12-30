import { defineConfig } from '@playwright/test';
import { basePlaywrightConfig } from '@gt-sales/config/playwright.base';

export default defineConfig({
  ...basePlaywrightConfig,
  testDir: './e2e',
  // The lead journeys need the backend harness and the e2e build; they run
  // from playwright.leads.config.ts (pnpm --filter admin test:e2e:leads).
  testIgnore: [
    'central-admin.spec.ts',
    'staff-profile.spec.ts',
    'lead-clicks.spec.ts',
    'leads.spec.ts',
    'ai-assistant.spec.ts',
    'ai-chat.spec.ts',
    'automation-builder.spec.ts',
    'connected-apps.spec.ts',
    // Last on purpose (zz-): its leads must not change the counts the others assert.
    'zz-ai-wide-cards.spec.ts',
    'zz-mail.spec.ts',
  ],
  workers: 1,
  use: {
    ...basePlaywrightConfig.use,
    baseURL: 'http://127.0.0.1:3100',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'mobile',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: 'pnpm exec next start --hostname 127.0.0.1 --port 3100',
    url: 'http://127.0.0.1:3100/login',
    reuseExistingServer: !process.env['CI'],
    timeout: 120_000,
  },
});
