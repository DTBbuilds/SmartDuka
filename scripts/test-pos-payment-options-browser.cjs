// Intercepted local POS browser acceptance. Never contacts a payment provider.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011';
const product = { _id: '507f1f77bcf86cd799439013', name: 'Fixture charger', price: 6450, stock: 9 };

async function run(browser, fixture) {
  const { currency, width, role = 'admin', configured = false, allowed = true, legacy = false, canary = false, pochiConfigured=false, pochiAvailable=false, pochiOnly=false } = fixture;
  const user = { sub: '507f1f77bcf86cd799439012', role, email: 'checkout-fixture@example.test', shopId, exp: Math.floor(Date.now()/1000)+3600 };
  const shop = { id: shopId, name: 'Fixture shop', status: 'active', currency };
  const token = 'fixture.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';
  const context = await browser.newContext({ viewport: {width,height:760}, serviceWorkers:'block' });
  const writes = [];
  await context.addCookies([{name:'smartduka_token',value:token,url:origin}]);
  await context.addInitScript(({origin,user,shop,token}) => {
    if(location.origin !== origin) return;
    localStorage.setItem('smartduka:token', token);
    localStorage.setItem('smartduka:user', JSON.stringify(user));
    localStorage.setItem('smartduka:shop', JSON.stringify(shop));
  },{origin,user,shop,token});
  await context.route('**/*', async route => {
    const req=route.request(), url=new URL(req.url());
    if(url.origin === origin) return route.continue();
    if(url.origin !== api && url.origin !== 'http://localhost:5000') return route.abort();
    const headers = {'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, OPTIONS'};
    const send = (json,status=200) => route.fulfill({status,json,headers});
    if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
    const p=url.pathname;
    if(req.method()!=='GET' && /\/(?:payments|sales|stripe|shop-settings)(?:\/|$)/.test(p)) {
      writes.push(p); return send({message:'unexpected fixture write'},403);
    }
    if(p.endsWith('/auth/me')) return send({user,shop});
    if(p.endsWith('/shifts/current')) return send({_id:'fixture-shift',startTime:new Date().toISOString()});
    if(p.endsWith('/inventory/products')) return send([product]);
    if(p.endsWith('/inventory/categories') || p.includes('/branches')) return send([]);
    if(p.endsWith('/shop-settings/'+shopId)) return send({tax:{enabled:false,rate:0},airtelMoneyTill:configured?'123456':'',pochiBusinessPhone:pochiConfigured?'+254700000001':''});
    if(p.endsWith('/sales/manual-pochi-availability')) return send({available:pochiAvailable});
    if(p.endsWith('/sales/manual-airtel-availability')) return send({available:true});
    if(p.endsWith('/sales/checkout-capabilities')) return send({quoteIntegrity:true});
    if(p.endsWith('/payments/mpesa/config/status')) return send({isConfigured:configured,isEnabled:configured,isVerified:configured,...(legacy?{}:{initiationAllowed:allowed})});
    if(p.endsWith('/payments/mpesa/pause-status')) return send({paused:true,mode:canary?'canary':'paused'});
    if(p.endsWith('/stripe/connect/status')) return send({isCardReady:false});
    if(p.endsWith('/payments/mpesa/config')) return send({isConfigured:false});
    return send(null);
  });
  const page=await context.newPage();
  try {
    await page.goto(origin+'/pos',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:width<1024 ? 'Add '+product.name : 'Add',exact:true}).click({timeout:20000});
    if(width<1024) {
      await page.getByRole('button',{name:/Review cart/}).click();
      await page.getByRole('button',{name:/^Pay /}).click();
    } else {
      await page.getByRole('button',{name:/^Checkout/}).last().click();
    }
    const select=page.getByRole('dialog',{name:'Select Payment Method'});
    await select.waitFor();
    const mpesa=select.getByText('M-Pesa',{exact:true});
    const airtel=select.getByText('Airtel Money',{exact:true});
    const pochi=select.getByText('Pochi la Biashara',{exact:true});
    if(pochiOnly){
      if(currency!=='KES'){assert.equal(await pochi.count(),0);return;}
      await pochi.click();
      if(!pochiConfigured){
        if(role==='admin')assert.equal(await page.getByRole('link',{name:'Configure Pochi la Biashara'}).getAttribute('href'),'/settings?tab=pochi');
        else {await page.getByText('Ask your shop admin to configure this payment method.').waitFor();assert.equal(await page.getByRole('link',{name:'Configure Pochi la Biashara'}).count(),0);}
      }else if(!pochiAvailable){
        await page.getByText('Currently unavailable',{exact:true}).waitFor();
        assert.equal(await page.getByRole('button',{name:'Continue to record sale'}).count(),0);
      }else{
        const manual=page.getByRole('dialog',{name:'Pochi la Biashara'});
        await manual.getByText('+254700000001',{exact:true}).waitFor();
        const record=manual.getByRole('button',{name:'Continue to record sale'});
        const reference=manual.getByLabel('Pochi transaction reference');
        const confirm=manual.getByRole('checkbox');
        assert.equal(await record.isDisabled(),true);
        await reference.fill('TEST12345');
        assert.equal(await record.isDisabled(),true);
        await confirm.check();assert.equal(await record.isEnabled(),true);
        await reference.fill('TEST12346');assert.equal(await confirm.isChecked(),false);assert.equal(await record.isDisabled(),true);
        const bounds=await manual.boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=width+1);
      }
      assert.deepEqual(writes,[]);
      console.log('PASS Pochi checkout options',fixture);return;
    }
    if(currency==='AUD'){
      assert.equal(await mpesa.count(),0); assert.equal(await airtel.count(),0); assert.equal(await pochi.count(),0);
      await select.getByRole('button',{name:/Card/}).click();
      assert.equal(await page.getByRole('link',{name:'Configure Card Payments'}).getAttribute('href'),'/settings?tab=stripe');
    } else {
      await mpesa.click();
      if(!configured) {
        if(role==='admin'){
          const link=page.getByRole('link',{name:'Configure M-Pesa'});
          assert.equal(await link.getAttribute('href'),'/settings?tab=mpesa');
          assert.equal(await link.getAttribute('target'),'_blank');
        } else {
          await page.getByText('Ask your shop admin to configure this payment method.').waitFor();
          assert.equal(await page.getByRole('link',{name:'Configure M-Pesa'}).count(),0);
        }
      } else if (legacy || !allowed) {
        await page.getByRole('dialog',{name:'M-Pesa'}).getByText(canary?'Status unavailable':'STK paused',{exact:true}).waitFor();
        assert.equal(await page.getByRole('link',{name:'Configure M-Pesa'}).count(),0);
      } else {
        await page.getByRole('dialog',{name:'M-Pesa Payment'}).getByText('Phone Number',{exact:false}).first().waitFor();
      }
      if(configured && allowed && !legacy) await page.getByRole('dialog',{name:'M-Pesa Payment'}).getByRole('button').first().click();
      else await page.getByRole('button',{name:'Back',exact:true}).click();
      await airtel.click();
      if(!configured && role==='admin') assert.equal(await page.getByRole('link',{name:'Configure Airtel Money'}).getAttribute('href'),'/settings?tab=airtel');
      if(configured) {
        const manual=page.getByRole('dialog',{name:'Airtel Money Till'});
        await manual.getByText('123456',{exact:true}).waitFor();
        assert.equal(await manual.getByRole('button',{name:'Continue to record sale'}).isDisabled(),true);
      }
    }
    assert.deepEqual(writes,[]);
    console.log('PASS checkout options',fixture);
  } catch (error) { console.error(fixture, page.url(), (await page.locator('body').innerText()).slice(0,1500)); throw error; } finally {await context.close();}
}

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    await run(browser,{currency:'KES',width:390});
    await run(browser,{currency:'KES',width:390,role:'cashier'});
    await run(browser,{currency:'KES',width:390,configured:true,allowed:false});
    await run(browser,{currency:'KES',width:390,configured:true,legacy:true,canary:true});
    await run(browser,{currency:'KES',width:390,configured:true});
    await run(browser,{currency:'AUD',width:1440});
    await run(browser,{currency:'KES',width:390,pochiOnly:true});
    await run(browser,{currency:'KES',width:390,role:'cashier',pochiOnly:true});
    await run(browser,{currency:'KES',width:390,pochiOnly:true,pochiConfigured:true});
    await run(browser,{currency:'KES',width:390,pochiOnly:true,pochiConfigured:true,pochiAvailable:true});
    await run(browser,{currency:'KES',width:1440,pochiOnly:true,pochiConfigured:true,pochiAvailable:true});
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
