// Browser UI acceptance with isolated authenticated-state fixtures only.
// Real signed-token authorization is covered separately by support-auth.integration.spec.ts.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin='http://127.0.0.1:3000', api='http://127.0.0.1:5000';
const shopId='507f1f77bcf86cd799439011', owner='507f1f77bcf86cd799439012', staff='507f1f77bcf86cd799439013';
const id='507f1f77bcf86cd799439014',cashierId='507f1f77bcf86cd799439015';
async function run() {
 const browser=await chromium.launch({headless:true});
 try {
 for(const viewport of [{width:390,height:844},{width:1440,height:900}]) {
   let conversation=null, messages=[], failReply=false;
   const writes=[];
   const now=()=>new Date().toISOString();
   const add=(senderType,content)=>{
     const m={_id:String(messages.length+1).padStart(24,'0'),conversationId:id,senderId:senderType==='admin'?owner:senderType==='cashier'?cashierId:staff,senderType,content,createdAt:now(),status:'sent',supportEmailState:'queued',attachments:[]};
     messages.push(m);
     conversation={...conversation,lastMessageAt:now(),lastMessagePreview:content,[senderType!=='super_admin'?'unreadCountSuperAdmin':'unreadCountAdmin']:1};
     return m;
   };
   const open=async(role)=>{
    const user={sub:role==='admin'?owner:role==='cashier'?cashierId:staff,role,shopId:role!=='super_admin'?shopId:undefined,email:role+'@example.test',exp:Math.floor(Date.now()/1000)+7200};
    const shop={id:shopId,name:'Synthetic shop',status:'active',currency:'KES'};
    const token='eyJhbGciOiJub25lIn0.'+Buffer.from(JSON.stringify(user)).toString('base64')+'.fixture';
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    await context.addCookies([{name:'smartduka_token',value:token,url:origin}]);
    await context.addInitScript(({user,shop,token})=>{
     if(location.origin!=='http://127.0.0.1:3000')return;
     if(!localStorage.getItem('smartduka:token')){
      localStorage.setItem('smartduka:token',token);
      localStorage.setItem('smartduka:user',JSON.stringify(user));
      if(user.role!=='super_admin')localStorage.setItem('smartduka:shop',JSON.stringify(shop));
     }
    },{user,shop,token});
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), path=url.pathname, method=req.method();
      if(url.origin===origin)return route.continue();
      if(url.origin!==api)return route.abort();
      const headers={'access-control-allow-origin':origin,'access-control-allow-credentials':'true','access-control-allow-headers':'Authorization, Content-Type, X-CSRF-Token','access-control-allow-methods':'GET, POST, PUT, OPTIONS'};
      const send=(json,status=200)=>route.fulfill({status,headers,json});
      if(method==='OPTIONS')return route.fulfill({status:204,headers});
      if(path.includes('/messaging/')){
       assert.equal(req.headers().authorization,'Bearer '+token);
       const prefix=role==='super_admin'?'/messaging/super-admin':'/messaging';
       if(path.endsWith(prefix+'/email-health'))return send({enabled:false,recipientConfigured:true,providerReady:true,counts:{queued:messages.length},asOf:now()});
       if(path.endsWith(prefix+'/unread-count'))return send({unreadCount:conversation?.[role!=='super_admin'?'unreadCountAdmin':'unreadCountSuperAdmin']||0});
       if(path.endsWith(prefix+'/conversations')&&method==='GET')return send({conversations:conversation?[conversation]:[],total:conversation?1:0,page:1,pages:1,limit:20});
       if(path.endsWith('/messaging/conversations')&&method==='POST'&&role!=='super_admin'){
        const body=req.postDataJSON();writes.push({role,type:'create'});
        conversation={_id:id,shopId,adminUserId:role==='cashier'?cashierId:owner,requesterRole:role,subject:body.subject,type:body.type,priority:'normal',status:'open',unreadCountAdmin:0,unreadCountSuperAdmin:0,createdAt:now(),updatedAt:now(),tags:[]};
        add(role,body.initialMessage);return send(conversation,201);
       }
       if(path.endsWith(prefix+'/conversations/'+id+'/messages'))return send({conversation,messages,total:messages.length,page:1,pages:1,limit:50});
       if(path.endsWith(prefix+'/conversations/'+id+'/read')){
        conversation={...conversation,[role!=='super_admin'?'unreadCountAdmin':'unreadCountSuperAdmin']:0};return send({success:true},201);
       }
       if(path.endsWith(prefix+'/messages')&&method==='POST'){
        if(failReply){failReply=false;return send({message:'Fixture request rejected'},503);}
        const body=req.postDataJSON();assert.equal(body.conversationId,id);writes.push({role,type:'reply'});return send(add(role,body.content),201);
       }
       if(path.endsWith(prefix+'/conversations/'+id)&&method==='PUT'&&role==='super_admin'){
        conversation={...conversation,status:req.postDataJSON().status};return send(conversation);
       }
       return send({message:'Unexpected messaging request'},404);
      }
      if(/\/(ping|health|status)$/.test(path))return send({status:'ok',success:true});
      if(path.includes('/branches'))return send([]);
      if(path.endsWith('/auth/me'))return send({user,shop:role!=='super_admin'?shop:null});
      return send({success:true,data:[],items:[]});
    });
    const page=await context.newPage();
    page.on('pageerror',e=>console.log('Support UI error:',e.message));
    return {context,page};
   };
   const a=await open('admin');
   await a.page.goto(origin+'/inbox',{waitUntil:'domcontentloaded'});
   const help=a.page.getByRole('link',{name:/^Help Center(?:,|$)/}).and(a.page.locator('a:visible'));
   await help.waitFor({timeout:60000});
   assert.equal(await help.getAttribute('href'),'/inbox');
   assert.equal(await help.getAttribute('aria-current'),'page');
   if(viewport.width<1024){
     const bounds=await help.boundingBox();
     assert.ok(bounds&&bounds.width>=44&&bounds.height>=44,'mobile Help control has a generous target');
     assert.ok(bounds.x>=0&&bounds.x+bounds.width<=viewport.width,'Help fits inside header');
     assert.equal((await help.innerText()).trim(),'Help');
   }
   await a.page.getByRole('tab',{name:'Contact',exact:true}).click();
   assert.equal(await a.page.getByRole('tab',{name:'Contact',exact:true}).getAttribute('aria-selected'),'true');
   await a.page.getByRole('tab',{name:'Guides',exact:true}).click();
   await a.page.getByText('Frequently Asked Questions',{exact:true}).waitFor();
   await a.page.getByRole('tab',{name:'Requests',exact:true}).click();
   assert.equal(await a.page.getByRole('tab',{name:'Requests',exact:true}).getAttribute('aria-selected'),'true');
   await a.page.getByRole('button',{name:'New support request',exact:true}).first().click({timeout:60000});
   await a.page.getByPlaceholder('What do you need help with?').fill('Fixture inventory assistance');
   await a.page.getByPlaceholder('Describe your issue or question...').fill('My fixture import needs help.');
   await a.page.getByRole('button',{name:'Submit support request'}).click();
   await a.page.getByText('My fixture import needs help.',{exact:true}).last().waitFor();
   assert.equal(writes.length,1);
   const b=await open('super_admin');
   await b.page.goto(origin+'/super-admin/inbox?conversation='+id,{waitUntil:'domcontentloaded'});
   await b.page.getByText('Email notifications are disabled.',{exact:true}).waitFor({timeout:60000});
   const composer=b.page.getByRole('textbox',{name:'Support message'});
   await composer.fill('Fixture support reply.');
   failReply=true;
   await b.page.getByRole('button',{name:'Send support message'}).click();
   await b.page.getByText('Failed to send message',{exact:true}).waitFor();
   assert.equal(await composer.inputValue(),'Fixture support reply.');
   assert.equal(writes.length,1);
   await b.page.getByRole('button',{name:'Send support message'}).click();
   await b.page.getByText('Fixture support reply.',{exact:true}).last().waitFor();
   assert.equal(writes.length,2);
   await a.page.reload({waitUntil:'domcontentloaded'});
   await a.page.goto(origin+'/inbox?conversation='+id,{waitUntil:'domcontentloaded'});
   await a.page.getByText('Fixture support reply.',{exact:true}).last().waitFor({timeout:60000});
   for(const p of [a.page,b.page])assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2),false,'support screen must fit viewport');
   await b.page.getByRole('button',{name:'Resolve',exact:true}).click();
   await b.page.getByText('Conversation marked as resolved',{exact:true}).waitFor();
   assert.equal(conversation.status,'resolved');
   await a.context.close();await b.context.close();
   conversation=null;messages=[];
   const cashier=await open('cashier');
   await cashier.page.goto(origin+'/inbox',{waitUntil:'domcontentloaded'});
   await cashier.page.getByRole('link',{name:/^Help Center/}).and(cashier.page.locator('a:visible')).waitFor({timeout:60000});
   await cashier.page.getByRole('button',{name:'New support request',exact:true}).first().click({timeout:60000});
   await cashier.page.getByPlaceholder('What do you need help with?').fill('Cashier fixture help');
   await cashier.page.getByPlaceholder('Describe your issue or question...').fill('Cashier needs assistance.');
   await cashier.page.getByRole('button',{name:'Submit support request'}).click();
   await cashier.page.getByText('Cashier needs assistance.',{exact:true}).last().waitFor();
   assert.equal(conversation.requesterRole,'cashier');
   assert.equal(messages[0].senderType,'cashier');
   await cashier.context.close();
   console.log('PASS support browser fixture',viewport.width,'new ticket, deep link, rejected reply preserves draft, retry, customer reply visibility, resolve, responsive viewport');
 }
 } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
