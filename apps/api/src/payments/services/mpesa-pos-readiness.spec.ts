import { MpesaMultiTenantService } from './mpesa-multi-tenant.service';
import { MpesaEncryptionService } from './mpesa-encryption.service';
import { ShopSchema } from '../../shops/schemas/shop.schema';
import { Mongoose } from 'mongoose';

describe('merchant M-Pesa readiness and secret isolation', () => {
  const id = '507f1f77bcf86cd799439011';
  const config = { enabled: true, shortCode: '123456', type: 'paybill',
    consumerKey: 'encrypted-fixture', consumerKeyIv: 'iv', consumerKeyTag: 'tag',
    consumerSecret: 'encrypted-secret-fixture', consumerSecretIv: 'iv', consumerSecretTag: 'tag',
    passkey: 'encrypted-passkey-fixture', passkeyIv: 'iv', passkeyTag: 'tag',
    verificationStatus: 'verified', verifiedEnvironment: 'production', credentialBindingVersion: 1, routingRevision: 'fixture-revision' };
  const fixture = (env: Record<string,string> = {}, overrides: Record<string,unknown> = {}, currency = 'KES') => {
    const values = { API_BASE_URL: 'https://api.example.test', MPESA_ENV: 'production', MPESA_PAYMENTS_PAUSED: 'false', ...env } as Record<string,string>;
    const cfg = { get: (key: string, fallback?: string) => values[key] ?? fallback } as any;
    const shop = { currency, mpesaConfig: { ...config, ...overrides } };
    const encryption = { isShopEncryptionEnabled: () => values.MPESA_ENCRYPTION_KEY !== 'missing', decryptShopCredentials: () => { if (overrides.consumerKey === 'tampered') throw new Error('invalid binding'); return {}; } } as unknown as MpesaEncryptionService;
    return new MpesaMultiTenantService({findById:()=>({select:()=>({exec:async()=>shop})}),
      db:{db:{admin:()=>({command:async()=>({
        isWritablePrimary:true,logicalSessionTimeoutMinutes:30,maxWireVersion:17,
        setName: values.FIXTURE_DB === 'standalone' ? undefined : 'rs0',
      })})}}} as any, {} as any, cfg, encryption, {} as any, {} as any);
  };
  it('returns only metadata for an eligible merchant, not stored credentials', async () => {
    const status = await fixture().getMpesaConfigStatus(id);
    expect(status).toMatchObject({canInitiate:true,environment:'production',platformPaused:false,encryptedCredentials:true});
    expect(JSON.stringify(status)).not.toContain('encrypted-secret-fixture');
    expect(JSON.stringify(status)).not.toContain('encrypted-passkey-fixture');
  });
  it.each([
    [{MPESA_PAYMENTS_PAUSED:'true'}, {}, 'KES'],
    [{MPESA_ENV:'sandbox'}, {}, 'KES'],
    [{FIXTURE_DB:'standalone'}, {}, 'KES'],
    [{API_BASE_URL:'http://localhost:5000'}, {}, 'KES'],
    [{MPESA_ENCRYPTION_KEY:'missing'}, {}, 'KES'],
    [{}, {consumerSecretTag:undefined}, 'KES'],
    [{}, {consumerKey:'tampered'}, 'KES'],
    [{}, {verifiedEnvironment:'sandbox'}, 'KES'],
    [{}, {credentialBindingVersion:undefined}, 'KES'],
    [{}, {routingRevision:undefined}, 'KES'],
    [{}, {verifiedEnvironment:undefined}, 'KES'],
    [{}, {enabled:false}, 'KES'],
    [{}, {verificationStatus:'pending'}, 'KES'],
    [{}, {}, 'AUD'],
  ] as [Record<string,string>,Record<string,unknown>,string][])('refuses unavailable checkout policy %#', async (env, overrides, currency) => {
    expect((await fixture(env,overrides,currency).getMpesaConfigStatus(id)).canInitiate).toBe(false);
  });
  it('redacts config from generic JSON and object serialization without mutating internal credentials', () => {
    const m = new Mongoose();
    const model = m.model('MerchantRedactionFixture',ShopSchema);
    const doc = new model({mpesaConfig:config});
    expect(doc.toJSON()).not.toHaveProperty('mpesaConfig');
    expect(doc.toObject()).not.toHaveProperty('mpesaConfig');
    expect(doc.mpesaConfig?.consumerSecret).toBe(config.consumerSecret);
  });
});
