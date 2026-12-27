const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const origin = 'http://127.0.0.1:3000';

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // The public product information must be available before hydration or API access.
    const publicPage = await browser.newPage({ javaScriptEnabled: false });
    await publicPage.goto(origin, { waitUntil: 'domcontentloaded' });
    await publicPage.getByRole('heading', { level: 1, name: 'SmartDuka POS for Kenyan shops' }).waitFor();
    assert.match(await publicPage.title(), /SmartDuka.*Kenyan Shops/);
    const entities = await publicPage.locator('script[type="application/ld+json"]').allTextContents();
    const records = entities.map(value => JSON.parse(value));
    assert.equal(records.find(x => x['@type'] === 'WebSite')?.name, 'SmartDuka');
    assert.equal(records.find(x => x['@type'] === 'Organization')?.contactPoint?.telephone, '+254727068107');
    assert.equal(records.find(x => x['@type'] === 'WebApplication')?.name, 'SmartDuka');
    await publicPage.close();

    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: viewport.width === 390 ? 'reduce' : 'no-preference' });
      const page = await context.newPage();
      let shopRequests = 0;
      let releaseShops;
      const delayedResponse = new Promise(resolve => { releaseShops = resolve; });
      await context.route('http://127.0.0.1:5000/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/shops')) {
          shopRequests++;
          if (shopRequests === 1) {
            await delayedResponse;
            return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
          }
          return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        }
        if (url.pathname.endsWith('/auth/google/status')) return route.fulfill({ json: { configured: false } });
        return route.abort('failed');
      });
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      // A failed backend health check cannot prevent public marketing content.
      await page.getByRole('heading', { name: /Run your shop smarter/i }).waitFor({ timeout: 10000 });
      assert.equal(await page.locator('[data-smartduka-loader="screen"]').count(), 0);
      await page.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
      // Shop discovery must not block the login form or new registration.
      const loader = page.locator('[data-smartduka-loader="inline"]').filter({hasText:'Loading shop directory…'});
      await loader.waitFor({timeout:10000});
      await page.getByRole('group', { name: 'Sign in as' }).waitFor({timeout:10000});
      await page.getByRole('button', { name: 'Shop owner', exact: true }).waitFor();
      await page.getByRole('link', { name: 'Create your shop', exact: true }).waitFor();
      assert.equal(await page.locator('[data-smartduka-loader="screen"]').count(), 0);
      const headerMark = page.locator('header img[src*="smartduka-mark.svg"]');
      await headerMark.waitFor();
      assert.equal(await headerMark.count(), 1);
      assert.equal(await loader.locator('[data-smartduka-spinner]').count(), 1);
      const animation = await loader.locator('[data-smartduka-spinner]').evaluate(el => getComputedStyle(el).animationName);
      assert.equal(animation === 'none', viewport.width === 390);
      const mark = await headerMark.boundingBox();
      const spinner = await loader.locator('[data-smartduka-spinner]').boundingBox();
      assert.ok(mark && spinner && spinner.y > mark.y + mark.height, 'spinner and logo do not overlap');
      await page.locator('header a[href="/register-shop"]').count().then(n=>assert.ok(n>0));
      releaseShops();
      await page.getByRole('button', { name: 'Retry shops' }).waitFor({ timeout: 10000 });
      assert.equal(await loader.count(), 0);
      await page.getByRole('button', { name: 'Retry shops' }).click();
      await page.getByRole('button', { name: 'Retry shops' }).waitFor({ state: 'hidden', timeout: 10000 });
      assert.ok(shopRequests >= 2);
      console.log('PASS', viewport.width, 'public homepage, nonblocking sign-in, single logo/spinner, motion preference, failure and retry');
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
