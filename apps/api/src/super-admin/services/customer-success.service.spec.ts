import { Types } from 'mongoose';
import { CustomerSuccessService, supportStage } from './customer-success.service';

const id = new Types.ObjectId();
const shop = { _id: id, name: 'Fixture shop', createdAt: new Date('2026-01-01') };
const chain = (value: unknown) => {
  const q = { select: jest.fn(), sort: jest.fn(), limit: jest.fn(), lean: jest.fn(), exec: jest.fn().mockResolvedValue(value) };
  q.select.mockReturnValue(q); q.sort.mockReturnValue(q); q.limit.mockReturnValue(q); q.lean.mockReturnValue(q);
  return q;
};

describe('CustomerSuccessService', () => {
  const fixture = () => {
    const shops = { find: jest.fn().mockReturnValue(chain([shop])), findOne: jest.fn().mockReturnValue(chain(shop)) };
    const activities = { findOne: jest.fn().mockReturnValue(chain(null)) };
    const journey = { read: jest.fn().mockResolvedValue({ approved: true, product: false, paidSale: false, reconciliation: false }) };
    const service = new CustomerSuccessService(shops as any, activities as any, journey as any);
    return { shops, activities, journey, service };
  };
  it('distinguishes current setup evidence from business activity', () => {
    expect(supportStage(false, false, false)).toBe('first_product');
    expect(supportStage(true, false, true)).toBe('first_sale');
    expect(supportStage(false, true, false)).toBe('selling_no_recent_activity');
    expect(supportStage(true, true, true)).toBe('selling_recent_activity');
  });
  it('scopes recent snapshots to active, non-deleted shops and excludes passive actions', async () => {
    const { shops, activities, journey, service } = fixture();
    const result = await service.recent();
    expect(shops.find).toHaveBeenCalledWith({ status: 'active', deletedAt: null });
    expect(journey.read).toHaveBeenCalledWith(String(id));
    const query = activities.findOne.mock.calls[0][0];
    expect(query.shopId).toEqual(id);
    expect(query.action.$in).not.toContain('heartbeat');
    expect(query.action.$in).not.toContain('login');
    expect(query.timestamp.$lte.getTime() - query.timestamp.$gte.getTime()).toBe(30 * 86400000);
    expect(result.rows[0]).toMatchObject({ shopId: String(id), stage: 'first_product', lastObservedBusinessActivity: null });
    expect(result.unavailable).toBe(0);
  });
  it('bounds the newest-shop sample and discloses missing evidence', async () => {
    const { shops, journey, service } = fixture();
    shops.find.mockReturnValue(chain(Array.from({ length: 21 }, () => shop)));
    journey.read.mockRejectedValueOnce(new Error('unavailable'));
    const result = await service.recent();
    expect(journey.read).toHaveBeenCalledTimes(20);
    expect(result.moreShops).toBe(true);
    expect(result.rows).toHaveLength(19);
    expect(result.unavailable).toBe(1);
  });
  it('rejects invalid or unavailable shops and does not claim inactive shops are active', async () => {
    const { shops, journey, service } = fixture();
    await expect(service.detail('invalid')).rejects.toThrow('Active shop not found');
    expect(shops.findOne).not.toHaveBeenCalled();
    journey.read.mockResolvedValueOnce({ approved: false, product: null, paidSale: null, reconciliation: null });
    await expect(service.detail(String(id))).rejects.toThrow('Active shop not found');
    expect(shops.findOne).toHaveBeenCalledWith({ _id: id, status: 'active', deletedAt: null });
  });
});
