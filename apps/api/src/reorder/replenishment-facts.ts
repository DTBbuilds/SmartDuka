type ProductFacts={_id:unknown;name:string;stock?:number;lowStockThreshold?:number;reorderPoint?:number;reorderQuantity?:number;leadTimeDays?:number;unitOfMeasure?:string;branchId?:unknown;branchInventory?:unknown;variants?:unknown[];isService?:boolean;preferredSupplierId?:unknown};
export type PendingEvidence={count:number;receiving:boolean;otherScope:boolean};
const nonnegative=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER;
export function sharedStockReview(product:ProductFacts,hasSeparateBranches:boolean,pending:PendingEvidence|null,supplierName:string|null,includeHealthy=false){
 const flags:string[]=[];
 if(product.isService===true)return null;
 const branchData=product.branchInventory;
 const explicitBranchData=branchData!=null&&(typeof branchData!=='object'||Array.isArray(branchData)||Object.keys(branchData).length>0);
 if(hasSeparateBranches||product.branchId!=null||explicitBranchData||!!product.variants?.length)flags.push('scope_review');
 const stock=nonnegative(product.stock)?product.stock:null;
 if(stock===null)flags.push('stock_review');
 const point=nonnegative(product.reorderPoint)&&product.reorderPoint>0?product.reorderPoint:null;
 const threshold=nonnegative(product.lowStockThreshold)?product.lowStockThreshold:null;
 if(point===null&&threshold===null)flags.push('threshold_review');
 const low=stock!==null&&threshold!==null&&stock<=threshold;
 const reorder=stock!==null&&point!==null&&stock<=point;
 const quantity=nonnegative(product.reorderQuantity)&&product.reorderQuantity>0?product.reorderQuantity:null;
 const lead=nonnegative(product.leadTimeDays)&&product.leadTimeDays>0?product.leadTimeDays:null;
 if(!includeHealthy&&!flags.length&&stock!==0&&!low&&!reorder)return null;
 if(pending===null)flags.push('purchase_unknown');
 else if(pending.count>0)flags.push(pending.receiving?'receiving_in_progress':'pending_purchase');
 if(pending?.otherScope)flags.push('purchase_scope_review');
 if(!supplierName)flags.push('supplier_review');
 if(quantity===null)flags.push('quantity_review');
 const state=flags.includes('scope_review')||stock===null?'review':stock===0?'out_of_stock':reorder?'reorder_point':low?'low_stock':flags.includes('threshold_review')?'review':'healthy';
 const ready=state!=='review'&&reorder&&flags.length===0;
 return {id:String(product._id),name:product.name,stock:flags.includes('scope_review')?null:stock,unit:product.unitOfMeasure||'unit',threshold,point,configuredQuantity:quantity,leadTimeDays:lead,supplierName,pendingCount:pending?.count??null,state,flags,canReviewOrder:ready};
}
