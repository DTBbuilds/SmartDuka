import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createHash } from 'crypto';
import { Expense, ExpenseDocument, EXPENSE_CATEGORIES, EXPENSE_METHODS } from './expense.schema';
import { RecordExpenseDto } from './dto/expense.dto';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { CURRENCIES } from '../common/currency';
import { ownedRecordFilter, requireShopObjectId } from '../common/shop-record-scope';
import { addCalendarDays, localYmd, shopDayRangeUtc, shopTimezone } from '../common/shop-business-day';

export function expenseMinorAmount(amount:string,currency:string):number {
 if(typeof amount!=='string'||!/^\d{1,12}(?:\.\d{1,3})?$/.test(amount)||!Object.prototype.hasOwnProperty.call(CURRENCIES,currency))throw new BadRequestException('Invalid expense amount or currency');
 const decimals=CURRENCIES[currency].decimals;
 const [whole,fraction='']=amount.split('.');
 if(fraction.length>decimals)throw new BadRequestException('Amount exceeds currency precision');
 const minor=Number(whole)*10**decimals+Number(fraction.padEnd(decimals,'0')||'0');
 if(!Number.isSafeInteger(minor)||minor<=0)throw new BadRequestException('Expense must be a positive amount');
 return minor;
}
@Injectable()
export class ExpenseService {
 constructor(@InjectModel(Expense.name) private readonly expenses:Model<ExpenseDocument>,@InjectModel(Shop.name) private readonly shops:Model<ShopDocument>){}
 private async activeShop(shopId:string){
   const shop=await this.shops.findOne({_id:requireShopObjectId(shopId)}).select('status timezone country currency').lean().exec();
   if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
   return shop;
 }
 async record(shopId:string,actor:string,dto:RecordExpenseDto){
   const shop=await this.activeShop(shopId);
   if(!actor||typeof dto.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(dto.requestId)||!EXPENSE_CATEGORIES.includes(dto.category as any)||!EXPENSE_METHODS.includes(dto.method as any)||typeof dto.description!=='string'||!dto.description.trim()||dto.description.length>160)throw new BadRequestException('Invalid expense details');
   const tenant=requireShopObjectId(shopId);
   const minorAmount=expenseMinorAmount(dto.amount,dto.currency);
   const requestId=dto.requestId.toLowerCase();
   // Built-in _id uniqueness protects retries even when automatic index creation is disabled.
   const _id=new Types.ObjectId(createHash('sha256').update(tenant.toHexString()+':expense:'+requestId).digest('hex').slice(0,24));
   const filter={_id,shopId:tenant};
   const fields={requestId,currency:dto.currency,minorAmount,category:dto.category,method:dto.method,description:dto.description.trim(),recordedBy:actor};
   const same=(existing:ExpenseDocument)=>{
     if(Object.entries(fields).some(([key,value])=>existing.get(key)!==value))throw new ConflictException('Expense request differs from saved record');
     return existing;
   };
   const prior=await this.expenses.findOne(filter).exec();
   if(prior)return same(prior);
   if(shop.currency!==dto.currency)throw new ConflictException('Shop currency changed; refresh before recording');
   try{return await this.expenses.create({_id,shopId:tenant,...fields,recordedAt:new Date(),status:'recorded'});}
   catch(error:any){
     if(error?.code!==11000)throw error;
     const winner=await this.expenses.findOne(filter).exec();
     if(!winner)throw new ConflictException('Expense request unavailable');
     return same(winner);
   }
 }
 async list(shopId:string,date?:string){
   const shop=await this.activeShop(shopId);
   const timezone=shopTimezone(shop as {timezone?:string;country?:string});
   const today=localYmd(new Date(),timezone);
   const day=date??today;
   try{if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day>today)throw new Error();addCalendarDays(day,0);}catch{throw new BadRequestException('Invalid journal date');}
   const {start,end}=shopDayRangeUtc(day,timezone);
   const entries=await this.expenses.find({shopId:requireShopObjectId(shopId),recordedAt:{$gte:start,$lt:end}}).sort({recordedAt:-1,_id:-1}).limit(201).lean().exec();
   return {date:day,today,timezone,currency:shop.currency,hasMore:entries.length>200,entries:entries.slice(0,200)};
 }
 async correct(shopId:string,actor:string,id:string,reason:string){
   await this.activeShop(shopId);
   if(!actor||typeof reason!=='string'||!reason.trim()||reason.length>160)throw new BadRequestException('Correction reason required');
   const filter=ownedRecordFilter(shopId,id);
   const updated=await this.expenses.findOneAndUpdate({...filter,status:'recorded'},{$set:{status:'voided',voidReason:reason.trim(),voidedBy:actor,voidedAt:new Date()}},{new:true,runValidators:true}).exec();
   if(updated)return updated;
   const prior=await this.expenses.findOne(filter).exec();
   if(!prior)throw new NotFoundException('Expense not found');
   if(prior.status==='voided'&&prior.voidReason===reason.trim()&&prior.voidedBy===actor)return prior;
   throw new ConflictException('Expense already corrected');
 }
}
