import { test, expect } from '@playwright/test';

test.describe('Breen Cafe V4 Web UI', () => {
  test('login screen renders sign-in form and forgot-password link', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('Sign in')).toBeVisible();
    await expect(page.getByText('Forgot password?')).toBeVisible();
  });

  test('authenticated POS and School Meals smoke flow', async ({ page }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'Set E2E_EMAIL and E2E_PASSWORD to run authenticated E2E tests.');

    await page.goto('/login');
    await page.getByLabel('Email').fill(email!);
    await page.getByLabel('Password').fill(password!);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('Sell')).toBeVisible({ timeout: 15_000 });
    await page.getByText('School meals').click();
    await expect(page.getByText('Serving Desk')).toBeVisible();
  });
});
