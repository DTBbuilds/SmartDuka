import { DigestInventoryService } from './digest-inventory.service';
import { DigestPerformanceService } from './digest-performance.service';
import { Product,ProductSchema } from '../inventory/schemas/product.schema';
import { Branch,BranchSchema } from '../branches/branch.schema';
import { ShopsModule } from '../shops/shops.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ReorderModule } from '../reorder/reorder.module';
import { FinancialModule } from '../financial/financial.module';
import { OwnerEmailActionsService } from './owner-email-actions.service';
import { OwnerEmailActionsController } from './owner-email-actions.controller';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { ReportPreferencesController } from './report-preferences.controller';
import { ReportPreferencesService } from './report-preferences.service';
import { ReportSchedulerService } from './report-scheduler.service';
import { ReportRendererService } from './report-renderer.service';
import { ReportNarrativeService } from './report-narrative.service';
import { Order, OrderSchema } from '../sales/schemas/order.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { ReportPreferences, ReportPreferencesSchema } from './schemas/report-preferences.schema';
import { ReportRun, ReportRunSchema } from './schemas/report-run.schema';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'Order', schema: OrderSchema },
      { name: Product.name, schema: ProductSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: 'Shop', schema: ShopSchema },
      { name: User.name, schema: UserSchema },
      { name: ReportPreferences.name, schema: ReportPreferencesSchema },
      { name: ReportRun.name, schema: ReportRunSchema },
    ]),
    NotificationsModule,
    ShopsModule, InventoryModule, ReorderModule, FinancialModule,
  ],
  providers: [
    ReportsService,
    ReportPreferencesService,
    ReportSchedulerService,
    ReportRendererService,
    ReportNarrativeService,
    OwnerEmailActionsService,
    DigestInventoryService,
    DigestPerformanceService,
  ],
  controllers: [ReportsController, ReportPreferencesController, OwnerEmailActionsController],
  exports: [ReportsService, ReportPreferencesService, ReportSchedulerService],
})
export class ReportsModule {}
