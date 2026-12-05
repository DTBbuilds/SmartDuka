import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Product, ProductDocument } from '../inventory/schemas/product.schema';
import { Purchase, PurchaseDocument } from '../purchases/purchase.schema';
import { Supplier, SupplierDocument } from '../suppliers/supplier.schema';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { restockReview, stockId, type PendingEvidence, type SupplierEvidence } from './restock-review-facts';

@Injectable()
export class RestockReviewService {
  constructor(
    @InjectModel(Product.name) private readonly products: Model<ProductDocument>,
    @InjectModel(Purchase.name) private readonly purchases: Model<PurchaseDocument>,
    @InjectModel(Supplier.name) private readonly suppliers: Model<SupplierDocument>,
    @InjectModel(Shop.name) private readonly shops: Model<ShopDocument>,
  ) {}
  async read(shopId: string, after?: string) {
    if (!stockId(shopId)) throw new ForbiddenException('Shop scope required');
    if (after !== undefined && (typeof after !== 'string' || !stockId(after))) throw new BadRequestException('Invalid cursor');
    const tenant = new Types.ObjectId(shopId);
    const shop = await this.shops.findOne({_id:tenant,status:'active'}).select('_id').lean().exec();
    if (!shop) throw new ForbiddenException('Active shop required');
    const rows = await this.products.find({
      shopId:tenant,status:'active',deletedAt:null,
      ...(after ? {_id:{$gt:new Types.ObjectId(after)}} : {}),
    }).select('name sku stock reorderPoint reorderQuantity lowStockThreshold preferredSupplierId branchId branchInventory isService variants').sort({_id:1}).limit(101).lean().exec();
    const page = rows.slice(0,100);
    const ids = page.map(p => p._id);
    const supplierIds = [...new Set(page.map(p=>stockId(p.preferredSupplierId)).filter((id):id is string=>id!==null))].map(id=>new Types.ObjectId(id));
    const [suppliers,orders] = await Promise.all([
      this.suppliers.find({shopId:tenant,status:'active',_id:{$in:supplierIds}}).select('_id name').lean().exec(),
      // Mixed historical item storage can contain ObjectIds or strings.
      this.purchases.find({shopId:tenant,status:'pending','items.productId':{$in:[...ids,...ids.map(String)]}})
        .select('purchaseNumber items.productId receivingClaimId branchId').sort({_id:1}).limit(501).lean().exec(),
    ]);
    const supplierMap = new Map<string,SupplierEvidence>(suppliers.map(s=>[String(s._id),s]));
    const pending: PendingEvidence[] = [];
    const pageIds = new Set(ids.map(String));
    for (const order of orders.slice(0,500)) {
      for (const productId of new Set((order.items??[]).map(item=>stockId(item.productId)))) {
        if (productId && pageIds.has(productId)) pending.push({productId,purchaseNumber:order.purchaseNumber,receiving:!!order.receivingClaimId,branchScoped:order.branchId!=null});
      }
    }
    return {scope:'shared_stock_review',asOf:new Date().toISOString(),readOnly:true,
      nextCursor:rows.length>100?String(page[page.length-1]._id):null,
      pendingOrdersComplete:orders.length<=500,
      rows:page.map(p=>restockReview(p,supplierMap,pending,orders.length<=500))};
  }
}
