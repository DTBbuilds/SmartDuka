import { MpesaMultiTenantService } from './mpesa-multi-tenant.service';
import { MpesaEncryptionService } from './mpesa-encryption.service';
import { MpesaTransactionStatus } from '../schemas/mpesa-transaction.schema';
import { Types } from 'mongoose';

describe('merchant-owned M-Pesa checkout', () => {
  const shopId = '507f1f77bcf86cd799439011';
  const orderId = '507f1f77bcf86cd799439012';
  const cashierId = '507f1f77bcf86cd799439013';
  const data = { shopId, orderId, cashierId, orderNumber: 'TEST-1', phoneNumber: '254712345678', amount: 100 };
  const configured = (env: Record<string, string>) => ({ get: (key: string, fallback?: string) => env[key] ?? fallback }) as any;
  let shop: any;
  let service: MpesaMultiTenantService;
  let request: jest.SpyInstance;
  let save: jest.Mock;
  let records: any[];

  beforeEach(() => {
    records = [];
    save = jest.fn(async function (this: any) { return this; });
    class Model {
      static findOne() { return { session: () => ({ exec: async () => null }) }; }
      _id = new Types.ObjectId();
      save = save;
      $session = jest.fn();
      constructor(values: any) {
        Object.assign(this, values);
        records.push(this);
      }
    }
    shop = { mpesaConfig: { enabled: true, type: 'paybill', shortCode: '123456', consumerKey: 'test-key', consumerSecret: 'test-secret', passkey: 'test-passkey', verificationStatus: 'verified' } };
    const cfg = configured({ MPESA_PAYMENTS_PAUSED: 'false', MPESA_ENV: 'sandbox' });
    service = new MpesaMultiTenantService(
      { findById: () => ({ select: () => ({ exec: async () => shop }) }), updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }), db: { transaction: async (fn: (session: object) => Promise<unknown>) => fn({ fixture: true }) } } as any,
      Model as any, cfg, new MpesaEncryptionService(cfg), {} as any, {} as any,
    );
    request = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({ access_token: 'sandbox-mock-token' }),
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['paybill', 'CustomerPayBillOnline'],
    ['till', 'CustomerBuyGoodsOnline'],
  ])('uses the shop account for %s and records the attempt before sending', async (type, transactionType) => {
    shop.mpesaConfig.type = type;
    request.mockImplementationOnce(async (_url, init) => {
      expect(save).toHaveBeenCalledTimes(1);
      expect(records[0].status).toBe(MpesaTransactionStatus.CREATED);
      expect(JSON.parse(init.body)).toMatchObject({
        BusinessShortCode: shop.mpesaConfig.shortCode, PartyB: shop.mpesaConfig.shortCode,
        TransactionType: transactionType, Amount: data.amount,
      });
      return Response.json({ ResponseCode: '0', CheckoutRequestID: 'checkout-1', MerchantRequestID: 'merchant-1' });
    });
    await expect(service.initiateSTKPush(data)).resolves.toMatchObject({ success: true, checkoutRequestId: 'checkout-1' });
    expect(save).toHaveBeenCalledTimes(2);
    expect(records[0]).toMatchObject({ status: MpesaTransactionStatus.PENDING, isShopSpecific: true });
  });

  it('refuses a missing cashier identity before OAuth', async () => {
    await expect(service.initiateSTKPush({ ...data, cashierId: undefined })).rejects.toThrow('cashier required');
    expect(request).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('does not send an STK request when the amount would require rounding', async () => {
    await expect(service.initiateSTKPush({ ...data, amount: 100.1 })).rejects.toThrow('whole KES');
    expect(request).not.toHaveBeenCalled();
  });

  it('does not dispatch when merchant routing changes after attempt persistence', async () => {
    shop.mpesaConfig.routingRevision = 'before';
    save.mockImplementationOnce(async function (this: any) { shop.mpesaConfig.routingRevision = 'after'; return this; });
    await expect(service.initiateSTKPush(data)).resolves.toMatchObject({ success: false, error: expect.stringContaining('No payment was sent') });
    expect(request).toHaveBeenCalledTimes(1); // only mocked OAuth
    expect(records[0].status).toBe(MpesaTransactionStatus.FAILED);
  });

  it('does not dispatch if the local attempt cannot be written', async () => {
    save.mockRejectedValueOnce(new Error('db unavailable'));
    await expect(service.initiateSTKPush(data)).rejects.toThrow('No payment was sent');
    expect(request).toHaveBeenCalledTimes(1); // only OAuth
  });

  it.each([
    () => Response.json({ ResponseCode: '0' }),
    () => Response.json({ ResponseCode: '98765' }),
    () => Response.json({ errorCode: '400.002.02', MerchantRequestID: 'partial' }, { status: 400 }),
    () => Response.json({ ResponseCode: '0', errorCode: '400.002.02', MerchantRequestID: 'mr', CheckoutRequestID: 'co' }),
    () => Response.json({ errorCode: '1' }, { status: 503 }),
    () => new Response('bad gateway', { status: 502 }),
    () => { throw new Error('socket lost'); },
  ])('preserves the attempt after an ambiguous provider response', async (outcome) => {
    request.mockImplementationOnce(async () => outcome());
    await expect(service.initiateSTKPush(data)).resolves.toMatchObject({ success: false, unresolved: true, transactionId: expect.any(String) });
    expect(records[0].status).toBe(MpesaTransactionStatus.CREATED);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('records a definitive provider rejection as failed', async () => {
    request.mockResolvedValueOnce(Response.json({ errorCode: '400.002.02' }, { status: 400 }));
    await expect(service.initiateSTKPush(data)).resolves.toMatchObject({ success: false, responseCode: '400.002.02' });
    expect(records[0].status).toBe(MpesaTransactionStatus.FAILED);
  });

  it('never uses platform credentials when the shop has no configuration', async () => {
    shop.mpesaConfig = {};
    await expect(service.initiateSTKPush(data)).rejects.toThrow('not configured');
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['', 'g'.repeat(64)])('rejects credential writes with a missing or malformed key', (key) => {
    const encryption = new MpesaEncryptionService(configured({ MPESA_ENCRYPTION_KEY: key }));
    encryption.onModuleInit();
    expect(encryption.isEncryptionEnabled()).toBe(false);
    expect(() => encryption.encrypt('fixture-only')).toThrow('credential storage is not configured');
  });

  it('binds credentials to the tenant and field, rejecting ciphertext copied across either boundary', () => {
    const encryption = new MpesaEncryptionService(configured({ MPESA_ENCRYPTION_KEY: '7a'.repeat(32) }));
    encryption.onModuleInit();
    const values = { consumerKey: 'fixture-key', consumerSecret: 'fixture-secret', passkey: 'fixture-passkey' };
    const encrypted = encryption.encryptShopCredentials(shopId, values);
    expect(encryption.decryptShopCredentials(shopId, encrypted)).toMatchObject(values);
    expect(() => encryption.decryptShopCredentials('507f1f77bcf86cd799439099', encrypted)).toThrow();
    const swapped = { ...encrypted, consumerSecret: encrypted.consumerKey, consumerSecretIv: encrypted.consumerKeyIv, consumerSecretTag: encrypted.consumerKeyTag };
    expect(() => encryption.decryptShopCredentials(shopId, swapped)).toThrow();
    expect(() => encryption.decryptShopCredentials(shopId, { ...encrypted, credentialBindingVersion: undefined })).toThrow();
    expect(() => encryption.decryptShopCredentials(shopId, { ...encrypted, passkeyTag: undefined })).toThrow();
    expect(encryption.encryptShopCredentials(shopId, values).consumerKey).not.toBe(encrypted.consumerKey);
  });

  it('selects exactly the recorded shop key, detects substituted sets and supports staged rotation', () => {
    const keys = { old: 'a1'.repeat(32), current: 'b2'.repeat(32), alias: 'a1'.repeat(32) };
    const serviceFor = (active: string, allowed: Record<string,string>) => {
      const enc = new MpesaEncryptionService(configured({
        MPESA_SHOP_ACTIVE_KEY_ID: active, MPESA_SHOP_KEYS_JSON: JSON.stringify(allowed),
      }));
      enc.onModuleInit();
      return enc;
    };
    const credentials = { consumerKey: 'sample-key', consumerSecret: 'sample-secret', passkey: 'sample-pass' };
    const old = serviceFor('old', keys);
    const first = old.encryptShopCredentials(shopId, credentials);
    const next = serviceFor('current', keys);
    const replacement = next.encryptShopCredentials(shopId, credentials);
    expect(first).toMatchObject({ credentialBindingVersion: 2, credentialKeyId: 'old' });
    expect(replacement).toMatchObject({ credentialBindingVersion: 2, credentialKeyId: 'current' });
    expect(next.decryptShopCredentials(shopId, first)).toEqual(credentials);
    expect(() => next.decryptShopCredentials(shopId, { ...first, credentialKeyId: 'alias' })).toThrow();
    expect(() => next.decryptShopCredentials(shopId, { ...first, credentialSetId: replacement.credentialSetId })).toThrow();
    expect(() => next.decryptShopCredentials(shopId, { ...first, consumerKeyTag: String(first.consumerKeyTag).slice(0, 24) })).toThrow();
    expect(() => next.decryptShopCredentials(shopId, { ...first, credentialBindingVersion: 1 }, true)).toThrow();
    const retired = serviceFor('current', { current: keys.current });
    expect(() => retired.decryptShopCredentials(shopId, first, true)).toThrow();
    expect(retired.decryptShopCredentials(shopId, replacement)).toEqual(credentials);
  });

  it.each(['{}', 'bad-json', '[]', '{"missing":"xyz"}'])('rejects invalid explicit key configuration, even with an old key present', encoded => {
    const enc = new MpesaEncryptionService(configured({
      MPESA_ENCRYPTION_KEY: '7a'.repeat(32), MPESA_SHOP_ACTIVE_KEY_ID: 'missing', MPESA_SHOP_KEYS_JSON: encoded,
    }));
    enc.onModuleInit();
    expect(enc.isShopEncryptionEnabled()).toBe(false);
    expect(() => enc.encryptShopCredentials(shopId, { consumerKey: 'k', consumerSecret: 's', passkey: 'p' })).toThrow();
  });

  it('encrypts new credentials and refuses to treat incomplete ciphertext as plaintext', () => {
    const encryption = new MpesaEncryptionService(configured({ MPESA_ENCRYPTION_KEY: '7a'.repeat(32) }));
    encryption.onModuleInit();
    const encrypted = encryption.encrypt('fixture-only');
    expect(encrypted.encrypted).not.toBe('fixture-only');
    expect(encryption.decrypt(encrypted.encrypted, encrypted.iv, encrypted.tag)).toBe('fixture-only');
    expect(() => encryption.decryptMpesaConfig({ passkey: encrypted.encrypted, passkeyIv: encrypted.iv })).toThrow('cannot be decrypted');
  });
});
