import { BadRequestException, Injectable } from '@nestjs/common';
import { DemandEvidenceService } from './demand-evidence.service';
import { ReplenishmentReviewService } from './replenishment-review.service';
import { requireShopObjectId } from '../common/shop-record-scope';
import { purchaseScenario } from './purchase-planning-facts';
@Injectable()
export class PurchasePlanningService{
 constructor(private readonly demand:DemandEvidenceService,private readonly restock:ReplenishmentReviewService){}
 async read(shopId:string,raw?:string){
  requireShopObjectId(shopId);
  if(raw!==undefined&&!['0','7','14'].includes(raw))throw new BadRequestException('Coverage target must be 0, 7 or 14 days');
  const coverDays=Number(raw??'7') as 0|7|14;
  const [d,r]=await Promise.all([this.demand.read(shopId,true),this.restock.read(shopId,true)]);
  const complete=d.complete&&!d.catalogLimited&&!r.catalogLimited&&r.pendingAvailable;
  const byId=new Map(r.rows.map(row=>[row.id,row]));
  const joined=d.rows.map(row=>purchaseScenario(row,byId.get(row.id),coverDays,complete));
  // Prioritize known shortage, not large nominal quantities across products.
  const rows=joined.sort((a,b)=>Number((b.quantity??0)>0)-Number((a.quantity??0)>0)||(a.daysOfStock??Infinity)-(b.daysOfStock??Infinity)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {scope:'shared-purchase-scenario',from:d.from,through:d.through,coverDays,complete,asOf:new Date().toISOString(),reviewed:joined.length,resultsLimited:rows.length>200,rows:rows.slice(0,200)};
 }
}
