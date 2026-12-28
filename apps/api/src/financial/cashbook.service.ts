import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { Order, OrderDocument } from '../sales/schemas/order.schema';
import { Invoice, InvoiceDocument } from '../sales/schemas/invoice.schema';
import { Expense, ExpenseDocument } from './expense.schema';
import { PaymentTransaction, PaymentTransactionDocument } from '../payments/schemas/payment-transaction.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { addCalendarDays, localYmd, shopDayRangeUtc, shopTimezone } from '../common/shop-business-day';
import { CashbookEntry, CashbookSource, cashbookEntry, inRange, sourceTotals } from './cashbook-facts';
import {completedCashEvidence} from './cash-outbox-review-facts';
import {matchesPochiProjection} from '../sales/pochi-report-evidence';
const LIMIT=200;
@Injectable()
export class CashbookService{
 private readonly logger=new Logger(CashbookService.name);
 constructor(
  @InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,
  @InjectModel(Order.name) private readonly orders:Model<OrderDocument>,
  @InjectModel(Invoice.name) private readonly invoices:Model<InvoiceDocument>,
  @InjectModel(Expense.name) private readonly expenses:Model<ExpenseDocument>,
  @InjectModel(PaymentTransaction.name) private readonly payments:Model<PaymentTransactionDocument>,
 ){}
 async read(shopId:string,date?:string){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status timezone country').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const timezone=shopTimezone(shop as {timezone?:string;country?:string}),today=localYmd(new Date(),timezone),day=date??today;
  try{if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>today)throw new Error();addCalendarDays(day,0);}catch{throw new BadRequestException('Invalid cashbook date');}
  const {start,end}=shopDayRangeUtc(day,timezone);
  return {date:day,today,timezone,scope:'shop',asOf:new Date().toISOString(),sources:await this.readPeriod(shopId,start,end)};
 }
 /** Same evidence and bounded source caps as the daily cashbook; no inferred balance. */
 async readPeriod(shopId:string,start:Date,end:Date){
  const tenant=requireShopObjectId(shopId);
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()-start.getTime()>32*86400000)throw new BadRequestException('Invalid cashbook period');
  const active=await this.shops.findOne({_id:tenant,status:'active'}).select('_id').lean().exec();
  if(!active)throw new ForbiddenException('Active shop required');
  const range={$gte:start,$lt:end};
  const source=async(name:CashbookSource,read:()=>Promise<{rows:CashbookEntry[];limited:boolean}>)=>{
   try{
    const {rows,limited}=await read();
    const truncated=limited||rows.length>LIMIT;
    const entries=rows.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)).slice(0,LIMIT);
    return {source:name,available:true,truncated,entries,totals:sourceTotals(entries,truncated)};
   }catch{
    this.logger.warn('Cashbook source unavailable: '+name);
    return {source:name,available:false,truncated:false,entries:[],totals:null};
   }
  };
  const sources=await Promise.all([
   source('pos',async()=>{
    const docs=await this.payments.find({shopId:tenant,status:'completed',completedAt:range}).select('orderId orderNumber paymentMethod amount completedAt mpesaTransactionId stripePaymentIntentId referenceNumber pochiReceiptKey pochiVerification').sort({completedAt:-1,_id:-1}).limit(LIMIT+1).lean().exec();
    const visible=docs.slice(0,LIMIT);
    const ids=visible.map(d=>d.orderId).filter(id=>id instanceof Types.ObjectId);
    const orders=await this.orders.find({shopId:tenant,_id:{$in:ids}}).select('currency transactionType deletedAt status paymentStatus total payments pochiReceiptKey pochiCompletion cashOutboxCompletion').lean().exec();
    const lookup=new Map(orders.map(o=>[String(o._id),o]));
    const providerIds=new Set<string>(),duplicates=new Set<string>();
    const provider=(p:typeof visible[number])=>p.mpesaTransactionId?'mpesa:'+p.mpesaTransactionId:p.stripePaymentIntentId?'stripe:'+p.stripePaymentIntentId:p.pochiReceiptKey?'pochi:'+p.pochiReceiptKey:null;
    for(const p of visible){const key=provider(p);if(key){if(providerIds.has(key))duplicates.add(key);providerIds.add(key);}}
    const rows=visible.flatMap(p=>{
     if(!inRange(p.completedAt,start,end))return [];
     const order=lookup.get(String(p.orderId)),key=provider(p);
     return [cashbookEntry({id:String(p._id),source:'pos',date:p.completedAt,description:p.orderNumber,method:p.paymentMethod,currency:order?.currency,amount:p.amount,review:!order||order.transactionType!=='sale'||!!order.deletedAt||order.status==='void'||!!(key&&duplicates.has(key))||(p.paymentMethod==='pochi_la_biashara'&&!matchesPochiProjection(order,p))||!!(order?.cashOutboxCompletion&&(!completedCashEvidence(order)||p.paymentMethod!=='cash'||p.amount!==order.total))})];
    });
    const pending=await this.orders.find({shopId:tenant,createdAt:range,$or:[{pochiReceiptKey:{$type:'string'},pochiCompletion:{$ne:'complete'}},{cashOutboxCompletion:{$in:['recording','review']}}],deletedAt:null,status:{$ne:'void'}}).select('orderNumber createdAt currency cashOutboxCompletion').sort({_id:1}).limit(LIMIT+1).lean<Array<{_id:Types.ObjectId;orderNumber:string;createdAt?:Date;currency?:string;cashOutboxCompletion?:string}>>().exec();
    const projected=new Set(visible.map(p=>String(p.orderId)));
    const unresolved=pending.slice(0,LIMIT).filter(o=>!projected.has(String(o._id))&&inRange(o.createdAt,start,end));
    const reviewRows=unresolved.map(o=>cashbookEntry({id:'sale-review:'+String(o._id),source:'pos',date:o.createdAt!,description:o.orderNumber+' — '+(o.cashOutboxCompletion?'Cash':'Pochi')+' reconciliation required',method:o.cashOutboxCompletion?'cash':'pochi_la_biashara',currency:o.currency,review:true}));
    return {rows:[...rows,...reviewRows],limited:docs.length>LIMIT||pending.length>LIMIT||pending.some(o=>!inRange(o.createdAt,start,end))||rows.length!==visible.length};
   }),
   source('repayment',async()=>{
    const docs=await this.invoices.find({shopId:tenant,type:'sale',orderId:null,currencySource:'shop_at_creation',payments:{$elemMatch:{date:range,method:'cash',approvalStatus:'auto_approved',recordedBy:{$exists:true}}}}).select('invoiceNumber currency status payments').sort({_id:1}).limit(LIMIT+1).lean().exec();
    const rows:CashbookEntry[]=[];
    for(const invoice of docs.slice(0,LIMIT)){
     const seen=new Set<string>(),duplicates=new Set<string>();
     for(const p of invoice.payments){if(p.paymentId){if(seen.has(p.paymentId))duplicates.add(p.paymentId);seen.add(p.paymentId);}}
     for(const p of invoice.payments){
      if(p.method!=='cash'||p.approvalStatus!=='auto_approved'||!p.recordedBy||!inRange(p.date,start,end))continue;
      rows.push(cashbookEntry({id:String(invoice._id)+':'+rows.length,source:'repayment',date:p.date,description:invoice.invoiceNumber,method:'cash',currency:invoice.currency,amount:p.amount,review:!p.paymentId||duplicates.has(p.paymentId)||!['sent','viewed','overdue','paid'].includes(invoice.status)}));
     }
    }
    return {rows,limited:docs.length>LIMIT};
   }),
   source('expense',async()=>{
    const docs=await this.expenses.find({shopId:tenant,recordedAt:range}).sort({recordedAt:-1,_id:-1}).limit(LIMIT+1).lean().exec();
    return {limited:docs.length>LIMIT,rows:docs.slice(0,LIMIT).map(e=>cashbookEntry({id:String(e._id),source:'expense',date:e.recordedAt,description:e.description,method:e.method,currency:e.currency,minorAmount:e.minorAmount,corrected:e.status==='voided',review:e.status!=='recorded'&&e.status!=='voided'}))};
   }),
   source('refund',async()=>{
    const docs=await this.orders.find({shopId:tenant,transactionType:'sale',refunds:{$elemMatch:{status:'completed',createdAt:range}}}).select('orderNumber currency refunds deletedAt status').sort({_id:1}).limit(LIMIT+1).lean().exec();
    const rows:CashbookEntry[]=[];
    for(const order of docs.slice(0,LIMIT)){
     const seen=new Set<string>(),duplicates=new Set<string>();
     for(const f of order.refunds??[]){if(seen.has(f.refundOperationId))duplicates.add(f.refundOperationId);seen.add(f.refundOperationId);}
     for(const f of order.refunds??[]){
      if(f.status!=='completed'||!inRange(f.createdAt,start,end))continue;
      rows.push(cashbookEntry({id:String(order._id)+':'+rows.length,source:'refund',date:f.createdAt,description:order.orderNumber,method:'recorded refund',currency:order.currency,amount:f.amount,review:!f.refundOperationId||duplicates.has(f.refundOperationId)||!!order.deletedAt||order.status==='void'}));
     }
    }
    return {rows,limited:docs.length>LIMIT};
   }),
  ]);
  return sources;
 }
}
