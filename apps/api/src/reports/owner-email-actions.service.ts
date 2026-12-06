import { Injectable } from '@nestjs/common';
import { requireShopObjectId } from '../common/shop-record-scope';
import { OwnerActionsService } from '../shops/services/owner-actions.service';
import { ReplenishmentReviewService } from '../reorder/replenishment-review.service';
import { InventoryRiskService } from '../inventory/services/inventory-risk.service';
import { WriteOffService } from '../inventory/services/write-off.service';
import { CustomerBalancesService } from '../financial/customer-balances.service';
import { SupplierPurchaseReviewService } from '../financial/supplier-purchase-review.service';

export type OwnerEmailAction={id:string;priority:'high'|'review';text:string;path:string};
type SourceState='complete'|'limited'|'unavailable';
const countText=(n:number,limited:boolean)=>limited?'At least '+n:String(n);
const validCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;

@Injectable()
export class OwnerEmailActionsService{
 constructor(private readonly owner:OwnerActionsService,private readonly restock:ReplenishmentReviewService,private readonly risk:InventoryRiskService,private readonly writeoffs:WriteOffService,private readonly customers:CustomerBalancesService,private readonly suppliers:SupplierPurchaseReviewService){}
 async read(shopId:string){
  requireShopObjectId(shopId);
  const sources:Record<string,SourceState>={},actions:OwnerEmailAction[]=[];
  const add=(id:string,priority:OwnerEmailAction['priority'],text:string,path:string)=>actions.push({id,priority,text,path});
  // Sequential bounded source reads, with independent failure states.
  const read=async(key:string,fn:()=>Promise<void>)=>{try{await fn();}catch{sources[key]='unavailable';}};
  await read('orders',async()=>{
   const s=await this.owner.read(shopId);
   sources.orders=[s.earlierPendingOrders,s.refundReviewOrders,s.pendingVariances].every(validCount)?'complete':'limited';
   if(validCount(s.earlierPendingOrders)&&s.earlierPendingOrders>0)add('pending','review',s.earlierPendingOrders+' earlier pending sale orders need review; pending orders are not customer debt.','/admin/dashboard');
   if(validCount(s.refundReviewOrders)&&s.refundReviewOrders>0)add('refund','high',s.refundReviewOrders+' completed orders have refunds requiring manual review.','/admin/dashboard');
   if(validCount(s.pendingVariances)&&s.pendingVariances>0)add('variance','review',s.pendingVariances+' reconciliation records have pending variances.','/admin/dashboard');
  });
  await read('restock',async()=>{
   const s=await this.restock.read(shopId);
   const limited=s.catalogLimited||s.resultsLimited||s.hasSeparateBranches||!s.pendingAvailable||s.rows.some(r=>r.state==='review');
   sources.restock=limited?'limited':'complete';
   const rows=s.rows.filter(r=>['out_of_stock','reorder_point','low_stock'].includes(r.state));
   if(rows.length)add('restock','high',countText(rows.length,limited)+' returned shared-stock products meet a low-stock or reorder threshold. Review pending purchases before ordering.','/admin/replenishment');
  });
  await read('expiry',async()=>{
   const s=await this.risk.read(shopId);
   if(!s.expiry.available){sources.expiry='unavailable';return;}
   const limited=s.expiry.limited||s.expiry.rows.some(r=>r.stock===null||r.state==='date_review');
   sources.expiry=limited?'limited':'complete';
   const rows=s.expiry.rows.filter(r=>r.state==='past_date'||r.state==='within_7');
   if(rows.length)add('expiry','high',countText(rows.length,limited)+' returned product records have a recorded expiry date passed or within 7 days. Verify physical labels and quantities; no disposal is authorized.','/admin/inventory-risk');
  });
  await read('loss',async()=>{
   const s=await this.writeoffs.report(shopId);
   sources.loss=s.limited||s.totals===null?'limited':'complete';
   if(s.rows.length)add('loss','review',countText(s.rows.length,s.limited)+' recorded write-offs in the last 30 shop-local days. Review recorded cost and any unvalued losses.','/admin/inventory-risk/write-offs');
   if(s.legacyUnvaluedRecords>0)add('legacy-loss','review',s.legacyUnvaluedRecords+' legacy damage/loss adjustments lack certified valuation; review separately.','/admin/inventory-risk');
  });
  await read('customers',async()=>{
   const s=await this.customers.read(shopId);
   const limited=s.invoiceTruncated||s.orderTruncated||s.linkedInvoiceCount>0||[...s.invoices,...s.orders].some(r=>r.balance===null);
   sources.customers=limited?'limited':'complete';
   const n=s.invoices.filter(r=>r.balance!==null&&r.balance>0).length;
   if(n)add('customer','review',countText(n,limited)+' returned standalone sales invoices have supported positive recorded balances. Review before contacting customers.','/admin/customer-balances');
  });
  await read('suppliers',async()=>{
   const s=await this.suppliers.read(shopId);
   sources.suppliers=s.pendingTruncated||s.receivedTruncated?'limited':'complete';
   if(s.pending.length)add('supplier','review',countText(s.pending.length,s.pendingTruncated)+' returned purchase orders are pending receipt. Supplier settlement is unknown; no payment-due claim.','/admin/supplier-purchases');
  });
  actions.sort((a,b)=>(a.priority==='high'?0:1)-(b.priority==='high'?0:1));
  return {scope:'owner-email-actions' as const,asOf:new Date().toISOString(),sources,actions};
 }
 async insights(shopId:string):Promise<Array<{kind:'fact'|'suggestion';text:string}>>{
  const s=await this.read(shopId);
  const rows:Array<{kind:'fact'|'suggestion';text:string}>=s.actions.map(a=>({kind:'fact',text:'Owner action — '+a.text}));
  const unavailable=Object.entries(s.sources).filter(([,v])=>v!=='complete').map(([k,v])=>k+' ('+v+')');
  if(unavailable.length)rows.push({kind:'fact',text:'Owner action sources need review: '+unavailable.join(', ')+'. Missing or limited evidence is not zero.'});
  if(!rows.length)rows.push({kind:'fact',text:'No matching owner actions returned from the reviewed sources. This is not a guarantee that every business issue is resolved.'});
  return rows;
 }
}
