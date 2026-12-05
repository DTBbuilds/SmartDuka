import { localYmd } from '../../common/shop-business-day';
type Product={_id:unknown;name:string;stock?:number;expiryDate?:Date;batchNumber?:string;unitOfMeasure?:string;branchId?:unknown;branchInventory?:unknown;variants?:unknown[]};
type Adjustment={_id:unknown;productId:unknown;quantityChange?:number;reason?:string;mutationId?:string;createdAt?:Date};
type Count={_id:unknown;productId:unknown;systemQuantity?:number;physicalCount?:number;variance?:number;reconciliationDate?:Date};
const valid=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER;
const date=(d:unknown):d is Date=>d instanceof Date&&Number.isFinite(d.getTime());
export function expiryEvidence(p:Product,today:string,timezone:string,separate:boolean){
 if(!date(p.expiryDate))return null;
 // Date-only imports are commonly persisted at UTC midnight. Preserve
 // that literal date label; non-midnight timestamps are ambiguous and
 // are surfaced for review instead of making a shelf-life assertion.
 const iso=p.expiryDate.toISOString();
 const dateOnly=iso.endsWith('T00:00:00.000Z');
 const expiryDay=dateOnly?iso.slice(0,10):localYmd(p.expiryDate,timezone);
 const days=(Date.parse(expiryDay+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
 if(days>30)return null;
 const b=p.branchInventory;
 const scope=separate||p.branchId!=null||!!p.variants?.length||(b!=null&&(typeof b!=='object'||Array.isArray(b)||Object.keys(b).length>0));
 const stock=!scope&&valid(p.stock)&&p.stock>=0?p.stock:null;
 if(stock===0)return null;
 const flags=['product_level_date_not_batch_ledger'];
 if(scope)flags.push('stock_scope');else if(stock===null)flags.push('stock_unknown');
 if(!dateOnly)flags.push('date_semantics');
 const state=!dateOnly?'date_review':days<0?'past_date':days<=7?'within_7':'within_30';
 return {id:String(p._id),name:p.name,batchNumber:p.batchNumber??null,recordedDate:expiryDay,days:dateOnly?days:null,stock,unit:p.unitOfMeasure??null,state,flags};
}
export function adjustmentEvidence(rows:Adjustment[],products:Map<string,string>){
 const counts=new Map<string,number>();
 for(const r of rows)if(r.mutationId)counts.set(r.mutationId,(counts.get(r.mutationId)??0)+1);
 return rows.map(r=>{
  const flags:string[]=[];
  const name=products.get(String(r.productId));
  if(!name)flags.push('product_unavailable');
  if(!r.mutationId)flags.push('legacy_identity');
  else if((counts.get(r.mutationId)??0)>1)flags.push('duplicate_identity');
  if(!valid(r.quantityChange)||r.quantityChange>=0)flags.push('quantity_review');
  return {id:String(r._id),productId:String(r.productId),name:name??'Unavailable product',reason:r.reason??'unknown',quantityChange:valid(r.quantityChange)?r.quantityChange:null,date:date(r.createdAt)?r.createdAt.toISOString():null,flags};
 });
}
export function countEvidence(rows:Count[],products:Map<string,string>){
 return rows.map(r=>{
  const flags:string[]=[];
  const name=products.get(String(r.productId));if(!name)flags.push('product_unavailable');
  const validCounts=valid(r.systemQuantity)&&r.systemQuantity>=0&&valid(r.physicalCount)&&r.physicalCount>=0;
  const computed=validCounts?r.physicalCount!-r.systemQuantity!:null;
  if(computed===null||!valid(r.variance)||Math.abs(computed-r.variance)>1e-9)flags.push('variance_review');
  return {id:String(r._id),productId:String(r.productId),name:name??'Unavailable product',system:validCounts?r.systemQuantity:null,physical:validCounts?r.physicalCount:null,variance:flags.includes('variance_review')?null:r.variance,date:date(r.reconciliationDate)?r.reconciliationDate.toISOString():null,flags};
 });
}
