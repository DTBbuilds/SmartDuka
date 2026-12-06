// Controlled browser acceptance. All HTTP mutations are intercepted in memory.
// Run only against the local canonical build, never a deployed shop.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:3000';
const api = 'http://127.0.0.1:5000';
const shopId = '507f1f77bcf86cd799439011';
const actor = '507f1f77bcf86cd799439012';
const invoiceId = '507f1f77bcf86cd799439013';
const blockedId = '507f1f77bcf86cd799439014';
const key = 'smartduka:invoice-cash-draft:' + shopId + ':' + actor;
const user = { sub: actor, role: 'admin', shopId, email: 'fixture@example.test', exp: Math.floor(Date.now()/1000)+7200 };
const shop = { id:shopId, name:'Acceptance fixture', status:'active', currency:'KES' };
const token = 'eyJhbGciOiJub25lIn0.'+Buffer.from(JSON.stringify(user)).toString('base64')+'.fixture';
const payments = [];
const requests = [];
let failure = '';
const baseRow = {id:invoiceId,number:'INV-BROWSER-1',customer:'Synthetic customer',currency:'KES',total:100,status:'sent',dueDate:null,flags:[],historyTruncated:false};
const paid = () => payments.reduce((sum,p)=>sum+p.amount,0);
const snapshot = () => ({scope:'shop',asOf:new Date().toISOString(),invoiceTruncated:false,orderTruncated:false,linkedInvoiceCount:0,orders:[],invoices:[
 ...(paid()<100?[{...baseRow,recordedPaid:paid(),balance:100-paid(),recordedDue:100-paid(),paymentStatus:paid()?'partial':'unpaid',canRecordCash:true,history:payments.map(p=>({...p,status:p.approvalStatus}))}]:[]),
 {...baseRow,id:blockedId,number:'INV-LEGACY',balance:null,recordedPaid:0,recordedDue:100,paymentStatus:'unpaid',canRecordCash:false,flags:['invoice_currency_provenance'],history:[]}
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
   await p.getByText('INV-LEGACY', {exact:false}).waitFor({timeout:60000});
   assert.equal(await p.locator('li').filter({hasText:'INV-LEGACY'}).getByRole('button',{name:'Record received cash',exact:true}).count(),0);
   return p;
  };
  const form=p=>p.locator('section[aria-labelledby="cash-repayment-title"]');
  const row=p=>p.locator('li').filter({hasText:'INV-BROWSER-1'});
  const button=p=>form(p).getByRole('button',{name:'Record received cash',exact:true});
  const prepare=async(p,amount)=>{
   await row(p).getByRole('button',{name:'Record received cash',exact:true}).click();
   await form(p).getByLabel(/Cash received/).fill(String(amount));
   await form(p).getByRole('checkbox').check();
  };
  const success=p=>p.getByText('Cash repayment recorded and confirmed.',{exact:true}).waitFor();
  const a=await open(),b=await open();
  await prepare(a,30);await prepare(b,30);
  const rect=await form(a).boundingBox();assert.ok(rect&&rect.width<=390,'Repayment form fits mobile viewport');
  await button(a).click();await success(a);
  assert.equal(paid(),30);
  await b.waitForFunction(()=>!document.querySelector('section[aria-labelledby="cash-repayment-title"]'));
  assert.equal(requests.length,1);
  failure='lost';await prepare(a,20);await button(a).click();
  await form(a).getByText(/Recording not confirmed/).waitFor();
  assert.equal(paid(),50);
  const lostRequest=requests.at(-1).requestId;
  await a.reload({waitUntil:'domcontentloaded'});
  await form(a).getByRole('button',{name:'Retry saved repayment'}).click();await success(a);
  assert.equal(requests.at(-1).requestId,lostRequest);assert.equal(paid(),50);
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),key),null);
  failure='unauthorized';await prepare(a,50);await button(a).click();
  await form(a).getByText(/Recording not confirmed/).waitFor();
  const rejectedRequest=requests.at(-1).requestId;
  assert.equal(paid(),50);
  await form(a).getByRole('button',{name:'Retry saved repayment'}).click();await success(a);
  assert.equal(requests.at(-1).requestId,rejectedRequest);assert.equal(paid(),100);
  await a.getByText('INV-LEGACY',{exact:false}).waitFor();
  assert.equal(await row(a).count(),0);assert.equal(payments.length,3);
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),key),null);
  console.log('PASS: canonical repayment UI — eligibility, partial cash, stale tab invalidation, lost response + reload, mock 401 + replay, full settlement, mobile width.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
