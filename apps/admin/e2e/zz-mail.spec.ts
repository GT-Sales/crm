import { expect, test, type Page } from '@playwright/test';

/**
 * The Mail page in a real browser against the real backend harness
 * (apps/backend/tests/e2e/harness.ts; only the model is synthetic). It makes
 * its own customers (`POST /__e2e/mail`), so it sorts last. With
 * `MAIL_SCREENSHOTS` set to a folder it also saves pictures there.
 */
const LEAD_JOURNEYS_URL = 'http://127.0.0.1:3101';
const SHOTS = process.env['MAIL_SCREENSHOTS'];

test.describe.configure({ mode: 'serial' });
test.beforeEach(({ baseURL }) => {
  test.skip(baseURL !== LEAD_JOURNEYS_URL, 'Needs the lead-journey harness (test:e2e:leads).');
});

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('replies come first, are found by their words, and one is answered with AI', async ({
  page,
}) => {
  expect((await page.request.post('http://127.0.0.1:4100/__e2e/mail')).status()).toBe(204);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/w/getcanadasim/mail');
  const list = page.getByRole('list', { name: 'Conversations' });
  await expect(list.getByRole('button', { name: /^Priya Sharma/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Replies/ })).toContainText('3');
  await shot(page, '1-inbox');

  // Not delivered: the address that bounced.
  await page.getByRole('radio', { name: /Not delivered/ }).click();
  await expect(list.getByRole('button', { name: /^Kenji Tanaka/ })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Priya Sharma/ })).toHaveCount(0);
  await page.getByRole('radio', { name: /^All/ }).click();

  // Words of the customer's own mail, which the list does not show whole.
  await page.getByRole('textbox', { name: 'Search conversations' }).fill('fly to Toronto');
  await expect(list.getByRole('button', { name: /^Mateo Garcia/ })).toHaveCount(0);
  await list.getByRole('button', { name: /^Priya Sharma/ }).click();
  await expect(page).toHaveURL(/lead=/);
  await page.getByRole('button', { name: 'Clear search' }).click();

  const thread = page.getByRole('region', { name: 'Emails to Priya Sharma' });
  await thread.getByRole('button', { name: 'Summarize with AI' }).click();
  await expect(thread.getByRole('region', { name: 'AI summary' })).toContainText('Next:');
  await shot(page, '2-summary');
  await thread.getByRole('button', { name: 'Close summary' }).click();

  await thread.getByRole('button', { name: 'Reply with AI' }).click();
  const message = thread.getByLabel('Message');
  await expect(message).toHaveValue(/\[delivery date\]/);
  await expect(thread.getByLabel('Subject')).toHaveValue('Re: Your order is confirmed');
  const send = thread.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeDisabled();
  await expect(send).toBeInViewport();
  await expect(thread.getByRole('link', { name: 'Open lead' })).toBeInViewport({ ratio: 1 });
  await shot(page, '3-ai-reply');
  await thread.getByRole('button', { name: 'Shorter' }).click();
  await expect(message).toHaveValue(/November 20/);
  await expect(send).toBeEnabled();

  // The draft waits while another conversation is read, and Back works.
  await list.getByRole('button', { name: /^Mateo Garcia/ }).click();
  await expect(page.getByRole('region', { name: 'Emails to Mateo Garcia' })).toBeVisible();
  await expect(list.getByText('Draft', { exact: true })).toBeVisible();
  await list.getByRole('button', { name: /^Priya Sharma/ }).click();
  await thread.getByRole('button', { name: 'Continue draft' }).click();
  await expect(message).toHaveValue(/November 20/);
  await send.click();
  await expect(page.getByText('Email to Priya Sharma is on its way.')).toBeVisible();
  await expect(thread.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('radio', { name: /Replies/ })).toContainText('2');
  await page.goBack();
  await expect(page).toHaveURL(/\/mail$/);
  await expect(thread).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('on a phone the list, a conversation and the writing box each fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/w/getcanadasim/mail');
  const row = page.getByRole('button', { name: /^Chloe Martin/ });
  await expect(row).toBeVisible();
  await shot(page, '4-phone-list');
  await row.click();
  const thread = page.getByRole('region', { name: 'Emails to Chloe Martin' });
  await thread.getByRole('button', { name: 'Reply', exact: true }).click();
  await thread.getByLabel('What should the email say?').fill('Glad it works, call us any time');
  await thread.getByRole('button', { name: 'Write', exact: true }).click();
  await expect(thread.getByLabel('Message')).not.toHaveValue('');
  await shot(page, '5-phone-reply');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.goBack();
  await expect(row).toBeVisible();
});
