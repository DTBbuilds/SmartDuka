import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop, ShopDocument } from '../schemas/shop.schema';
import { Product, ProductDocument } from '../../inventory/schemas/product.schema';
import { Order, OrderDocument } from '../../sales/schemas/order.schema';
import { Reconciliation, ReconciliationDocument } from '../../financial/reconciliation.schema';

// A current, shop-wide evidence snapshot, not an immutable historical funnel.
// No writes, cross-shop selectors, simulated milestones or financial actions.
@Injectable()
export class SetupJourneyService {
  constructor(
    @InjectModel(Shop.name) private readonly shops: Model<ShopDocument>,
    @InjectModel(Product.name) private readonly products: Model<ProductDocument>,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(Reconciliation.name) private readonly reconciliations: Model<ReconciliationDocument>,
  ) {}

  async read(shopId: string) {
    if (!Types.ObjectId.isValid(shopId)) throw new ForbiddenException('Shop admin required');
    const id = new Types.ObjectId(shopId);
    const shop = await this.shops.findOne({ _id: id }).select('status').lean().exec();
    if (!shop) throw new ForbiddenException('Shop unavailable');
    if (shop.status !== 'active') {
      return { approved: false, product: null, paidSale: null, reconciliation: null };
    }
    const [product, paidSale, reconciliation] = await Promise.all([
      this.products.exists({ shopId: id, status: 'active', deletedAt: null, price: { $gt: 0 } }).exec(),
      this.orders.exists({ shopId: id, status: 'completed', paymentStatus: 'paid', transactionType: 'sale', deletedAt: null }).exec(),
      this.reconciliations.exists({ shopId: id, status: 'reconciled' }).exec(),
    ]);
    return { approved: true, product: !!product, paidSale: !!paidSale, reconciliation: !!reconciliation };
  }
}
