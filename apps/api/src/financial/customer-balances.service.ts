import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { Invoice, InvoiceDocument } from '../sales/schemas/invoice.schema';
import { Order, OrderDocument } from '../sales/schemas/order.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { reviewBalance } from './customer-balance-facts';

@Injectable()
export class CustomerBalancesService {
 constructor(
  @InjectModel(Shop.name) private readonly shops:Model<ShopDocument>,
  @InjectModel(Invoice.name) private readonly invoices:Model<InvoiceDocument>,
  @InjectModel(Order.name) private readonly orders:Model<OrderDocument>,
 ){}
 async read(shopId:string){
  const tenant=requireShopObjectId(shopId);
  const shop=await this.shops.findOne({_id:tenant}).select('status currency').lean().exec();
  if(!shop||shop.status!=='active')throw new ForbiddenException('Active shop required');
  const [invoices,orders,linkedInvoiceCount]=await Promise.all([
    this.invoices.find({shopId:tenant,type:'sale',orderId:null,status:{$in:['sent','viewed','overdue']}}).select('invoiceNumber customerName type orderId repaymentRevision currency currencySource total amountPaid amountDue payments status paymentStatus dueDate').sort({dueDate:1,_id:1}).limit(201).lean().exec(),
    this.orders.find({shopId:tenant,transactionType:'sale',deletedAt:null,$or:[{status:'pending'},{status:'completed',paymentStatus:{$in:['partial','unpaid']}}]}).select('orderNumber customerName currency total payments refunds status paymentStatus').sort({createdAt:-1,_id:-1}).limit(201).lean().exec(),
    this.invoices.countDocuments({shopId:tenant,type:'sale',orderId:{$exists:true,$ne:null},status:{$in:['sent','viewed','overdue']}}).exec(),
  ]);
  return {asOf:new Date().toISOString(),scope:'shop',invoiceTruncated:invoices.length>200,orderTruncated:orders.length>200,linkedInvoiceCount,
   invoices:invoices.slice(0,200).map(r=>reviewBalance(r,'invoice',shop.currency)),
   orders:orders.slice(0,200).map(r=>reviewBalance(r,'order',shop.currency))};
 }
}
