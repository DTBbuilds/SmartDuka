import { Injectable, BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { createHash } from 'crypto';
import { Product, ProductDocument } from '../schemas/product.schema';
import { StockAdjustment, StockAdjustmentDocument } from '../schemas/stock-adjustment.schema';
import { ownedRecordFilter, requireShopObjectId } from '../../common/shop-record-scope';
import { CURRENCIES } from '../../common/currency';
import { shopTimezone, localYmd, addCalendarDays, shopDayRangeUtc } from '../../common/shop-business-day';
import { stocktakeScopeAllowed, validateStocktakeIntent } from '../stocktake-facts';

const reasons=['expired','damaged','spoiled','theft','missing','other'] as const;
const validCurrency=(x:unknown):x is string=>typeof x==='string'&&Object.prototype.hasOwnProperty.call(CURRENCIES,x);
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export function recordedCostMinor(cost:unknown,currency:string):number|null {
 if(!validCurrency(currency)||typeof cost!=='number'||!Number.isFinite(cost)||cost<=0)return null;
 const scaled=cost*10**CURRENCIES[currency].decimals,rounded=Math.round(scaled);
 // Zero is the legacy default, not proof of a free purchase. Reject excess precision.
 return Number.isSafeInteger(rounded)&&rounded>0&&Math.abs(scaled-rounded)<1e-6?rounded:null;
}
function validate(body:any){
 if(!body||!whole(body.quantity)||body.quantity===0||!reasons.includes(body.reason)||!validCurrency(body.currency)||!(body.unitCostMinor===null||(whole(body.unitCostMinor)&&body.unitCostMinor>0)))throw new BadRequestException('Valid quantity, loss reason and valuation snapshot required');
 const intent=validateStocktakeIntent(body.quantity,body,body.notes);
 if(body.quantity>intent.systemQuantity||body.reason==='other'&&!intent.notes)throw new BadRequestException('Quantity exceeds snapshot or other reason requires notes');
 return {...intent,quantity:body.quantity as number,reason:body.reason as typeof reasons[number],currency:body.currency as string,unitCostMinor:body.unitCostMinor as number|null};
}
@Injectable()
export class WriteOffService {
 constructor(@InjectModel(Product.name) private readonly products:Model<ProductDocument>,@InjectModel(StockAdjustment.name) private readonly audits:Model<StockAdjustmentDocument>){}
 private async shop(shopId:string,session?:ClientSession){
  const tenant=requireShopObjectId(shopId),options=session?{session}:{};
  const shop=await this.products.db.collection('shops').findOne({_id:tenant,status:'active'},options);
  if(!shop)throw new ForbiddenException('Active shop required');
  if(!validCurrency(shop.currency))throw new ConflictException('Explicit supported shop currency required');
  return shop;
 }
 private async snapshot(shopId:string,productId:string,session?:ClientSession){
  const scope=ownedRecordFilter(shopId,productId),shop=await this.shop(shopId,session),options=session?{session}:{};
  if(await this.products.db.collection('branches').findOne({shopId:scope.shopId,status:'active',inventoryType:{$ne:'shared'}},options))throw new ConflictException('Separate branch stock is unsupported');
  const q=this.products.findOne({...scope,status:'active',deletedAt:null});
  if(session)q.session(session);
  const p=await q.lean().exec();
  if(!p)throw new NotFoundException('Product not found');
  if(!stocktakeScopeAllowed(p)||p.batchNumber||p.lotNumber)throw new ConflictException('Shared whole-piece non-batch stock required');
  const currency=shop.currency as string;
  return {productId:String(p._id),name:p.name,systemQuantity:p.stock!,observedUpdatedAt:p.updatedAt!.toISOString(),currency,currencyDecimals:CURRENCIES[currency].decimals,unitCostMinor:recordedCostMinor(p.cost,currency)};
 }
 getSnapshot(shopId:string,productId:string){return this.snapshot(shopId,productId);}
 async record(shopId:string,actorId:string,productId:string,body:unknown){
  const scope=ownedRecordFilter(shopId,productId),tenant=scope.shopId;
  if(typeof actorId!=='string'||!/^[a-f0-9]{24}$/i.test(actorId))throw new BadRequestException('Valid actor required');
  const v=validate(body),actor=new Types.ObjectId(actorId);
  const id=new Types.ObjectId(createHash('sha256').update(String(tenant)+':writeoff:'+v.requestId).digest('hex').slice(0,24));
  const loss=v.unitCostMinor===null?null:v.unitCostMinor*v.quantity;
  if(loss!==null&&!Number.isSafeInteger(loss))throw new BadRequestException('Loss value exceeds safe precision');
  const lookup=()=>this.audits.findOne({_id:id,shopId:tenant}).exec();
  const witness=(r:StockAdjustmentDocument)=>{
   if(String(r.productId)!==String(scope._id)||String(r.adjustedBy)!==String(actor)||r.writeOffRequestId!==v.requestId||r.quantityChange!==-v.quantity||r.lossReason!==v.reason||r.stockBefore!==v.systemQuantity||r.observedUpdatedAt?.toISOString()!==v.observedUpdatedAt||r.currencySnapshot!==v.currency||r.unitCostMinor!==v.unitCostMinor||r.lossMinor!==loss||(r.notes??'')!==v.notes)throw new ConflictException('Write-off request differs from recorded intent');
   return {id:String(r._id),requestId:r.writeOffRequestId,actorId:String(r.adjustedBy),productId:String(r.productId),quantity:-r.quantityChange,reason:r.lossReason,stockBefore:r.stockBefore,currency:r.currencySnapshot,currencyDecimals:r.currencyDecimals,unitCostMinor:r.unitCostMinor,lossMinor:r.lossMinor,observedUpdatedAt:r.observedUpdatedAt?.toISOString(),notes:r.notes??''};
  };
  const prior=await lookup();if(prior)return witness(prior);
  const session=await this.products.db.startSession();
  try{
   await session.withTransaction(async()=>{
    const replay=await this.audits.findOne({_id:id,shopId:tenant}).session(session).exec();if(replay){witness(replay);return;}
    const s=await this.snapshot(shopId,productId,session);
    if(s.systemQuantity!==v.systemQuantity||s.observedUpdatedAt!==v.observedUpdatedAt||s.currency!==v.currency||s.unitCostMinor!==v.unitCostMinor)throw new ConflictException('Stock or valuation snapshot changed; review again');
    // Serialize currency changes against the actual shop document. Incrementing
    // a version is unnecessary: the first lock is a real write; subsequent
    // write-offs cannot change currency through the guarded update path.
    const lock=await this.products.db.collection('shops').updateOne({_id:tenant,status:'active',currency:v.currency},{$set:{writeOffCurrencyLocked:true}},{session});
    if(lock.matchedCount!==1)throw new ConflictException('Shop currency changed; review again');
    const changed=await this.products.updateOne({...scope,status:'active',deletedAt:null,stock:v.systemQuantity,updatedAt:new Date(v.observedUpdatedAt)},{$set:{stock:v.systemQuantity-v.quantity,updatedAt:new Date(Math.max(Date.now(),Date.parse(v.observedUpdatedAt)+1))}},{session,timestamps:false,runValidators:true}).exec();
    if(changed.modifiedCount!==1)throw new ConflictException('Stock changed; review again');
    await this.audits.create([{_id:id,shopId:tenant,productId:scope._id,adjustedBy:actor,quantityChange:-v.quantity,reason:v.reason==='damaged'?'damage':'loss',mutationId:'writeoff:'+String(id),writeOffRequestId:v.requestId,lossReason:v.reason,productNameSnapshot:s.name,stockBefore:s.systemQuantity,observedUpdatedAt:new Date(v.observedUpdatedAt),currencySnapshot:s.currency,currencyDecimals:s.currencyDecimals,unitCostMinor:s.unitCostMinor,lossMinor:loss,notes:v.notes||undefined}],{session});
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
  }catch(error){const winner=await lookup();if(winner)return witness(winner);throw error;}finally{await session.endSession();}
  const saved=await lookup();if(!saved)throw new ConflictException('Write-off commit unconfirmed; retry identical request');return witness(saved);
 }
 async report(shopId:string){
  const tenant=requireShopObjectId(shopId),shop=await this.shop(shopId),timezone=shopTimezone(shop as {timezone?:string;country?:string});
  const now=new Date(),today=localYmd(now,timezone),from=addCalendarDays(today,-29),range={$gte:shopDayRangeUtc(from,timezone).start,$lte:now};
  const docs=await this.audits.find({shopId:tenant,writeOffRequestId:{$exists:true},createdAt:range}).sort({createdAt:-1,_id:-1}).limit(201).lean().exec();
  const limited=docs.length>200,rows=docs.slice(0,200);
  const totals:Record<string,{decimals:number;minor:number;unvalued:number}>={};let invalid=false;
  for(const r of rows){
   const c=r.currencySnapshot,d=r.currencyDecimals,n=r.lossMinor,u=r.unitCostMinor,q=-r.quantityChange;
   if(!validCurrency(c)||!whole(d)||d>6||!whole(q)||q===0||!(n===null&&u===null||whole(n)&&whole(u)&&u>0&&n===u*q)){invalid=true;continue;}
   const t=totals[c]??(totals[c]={decimals:d,minor:0,unvalued:0});
   if(t.decimals!==d){invalid=true;continue;}
   if(n===null)t.unvalued++;else if(Number.isSafeInteger(t.minor+n))t.minor+=n;else invalid=true;
  }
  const legacy=await this.audits.countDocuments({shopId:tenant,reason:{$in:['damage','loss']},writeOffRequestId:{$exists:false},createdAt:range}).exec();
  return {scope:'recorded-writeoffs',timezone,from,today,asOf:now.toISOString(),limited,totals:limited||invalid?null:totals,legacyUnvaluedRecords:legacy,rows:rows.map(r=>({id:String(r._id),productName:r.productNameSnapshot,productId:String(r.productId),quantity:-r.quantityChange,reason:r.lossReason,currency:r.currencySnapshot,decimals:r.currencyDecimals,unitCostMinor:r.unitCostMinor,lossMinor:r.lossMinor,notes:r.notes??'',date:(r as any).createdAt}))};
 }
}
