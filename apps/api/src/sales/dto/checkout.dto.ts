import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

export class CheckoutItemDto {
  @IsString()
  productId: string;

  @IsString()
  name: string;

  @IsNumber()
  @Min(1)
  quantity: number;

  @IsNumber()
  @Min(0)
  unitPrice: number;
}

export class CheckoutPaymentDto {
  @IsString()
  method: string;

  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{5,12}$/)
  manualAirtelTill?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+254[17]\d{8}$/)
  manualPochiDestination?: string;

  @IsOptional()
  @IsBoolean()
  cashierConfirmedReceipt?: boolean;

  // M-Pesa specific fields
  @IsOptional()
  @IsString()
  mpesaReceiptNumber?: string;

  @IsOptional()
  @IsString()
  mpesaTransactionId?: string;

  @IsOptional()
  @IsString()
  customerPhone?: string;

  // Cash specific fields
  @IsOptional()
  @IsNumber()
  amountTendered?: number;

  @IsOptional()
  @IsNumber()
  change?: number;

  // Card specific fields
  @IsOptional()
  @IsString()
  cardLastFour?: string;

  @IsOptional()
  @IsString()
  cardBrand?: string;

  // Stripe specific fields
  @IsOptional()
  @IsString()
  stripeChargeId?: string;

  @IsOptional()
  @IsString()
  stripePaymentIntentId?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class CheckoutDto {
  /**
   * Stable client-generated key for one logical checkout. Reused unchanged on
   * retry, reconnect, double-submit, or offline replay; a new key starts a new
   * logical checkout. Opaque to the server.
   */
  @IsOptional()
  @IsString()
  @Length(8, 128)
  @Matches(/^[A-Za-z0-9_\-:.]+$/, {
    message: 'idempotencyKey must be 8-128 characters of [A-Za-z0-9_-:]',
  })
  idempotencyKey?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items: CheckoutItemDto[];

  @IsOptional()
  @IsString()
  notes?: string;

  // Customer information
  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  customerName?: string;

  @IsOptional()
  @IsString()
  customerPhone?: string;

  // Loyalty points redemption
  @IsOptional()
  @IsNumber()
  @Min(0)
  loyaltyPointsToRedeem?: number;

  @IsOptional()
  @IsString()
  cashierId?: string;

  @IsOptional()
  @IsString()
  cashierName?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CheckoutPaymentDto)
  payments?: CheckoutPaymentDto[];

  @IsOptional()
  @IsEnum(['pending', 'completed', 'void'])
  status?: 'pending' | 'completed' | 'void';

  @IsOptional()
  @IsNumber()
  @Min(0)
  taxRate?: number;

  /**
   * QUALITY-CORE1 POS-CURRENCY-CHECKOUT-P0: the client's checkout quote —
   * the total the cashier CONFIRMED on the payment modal. Optional (legacy
   * clients omit it). When present, the server rejects the checkout if its
   * own authoritative total diverges: the cart changed mid-checkout, pricing
   * or tax settings moved, or a stale session was replayed. This is a
   * server-side guard — modifying frontend requests cannot bypass it.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  expectedTotal?: number;

  @IsOptional()
  @IsBoolean()
  isOffline?: boolean;

  @IsOptional()
  @IsBoolean()
  cashOutbox?: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^(?:[a-fA-F0-9]{24})?$/)
  cashOutboxBranchId?: string;

  @IsOptional()
  @IsString()
  shiftId?: string;
}
