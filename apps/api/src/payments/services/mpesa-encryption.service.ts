import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

/**
 * M-Pesa Credential Encryption Service
 * 
 * Provides AES-256-GCM encryption for sensitive M-Pesa credentials.
 * Used to encrypt/decrypt:
 * - Consumer Key
 * - Consumer Secret
 * - Passkey
 * 
 * Security Features:
 * - AES-256-GCM authenticated encryption
 * - Random IV for each encryption
 * - Authentication tag to prevent tampering
 */
@Injectable()
export class MpesaEncryptionService implements OnModuleInit {
  private readonly logger = new Logger(MpesaEncryptionService.name);
  private readonly algorithm = 'aes-256-gcm';
  private key: Buffer | null = null;
  private readonly shopKeys = new Map<string, Buffer>();
  private activeShopKeyId?: string;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    // The existing key remains the only reader for v1 and system credentials.
    // Named keys apply only to merchant records. Never try every available key.
    this.shopKeys.clear();
    this.activeShopKeyId = undefined;
    const oldKey = this.configService.get<string>('MPESA_ENCRYPTION_KEY');
    this.key = oldKey && /^[a-f0-9]{64}$/i.test(oldKey) ? Buffer.from(oldKey, 'hex') : null;
    if (this.key) this.shopKeys.set('legacy', this.key);
    const active = this.configService.get<string>('MPESA_SHOP_ACTIVE_KEY_ID');
    const encoded = this.configService.get<string>('MPESA_SHOP_KEYS_JSON');
    if (active === undefined && encoded === undefined) {
      if (this.key) this.activeShopKeyId = 'legacy';
      return;
    }
    try {
      if (!active || !encoded || active === 'legacy') throw new Error();
      const keys: unknown = JSON.parse(encoded);
      if (!keys || Array.isArray(keys) || typeof keys !== 'object') throw new Error();
      const entries = Object.entries(keys);
      if (!entries.length || entries.length > 32) throw new Error();
      for (const [id, hex] of entries) {
        if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || id === 'legacy' ||
            typeof hex !== 'string' || !/^[a-f0-9]{64}$/i.test(hex)) throw new Error();
        this.shopKeys.set(id, Buffer.from(hex, 'hex'));
      }
      if (!this.shopKeys.has(active)) throw new Error();
      this.activeShopKeyId = active;
    } catch {
      this.shopKeys.clear();
      if (this.key) this.shopKeys.set('legacy', this.key);
      this.logger.warn('Invalid merchant encryption configuration. Merchant writes are disabled.');
    }
  }

  isEncryptionEnabled(): boolean {
    return !!this.key;
  }

  isShopEncryptionEnabled(): boolean {
    return !!this.activeShopKeyId && this.shopKeys.has(this.activeShopKeyId);
  }

  encrypt(plaintext: string, binding?: string) {
    return this.seal(plaintext, this.key, binding);
  }

  private seal(plaintext: string, key: Buffer | null | undefined, binding?: string) {
    if (!key) throw new ServiceUnavailableException('M-Pesa credential storage is not configured.');
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(this.algorithm, key, iv, { authTagLength: 16 });
    if (binding) cipher.setAAD(Buffer.from(binding, 'utf8'));
    const encrypted = cipher.update(plaintext, 'utf8', 'hex') + cipher.final('hex');
    return { encrypted, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), isEncrypted: true };
  }

  decrypt(encrypted: string, iv: string, tag: string, binding?: string): string {
    if (!iv && !tag && !binding) return encrypted;
    return this.open(encrypted, iv, tag, this.key, binding);
  }

  private open(encrypted: string, iv: string, tag: string, key: Buffer | null | undefined, binding?: string) {
    try {
      if (!key || typeof iv !== 'string' || typeof tag !== 'string' || typeof encrypted !== 'string' ||
          !/^[a-f0-9]{32}$/i.test(iv) || !/^[a-f0-9]{32}$/i.test(tag) ||
          !/^(?:[a-f0-9]{2})+$/i.test(encrypted)) throw new Error();
      const decipher = crypto.createDecipheriv(this.algorithm, key, Buffer.from(iv, 'hex'), { authTagLength: 16 });
      if (binding) decipher.setAAD(Buffer.from(binding, 'utf8'));
      decipher.setAuthTag(Buffer.from(tag, 'hex'));
      return decipher.update(encrypted, 'hex', 'utf8') + decipher.final('utf8');
    } catch {
      throw new ServiceUnavailableException('M-Pesa credentials cannot be decrypted.');
    }
  }

  private shopBinding(shopId: string, field: string, keyId?: string, setId?: string) {
    if (!/^[0-9a-f]{24}$/i.test(shopId)) throw new ServiceUnavailableException('Invalid credential owner');
    return JSON.stringify(keyId
      ? ['smartduka', 'mpesa', 'shop-credential-v2', shopId.toLowerCase(), field, keyId, setId]
      : ['smartduka', 'mpesa', 'shop-credential-v1', shopId.toLowerCase(), field]);
  }

  encryptShopCredentials(shopId: string, credentials: { consumerKey: string; consumerSecret: string; passkey: string }) {
    const keyId = this.activeShopKeyId;
    if (!keyId) throw new ServiceUnavailableException('M-Pesa credential storage is not configured.');
    const setId = crypto.randomUUID();
    const result: Record<string, string | number> = {
      credentialBindingVersion: 2, credentialKeyId: keyId, credentialSetId: setId,
    };
    for (const field of ['consumerKey', 'consumerSecret', 'passkey'] as const) {
      if (!credentials[field]?.trim()) throw new ServiceUnavailableException('All three credentials are required');
      const value = this.seal(credentials[field], this.shopKeys.get(keyId), this.shopBinding(shopId, field, keyId, setId));
      result[field] = value.encrypted;
      result[field + 'Iv'] = value.iv;
      result[field + 'Tag'] = value.tag;
    }
    return result;
  }

  decryptShopCredentials(shopId: string, config: Record<string, any>, allowLegacy = false) {
    const { credentialBindingVersion: version, credentialKeyId: keyId, credentialSetId: setId } = config;
    if (version === undefined && allowLegacy && keyId === undefined && setId === undefined) {
      return this.decryptMpesaConfig(config);
    }
    const v1 = version === 1 && keyId === undefined && setId === undefined;
    const v2 = version === 2 && typeof keyId === 'string' && this.shopKeys.has(keyId) &&
      typeof setId === 'string' && /^[a-f0-9-]{36}$/i.test(setId);
    if (!v1 && !v2) throw new ServiceUnavailableException('Merchant credentials require secure replacement');
    const result: Record<string, string> = {};
    const key = v1 ? this.key : this.shopKeys.get(keyId);
    for (const field of ['consumerKey', 'consumerSecret', 'passkey'] as const) {
      result[field] = this.open(config[field], config[field + 'Iv'], config[field + 'Tag'],
        key, this.shopBinding(shopId, field, keyId, setId));
      if (!result[field].trim()) throw new ServiceUnavailableException('Empty merchant credential');
    }
    return result;
  }

  /**
   * Encrypt M-Pesa configuration object
   * Encrypts sensitive fields: consumerKey, consumerSecret, passkey
   */
  encryptMpesaConfig(config: {
    consumerKey?: string;
    consumerSecret?: string;
    passkey?: string;
    [key: string]: any;
  }): {
    consumerKey?: string;
    consumerKeyIv?: string;
    consumerKeyTag?: string;
    consumerSecret?: string;
    consumerSecretIv?: string;
    consumerSecretTag?: string;
    passkey?: string;
    passkeyIv?: string;
    passkeyTag?: string;
    [key: string]: any;
  } {
    const result: any = { ...config };

    if (config.consumerKey) {
      const encrypted = this.encrypt(config.consumerKey);
      result.consumerKey = encrypted.encrypted;
      result.consumerKeyIv = encrypted.iv;
      result.consumerKeyTag = encrypted.tag;
    }

    if (config.consumerSecret) {
      const encrypted = this.encrypt(config.consumerSecret);
      result.consumerSecret = encrypted.encrypted;
      result.consumerSecretIv = encrypted.iv;
      result.consumerSecretTag = encrypted.tag;
    }

    if (config.passkey) {
      const encrypted = this.encrypt(config.passkey);
      result.passkey = encrypted.encrypted;
      result.passkeyIv = encrypted.iv;
      result.passkeyTag = encrypted.tag;
    }

    return result;
  }

  /**
   * Decrypt M-Pesa configuration object
   * Decrypts sensitive fields: consumerKey, consumerSecret, passkey
   */
  decryptMpesaConfig(config: {
    consumerKey?: string;
    consumerKeyIv?: string;
    consumerKeyTag?: string;
    consumerSecret?: string;
    consumerSecretIv?: string;
    consumerSecretTag?: string;
    passkey?: string;
    passkeyIv?: string;
    passkeyTag?: string;
    [key: string]: any;
  }): {
    consumerKey?: string;
    consumerSecret?: string;
    passkey?: string;
    [key: string]: any;
  } {
    const result: any = { ...config };

    // Remove IV and tag fields from result
    delete result.consumerKeyIv;
    delete result.consumerKeyTag;
    delete result.consumerSecretIv;
    delete result.consumerSecretTag;
    delete result.passkeyIv;
    delete result.passkeyTag;

    if (config.consumerKey && (config.consumerKeyIv || config.consumerKeyTag)) {
      result.consumerKey = this.decrypt(
        config.consumerKey,
        config.consumerKeyIv || '',
        config.consumerKeyTag || '',
      );
    }

    if (config.consumerSecret && (config.consumerSecretIv || config.consumerSecretTag)) {
      result.consumerSecret = this.decrypt(
        config.consumerSecret,
        config.consumerSecretIv || '',
        config.consumerSecretTag || '',
      );
    }

    if (config.passkey && (config.passkeyIv || config.passkeyTag)) {
      result.passkey = this.decrypt(
        config.passkey,
        config.passkeyIv || '',
        config.passkeyTag || '',
      );
    }

    return result;
  }

  /**
   * Generate a new encryption key (for setup)
   */
  static generateKey(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Mask a credential for display (show first 4 and last 4 chars)
   */
  maskCredential(credential: string): string {
    if (!credential || credential.length < 10) {
      return '****';
    }
    return `${credential.slice(0, 4)}${'*'.repeat(credential.length - 8)}${credential.slice(-4)}`;
  }
}
