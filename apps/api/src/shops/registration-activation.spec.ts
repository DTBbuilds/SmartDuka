import { Types } from 'mongoose';
import { ShopsService } from './shops.service';

describe('registration-only workspace activation', () => {
  const shopId = new Types.ObjectId().toString();
  const ownerId = new Types.ObjectId().toString();
  const owner = { _id: ownerId, shopId, email: 'fixture@example.test', role: 'admin', status: 'active', emailVerified: true };
  const fixture = () => {
    const exec = jest.fn().mockResolvedValue({ _id: shopId, status: 'active' });
    const model = { findOneAndUpdate: jest.fn().mockReturnValue({ exec }) };
    return { model, exec, service: new ShopsService(model as any, {} as any) };
  };

  it.each(['email_otp', 'google'] as const)('activates a fresh registration for verified owner (%s)', async method => {
    const { model, service } = fixture();
    await expect(service.activateNewRegistration(shopId, owner, method)).resolves.toMatchObject({ status: 'active' });
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(shopId), email: owner.email, status: 'pending',
        ownerId: null, deletedAt: null, isFlagged: { $ne: true },
        rejectionDate: null, suspensionDate: null, verificationBy: null },
      { $set: { status: 'active', ownerId: new Types.ObjectId(ownerId),
        registrationActivatedAt: expect.any(Date), registrationActivationMethod: method } },
      { new: true, runValidators: true },
    );
  });

  it.each([
    { emailVerified: false }, { role: 'cashier' }, { status: 'disabled' },
    { shopId: new Types.ObjectId().toString() }, { _id: 'invalid' },
  ])('rejects unauthorized owner evidence without updating a shop', async change => {
    const { model, service } = fixture();
    await expect(service.activateNewRegistration(shopId, { ...owner, ...change }, 'email_otp')).rejects.toThrow('Verified shop owner required');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('fails closed when conditional activation does not match', async () => {
    const { exec, service } = fixture();
    exec.mockResolvedValueOnce(null);
    await expect(service.activateNewRegistration(shopId, owner, 'google')).rejects.toThrow('Shop activation could not be confirmed');
  });
});
