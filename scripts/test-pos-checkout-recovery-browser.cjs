// Against the local web app only. Every API request is intercepted; no sale
// or payment hits a real backend. Install playwright-core, set CHROMIUM_PATH.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const shopId = '507f1f77bcf86cd799439011';
const user = { sub: '507f1f77bcf86cd799439012', role: 'admin', email: 'cashier@example.test', name: 'Fixture cashier', shopId, exp: Math.floor(Date.now() / 1000) + 7200 };
const shop = { id: shopId, status: 'active', name: 'Checkout fixture', currency: 'AUD' };
const token = 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';

async function setup(browser, width, failFirst) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'smartduka_token', value: token, url: origin }]);
  await context.addInitScript(({ origin, token, user, shop }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('smartduka:token', token);
    localStorage.setItem('smartduka:user', JSON.stringify(user));
    // Simulate a stale display-shop ID; only authenticated shopId is used
    // to read settings. No real cross-tenant calls are made.
    localStorage.setItem('smartduka:shop', JSON.stringify(shop));
  }, { origin, token, user, shop: { ...shop, id: 'old-display-shop' } });
  let settingsReads = 0, optionalReads = 0;
  const paymentWrites = [];
  let rejectSettings = failFirst;
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) return route.continue();
    if (!['http://127.0.0.1:5000', 'http://localhost:5000'].includes(url.origin)) return route.abort();
    const headers = {
      'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'Authorization, Content-Type, X-CSRF-Token',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    const send = (json, status = 200) => route.fulfill({ status, headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const p = url.pathname;
    if (p.endsWith('/auth/me')) return send({ user, shop: { ...shop, id: 'old-display-shop' } });
    if (p.endsWith('/business-type-config') && p.includes('/shop-settings/')) {
      optionalReads++; return route.fulfill({ status: 200, headers, body: 'not valid JSON' });
    }
    if (p.includes('/shop-settings/')) {
      assert.equal(p, '/api/v1/shop-settings/' + shopId);
      settingsReads++;
      if (rejectSettings) return send({ message: 'private internal diagnostic' }, 503);
      return send({ tax: { enabled: true, rate: 0.1, inclusive: false, name: 'GST' } });
    }
    if (p.endsWith('/sales/checkout-capabilities')) return send({ quoteIntegrity: true });
    if (p.endsWith('/sales/checkout')) {
      paymentWrites.push(req.postDataJSON());
      return send({ code: 'POS_TAX_REVIEW', message: 'private internal diagnostic' }, 503);
    }
    if (p.endsWith('/inventory/products')) return send([{ _id: 'fixture-1', name: 'Fixture adapter', price: 58, stock: 9 }]);
    if (p.includes('/inventory/categories') || p.includes('/branches')) return send([]);
    if (/\/(ping|health|status)$/.test(p)) return send({ success: true, status: 'ok' });
    return send(null);
  });
  return { context, allowSettings: () => { rejectSettings = false; }, counts: () => ({ settingsReads, optionalReads, paymentWrites }) };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const width of [1440, 390]) {
      const { context, counts, allowSettings } = await setup(browser, width, true);
      const page = await context.newPage();
      await page.goto(origin + '/pos', { waitUntil: 'domcontentloaded' });
      await page.getByText('Fixture adapter', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 60000 });
      if (width < 1024) await page.getByRole('button', { name: /Fixture adapter/i }).click();
      else await page.getByRole('button', { name: 'Add', exact: true }).first().click();
      if (width < 1024) await page.getByRole('button', { name: /Review cart/i }).click();
      {
        await page.getByText('Couldn’t load shop settings', { exact: true }).filter({ visible: true }).waitFor();
        assert.equal(await page.getByRole('button', { name: width < 1024 ? 'Checkout paused' : 'Complete checkout' }).isDisabled(), true);
        assert.equal(await page.getByText('private internal diagnostic').count(), 0);
        allowSettings();
        await page.getByRole('button', { name: 'Retry settings' }).click();
      }
      await page.getByRole('button', { name: width < 1024 ? /Pay .*63\.80/ : 'Complete checkout' }).click();
      await page.getByText('Cash', { exact: true }).first().waitFor();
      assert.ok(counts().optionalReads >= 1);
      assert.equal(counts().paymentWrites.length, 0);
      if (width === 1440) {
        await page.getByText('Cash', { exact: true }).first().click();
        await page.getByPlaceholder('Enter amount').fill('64');
        await page.getByRole('button', { name: /^Confirm Payment/ }).click();
        await page.getByRole('button', { name: /^Confirm \(/ }).click();
        await page.getByRole('alert').filter({ hasText: 'Shop tax settings need review' }).waitFor();
        assert.equal(counts().paymentWrites.length, 1);
        assert.equal(counts().paymentWrites[0].expectedTotal, 63.8);
        await page.getByRole('button', { name: 'Remove Fixture adapter' }).waitFor();
        await page.getByText('All orders synced', { exact: true }).waitFor();
      }
      console.log('PASS POS checkout settings recovery and optional-profile isolation:', width);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
