const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shop = { id: '507f1f77bcf86cd799439011', name: 'Fixture Store', status: 'active', currency: 'AUD' };
const actor = { sub: '507f1f77bcf86cd799439012', name: 'Test Owner', email:'fixture@example.test', role: 'admin', shopId: shop.id, exp: Math.floor(Date.now()/1000)+3600 };
const token = 'fixture.' + Buffer.from(JSON.stringify(actor)).toString('base64') + '.fixture';
(async () => {
 const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,args:["--no-sandbox","--disable-dev-shm-usage"],headless:true});
 try {
  for(const width of [390, 1440]) {
   const ctx = await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
   let summaryState = 'valid';
   await ctx.addCookies([{name:'smartduka_token',value:token,url:origin}]);
   await ctx.addInitScript(({origin,shop,token,actor})=>{
    if(location.origin!==origin) return;
    localStorage.setItem('smartduka:token',token);
    localStorage.setItem('smartduka:shop',JSON.stringify(shop));
    localStorage.setItem('smartduka:user',JSON.stringify(actor));
   },{origin,shop,token,actor});
   await ctx.route('**/*',route=>{
    const req=route.request(), u=new URL(req.url());
    if(u.origin===origin) return route.continue();
    if(u.origin!==api) return route.abort();
    const headers={'access-control-allow-origin':origin,'access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, OPTIONS'};
    const send=(json,status=200)=>route.fulfill({json,status,headers});
    if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
    if(req.method()!=='GET') return route.abort();
    const p=u.pathname;
    if(p.endsWith('/branches')) return send({},503);
    if(p.endsWith('/setup-journey')) return send({approved:true,product:true,paidSale:false,reconciliation:false});
    if(p.endsWith('/owner-daily-summary')) {
     assert.equal(u.searchParams.has('branchId'),false);
     if (summaryState==='denied') return send({},401);
     return send({date:'2026-12-26',timezone:'Australia/Sydney',asOf:new Date().toISOString(),branchId:null,currency:'AUD',completedOrders:0,pendingOrders:0,billed:0,collected:0,outstanding:0,refunds:0});
    }
    if(p.endsWith('/owner-actions')) return send({date:'2026-12-26',timezone:'Australia/Sydney',asOf:new Date().toISOString(),branchId:null,pendingOrders:0,earlierPendingOrders:0,refundReviewOrders:0,sharedLowStock:null,pendingVariances:0,reconciliationsToday:0});
    if(p.endsWith('/inventory/stats')) return send({totalProducts:2,activeProducts:2,lowStockProducts:2});
    if(p.endsWith('/inventory/products')) return send([
     {_id:'a',name:'Fixture empty',status:'active',stock:0,lowStockThreshold:5},
     {_id:'b',name:'Fixture low',status:'active',stock:2,lowStockThreshold:3},
    ]);
    if(p.endsWith('/payments/mpesa/pause-status')) return send({paused:true});
    if(p.endsWith('/auth/me')) return send({user:actor,shop});
    return send({});
   });
   const page=await ctx.newPage();
   await page.goto(origin+'/admin',{waitUntil:'domcontentloaded'});
   const section=page.locator('section[aria-labelledby="admin-metrics-title"]');
   await section.getByText('All-branches view',{exact:true}).waitFor({timeout:60000});
   await section.getByText('A$ 0.00',{exact:true}).first().waitFor();
   const alerts=page.locator('section[aria-labelledby="dashboard-stock-alerts"]');
   await alerts.getByText('Fixture empty',{exact:true}).waitFor();
   await alerts.getByText('2 left · threshold 3',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
   summaryState='denied';
   await section.getByRole('button',{name:'Retry data'}).click();
   await section.getByText('Today’s figures couldn’t load',{exact:true}).waitFor();
   assert.equal(await section.getByText('A$ 0.00',{exact:true}).count(),0);
   await alerts.getByText('Fixture empty',{exact:true}).waitFor();
   summaryState='valid';
   await section.getByRole('button',{name:'Retry data'}).click();
   await section.getByText('A$ 0.00',{exact:true}).first().waitFor();
   await ctx.close();
   console.log('PASS dashboard branch failure, known zero, session failure, stock independence and recovery at',width);
  }
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
