import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CheckoutDto } from './dto/checkout.dto';

export function validateManualAirtel(
  dto: CheckoutDto,
  context: { shopTill?: string; currency?: string; payable: number },
): string | undefined {
  const payment = dto.payments?.find((p) => p.method === 'airtel_money');
  if (!payment) return undefined;
  if (dto.payments?.length !== 1 || dto.isOffline || !dto.idempotencyKey ||
      dto.loyaltyPointsToRedeem || context.currency !== 'KES') {
    throw new BadRequestException('Manual Airtel requires an online, full-sale KES checkout without split tenders or loyalty redemption.');
  }
  if (!context.shopTill || !/^[0-9]{5,12}$/.test(context.shopTill) ||
      context.shopTill !== payment.manualAirtelTill) {
    throw new ConflictException('The shop Airtel Till is missing or changed. Check the merchant receipt before continuing.');
  }
  const receipt = payment.reference?.trim().toUpperCase();
  if (!receipt || !/^[A-Z0-9]{5,40}$/.test(receipt) || payment.cashierConfirmedReceipt !== true) {
    throw new BadRequestException('Enter the Airtel reference and verify receipt in the shop account.');
  }
  if (context.payable <= 0 || dto.expectedTotal !== context.payable ||
      payment.amount !== context.payable || payment.amountTendered !== undefined ||
      payment.change !== undefined) {
    throw new ConflictException('The received Airtel amount must match the current full order total. Do not take a second payment.');
  }
  return receipt;
}
