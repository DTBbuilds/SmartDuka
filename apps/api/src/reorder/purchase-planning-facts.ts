type Movement={id:string;name:string;unit:string;observedUnits:number|null;averageDaily:number|null;stock:number|null;daysOfStock:number|null;saleDays:number|null;leadTimeDays:number|null;flags:string[]};
type Restock={id:string;name:string;unit:string;stock:number|null;point:number|null;threshold:number|null;configuredQuantity:number|null;leadTimeDays:number|null;supplierName:string|null;pendingCount:number|null;flags:string[]};
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function purchaseScenario(m:Movement,r:Restock|undefined,coverDays:0|7|14,complete:boolean){
 const flags:string[]=[];
 if(!complete)flags.push('incomplete_scope');
 if(!r||r.id!==m.id||r.stock!==m.stock||r.unit!==m.unit||r.leadTimeDays!==m.leadTimeDays)flags.push('snapshot_review');
 if(m.unit!=='piece'||!whole(m.stock)||!whole(m.observedUnits))flags.push('whole_piece_only');
 if(m.flags.length||m.daysOfStock===null||m.saleDays===null||m.saleDays<5||!whole(m.observedUnits)||m.observedUnits===0)flags.push('sales_review');
 if(!whole(m.leadTimeDays)||m.leadTimeDays===0||m.leadTimeDays>365)flags.push('lead_time_review');
 if(!r?.supplierName)flags.push('supplier_review');
 if(r?.pendingCount!==0)flags.push(r?.pendingCount==null?'pending_unknown':'pending_purchase');
 if(r?.flags.some(f=>['scope_review','stock_review','purchase_scope_review','receiving_in_progress','purchase_unknown'].includes(f)))flags.push('stock_purchase_review');
 let target:number|null=null,quantity:number|null=null,leadDemand:number|null=null;
 if(!flags.length&&whole(m.observedUnits)&&whole(m.stock)&&whole(m.leadTimeDays)){
  const numerator=m.observedUnits*(m.leadTimeDays+coverDays),leadNumerator=m.observedUnits*m.leadTimeDays;
  if(Number.isSafeInteger(numerator)&&Number.isSafeInteger(leadNumerator)){
   target=Math.ceil(numerator/30);
   leadDemand=Math.ceil(leadNumerator/30);
   quantity=Math.max(0,target-m.stock);
  }else flags.push('precision_review');
 }
 return {id:m.id,name:m.name,stock:m.stock,observedUnits:m.observedUnits,averageDaily:m.averageDaily,daysOfStock:m.daysOfStock,leadTimeDays:m.leadTimeDays,supplierName:r?.supplierName??null,pendingCount:r?.pendingCount??null,configuredQuantity:r?.configuredQuantity??null,leadDemand,target,quantity,flags};
}
