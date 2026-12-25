import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Shop, ShopDocument } from './schemas/shop.schema';
import { CreateShopDto } from './dto/create-shop.dto';
import { UpdateShopDto } from './dto/update-shop.dto';
import { generateShopId } from './utils/shop-id-generator';
import { CurrencyPolicyService } from './services/currency-policy.service';

export type { CreateShopDto, UpdateShopDto };

@Injectable()
export class ShopsService {
  private readonly logger = new Logger(ShopsService.name);

  constructor(
    @InjectModel(Shop.name) private readonly shopModel: Model<ShopDocument>,
    private readonly currencyPolicyService: CurrencyPolicyService,
  ) {}

  async create(ownerId: string, dto: CreateShopDto): Promise<ShopDocument> {
    // Check if shop email already exists
    const existingEmail = await this.shopModel.findOne({ email: dto.email });
    if (existingEmail) {
      throw new BadRequestException('Shop email already registered');
    }

    // Check if shop phone already exists
    const existingPhone = await this.shopModel.findOne({ phone: dto.phone });
    if (existingPhone) {
      throw new BadRequestException('Shop phone number already registered');
    }

    try {
      // Get the count of existing shops to generate sequential shop ID
      const shopCount = await this.shopModel.countDocuments();
      const sequenceNumber = shopCount + 1;
      const shopId = generateShopId(sequenceNumber);

      // Normalize kraPin: convert empty/whitespace to undefined for sparse unique index
      // The sparse index only ignores null/undefined, NOT empty strings
      let normalizedKraPin: string | undefined = undefined;
      if (dto.kraPin && typeof dto.kraPin === 'string') {
        const trimmed = dto.kraPin.trim().toUpperCase();
        if (trimmed.length > 0) {
          normalizedKraPin = trimmed;
        }
      }

      // P0-11B: explicit allowlist — no property spread of caller input.
      // status is SERVER-OWNED ('pending'); privileged counters are
      // server-initialized; unknown fields can never reach MongoDB.
      const shopData: any = {
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        businessType: dto.businessType,
        country: dto.country,
        county: dto.county,
        city: dto.city,
        currency: dto.currency,
        shopId, // Add human-readable shop ID
        ownerId: ownerId ? new Types.ObjectId(ownerId) : undefined,
        language: dto.language === 'sw' ? 'sw' : 'en',
        status: 'pending',
        cashierCount: 0,
        totalSales: 0,
        totalOrders: 0,
        onboardingComplete: false,
      };
      if (dto.address !== undefined) shopData.address = dto.address;
      if (dto.description !== undefined) shopData.description = dto.description;
      if (dto.tillNumber !== undefined) shopData.tillNumber = dto.tillNumber;

      // Only add kraPin if it has a valid value
      if (normalizedKraPin) {
        shopData.kraPin = normalizedKraPin;
      }

      const shop = new this.shopModel(shopData);
      return await shop.save();
    } catch (error: any) {
      // Handle MongoDB duplicate key errors
      if (error.code === 11000) {
        const field = Object.keys(error.keyPattern || {})[0];
        if (field === 'email') {
          throw new BadRequestException('Shop email already registered');
        } else if (field === 'phone') {
          throw new BadRequestException('Shop phone number already registered');
        } else if (field === 'shopId') {
          throw new BadRequestException(
            'Shop ID generation conflict, please try again',
          );
        } else {
          throw new BadRequestException(`${field} already registered`);
        }
      }
      throw error;
    }
  }

  // Registration-only transition, never exposed as an owner-callable route.
  // A fresh pending shop remains inaccessible until its persisted verified
  // admin exists. Legacy pending/rejected/suspended shops are not migrated.
  async activateNewRegistration(
    shopId: string,
    owner: { _id: unknown; shopId: unknown; email: string; role: string; status: string; emailVerified: boolean },
    method: 'email_otp' | 'google',
  ): Promise<ShopDocument> {
    const ownerId = String(owner?._id);
    if (!Types.ObjectId.isValid(shopId) || !Types.ObjectId.isValid(ownerId)
      || String(owner.shopId) !== shopId || owner.role !== 'admin'
      || owner.status !== 'active' || owner.emailVerified !== true
      || !['email_otp', 'google'].includes(method)) {
      throw new BadRequestException('Verified shop owner required');
    }
    const shop = await this.shopModel.findOneAndUpdate({
      _id: new Types.ObjectId(shopId), email: owner.email, status: 'pending',
      ownerId: null, deletedAt: null, isFlagged: { $ne: true },
      rejectionDate: null, suspensionDate: null, verificationBy: null,
    }, {
      $set: { status: 'active', ownerId: new Types.ObjectId(ownerId),
        registrationActivatedAt: new Date(), registrationActivationMethod: method },
    }, { new: true, runValidators: true }).exec();
    if (!shop) throw new BadRequestException('Shop activation could not be confirmed. Contact support.');
    return shop;
  }

  async findById(shopId: string): Promise<ShopDocument | null> {
    return this.shopModel.findById(new Types.ObjectId(shopId)).exec();
  }

  async findByOwner(ownerId: string): Promise<ShopDocument | null> {
    return this.shopModel
      .findOne({ ownerId: new Types.ObjectId(ownerId) })
      .exec();
  }

  async update(
    shopId: string,
    dto: UpdateShopDto,
  ): Promise<ShopDocument | null> {
    try {
      // QUALITY-CORE1 P1-B — BASE-CURRENCY IMMUTABILITY. A currency change is
      // only a change when it differs from the current value; it is allowed
      // only before the shop has any currency-denominated financial records.
      if (dto.currency !== undefined) {
        const current = await this.shopModel
          .findById(new Types.ObjectId(shopId))
          .exec();
        if (current) {
          await this.currencyPolicyService.assertCurrencyChangeAllowed(
            shopId,
            current.currency,
            dto.currency,
          );
        }
      }

      // P0-11B DEFENSE-IN-DEPTH ALLOWLIST — the update document is built from
      // known mutable properties ONLY. No spread of caller input: even if a
      // DTO were ever bypassed, privileged fields (status, verification*,
      // ownerId, cashierCount, totalSales, totalOrders, onboardingComplete)
      // and unknown properties can never reach MongoDB through this path.
      // kraPin keeps its normalize/unset semantics (sparse unique index).
      const updateData: any = { updatedAt: new Date() };
      if (dto.name !== undefined) updateData.name = dto.name;
      if (dto.phone !== undefined) updateData.phone = dto.phone;
      if (dto.email !== undefined) updateData.email = dto.email;
      if (dto.address !== undefined) updateData.address = dto.address;
      if (dto.county !== undefined) updateData.county = dto.county;
      if (dto.city !== undefined) updateData.city = dto.city;
      if (dto.country !== undefined) updateData.country = dto.country;
      if (dto.businessType !== undefined)
        updateData.businessType = dto.businessType;
      if (dto.currency !== undefined) updateData.currency = dto.currency;
      if (dto.tillNumber !== undefined) updateData.tillNumber = dto.tillNumber;
      if (dto.description !== undefined)
        updateData.description = dto.description;

      // Handle kraPin separately - only update if explicitly provided
      if (dto.kraPin !== undefined) {
        if (dto.kraPin && typeof dto.kraPin === 'string') {
          const trimmed = dto.kraPin.trim().toUpperCase();
          if (trimmed.length > 0) {
            updateData.kraPin = trimmed;
          } else {
            // Explicitly unset kraPin if empty string provided
            updateData.$unset = { kraPin: 1 };
          }
        } else {
          // Explicitly unset kraPin if null provided
          updateData.$unset = { kraPin: 1 };
        }
      }

      // A concurrent first write-off may lock currency after the policy read.
      // Match the lock and currency in the actual write, not only the preflight.
      if (dto.currency !== undefined) {
        const updated = await this.shopModel.findOneAndUpdate({
          _id: new Types.ObjectId(shopId),
          $or: [{writeOffCurrencyLocked: {$ne: true}}, {currency: dto.currency}],
        }, updateData, {new: true, runValidators: true}).exec();
        if (!updated && await this.shopModel.exists({_id: new Types.ObjectId(shopId)})) {
          throw new BadRequestException('Currency change blocked by recorded write-off; create a new shop');
        }
        return updated;
      }
      return await this.shopModel
        .findByIdAndUpdate(new Types.ObjectId(shopId), updateData, {
          new: true,
          runValidators: true,
        })
        .exec();
    } catch (error: any) {
      // Handle MongoDB duplicate key errors
      if (error.code === 11000) {
        const field = Object.keys(error.keyPattern || {})[0];
        if (field === 'email') {
          throw new BadRequestException('Shop email already registered');
        } else if (field === 'phone') {
          throw new BadRequestException('Shop phone number already registered');
        } else if (field === 'kraPin') {
          throw new BadRequestException(
            'KRA PIN already registered to another shop',
          );
        } else {
          throw new BadRequestException(`${field} already registered`);
        }
      }
      throw error;
    }
  }

  async completeOnboarding(shopId: string): Promise<ShopDocument | null> {
    return this.shopModel
      .findByIdAndUpdate(
        new Types.ObjectId(shopId),
        { onboardingComplete: true, updatedAt: new Date() },
        { new: true },
      )
      .exec();
  }

  async updateSettings(
    shopId: string,
    settings: Record<string, any>,
  ): Promise<ShopDocument | null> {
    return this.shopModel
      .findByIdAndUpdate(
        new Types.ObjectId(shopId),
        { settings, updatedAt: new Date() },
        { new: true },
      )
      .exec();
  }

  async updateLanguage(
    shopId: string,
    language: 'en' | 'sw',
  ): Promise<ShopDocument | null> {
    return this.shopModel
      .findByIdAndUpdate(
        new Types.ObjectId(shopId),
        { language, updatedAt: new Date() },
        { new: true },
      )
      .exec();
  }

  async findByEmail(email: string): Promise<ShopDocument | null> {
    return this.shopModel.findOne({ email }).exec();
  }

  async findByPhone(phone: string): Promise<ShopDocument | null> {
    return this.shopModel.findOne({ phone }).exec();
  }

  // P0-11B1: ShopsService.updateStatus and getPendingShops were REMOVED —
  // their only callers were the removed legacy ShopsController routes, and
  // cross-shop verification authority must exist in exactly one place: the
  // canonical super-admin workflow (SuperAdminService.verifyShop et al.),
  // which owns state-transition validation, verificationBy/verificationDate,
  // audit logging and email notification.

  async incrementCashierCount(shopId: string): Promise<void> {
    const shop = await this.findById(shopId);
    if (!shop) throw new BadRequestException('Shop not found');
    if (shop.cashierCount >= 2) {
      throw new BadRequestException('Maximum 2 cashiers allowed per shop');
    }

    await this.shopModel.findByIdAndUpdate(new Types.ObjectId(shopId), {
      $inc: { cashierCount: 1 },
      updatedAt: new Date(),
    });
  }

  async decrementCashierCount(shopId: string): Promise<void> {
    await this.shopModel.findByIdAndUpdate(new Types.ObjectId(shopId), {
      $inc: { cashierCount: -1 },
      updatedAt: new Date(),
    });
  }

  async getStats(shopId: string): Promise<any> {
    const shop = await this.findById(shopId);
    if (!shop) throw new BadRequestException('Shop not found');

    return {
      name: shop.name,
      status: shop.status,
      cashierCount: shop.cashierCount,
      totalSales: shop.totalSales,
      totalOrders: shop.totalOrders,
      createdAt: shop.createdAt,
      onboardingComplete: shop.onboardingComplete,
    };
  }

  async getActiveShops(): Promise<ShopDocument[]> {
    return this.shopModel.find({ status: 'active' }).exec();
  }

  async findAll(): Promise<any[]> {
    // Return active shops and pending shops (for demo mode)
    // Pending shops get 24 days (3 weeks + 3 days) free demo period
    const DEMO_PERIOD_DAYS = 24;
    const demoExpiryDate = new Date();
    demoExpiryDate.setDate(demoExpiryDate.getDate() - DEMO_PERIOD_DAYS);

    const shops = await this.shopModel
      .find({
        $or: [
          { status: 'active' },
          { status: 'verified' },
          // Include pending shops created within demo period
          { status: 'pending', createdAt: { $gte: demoExpiryDate } },
        ],
      })
      .select('_id shopId name status createdAt')
      .exec();

    return shops.map((shop) => {
      const result: any = {
        id: shop._id,
        shopId: shop.shopId,
        name: shop.name,
        status: shop.status,
      };

      // For pending shops, include demo expiry info
      if (shop.status === 'pending' && shop.createdAt) {
        const expiryDate = new Date(shop.createdAt);
        expiryDate.setDate(expiryDate.getDate() + DEMO_PERIOD_DAYS);
        result.demoExpiresAt = expiryDate;
        result.demoMode = true;
      }

      return result;
    });
  }
}
