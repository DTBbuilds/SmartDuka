import {CashOutboxReviewService} from './cash-outbox-review.service';
import {StockAdjustment,StockAdjustmentSchema} from '../inventory/schemas/stock-adjustment.schema';
import { Expense, ExpenseSchema } from './expense.schema';
import { SupplierPurchaseReviewService } from './supplier-purchase-review.service';
import { SupplierPurchaseReviewController } from './supplier-purchase-review.controller';
import { Purchase, PurchaseSchema } from '../purchases/purchase.schema';
import { Supplier, SupplierSchema } from '../suppliers/supplier.schema';
import { PaymentTransaction, PaymentTransactionSchema } from '../payments/schemas/payment-transaction.schema';
import { CashbookService } from './cashbook.service';
import { CashbookController } from './cashbook.controller';
import { ProfitEvidenceService } from './profit-evidence.service';
import { ProfitEvidenceController } from './profit-evidence.controller';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Reconciliation, ReconciliationSchema } from './reconciliation.schema';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationController } from './reconciliation.controller';
import { ExpenseController } from './expense.controller';
import { ExpenseService } from './expense.service';
import { CustomerBalancesService } from './customer-balances.service';
import { CustomerBalancesController } from './customer-balances.controller';
import { Invoice, InvoiceSchema } from '../sales/schemas/invoice.schema';
import { OrderSchema } from '../sales/schemas/order.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Reconciliation.name, schema: ReconciliationSchema },
      { name: 'Order', schema: OrderSchema },
      {name:StockAdjustment.name,schema:StockAdjustmentSchema},
      { name: Shop.name, schema: ShopSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Purchase.name, schema: PurchaseSchema },
      { name: Supplier.name, schema: SupplierSchema },
      { name: PaymentTransaction.name, schema: PaymentTransactionSchema },
    ]),
  ],
  providers: [ReconciliationService, ExpenseService, CustomerBalancesService, SupplierPurchaseReviewService, CashbookService, ProfitEvidenceService, CashOutboxReviewService],
  controllers: [ReconciliationController, ExpenseController, CustomerBalancesController, SupplierPurchaseReviewController, CashbookController, ProfitEvidenceController],
  exports: [ReconciliationService, CustomerBalancesService, SupplierPurchaseReviewService, ProfitEvidenceService, CashbookService,CashOutboxReviewService],
})
export class FinancialModule {}
