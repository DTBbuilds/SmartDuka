const countKeys=['pendingOrders','earlierPendingOrders','refundReviewOrders','sharedLowStock','pendingVariances','reconciliationsToday'] as const;
type CountKey=typeof countKeys[number];
export type OwnerActions=Record<CountKey,number|null>&{date:string;timezone:string;asOf:string;branchId:string|null};
export function parseOwnerActions(value:unknown,branchId?:string):OwnerActions{
 if(!value||typeof value!=='object')throw new Error('Invalid action snapshot');
 const x=value as Record<string,unknown>;
 if(x.branchId!==(branchId??null)||typeof x.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||typeof x.timezone!=='string'||typeof x.asOf!=='string'||!Number.isFinite(Date.parse(x.asOf))||countKeys.some(k=>x[k]!==null&&(typeof x[k]!=='number'||!Number.isSafeInteger(x[k])||(x[k] as number)<0)))throw new Error('Invalid action snapshot');
 return x as unknown as OwnerActions;
}
export type DailyAction={id:string;title:string;description:string;href:string;count:number|null;scope:'orders'|'shop'};
export function dailyActions(data:OwnerActions):DailyAction[]{
 const actions:DailyAction[]=[];
 const add=(id:string,title:string,description:string,href:string,count:number|null,scope:DailyAction['scope'])=>{if(count===null||count>0)actions.push({id,title,description,href,count,scope});};
 add('earlier','Review earlier pending orders','Orders from before this business day. Confirm status before retrying payments.','/orders',data.earlierPendingOrders,'orders');
 add('refund','Review refunds','Orders containing refunds marked for manual review. Verify the payment record.','/orders',data.refundReviewOrders,'orders');
 add('pending','Review pending orders','All pending sale orders in the selected scope, including earlier orders.','/orders',data.pendingOrders,'orders');
 add('variance','Review reconciliation variances','Records marked variance pending.','/admin/reconciliation',data.pendingVariances,'shop');
 add('stock','Review shared stock','Active shared-stock products at or below their low-stock threshold; separate branch stock is excluded.','/admin/products',data.sharedLowStock,'shop');
 if(data.reconciliationsToday===0||data.reconciliationsToday===null)actions.push({id:'close',title:'Review daily cash',description:data.reconciliationsToday===0?'No reconciliation record found for this business day. Review cash when appropriate.':'Daily reconciliation record status unavailable.',href:'/admin/reconciliation',count:data.reconciliationsToday,scope:'shop'});
 return actions;
}
