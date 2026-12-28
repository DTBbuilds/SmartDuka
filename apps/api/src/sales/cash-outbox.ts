import {BadRequestException,ConflictException} from '@nestjs/common';
import type {CheckoutDto} from './dto/checkout.dto';
export function cashOutboxPilotAllowed(shopId:string,enabled=process.env.CASH_OUTBOX_ENABLED,allowlist=process.env.CASH_OUTBOX_PILOT_SHOP_IDS):boolean{
 if(enabled!=='true'||!/^[a-f0-9]{24}$/i.test(shopId)||typeof allowlist!=='string')return false;
 const ids=allowlist.split(',').map(v=>v.trim().toLowerCase());
 return ids.every(v=>/^[a-f0-9]{24}$/.test(v))&&ids.includes(shopId.toLowerCase());
}
export function assertCashOutboxIntent(dto:CheckoutDto,userId:string,branchId?:string):boolean{
 if(!dto.cashOutbox)return false;
 const p=dto.payments?.[0];
 if(!dto.idempotencyKey||dto.cashierId!==userId||(dto.cashOutboxBranchId??'')!==(branchId??'')||dto.status!=='completed'||dto.payments?.length!==1||p?.method!=='cash'||dto.customerId||dto.customerName||dto.customerPhone||dto.loyaltyPointsToRedeem||dto.notes||!Number.isFinite(dto.expectedTotal)||dto.expectedTotal!<=0||p.amount!==dto.expectedTotal||!Number.isFinite(p.amountTendered)||p.amountTendered!<p.amount||!Number.isFinite(p.change)||Math.round((p.amountTendered!-p.amount)*100)!==Math.round(p.change!*100)||p.reference||p.mpesaTransactionId||p.stripePaymentIntentId){
  throw new BadRequestException('Cash outbox requires the original cashier, branch, exact total and full cash tender without linked customer or loyalty.');
 }
 return true;
}
export function assertCashOutboxReplay(order:{cashOutboxCompletion?:string;userId?:unknown;branchId?:unknown;status?:string;paymentStatus?:string;total?:number},dto:CheckoutDto,userId:string,branchId?:string){
 if(!dto.cashOutbox&&!order.cashOutboxCompletion)return;
 if(!dto.cashOutbox||String(order.userId)!==userId||String(order.branchId??'')!==(branchId??'')||order.cashOutboxCompletion!=='complete'||order.status!=='completed'||order.paymentStatus!=='paid'||order.total!==dto.expectedTotal)throw new ConflictException({code:'POS_CASH_OUTBOX_REVIEW',message:'Existing cash sale requires reconciliation. Do not collect payment again.'});
}
