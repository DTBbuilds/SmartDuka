import { WriteOffService } from './services/write-off.service';
import { WriteOffController } from './controllers/write-off.controller';
import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { InventoryService } from './inventory.service';
import { InventoryController } from './inventory.controller';
import { CategorySuggestionService } from './services/category-suggestion.service';
import { ExpiryTrackingService } from './services/expiry-tracking.service';
import { InventoryRiskService } from './services/inventory-risk.service';
import { InventoryRiskController } from './controllers/inventory-risk.controller';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';
import { Branch, BranchSchema } from '../branches/branch.schema';
import { ExpiryTrackingController } from './controllers/expiry-tracking.controller';
import { Product, ProductSchema } from './schemas/product.schema';
import { Category, CategorySchema } from './schemas/category.schema';
import { StockAdjustment, StockAdjustmentSchema } from './schemas/stock-adjustment.schema';
import { StockReconciliation, StockReconciliationSchema } from './schemas/stock-reconciliation.schema';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { Order, OrderSchema } from '../sales/schemas/order.schema';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Product.name, schema: ProductSchema },
      { name: Category.name, schema: CategorySchema },
      { name: StockAdjustment.name, schema: StockAdjustmentSchema },
      { name: StockReconciliation.name, schema: StockReconciliationSchema },
      { name: Order.name, schema: OrderSchema },
      { name: Shop.name, schema: ShopSchema },
      { name: Branch.name, schema: BranchSchema },
    ]),
    forwardRef(() => SubscriptionsModule),
    CloudinaryModule,
  ],
  providers: [InventoryService, CategorySuggestionService, ExpiryTrackingService, InventoryRiskService, WriteOffService],
  controllers: [InventoryController, ExpiryTrackingController, InventoryRiskController, WriteOffController],
  exports: [InventoryService, CategorySuggestionService, ExpiryTrackingService, InventoryRiskService, WriteOffService],
})
export class InventoryModule {}
