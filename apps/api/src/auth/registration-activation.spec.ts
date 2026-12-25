import { Types } from 'mongoose';
import { AuthService } from './auth.service';

describe('verified registration activation orchestration', () => {
  const id = new Types.ObjectId().toString();
  const ownerId = new Types.ObjectId().toString();
  const dto = {
    shop: { shopName: 'Fixture shop', businessType: 'retail', country: 'KE', county: 'Nairobi', city: 'Nairobi', currency: 'KES' },
    admin: { name: 'Fixture owner', email: 'fixture@example.test', phone: '0712345678', password: 'fixture-only-password' },
  };
  const profile = { googleId: 'fixture-google-id', email: dto.admin.email, name: dto.admin.name, emailVerified: true, emailAuthoritative: true };
  const owner = { _id: ownerId, shopId: id, name: dto.admin.name, email: dto.admin.email, role: 'admin', status: 'active', emailVerified: true };
  const fixture = () => {
    const pending = { _id: id, shopId: 'SHOP-FIXTURE', name: dto.shop.shopName, email: owner.email, status: 'pending', currency: 'KES' };
    const shops = { create: jest.fn().mockResolvedValue(pending), activateNewRegistration: jest.fn().mockResolvedValue({ ...pending, status: 'active' }) };
    const users = { create: jest.fn().mockResolvedValue({ ...owner, emailVerified: false }), updateEmailVerified: jest.fn().mockResolvedValue(owner), createGoogleUser: jest.fn().mockResolvedValue(owner), findByGoogleId: jest.fn().mockResolvedValue(null), findByEmail: jest.fn().mockResolvedValue(null) };
    const otp = { isEmailRecentlyVerified: jest.fn().mockResolvedValue(true) };
    const settings = { initializeRegistrationTax: jest.fn().mockResolvedValue(undefined), syncReceiptSettingsFromShop: jest.fn().mockResolvedValue(undefined), applyBusinessTypeConfig: jest.fn().mockResolvedValue(undefined) };
    const jwt = { sign: jest.fn().mockReturnValue('fixture-token') };
    const service = new AuthService(users as any, shops as any, jwt as any, settings as any, {} as any, undefined, undefined, undefined, undefined, undefined, otp as any);
    const notify = jest.spyOn(service as any, 'notifySuperAdminNewShop').mockImplementation(() => undefined);
    return { service, shops, users, otp, jwt, notify };
  };
  it('activates after OTP and verified owner persistence, before signing a token', async () => {
    const { service, shops, users, jwt, notify } = fixture();
    const result = await service.registerShop(dto);
    expect(result.shop.status).toBe('active');
    expect(result.shop.currency).toBe('KES');
    expect(shops.activateNewRegistration).toHaveBeenCalledWith(id, owner, 'email_otp');
    expect(users.updateEmailVerified.mock.invocationCallOrder[0]).toBeLessThan(shops.activateNewRegistration.mock.invocationCallOrder[0]);
    expect(shops.activateNewRegistration.mock.invocationCallOrder[0]).toBeLessThan(jwt.sign.mock.invocationCallOrder[0]);
    expect(notify).toHaveBeenCalledWith(dto.shop.shopName, id);
  });
  it('rejects missing OTP proof before creating a shop', async () => {
    const { service, shops, otp, notify } = fixture();
    otp.isEmailRecentlyVerified.mockResolvedValue(false);
    await expect(service.registerShop(dto)).rejects.toThrow('Email not verified');
    expect(shops.create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
  it('does not activate or issue a token when verified owner persistence fails', async () => {
    const { service, shops, users, jwt, notify } = fixture();
    users.updateEmailVerified.mockResolvedValue(null);
    await expect(service.registerShop(dto)).rejects.toThrow('Account verification could not be confirmed');
    expect(shops.activateNewRegistration).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
  it('activates a verified Google registration', async () => {
    const { service, shops, notify } = fixture();
    const result = await service.registerShopWithGoogle(profile, { ...dto.shop, phone: dto.admin.phone });
    expect(result.shop.status).toBe('active');
    expect(shops.activateNewRegistration).toHaveBeenCalledWith(id, owner, 'google');
    expect(notify).toHaveBeenCalledWith(dto.shop.shopName, id);
  });
  it('rejects Google identity without authoritative verification before creating a shop', async () => {
    const { service, shops } = fixture();
    await expect(service.registerShopWithGoogle({ ...profile, emailAuthoritative: false }, { ...dto.shop, phone: dto.admin.phone })).rejects.toThrow('Verified Google identity is required');
    expect(shops.create).not.toHaveBeenCalled();
  });
  it('does not sign tokens or notify if activation is refused', async () => {
    const { service, shops, jwt, notify } = fixture();
    shops.activateNewRegistration.mockRejectedValue(new Error('Activation refused'));
    await expect(service.registerShop(dto)).rejects.toThrow('Activation refused');
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
