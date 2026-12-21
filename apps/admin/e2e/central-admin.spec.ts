import { expect, test } from '@playwright/test';

for (const width of [1440, 390]) {
  test(`central access follows the live grant at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    async function grant(enabled: boolean) {
      const response = await request.post('http://127.0.0.1:4100/__e2e/central-grant', {
        data: { enabled },
      });
      expect(response.status()).toBe(204);
    }
    async function fits() {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    const denied = page.getByText('Your account doesn’t have central admin access.');
    await grant(false);
    await page.goto('/central');
    await expect(denied).toBeVisible();
    try {
      await grant(true);
      await page.reload();
      await page.getByRole('searchbox').fill('CanadaWide');
      await expect(page.getByRole('main')).toContainText('CanadaWide');
      await expect(page.getByRole('main')).not.toContainText('Get Canada Sim');
      await fits();
      await page.getByRole('button', { name: 'Switch site' }).click();
      await expect(page.getByRole('menuitem', { name: /CanadaWide/ })).toHaveAttribute(
        'href',
        '/w/canadawide/dashboard',
      );
      await expect(page.getByRole('menuitem', { name: /Get Canada Sim/ })).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('link', { name: 'Staff' }).click();
      await expect(page.getByRole('region', { name: 'Active staff' })).toContainText('(you)');
      await fits();
      await page.getByRole('textbox', { name: 'Staff email' }).fill('owner@example.test');
      await page.getByRole('button', { name: 'Find staff' }).click();
      await expect(page.getByRole('heading', { name: 'CanadaWide' })).toBeVisible();
      await fits();
      await page.getByRole('link', { name: 'AI models' }).click();
      await expect(page.getByRole('main')).toContainText('CanadaWide');
      await fits();
      await page.getByRole('link', { name: 'Sales' }).click();
      await expect(page.getByRole('table', { name: 'Sales by site' })).toContainText('CanadaWide');
      await fits();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV' }).click();
      expect((await download).suggestedFilename()).toMatch(/\.csv$/);
      await page.getByRole('link', { name: 'Settings' }).click();
      const settings = page.getByRole('heading', { name: 'Shared report defaults' });
      await expect(settings).toBeVisible();
      await fits();
      await grant(false);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(denied).toBeVisible();
      await expect(settings).toHaveCount(0);
      await page.getByRole('link', { name: 'Return to your site' }).click();
      await expect(page).toHaveURL(/\/w\//);
    } finally {
      await grant(false);
    }
  });
}
