import { StockAdjustment, StockAdjustmentSchema } from '../inventory/schemas/stock-adjustment.schema';
import { Expense, ExpenseSchema } from '../financial/expense.schema';
import { Invoice, InvoiceSchema } from '../sales/schemas/invoice.schema';
import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Shop, ShopSchema } from './schemas/shop.schema';
import { ReceiptSettings, ReceiptSettingsSchema } from './schemas/receipt-settings.schema';
import { ShopsService } from './shops.service';
import { ShopsController } from './shops.controller';
import { ReceiptSettingsService } from './services/receipt-settings.service';
import { ReceiptSettingsController } from './controllers/receipt-settings.controller';
import { CurrencyPolicyService } from './services/currency-policy.service';
import { ShopSettingsModule } from '../shop-settings/shop-settings.module';
import { Order, OrderSchema } from '../sales/schemas/order.schema';
import { PaymentTransaction, PaymentTransactionSchema } from '../payments/schemas/payment-transaction.schema';
import { Purchase, PurchaseSchema } from '../purchases/purchase.schema';
import { Shift, ShiftSchema } from '../shifts/schemas/shift.schema';
import { Product, ProductSchema } from '../inventory/schemas/product.schema';
import { Reconciliation, ReconciliationSchema } from '../financial/reconciliation.schema';
import { SetupJourneyService } from './services/setup-journey.service';
import { SetupJourneyController } from './setup-journey.controller';
import { OwnerActionsController } from './owner-actions.controller';
import { OwnerActionsService } from './services/owner-actions.service';
import { Branch, BranchSchema } from '../branches/branch.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Shop.name, schema: ShopSchema },
      { name: StockAdjustment.name, schema: StockAdjustmentSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: ReceiptSettings.name, schema: ReceiptSettingsSchema },
      // QUALITY-CORE1 P1-B: financial-record evidence for the currency policy
      { name: Order.name, schema: OrderSchema },
      { name: PaymentTransaction.name, schema: PaymentTransactionSchema },
      { name: Purchase.name, schema: PurchaseSchema },
      { name: Shift.name, schema: ShiftSchema },
      { name: Product.name, schema: ProductSchema },
      { name: Reconciliation.name, schema: ReconciliationSchema },
      { name: Branch.name, schema: BranchSchema },
    ]),
    forwardRef(() => ShopSettingsModule),
  ],
  providers: [ShopsService, ReceiptSettingsService, CurrencyPolicyService, SetupJourneyService, OwnerActionsService],
  controllers: [ShopsController, ReceiptSettingsController, SetupJourneyController, OwnerActionsController],
  exports: [ShopsService, ReceiptSettingsService, CurrencyPolicyService, OwnerActionsService, SetupJourneyService],
})
export class ShopsModule {}
