// Controlled browser acceptance. All HTTP mutations are intercepted in memory.
// Run only against the local feature-enabled build, never a deployed shop.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011';
const actor = '507f1f77bcf86cd799439012';
const invoiceId = '507f1f77bcf86cd799439013';
const blockedId = '507f1f77bcf86cd799439014';
const key = 'smartduka:invoice-repayment:v1:' + shopId + ':' + actor;
const user = { sub: actor, role: 'admin', shopId, email: 'fixture@example.test', exp: Math.floor(Date.now()/1000)+7200 };
const shop = { id:shopId, name:'Acceptance fixture', status:'active', currency:'KES' };
const token = 'eyJhbGciOiJub25lIn0.'+Buffer.from(JSON.stringify(user)).toString('base64')+'.fixture';
const payments = [];
const requests = [];
let failure = '';
const baseRow = {id:invoiceId,number:'INV-BROWSER-1',customer:'Synthetic customer',currency:'KES',total:100,status:'sent',dueDate:null,flags:[],historyTruncated:false};
const paid = () => payments.reduce((sum,p)=>sum+p.amount,0);
const snapshot = () => ({scope:'shop',asOf:new Date().toISOString(),invoiceTruncated:false,orderTruncated:false,linkedInvoiceCount:0,orders:[],invoices:[
 ...(paid()<100?[{...baseRow,recordedPaid:paid(),balance:100-paid(),recordedDue:100-paid(),paymentStatus:paid()?'partial':'unpaid',repaymentEligible:true,history:payments.map(p=>({...p,status:p.approvalStatus}))}]:[]),
 {...baseRow,id:blockedId,number:'INV-LEGACY',balance:null,recordedPaid:0,recordedDue:100,paymentStatus:'unpaid',repaymentEligible:false,flags:['invoice_currency_provenance'],history:[]}
]});
async function main(){
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.addCookies([{name:'smartduka_token',value:token,url:origin}]);
  await context.addInitScript(({user,shop,token})=>{
   if(location.origin!=='http://127.0.0.1:3000')return;
   if(!localStorage.getItem('smartduka:token')){
    localStorage.setItem('smartduka:token',token);
    localStorage.setItem('smartduka:user',JSON.stringify(user));
    localStorage.setItem('smartduka:shop',JSON.stringify(shop));
   }
  },{user,shop,token});
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===origin)return route.continue();
   if(url.origin!==api)return route.abort();
   const headers={'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, POST, OPTIONS'};
   const send=(json,status=200)=>route.fulfill({status,headers,json});
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(url.pathname.endsWith('/financial/customer-balances'))return send(snapshot());
   if(url.pathname.endsWith('/sales/invoices/'+invoiceId+'/payment')&&req.method()==='POST'){
    const d=req.postDataJSON();requests.push(d);
    assert.equal(req.headers().authorization,'Bearer '+token);
    assert.equal(d.currency,'KES');assert.equal(d.method,'cash');
    if(failure==='unauthorized'){failure='';return send({message:'Session expired'},401);}
    if(!payments.some(p=>p.paymentId===d.requestId)){
     if(d.amount>100-paid())return send({message:'Overpayment'},409);
     payments.push({paymentId:d.requestId,amount:d.amount,method:'cash',recordedBy:actor,approvalStatus:'auto_approved',date:new Date().toISOString()});
    }
    if(failure==='lost'){failure='';return route.abort('failed');}
    return send({_id:invoiceId,shopId,currency:'KES',payments});
   }
   if(/\/(ping|health|status)$/.test(url.pathname))return send({status:'ok',success:true});
   if(url.pathname.includes('/branches'))return send([]);
   if(url.pathname.endsWith('/auth/me'))return send({user,shop});
   return send({success:true, data:[], items:[]});
  });
  const open=async()=>{
   const p=await context.newPage();
   p.on('pageerror',error=>console.log('Browser page error:',error.message));
   p.on('requestfailed',req=>{if(req.url().startsWith(api))console.log('Fixture request failed:',req.method(),new URL(req.url()).pathname,req.failure()?.errorText);});
   await p.goto(origin+'/admin/customer-balances',{waitUntil:'domcontentloaded'});
   await p.getByRole('heading',{name:'Record customer cash repayment'}).waitFor({timeout:60000});
   await p.getByRole('option',{name:/INV-LEGACY/}).count().then(n=>assert.equal(n,0));
   return p;
  };
  const form=p=>p.locator('section').filter({has:p.getByRole('heading',{name:'Record customer cash repayment'})});
  const button=p=>form(p).getByRole('button',{name:'Record cash repayment',exact:true});
  const prepare=async(p,amount)=>{
   const select=form(p).getByLabel('Invoice',{exact:true});
   try{await select.locator('option[value="'+invoiceId+'"]').waitFor({state:'attached'});}catch(e){console.log('Repayment form diagnostic:',await form(p).innerText().catch(()=> 'form unavailable'));throw e;}
   await select.selectOption(invoiceId);
   await form(p).getByLabel(/Cash amount/).fill(String(amount));
   await form(p).getByRole('checkbox').check();
  };
  const a=await open(),b=await open();
  await prepare(a,30);await prepare(b,30);
  await button(a).click();
  await form(a).getByText(/Cash repayment recorded:/).waitFor();
  assert.equal(paid(),30);
  // A stale confirmation in tab B must not remain actionable after tab A commits.
  await b.waitForFunction(()=>{const s=document.querySelector('select');return Array.from(document.querySelectorAll('button')).some(x=>x.textContent==='Record cash repayment'&&x.disabled)&&!!s;});
  assert.equal(requests.length,1);
  // Simulate a server commit followed by loss of response.
  failure='lost';await prepare(a,20);await button(a).click();
  await form(a).getByText(/Recording not confirmed/).waitFor();
  assert.equal(paid(),50);
  const lostRequest=requests.at(-1).requestId;
  await a.reload({waitUntil:'domcontentloaded'});
  await form(a).getByRole('button',{name:'Retry same repayment'}).click();
  await form(a).getByText(/Cash repayment recorded:/).waitFor();
  assert.equal(requests.at(-1).requestId,lostRequest);assert.equal(paid(),50);
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),key),null);
  // Session rejection must not create a new identity or claim success.
  failure='unauthorized';await prepare(a,50);await button(a).click();
  await form(a).getByText(/Recording not confirmed/).waitFor();
  const rejectedRequest=requests.at(-1).requestId;
  assert.equal(paid(),50);
  await form(a).getByRole('button',{name:'Retry same repayment'}).click();
  await form(a).getByText(/Cash repayment recorded:/).waitFor();
  assert.equal(requests.at(-1).requestId,rejectedRequest);assert.equal(paid(),100);
  await a.waitForFunction(id=>!Array.from(document.querySelectorAll('option')).some(x=>x.value===id),invoiceId);
  assert.equal(payments.length,3);
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),key),null);
  const rect=await form(a).boundingBox();assert.ok(rect&&rect.width<=390,'Repayment form fits mobile viewport');
  console.log('PASS: actual repayment page — eligibility, partial cash, stale tab, lost response + reload, 401 + replay, full settlement, mobile width.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
