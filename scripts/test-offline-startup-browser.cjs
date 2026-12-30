// Real Chromium offline launch recovery; no live credentials or API writes.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const origin = 'http://127.0.0.1:3000';

async function run() {
  const browser = await chromium.launch({headless:true});
  try {
    const context = await browser.newContext({
      viewport:{width:390,height:844}, isMobile:true, hasTouch:true,
      serviceWorkers:'allow',
    });
    const page = await context.newPage();
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => !!navigator.serviceWorker.controller,{},{timeout:60000});
    const prepared = await page.evaluate(async()=>{
      const cache=await caches.open('smartduka-offline-v4');
      return (await cache.keys()).map(r=>new URL(r.url).pathname);
    });
    assert.deepEqual(prepared,['/offline.html'],'only public recovery HTML may be cached');
    // A marker in isolated browser storage must survive the offline navigation.
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('smartduka-offline-acceptance-fixture',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('sales');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction('sales','readwrite');
        tx.objectStore('sales').put({state:'queued'},'fixture');
        tx.oncomplete=()=>{db.close();resolve(null);};
        tx.onerror=()=>{db.close();reject(tx.error);};
      };
    }));
    await page.close();
    await context.setOffline(true);
    const reopened=await context.newPage();
    for (const path of ['/','/pos','/admin/inventory','/login']) {
      await reopened.goto(origin+path,{waitUntil:'domcontentloaded',timeout:30000});
      await reopened.getByRole('heading',{name:'Connection unavailable',exact:true}).waitFor();
      await reopened.getByRole('button',{name:'Try again'}).waitFor();
      assert.equal(await reopened.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
    }
    const marker=await reopened.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('smartduka-offline-acceptance-fixture',1);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction('sales','readonly'),get=tx.objectStore('sales').get('fixture');
        get.onsuccess=()=>{db.close();resolve(get.result);};
        get.onerror=()=>{db.close();reject(get.error);};
      };
    }));
    assert.deepEqual(marker,{state:'queued'},'offline navigation must not clear IndexedDB');
    await context.setOffline(false);
    await reopened.goto(origin+'/',{waitUntil:'domcontentloaded'});
    assert.equal(await reopened.getByRole('heading',{name:'Connection unavailable',exact:true}).count(),0);
    await context.close();
    console.log('PASS offline browser: prepared public recovery page; new tab offline; root, POS, inventory, login; storage marker preserved; online navigation restored');
  } finally {
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
