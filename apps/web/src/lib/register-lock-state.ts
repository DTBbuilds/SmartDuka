// The register draft is not a checkout, receipt, stock reservation or payment intent.
// Store only bounded item identities, quantities and prices in this tab.
export const REGISTER_LOCK_KEY='smartduka:register-lock-v1';
export const REGISTER_DRAFT_KEY='smartduka:register-draft-v1';
export type RegisterScope={userId:string;shopId:string;branchId:string|null;sessionId:string};
export type DraftLine={productId:string;quantity:number;unitPrice:number};
export type RegisterDraft={scope:RegisterScope;lines:DraftLine[];expiresAt:number};
export type LockRecord={scope:RegisterScope;ticket:string;expiresAt:number};
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128;
export function validScope(s:any):s is RegisterScope{
 return !!s&&id(s.userId)&&id(s.shopId)&&(s.branchId===null||id(s.branchId))&&id(s.sessionId);
}
export function sameRegisterScope(a:RegisterScope,b:RegisterScope):boolean{
 return a.userId===b.userId&&a.shopId===b.shopId&&a.branchId===b.branchId&&a.sessionId===b.sessionId;
}
export function validDraftLines(lines:unknown):lines is DraftLine[]{
 return Array.isArray(lines)&&lines.length<=100&&lines.every(p=>p&&id(p.productId)&&Number.isSafeInteger(p.quantity)&&p.quantity>0&&p.quantity<=100000&&typeof p.unitPrice==='number'&&Number.isFinite(p.unitPrice)&&p.unitPrice>=0)&&new Set(lines.map(p=>p.productId)).size===lines.length;
}
export function readLockRecord(raw:string|null,now=Date.now()):LockRecord|null{
 try{const r=JSON.parse(raw||'null');return r&&validScope(r.scope)&&typeof r.ticket==='string'&&/^[a-f0-9]{64}$/.test(r.ticket)&&Number.isFinite(r.expiresAt)&&r.expiresAt>now?r:null;}catch{return null;}
}
export function readRegisterDraft(raw:string|null,now=Date.now()):RegisterDraft|null{
 try{const r=JSON.parse(raw||'null');return r&&validScope(r.scope)&&validDraftLines(r.lines)&&Number.isFinite(r.expiresAt)&&r.expiresAt>now?r:null;}catch{return null;}
}
export function canPreserveRegisterDraft(s:{busy:boolean;paymentPending:boolean;hasCustomer:boolean;hasDiscount:boolean;hasHeldSales:boolean;hasNotes:boolean;hasSpecialOrder:boolean}):boolean{
 return !Object.values(s).some(Boolean);
}
export function resolveDraftLines<T extends {_id:string;name:string;price:number;stock?:number;sku?:string;image?:string}>(lines:DraftLine[],products:T[]){
 if(!validDraftLines(lines))return null;
 const out=[];
 for(const line of lines){
  const p=products.find(p=>p._id===line.productId);
  if(!p||typeof p.stock!=='number'||!Number.isFinite(p.stock)||p.stock<line.quantity||p.price!==line.unitPrice||typeof p.name!=='string')return null;
  out.push({productId:p._id,name:p.name,quantity:line.quantity,unitPrice:p.price,sku:p.sku,image:p.image});
 }
 return out;
}
