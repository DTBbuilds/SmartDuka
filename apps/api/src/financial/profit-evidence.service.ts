import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { Order, OrderDocument } from '../sales/schemas/order.schema';
import { Expense, ExpenseDocument } from './expense.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { addCalendarDays, localYmd, shopDayRangeUtc, shopTimezone } from '../common/shop-business-day';
import { profitabilityFacts } from './profit-evidence-facts';
const LIMIT=5000;
@Injectable()
export class ProfitEvidenceService{
 constructor(@InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,@InjectModel(Order.name) private readonly orders:Model<OrderDocument>,@InjectModel(Expense.name) private readonly expenses:Model<ExpenseDocument>){}
 async read(shopId:string,date?:string){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status timezone country').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const timezone=shopTimezone(shop as {timezone?:string;country?:string}),today=localYmd(new Date(),timezone),day=date??today;
  try{if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>today)throw new Error();addCalendarDays(day,0);}catch{throw new BadRequestException('Invalid performance date');}
  const {start,end}=shopDayRangeUtc(day,timezone);
  return {date:day,today,timezone,scope:'shop',asOf:new Date().toISOString(),...await this.readPeriod(shopId,start,end)};
 }
 /** Bounded explicit reporting range. Shared authority for daily, weekly and monthly digests. */
 async readPeriod(shopId:string,start:Date,end:Date){
  const tenant=requireShopObjectId(shopId);
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()-start.getTime()>32*86400000)throw new BadRequestException('Invalid performance period');
  const active=await this.shops.findOne({_id:tenant,status:'active'}).select('_id').lean().exec();
  if(!active)throw new ForbiddenException('Active shop required');
  const range={$gte:start,$lt:end};
  const [sales,expenses]=await Promise.all([
   this.orders.find({shopId:tenant,createdAt:range,status:'completed',transactionType:'sale',deletedAt:null}).select('currency total tax paymentStatus payments items.cost items.quantity refunds refundAmount refundStatus discounts discountAmount tipAmount voidOperation').sort({_id:1}).limit(LIMIT+1).lean().exec(),
   this.expenses.find({shopId:tenant,recordedAt:range}).select('currency minorAmount status').sort({_id:1}).limit(LIMIT+1).lean().exec(),
  ]);
  return profitabilityFacts(sales.slice(0,LIMIT),expenses.slice(0,LIMIT),sales.length>LIMIT,expenses.length>LIMIT);
 }
}
