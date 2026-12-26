import { Injectable, ForbiddenException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop, ShopDocument } from '../schemas/shop.schema';
import { Order, OrderDocument } from '../../sales/schemas/order.schema';
import { Product, ProductDocument } from '../../inventory/schemas/product.schema';
import { Reconciliation, ReconciliationDocument } from '../../financial/reconciliation.schema';
import { Branch, BranchDocument } from '../../branches/branch.schema';
import { requireShopObjectId, ownedRecordFilter } from '../../common/shop-record-scope';
import { shopTimezone, shopDayForInstant, localYmd } from '../../common/shop-business-day';

@Injectable()
export class OwnerActionsService {
  private readonly logger = new Logger(OwnerActionsService.name);
  constructor(
    @InjectModel(Shop.name) private readonly shops: Model<ShopDocument>,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(Product.name) private readonly products: Model<ProductDocument>,
    @InjectModel(Reconciliation.name) private readonly reconciliations: Model<ReconciliationDocument>,
    @InjectModel(Branch.name) private readonly branches: Model<BranchDocument>,
  ) {}
  async read(shopId: string, branchId?: string) {
    const tenant = requireShopObjectId(shopId);
    const shop = await this.shops.findOne({_id:tenant}).select('status timezone country').lean().exec();
    if (!shop || shop.status !== 'active') throw new ForbiddenException('Active shop required');
    if (branchId !== undefined) {
      const branch = await this.branches.exists(ownedRecordFilter(shopId, branchId)).exec();
      if (!branch) throw new ForbiddenException('Branch unavailable');
    }
    const timezone = shopTimezone(shop as {timezone?:string;country?:string});
    const now = new Date();
    const {start,end} = shopDayForInstant(now,timezone);
    const orderScope = {shopId:tenant,...(branchId ? {branchId:new Types.ObjectId(branchId)}:{}),deletedAt:null,transactionType:'sale' as const};
    // Independent reads: one unavailable source must not turn into zero.
    const count = async (name: string, read:()=>Promise<number>): Promise<number|null> => {
      try {
        const value = await read();
        return Number.isSafeInteger(value)&&value>=0 ? value : null;
      } catch {
        this.logger.warn('Owner action signal unavailable: '+name);
        return null;
      }
    };
    const [pendingOrders, earlierPendingOrders, refundReviewOrders, sharedLowStock, pendingVariances, reconciliationsToday] = await Promise.all([
      count('pending',()=>this.orders.countDocuments({...orderScope,status:'pending'}).exec()),
      count('earlier pending',()=>this.orders.countDocuments({...orderScope,status:'pending',createdAt:{$lt:start}}).exec()),
      count('refund review',()=>this.orders.countDocuments({...orderScope,status:'completed',refunds:{$elemMatch:{status:'manual_required'}}}).exec()),
      count('shared low stock',()=>this.products.countDocuments({
        shopId:tenant,status:'active',deletedAt:null,branchId:null,
        $or:[{branchInventory:null},{branchInventory:{}}],
        $expr:{$and:[{$isNumber:'$stock'},{$isNumber:{$ifNull:['$lowStockThreshold',10]}},{$lte:['$stock',{$ifNull:['$lowStockThreshold',10]}]}]},
      }).exec()),
      count('variances',()=>this.reconciliations.countDocuments({shopId:tenant,status:'variance_pending'}).exec()),
      count('daily reconciliation records',()=>this.reconciliations.countDocuments({shopId:tenant,reconciliationDate:{$gte:start,$lt:end}}).exec()),
    ]);
    return {date:localYmd(now,timezone),timezone,asOf:now.toISOString(),branchId:branchId??null,pendingOrders,earlierPendingOrders,refundReviewOrders,sharedLowStock,pendingVariances,reconciliationsToday};
  }
}
