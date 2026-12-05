import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
export const EXPENSE_CATEGORIES = ['rent','utilities','transport','supplies','services','other'] as const;
export const EXPENSE_METHODS = ['cash','bank','card','mobile_money','other'] as const;
@Schema({timestamps:true})
export class Expense {
 @Prop({type:Types.ObjectId,required:true,immutable:true}) shopId:Types.ObjectId;
 @Prop({required:true,immutable:true}) requestId:string;
 @Prop({required:true,immutable:true}) currency:string;
 @Prop({required:true,min:1,immutable:true}) minorAmount:number;
 @Prop({required:true,enum:EXPENSE_CATEGORIES,immutable:true}) category:string;
 @Prop({required:true,enum:EXPENSE_METHODS,immutable:true}) method:string;
 @Prop({required:true,maxlength:160,immutable:true}) description:string;
 @Prop({required:true,immutable:true}) recordedBy:string;
 @Prop({required:true,immutable:true}) recordedAt:Date;
 @Prop({enum:['recorded','voided'],default:'recorded'}) status:'recorded'|'voided';
 @Prop() voidReason?:string;
 @Prop() voidedBy?:string;
 @Prop() voidedAt?:Date;
}
export type ExpenseDocument=HydratedDocument<Expense>;
export const ExpenseSchema=SchemaFactory.createForClass(Expense);
ExpenseSchema.index({shopId:1,recordedAt:-1});
