import { chromium } from 'playwright-core';
import { expect, it } from 'vitest';

const executablePath = process.env.INTEL_TEST_BROWSER;
const address = process.env.INTEL_TEST_ORIGIN;

it.skipIf(!executablePath || !address)('uses the seeded board and signs out in a real browser', async () => {
  const origin = new URL(address!);
  if (origin.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('The browser fixture requires a local Worker');
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 680, height: 900 }, { width: 1024, height: 1366 }, { width: 1366, height: 1024 }, { width: 1440, height: 1024 }]) {
      const context = await browser.newContext({ viewport, colorScheme: 'dark' });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(origin.origin);
        await page.getByRole('button', { name: 'Open the board' }).click();
        await page.getByRole('heading', { name: 'Technology radar' }).waitFor();
        expect(await page.locator('intel-radar a').count()).toBeGreaterThan(0);
        const layout = await page.locator('.board-radar').evaluate(node => ({ width: node.getBoundingClientRect().width, background: node.ownerDocument.defaultView!.getComputedStyle(node).backgroundColor }));
        expect(layout.width).toBeLessThanOrEqual(viewport.width);
        expect(layout.background).not.toBe('rgba(0, 0, 0, 0)');
        await page.keyboard.press('Control+k');
        const search = page.getByRole('dialog', { name: 'Search Intel' });
        const query = search.getByRole('combobox', { name: 'Search entries, arenas, and sources' });
        await query.fill('Amber Loom');
        const result = search.getByRole('option', { name: 'Amber Loom Entry', exact: true });
        await result.waitFor();
        await query.press('ArrowDown');
        expect(await result.getAttribute('aria-selected')).toBe('true');
        await query.press('Enter');
        await page.getByRole('heading', { name: 'Amber Loom', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Dark theme', pressed: true }).click();
        expect(await page.locator('html').getAttribute('data-theme')).toBe('light');
        expect(errors).toEqual([]);
      } finally { await context.close(); }
    }
    const context = await browser.newContext({ extraHTTPHeaders: { 'X-Intel-Dev-User': 'sample-browser', 'X-Intel-Dev-Email': 'member@example.com' } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin.origin);
    await page.getByRole('heading', { name: 'Technology radar' }).waitFor();
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    const response = page.waitForResponse(result => new URL(result.url()).pathname === '/auth/logout');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const logout = await response;
    expect(logout.request().method()).toBe('POST');
    expect(logout.status()).toBe(303);
    expect((await logout.allHeaders())['clear-site-data']).toBe('"storage"');
  } finally { await browser.close(); }
}, 45_000);
