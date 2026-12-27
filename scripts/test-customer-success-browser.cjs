// Local UI acceptance only: authenticated-state fixtures, intercepted API.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:3000', api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011', actor = '507f1f77bcf86cd799439012';
async function setup(browser, viewport, role, currency = 'KES') {
 const shop = { id: shopId, name: 'Acceptance fixture', status: 'active', currency };
 const user = { sub: actor, role, ...(role === 'admin' ? { shopId } : {}), email: 'fixture@example.test', exp: Math.floor(Date.now()/1000)+7200 };
 const token = 'eyJhbGciOiJub25lIn0.'+Buffer.from(JSON.stringify(user)).toString('base64')+'.fixture';
 const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
 await context.addCookies([{ name:'smartduka_token', value:token, url:origin }]);
 await context.addInitScript(({user,shop,token})=>{
   if(location.origin!=='http://127.0.0.1:3000')return;
   if(!localStorage.getItem('smartduka:token')){
    localStorage.setItem('smartduka:token',token);
    localStorage.setItem('smartduka:user',JSON.stringify(user));
    if(user.role==='admin')localStorage.setItem('smartduka:shop',JSON.stringify(shop));
   }
 },{user,shop,token});
 const products=[], writes=[], paymentWrites=[];
 await context.route('**/*',async route=>{
  const req=route.request(), url=new URL(req.url());
  if(url.origin===origin)return route.continue();
  if(url.origin!==api)return route.abort();
  const headers={'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, POST, OPTIONS'};
  const send=(json,status=200)=>route.fulfill({status,headers,json});
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const path=url.pathname, method=req.method();
  if(path.endsWith('/shops/setup-journey'))return send({approved:true,product:products.length>0,paidSale:false,reconciliation:false});
  if(path.endsWith('/inventory/stats'))return send({totalProducts:products.length,activeProducts:products.length,lowStockProducts:0});
  if(path.endsWith('/inventory/products/import')&&method==='POST'){
   const body=req.postDataJSON();writes.push({type:'import',body});
   assert.equal(req.headers().authorization,'Bearer '+token);
   products.push(...body.products.map((p,i)=>({...p,_id:'import-'+i,status:'active'})));
   return send({imported:body.products.length,updated:0,skipped:0,categoriesCreated:[],categorySuggestions:{},errors:[]});
  }
  if(path.endsWith('/inventory/products')){
   if(method==='POST'){
    const body=req.postDataJSON();writes.push({type:'product',body});
    assert.equal(req.headers().authorization,'Bearer '+token);
    const product={...body,_id:'507f1f77bcf86cd799439013'};products.push(product);return send(product,201);
   }
   return send(products);
  }
  if(path.endsWith('/inventory/categories')||path.includes('/branches'))return send([]);
  if(path.endsWith('/business-type-config'))return send(null);
  if(path.endsWith('/super-admin/customer-success/shops')){
   if(role!=='super_admin')return send({message:'Forbidden'},403);
   assert.equal(req.headers().authorization,'Bearer '+token);
   return send({asOf:new Date().toISOString(),scope:'newest_active_shops',activityWindowDays:30,limit:20,moreShops:false,unavailable:0,rows:[{shopId,name:'Fixture electronics',registeredAt:new Date().toISOString(),saleReadyProduct:false,paidSale:false,lastObservedBusinessActivity:null,stage:'first_product'}]});
  }
  if(path.endsWith('/super-admin/shops'))return send({shops:[{_id:shopId,name:'Fixture electronics',email:'very-long-fixture-contact-address@example.test',phone:'+254700000001',status:'active',createdAt:new Date().toISOString(),businessType:'Electronics',isFlagged:false}],count:1});
  if(/\/(ping|health|status)$/.test(path))return send({status:'ok',success:true});
  if(path.endsWith('/auth/me'))return send({user,shop:role==='admin'?shop:null});
  if(path.endsWith('/payments/mpesa/pause-status'))return send({paused:true});
  if(path.endsWith('/payments/mpesa/config')&&method==='GET')return send({isConfigured:true,isVerified:true,hasCredentials:true,verificationStatus:'verified'});
  if(method!=='GET' && /\/(payments|shop-settings)(\/|$)/.test(path))paymentWrites.push({path,method});
  return send({success:true,data:[],items:[]});
 });
 return {context,products,writes,paymentWrites};
}
async function run(){
 const browser=await chromium.launch({headless:true});
 try{
  for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
   const {context,writes,paymentWrites}=await setup(browser,viewport,'admin');
   const page=await context.newPage();
   page.on('pageerror',e=>console.log('UI error:',e.message));
   await page.goto(origin+'/admin',{waitUntil:'domcontentloaded'});
   const guide=page.locator('section[aria-labelledby="workspace-guide-title"]');
   await guide.getByRole('heading',{name:'Build your product catalogue'}).waitFor({timeout:60000});
   await guide.getByRole('button',{name:'Skip for now'}).click();
   await page.reload({waitUntil:'domcontentloaded'});
   await guide.getByRole('button',{name:'Open guide'}).click();
   await guide.getByRole('link',{name:'Add or import products'}).click();
   await page.getByRole('button',{name:'Start product entry'}).click();
   const form=page.locator('#quick-add-product');
   await form.getByLabel('Product name',{exact:true}).fill('Fixture cable');
   await form.getByLabel('Selling price',{exact:true}).fill('100');
   await form.getByLabel('Stock quantity',{exact:true}).fill('5');
   await form.getByRole('button',{name:'Review product'}).click();
   assert.equal(writes.length,0,'review must not save a product');
   await form.getByRole('button',{name:'Add product',exact:true}).click();
   await page.getByRole('status').filter({hasText:'Product added'}).getByText('Product added',{exact:true}).waitFor();
   assert.equal(writes.length,1);
   await page.getByRole('button',{name:'Start CSV import'}).click();
   const dialog=page.getByRole('dialog');
   await dialog.getByRole('heading',{name:'Import products',exact:true}).waitFor();
   await dialog.locator('input[type=file]').setInputFiles({name:'fixture.csv',mimeType:'text/csv',buffer:Buffer.from('name,price,stock\nFixture adapter,250,2\nInvalid item,,1\n')});
   await dialog.getByText('Fixture adapter',{exact:true}).waitFor();
   const submit=dialog.getByRole('button',{name:'Import 1 Product',exact:true});
   assert.ok(await submit.isDisabled(),'must review before import');
   await dialog.getByText(/I reviewed the file and import options/).click();
   await submit.click();
   await dialog.getByRole('heading',{name:'Import results',exact:true}).waitFor();
   assert.equal(writes.length,2);assert.equal(writes[1].body.products.length,1);
   await dialog.getByRole('button',{name:'Done'}).click();
   await page.goto(origin+'/admin',{waitUntil:'domcontentloaded'});
   await guide.getByRole('heading',{name:'Set up payments'}).waitFor();
   await guide.getByText('Lesson 2 of 5').waitFor();
   await guide.getByText('Live STK is paused.').waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
   await guide.getByRole('button',{name:'Set up later'}).click();
   await guide.getByRole('heading',{name:'Make your first sale'}).waitFor();
   await page.reload({waitUntil:'domcontentloaded'});
   await guide.getByRole('button',{name:'Open guide'}).click();
   await guide.getByRole('heading',{name:'Make your first sale'}).waitFor();
   await guide.getByRole('button',{name:'Set up payments'}).click();
   const airtel=guide.getByRole('link',{name:'Set up Airtel Money'});
   assert.equal(await airtel.getAttribute('href'),'/settings?tab=airtel');
   await airtel.click();
   await page.getByRole('heading',{name:'Airtel Money Till'}).or(page.getByLabel('Shop-owned Airtel Till number')).waitFor();
   await page.goto(origin+'/admin',{waitUntil:'domcontentloaded'});
   await guide.getByRole('button',{name:'Set up payments'}).click();
   await guide.getByRole('link',{name:'Set up M-Pesa'}).click();
   await page.getByText('Credentials verified',{exact:true}).waitFor();
   assert.deepEqual(paymentWrites,[],'opening payment settings must not generate a payment or write configuration');
   const dock=page.getByRole('navigation',{name:'Dashboard quick navigation'});
   if(viewport.width<1024){
     await dock.getByRole('link',{name:'Orders'}).click();
     await page.waitForURL('**/orders');
     await dock.locator('a[aria-current=page][href="/orders"]').waitFor();
     assert.equal(await dock.count(),1);
     const more=dock.getByRole('button',{name:'More'});
     await more.click();
     await page.getByRole('searchbox',{name:'Find a tool'}).fill('Deni');
     await page.locator('#workspace-menu').getByRole('link',{name:/Deni/}).waitFor();
     await page.keyboard.press('Escape');
     await page.locator('#workspace-menu').waitFor({state:'hidden'});
     await dock.getByRole('link',{name:'Settings'}).click();
     await page.waitForURL('**/settings');
     const sections=page.getByRole('navigation',{name:'Settings sections'});
     await sections.getByRole('searchbox').fill('airtel');
     await sections.getByRole('button',{name:/Airtel Money/}).click();
     await page.waitForURL('**/settings?tab=airtel');
     await page.getByLabel('Shop-owned Airtel Till number').waitFor();
     await page.goBack();
     await sections.getByRole('searchbox').fill('');
     await sections.getByRole('button',{name:/Shop Settings/}).click();
     await page.getByRole('button',{name:'All settings'}).click();
     await sections.waitFor();
     for (const width of [320,390,768]) {
       await page.setViewportSize({width,height:720});
       await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
       const bar=await dock.boundingBox();
       assert.ok(bar && Math.abs(bar.y+bar.height-720)<2);
       const last=await sections.getByRole('button',{name:/Security/}).boundingBox();
       assert.ok(last && last.y+last.height<=bar.y+1,'Last setting is reachable above dock');
       assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
     }
     await dock.getByRole('link',{name:'Home'}).click();
     await page.waitForURL('**/admin');
     assert.equal(await dock.count(),1);
   }else{
     assert.equal(await dock.count(),0);
     await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:/Airtel Money/}).click();
     await page.getByLabel('Shop-owned Airtel Till number').waitFor();
   }
   assert.deepEqual(paymentWrites,[]);
   await context.close();
   const aud=await setup(browser,viewport,'admin','AUD');
   const audPage=await aud.context.newPage();
   await audPage.goto(origin+'/admin',{waitUntil:'domcontentloaded'});
   const audGuide=audPage.locator('section[aria-labelledby="workspace-guide-title"]');
   await audGuide.getByRole('heading',{name:'Build your product catalogue'}).waitFor();
   await audGuide.getByText('Lesson 1 of 4').waitFor();
   assert.equal(await audGuide.getByRole('button',{name:'Set up payments'}).count(),0);
   await aud.context.close();
   const admin=await setup(browser,viewport,'super_admin');
   const p=await admin.context.newPage();
   await p.goto(origin+'/super-admin/shops',{waitUntil:'domcontentloaded'});
   await p.getByText('Offer product setup assistance',{exact:true}).waitFor({timeout:60000});
   await p.getByText('Not available',{exact:true}).first().waitFor();
   assert.equal(admin.writes.length,0);
   const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2);
   assert.equal(overflow,false,'shop management must fit viewport');
   await admin.context.close();
   console.log('PASS customer success UI fixture',viewport.width,'guide, dismiss/reopen, manual review, CSV valid/invalid preview and results, super-admin visibility');
  }
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
