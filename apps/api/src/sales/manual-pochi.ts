import {BadRequestException,ConflictException} from '@nestjs/common';
import type {CheckoutDto} from './dto/checkout.dto';
import {isPochiDestination,POCHI_PAYMENT_METHOD} from '../shop-settings/pochi-configuration';
export function assertPochiIntent(dto:CheckoutDto):boolean{
 const matches=(dto.payments??[]).filter(p=>typeof p.method==='string'&&p.method.trim().toLowerCase()===POCHI_PAYMENT_METHOD);
 if(!matches.length)return false;
 const p=matches[0];
 if(p.method!==POCHI_PAYMENT_METHOD||dto.payments?.length!==1||dto.isOffline||!dto.idempotencyKey||dto.loyaltyPointsToRedeem||dto.status==='void'||dto.status==='pending'||p.amountTendered!==undefined||p.change!==undefined||p.cashierConfirmedReceipt!==true||!isPochiDestination(p.manualPochiDestination)||!p.reference||!/^[A-Z0-9]{5,40}$/.test(p.reference.trim().toUpperCase())||!Number.isFinite(dto.expectedTotal)||!Number.isFinite(p.amount)||p.amount<=0||p.amount!==dto.expectedTotal){
  throw new BadRequestException('Pochi requires an online full-sale checkout with merchant-confirmed receipt and matching quote.');
 }
 return true;
}
export function validateManualPochi(dto:CheckoutDto,context:{destination?:string;currency?:string;payable:number}):string|undefined{
 if(!assertPochiIntent(dto))return undefined;
 const p=dto.payments![0];
 if(context.currency!=='KES'||!isPochiDestination(context.destination)||p.manualPochiDestination!==context.destination)throw new ConflictException('Pochi destination or shop currency changed. Review recorded payment before retrying.');
 if(!Number.isFinite(context.payable)||context.payable<=0||dto.expectedTotal!==context.payable||p.amount!==context.payable)throw new ConflictException('Pochi receipt amount does not match the authoritative sale total. Do not record another payment.');
 return p.reference!.trim().toUpperCase();
}
