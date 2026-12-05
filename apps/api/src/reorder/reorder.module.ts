import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ReorderService } from './reorder.service';
import { ReorderController } from './reorder.controller';
import { Product, ProductSchema } from '../inventory/schemas/product.schema';
import { Purchase, PurchaseSchema } from '../purchases/purchase.schema';
import { Supplier, SupplierSchema } from '../suppliers/supplier.schema';
import { Shop, ShopSchema } from '../shops/schemas/shop.schema';
import { RestockReviewService } from './restock-review.service';
import { RestockReviewController } from './restock-review.controller';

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
      { name: Supplier.name, schema: SupplierSchema },
      { name: Shop.name, schema: ShopSchema },
    ]),
  ],
  providers: [ReorderService, RestockReviewService],
  controllers: [ReorderController, RestockReviewController],
  exports: [ReorderService],
})
export class ReorderModule {}
