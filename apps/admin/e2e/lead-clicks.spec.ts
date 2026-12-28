import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Clicking leads in the inbox with a real pointer: every part of a row opens
 * its lead, with another lead open and with none, however unsteady or quick
 * the click. Runs against the seeded CanadaWide site of the lead journeys
 * (see playwright.leads.config.ts) and leaves it as it found it: opening a
 * lead is not recorded, so its "New" badge stays for the journeys after this.
 */
const PEOPLE = ['Avery Example', 'Blake Sample', 'Casey Demo', 'Drew Testcase'] as const;

test.beforeEach(async ({ page }) => {
  await page.route(/\/leads\/[0-9a-f-]{36}\/opened$/, (route) => route.abort());
});

function panelOf(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Lead', exact: true });
}

function rowOf(page: Page, name: string): Locator {
  return page.getByRole('row', { name: new RegExp(name) });
}

/** The lead the panel shows, once it shows one. */
async function expectOpen(page: Page, name: string): Promise<void> {
  await expect(panelOf(page).getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(rowOf(page, name)).toHaveAttribute('aria-current', 'true');
}

async function openInbox(page: Page, search = 'type=internet'): Promise<void> {
  await page.goto(`/w/canadawide/leads?${search}`);
  await expect(page.getByRole('link', { name: 'Avery Example', exact: true })).toBeVisible();
}

/** Presses, moves by `dx`/`dy` as a hand in a hurry does, and lets go. */
async function slippingClick(page: Page, target: Locator, dx: number, dy: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error('nothing to click');
  const x = box.x + Math.min(12, box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2);
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up();
}

for (const panelOpen of [false, true]) {
  test(`every part of a row opens its lead, with ${panelOpen ? 'another open' : 'none open'}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // Without the slide, closing between two clicks is immediate.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openInbox(page);
    if (panelOpen) {
      await page.getByRole('link', { name: 'Drew Testcase', exact: true }).click();
      await expectOpen(page, 'Drew Testcase');
    }
    const missed: string[] = [];
    const targets = ['Avery Example', 'Blake Sample'];
    const box = await rowOf(page, targets[0]!).boundingBox();
    if (!box) throw new Error('no row');
    const right = panelOpen ? ((await panelOf(page).boundingBox())?.x ?? 0) : box.x + box.width;
    let turn = 0;
    for (let x = box.x + 48; x < right - 4; x += 24) {
      const name = targets[turn++ % targets.length]!;
      const row = await rowOf(page, name).boundingBox();
      if (!row) throw new Error('no row');
      const y = row.y + row.height / 2;
      const under = await page.evaluate(
        ([px, py]) => {
          const hit = document.elementFromPoint(px, py);
          const cell = hit?.closest('td');
          const head = cell
            ? cell.closest('table')?.querySelectorAll('thead th')[cell.cellIndex]
            : undefined;
          return {
            // A control of its own: the stage and assignee menus, the row's … menu.
            control: hit?.closest('button') !== null && hit?.closest('button') !== undefined,
            column: head?.textContent ?? hit?.tagName ?? 'nothing',
          };
        },
        [x, y] as const,
      );
      if (under.control) continue;
      await page.mouse.click(x, y);
      const opened = await rowOf(page, name)
        .and(page.locator('[aria-current="true"]'))
        .waitFor({ timeout: 1_500 })
        .then(
          () => true,
          () => false,
        );
      if (!opened) missed.push(`${under.column} at ${Math.round(x - row.x)}px`);
      if (!panelOpen) {
        await page.keyboard.press('Escape');
        await expect(panelOf(page)).toBeHidden();
      }
    }
    expect(missed).toEqual([]);
  });
}

test('the stage and assignee labels still open their menus, not the lead', async ({ page }) => {
  await openInbox(page);
  await page.getByRole('button', { name: /^Change stage of Avery Example/ }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByRole('button', { name: /^Change assignee of Avery Example/ }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panelOf(page)).toBeHidden();
});

test('a click whose pointer slips opens the lead from its name', async ({ page }) => {
  await openInbox(page);
  await slippingClick(page, page.getByRole('link', { name: 'Avery Example', exact: true }), 14, 3);
  await expectOpen(page, 'Avery Example');
  await slippingClick(page, page.getByRole('link', { name: 'Blake Sample', exact: true }), 14, 3);
  await expectOpen(page, 'Blake Sample');
});

test('a click whose pointer slips opens the lead from a text cell', async ({ page }) => {
  await openInbox(page);
  await slippingClick(page, rowOf(page, 'Avery Example').getByRole('cell').nth(1), 14, 2);
  await expectOpen(page, 'Avery Example');
  await slippingClick(page, rowOf(page, 'Blake Sample').getByRole('cell').nth(1), 14, 2);
  await expectOpen(page, 'Blake Sample');
});

test('selecting text in a row on purpose does not open the lead', async ({ page }) => {
  await openInbox(page);
  const cell = await rowOf(page, 'Avery Example').getByRole('cell').nth(1).boundingBox();
  if (!cell) throw new Error('no text');
  // The text starts after the cell's padding.
  const box = { ...cell, x: cell.x + 12 };
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.waitForTimeout(200);
  await page.mouse.move(box.x + 20, y, { steps: 4 });
  await page.waitForTimeout(400);
  await page.mouse.move(box.x + 36, y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).not.toBe('');
  await page.waitForTimeout(300);
  await expect(panelOf(page)).toBeHidden();
});

test('a click while the panel closes opens the lead, the same one or another', async ({ page }) => {
  // Two leads at seven moments of the 360 ms slide, each with its own waits.
  test.setTimeout(120_000);
  await openInbox(page);
  const missed: string[] = [];
  for (const next of ['Avery Example', 'Blake Sample']) {
    for (const wait of [0, 80, 180, 280, 330, 360, 420]) {
      await page.getByRole('link', { name: 'Avery Example', exact: true }).click();
      await expectOpen(page, 'Avery Example');
      // Until it has slid in: closing it earlier is another animation.
      await page.waitForTimeout(450);
      const box = await rowOf(page, next).getByRole('cell').nth(1).boundingBox();
      if (!box) throw new Error('no cell');
      await panelOf(page).getByRole('button', { name: 'Close panel' }).click();
      await page.waitForTimeout(wait);
      await page.mouse.click(box.x + 20, box.y + box.height / 2);
      // Longer than the slide takes to finish, so a late close would show.
      await page.waitForTimeout(700);
      const shown = await rowOf(page, next).getAttribute('aria-current');
      if (shown !== 'true' || !(await panelOf(page).isVisible())) missed.push(`${next} ${wait}ms`);
    }
  }
  expect(missed).toEqual([]);
});

test('quick clicks down the list end on the last lead clicked', async ({ page }) => {
  await openInbox(page);
  for (const pause of [0, 40, 120]) {
    for (const name of PEOPLE) {
      const box = await rowOf(page, name).getByRole('cell').nth(1).boundingBox();
      if (!box) throw new Error('no cell');
      await page.mouse.click(box.x + 20, box.y + box.height / 2);
      await page.waitForTimeout(pause);
    }
    await expectOpen(page, 'Drew Testcase');
    await page.waitForTimeout(500);
    await expectOpen(page, 'Drew Testcase');
  }
});

test('a card on the board opens its lead, with another open and with none', async ({ page }) => {
  await openInbox(page, 'type=internet&layout=board');
  const panel = panelOf(page);
  for (const name of ['Avery Example', 'Blake Sample', 'Avery Example']) {
    const link = page.getByRole('link', { name, exact: true });
    const card = page.getByRole('listitem').filter({ has: link });
    await card.getByText('Unassigned').click();
    await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(card).toHaveAttribute('aria-current', 'true');
  }
});

test('opening and switching leads never shows the top loading bar; a new page does', async ({
  page,
}) => {
  await openInbox(page);
  const bar = page.getByTestId('top-loading-bar');
  await expect(bar).toHaveAttribute('data-phase', 'idle');
  // Every answer takes long enough for the bar to have shown itself.
  await page.route(/\/api\/v1\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue().catch(() => undefined);
  });
  await bar.evaluate((element) => {
    const phases: string[] = [];
    Object.assign(window, { barPhases: phases });
    new MutationObserver(() => phases.push(element.getAttribute('data-phase') ?? '')).observe(
      element,
      { attributes: true, attributeFilter: ['data-phase'] },
    );
  });
  const phases = () => page.evaluate((): unknown => Reflect.get(window, 'barPhases'));
  // From its name, from another cell, and with the panel's own Next button.
  await page.getByRole('link', { name: 'Avery Example', exact: true }).click();
  await expectOpen(page, 'Avery Example');
  await page.waitForTimeout(900);
  await rowOf(page, 'Blake Sample').getByRole('cell').nth(1).click();
  await expectOpen(page, 'Blake Sample');
  await page.waitForTimeout(900);
  await panelOf(page)
    .getByRole('group', { name: 'Move through the list' })
    .locator('button:enabled')
    .first()
    .click();
  await page.waitForTimeout(1_500);
  expect(await phases()).toEqual([]);

  await page.getByRole('tab', { name: /Mobility/ }).click();
  await expect(page.getByRole('link', { name: 'Ellis Mobile' })).toBeVisible();
  await expect(bar).toHaveAttribute('data-phase', 'idle');
  expect(await phases()).toEqual(['loading', 'finishing', 'fading', 'idle']);
});
