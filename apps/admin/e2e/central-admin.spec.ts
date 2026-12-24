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
    // On a phone the menu is a drawer, which a chosen page closes again.
    async function menu() {
      if (width < 768) await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
    }
    async function open(name: string) {
      await menu();
      await page
        .getByRole('navigation', { name: 'Central navigation' })
        .getByRole('link', { name, exact: true })
        .click();
    }
    const denied = page.getByText('Your account doesn’t have central admin access.');
    await grant(false);
    await page.goto('/central');
    await expect(denied).toBeVisible();
    try {
      await grant(true);
      // The entry is in the site menu at once, however slow the access check is.
      await page.route('**/api/v1/staff/central/session', () => {});
      await page.goto('/w/canadawide/dashboard');
      await menu();
      await page.getByRole('button', { name: 'Switch site' }).click();
      await expect(page.getByRole('menuitem', { name: 'Central admin' })).toBeVisible();
      await page.unroute('**/api/v1/staff/central/session');
      await page.getByRole('menuitem', { name: 'Central admin' }).click();
      await expect(page).toHaveURL(/\/central$/);
      await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Sites' })).toContainText('Get Canada Sim');
      await fits();
      await open('Sites');
      await expect(page).toHaveURL(/\/central\/sites$/);
      await page.getByRole('searchbox').fill('CanadaWide');
      await expect(page.getByRole('main')).toContainText('CanadaWide');
      await expect(page.getByRole('main')).not.toContainText('Get Canada Sim');
      await fits();
      await menu();
      await page.getByRole('button', { name: 'Switch site' }).click();
      await expect(page.getByRole('menuitem', { name: /CanadaWide/ })).toHaveAttribute(
        'href',
        '/w/canadawide/dashboard',
      );
      await expect(page.getByRole('menuitem', { name: /Get Canada Sim/ })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      if (width < 768) {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Sidebar' })).toHaveCount(0);
      }
      await open('People');
      await expect(page.getByRole('table', { name: 'Active people' })).toContainText('(you)');
      await fits();
      await page.getByRole('button', { name: 'Invite person' }).click();
      // One invite for two sites: one request, and one row to send again or cancel.
      const dialog = page.getByRole('dialog');
      const email = `team-${width}-${Date.now()}@example.test`;
      await dialog.getByLabel('Email').fill(email);
      await dialog.getByLabel('CanadaWide').check();
      await dialog.getByLabel('Get Canada Sim').check();
      await fits();
      await dialog.getByRole('button', { name: 'Send invite' }).click();
      await expect(dialog).toHaveCount(0);
      const invites = page.getByRole('region', { name: /^Invites not accepted yet/ });
      const row = invites.getByRole('listitem').filter({ hasText: email }).first();
      await expect(row).toContainText('CanadaWide');
      await expect(row).toContainText('Get Canada Sim');
      await expect(invites.getByText(email)).toHaveCount(1);
      await fits();
      await row.getByRole('button', { name: /^Send the invite/ }).click();
      await expect(page.getByText(`Invite sent to ${email}.`)).toBeVisible();
      await row.getByRole('button', { name: /^Cancel the invite/ }).click();
      await row.getByRole('button', { name: /^Confirm cancelling/ }).click();
      await expect(invites.getByText(email)).toHaveCount(0);
      await page.getByRole('link', { name: 'Staff activity' }).click();
      await expect(page).toHaveURL(/\/central\/staff\/activity$/);
      await expect(page.getByRole('combobox', { name: 'Filter by person' })).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'What to show' })).toBeVisible();
      await fits();
      await open('AI models');
      await expect(page.getByRole('main')).toContainText('CanadaWide');
      await fits();
      await open('Email');
      await expect(page.getByRole('table', { name: 'Email by site' })).toContainText('CanadaWide');
      await fits();
      await open('Plans');
      await expect(page.getByRole('heading', { name: /^\d+ plans?$/ })).toBeVisible();
      await fits();
      await open('Branding');
      await page.getByRole('button', { name: 'Edit branding, CanadaWide' }).click();
      await expect(page.getByRole('dialog')).toContainText('CanadaWide');
      await fits();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await open('Activity');
      await expect(page.getByRole('combobox', { name: 'Kind of activity' })).toBeVisible();
      await fits();
      await open('AI usage');
      await expect(page.getByRole('table', { name: 'AI usage by site' })).toContainText(
        'CanadaWide',
      );
      await fits();
      await open('Background jobs');
      await expect(page.getByRole('heading', { name: /jobs? needs? attention$/ })).toBeVisible();
      await fits();
      await open('Sales');
      await expect(page.getByRole('table', { name: 'Sales by site' })).toContainText('CanadaWide');
      await fits();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV' }).click();
      expect((await download).suggestedFilename()).toMatch(/\.csv$/);
      await open('Report defaults');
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
