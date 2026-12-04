import { Expense, ExpenseSchema } from './expense.schema';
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
      { name: Shop.name, schema: ShopSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: Invoice.name, schema: InvoiceSchema },
    ]),
  ],
  providers: [ReconciliationService, ExpenseService, CustomerBalancesService],
  controllers: [ReconciliationController, ExpenseController, CustomerBalancesController],
  exports: [ReconciliationService],
})
export class FinancialModule {}
