// Local-only verification using browser-intercepted API responses.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const shop = { id: '507f1f77bcf86cd799439011', name: 'Fixture Shop', currency: 'KES', status: 'active' };
const user = { sub: 'owner-fixture', name: 'Fixture Owner', email: 'owner@example.test', role: 'admin', shopId: shop.id, exp: Math.floor(Date.now() / 1000) + 3600 };
const sampleToken = 'fixture.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';

async function register(browser, flow) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: flow === 'google' ? 390 : 1440, height: 900 } });
  const requests = [];
  let firstAdminCookie = '';
  let adminRequested = false;
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) {
      if (url.pathname === '/admin' && req.isNavigationRequest() && !adminRequested) {
        adminRequested = true;
        firstAdminCookie = (await req.allHeaders()).cookie || '';
      }
      return route.continue();
    }
    if (!['http://127.0.0.1:5000', 'http://localhost:5000'].includes(url.origin)) return route.abort();
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'Authorization, Content-Type, X-CSRF-Token', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    const send = (json, status = 200) => route.fulfill({ status, headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const p = url.pathname;
    if (p.endsWith('/auth/google/status')) return send({ configured: true });
    if (p.endsWith('/auth/oauth/exchange')) return send({ googleProfile: { googleId: 'fixture', email: user.email, name: user.name }, onboardingProof: 'mock-proof' });
    if (/\/auth\/(send-otp|verify-otp)$/.test(p)) return send({ success: true });
    if (/\/auth\/register-shop(-google)?$/.test(p)) {
      requests.push({ path: p, body: req.postDataJSON() });
      if (flow === 'unknown') return send({ message: 'private provider detail' }, 503);
      return send({ shop, user, tokens: { accessToken: sampleToken, expiresIn: 3600 } }, 201);
    }
    if (p.endsWith('/shops/setup-journey')) return send({ approved: true, product: false, paidSale: false, reconciliation: false });
    if (p.endsWith('/inventory/stats')) return send({ totalProducts: 0, activeProducts: 0, lowStockProducts: 0 });
    if (p.endsWith('/auth/me')) return send({ user, shop });
    return send([]);
  });
  const page = await context.newPage();
  try {
    const hydrated = page.waitForResponse((res) => res.url().endsWith('/auth/google/status'), { timeout: 60000 });
    await page.goto(origin + '/register-shop' + (flow === 'google' ? '?google_ticket=mock-ticket' : ''), { waitUntil: 'domcontentloaded' });
    await hydrated;
    await page.locator('#shop-name').fill('Fixture Shop', { timeout: 60000 });
    const businessType = await page.locator('#business-type option').nth(1).getAttribute('value');
    await page.locator('#business-type').selectOption(businessType);
    await page.locator('#county').selectOption('Nairobi');
    await page.locator('#city').fill('Nairobi');
    await page.getByRole('button', { name: /Next: Owner account/i }).click();
    await page.locator('#admin-phone').fill('0712345678');
    if (flow === 'google') {
      await page.getByRole('button', { name: /Create.*(Shop|Workspace|Account)/i }).click();
    } else {
      await page.locator('#admin-name').fill(user.name);
      await page.locator('#admin-email').fill(user.email);
      await page.locator('#admin-password').fill('Fixture-Strong-934!');
      await page.locator('#confirm-password').fill('Fixture-Strong-934!');
      await page.getByRole('button', { name: /Next: Verify Email/i }).click();
      const digits = page.locator('input[inputmode=numeric][maxlength="1"]');
      for (let i = 0; i < 6; i++) await digits.nth(i).fill(String(i + 1));
      await page.getByRole('button', { name: /Verify & Create Account/i }).click();
    }
    if (flow === 'unknown') {
      await page.getByRole('heading', { name: 'Registration not confirmed' }).waitFor();
      await page.getByRole('link', { name: 'Go to sign in' }).waitFor();
      assert.equal(await page.getByText('private provider detail').count(), 0);
      assert.equal(await page.getByRole('button', { name: /Verify & Create Account/i }).count(), 0);
      assert.equal(adminRequested, false);
    } else {
      await page.waitForURL(origin + '/admin', { timeout: 60000 });
      await page.getByRole('heading', { name: /Welcome, Fixture Owner/ }).waitFor({ timeout: 60000 });
      assert.ok(firstAdminCookie.includes('smartduka_token=' + sampleToken), 'first dashboard navigation carries the route cookie');
    }
    assert.equal(requests.length, 1, 'must not resubmit registration');
    console.log('PASS registration handoff:', flow);
  } catch (err) {
    console.error('Registration fixture state:', flow, page.url(), (await page.locator('body').innerText()).slice(-2200));
    throw err;
  } finally { await context.close(); }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try { for (const flow of ['email', 'google', 'unknown']) await register(browser, flow); }
  finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
