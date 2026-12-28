// Intercepted local POS browser acceptance. Never contacts a payment provider.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011';
const product = { _id: '507f1f77bcf86cd799439013', name: 'Fixture charger', price: 6450, stock: 9 };

async function run(browser, fixture) {
  const { currency, width, role = 'admin', configured = false, allowed = true, legacy = false, canary = false, pochiConfigured=false, pochiAvailable=false, pochiOnly=false, cashContinuity=false, layoutOnly=false, height=760 } = fixture;
  const user = { sub: '507f1f77bcf86cd799439012', role, email: 'checkout-fixture@example.test', shopId, exp: Math.floor(Date.now()/1000)+3600 };
  const shop = { id: shopId, name: 'Fixture shop', status: 'active', currency };
  const token = 'fixture.' + Buffer.from(JSON.stringify(user)).toString('base64url') + '.fixture';
  const context = await browser.newContext({ viewport: {width,height}, serviceWorkers:'block' });
  const writes = [];
  const cashAttempts=[];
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
    const headers = {'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, POST, OPTIONS'};
    const send = (json,status=200) => route.fulfill({status,json,headers});
    if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
    const p=url.pathname;
    if(cashContinuity&&req.method()==='POST'&&p.endsWith('/sales/checkout')){
      const body=req.postDataJSON();cashAttempts.push(body);
      if(body.cashOutbox!==true||body.cashierId!==user.sub||body.cashOutboxBranchId!==''||body.payments?.length!==1||body.payments[0]?.method!=='cash'||body.expectedTotal!==product.price||!body.idempotencyKey)return send({message:'Unexpected cash intent'},400);
      if(cashAttempts.length===1)return send({message:'Fixture connection interruption'},503);
      if(JSON.stringify(body)!==JSON.stringify(cashAttempts[0]))return send({message:'Changed replay'},409);
      return send({_id:'507f1f77bcf86cd799439015',orderNumber:'STK-CASH-ACCEPTANCE',shopId,userId:user.sub,idempotencyKey:body.idempotencyKey,status:'completed',paymentStatus:'paid',cashOutboxCompletion:'complete',total:body.expectedTotal,currency,items:body.items,payments:body.payments.map(p=>({...p,status:'completed'}))});
    }
    if(req.method()!=='GET' && /\/(?:payments|sales|stripe|shop-settings)(?:\/|$)/.test(p)) {
      writes.push(p); return send({message:'unexpected fixture write'},403);
    }
    if(p.endsWith('/auth/me')) return send({user,shop});
    if(p.endsWith('/shifts/current')) return send({_id:'fixture-shift',startTime:new Date().toISOString()});
    if(p.endsWith('/inventory/products')) return send(layoutOnly?Array.from({length:24},(_,i)=>({...product,_id:(100+i).toString(16).padStart(24,'0'),name:'Fixture product '+(i+1)})):[product]);
    if(p.endsWith('/inventory/categories')) return send(layoutOnly?['Abrasives','Bolts','Drainage','Drilling','Electrical accessories','Fasteners','Hardware','Plumbing supplies','Tools'].map((name,i)=>({_id:(200+i).toString(16).padStart(24,'0'),name})):[]);
    if(p.includes('/branches')) return send([]);
    if(p.endsWith('/shop-settings/'+shopId)) return send({tax:{enabled:false,rate:0},airtelMoneyTill:configured?'123456':'',pochiBusinessPhone:pochiConfigured?'+254700000001':''});
    if(p.endsWith('/sales/manual-pochi-availability')) return send({available:pochiAvailable});
    if(p.endsWith('/sales/manual-airtel-availability')) return send({available:true});
    if(p.endsWith('/sales/cash-outbox-availability')) return send({available:cashContinuity});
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
    if(layoutOnly){
      const strip=page.locator('[data-pos-category-strip]');
      const catalogue=page.locator('[data-pos-product-scroll]:visible');
      const dock=page.locator('.workspace-dock');
      await strip.getByRole('tab',{name:'Tools',exact:true}).waitFor();
      await catalogue.getByRole('button',{name:'Add Fixture product 1',exact:true}).waitFor();
      const measure=()=>page.evaluate(()=>{
        const rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height};};
        const strip=document.querySelector('[data-pos-category-strip]');
        const catalogue=[...document.querySelectorAll('[data-pos-product-scroll]')].find(e=>e.getClientRects().length);
        const dock=document.querySelector('.workspace-dock');
        const summary=document.querySelector('[data-pos-mobile-summary]');
        const main=document.querySelector('.pos-register-viewport');
        return {strip:rect(strip),catalogue:rect(catalogue),dock:rect(dock),main:rect(main),summary:summary?rect(summary):null,categoryOverflow:strip.scrollWidth>strip.clientWidth,productOverflow:catalogue.scrollHeight>catalogue.clientHeight,documentOverflow:document.documentElement.scrollWidth>innerWidth+1,viewportHeight:innerHeight};
      });
      const before=await measure();
      assert.ok(before.strip.height>=44,'category strip has a full touch-height row');
      assert.ok(before.strip.top>=63,'category strip begins below the app header');
      assert.ok(before.catalogue.top>=before.strip.bottom-1,'catalogue does not overlap categories');
      assert.ok(before.catalogue.bottom<=before.dock.top+1,'catalogue is above the dock');
      assert.ok(before.dock.top-before.catalogue.bottom<=32,'no duplicate empty bottom reserve');
      assert.ok(before.categoryOverflow&&before.productOverflow&&!before.documentOverflow,'horizontal tabs and vertical products scroll independently');
      await strip.evaluate(e=>e.scrollLeft=e.scrollWidth);
      await strip.getByRole('tab',{name:'Tools',exact:true}).click();
      await page.getByRole('tab',{name:'Tools',exact:true}).getAttribute('aria-selected').then(v=>assert.equal(v,'true'));
      await catalogue.getByRole('button',{name:'Add Fixture product 24',exact:true}).scrollIntoViewIfNeeded();
      const last=await catalogue.getByRole('button',{name:'Add Fixture product 24',exact:true}).boundingBox();
      const scrolled=await measure();
      assert.ok(last&&last.y+last.height<=scrolled.dock.top+1,'last product can be reached above navigation');
      assert.ok(Math.abs(scrolled.strip.top-before.strip.top)<=2,'category bar remains in place while products scroll');
      await catalogue.getByRole('button',{name:'Add Fixture product 24',exact:true}).click();
      await page.getByRole('button',{name:/Review cart/}).waitFor();
      const withCart=await measure();
      assert.ok(withCart.summary&&withCart.catalogue.bottom<=withCart.summary.top+1&&withCart.summary.bottom<=withCart.dock.top+1,'cart summary reserves its own row above dock');
      assert.deepEqual(writes,[]);
      console.log('PASS mobile POS category strip, product scroll and cart/dock bounds',fixture);
      return;
    }
    await page.getByRole('button',{name:width<1024 ? 'Add '+product.name : 'Add',exact:true}).click({timeout:20000});
    if(width<1024) {
      await page.getByRole('button',{name:/Review cart/}).click();
      await page.getByRole('button',{name:/^Pay /}).click();
    } else {
      await page.getByRole('button',{name:/^Checkout/}).last().click();
    }
    const select=page.getByRole('dialog',{name:'Select Payment Method'});
    await select.waitFor();
    if(cashContinuity){
      await select.getByRole('button',{name:/Exact cash/}).click();
      const confirm=page.getByRole('dialog',{name:'Confirm Payment'});
      await confirm.getByRole('button',{name:/^Confirm/}).click();
      // Read the actual IndexedDB outbox; no fixture writes local sale data.
      const queue=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
        const open=indexedDB.open('SmartDukaPOS');
        open.onerror=()=>reject(open.error);
        open.onsuccess=()=>{
          const db=open.result;
          if(!db.objectStoreNames.contains('pendingOrders')){db.close();resolve([]);return;}
          const tx=db.transaction('pendingOrders','readonly'),request=tx.objectStore('pendingOrders').getAll();
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
          tx.oncomplete=()=>db.close();
        };
      }));
      const deadline=Date.now()+15000;
      let rows=[];
      while(Date.now()<deadline){rows=await queue();if(rows.some(r=>r.outbox?.state==='queued'))break;await page.waitForTimeout(250);}
      assert.equal(cashAttempts.length,1);
      assert.equal(rows.length,1);assert.equal(rows[0].outbox.state,'queued');
      assert.equal(rows[0].payload.idempotencyKey,cashAttempts[0].idempotencyKey);
      await page.waitForTimeout(Math.max(0,rows[0].outbox.nextAttemptAt-Date.now())+500);
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      const end=Date.now()+15000;
      while(Date.now()<end){if((await queue()).length===0)break;await page.waitForTimeout(250);}
      assert.equal((await queue()).length,0);
      assert.equal(cashAttempts.length,2);
      assert.deepEqual(cashAttempts[1],cashAttempts[0]);
      assert.deepEqual(writes,[]);
      console.log('PASS durable cash retry with identical intent and confirmed queue removal');return;
    }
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
    await run(browser,{currency:'KES',width:390,cashContinuity:true});
    await run(browser,{currency:'KES',width:320,height:680,layoutOnly:true});
    await run(browser,{currency:'KES',width:390,height:760,layoutOnly:true});
    await run(browser,{currency:'KES',width:430,height:844,layoutOnly:true,role:'cashier'});
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
