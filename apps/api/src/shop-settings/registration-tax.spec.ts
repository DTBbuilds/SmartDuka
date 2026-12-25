import { ShopSettingsService } from './shop-settings.service';

describe('Owner-controlled registration tax', () => {
  const shopId = '507f1f77bcf86cd799439011';
  const fixture = () => {
    const policy = { enabled: false, rate: 0, inclusive: false, name: 'Tax', appliedByDefault: false };
    const model = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async (value: any) => value),
      findOneAndUpdate: jest.fn().mockImplementation(async (_filter: any, update: any) => update),
    };
    const shopModel = {
      findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ name: 'Fixture shop' }) }),
    };
    return { model, shopModel, service: new ShopSettingsService(model as any, shopModel as any), policy };
  };
  it('creates a disabled zero-rate configuration without country assumptions', async () => {
    const { service, model, policy } = fixture();
    await service.initializeRegistrationTax(shopId, { mode: 'defer' });
    expect(model.create).toHaveBeenCalledWith(expect.objectContaining({ shopId, tax: expect.objectContaining(policy) }));
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('stores only the explicit owner rate and pricing treatment', async () => {
    const { service, model } = fixture();
    await service.initializeRegistrationTax(shopId, { mode: 'configure', rate: 0.1, name: 'GST', pricing: 'inclusive' });
    expect(model.findOneAndUpdate).toHaveBeenCalledWith({ shopId }, expect.objectContaining({ tax: expect.objectContaining({ enabled: true, rate: 0.1, name: 'GST', inclusive: true }) }), expect.any(Object));
  });
  it('preserves existing owner settings when setup is deferred', async () => {
    const { service, model } = fixture();
    model.findOne.mockResolvedValue({ tax: { enabled: true, rate: 0.16 } });
    await service.initializeRegistrationTax(shopId, { mode: 'defer' });
    expect(model.create).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
