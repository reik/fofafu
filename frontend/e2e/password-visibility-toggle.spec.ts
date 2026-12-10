import { createRequire } from 'node:module';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAs } from './utils/login';

/**
 * Covers fofafu_vault/features/password-visibility-toggle.md acceptance
 * criteria on all three pages that have a password field:
 *
 *   /login, /register          (PR #99)
 *   /reset-password            (PR #100, two fields)
 *
 * Needs no seeded data: /login and /register are public, and /reset-password
 * only needs a signed-in session, which loginAs provides with or without a
 * real Supabase project.
 *
 * axe-core runs on the form of each page, in each state. The pages around the
 * forms have known failures that predate this feature (link contrast, navbar
 * logo contrast) and are tracked in features/auth-pages-a11y-fixes.md; scoping
 * to the form keeps this spec about the toggle without hiding anything new.
 */

const axeSource = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

async function expectNoFormViolations(page: Page): Promise<void> {
  await page.addScriptTag({ path: axeSource });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (context: string) => Promise<{ violations: { id: string }[] }> } }).axe;
    return (await axe.run('form')).violations.map((v) => v.id);
  });
  expect(violations).toEqual([]);
}

async function expectToggleWorks(page: Page, field: Locator, name: string): Promise<void> {
  const show = page.getByRole('button', { name: `Show ${name}` });
  await field.fill('sunflower-porch-42');
  await expect(field).toHaveAttribute('type', 'password');

  await show.click();
  await expect(field).toHaveAttribute('type', 'text');
  await expect(field).toHaveValue('sunflower-porch-42');
  await expectNoFormViolations(page);

  await page.getByRole('button', { name: `Hide ${name}` }).click();
  await expect(field).toHaveAttribute('type', 'password');
  await expect(field).toHaveValue('sunflower-porch-42');
}

async function expectTouchTarget(button: Locator): Promise<void> {
  const box = await button.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
}

test.describe('login', () => {
  test('shows and hides the password, keeping what was typed', async ({ page }) => {
    await page.goto('/login');
    await expectToggleWorks(page, page.getByLabel('Password', { exact: true }), 'password');
  });

  test('toggling does not submit the form', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(page.getByText('Type your password.')).toHaveCount(0);
  });

  test('works from the keyboard and has a touch-sized button', async ({ page }) => {
    await page.goto('/login');
    await expectTouchTarget(page.getByRole('button', { name: 'Show password' }));
    await page.getByLabel('Password', { exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Show password' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  });

  test('links the empty-password error to the field', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const field = page.getByLabel('Password', { exact: true });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription('Type your password.');
    await expectNoFormViolations(page);
  });
});

test.describe('register', () => {
  test('shows and hides the password, keeping what was typed', async ({ page }) => {
    await page.goto('/register');
    await expectToggleWorks(page, page.getByLabel('Password', { exact: true }), 'password');
  });

  test('links the short-password error to the field', async ({ page }) => {
    await page.goto('/register');
    await page.getByRole('button', { name: 'Create my account' }).click();
    const field = page.getByLabel('Password', { exact: true });
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveAccessibleDescription('Use at least 8 characters.');
    await expectNoFormViolations(page);
  });
});

test.describe('reset password', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'anderson@dummy.test');
    await page.goto('/reset-password');
  });

  test('each of the two fields toggles on its own', async ({ page }) => {
    const first = page.getByLabel('New password', { exact: true });
    const second = page.getByLabel('Confirm new password', { exact: true });
    await first.fill('sunflower-porch-42');
    await second.fill('sunflower-porch-42');

    await page.getByRole('button', { name: 'Show new password' }).click();

    await expect(first).toHaveAttribute('type', 'text');
    await expect(second).toHaveAttribute('type', 'password');
  });

  test('both buttons have different names and touch-sized targets', async ({ page }) => {
    await expectTouchTarget(page.getByRole('button', { name: 'Show new password' }));
    await expectTouchTarget(page.getByRole('button', { name: 'Show confirm new password' }));
  });

  test('shows and hides the confirmation field, axe clean in each state', async ({ page }) => {
    await expectToggleWorks(page, page.getByLabel('Confirm new password', { exact: true }), 'confirm new password');
  });

  test('links the mismatch error to the confirmation field only', async ({ page }) => {
    await page.getByLabel('New password', { exact: true }).fill('sunflower-porch-42');
    await page.getByLabel('Confirm new password', { exact: true }).fill('sunflower-porch-43');
    await page.getByRole('button', { name: 'Save new password' }).click();

    const confirm = page.getByLabel('Confirm new password', { exact: true });
    await expect(confirm).toHaveAttribute('aria-invalid', 'true');
    await expect(confirm).toHaveAccessibleDescription(/passwords don.t match/i);
    await expect(page.getByLabel('New password', { exact: true })).not.toHaveAttribute('aria-invalid', 'true');
    await expectNoFormViolations(page);
  });
});
