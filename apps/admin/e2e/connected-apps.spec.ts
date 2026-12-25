import { expect, test } from '@playwright/test';

/**
 * Connecting an app on Settings, Integrations, and that app then reading leads
 * with its key, against the real backend (playwright.leads.config.ts). It takes
 * away what it made, so no other journey sees it.
 */
test('an app is connected, chooses what it hears, and works with its own key', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/w/getcanadasim/settings/integrations');
  const section = page.getByRole('region', { name: 'Connected apps' });
  await section.getByRole('button', { name: 'Connect an app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Another app or API/ }).click();
  await dialog.getByLabel('Name').fill('n8n');
  await dialog.getByLabel('Web address').fill('https://hooks.example.com/webhook/crm');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();

  for (const name of ['A status changes', 'A customer replies']) {
    await section.getByRole('checkbox', { name }).click();
    await expect(section.getByRole('checkbox', { name })).toBeChecked();
    await expect(section.getByRole('checkbox', { name })).toBeEnabled();
  }

  await section.getByRole('button', { name: 'Make a key' }).click();
  await dialog.getByLabel('Name').fill('n8n');
  await dialog.getByRole('checkbox', { name: 'Send emails' }).click();
  await page.screenshot({ path: testInfo.outputPath('make-a-key.png') });
  await dialog.getByRole('button', { name: 'Make the key' }).click();
  const secret = (await dialog.locator('code').textContent()) ?? '';
  expect(secret).toMatch(/^gtak_/);
  await dialog.getByRole('button', { name: 'I saved it' }).click();

  const call = (path: string) =>
    request.get(`http://127.0.0.1:4100/api/v1/apps${path}`, {
      headers: { authorization: `Bearer ${secret}` },
    });
  const options = await call('/options');
  expect(options.status()).toBe(200);
  expect(await options.json()).toMatchObject({ permissions: ['leads:read', 'emails:send'] });
  expect((await call('/leads?limit=1')).status()).toBe(200);

  await page.reload();
  await expect(section.getByRole('checkbox', { name: 'A status changes' })).toBeChecked();
  await expect(section.getByText(/^Last used/)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('connected-apps.png') });
  await page.setViewportSize({ width: 375, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('connected-apps-phone.png') });

  await section.getByRole('button', { name: 'Remove the key n8n' }).click();
  await dialog.getByRole('button', { name: 'Remove the key' }).click();
  await expect(section.getByText('No app has a key yet.')).toBeVisible();
  expect((await call('/options')).status()).toBe(401);
  await section.getByRole('button', { name: 'Edit or test n8n' }).click();
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(section.getByText('No app is connected yet.')).toBeVisible();
});
