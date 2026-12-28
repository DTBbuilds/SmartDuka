import {ForbiddenException,Injectable} from '@nestjs/common';
import {InjectModel} from '@nestjs/mongoose';
import {Model} from 'mongoose';
import {requireShopObjectId} from '../common/shop-record-scope';
import {cashReviewEvidence,summarizeCashReview} from './cash-outbox-review-facts';
const LIMIT=50,MAX_LINES=5000,MAX_PAYMENTS=200;
@Injectable()
export class CashOutboxReviewService{
 constructor(@InjectModel('Shop') private readonly shops:Model<any>,@InjectModel('Order') private readonly orders:Model<any>,@InjectModel('StockAdjustment') private readonly adjustments:Model<any>,@InjectModel('PaymentTransaction') private readonly payments:Model<any>){}
 async read(shopId:string){
  const tenant=requireShopObjectId(shopId),now=new Date();
  if(!await this.shops.findOne({_id:tenant,status:'active'}).select('_id').lean().exec())throw new ForbiddenException('Active shop required');
  const docs=await this.orders.find({shopId:tenant,cashOutboxCompletion:{$in:['recording','review']},deletedAt:null,status:{$ne:'void'}}).select('_id userId branchId orderNumber total currency createdAt cashOutboxCompletion cashOutboxReviewReason items').sort({createdAt:1,_id:1}).limit(LIMIT+1).lean().exec();
  const orders=docs.slice(0,LIMIT);
  const keys=orders.flatMap(o=>Array.isArray(o.items)?o.items.map((i:any)=>'sale:'+String(o._id)+':'+String(i.productId)):[]);
  const unique=[...new Set(keys)].slice(0,MAX_LINES);
  const [stock,payment]=await Promise.all([
   unique.length?this.adjustments.find({shopId:tenant,mutationId:{$in:unique}}).select('mutationId productId quantityChange reason adjustedBy').limit(MAX_LINES+1).lean<Parameters<typeof cashReviewEvidence>[1]>().exec():[],
   orders.length?this.payments.find({shopId:tenant,orderId:{$in:orders.map(o=>o._id)}}).select('orderId cashierId branchId paymentMethod amount status').limit(MAX_PAYMENTS+1).lean<Parameters<typeof cashReviewEvidence>[2]>().exec():[],
  ]);
  const limited=docs.length>LIMIT||keys.length>MAX_LINES||stock.length>MAX_LINES||payment.length>MAX_PAYMENTS;
  const rows=orders.map(o=>cashReviewEvidence(o,stock,payment,now));
  return {scope:'shop',...summarizeCashReview(rows,limited,now),rows};
 }
}
