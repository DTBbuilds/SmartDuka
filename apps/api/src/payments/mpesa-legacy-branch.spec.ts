import { BadRequestException, GoneException } from '@nestjs/common';
import { model } from 'mongoose';
import { BranchSchema } from '../branches/branch.schema';
import { BranchesController } from '../branches/branches.controller';
import { BranchesService } from '../branches/branches.service';

describe('Merchant-only M-Pesa settings', () => {
  const shopId = '507f1f77bcf86cd799439011';
  const branchId = '507f1f77bcf86cd799439012';
  const cashierId = '507f1f77bcf86cd799439013';
  const legacy = { enabled: true, consumerSecret: 'old-branch-value', passkey: 'old-branch-key' };

  it('retires the branch-specific payment writer', () => {
    const controller = new BranchesController({} as BranchesService);
    expect(() => controller.updatePaymentConfig()).toThrow(GoneException);
  });

  it('rejects embedded credentials before a branch is created or audited', async () => {
    const service = new BranchesService({} as any, {} as any, {} as any, undefined, undefined);
    const input = { code: 'BR1', name: 'Test', paymentConfig: legacy };
    await expect(service.create(shopId, cashierId, input)).rejects.toThrow(BadRequestException);
  });

  it.each([
    { paymentConfig: legacy },
    { 'paymentConfig.enabled': true },
    { $set: { paymentConfig: legacy } },
    { shopId: '507f1f77bcf86cd799439014' },
  ])('blocks non-editable fields before accessing the branch', async change => {
    const service = new BranchesService({} as any, {} as any, {} as any, undefined, undefined);
    await expect(service.update(branchId, shopId, cashierId, { name: 'Test', ...change }))
      .rejects.toThrow(BadRequestException);
  });

  it('excludes even explicitly loaded historical keys from JSON and audit data', () => {
    const Branch = model('PosBoundaryBranch', BranchSchema);
    expect(BranchSchema.path('paymentConfig').options.select).toBe(false);
    const branch = new Branch({ name: 'Test', paymentConfig: legacy });
    expect(branch.paymentConfig?.consumerSecret).toBe(legacy.consumerSecret);
    expect(branch.toObject()).not.toHaveProperty('paymentConfig');
    expect(JSON.parse(JSON.stringify(branch))).not.toHaveProperty('paymentConfig');
  });
});
