import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Product,ProductDocument } from '../inventory/schemas/product.schema';
import { Branch,BranchDocument } from '../branches/branch.schema';
import { Shop,ShopDocument } from '../shops/schemas/shop.schema';
import { requireShopObjectId } from '../common/shop-record-scope';
import { formatMoney,CURRENCIES } from '../common/currency';
import { DemandEvidenceService } from '../reorder/demand-evidence.service';
import { InventoryRiskService } from '../inventory/services/inventory-risk.service';
import { WriteOffService } from '../inventory/services/write-off.service';
import type { ReplenishmentReviewService } from '../reorder/replenishment-review.service';
import { catalogCostSnapshot,observedStockSignals } from './digest-inventory-facts';
import type { InventorySignals } from '../ai/services/report-intelligence';
type Review=Awaited<ReturnType<ReplenishmentReviewService['read']>>;
export type InventoryDigest={asOf:string;rows:Array<{label:string;value:string}>;reminders:string[];signals?:InventorySignals};
const LIMIT=2000;
const known=(c:string)=>Object.prototype.hasOwnProperty.call(CURRENCIES,c);
const count=(n:number,limited:boolean)=>limited?'At least '+n:String(n);
@Injectable()
export class DigestInventoryService{
 constructor(
  @InjectModel(Product.name)private readonly products:Model<ProductDocument>,
  @InjectModel(Branch.name)private readonly branches:Model<BranchDocument>,
  @InjectModel(Shop.name)private readonly shops:Model<ShopDocument>,
  private readonly demand:DemandEvidenceService,private readonly risk:InventoryRiskService,private readonly writeOffs:WriteOffService,
 ){}
 async read(shopId:string,review:Review|null):Promise<InventoryDigest>{
  const tenant=requireShopObjectId(shopId);
  const signals:InventorySignals={stockouts:null,lowStock:null,stockLimited:true,expiry:null,expiryLimited:true,noSales:null,coverageRisk:null,demandLimited:true,writeoffs:null,lossLimited:true,costUnknown:null};
  const out:InventoryDigest={asOf:new Date().toISOString(),rows:[],reminders:[],signals};
  const add=(label:string,value:string)=>out.rows.push({label,value});
  const [valuation,demand,risk,loss]=await Promise.all([
   (async()=>{
    const shop=await this.shops.findOne({_id:tenant,status:'active'}).select('currency').lean().exec();
    if(!shop)return null;
    const [p,b]=await Promise.all([
     this.products.find({shopId:tenant,status:'active',deletedAt:null,isService:{$ne:true}}).select('stock cost branchId branchInventory variants').sort({_id:1}).limit(LIMIT+1).lean().exec(),
     this.branches.exists({shopId:tenant,status:'active',inventoryType:{$ne:'shared'}}).exec()
    ]);
    return catalogCostSnapshot(p.slice(0,LIMIT),shop.currency,p.length>LIMIT,!!b);
   })().catch(()=>null),
   this.demand.read(shopId,true).catch(()=>null),this.risk.read(shopId).catch(()=>null),this.writeOffs.report(shopId).catch(()=>null),
  ]);
  if(review){
   const limited=review.catalogLimited||review.resultsLimited||review.hasSeparateBranches||review.rows.some(r=>r.state==='review');
   signals.stockouts=review.rows.filter(r=>r.state==='out_of_stock').length;signals.lowStock=review.rows.filter(r=>r.state==='low_stock'||r.state==='reorder_point').length;signals.stockLimited=limited;
   add('Out-of-stock records',count(signals.stockouts,limited));
   add('Low-stock / reorder records',count(review.rows.filter(r=>r.state==='low_stock'||r.state==='reorder_point').length,limited));
   if(review.rows.some(r=>['out_of_stock','low_stock','reorder_point'].includes(r.state)))out.reminders.push('Review physical stock and pending purchases before replenishing flagged products.');
  }else add('Stock alerts','Unavailable');
  if(valuation){
   signals.costUnknown=!valuation.complete;
   add('Current catalogue records reviewed',count(valuation.scanned,valuation.limited));
   add('Indicative catalogue stock cost',valuation.value!==null&&valuation.currency?formatMoney(valuation.value,valuation.currency):'Unavailable / incomplete evidence');
   add('Cost snapshot coverage',valuation.valued+' of '+valuation.scanned+' records');
   if(valuation.unknown||valuation.scopeReview||valuation.limited)out.reminders.push('Review missing product costs, stock quantities and branch or variant scope before relying on valuation.');
   if(valuation.value!==null)out.reminders.push('Catalogue stock cost uses current recorded product costs in the shop currency, not FIFO, weighted average or an accounting closing balance.');
  }else add('Indicative catalogue stock cost','Unavailable');
  if(demand){
   const limited=demand.catalogLimited||demand.ordersLimited||!demand.complete||demand.rows.some(r=>r.observedUnits===null||r.averageDaily===null||r.stock===null);
   const s=observedStockSignals(demand.rows);
   signals.noSales=s.noSales;signals.coverageRisk=s.coverage.length;signals.demandLimited=limited;
   add('Sales history window',demand.from+' to '+demand.through);
   add('In-stock records without observed sales',count(s.noSales,limited));
   add('Stock coverage below recorded lead time',count(s.coverage.length,limited));
   for(const x of s.best)add('Top observed seller ('+x.unit+')',x.row.name.slice(0,90)+' — '+x.row.observedUnits+' '+x.unit);
   for(const r of s.coverage.slice(0,3))add('Coverage review',r.name.slice(0,90)+' — '+r.daysOfStock+' days (historical rate)');
   if(s.noSales>0)out.reminders.push('Review in-stock products with no observed sales in the last 30 completed days before buying more.');
   if(s.coverage.length>0)out.reminders.push('Review items whose indicative stock coverage is shorter than recorded lead time. Historical sales do not predict future demand.');
   if(limited)out.reminders.push('Demand evidence is limited; counts are lower bounds for reviewed records, not whole-shop totals.');
  }else add('30-day demand analysis','Unavailable');
  if(risk?.expiry.available){
   const rows=risk.expiry.rows.filter(r=>r.state==='past_date'||r.state==='within_7');
   signals.expiry=rows.length;signals.expiryLimited=risk.expiry.limited||risk.expiry.rows.some(r=>r.stock===null||r.state==='date_review');
   add('Expiry records passed / within 7 days',count(rows.length,signals.expiryLimited));
   if(rows.length)out.reminders.push('Verify recorded expiry dates against physical labels and quantities.');
  }else add('Expiry review','Unavailable');
  if(loss){
   signals.writeoffs=loss.rows.length;signals.lossLimited=loss.limited||loss.totals===null;
   add('Recorded write-offs (recent 30 local days)',count(loss.rows.length,loss.limited));
   const totals=loss.totals;
   if(!totals)add('Recorded write-off cost','Unavailable / requires review');
   else{
    const rows=Object.entries(totals);
    const valid=rows.every(([c,v])=>known(c)&&v.decimals===CURRENCIES[c].decimals&&Number.isSafeInteger(v.minor)&&v.minor>=0);
    add('Recorded valued write-off cost',valid?(rows.length?rows.map(([c,v])=>formatMoney(v.minor/10**v.decimals,c)).join(' / '):'No valued records'):'Requires review');
    add('Unvalued write-off records',String(rows.reduce((n,[,v])=>n+v.unvalued,0)));
   }
   add('Legacy unvalued loss adjustments',String(loss.legacyUnvaluedRecords));
   if(loss.rows.length||loss.legacyUnvaluedRecords)out.reminders.push('Review inventory write-offs and unvalued loss adjustments; do not deduct them again from sale costs without reconciliation.');
  }else add('Write-off review','Unavailable');
  return out;
 }
}
