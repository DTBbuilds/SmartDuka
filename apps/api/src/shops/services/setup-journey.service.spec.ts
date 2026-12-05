import { ForbiddenException } from '@nestjs/common';
import { SetupJourneyService } from './setup-journey.service';

const id = '507f1f77bcf86cd799439011';
const make = (status = 'active', found = true) => {
  const shops = { findOne: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ status }) }) }) }) };
  const model = () => ({ exists: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(found ? { _id: id } : null) }) });
  const products = model(), orders = model(), reconciliations = model();
  return { service: new SetupJourneyService(shops as any, products as any, orders as any, reconciliations as any), shops, products, orders, reconciliations };
};
describe('SD-ACTIVATION-002 shop setup evidence', () => {
  it('scopes all reads to the authenticated shop and requires paid sale evidence', async () => {
    const x = make();
    expect(await x.service.read(id)).toEqual({approved:true, product:true, paidSale:true, reconciliation:true});
    for (const m of [x.products, x.orders, x.reconciliations]) expect(m.exists.mock.calls[0][0].shopId.toString()).toBe(id);
    expect(x.orders.exists).toHaveBeenCalledWith(expect.objectContaining({status:'completed',paymentStatus:'paid',transactionType:'sale',deletedAt:null}));
    expect(x.products.exists).toHaveBeenCalledWith(expect.objectContaining({status:'active',deletedAt:null,price:{$gt:0}}));
  });
  it('returns false for absent evidence, not fabricated completion', async () => {
    expect(await make('active',false).service.read(id)).toEqual({approved:true,product:false,paidSale:false,reconciliation:false});
  });
  it('does not inspect operational records for unapproved shops', async () => {
    const x = make('pending');
    expect(await x.service.read(id)).toEqual({approved:false,product:null,paidSale:null,reconciliation:null});
    expect(x.orders.exists).not.toHaveBeenCalled();
    expect(x.products.exists).not.toHaveBeenCalled();
  });
  it('fails closed on malformed tenant identifiers', async () => {
    await expect(make().service.read('bad-id')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
