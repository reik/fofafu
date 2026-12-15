import { createRequire } from 'node:module';
import { test, expect, type Page } from '@playwright/test';

/**
 * Covers fofafu_vault/features/auth-pages-a11y-fixes.md acceptance criteria
 * B1 (link contrast), B3 (field errors linked), B4 (sign-up confirmation is
 * announced) and B5 (page titles). B2 (input borders) is not built yet.
 *
 * Needs no seeded data: /login and /register are public, and the sign-up call
 * is answered by page.route so no Supabase project is contacted.
 * axe-core runs on the whole page here (not just the form): the page-level
 * failures this feature fixes are exactly what it must catch.
 */

const axeSource = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

async function expectNoViolations(page: Page): Promise<void> {
  await page.addScriptTag({ path: axeSource });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as {
      axe: { run: () => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> };
    }).axe;
    const result = await axe.run();
    return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
  });
  expect(violations).toEqual([]);
}

async function answerSignUp(page: Page): Promise<void> {
  await page.route('**/auth/v1/signup**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: '00000000-0000-4000-8000-000000000001',
        aud: 'authenticated',
        email: 'jane@example.com',
        user_metadata: {},
        app_metadata: {},
        created_at: '2026-12-10T00:00:00Z',
      }),
    }),
  );
}

async function fillRegisterForm(page: Page): Promise<void> {
  await page.getByLabel('Your name').fill('Jane Garcia');
  await page.getByLabel('Email').fill('jane@example.com');
  await page.getByLabel('Password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel('City').fill('Phoenix');
  await page.getByLabel('State').fill('AZ');
}

test.describe('page titles (B5)', () => {
  test('login says it is the sign-in page', async ({ page }) => {
    await page.goto('/login');
    await expect(page).toHaveTitle('Sign in – fofafu');
  });

  test('register says it is the sign-up page', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveTitle('Create your account – fofafu');
  });
});

test.describe('link contrast (B1)', () => {
  for (const route of ['/login', '/register']) {
    test(`${route} has no axe violations at phone, tablet and desktop widths`, async ({ page }) => {
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(route);
        await expectNoViolations(page);
      }
    });
  }
});

test.describe('field errors (B3)', () => {
  test('every register field links its error and is marked invalid', async ({ page }) => {
    await page.goto('/register');
    await page.getByRole('button', { name: 'Create my account' }).click();

    for (const id of ['name', 'email', 'password', 'city', 'state']) {
      const field = page.locator(`#${id}`);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAttribute('aria-describedby', `${id}-error`);
    }
    await expectNoViolations(page);
  });

  test('login links the email error to the field', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();

    const email = page.getByLabel('Email');
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(email).toHaveAttribute('aria-describedby', 'login-email-error');
  });
});

test.describe('sign-up confirmation (B4)', () => {
  test('moves focus to the heading, retitles the page and stays axe clean', async ({ page }) => {
    await answerSignUp(page);
    await page.goto('/register');
    await fillRegisterForm(page);

    await page.getByRole('button', { name: 'Create my account' }).click();

    const heading = page.getByRole('heading', { name: 'Check your email' });
    await expect(heading).toBeFocused();
    await expect(page).toHaveTitle('Check your email – fofafu');
    await expectNoViolations(page);
  });
});
