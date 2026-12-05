import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ownedRecordFilter, requireShopObjectId } from './shop-record-scope';
import { CustomersService } from '../customers/customers.service';
import { CustomersController } from '../customers/customers.controller';
import { ReconciliationService } from '../financial/reconciliation.service';
import { ReconciliationController } from '../financial/reconciliation.controller';

const SHOP = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';
const RECORD = '507f1f77bcf86cd799439013';
const actor = { shopId: SHOP, sub: 'staff' };
const doc = { _id: RECORD, shopId: SHOP, totalSpent: 0, totalPurchases: 0, variance: 2, variances: [], save: jest.fn(async () => undefined) };
const matches = (filter: any) => filter.shopId.toString() === SHOP && filter._id.toString() === RECORD;
const exec = (value: unknown) => ({ exec: async () => value });
const model = () => ({
  findOne: jest.fn((filter) => exec(matches(filter) ? doc : null)),
  findOneAndUpdate: jest.fn((filter, _update, _opts) => exec(matches(filter) ? doc : null)),
  findOneAndDelete: jest.fn((filter) => exec(matches(filter) ? doc : null)),
});
const build = () => {
  const customers = model(), reconciliations = model();
  const cache = { deletePattern: jest.fn() };
  const cs = new CustomersService(customers as any, {} as any, {} as any, cache as any);
  const rs = new ReconciliationService(reconciliations as any, {} as any, {} as any);
  return { customers, reconciliations, cs, rs, cc: new CustomersController(cs), rc: new ReconciliationController(rs), cache };
};
describe('SD-INTEGRITY-001 shop-scoped records', () => {
  it('requires valid authenticated shop and record identity', () => {
    expect(() => requireShopObjectId(undefined)).toThrow(ForbiddenException);
    expect(() => ownedRecordFilter(SHOP, 'invalid')).toThrow(NotFoundException);
    expect(ownedRecordFilter(SHOP, RECORD).shopId.toString()).toBe(SHOP);
  });
  it('allows own customer reads and hides unavailable records', async () => {
    const x = build();
    expect(await x.cc.findById(RECORD, actor)).toEqual(doc);
    await expect(x.cc.findById(RECORD, {...actor, shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.cc.getInsights(RECORD, {...actor, shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.cc.getCustomerStats(RECORD, {...actor, shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
  });
  it('only writes permitted fields and scopes updates and deletion', async () => {
    const x = build();
    await x.cc.update(RECORD, {name:'Example',shopId:OTHER,totalSpent:999} as any, actor);
    expect(x.customers.findOneAndUpdate).toHaveBeenCalledWith(ownedRecordFilter(SHOP, RECORD),{$set:{name:'Example'}},{new:true,runValidators:true});
    await expect(x.cc.update(RECORD,{name:'Example'},{...actor,shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.cc.delete(RECORD,{...actor,shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    expect(await x.cc.delete(RECORD, actor)).toEqual(doc);
  });
  it('scopes internal purchase statistics and segment updates', async () => {
    const x = build();
    expect(await x.cs.updatePurchaseStats(OTHER, RECORD, 25)).toBeNull();
    expect(x.customers.findOne).not.toHaveBeenCalled();
    expect(await x.cs.updatePurchaseStats(SHOP, RECORD, 25)).toEqual(doc);
    expect(x.customers.findOne).toHaveBeenCalledWith(ownedRecordFilter(SHOP, RECORD));
  });
  it('allows own reconciliation actions, rejects missing records', async () => {
    const x = build();
    expect(await x.rc.approveReconciliation(RECORD, {}, actor)).toEqual(doc);
    await expect(x.rc.approveReconciliation(RECORD, {}, {...actor,shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    await expect(x.rc.investigateVariance(RECORD,{varianceType:'cash',investigationNotes:'Reviewed'}, {...actor,shopId:OTHER})).rejects.toBeInstanceOf(NotFoundException);
    expect(await x.rc.investigateVariance(RECORD,{varianceType:'cash',investigationNotes:'Reviewed'}, actor)).toEqual(doc);
    expect(x.reconciliations.findOne).toHaveBeenCalledWith(ownedRecordFilter(SHOP, RECORD));
  });
});
