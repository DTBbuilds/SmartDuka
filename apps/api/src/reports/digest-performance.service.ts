import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Order,OrderDocument } from '../sales/schemas/order.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { comparisonWindows,compareSales,unavailableComparison } from '../ai/services/report-intelligence';
import type { ReportMetrics } from './report-renderer.service';
const LIMIT=12000;
@Injectable()
export class DigestPerformanceService{
 constructor(@InjectModel(Order.name)private readonly orders:Model<OrderDocument>){}
 async compare(shopId:string,metrics:ReportMetrics){
  const tenant=requireShopObjectId(shopId);
  const windows=comparisonWindows(metrics.periodStart,metrics.periodEnd,metrics.timezone,metrics.frequency,metrics.generatedAt);
  if(!windows)return unavailableComparison('A completed, shop-local calendar period is required for comparison.');
  const docs=await this.orders.find({shopId:tenant,status:'completed',transactionType:'sale',deletedAt:null,$or:windows.map(w=>({createdAt:{$gte:w.start,$lt:w.end}}))}).select('createdAt currency total tax voidOperation').sort({_id:1}).limit(LIMIT+1).lean().exec();
  return compareSales(windows,docs.slice(0,LIMIT),metrics.currency,metrics.orders,metrics.billedRevenue,docs.length>LIMIT);
 }
}
