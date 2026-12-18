import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mock-api';

const SCREENS = [
  'home', 'pos', 'sales', 'cash_sessions', 'invoices', 'customers', 'prescriptions', 'stock', 'alerts', 'movements', 'lots',
  'transfers', 'branch_products', 'purchase_orders', 'receipts', 'suppliers', 'products', 'presentations', 'categories',
  'laboratories', 'ingredients', 'product_ingredients', 'taxes', 'branch_prices', 'branches', 'registers', 'users', 'roles',
  'audit', 'settings',
];

async function accessibilityProblems(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
}

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  return errors;
}

for (const screen of SCREENS) {
  test(`${screen} renders without errors or accessibility violations`, async ({ page }) => {
    const errors = collectErrors(page);
    await mockApi(page);
    await page.goto(`/${screen}`);
    await expect(page.locator('.tab-bar__tab--active')).toBeVisible();
    await expect(page.locator('.shell__panel:not([hidden]) h1')).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    expect(await accessibilityProblems(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('every theme keeps enough contrast', async ({ page }) => {
  await mockApi(page);
  await page.goto('/categories');
  await expect(page.getByRole('cell', { name: 'Painkillers' })).toBeVisible();
  for (const theme of ['light', 'dark', 'graphite', 'plum']) {
    await page.evaluate((name) => (document.documentElement.dataset['theme'] = name), theme);
    await page.waitForTimeout(400);
    expect(await accessibilityProblems(page), theme).toEqual([]);
  }
});

test('creates a record from the generated form', async ({ page }) => {
  const posted = await mockApi(page);
  await page.goto('/laboratories');
  await page.getByRole('button', { name: 'New', exact: true }).first().click();
  await page.getByLabel('Name').fill('Acme');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => posted).toEqual([{ path: '/laboratories', body: { name: 'Acme' } }]);
});

test('sells from the keyboard and keeps the cart between tabs', async ({ page }) => {
  const posted = await mockApi(page);
  await page.goto('/pos');
  const search = page.getByLabel('Scan or search a product');
  await search.fill('750');
  await search.press('Enter');
  await expect(page.getByText('Paracetamol · Box x 10')).toBeVisible();

  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Go to screen (Ctrl+K)' }).fill('Categories');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Categories' })).toBeVisible();
  await page.getByRole('button', { name: 'New sale', exact: true }).first().click();
  await expect(page.getByText('Paracetamol · Box x 10')).toBeVisible();

  await page.keyboard.press('F9');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'Sale completed' })).toBeVisible();
  expect(posted[0]).toMatchObject({ path: '/sales', body: { branch_id: 'b1', payments: [{ method: 'cash', amount: '9.44' }] } });
});

test('opens a menu with Alt and its letter', async ({ page }) => {
  await mockApi(page);
  await page.goto('/home');
  await expect(page.locator('.tab-bar__tab--active')).toBeVisible();
  await page.keyboard.press('Alt+c');
  await expect(page.getByRole('menuitem', { name: 'Products' })).toBeVisible();
});
