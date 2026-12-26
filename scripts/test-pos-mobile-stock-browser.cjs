// Local, intercepted browser checkout. No real stock, order, or payment writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const shopId = '507f1f77bcf86cd799439011';
const user = { sub: '507f1f77bcf86cd799439012', role: 'admin', email: 'fixture@example.test', name: 'Fixture cashier', shopId, exp: Math.floor(Date.now() / 1000) + 3600 };
const shop = { id: shopId, status: 'active', name: 'Fixture shop', currency: 'AUD' };
const token = 'fixture.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';
const charger = { _id: '507f1f77bcf86cd799439013', name: 'Oraimo Deluxe Phone Charger', price: 6450, stock: 490 };
const products = [
  { _id: 'fixture-2', name: 'ChocoFun Fresh Candy Pack', price: 320, stock: 185 },
  charger,
  { _id: 'fixture-3', name: 'InkWave Organic Correction Tape', price: 625, stock: 280 },
  { _id: 'fixture-4', name: 'VeryLongUnbrokenHomewaresProductName', price: 119999.9, stock: 40, checkoutStock: 2 },
];

async function run(browser, width, legacy) {
  const context = await browser.newContext({ viewport: { width, height: 730 }, serviceWorkers: 'block' });
  const writes = [];
  let receiptStyle = { paperWidth: 32, showBarcode: true, barcodeType: 'qr_code',
    showFooter: true, footerMessage: 'Thanks for shopping with our local shop. See you next time!' };
  const settingsWrites = [];
  await context.addCookies([{ name: 'smartduka_token', value: token, url: origin }]);
  await context.addInitScript(({ origin, user, shop, token }) => {
    if (location.origin !== origin) return;
    const open = window.open;
    window.open = (...args) => {
      const child = open(...args);
      if (child && args[0] === '') child.print = () => {
        const count = Number(child.document.body.dataset.printCalls || 0);
        child.document.body.dataset.printCalls = String(count + 1);
      };
      return child;
    };
    localStorage.setItem('smartduka:token', token);
    localStorage.setItem('smartduka:user', JSON.stringify(user));
    localStorage.setItem('smartduka:shop', JSON.stringify(shop));
  }, { origin, user, shop, token });
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) return route.continue();
    if (!['http://127.0.0.1:5000', 'http://localhost:5000'].includes(url.origin)) return route.abort();
    const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'Authorization, Content-Type, X-CSRF-Token', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
    const send = (json, status = 200) => route.fulfill({ status, headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const p = url.pathname;
    if (p.endsWith('/receipt-settings')) {
      if (req.method() === 'PUT') {
        settingsWrites.push(req.postDataJSON());
        receiptStyle = { ...receiptStyle, ...settingsWrites.at(-1) };
      }
      return send(receiptStyle);
    }
    if (/\/shops\/(profile|me|my-shop|currency-policy)$/.test(p)) return send({ ...shop, phone: '0212345678' });
    if (p.endsWith('/inventory/products')) return send(products);
    if (p.endsWith('/inventory/products/' + charger._id)) return send({ ...charger, stock: 1 });
    if (p.endsWith('/shop-settings/' + shopId)) return send({ tax: { enabled: false, rate: 0 } });
    if (p.endsWith('/sales/checkout-capabilities')) return send({ quoteIntegrity: true });
    if (p.endsWith('/sales/checkout')) {
      const order = req.postDataJSON();
      writes.push(order);
      if (writes.length === 1) return send(legacy ? { message: 'Insufficient stock: internal detail' }
        : { code: 'POS_STOCK_CHANGED', message: 'private internal detail', stockIssues: [{ productId: charger._id, requested: 2, available: 1 }] }, 400);
      return send({ _id: 'sale-fixture', orderNumber: 'FIXTURE-1', items: order.items, total: 6450, subtotal: 6450, tax: 0, payments: order.payments, paymentStatus: 'paid' });
    }
    if (p.endsWith('/auth/me')) return send({ user, shop });
    if (p.includes('/inventory/categories') || p.includes('/branches')) return send([]);
    return send(null);
  });

  const page = await context.newPage();
  const confirmCash = async () => {
    await page.getByRole('button', { name: /^Pay A\$/ }).click();
    await page.getByText('Cash', { exact: true }).first().click();
    await page.getByPlaceholder('Enter amount').fill('13000');
    await page.getByRole('button', { name: /^Confirm Payment/ }).click();
    await page.getByRole('button', { name: /^Confirm \(/ }).click();
  };
  try {
    await page.goto(origin + '/pos', { waitUntil: 'domcontentloaded' });
    const add = page.getByRole('button', { name: 'Add ' + charger.name });
    await add.waitFor({ timeout: 60000 });
    const cards = await page.locator('[data-pos-product-card]:visible').evaluateAll(nodes =>
      nodes.map(card => {
        const a = card.getBoundingClientRect(), b = card.querySelector('[data-pos-add-control]').getBoundingClientRect();
        return { a: a.toJSON(), b: b.toJSON(), fits: card.scrollWidth <= card.clientWidth + 1 };
      })
    );
    assert.equal(cards.length, products.length);
    for (const { a, b, fits } of cards) {
      assert.ok(fits && a.left <= b.left && b.right <= a.right && b.height >= 44 && a.right <= width, `clipped control at ${width}px`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'page has horizontal overflow');
    const clamped = page.getByRole('button', { name: 'Add VeryLongUnbrokenHomewaresProductName' });
    await clamped.getByText('2 left', { exact: true }).waitFor();
    await add.click();
    await add.click();
    await page.getByRole('button', { name: /Review cart/ }).click();
    const cart = page.getByRole('dialog', { name: 'Review cart' });
    await cart.locator('[data-pos-cart-quantity]').getByText('2', { exact: true }).waitFor();
    await confirmCash();
    await cart.getByRole('alert').getByText('Some items need a quantity change').waitFor();
    await cart.getByText('2 in cart · 1 available', { exact: true }).waitFor();
    assert.equal(await page.getByText(/internal detail/).count(), 0);
    assert.equal(await page.getByText(/Check the available stock and update/).count(), 0);
    assert.equal(await cart.getByRole('button', { name: 'Checkout paused', exact: true }).isDisabled(), true);
    await cart.getByRole('button', { name: 'Use 1 for ' + charger.name }).click();
    await cart.locator('[data-pos-cart-quantity]').getByText('1', { exact: true }).waitFor();
    await confirmCash();
    assert.equal(writes.length, 2);
    assert.equal(writes[0].items[0].quantity, 2);
    assert.equal(writes[1].items[0].quantity, 1);
    assert.equal(writes[1].expectedTotal, 6450);
    const receipt = page.getByRole('dialog', { name: /Receipt for Order #FIXTURE-1/ });
    await receipt.waitFor({ timeout: 8000 });
    await receipt.getByText(receiptStyle.footerMessage, { exact: true }).waitFor();
    await receipt.locator('.rd-code svg').waitFor();
    assert.equal(await receipt.getByLabel('Print format').inputValue(), '58mm');
    assert.ok(await receipt.locator('.rd-sheet').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await receipt.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth + 1;
    }));
    if (width === 390) {
      await receipt.getByLabel('Print format').selectOption('letter');
      const popupPromise = page.waitForEvent('popup');
      await receipt.getByRole('button', { name: 'Print / PDF' }).click();
      const printed = await popupPromise;
      await printed.locator('.rd-sheet').waitFor();
      await printed.waitForFunction(() => document.body.dataset.printCalls === '1');
      assert.match(await printed.locator('head style').textContent(), /size:letter/);
      await printed.waitForTimeout(600);
      assert.equal(await printed.locator('body').getAttribute('data-print-calls'), '1');
      if (process.env.RECEIPT_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.RECEIPT_ARTIFACT_DIR, { recursive: true });
        await printed.pdf({ path: process.env.RECEIPT_ARTIFACT_DIR + '/SmartDuka-sample-receipt.pdf', preferCSSPageSize: true });
        await printed.locator('.rd-code svg').screenshot({ path: process.env.RECEIPT_ARTIFACT_DIR + '/lookup-qr.png', scale: 'css' });
        await page.screenshot({ path: process.env.RECEIPT_ARTIFACT_DIR + '/receipt-phone.png' });
      }
      await printed.close();
      await receipt.getByRole('button', { name: 'New sale' }).click();
      await page.getByRole('button', { name: /Session receipts history/ }).click();
      const history = page.getByRole('dialog', { name: 'Receipts History' });
      await history.getByRole('searchbox', { name: 'Search session receipts' }).fill('FIXTURE-1');
      await history.getByRole('button', { name: /FIXTURE-1/ }).click();
      const stored = page.getByRole('dialog', { name: 'Receipt #FIXTURE-1' });
      await stored.getByText(receiptStyle.footerMessage, { exact: true }).waitFor();
      const reprintPromise = page.waitForEvent('popup');
      await stored.getByRole('button', { name: 'Print / PDF' }).click();
      const reprint = await reprintPromise;
      await reprint.waitForFunction(() => document.body.dataset.printCalls === '1');
      assert.match(await reprint.locator('head style').textContent(), /max-width:48mm/);
      await reprint.close();
      await page.goto(origin + '/settings?tab=receipts', { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'POS receipts', exact: true }).waitFor({ timeout: 60000 });
      await page.getByLabel('Thank-you message').fill('Your friendly local shop');
      await page.getByLabel('Receipt lookup code').selectOption('code128');
      await page.getByRole('button', { name: 'Save receipt settings' }).click();
      await page.getByText('Saved. New POS receipts use these settings.').waitFor();
      assert.equal(settingsWrites.length, 1);
      assert.equal(settingsWrites[0].footerMessage, 'Your friendly local shop');
      assert.equal(settingsWrites[0].barcodeType, 'code128');
      await page.reload();
      await page.getByLabel('Thank-you message').waitFor();
      assert.equal(await page.getByLabel('Thank-you message').inputValue(), 'Your friendly local shop');
      await page.locator('.rd-linear svg').waitFor();
      console.log('PASS Letter print once, history search and thermal reprint, and shop receipt settings save and reload');
    }
    console.log(`PASS mobile checkout at ${width}px, ${legacy ? 'legacy stock refresh' : 'typed stock response'}`);
  } finally { await context.close(); }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    for (const [width, legacy] of [[320, false], [360, true], [390, false]]) await run(browser, width, legacy);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
