import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Shop,ShopDocument } from '../shops/schemas/shop.schema';
import { Product,ProductDocument } from '../inventory/schemas/product.schema';
import { Order,OrderDocument } from '../sales/schemas/order.schema';
import { Branch,BranchDocument } from '../branches/branch.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { addCalendarDays,localYmd,shopDayRangeUtc,shopTimezone } from '../common/shop-business-day';
import { demandEvidence } from './demand-evidence-facts';
const PRODUCT_LIMIT=2000,ORDER_LIMIT=10000,DAYS=30;
@Injectable()
export class DemandEvidenceService{
 constructor(@InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,@InjectModel(Product.name) private readonly products:Model<ProductDocument>,@InjectModel(Order.name) private readonly orders:Model<OrderDocument>,@InjectModel(Branch.name) private readonly branches:Model<BranchDocument>){}
 async read(shopId:string,forPlanning=false){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status timezone country').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const timezone=shopTimezone(shop as {timezone?:string;country?:string}),today=localYmd(new Date(),timezone);
  const from=addCalendarDays(today,-DAYS),through=addCalendarDays(today,-1);
  const start=shopDayRangeUtc(from,timezone).start,end=shopDayRangeUtc(today,timezone).start;
  const [products,orders,separate]=await Promise.all([
   this.products.find({shopId:tenant,status:'active',deletedAt:null,isService:{$ne:true}}).select('name stock createdAt branchId branchInventory variants unitOfMeasure leadTimeDays').sort({_id:1}).limit(PRODUCT_LIMIT+1).lean().exec(),
   this.orders.find({shopId:tenant,status:'completed',transactionType:'sale',deletedAt:null,createdAt:{$gte:start,$lt:end}}).select('createdAt paymentStatus refundAmount refundStatus refunds voidOperation items.productId items.quantity items.unitOfMeasure').sort({_id:1}).limit(ORDER_LIMIT+1).lean().exec(),
   this.branches.exists({shopId:tenant,status:'active',inventoryType:{$ne:'shared'}}).exec(),
  ]);
  const facts=demandEvidence(products.slice(0,PRODUCT_LIMIT),orders.slice(0,ORDER_LIMIT),{start,end,timezone,days:DAYS},orders.length>ORDER_LIMIT,!!separate);
  const rows=facts.rows.sort((a,b)=>Number(b.leadTimeRisk)-Number(a.leadTimeRisk)||Number(a.stock!==0)-Number(b.stock!==0)||(a.daysOfStock??Infinity)-(b.daysOfStock??Infinity)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {scope:'shop-observed-sales',from,through,days:DAYS,timezone,asOf:new Date().toISOString(),catalogScanned:Math.min(products.length,PRODUCT_LIMIT),catalogLimited:products.length>PRODUCT_LIMIT,ordersScanned:Math.min(orders.length,ORDER_LIMIT),ordersLimited:orders.length>ORDER_LIMIT,complete:facts.complete,invalidOrders:facts.invalidOrders,excludedOrders:facts.excludedOrders,resultsLimited:rows.length>200,rows:forPlanning?rows:rows.slice(0,200)};
 }
}
