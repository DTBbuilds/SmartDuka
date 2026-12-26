// Chromium against a local build with synthetic authenticated sessions.
// Intercept all API traffic, including every checkout, prompt and status poll.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011';
const product = { _id: '507f1f77bcf86cd799439022', name: 'POS fixture rice', price: 120, stock: 20 };
const orderId = '507f1f77bcf86cd799439033';
const transactionId = '507f1f77bcf86cd799439044';
const ready = {
  shopId, isConfigured: true, isVerified: true, isEnabled: true, platformPaused: false,
  canInitiate: true, environment: 'production', credentialStorageReady: true, encryptedCredentials: true,
};

async function exercise(browser, role, width, scenario = 'paid') {
  const user = { sub: '507f1f77bcf86cd799439012', email: 'pos@example.test', role, shopId, exp: Math.floor(Date.now()/1000)+7200 };
  const shop = { id: shopId, name: 'Fixture shop', status: 'active', currency: 'KES' };
  const token = 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';
  const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'smartduka_token', value: token, url: origin }]);
  await context.addInitScript(({ user, shop, token }) => {
    if (location.origin !== 'http://127.0.0.1:3000') return;
    localStorage.setItem('smartduka:token', token);
    localStorage.setItem('smartduka:user', JSON.stringify(user));
    localStorage.setItem('smartduka:shop', JSON.stringify(shop));
  }, { user, shop, token });
  const actions = [];
  let availability = { shopId, isConfigured: false, canInitiate: false, message: 'Fixture setup required' };
  let reads = 0, polls = 0, orderReads = 0;
  const order = { _id: orderId, shopId, orderNumber: 'TEST-1', total: 120, subtotal: 120, tax: 0,
    payments: [{ method: 'mpesa', amount: 120, status: 'pending' }] };
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin === origin && ['GET', 'HEAD'].includes(req.method())) return route.continue();
    if (url.origin !== api) return route.abort();
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'Authorization, Content-Type, X-CSRF-Token', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
    const send = (json, status = 200) => route.fulfill({ headers, json, status });
    if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (/\/(payments|sales)\//.test(path) && !['GET','HEAD'].includes(req.method())) actions.push({ path, data: req.postDataJSON() });
    if (/\/payments\/mpesa\/|\/sales\/checkout$/.test(path)) assert.equal(req.headers().authorization, 'Bearer ' + token);
    if (path.endsWith('/payments/mpesa/config/status')) {
      reads++;
      return availability ? send(availability) : send({}, 503);
    }
    if (path.endsWith('/payments/mpesa/config')) return send({ ...availability, credentialStorageReady: true });
    if (path.endsWith('/sales/checkout')) return send(order);
    if (path.endsWith('/payments/mpesa/initiate') && scenario === 'unknown') {
      return send({ success: false, transactionId, status: 'PENDING', errorCode: 'MPESA_OUTCOME_UNKNOWN' });
    }
    if (path.endsWith('/payments/mpesa/initiate')) return send({ success: true, transactionId, status: 'PENDING',
      checkoutRequestId: 'fixture-checkout', expiresAt: new Date(Date.now()+120000).toISOString() });
    if (path.endsWith('/payments/mpesa/status/' + transactionId)) {
      polls++;
      return send({ transactionId, orderId: scenario === 'wrong-order' ? product._id : orderId,
        amount: 120, status: 'completed', timeRemaining: 0 });
    }
    if (path.endsWith('/sales/orders/' + orderId) && scenario !== 'paid') {
      assert.equal(req.headers().authorization, 'Bearer ' + token);
      if (++orderReads === 1) return send(order);
    }
    if (path.endsWith('/sales/orders/' + orderId)) return send({ ...order, paymentStatus: 'paid', status: 'completed',
      payments: [{ method: 'mpesa', amount: 120, status: 'completed' }] });
    if (path.endsWith('/inventory/products')) return send([product]);
    if (path.endsWith('/shop-settings/' + shopId)) return send({ tax: { enabled: false, rate: 0 } });
    if (path.endsWith('/shifts/current')) return send({ _id: '507f1f77bcf86cd799439055', startTime: new Date().toISOString() });
    if (path.endsWith('/auth/me')) return send({ user, shop });
    if (/\/(branches|categories|customers|inventory\/categories)$/.test(path)) return send([]);
    return send({ success: true, data: [], items: [] });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  try {
    await page.goto(origin + '/pos', { waitUntil: 'domcontentloaded' });
    const button = name => page.getByRole('button', { name });
    if (width < 1024) {
      await button(/POS fixture rice/).click();
      await button(/Review cart: 1 items/).click();
      await button(/^Pay /).click();
    } else {
      await page.getByRole('tabpanel').getByRole('button', { name: 'Add', exact: true }).first().click();
      await button(/Checkout 1 items/).click();
    }
    await page.getByText('M-Pesa', { exact: true }).first().click();
    await page.getByText('Fixture setup required').waitFor();
    const link = page.getByRole('link', { name: 'Configure M-Pesa' });
    const phone = page.getByPlaceholder('07XX XXX XXX');
    assert.equal(await phone.count(), 0);
    if (role === 'admin') {
      assert.equal(await link.getAttribute('target'), '_blank');
      const opened = context.waitForEvent('page');
      await link.click();
      const settings = await opened;
      await settings.waitForURL(origin + '/settings?tab=mpesa');
      await settings.getByText('Checkout availability', { exact: true }).waitFor();
      await settings.close();
    } else {
      await page.getByText(/Ask your shop owner/).waitFor();
      assert.equal(await link.count(), 0);
    }
    const refresh = async value => {
      availability = value;
      const response = page.waitForResponse(r => r.request().method() === 'GET' && r.url().endsWith('/payments/mpesa/config/status'));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await response;
    };
    await refresh({ ...ready, platformPaused: true, message: 'Fixture pause' });
    await page.getByText('Fixture pause').waitFor();
    assert.equal(await phone.count(), 0);
    await refresh(ready);
    await phone.waitFor();
    await refresh({ ...ready, shopId: '507f1f77bcf86cd799439088' });
    await page.getByText(/Payment availability could not be confirmed/).waitFor();
    assert.equal(await phone.count(), 0);
    await refresh(null);
    await page.getByText(/Payment availability could not be confirmed/).waitFor();
    assert.equal(await phone.count(), 0);
    assert.equal(actions.length, 0);
    await refresh(ready);
    await phone.fill('0712345678');
    if (scenario !== 'paid') {
      await button('Send STK Push').click();
      const leave = button('Leave order pending');
      await leave.waitFor();
      if (scenario === 'unknown') await page.getByText('Payment awaiting verification').waitFor();
      if (scenario === 'wrong-order') {
        await button('Check payment status').click();
        assert.ok(polls > 0);
      }
      await page.keyboard.press('Escape');
      await page.keyboard.press('F2');
      assert.equal(await button(/Try Again|Use Different Payment Method|Cancel Payment/).count(), 0);
      await leave.click();
      const check = button('Check order');
      await check.waitFor();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await check.waitFor();
      await check.click();
      await page.getByText('Payment is still pending', { exact: true }).waitFor();
      await check.click();
      await check.waitFor({ state: 'detached' });
      assert.equal(orderReads, 2);
      assert.deepEqual(actions.map(a => a.path.split('/').pop()), ['checkout', 'initiate']);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('receipts-history-507f1f77bcf86cd799439011') || '[]').length), 0);
      console.log('PASS isolated POS', role, width, scenario, 'no retry, retained after reload, read-only recheck');
      return;
    }
    const receipt = page.waitForResponse(r => r.url().endsWith('/sales/orders/' + orderId));
    await button('Send STK Push').click();
    await receipt;
    await page.waitForFunction(() => {
      const list = JSON.parse(localStorage.getItem('receipts-history-507f1f77bcf86cd799439011') || '[]');
      return list.length === 1 && list[0].paymentMethod === 'mpesa' && list[0].total === 120 && !list[0].mpesaReceiptNumber;
    });
    assert.deepEqual(actions.map(a => a.path.split('/').pop()), ['checkout', 'initiate']);
    assert.equal(actions[0].data.items[0].productId, product._id);
    assert.equal(actions[0].data.items[0].quantity, 1);
    assert.equal(actions[1].data.amount, 120);
    assert.equal(actions[1].data.orderId, orderId);
    assert.ok(reads >= 6);
    console.log('PASS isolated POS', role, width, 'setup, pause, stale shop, unavailable, ready and receiptless confirmation');
  } catch (error) {
    console.error('Synthetic POS fixture', role, width, 'status reads', reads, 'actions', actions.length,
      (await page.locator('body').innerText()).slice(0, 1000));
    throw error;
  } finally { await context.close(); }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    await exercise(browser, 'admin', 1366);
    await exercise(browser, 'cashier', 390);
    await exercise(browser, 'cashier', 390, 'unknown');
    await exercise(browser, 'cashier', 1366, 'wrong-order');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
