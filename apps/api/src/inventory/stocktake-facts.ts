import { BadRequestException } from '@nestjs/common';
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function validateStocktakeIntent(count:unknown,intent?:{requestId:string;systemQuantity:number;observedUpdatedAt:string},notes?:string){
 if(!intent||typeof intent.requestId!=='string'||!uuid.test(intent.requestId)||!whole(count)||!whole(intent.systemQuantity))throw new BadRequestException('Stocktake requires whole-piece counts and a stable snapshot request');
 if(typeof intent.observedUpdatedAt!=='string')throw new BadRequestException('Stock snapshot version required');
 const timestamp=new Date(intent.observedUpdatedAt);
 if(!Number.isFinite(timestamp.getTime())||timestamp.toISOString()!==intent.observedUpdatedAt)throw new BadRequestException('Invalid stock snapshot version');
 if(notes!==undefined&&(typeof notes!=='string'||notes.length>160))throw new BadRequestException('Invalid stocktake notes');
 return {requestId:intent.requestId.toLowerCase(),systemQuantity:intent.systemQuantity,observedUpdatedAt:intent.observedUpdatedAt,notes:notes?.trim()??''};
}
export function stocktakeScopeAllowed(p:{stock?:number;updatedAt?:Date;branchId?:unknown;branchInventory?:unknown;variants?:unknown[];stockMutations?:unknown[];isService?:boolean;unitOfMeasure?:string}){
 const b=p.branchInventory;
 return p.isService!==true&&p.unitOfMeasure==='piece'&&whole(p.stock)&&p.updatedAt instanceof Date&&Number.isFinite(p.updatedAt.getTime())&&p.branchId==null&&(b==null||(typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===0))&&!p.variants?.length&&!p.stockMutations?.length;
}
