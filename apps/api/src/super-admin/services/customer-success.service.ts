import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop, ShopDocument } from '../../shops/schemas/shop.schema';
import { Activity, ActivityDocument } from '../../activity/schemas/activity.schema';
import { SetupJourneyService } from '../../shops/services/setup-journey.service';

const PAGE_SIZE = 20;
const DAY = 86400000;
// Exclude login, heartbeat and background activity from business-use evidence.
const BUSINESS_ACTIONS = ['checkout', 'product_add', 'product_edit', 'stock_update', 'shift_start', 'shift_end', 'shift_reconcile'];

export function supportStage(product: boolean, paidSale: boolean, recentActivity: boolean) {
  if (paidSale) return recentActivity ? 'selling_recent_activity' : 'selling_no_recent_activity';
  return product ? 'first_sale' : 'first_product';
}

@Injectable()
export class CustomerSuccessService {
  constructor(
    @InjectModel(Shop.name) private readonly shops: Model<ShopDocument>,
    @InjectModel(Activity.name) private readonly activities: Model<ActivityDocument>,
    private readonly journey: SetupJourneyService,
  ) {}

  private async snapshot(shop: { _id: unknown; name: string; createdAt: Date }, now: Date) {
    const id = String(shop._id);
    const since = new Date(now.getTime() - 30 * DAY);
    const [milestones, last] = await Promise.all([
      this.journey.read(id),
      this.activities.findOne({
        shopId: new Types.ObjectId(id),
        action: { $in: BUSINESS_ACTIONS },
        timestamp: { $gte: since, $lte: now },
        createdAt: { $gte: since, $lte: now },
      }).sort({ createdAt: -1 }).select('timestamp -_id').lean().exec(),
    ]);
    // A concurrent status change must not be presented as an active shop.
    if (!milestones.approved || milestones.product === null || milestones.paidSale === null) return null;
    return {
      shopId: id, name: shop.name, registeredAt: shop.createdAt,
      saleReadyProduct: milestones.product, paidSale: milestones.paidSale,
      lastObservedBusinessActivity: last?.timestamp ?? null,
      stage: supportStage(milestones.product, milestones.paidSale, !!last),
    };
  }

  async recent() {
    const now = new Date();
    const shops = await this.shops.find({ status: 'active', deletedAt: null })
      .select('_id name createdAt').sort({ createdAt: -1, _id: -1 }).limit(PAGE_SIZE + 1).lean().exec();
    const rows: NonNullable<Awaited<ReturnType<CustomerSuccessService['snapshot']>>>[] = [];
    let unavailable = 0;
    for (let offset = 0; offset < Math.min(PAGE_SIZE, shops.length); offset += 4) {
      const results = await Promise.allSettled(shops.slice(offset, Math.min(offset + 4, PAGE_SIZE)).map(shop => this.snapshot(shop, now)));
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) rows.push(result.value);
        else unavailable++;
      }
    }
    return { asOf: now, scope: 'newest_active_shops', activityWindowDays: 30,
      limit: PAGE_SIZE, moreShops: shops.length > PAGE_SIZE, unavailable, rows };
  }

  async detail(shopId: string) {
    if (!/^[0-9a-fA-F]{24}$/.test(shopId)) throw new NotFoundException('Active shop not found');
    const shop = await this.shops.findOne({ _id: new Types.ObjectId(shopId), status: 'active', deletedAt: null })
      .select('_id name createdAt').lean().exec();
    if (!shop) throw new NotFoundException('Active shop not found');
    const now = new Date();
    const row = await this.snapshot(shop, now);
    if (!row) throw new NotFoundException('Active shop not found');
    return { asOf: now, activityWindowDays: 30, row };
  }
}
