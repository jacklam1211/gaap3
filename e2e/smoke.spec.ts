import { expect, test, type Page } from '@playwright/test';

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

test.describe('gaap3 E2E smoke tests', () => {
  test('home page renders cleanly even with stale pre-refactor localStorage', async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.addInitScript(() => {
      localStorage.setItem('gaap3_locale', 'en');
      localStorage.setItem('gaap3_mock_db_v2', JSON.stringify({ parties: { OLD1: {} } }));
      localStorage.setItem('gaap3_mock_db_v3', JSON.stringify({ corrupted: true }));
      localStorage.setItem('gaap3_recent_squads', JSON.stringify([{ bad: 1 }]));
    });

    await page.goto('/');
    await expect(page.getByText('Pick the date. Pack the gear. Split the bill.')).toBeVisible();
    await expect(page.getByText('TOKYO26')).toBeVisible();
    await expect(page.getByText('BBQ999')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('squad workspace: Bring List, Shared Cash Pool, Expenses, and Settle work without errors', async ({
    page,
  }) => {
    const errors = trackPageErrors(page);

    await page.addInitScript(() => {
      localStorage.setItem('gaap3_locale', 'en');
    });

    // Sign in as Demo Host from Home so we have full member + host controls
    await page.goto('/');
    await page.getByRole('button', { name: 'Demo Host Sign In' }).click();
    await page.getByRole('link', { name: /BBQ999/ }).first().click();

    await expect(page).toHaveURL(/\/s\/BBQ999/);
    await expect(page.getByRole('heading', { name: 'Rooftop BBQ Night', level: 1 })).toBeVisible();

    // 1. Bring List tab: add an item
    await page.getByRole('button', { name: /Bring/ }).click();
    await expect(page.getByRole('heading', { name: 'Shared Bring List' })).toBeVisible();

    await page
      .getByPlaceholder('Add something to bring (e.g. Charcoal, Trash bags)')
      .fill('Marshmallows');
    await page.getByPlaceholder('Qty').fill('2 packs');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Marshmallows')).toBeVisible();

    // 2. Expenses tab: create a Shared Cash Pool round and verify remaining balance
    await page.getByRole('button', { name: 'Expenses' }).click();
    await expect(page.getByText('Shared Cash Pool')).toBeVisible();
    await page.getByRole('button', { name: '+ Cash Pool' }).click();
    await page.getByPlaceholder('0.00').fill('100');
    await page.getByRole('button', { name: 'Add Pool Deposit' }).click();

    // 3 active members * HK$100 = HK$300.00
    await expect(page.getByText('Remaining: HK$300.00')).toBeVisible();

    // Log an expense paid by Public Pool
    await page.getByRole('button', { name: 'Add Expense' }).click();
    await page.getByPlaceholder('e.g. Izakaya Dinner').fill('Charcoal & Sauces');
    await page.locator('form select').first().selectOption('__POOL__');
    await page.getByPlaceholder('0.00').fill('120');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Charcoal & Sauces')).toBeVisible();
    await expect(page.getByText('Remaining: HK$180.00')).toBeVisible();

    // 3. Settle tab: verify pool-adjusted balances render cleanly with no __POOL__ leak
    await page.getByRole('button', { name: 'Settle' }).click();
    await expect(page.getByText('Member Balances')).toBeVisible();
    await expect(page.getByText('__POOL__')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('create squad and security architecture pages render cleanly', async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.addInitScript(() => {
      localStorage.setItem('gaap3_locale', 'en');
    });

    await page.goto('/create');
    await expect(page.getByRole('heading', { name: 'Create a New Squad' })).toBeVisible();

    await page.goto('/security');
    await expect(page.getByRole('heading', { name: 'Zero-Knowledge E2EE Architecture' })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
