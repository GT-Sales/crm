import { expect, test } from '@playwright/test';

for (const width of [1440, 390]) {
  test(`asks for a missing photo before any page at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const photo = async (present: boolean) => {
      const response = await request.post('http://127.0.0.1:4100/__e2e/owner-photo', {
        data: { present },
      });
      expect(response.status()).toBe(204);
    };
    await photo(false);
    try {
      await page.goto('/w/canadawide/dashboard');
      await expect(page.getByRole('heading', { name: 'Add your name and photo' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Site navigation' })).toHaveCount(0);
      await expect(page.getByLabel('Your name', { exact: true })).toHaveValue('Takib');
      await page.getByRole('button', { name: 'Save and continue' }).click();
      await expect(page.getByText('Add your photo to continue.')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.getByLabel('Your photo').setInputFiles('src/app/icon.png');
      await expect(page.getByRole('button', { name: 'Change photo' })).toBeVisible();
      await page.getByRole('button', { name: 'Save and continue' }).click();
      await expect(page).toHaveURL(/\/w\/canadawide\/dashboard$/);
      await expect(page.getByRole('heading', { name: 'Add your name and photo' })).toHaveCount(0);
      await page.reload();
      await expect(page.locator('#main-content')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Add your name and photo' })).toHaveCount(0);
      if (width >= 768)
        await expect(page.locator('.crm-sidebar img[src^="data:image/jpeg"]')).toBeVisible();
    } finally {
      await photo(true);
    }
  });
}
