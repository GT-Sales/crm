import { expect, test, type Page } from '@playwright/test';

/**
 * Tags in a real browser against the real backend harness: an automation set
 * for a tag, the tag put on a lead, and Leads and Mail found by it. It uses the
 * customers `zz-mail.spec.ts` makes, so it sorts after it. With
 * `TAG_SCREENSHOTS` set to a folder it also saves pictures there.
 */
const LEAD_JOURNEYS_URL = 'http://127.0.0.1:3101';
const SHOTS = process.env['TAG_SCREENSHOTS'];

test.describe.configure({ mode: 'serial' });
test.beforeEach(({ baseURL }) => {
  test.skip(baseURL !== LEAD_JOURNEYS_URL, 'Needs the lead-journey harness (test:e2e:leads).');
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  // Popovers fade in and out.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('a tag starts the automation set for it, and finds the lead again', async ({ page }) => {
  // Its customers are there already when zz-mail.spec.ts ran before.
  await page.goto('/w/getcanadasim/mail');
  await expect(page.getByRole('heading', { name: 'Shared inbox' })).toBeVisible();
  if ((await page.getByRole('button', { name: /^Priya Sharma/ }).count()) === 0) {
    expect((await page.request.post('http://127.0.0.1:4100/__e2e/mail')).status()).toBe(204);
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // An automation that starts on a new tag.
  await page.goto('/w/getcanadasim/automations/templates');
  await page.getByRole('button', { name: /Create a call task for new leads/ }).click();
  const steps = page.getByRole('list', { name: 'What this automation does' });
  await steps.getByRole('button').first().click();
  const settings = page.getByRole('complementary', { name: 'Start: settings' });
  await settings.getByLabel('When should it start?').selectOption({ label: 'A lead gets a tag' });
  await settings.getByRole('button', { name: 'Which tag?' }).click();
  await page.getByPlaceholder('Find or create a tag').fill('Call back');
  await page.getByRole('option', { name: 'Create tag “Call back”' }).click();
  await expect(steps.getByRole('button').first()).toContainText('Call back');
  await shot(page, '1-automation');
  const status = page.getByRole('region', { name: 'Status' });
  await status.getByRole('button', { name: 'Turn on' }).click();
  await expect(status).toContainText('It runs by itself.');

  // The tag goes on a lead, and says what it starts.
  await page.goto('/w/getcanadasim/mail');
  await page.getByRole('button', { name: /^Priya Sharma/ }).click();
  await page.getByRole('link', { name: 'Open lead' }).click();
  const tags = page.getByRole('group', { name: 'Tags' }).first();
  // An order that is not finished starts nothing, and the list says so.
  await tags.getByRole('button', { name: 'Add tag' }).click();
  await expect(page.getByRole('option', { name: /Call back/ })).toContainText('Starts nothing yet');
  await page.keyboard.press('Escape');
  await page.getByLabel('Stage').selectOption({ label: 'Pending' });
  await expect(page.getByText(/Incomplete to Pending|Incomplete.*Pending/).first()).toBeVisible();
  await tags.getByRole('button', { name: 'Add tag' }).click();
  await expect(page.getByRole('option', { name: /Call back/ })).toContainText('Starts Create');
  await shot(page, '2-add-tag');
  await page.getByRole('option', { name: /Call back/ }).click();
  await expect(tags.getByRole('button', { name: 'Remove tag Call back' })).toBeVisible();
  await tags.getByRole('button', { name: 'Add tag' }).click();
  await page.getByPlaceholder('Find or create a tag').fill('VIP');
  await page.getByRole('option', { name: 'Create tag “VIP”' }).click();
  await expect(tags.getByRole('button', { name: 'Remove tag VIP' })).toBeVisible();
  await page.reload();
  await expect(tags.getByRole('button', { name: 'Remove tag VIP' })).toBeVisible();
  await expect(page.getByText(/^Call Priya$/).first()).toBeVisible();
  await shot(page, '3-lead');

  // Mail and Leads find the lead by its tag.
  await page.goto('/w/getcanadasim/mail');
  await page.getByRole('combobox', { name: 'Tag' }).selectOption('VIP');
  const list = page.getByRole('list', { name: 'Conversations' });
  await expect(list.getByRole('button', { name: /^Mateo Garcia/ })).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^Priya Sharma/ })).toBeVisible();
  await shot(page, '4-mail');
  await page.goto('/w/getcanadasim/leads');
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByRole('combobox', { name: /^Tag/ }).selectOption('VIP');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'Mateo Garcia' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Priya Sharma' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('one tag goes on several ticked leads', async ({ page }) => {
  await page.goto('/w/getcanadasim/leads');
  await page.getByRole('checkbox', { name: 'Select Mateo Garcia' }).check();
  await page.getByRole('checkbox', { name: 'Select Chloe Martin' }).check();
  const bar = page.getByRole('group', { name: 'Selected leads' });
  await bar.getByRole('button', { name: 'Add tag' }).click();
  await shot(page, '5-many');
  await page.getByRole('option', { name: /VIP/ }).click();
  await expect(page.getByText('Added “VIP” to 2 leads.')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Mateo Garcia' });
  await expect(row).toContainText('VIP');
  await shot(page, '6-leads');
});

test('on a phone the tags of a lead fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/w/getcanadasim/mail');
  await page.getByRole('button', { name: /^Priya Sharma/ }).click();
  await page.getByRole('link', { name: 'Open lead' }).click();
  const tags = page.getByRole('group', { name: 'Tags' }).first();
  await tags.scrollIntoViewIfNeeded();
  await tags.getByRole('button', { name: 'Add tag' }).click();
  await expect(page.getByPlaceholder('Find or create a tag')).toBeInViewport();
  await shot(page, '7-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
