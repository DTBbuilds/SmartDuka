import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Purchase, PurchaseDocument } from '../purchases/purchase.schema';
import { Supplier, SupplierDocument } from '../suppliers/supplier.schema';
import { Shop, ShopDocument } from '../shops/schemas/shop.schema';
import { requireShopObjectId } from '../common/shop-record-scope';

const LIMIT = 200;
const validAmount = (amount: unknown): amount is number =>
  typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= Number.MAX_SAFE_INTEGER;

@Injectable()
export class SupplierPurchaseReviewService {
  constructor(
    @InjectModel(Shop.name) private readonly shops: Model<ShopDocument>,
    @InjectModel(Purchase.name) private readonly purchases: Model<PurchaseDocument>,
    @InjectModel(Supplier.name) private readonly suppliers: Model<SupplierDocument>,
  ) {}

  async read(shopId: string) {
    const tenant = requireShopObjectId(shopId);
    const shop = await this.shops.findOne({ _id: tenant }).select('status').lean().exec();
    if (!shop || shop.status !== 'active') throw new ForbiddenException('Active shop required');

    // Receiving is an inventory event, not evidence of payment or credit.
    // The existing purchase schema has no recorded currency or settlement history.
    const [pending, received] = await Promise.all(
      (['pending', 'received'] as const).map(status =>
        this.purchases.find({ shopId: tenant, status })
          .select('purchaseNumber supplierId branchId status totalCost expectedDeliveryDate receivedDate receivingClaimId invoiceNumber')
          .sort({ createdAt: -1, _id: -1 }).limit(LIMIT + 1).lean().exec(),
      ),
    );
    const visible = [...pending.slice(0, LIMIT), ...received.slice(0, LIMIT)];
    const ids = [...new Set(visible.map(row => String(row.supplierId)).filter(id => /^[a-f0-9]{24}$/i.test(id)))];
    // Never populate unscoped supplier references: a stale or cross-shop reference
    // must not disclose the other tenant's name.
    const names = ids.length ? await this.suppliers.find({
      shopId: tenant, _id: { $in: ids.map(id => new Types.ObjectId(id)) },
    }).select('name').lean().exec() : [];
    const byId = new Map(names.map(s => [String(s._id), s.name]));
    const date = (value: unknown) => value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null;
    const map = (r: typeof visible[number]) => ({
      id: String(r._id),
      purchaseNumber: r.purchaseNumber,
      supplierName: byId.get(String(r.supplierId)) ?? null,
      branchId: r.branchId ? String(r.branchId) : null,
      status: r.status,
      receivingInProgress: r.status === 'pending' && !!r.receivingClaimId,
      recordedCost: validAmount(r.totalCost) ? r.totalCost : null,
      currency: null,
      settlementStatus: 'unknown' as const,
      invoiceNumber: r.invoiceNumber || null,
      expectedDeliveryDate: date(r.expectedDeliveryDate),
      receivedDate: date(r.receivedDate),
    });
    return {
      asOf: new Date().toISOString(), scope: 'shop' as const,
      pending: pending.slice(0, LIMIT).map(map), received: received.slice(0, LIMIT).map(map),
      pendingTruncated: pending.length > LIMIT, receivedTruncated: received.length > LIMIT,
    };
  }
}
