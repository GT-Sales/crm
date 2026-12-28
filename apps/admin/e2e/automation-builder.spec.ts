import { expect, test } from '@playwright/test';
import { flowLeadCountsResponseSchema } from '@gt-sales/contracts';

/**
 * The automation page in a real browser against the real backend (see
 * playwright.leads.config.ts), on the seeded "Verified follow-up". It puts the
 * automation in a known state itself and leaves it off, as the harness seeds
 * it, so it depends on no other journey. It lives outside the serial lead
 * journeys (leads.spec.ts) so a retry reruns this test alone, not journeys
 * whose seeded data the first pass already changed.
 */
test('an automation reads from top to bottom and is turned on and off in one place', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/w/getcanadasim/automations');
  await page.getByRole('link', { name: 'Verified follow-up', exact: true }).click();
  const status = page.getByRole('region', { name: 'Status' });
  await expect(status).toBeVisible();
  const turnOff = status.getByRole('button', { name: 'Turn off' });
  if (await turnOff.isVisible()) await turnOff.click();

  await status.getByRole('button', { name: 'Turn on' }).click();
  const question = page.getByRole('dialog', { name: 'This will email customers' });
  await expect(question).toContainText('The email a customer can get: Activated');
  await question.getByRole('button', { name: 'Turn on' }).click();
  await expect(status).toContainText('It runs by itself.');
  await turnOff.click();
  await expect(status).toContainText('It does nothing until you turn it on.');

  // A wide window shows a picture: both answers side by side, settings beside it.
  const steps = page.getByRole('list', { name: 'What this automation does' });
  const yes = steps.getByRole('button', { name: /^If yes: / });
  const no = steps.getByRole('button', { name: /^If no: Wait/ });
  const [left, right] = [await yes.first().boundingBox(), await no.boundingBox()];
  expect(left && right && left.y === right.y && left.x + left.width <= right.x).toBe(true);
  await no.click();
  const settings = page.getByRole('complementary', { name: 'Wait: settings' });
  await expect(settings.getByLabel('How long?', { exact: false }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(no).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('automation-desktop.png'), fullPage: true });

  // A phone reads the same automation from top to bottom, and a card opens in place.
  await page.setViewportSize({ width: 375, height: 900 });
  const yesPart = steps.getByRole('region', { name: 'If yes' });
  const noPart = steps.getByRole('region', { name: 'If no' });
  const [above, below] = [await yesPart.boundingBox(), await noPart.boundingBox()];
  expect(above && below && above.y + above.height <= below.y).toBe(true);
  await noPart.getByRole('button', { name: /^Wait/ }).click();
  await expect(noPart.getByLabel('How long?', { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('automation-phone.png'), fullPage: true });
});

test('an automation shows how many leads are in it and how many came in each day', async ({
  page,
}, testInfo) => {
  // The real answer, with made-up leads in it: the counting itself is tested on the backend.
  await page.route('**/automations/lead-counts', async (route) => {
    const response = await route.fetch();
    const answer = flowLeadCountsResponseSchema.parse(await response.json());
    const cameIn = [0, 0, 3, 8, 0, 12, 7, 0, 0, 4, 9, 10, 20, 5];
    await route.fulfill({
      response,
      json: {
        ...answer,
        flows: answer.flows.map((flow) => ({
          ...flow,
          inside: 31,
          cameIn,
          total: 78,
          outcomes: {
            inside: 31,
            finished: 40,
            nothingDone: 2,
            switchedOff: 0,
            leftEarly: 5,
            failed: 0,
          },
        })),
      },
    });
  });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/w/getcanadasim/automations');
  const row = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: 'Verified follow-up', exact: true }) });
  await expect(row).toContainText('31 leads in it now');
  await expect(row).toContainText('5 came in today');
  await page.screenshot({ path: testInfo.outputPath('lead-counts-list.png'), fullPage: true });

  await page.getByRole('link', { name: 'Verified follow-up', exact: true }).click();
  const leads = page.getByRole('region', { name: 'Leads', exact: true });
  await expect(leads.getByRole('listitem')).toHaveCount(14);
  await expect(leads).toContainText('2 finished, but nothing was sent or done');
  await page.screenshot({ path: testInfo.outputPath('lead-counts-desktop.png'), fullPage: true });

  // On a phone all 14 days still fit, today included.
  await page.setViewportSize({ width: 375, height: 900 });
  const [box, today] = [
    await leads.boundingBox(),
    await leads.getByRole('listitem').last().boundingBox(),
  ];
  expect(box && today && today.x + today.width <= box.x + box.width).toBe(true);
  expect(await fits()).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('lead-counts-phone.png'), fullPage: true });
  await page.getByRole('link', { name: 'All automations' }).click();
  await expect(row).toContainText('31 leads in it now');
  expect(await fits()).toBe(true);
});

test('a status change email is set up from an idea, tested, turned on and found again', async ({
  page,
}) => {
  await page.goto('/w/getcanadasim/automations');
  await page.getByRole('button', { name: 'New automation' }).click();
  await page
    .getByRole('dialog', { name: 'What do you want to happen?' })
    .getByRole('button', { name: /^Email the customer when a status changes/ })
    .click();
  await expect(page).toHaveURL(/\/automations\/flow_[a-z0-9_]+$/i);
  const created = page.url();
  const name = 'Email the customer when a status changes';
  const status = page.getByRole('region', { name: 'Status' });
  try {
    // It opens on the first thing it needs.
    await expect(status).toContainText('2 things still need you.');
    await page.getByLabel('From', { exact: true }).selectOption('pending');
    const to = page.getByLabel('To', { exact: true });
    await expect(to.locator('option[value="delivered"]')).toHaveCount(0);
    await to.selectOption('on_hold');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(to).not.toHaveValue('on_hold');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(to).toHaveValue('on_hold');
    await status.getByRole('button', { name: 'Show me' }).click();
    await page.getByLabel('Which email?').selectOption('information_needed');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    await page.reload();
    await expect(status).toContainText('Everything is filled in.');
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    const testDialog = page.getByRole('dialog', { name: 'Test it' });
    await expect(testDialog.getByRole('checkbox')).not.toBeChecked();
    await testDialog.getByRole('button', { name: 'Run the test' }).click();
    await expect(testDialog.getByText('Would be sent', { exact: true })).toBeVisible();
    await testDialog.getByRole('button', { name: 'Close', exact: true }).first().click();

    await status.getByRole('button', { name: 'Turn on' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click();
    await expect(status).toContainText('It runs by itself.');

    await page.getByRole('link', { name: 'All automations' }).click();
    await page.getByRole('button', { name: 'On', exact: true }).click();
    await expect(page.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'true');
  } finally {
    // The serial SIM journey expects only its seven seeded automations.
    await page.goto(created);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page).toHaveURL('/w/getcanadasim/automations');
    await expect(page.getByRole('link', { name: 'Verified follow-up', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
});

test('an email to leads that are not qualified yet is written and changed inside the automation', async ({
  page,
}) => {
  await page.goto('/w/canadawide/automations');
  await page.getByRole('button', { name: 'New automation' }).click();
  await page
    .getByRole('dialog', { name: 'What do you want to happen?' })
    .getByRole('button', { name: /^Email leads that aren’t qualified yet/ })
    .click();
  await expect(page).toHaveURL(/\/automations\/flow_[a-z0-9_]+$/i);
  const created = page.url();
  const status = page.getByRole('region', { name: 'Status' });
  const emailName = `Still interested ${created.slice(-6)}`;
  try {
    // Two days and the statuses are filled in; only the email is left, and its card is open.
    await expect(status).toContainText('One thing still needs you');
    const steps = page.getByRole('list', { name: 'What this automation does' });
    await expect(steps).toContainText('2 days');
    await expect(steps).toContainText(/New or Contacted/);

    await page.getByRole('button', { name: 'Write a new email' }).click();
    const writer = page.getByRole('dialog', { name: 'Write a new email' });
    await writer.getByLabel('Name').fill(emailName);
    await writer.getByLabel('Subject').fill('Still interested, {first name}?');
    await writer.getByLabel('Message').fill('Hi {first name},\n\nCan we help with anything?');
    await expect(writer.locator('[data-preview-subject]')).toHaveText('Still interested, Nadia?');
    await writer.getByRole('button', { name: 'Save and use this email' }).click();
    await expect(writer).toHaveCount(0);
    const chosen = page.getByLabel('Which email?');
    await expect(chosen.locator('option:checked')).toHaveText(emailName);
    await expect(status).toContainText('Everything is filled in.');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    await page.reload();
    await page
      .getByRole('list', { name: 'What this automation does' })
      .getByRole('button', { name: /email/i })
      .last()
      .click();
    await expect(chosen.locator('option:checked')).toHaveText(emailName);
    await page.getByRole('button', { name: 'See or change this email' }).click();
    const editor = page.getByRole('dialog', { name: emailName });
    await editor.getByLabel('Subject').fill('Can we help, {first name}?');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor.getByText('Saved.', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);

    await status.getByRole('button', { name: 'Turn on' }).click();
    const question = page.getByRole('dialog', { name: 'This will email customers' });
    await expect(question).toContainText(emailName);
    await page.keyboard.press('Escape');
  } finally {
    await page.goto(created);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page).toHaveURL('/w/canadawide/automations');
  }
});
