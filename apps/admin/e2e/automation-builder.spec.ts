import { expect, test } from '@playwright/test';

/**
 * The automation builder's layout in a real browser against the real backend
 * (see playwright.leads.config.ts), on the seeded custom flow "Verified
 * follow-up". It sets the flow's switch to a known state itself and leaves the
 * flow off, as the harness seeds it, so it depends on no other journey. It
 * lives outside the serial lead journeys (leads.spec.ts) so a retry reruns this
 * test alone, not journeys whose seeded data the first pass already changed.
 */
test('automation builder explains setup and paths visually', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/w/getcanadasim/automations');
  await page.getByRole('link', { name: 'Verified follow-up', exact: true }).click();
  const canvas = page.getByRole('region', { name: 'Automation flow canvas' });
  await expect(canvas).toBeVisible();
  const flowSwitch = page.getByRole('switch', { name: 'Verified follow-up', exact: true });
  if ((await flowSwitch.getAttribute('aria-checked')) !== 'true') {
    await flowSwitch.click();
    await expect(flowSwitch).toHaveAttribute('aria-checked', 'true');
  }
  await expect(flowSwitch).not.toHaveAttribute('aria-disabled', 'true');
  await flowSwitch.click();
  await expect(flowSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(flowSwitch).not.toHaveAttribute('aria-disabled', 'true');
  await canvas.getByRole('button', { name: /^If\/else:/ }).click();
  await expect(page.getByRole('navigation', { name: 'Flow setup' })).toBeVisible();
  await expect(canvas.getByText('Yes · matches', { exact: true })).toBeVisible();
  await expect(canvas.getByText('No · otherwise', { exact: true })).toBeVisible();
  await expect(canvas.getByText('End of path', { exact: true })).toHaveCount(2);
  await expect
    .poll(() =>
      canvas
        .locator('.automation-node-card')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
    )
    .toBe('automation-card-enter');
  await page.getByRole('button', { name: 'Focus selected', exact: true }).click();
  await expect
    .poll(async () => {
      const area = await canvas.boundingBox();
      const selected = await canvas.locator('.automation-node-selected').boundingBox();
      return (
        area !== null &&
        selected !== null &&
        selected.x >= area.x &&
        selected.y >= area.y &&
        selected.x + selected.width <= area.x + area.width &&
        selected.y + selected.height <= area.y + area.height
      );
    })
    .toBe(true);
  await page.getByRole('button', { name: 'Fit flow', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'If/else', exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Fit flow', exact: true }).click();
  await expect
    .poll(() =>
      canvas
        .locator('.automation-node-card')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
    )
    .toBe('none');
  await expect
    .poll(async () => {
      const area = await canvas.boundingBox();
      const bounds = await canvas.locator('.react-flow__node').evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom };
        }),
      );
      return (
        area !== null &&
        bounds.every(
          (rect) =>
            rect.x >= area.x &&
            rect.y >= area.y &&
            rect.right <= area.x + area.width &&
            rect.bottom <= area.y + area.height,
        )
      );
    })
    .toBe(true);
  await page.screenshot({ path: testInfo.outputPath('automation-desktop.png'), fullPage: true });
  await testInfo.attach('automation-layout', {
    body: JSON.stringify({
      width: 1440,
      height: await page.evaluate(() => document.documentElement.scrollHeight),
      setup: await page.getByRole('navigation', { name: 'Flow setup' }).boundingBox(),
      status: await flowSwitch.boundingBox(),
      endings: await canvas.locator('.react-flow__node-end').evaluateAll((elements) => {
        const rects = elements.map((el) => el.getBoundingClientRect());
        const x = Math.min(...rects.map((rect) => rect.x));
        const y = Math.min(...rects.map((rect) => rect.y));
        return {
          x,
          y: y + window.scrollY,
          width: Math.max(...rects.map((rect) => rect.right)) - x,
          height: Math.max(...rects.map((rect) => rect.bottom)) - y,
        };
      }),
    }),
    contentType: 'application/json',
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await expect(page.getByRole('button', { name: 'List view', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('navigation', { name: 'Flow setup' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('automation-phone.png'), fullPage: true });
});

test('a status change draft round-trips, previews safely and can be found by trigger', async ({
  page,
}) => {
  await page.goto('/w/getcanadasim/automations');
  await page.getByRole('button', { name: 'New flow' }).click();
  const dialog = page.getByRole('dialog', { name: 'New flow' });
  await dialog.getByLabel('Name').fill('Status change preview');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/automations\/flow_[a-z0-9_]+$/i);
  const createdFlow = page.url();
  try {
    await page.getByLabel('Jump to step').selectOption('trigger');
    const panel = page.getByRole('complementary', { name: 'Trigger' });
    await panel.getByLabel('When', { exact: true }).selectOption('status_change');
    await panel.getByLabel('Lead type', { exact: true }).selectOption('sim_order');
    await panel.getByLabel('From status').selectOption('pending');
    await expect(panel.getByLabel('To status').locator('option[value="delivered"]')).toHaveCount(0);
    await panel.getByLabel('To status').selectOption('on_hold');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(panel.getByLabel('To status')).toHaveValue('any');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(panel.getByLabel('To status')).toHaveValue('on_hold');
    await page.getByRole('button', { name: 'Add first step' }).click();
    await page.getByRole('menuitem', { name: 'Send email' }).click();
    await page.getByLabel('Email template').selectOption('information_needed');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Test run' }).click();
    const testDialog = page.getByRole('dialog');
    await expect(testDialog.getByLabel('Sample status change')).toContainText('Pending → On hold');
    await expect(testDialog.getByRole('checkbox')).not.toBeChecked();
    await testDialog.getByRole('button', { name: 'Run test' }).click();
    await expect(testDialog.getByText('Email simulated · no delivery')).toBeVisible();
    await testDialog.getByRole('button', { name: 'Close', exact: true }).first().click();
    await page.getByRole('button', { name: 'Activate', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByText('Active, version 1')).toBeVisible();
    await page.getByRole('link', { name: 'All automations' }).click();
    await page.getByLabel('Filter automations').selectOption('changes');
    await expect(page.getByRole('link', { name: 'Status change preview' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Status change preview' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  } finally {
    // The serial SIM journey expects only its seven seeded active-list flows.
    await page.goto(createdFlow);
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Archive Status change preview?' })
      .getByRole('button', { name: 'Archive', exact: true })
      .click();
    await expect(page).toHaveURL('/w/getcanadasim/automations');
    await expect(page.getByRole('link', { name: 'Verified follow-up', exact: true })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Status change preview', exact: true }),
    ).toHaveCount(0);
  }
});
