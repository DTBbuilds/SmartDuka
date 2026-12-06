import { Injectable, ForbiddenException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop,ShopDocument } from '../../shops/schemas/shop.schema';
import { Branch,BranchDocument } from '../../branches/branch.schema';
import { Product,ProductDocument } from '../schemas/product.schema';
import { StockAdjustment,StockAdjustmentDocument } from '../schemas/stock-adjustment.schema';
import { StockReconciliation,StockReconciliationDocument } from '../schemas/stock-reconciliation.schema';
import { requireShopObjectId } from '../../common/shop-record-scope';
import { shopTimezone,localYmd,addCalendarDays,shopDayRangeUtc } from '../../common/shop-business-day';
import { expiryEvidence,adjustmentEvidence,countEvidence } from './inventory-risk-facts';
const LIMIT=200;
@Injectable()
export class InventoryRiskService{
 private readonly logger=new Logger(InventoryRiskService.name);
 constructor(@InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,@InjectModel(Branch.name) private readonly branches:Model<BranchDocument>,@InjectModel(Product.name) private readonly products:Model<ProductDocument>,@InjectModel(StockAdjustment.name) private readonly adjustments:Model<StockAdjustmentDocument>,@InjectModel(StockReconciliation.name) private readonly counts:Model<StockReconciliationDocument>){}
 async read(shopId:string){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status timezone country').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const timezone=shopTimezone(shop as {timezone?:string;country?:string}),now=new Date(),today=localYmd(now,timezone),from=addCalendarDays(today,-29);
  const start=shopDayRangeUtc(from,timezone).start;
  const range={$gte:start,$lte:now};
  const read=async<T>(label:string,fn:()=>Promise<{rows:T[];limited:boolean}>)=>{
   try{return {available:true,...await fn()};}catch{this.logger.warn('Inventory risk source unavailable: '+label);return {available:false,rows:[] as T[],limited:false};}
  };
  const names=async(ids:unknown[])=>{
   const unique=[...new Set(ids.map(String))].filter(x=>/^[a-f0-9]{24}$/i.test(x)).map(x=>new Types.ObjectId(x));
   const docs=await this.products.find({shopId:tenant,_id:{$in:unique}}).select('name').lean().exec();
   return new Map(docs.map(p=>[String(p._id),p.name]));
  };
  const [expiry,adjustments,counts]=await Promise.all([
   read('expiry',async()=>{
    const [docs,separate]=await Promise.all([
     this.products.find({shopId:tenant,status:'active',deletedAt:null,isService:{$ne:true},expiryDate:{$type:'date',$lt:new Date(addCalendarDays(today,32)+'T00:00:00Z')}}).select('name stock expiryDate batchNumber unitOfMeasure branchId branchInventory variants').sort({expiryDate:1,_id:1}).limit(LIMIT+1).lean().exec(),
     this.branches.exists({shopId:tenant,status:'active',inventoryType:{$ne:'shared'}}).exec(),
    ]);
    return {limited:docs.length>LIMIT,rows:docs.slice(0,LIMIT).flatMap(p=>{const row=expiryEvidence(p,today,timezone,!!separate);return row?[row]:[];})};
   }),
   read('adjustment',async()=>{
    const docs=await this.adjustments.find({shopId:tenant,reason:{$in:['damage','loss']},createdAt:range}).select('productId reason quantityChange mutationId createdAt').sort({createdAt:-1,_id:-1}).limit(LIMIT+1).lean().exec();
    const rows=docs.slice(0,LIMIT);
    return {limited:docs.length>LIMIT,rows:adjustmentEvidence(rows,await names(rows.map(r=>r.productId)))};
   }),
   read('count',async()=>{
    const docs=await this.counts.find({shopId:tenant,reconciliationDate:range,variance:{$ne:0}}).select('productId systemQuantity physicalCount variance reconciliationDate').sort({reconciliationDate:-1,_id:-1}).limit(LIMIT+1).lean().exec();
    const rows=docs.slice(0,LIMIT);
    return {limited:docs.length>LIMIT,rows:countEvidence(rows,await names(rows.map(r=>r.productId)))};
   }),
  ]);
  return {scope:'inventory-risk',today,from,timezone,asOf:now.toISOString(),expiry,adjustments,counts};
 }
}
