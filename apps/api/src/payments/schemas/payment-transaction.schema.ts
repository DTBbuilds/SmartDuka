import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PaymentTransactionDocument = HydratedDocument<PaymentTransaction>;

@Schema({ timestamps: true })
export class PaymentTransaction {
  @Prop({ required: true, type: Types.ObjectId, ref: 'Shop' })
  shopId: Types.ObjectId;

  @Prop({ required: true, type: Types.ObjectId, ref: 'Order' })
  orderId: Types.ObjectId;

  @Prop({ required: true })
  orderNumber: string;

  @Prop({ required: true, type: Types.ObjectId, ref: 'User' })
  cashierId: Types.ObjectId;

  @Prop({ required: true })
  cashierName: string;

  @Prop({ required: false, type: Types.ObjectId, ref: 'Branch' })
  branchId?: Types.ObjectId;

  @Prop({
    required: true,
    enum: [
      'cash',
      'card',
      'mpesa',
      'send_money',
      'airtel_money',
      'pochi_la_biashara',
      'qr',
      'stripe',
      'bank',
      'other',
    ],
    default: 'cash',
  })
  paymentMethod:
    | 'cash'
    | 'card'
    | 'mpesa'
    | 'send_money'
    | 'airtel_money'
    | 'pochi_la_biashara'
    | 'qr'
    | 'stripe'
    | 'bank'
    | 'other';

  @Prop({ required: true })
  amount: number;

  @Prop({
    required: true,
    enum: ['completed', 'pending', 'failed'],
    default: 'completed',
  })
  status: 'completed' | 'pending' | 'failed';

  @Prop({ required: false })
  customerName?: string;

  @Prop({ required: false })
  customerPhone?: string;

  @Prop({ required: false })
  notes?: string;

  // M-Pesa specific fields
  @Prop({ required: false })
  mpesaReceiptNumber?: string;

  @Prop({ required: false })
  mpesaTransactionId?: string;

  // Card specific fields
  @Prop({ required: false })
  cardLastFour?: string;

  @Prop({ required: false })
  cardBrand?: string;

  // Stripe specific fields
  @Prop({ required: false })
  stripePaymentIntentId?: string;

  @Prop({ required: false })
  stripeChargeId?: string;

  @Prop({ required: false })
  stripeCustomerId?: string;

  @Prop({ required: false })
  stripeReceiptUrl?: string;

  // Cash specific fields
  @Prop({ required: false })
  amountTendered?: number;

  @Prop({ required: false })
  change?: number;

  // Payment reference
  @Prop({ required: false })
  referenceNumber?: string;

  @Prop({enum:['merchant_confirmed']})
  pochiVerification?: 'merchant_confirmed';

  @Prop()
  pochiReceiptKey?: string;

  // Error tracking
  @Prop({ required: false })
  errorCode?: string;

  @Prop({ required: false })
  errorMessage?: string;

  // Timestamps
  @Prop({ required: false })
  processedAt?: Date;

  @Prop({ required: false })
  completedAt?: Date;

  // Timestamps (added by @Schema({ timestamps: true }))
  createdAt?: Date;
  updatedAt?: Date;
}

export const PaymentTransactionSchema =
  SchemaFactory.createForClass(PaymentTransaction);

// Create indexes for efficient queries
PaymentTransactionSchema.index({ shopId: 1, createdAt: -1 });
// Provider-transaction uniqueness: the same M-Pesa CheckoutRequestID must
// never produce two payment records under concurrent callback/query delivery.
// Sparse so historical rows without the field remain valid; MongoDB 4.2+
// index builds are non-blocking, so a failed build (pre-existing duplicates)
// degrades to the application pre-read rather than blocking startup.
PaymentTransactionSchema.index(
  { mpesaTransactionId: 1 },
  { unique: true, sparse: true },
);
// Same uniqueness contract for Stripe: one PaymentIntent → one payment
// record, no matter how many webhooks/retrieves report it.
PaymentTransactionSchema.index(
  { stripePaymentIntentId: 1 },
  { unique: true, sparse: true },
);
PaymentTransactionSchema.index({shopId:1,pochiReceiptKey:1},{unique:true,name:'shop_pochi_payment_receipt_unique',partialFilterExpression:{pochiReceiptKey:{$type:'string'}}});
PaymentTransactionSchema.index({ shopId: 1, cashierId: 1 });
PaymentTransactionSchema.index({ shopId: 1, paymentMethod: 1 });
PaymentTransactionSchema.index({ shopId: 1, status: 1 });
PaymentTransactionSchema.index({ shopId: 1, branchId: 1 });
PaymentTransactionSchema.index({ orderId: 1 });
PaymentTransactionSchema.index({ createdAt: -1 });
// Compound index for branch-level analytics (multi-tenant)
PaymentTransactionSchema.index({ shopId: 1, branchId: 1, createdAt: -1 });
PaymentTransactionSchema.index({
  shopId: 1,
  branchId: 1,
  status: 1,
  createdAt: -1,
});
