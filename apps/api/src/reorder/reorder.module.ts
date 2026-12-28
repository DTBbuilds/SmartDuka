import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ReorderService } from './reorder.service';
import { ReplenishmentReviewService } from './replenishment-review.service';
import { DemandEvidenceService } from './demand-evidence.service';
import { PurchasePlanningService } from './purchase-planning.service';
import { Order, OrderSchema } from '../sales/schemas/order.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';
import { Supplier, SupplierSchema } from '../suppliers/supplier.schema';
import { Branch, BranchSchema } from '../branches/branch.schema';
import { ReorderController } from './reorder.controller';
import { Product, ProductSchema } from '../inventory/schemas/product.schema';
import { Purchase, PurchaseSchema } from '../purchases/purchase.schema';

/**
 * PHASE 3: REORDER AUTOMATION MODULE
 * 
 * Provides automatic purchase order creation when stock falls below reorder point
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Product.name, schema: ProductSchema },
      { name: Purchase.name, schema: PurchaseSchema },
      { name: Shop.name, schema: ShopSchema },
      { name: Supplier.name, schema: SupplierSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: Order.name, schema: OrderSchema },
    ]),
  ],
  providers: [ReorderService, ReplenishmentReviewService, DemandEvidenceService, PurchasePlanningService],
  controllers: [ReorderController],
  exports: [ReorderService, ReplenishmentReviewService, DemandEvidenceService],
})
export class ReorderModule {}
