import { expect, test } from '@playwright/test';

test('shell resource: delayed initial module keeps the button disabled until it can acknowledge clicks', async ({
  page,
}) => {
  const button = page.getByRole('button', { name: 'Use shell resource', exact: true });
  const ack = page.getByTestId('resource-ack');
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let isModuleHeld = false;
  await page.route('**/assets/navigation-admin-*.js', async (route) => {
    isModuleHeld = true;
    await gate;
    await route.continue();
  });

  try {
    const response = await page.goto('/admin/qr', { waitUntil: 'commit' });
    expect(response?.status()).toBe(200);
    await expect.poll(() => isModuleHeld).toBe(true);
    await expect(page.getByRole('heading', { name: 'Admin QR' })).toBeVisible();
    await expect(button).toBeVisible();
    expect(await page.evaluate(() => window.__reactResource)).toBeUndefined();
    await expect(ack).toBeEmpty();
    expect(await button.evaluate((element) => element.matches(':disabled'))).toBe(true);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }

  await expect(button).toBeEnabled();
  const id = await page.evaluate(() => window.__reactResource?.id);
  expect(id).toBeTruthy();
  for (const sequence of [1, 2]) {
    await button.click();
    await expect(ack).toHaveText(`${id}:${sequence}`);
  }
  expect(await page.pageErrors()).toEqual([]);
});
