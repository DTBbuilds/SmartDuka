import { Expense, ExpenseSchema } from './expense.schema';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Reconciliation, ReconciliationSchema } from './reconciliation.schema';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationController } from './reconciliation.controller';
import { ExpenseController } from './expense.controller';
import { ExpenseService } from './expense.service';
import { OrderSchema } from '../sales/schemas/order.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Reconciliation.name, schema: ReconciliationSchema },
      { name: 'Order', schema: OrderSchema },
      { name: Shop.name, schema: ShopSchema },
      { name: Expense.name, schema: ExpenseSchema },
    ]),
  ],
  providers: [ReconciliationService, ExpenseService],
  controllers: [ReconciliationController, ExpenseController],
  exports: [ReconciliationService],
})
export class FinancialModule {}
