import { localYmd } from '../common/shop-business-day';

type ProductEvidence={_id:unknown;name:string;stock?:number;createdAt?:Date;branchId?:unknown;branchInventory?:unknown;variants?:unknown[];unitOfMeasure?:string;leadTimeDays?:number};
type SaleEvidence={createdAt?:Date;paymentStatus?:string;refunds?:unknown[];refundAmount?:number;refundStatus?:string;voidOperation?:unknown;items?:{productId?:unknown;quantity?:number;unitOfMeasure?:string}[]};
const validQuantity=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
const id=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{24}$/i.test(x)?x.toLowerCase():null;
const date=(x:unknown):x is Date=>x instanceof Date&&Number.isFinite(x.getTime());
export function demandEvidence(products:ProductEvidence[],orders:SaleEvidence[],period:{start:Date;end:Date;timezone:string;days:number},limited:boolean,separate:boolean){
 const evidence=new Map(products.map(p=>[String(p._id),{units:0,days:new Set<string>(),orders:0,uncertain:false}]));
 const productUnits=new Map(products.map(p=>[String(p._id),p.unitOfMeasure]));
 let invalidOrders=0,excludedOrders=0;
 for(const order of orders){
  if(!date(order.createdAt)||order.createdAt<period.start||order.createdAt>=period.end||!Array.isArray(order.items)||order.items.length===0||order.items.some(i=>!id(i.productId))){invalidOrders++;continue;}
  const adjusted=order.paymentStatus!=='paid'||!!order.voidOperation||!!order.refunds?.length||(order.refundAmount??0)!==0||(!!order.refundStatus&&order.refundStatus!=='not_refunded');
  if(adjusted)excludedOrders++;
  const day=localYmd(order.createdAt,period.timezone),seen=new Set<string>();
  for(const item of order.items){
   const key=id(item.productId)!;
   const e=evidence.get(key);if(!e)continue;
   const expectedUnit=productUnits.get(key);
   if(adjusted||!validQuantity(item.quantity)||item.quantity===0||(item.unitOfMeasure!==undefined&&item.unitOfMeasure!==expectedUnit)||(expectedUnit==='piece'&&!Number.isSafeInteger(item.quantity))){e.uncertain=true;continue;}
   const sum=e.units+item.quantity;
   if(!validQuantity(sum)){e.uncertain=true;continue;}
   e.units=sum;e.days.add(day);
   if(!seen.has(key)){e.orders++;seen.add(key);}
  }
 }
 const complete=!limited&&invalidOrders===0;
 const rows=products.map(p=>{
  const e=evidence.get(String(p._id))!;
  const flags:string[]=[];
  const branchData=p.branchInventory;
  const ambiguous=separate||p.branchId!=null||(branchData!=null&&(typeof branchData!=='object'||Array.isArray(branchData)||Object.keys(branchData).length>0))||!!p.variants?.length;
  const stock=!ambiguous&&validQuantity(p.stock)?p.stock:null;
  if(ambiguous)flags.push('stock_scope');
  else if(stock===null)flags.push('stock_unknown');
  if(!complete)flags.push('incomplete_sales');
  if(e.uncertain)flags.push('adjusted_sales');
  const fullHistory=date(p.createdAt)&&p.createdAt<=period.start;
  if(!fullHistory)flags.push('short_history');
  if(e.days.size<5)flags.push('sparse_sales');
  const observed=complete&&!e.uncertain?e.units:null;
  const average=observed!==null&&fullHistory?observed/period.days:null;
  // Sales are not unconstrained demand: no historical stock-availability
  // series exists. Coverage is illustrative, not a prediction or PO quantity.
  const coverage=stock!==null&&average!==null&&average>0&&e.days.size>=5?stock/average:null;
  const daysOfStock=coverage!==null&&Number.isFinite(coverage)?Math.floor(coverage*10)/10:null;
  const lead=validQuantity(p.leadTimeDays)&&p.leadTimeDays>0?p.leadTimeDays:null;
  return {id:String(p._id),name:p.name,unit:p.unitOfMeasure||'unit',observedUnits:observed,saleDays:complete&&!e.uncertain?e.days.size:null,saleOrders:complete&&!e.uncertain?e.orders:null,averageDaily:average,stock,daysOfStock,leadTimeDays:lead,leadTimeRisk:daysOfStock!==null&&lead!==null&&daysOfStock<lead,flags};
 });
 return {complete,invalidOrders,excludedOrders,rows};
}
