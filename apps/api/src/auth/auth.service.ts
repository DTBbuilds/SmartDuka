/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unused-vars */
import { Injectable, UnauthorizedException, BadRequestException, ServiceUnavailableException, Optional, Inject, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { ShopsService } from '../shops/shops.service';
import { ShopSettingsService } from '../shop-settings/shop-settings.service';
import { SystemEventManagerService } from '../notifications/system-event-manager.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { BillingCycle } from '../subscriptions/schemas/subscription.schema';
import { RegisterShopDto, RegistrationTaxDto } from './dto/register-shop.dto';
import { LoginDto } from './dto/login.dto';
import { TokenService } from './token.service';
import {registerLockPilotAllowed} from './register-lock-pilot';
import {personalEnrollmentAllowed,privilegedEnrollmentAllowed,validPersonalDeviceId} from './persistent-session-policy';
import { OtpService } from './services/otp.service';
import { LoginAttemptService } from './services/login-attempt.service';
import { PinAttemptService } from './services/pin-attempt.service';
import { DeviceFingerprintService } from './services/device-fingerprint.service';
import { EmailService } from '../notifications/email.service';
import { validatePhoneForCountry } from '../common/phone-validation';
import { LoginHistory, LoginHistoryDocument } from './schemas/login-history.schema';
import * as bcryptjs from 'bcryptjs';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly shopsService: ShopsService,
    private readonly jwtService: JwtService,
    private readonly shopSettingsService: ShopSettingsService,
    @InjectModel(LoginHistory.name) private readonly loginHistoryModel: Model<LoginHistoryDocument>,
    @Optional() private readonly tokenService?: TokenService,
    @Optional() @Inject('ActivityService') private readonly activityService?: any,
    @InjectModel('SuperAdmin') private readonly superAdminModel?: Model<any>,
    @Optional() private readonly systemEventManager?: SystemEventManagerService,
    @Optional() private readonly subscriptionsService?: SubscriptionsService,
    @Optional() private readonly otpService?: OtpService,
    @Optional() private readonly deviceFingerprintService?: DeviceFingerprintService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly loginAttemptService?: LoginAttemptService,
    @Optional() private readonly pinAttemptService?: PinAttemptService,
  ) {}

  async registerShop(dto: RegisterShopDto) {
    // Enforce email OTP verification before registration
    // SECURITY: If OtpService is unavailable, block registration entirely to prevent bypass
    if (!this.otpService) {
      this.logger.error('OtpService not available — blocking registration to prevent OTP bypass');
      throw new BadRequestException('Email verification service is temporarily unavailable. Please try again later.');
    }
    const isVerified = await this.otpService.isEmailRecentlyVerified(dto.admin.email, 'registration');
    if (!isVerified) {
      throw new BadRequestException('Email not verified. Please verify your email with OTP before registering.');
    }

    // P1-13A: authoritative country-aware phone validation (mirrors the
    // frontend rules; the backend never relies on the frontend alone).
    const phoneCheck = validatePhoneForCountry(dto.shop.country, dto.admin.phone);
    if (!phoneCheck.valid) {
      throw new BadRequestException(phoneCheck.error || 'Please enter a valid phone number');
    }

    // Create shop with proper shop name and admin contact info
    const shopData: any = {
      name: dto.shop.shopName,  // Use the actual shop name provided
      email: dto.admin.email,   // Use admin email as shop contact email
      phone: dto.admin.phone,   // Use admin phone as shop contact phone
      businessType: dto.shop.businessType,
      country: dto.shop.country,
      county: dto.shop.county,
      city: dto.shop.city,
      currency: dto.shop.currency,
    };

    // Add optional fields if they have values
    if (dto.shop.address) shopData.address = dto.shop.address;
    if (dto.shop.kraPin) shopData.kraPin = dto.shop.kraPin;
    if (dto.shop.description) shopData.description = dto.shop.description;

    let shop = await this.shopsService.create('', shopData);

    // Initialize shop settings with receipt info from registration
    try {
      await this.shopSettingsService.syncReceiptSettingsFromShop(String((shop as any)._id));
    } catch (err) {
      console.error('Failed to initialize shop settings:', err);
    }

    // Apply business type configuration profile
    try {
      await this.shopSettingsService.applyBusinessTypeConfig(
        String((shop as any)._id),
        dto.shop.businessType,
      );
      this.logger.log(`Business type config applied for shop ${shop.name}: ${dto.shop.businessType}`);
    } catch (err) {
      this.logger.error('Failed to apply business type config:', err);
    }

    // Create subscription for the shop
    let subscriptionPlanName = 'Free Trial';
    let subscriptionDetails = {
      planPrice: 0,
      billingCycle: 'month',
      maxShops: 1,
      maxEmployees: 3,
      maxProducts: 100,
    };
    
    if (this.subscriptionsService && dto.shop.subscriptionPlanCode) {
      try {
        const billingCycle = dto.shop.billingCycle === 'annual' ? BillingCycle.ANNUAL : BillingCycle.MONTHLY;
        const subscription = await this.subscriptionsService.createSubscription(
          (shop as any)._id.toString(),
          {
            planCode: dto.shop.subscriptionPlanCode,
            billingCycle,
          },
        );
        subscriptionPlanName = subscription?.planName || dto.shop.subscriptionPlanCode;
        
        // Get plan details for email
        if (subscription) {
          subscriptionDetails = {
            planPrice: subscription.currentPrice || 0,
            billingCycle: billingCycle === BillingCycle.ANNUAL ? 'year' : 'month',
            maxShops: subscription.usage?.shops?.limit || 1,
            maxEmployees: subscription.usage?.employees?.limit || 3,
            maxProducts: subscription.usage?.products?.limit || 100,
          };
        }
        
        this.logger.log(`Subscription created for shop ${shop.name}: ${subscriptionPlanName}`);
      } catch (err) {
        this.logger.error('Failed to create subscription:', err);
        // Don't fail registration if subscription creation fails - will default to trial
      }
    }

    // Persist tax choice before granting access, using the internal shop ID.
    await this.shopSettingsService.initializeRegistrationTax(String((shop as any)._id), dto.shop.taxSetup);

    // Create admin user for shop (email already verified via OTP)
    const user = await this.usersService.create({
      shopId: (shop as any)._id.toString(),
      email: dto.admin.email,
      phone: dto.admin.phone,
      name: dto.admin.name,
      password: dto.admin.password,
      role: 'admin',
    });

    // A verified identity must be persisted before workspace activation.
    const verifiedOwner = await this.usersService.updateEmailVerified((user as any)._id.toString(), true);
    if (!verifiedOwner || verifiedOwner.emailVerified !== true) {
      throw new ServiceUnavailableException('Account verification could not be confirmed. Please contact support.');
    }
    shop = await this.shopsService.activateNewRegistration(
      String((shop as any)._id), verifiedOwner as any, 'email_otp',
    );

    // Notify the platform after activation, never ask for manual approval.
    this.notifySuperAdminNewShop(shop.name, String((shop as any)._id));

    // Generate JWT token
    const token = this.jwtService.sign({
      sub: (user as any)._id,
      email: user.email,
      name: (user as any).name || user.email,
      role: user.role,
      shopId: (shop as any)._id,
    });

    // Send welcome email - fire and forget (don't block registration)
    // FREE_MODE: Welcome emails disabled - system is free (constant flag
    // instead of `&& false` so the condition is not a lint error).
    const WELCOME_EMAILS_DISABLED = false as const;
    if (this.systemEventManager && WELCOME_EMAILS_DISABLED) {
      // Use setImmediate to defer email sending to next tick - doesn't block response
      const eventManager = this.systemEventManager!;
      setImmediate(() => {
        eventManager.queueEvent({
          type: 'welcome',
          shop: {
            shopId: (shop as any)._id.toString(),
            shopName: shop.name,
            shopEmail: shop.email,
          },
          user: {
            userId: (user as any)._id.toString(),
            userName: dto.admin.name,
            userEmail: dto.admin.email,
          },
          data: {
            planName: subscriptionPlanName,
            trialDays: 14,
            ...subscriptionDetails,
          },
        }).then(() => {
          this.logger.debug(`Welcome email event processed for ${dto.admin.email}`);
        }).catch((err) => {
          this.logger.error(`Failed to queue welcome email for ${dto.admin.email}:`, err.message);
        });
      });
      this.logger.log(`Welcome email queued (async) for ${dto.admin.email}`);
    }

    return {
      shop: {
        id: (shop as any)._id,
        shopId: (shop as any).shopId,  // Human-readable shop ID
        name: shop.name,
        status: shop.status,
        email: shop.email,
        currency: shop.currency,
      },
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        role: user.role,
      },
      token,
    };
  }

  async login(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    // Enforce account lockout BEFORE credential check
    this.loginAttemptService?.ensureNotLocked(dto.email);

    // Check if this is a super admin login
    if (dto.role === 'super_admin') {
      return this.loginSuperAdmin(dto);
    }

    // Find user by email
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      console.log(`[Auth] Login failed: No user found with email ${dto.email}`);
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Validate password
    const isValid = await this.usersService.validatePassword(user, dto.password);
    if (!isValid) {
      console.log(`[Auth] Login failed: Invalid password for user ${dto.email}`);
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Successful credential validation — clear failed attempts
    this.loginAttemptService?.recordSuccess(dto.email);

    // Check if user is active
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    // Validate role if provided
    if (dto.role && user.role !== dto.role) {
      throw new UnauthorizedException(`User role is ${user.role}, not ${dto.role}`);
    }

    // Validate shopId if provided
    if (dto.shopId && (user as any).shopId.toString() !== dto.shopId) {
      throw new UnauthorizedException('User does not belong to this shop');
    }

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    // Check shop status
    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // Check if email is verified - if not, send OTP and require verification
    if (!(user as any).emailVerified && this.otpService) {
      try {
        await this.otpService.sendLoginOtp(
          user.email,
          (user as any).name || user.email,
          ipAddress,
          userAgent,
        );
      } catch (err: any) {
        this.logger.warn(`Login OTP send issue for ${user.email}: ${err.message}`);
      }

      return {
        requiresEmailVerification: true,
        email: user.email,
        userName: (user as any).name || user.email,
        shopName: shop.name,
        user: null,
        shop: null,
        token: null,
      };
    }

    // Generate JWT token - include user's registered name for receipts
    const token = this.jwtService.sign({
      sub: (user as any)._id,
      email: user.email,
      name: (user as any).name || user.email,
      cashierId: (user as any).cashierId,
      role: user.role,
      shopId: (user as any).shopId,
      branchId: (user as any).branchId,
    });

    // Log login activity (if activity service is available)
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login',
        { email: user.email },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    return {
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      token,
    };
  }

  async loginSuperAdmin(dto: LoginDto) {
    console.log('[SuperAdmin Login] Attempting login for:', dto.email);

    // Enforce account lockout BEFORE credential check
    this.loginAttemptService?.ensureNotLocked(dto.email);

    // Check if super admin model is available
    if (!this.superAdminModel) {
      console.error('[SuperAdmin Login] Model not available');
      throw new UnauthorizedException('Super admin authentication not available');
    }

    console.log('[SuperAdmin Login] Model available, searching for user...');

    // Find super admin by email (case-insensitive)
    const superAdmin = await this.superAdminModel.findOne({ 
      email: dto.email.toLowerCase().trim() 
    });
    
    console.log('[SuperAdmin Login] Search result:', superAdmin ? 'Found' : 'Not found');
    
    if (!superAdmin) {
      console.error('[SuperAdmin Login] User not found:', dto.email);
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Validate password
    let isValid = false;
    try {
      isValid = await bcryptjs.compare(dto.password, superAdmin.passwordHash);
    } catch (error) {
      console.error('[SuperAdmin Login] Password comparison error:', error);
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!isValid) {
      console.error('[SuperAdmin Login] Invalid password');
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Successful credential validation — clear failed attempts
    this.loginAttemptService?.recordSuccess(dto.email);

    // Check if super admin is active
    if (superAdmin.status !== 'active') {
      console.error('[SuperAdmin Login] Account disabled:', superAdmin.status);
      throw new UnauthorizedException('Account is disabled');
    }

    console.log('[SuperAdmin Login] Login successful, generating token...');

    // Generate JWT token (no shopId for super admin)
    const token = this.jwtService.sign({
      sub: superAdmin._id,
      email: superAdmin.email,
      role: 'super_admin',
    });

    console.log('[SuperAdmin Login] Token generated successfully');

    return {
      user: {
        id: superAdmin._id,
        email: superAdmin.email,
        role: 'super_admin',
      },
      shop: null,
      token,
    };
  }

  async loginWithPin(pin: string, shopId: string, ipAddress?: string, userAgent?: string) {
    // Find user by PIN and shop
    const user = await this.usersService.findByPin(pin, shopId);
    if (!user) {
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Invalid PIN');
    }

    // Check if user is active
    if (user.status !== 'active') {
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Account is disabled');
    }

    this.pinAttemptService?.recordSuccess(shopId, ipAddress || 'unknown');

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    // Check shop status
    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // Generate JWT token - include cashier's registered name for receipts
    const token = this.jwtService.sign({
      sub: (user as any)._id,
      email: user.email,
      name: (user as any).name || user.email,
      cashierId: (user as any).cashierId,
      role: user.role,
      shopId: (user as any).shopId,
      branchId: (user as any).branchId,
    });

    // Update last login time
    await this.usersService.updateLastLogin((user as any)._id.toString());

    // Log login activity (if activity service is available)
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login_pin',
        { method: 'PIN' },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    return {
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      token,
    };
  }

  async setPin(userId: string, pin: string): Promise<void> {
    // Validate PIN format (4-6 digits)
    if (!/^\d{4,6}$/.test(pin)) {
      throw new BadRequestException('PIN must be 4-6 digits');
    }

    const hashedPin = await bcryptjs.hash(pin, 10);
    await this.usersService.updatePin(userId, hashedPin);
  }

  async validateUser(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user || user.status !== 'active') {
      return null;
    }
    return user;
  }

  /**
   * Refresh token - issues a new token with extended expiry
   * Called when current token is still valid but approaching expiry
   */
  async refreshToken(currentUser: any, deviceId?: string, deviceFingerprint?: string) {
    // Validate user still exists and is active
    const user = await this.usersService.findById(currentUser.sub);
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('User not found or inactive');
    }

    // For non-super-admin users, validate shop
    let shopInfo: { id: any; name: string; status: string } | null = null;
    if (currentUser.role !== 'super_admin' && currentUser.shopId) {
      const shop = await this.shopsService.findById(currentUser.shopId);
      if (!shop) {
        throw new UnauthorizedException('Shop not found');
      }
      if (shop.status === 'suspended') {
        throw new UnauthorizedException('Shop is suspended');
      }
      shopInfo = {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      };
    }

    // Generate new token with same claims but fresh expiry
    const tokenPayload: any = {
      sub: currentUser.sub,
      email: currentUser.email,
      name: currentUser.name,
      role: currentUser.role,
    };

    if (currentUser.shopId) tokenPayload.shopId = currentUser.shopId;
    if (currentUser.branchId) tokenPayload.branchId = currentUser.branchId;
    if (currentUser.cashierId) tokenPayload.cashierId = currentUser.cashierId;

    const newToken = this.jwtService.sign(tokenPayload);

    this.logger.log(`Token refreshed for user ${currentUser.email} (device: ${deviceId || 'unknown'})`);

    return {
      token: newToken,
      user: {
        id: currentUser.sub,
        email: currentUser.email,
        name: currentUser.name,
        role: currentUser.role,
        shopId: currentUser.shopId,
        branchId: currentUser.branchId,
        cashierId: currentUser.cashierId,
      },
      shop: shopInfo,
    };
  }

  async googleLogin(googleUser: { 
    googleId: string; 
    email: string; 
    name: string; 
    avatarUrl?: string;
  }, ipAddress?: string, userAgent?: string) {
    // First, try to find user by Google ID
    let user = await this.usersService.findByGoogleId(googleUser.googleId);
    
    if (!user) {
      // Try to find by email (existing user linking Google account)
      user = await this.usersService.findByEmail(googleUser.email);
    }
    
    if (!user) {
      // No existing user - return special response for shop registration flow
      return {
        isNewUser: true,
        googleProfile: {
          googleId: googleUser.googleId,
          email: googleUser.email,
          name: googleUser.name,
          avatarUrl: googleUser.avatarUrl,
        },
        token: null,
        user: null,
        shop: null,
      };
    }

    // Check if user is active
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    // Link Google account if not already linked
    if (!(user as any).googleId) {
      await this.usersService.linkGoogleAccount(
        (user as any)._id.toString(),
        googleUser.googleId,
        googleUser.avatarUrl,
      );
    }

    // Google users are email-verified by default
    if (!(user as any).emailVerified) {
      await this.usersService.updateEmailVerified((user as any)._id.toString(), true).catch(() => {});
    }

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    // Check shop status
    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // Generate JWT token - include user's registered name for receipts
    const token = this.jwtService.sign({
      sub: (user as any)._id,
      email: user.email,
      name: (user as any).name || user.email,
      cashierId: (user as any).cashierId,
      role: user.role,
      shopId: (user as any).shopId,
      branchId: (user as any).branchId,
    });

    // Log login activity
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login_google',
        { email: user.email, method: 'Google OAuth' },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    return {
      isNewUser: false,
      googleProfile: null,
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
        avatarUrl: (user as any).avatarUrl,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      token,
    };
  }

  /**
   * Google login with secure token pair
   */
  async googleLoginWithTokens(googleUser: { 
    googleId: string; 
    email: string; 
    name: string; 
    avatarUrl?: string;
    emailVerified: boolean;
    emailAuthoritative?: boolean;
  }, ipAddress?: string, userAgent?: string, cashierFlow = false) {
    if (googleUser.emailVerified !== true || !googleUser.googleId || !googleUser.email) {
      throw new UnauthorizedException('Verified Google identity is required');
    }
    // The stable provider identifier is the primary account key.
    let user = await this.usersService.findByGoogleId(googleUser.googleId);
    
    if (!user) {
      // Email alone is not a safe account-linking credential unless Google
      // is authoritative for the address and the local address is verified.
      user = await this.usersService.findByEmail(googleUser.email);
      if (user?.role === 'cashier' && !(user as any).googleId && cashierFlow) {
        // Cashier onboarding always requires the shop-issued PIN.
        user = null;
      } else if (user && ((user as any).googleId || !(user as any).emailVerified || !googleUser.emailAuthoritative || user.role === 'cashier')) {
        throw new UnauthorizedException('Use your existing sign-in method to verify and link this account');
      }
    }
    
    if (!user) {
      if (!googleUser.emailAuthoritative && !cashierFlow) {
        throw new UnauthorizedException('Use email registration to verify this email address');
      }
      // No existing user - return special response for shop registration flow
      return {
        isNewUser: true,
        googleProfile: {
          googleId: googleUser.googleId,
          email: googleUser.email,
          name: googleUser.name,
          avatarUrl: googleUser.avatarUrl,
          emailVerified: googleUser.emailVerified,
          emailAuthoritative: googleUser.emailAuthoritative,
        },
        tokens: null,
        user: null,
        shop: null,
      };
    }

    // Check if user is active
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    if (cashierFlow && user.role !== 'cashier') {
      throw new UnauthorizedException('This Google account is linked to an admin account, not a cashier account. Please use the Admin login instead.');
    }

    // Link Google account if not already linked
    if (!(user as any).googleId) {
      await this.usersService.linkGoogleAccount(
        (user as any)._id.toString(),
        googleUser.googleId,
        googleUser.avatarUrl,
      );
    }

    // Do not mark a different or non-authoritative local mailbox verified.
    if (!(user as any).emailVerified && googleUser.emailAuthoritative &&
        user.email.toLowerCase() === googleUser.email.toLowerCase()) {
      await this.usersService.updateEmailVerified((user as any)._id.toString(), true).catch(() => {});
    }

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    // Check shop status
    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // A verified Google callback is sufficient for the linked identity.
    // Do not promote this browser into the password OTP trust store: Google
    // authentication and local password/device verification remain separate.
    // Generate the existing secure token pair.
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: (user as any)._id.toString(),
          email: user.email,
          name: (user as any).name || user.email,
          role: user.role,
          shopId: (user as any).shopId.toString(),
          branchId: (user as any).branchId?.toString(),
          cashierId: (user as any).cashierId,
        },
        {
          userAgent,
          ipAddress,
          clientType: 'web',
        },
      );
    }

    if (tokens) {
      await this.saveLoginHistory({
        userId: (user as any)._id,
        email: user.email,
        name: (user as any).name || user.email,
        role: user.role,
        shopId: (user as any).shopId,
        shopName: shop.name,
        loginMethod: 'google',
        status: 'success',
        ipAddress,
        userAgent,
      });
    }

    // Log login activity
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login_google',
        { email: user.email, method: 'Google OAuth' },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(),
      );
    }

    return {
      isNewUser: false,
      googleProfile: null,
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
        avatarUrl: (user as any).avatarUrl,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      tokens,
    };
  }

  async registerShopWithGoogle(
    googleProfile: { googleId: string; email: string; name: string; avatarUrl?: string; emailVerified?: boolean; emailAuthoritative?: boolean },
    shopData: { shopName: string; businessType: string; country: string; county: string; city: string; currency: string; address?: string; kraPin?: string; description?: string; phone?: string; taxSetup?: RegistrationTaxDto },
    ipAddress?: string,
    userAgent?: string,
  ) {
    // Defense in depth: the controller redeems a server-issued, single-use proof.
    if (googleProfile.emailVerified !== true || googleProfile.emailAuthoritative !== true) {
      throw new UnauthorizedException('Verified Google identity is required');
    }
    // Validate phone is provided (required for shop creation)
    if (!shopData.phone) {
      throw new BadRequestException('Phone number is required');
    }
    // P1-13A: authoritative country-aware phone validation (Google path)
    const phoneCheck = validatePhoneForCountry(shopData.country, shopData.phone);
    if (!phoneCheck.valid) {
      throw new BadRequestException(phoneCheck.error || 'Please enter a valid phone number');
    }

    // Recheck identity uniqueness after the onboarding form, before writes.
    if (await this.usersService.findByGoogleId(googleProfile.googleId) || await this.usersService.findByEmail(googleProfile.email)) {
      throw new BadRequestException('This account already exists. Sign in instead.');
    }
    // Create shop
    const shopPayload: any = {
      name: shopData.shopName,
      email: googleProfile.email,
      phone: shopData.phone,
      businessType: shopData.businessType,
      country: shopData.country,
      county: shopData.county,
      city: shopData.city,
      currency: shopData.currency,
    };

    if (shopData.address) shopPayload.address = shopData.address;
    if (shopData.kraPin) shopPayload.kraPin = shopData.kraPin;
    if (shopData.description) shopPayload.description = shopData.description;

    let shop = await this.shopsService.create('', shopPayload);

    // Initialize shop settings with receipt info from registration
    try {
      await this.shopSettingsService.syncReceiptSettingsFromShop(String((shop as any)._id));
    } catch (err) {
      console.error('Failed to initialize shop settings:', err);
    }

    // Apply business type configuration profile
    try {
      await this.shopSettingsService.applyBusinessTypeConfig(
        String((shop as any)._id),
        shopData.businessType,
      );
      this.logger.log(`Business type config applied for shop ${shop.name}: ${shopData.businessType}`);
    } catch (err) {
      this.logger.error('Failed to apply business type config:', err);
    }

    await this.shopSettingsService.initializeRegistrationTax(String((shop as any)._id), shopData.taxSetup);

    // Create admin user with Google auth
    const user = await this.usersService.createGoogleUser({
      shopId: (shop as any)._id.toString(),
      email: googleProfile.email,
      name: googleProfile.name,
      googleId: googleProfile.googleId,
      avatarUrl: googleProfile.avatarUrl,
      phone: shopData.phone,
      role: 'admin',
    });

    shop = await this.shopsService.activateNewRegistration(
      String((shop as any)._id), user as any, 'google',
    );

    // Generate token pair (matches shape returned by registerShopWithTokens)
    const payload = {
      sub: (user as any)._id.toString(),
      email: user.email,
      name: (user as any).name || user.email,
      role: user.role,
      shopId: (shop as any)._id.toString(),
    };

    let tokens: any;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(payload, {
        ipAddress,
        userAgent,
        clientType: 'web',
      });
    } else {
      // Fallback when TokenService is not wired in
      const accessToken = this.jwtService.sign(payload);
      tokens = { accessToken };
    }

    // Fire-and-forget super admin notification (mirrors registerShop flow)
    try {
      this.notifySuperAdminNewShop(shop.name, String((shop as any)._id));
    } catch (err) {
      this.logger.warn('Failed to notify super admin (Google flow):', err);
    }

    return {
      shop: {
        id: (shop as any)._id,
        shopId: (shop as any).shopId,
        name: shop.name,
        status: shop.status,
        email: shop.email,
        currency: shop.currency,
      },
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        role: user.role,
        avatarUrl: (user as any).avatarUrl,
      },
      tokens,
    };
  }

  /**
   * Link Google account to existing cashier using PIN verification
   * 
   * Security flow:
   * 1. Cashier must have been created by admin (has PIN)
   * 2. Cashier provides Google profile + PIN + shopId
   * 3. We validate PIN against the shop's cashiers
   * 4. If valid, link Google account to cashier
   * 5. Future logins use Google OAuth directly
   */
  async linkGoogleToCashier(
    googleProfile: { googleId: string; email: string; name: string; avatarUrl?: string },
    pin: string,
    shopId: string,
    ipAddress?: string,
    userAgent?: string,
  ) {
    // Validate inputs
    if (!pin) {
      throw new UnauthorizedException('PIN is required');
    }
    if (!shopId) {
      throw new UnauthorizedException('Shop selection is required');
    }

    // Check if Google account is already linked to another user
    const existingGoogleUser = await this.usersService.findByGoogleId(googleProfile.googleId);
    if (existingGoogleUser) {
      // Returning users must complete the provider callback, not the
      // initial cashier linking endpoint.
      throw new UnauthorizedException('This Google account is already linked. Sign in with Google instead.');
    }

    // Find cashier by PIN in the specified shop
    const cashier = await this.usersService.findByPin(pin, shopId);
    if (!cashier) {
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Invalid PIN. Please check your PIN and try again.');
    }

    // Verify cashier is active
    if (cashier.status !== 'active') {
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Account is disabled. Contact your admin.');
    }

    this.pinAttemptService?.recordSuccess(shopId, ipAddress || 'unknown');

    // Verify cashier role
    if (cashier.role !== 'cashier') {
      throw new UnauthorizedException('This PIN is not for a cashier account. Use email login instead.');
    }

    // Check if cashier already has a Google account linked
    if ((cashier as any).googleId) {
      throw new BadRequestException(
        'This cashier account already has a Google account linked. Use that Google account to login.',
      );
    }

    // Get shop info
    const shop = await this.shopsService.findById(shopId);
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // Link Google account to cashier
    await this.usersService.linkGoogleAccount(
      (cashier as any)._id.toString(),
      googleProfile.googleId,
      googleProfile.avatarUrl,
    );

    // Update cashier email if different (optional - use Google email)
    // Note: We keep the original email to avoid conflicts
    // The googleId is the primary identifier for Google login

    // Generate secure token pair
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: (cashier as any)._id.toString(),
          email: cashier.email,
          name: (cashier as any).name || cashier.email,
          role: cashier.role,
          shopId: (cashier as any).shopId.toString(),
          branchId: (cashier as any).branchId?.toString(),
          cashierId: (cashier as any).cashierId,
        },
        {
          userAgent,
          ipAddress,
          clientType: 'pos',
        },
      );
    }

    // Update last login
    await this.usersService.updateLastLogin((cashier as any)._id.toString());

    // Log activity
    if (this.activityService) {
      await this.activityService.logActivity(
        shopId,
        (cashier as any)._id.toString(),
        (cashier as any).name || cashier.email,
        cashier.role,
        'google_account_linked',
        { 
          googleEmail: googleProfile.email,
          method: 'PIN verification',
        },
        ipAddress,
        userAgent,
        (cashier as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    this.logger.log(`Google account linked for cashier ${(cashier as any).cashierId} in shop ${shopId}`);

    return {
      user: {
        id: (cashier as any)._id,
        email: cashier.email,
        name: (cashier as any).name,
        cashierId: (cashier as any).cashierId,
        role: cashier.role,
        shopId: (cashier as any).shopId,
        branchId: (cashier as any).branchId,
        avatarUrl: googleProfile.avatarUrl,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      tokens,
    };
  }

  // ==================== Password Reset ====================

  /**
   * Request password reset - generates token and sends email
   */
  async requestPasswordReset(email: string, ipAddress?: string, userAgent?: string) {
    // Find user by email
    const user = await this.usersService.findByEmail(email);
    
    // Always return success to prevent email enumeration attacks
    if (!user) {
      this.logger.warn(`Password reset requested for non-existent email: ${email}`);
      return { 
        message: 'If an account exists with this email, a password reset link has been sent.',
      };
    }

    if (!this.tokenService) {
      throw new BadRequestException('Token service not available');
    }

    // Generate password reset token
    const resetToken = await this.tokenService.generatePasswordResetToken(
      (user as any)._id.toString(),
      ipAddress,
      userAgent,
    );

    // P1-13A: deliver the reset email through the configured provider.
    // The raw token and the complete reset URL are NEVER logged, never
    // returned in any environment's response, and are redacted from the
    // stored email log (redactPatterns) — the email log stays an audit
    // record, not a credential store.
    const frontendUrl = (
      process.env.FRONTEND_URL || 'https://www.smartduka.org'
    ).replace(/\/+$/, '');
    const resetLink = `${frontendUrl}/reset-password?token=${resetToken}`;

    if (!this.emailService) {
      // P1-13B: a GLOBAL capability outage (no provider configured) is
      // safe to signal — it applies to every request regardless of the
      // email, so it discloses nothing about any account. Per-email
      // delivery outcomes are NEVER in public responses.
      this.logger.error(
        'Password reset email NOT sent: no email provider configured',
      );
      throw new ServiceUnavailableException(
        'The password reset service is temporarily unavailable. Please try again shortly.',
      );
    }

    const sent = await this.emailService.sendEmail({
      to: user.email,
      subject: 'Reset your SmartDuka password',
      html: this.buildPasswordResetEmailHtml(resetLink),
      text: 'Reset your SmartDuka password: ' + resetLink + '\n' + '\n' + 'If you did not request this, you can ignore this email.',
      category: 'password_reset',
      triggeredBy: 'user_request',
      // P1-13B: single-provider send for password reset — the default
      // parallel mode (SMTP + Resend simultaneously) would deliver the
      // reset email TWICE. Resend is preferred for reliability; SMTP
      // remains the fallback when Resend is not configured.
      preferredProvider: 'resend',
      redactPatterns: [
        // token in query strings and bare token material
        /token=[A-Za-z0-9_-]+/g,
        new RegExp(resetToken.replace(/[.*+?$(){}()|[\]\\]/g, '\\$&'), 'g'),
      ],
    });

    if (!sent.success) {
      // P1-13B: a per-email provider failure is NOT disclosed — the
      // public response is IDENTICAL to the nonexistent-account and
      // successful-delivery cases (same status, same body shape). The
      // outcome is recorded here for authorized internal monitoring.
      this.logger.error(
        `Password reset email FAILED for a registered account (provider error: ${sent.error || 'unknown'})`,
      );
      return {
        message: 'If an account exists with this email, a password reset link has been sent.',
      };
    }

    this.logger.log(
      `Password reset email dispatched successfully (messageId: ${sent.messageId || 'n/a'})`,
    );

    return {
      message: 'If an account exists with this email, a password reset link has been sent.',
    };
  }

  /**
   * P1-13A: password-reset email template. The reset link is the ONLY
   * sensitive material; it is embedded in the delivered email only.
   */
  private buildPasswordResetEmailHtml(resetLink: string): string {
    const safeLink = resetLink.replace(/&/g, '&');
    return `<!doctype html><html><body style="margin:0;padding:0;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:12px;padding:32px">
<tr><td style="font-size:20px;font-weight:bold;color:#111827;padding-bottom:8px">Reset your password</td></tr>
<tr><td style="font-size:14px;color:#4b5563;line-height:1.6;padding-bottom:20px">
You requested a password reset for your SmartDuka account. Click the button below to choose a new password. This link expires after a short time and can be used once.
</td></tr>
<tr><td style="padding-bottom:24px">
<a href="${safeLink}" style="display:inline-block;background:#ea580c;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:12px 24px;border-radius:8px">Choose a new password</a>
</td></tr>
<tr><td style="font-size:12px;color:#6b7280;line-height:1.6;padding-bottom:12px">
Or paste this link into your browser:<br><span style="word-break:break-all">${safeLink}</span>
</td></tr>
<tr><td style="font-size:12px;color:#9ca3af;line-height:1.6">
If you did not request a password reset, you can safely ignore this email — your password will not change.
</td></tr>
</table></td></tr></table></body></html>`;
  }

  /**
   * Reset password using token
   */
  async resetPassword(token: string, newPassword: string) {
    if (!this.tokenService) {
      throw new BadRequestException('Token service not available');
    }

    // Validate password strength
    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters');
    }

    // Verify and atomically consume the token (single-use)
    const userId = await this.tokenService.verifyPasswordResetToken(token);

    // Hash new password (bcrypt cost 12 - OWASP 2024 minimum)
    const hashedPassword = await bcryptjs.hash(newPassword, 12);

    // P1-13A: a failed password update must not leave the account in a
    // misleading state — the old password still works (nothing was
    // changed) and the consumed token simply means the user requests a
    // fresh reset email. Sessions are NOT revoked on failure.
    try {
      await this.usersService.updatePassword(userId, hashedPassword);
    } catch (err) {
      this.logger.error(
        `Password update FAILED after token consumption for user ${userId} — the old password remains valid; the user must request a new reset email`,
      );
      throw new BadRequestException(
        'Could not update the password right now. Your old password still works — please request a new reset email.',
      );
    }

    // Revoke all existing tokens for security
    await this.tokenService.revokeAllUserTokens(userId, 'Password reset');

    this.logger.log(`Password reset successful for user ${userId}`);

    return { message: 'Password has been reset successfully. Please log in with your new password.' };
  }

  // ==================== Secure Token Methods ====================

  /**
   * Register shop with secure token pair (access + refresh + CSRF)
   */
  async registerShopWithTokens(dto: RegisterShopDto) {
    // Use existing registerShop logic
    const result = await this.registerShop(dto);
    
    if (!this.tokenService) {
      return { ...result, tokens: null };
    }

    // Generate secure token pair
    const tokens = await this.tokenService.generateTokenPair(
      {
        sub: result.user.id.toString(),
        email: result.user.email,
        name: result.user.name,
        role: result.user.role,
        shopId: result.shop.id.toString(),
      },
      { clientType: 'web' },
    );

    return {
      shop: result.shop,
      user: result.user,
      tokens,
    };
  }

  /**
   * Login with secure token pair
   * If email is not verified, returns requiresEmailVerification instead of tokens
   */
  async loginWithTokens(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    // Enforce account lockout BEFORE credential check
    this.loginAttemptService?.ensureNotLocked(dto.email);

    // Check if this is a super admin login
    if (dto.role === 'super_admin') {
      return this.loginSuperAdminWithTokens(dto, ipAddress, userAgent);
    }

    // Find user by email
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Validate password
    const isValid = await this.usersService.validatePassword(user, dto.password);
    if (!isValid) {
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Successful credential validation — clear failed attempts
    this.loginAttemptService?.recordSuccess(dto.email);

    // Check if user is active
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    // Validate role if provided
    if (dto.role && user.role !== dto.role) {
      throw new UnauthorizedException(`User role is ${user.role}, not ${dto.role}`);
    }

    // Validate shopId if provided
    if (dto.shopId && (user as any).shopId.toString() !== dto.shopId) {
      throw new UnauthorizedException('User does not belong to this shop');
    }

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    // Check shop status
    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // SMART OTP: Check if device is trusted to skip OTP
    let requiresOtp = true;
    let otpReason = 'security_required';

    if (this.deviceFingerprintService && this.otpService) {
      const fingerprint = this.deviceFingerprintService.generateFingerprint(userAgent, ipAddress);
      
      const otpCheck = await this.deviceFingerprintService.shouldRequireOtp(
        (user as any)._id.toString(),
        fingerprint,
        'password'
      );
      
      requiresOtp = otpCheck.required;
      otpReason = otpCheck.reason || 'security_required';
      
      this.logger.log(`OTP check for ${user.email}: required=${requiresOtp}, reason=${otpReason}`);
    }

    if (dto.personalDevice === true) {
      if (user.role !== 'admin' || shop.status !== 'active' || !this.otpService || !validPersonalDeviceId(dto.deviceId)) throw new UnauthorizedException('Personal device enrolment unavailable');
      requiresOtp = true;
      otpReason = 'personal_device_enrolment';
    }
    if (requiresOtp && this.otpService) {
      try {
        const delivery = dto.personalDevice === true
          ? await this.otpService.sendLoginOtp(user.email, (user as any).name || user.email, ipAddress, userAgent, 'login', true)
          : await this.otpService.sendLoginOtp(user.email, (user as any).name || user.email, ipAddress, userAgent);
        if (dto.personalDevice === true && !delivery?.success) throw new UnauthorizedException('Verification code could not be sent');
        this.logger.log(`Login OTP requested (reason: ${otpReason})`);
      } catch (err: any) {
        this.logger.warn('Login OTP send issue');
        if (dto.personalDevice === true) throw new UnauthorizedException('Verification code could not be sent. Please try again later.');
      }

      // Record device and login attempt
      if (this.deviceFingerprintService && userAgent && ipAddress) {
        const fingerprint = this.deviceFingerprintService.generateFingerprint(userAgent, ipAddress);
        await this.deviceFingerprintService.recordLoginAttempt(
          (user as any)._id.toString(),
          fingerprint,
          ipAddress,
          userAgent,
          true, // OTP was required
        );
      }

      // Record login attempt in history
      await this.saveLoginHistory({
        userId: (user as any)._id,
        email: user.email,
        name: (user as any).name || user.email,
        role: user.role,
        shopId: (user as any).shopId,
        shopName: shop.name,
        loginMethod: 'password',
        status: 'otp_required',
        ipAddress,
        userAgent,
      });

      return {
        requiresEmailVerification: true,
        email: user.email,
        userName: (user as any).name || user.email,
        shopName: shop.name,
        user: null,
        shop: null,
        tokens: null,
      };
    }

    // Record device when OTP is not required
    if (this.deviceFingerprintService && userAgent && ipAddress) {
      const fingerprint = this.deviceFingerprintService.generateFingerprint(userAgent, ipAddress);
      await this.deviceFingerprintService.recordLoginAttempt(
        (user as any)._id.toString(),
        fingerprint,
        ipAddress,
        userAgent,
        false, // OTP was not required
      );
    }

    // Generate secure token pair
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: (user as any)._id.toString(),
          email: user.email,
          name: (user as any).name || user.email,
          role: user.role,
          shopId: (user as any).shopId.toString(),
          branchId: (user as any).branchId?.toString(),
          cashierId: (user as any).cashierId,
        },
        {
          userAgent,
          ipAddress,
          clientType: 'web',
        },
      );
    }

    // Log login activity
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login',
        { email: user.email, deviceTrusted: !requiresOtp },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    return {
      requiresEmailVerification: false,
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      tokens,
    };
  }

  /**
   * Verify login OTP and issue tokens
   * Called after user enters OTP code during login email verification
   */
  async verifyLoginOtpAndGetTokens(
    email: string,
    code: string,
    ipAddress?: string,
    userAgent?: string,
    personal?: { transportAllowed: boolean; optedIn: unknown; deviceId: unknown; password: unknown },
  ) {
    // Verify OTP
    if (!this.otpService) {
      throw new BadRequestException('OTP service not available');
    }

    // Personal enrolment requires fresh password proof as well as the one-time code.
    if (personal?.optedIn === true) {
      if (!personal.transportAllowed || !validPersonalDeviceId(personal.deviceId) || typeof personal.password !== 'string' || personal.password.length < 6 || personal.password.length > 1024) throw new UnauthorizedException('Personal device enrolment unavailable');
      this.loginAttemptService?.ensureNotLocked(email);
      const candidate = await this.usersService.findByEmail(email);
      if (!candidate || candidate.role !== 'admin' || candidate.status !== 'active' || !(await this.usersService.validatePassword(candidate, personal.password))) {
        this.loginAttemptService?.recordFailure(email);
        throw new UnauthorizedException('Personal device verification failed');
      }
      this.loginAttemptService?.recordSuccess(email);
    }
    const otpResult = await this.otpService.verifyOtp(email, code, 'login');
    if (!otpResult.valid) {
      throw new UnauthorizedException('Invalid verification code');
    }

    // Find user
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    // Mark email as verified
    let verifiedEmail = false;
    try {
      await this.usersService.updateEmailVerified((user as any)._id.toString(), true);
      verifiedEmail = true;
      this.logger.log(`Email verified for user ${email}`);
    } catch (err) {
      this.logger.warn(`Failed to set emailVerified for ${email}: ${err}`);
    }

    // Mark this device as trusted now that OTP has been successfully verified
    // (User asked: OTP only once on new device — never again on same device)
    if (this.deviceFingerprintService && userAgent && ipAddress) {
      try {
        const fingerprint = this.deviceFingerprintService.generateFingerprint(userAgent, ipAddress);
        await this.deviceFingerprintService.recordLoginAttempt(
          (user as any)._id.toString(),
          fingerprint,
          ipAddress,
          userAgent,
          true, // OTP was required and successfully verified
        );
        this.logger.log(`Device trusted after OTP verification for ${email}`);
      } catch (err) {
        this.logger.warn(`Failed to mark device trusted for ${email}: ${err}`);
      }
    }

    // Get shop info
    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    const persistentPersonal = personalEnrollmentAllowed({transportAllowed:personal?.transportAllowed === true,optedIn:personal?.optedIn,role:user.role,emailVerified:verifiedEmail,shopStatus:shop.status,freshPasswordAndOtp:personal?.optedIn === true,deviceId:personal?.deviceId});
    if (personal?.optedIn === true && !persistentPersonal) throw new UnauthorizedException('Personal device enrolment unavailable');
    // Generate secure token pair
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: (user as any)._id.toString(),
          email: user.email,
          name: (user as any).name || user.email,
          role: user.role,
          shopId: (user as any).shopId.toString(),
          branchId: (user as any).branchId?.toString(),
          cashierId: (user as any).cashierId,
        },
        {
          userAgent,
          ipAddress,
          clientType: 'web',
          ...(persistentPersonal && validPersonalDeviceId(personal?.deviceId) ? {deviceId:personal.deviceId} : {}),
        },
        undefined,
        persistentPersonal,
      );
    }

    // Log login activity
    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login',
        { email: user.email, method: 'OTP verified' },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(),
      );
    }

    // Save successful login history
    // Determine login method based on user's auth type
    const hasGoogleAuth = !!(user as any).googleId;
    const hasPin = !!(user as any).pinHash;
    let loginMethod = 'password';
    
    // If user has Google auth, assume Google login
    if (hasGoogleAuth) {
      loginMethod = 'google';
    } else if (hasPin) {
      // If user has PIN but no Google, it's a PIN login
      loginMethod = 'pin';
    }
    
    await this.saveLoginHistory({
      userId: (user as any)._id,
      email: user.email,
      name: (user as any).name || user.email,
      role: user.role,
      shopId: (user as any).shopId,
      shopName: shop.name,
      loginMethod,
      status: 'success',
      ipAddress,
      userAgent,
    });

    return {
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      tokens,
    };
  }

  /**
   * Send notification email to super admin when a new shop registers
   */
  private notifySuperAdminNewShop(shopName: string, shopId: string): void {
    const recipient = process.env.SUPER_ADMIN_NOTIFICATION_EMAIL || 'dontech1914@gmail.com';
    if (!this.emailService) {
      this.logger.warn('EmailService not available; registration notification not sent');
      return;
    }
    const safeName = shopName.replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char] || char));
    const dashboard = (process.env.FRONTEND_URL || 'https://www.smartduka.org').replace(/\/$/, '') + '/super-admin/shops/' + encodeURIComponent(shopId);
    setImmediate(() => {
      this.emailService!.sendEmail({
        to: recipient,
        subject: 'New SmartDuka shop activated',
        html: `<!doctype html><html lang="en"><body style="font-family:Arial,sans-serif;background:#f4f4f5;padding:24px"><div style="max-width:520px;margin:auto;background:white;border-radius:12px;border-top:4px solid #f97316;padding:28px"><h2 style="color:#111827">SmartDuka</h2><h3>New shop activated</h3><p><strong>${safeName}</strong> has completed account verification and can now use its SmartDuka workspace.</p><p>No manual approval is required. Review setup progress and offer assistance if appropriate.</p><p>Workspace activation is not payment-provider or business identity approval.</p><a style="display:inline-block;background:#111827;color:white;padding:12px 18px;border-radius:6px;text-decoration:none" href="${dashboard}">View shop in Super Admin</a></div></body></html>`,
        category: 'admin_notification',
        templateName: 'new_shop_registration_alert',
      }).catch(() => this.logger.warn('New shop notification failed'));
    });
  }

  /**
   * Super admin login with tokens
   */
  async verifySuperAdminPersonalOtp(input:{email:string;code:string;password:unknown;deviceId:unknown;transportAllowed:boolean},ipAddress?:string,userAgent?:string){
    if(!input.transportAllowed || process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED !== 'true' || !this.otpService || !this.tokenService || !this.superAdminModel || typeof input.email !== 'string' || typeof input.code !== 'string' || typeof input.password !== 'string' || input.password.length < 6 || input.password.length > 1024 || !validPersonalDeviceId(input.deviceId)) throw new UnauthorizedException('Personal service provider enrolment unavailable');
    this.loginAttemptService?.ensureNotLocked(input.email);
    const account=await this.superAdminModel.findOne({email:input.email.toLowerCase().trim()});
    if(!account || account.status!=='active' || !(await bcryptjs.compare(input.password,account.passwordHash))){
      this.loginAttemptService?.recordFailure(input.email);throw new UnauthorizedException('Personal device verification failed');
    }
    const otp=await this.otpService.verifyOtp(account.email,input.code,'super_admin_personal');
    if(!otp.valid || !privilegedEnrollmentAllowed({transportAllowed:input.transportAllowed,optedIn:true,role:'super_admin',accountStatus:account.status,freshPasswordAndOtp:true,deviceId:input.deviceId}))throw new UnauthorizedException('Personal device verification failed');
    this.loginAttemptService?.recordSuccess(input.email);
    const user={id:account._id.toString(),email:account.email,role:'super_admin'};
    const tokens=await this.tokenService.generateTokenPair({sub:user.id,email:user.email,role:'super_admin'},{deviceId:input.deviceId,userAgent,ipAddress,clientType:'web'},undefined,true);
    return {user,shop:null,tokens};
  }

  private async loginSuperAdminWithTokens(dto: LoginDto, ipAddress?: string, userAgent?: string) {
    // Lockout already checked by caller (loginWithTokens), but double-check
    // for any direct callers in the future.
    this.loginAttemptService?.ensureNotLocked(dto.email);

    if (!this.superAdminModel) {
      throw new UnauthorizedException('Super admin authentication not available');
    }

    const superAdmin = await this.superAdminModel.findOne({ 
      email: dto.email.toLowerCase().trim() 
    });
    
    if (!superAdmin) {
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    const isValid = await bcryptjs.compare(dto.password, superAdmin.passwordHash);
    if (!isValid) {
      this.loginAttemptService?.recordFailure(dto.email);
      throw new UnauthorizedException('Invalid credentials');
    }

    // Successful credential validation — clear failed attempts
    this.loginAttemptService?.recordSuccess(dto.email);

    if (superAdmin.status !== 'active') {
      throw new UnauthorizedException('Account is disabled');
    }

    if (dto.personalDevice === true) {
      if (process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED !== 'true' || !this.otpService || !validPersonalDeviceId(dto.deviceId)) throw new UnauthorizedException('Personal service provider enrolment unavailable');
      const otp = await this.otpService.sendLoginOtp(superAdmin.email,'Service provider',ipAddress,userAgent,'super_admin_personal');
      if (!otp.success) throw new UnauthorizedException('Verification code could not be sent');
      return {requiresEmailVerification:true,email:superAdmin.email,userName:'Service provider',shopName:'',user:null,shop:null,tokens:null};
    }
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: superAdmin._id.toString(),
          email: superAdmin.email,
          role: 'super_admin',
        },
        {
          userAgent,
          ipAddress,
          clientType: 'web',
        },
      );
    }

    return {
      user: {
        id: superAdmin._id,
        email: superAdmin.email,
        role: 'super_admin',
      },
      shop: null,
      tokens,
    };
  }

  /**
   * Login with PIN and return secure tokens
   */
  async loginWithPinAndTokens(pin: string, shopId: string, ipAddress?: string, userAgent?: string) {
    const user = await this.usersService.findByPin(pin, shopId);
    if (!user) {
      // CASHIER-P0 F-17: record the failure against shop+IP so varying the
      // attempted PIN cannot bypass the limiter.
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Invalid PIN');
    }

    if (user.status !== 'active') {
      this.pinAttemptService?.recordFailure(shopId, ipAddress || 'unknown');
      throw new UnauthorizedException('Account is disabled');
    }

    this.pinAttemptService?.recordSuccess(shopId, ipAddress || 'unknown');

    const shop = await this.shopsService.findById((user as any).shopId.toString());
    if (!shop) {
      throw new UnauthorizedException('Shop not found');
    }

    if (shop.status === 'suspended') {
      throw new UnauthorizedException('Shop is suspended');
    }

    // MANDATORY OTP: Even for PIN login, send OTP and require verification
    if (this.otpService) {
      try {
        await this.otpService.sendLoginOtp(
          user.email,
          (user as any).name || user.email,
          ipAddress,
          userAgent,
        );
        this.logger.log(`PIN Login OTP sent to ${user.email}`);
      } catch (err: any) {
        this.logger.warn(`PIN Login OTP send issue for ${user.email}: ${err.message}`);
      }

      // Record login attempt in history
      await this.saveLoginHistory({
        userId: (user as any)._id,
        email: user.email,
        name: (user as any).name || user.email,
        role: user.role,
        shopId: (user as any).shopId,
        shopName: shop.name,
        loginMethod: 'pin',
        status: 'otp_required',
        ipAddress,
        userAgent,
      });

      return {
        requiresEmailVerification: true,
        email: user.email,
        userName: (user as any).name || user.email,
        shopName: shop.name,
        user: null,
        shop: null,
        tokens: null,
      };
    }

    // Fallback if OTP service not available (should not happen in production)
    let tokens: any = null;
    if (this.tokenService) {
      tokens = await this.tokenService.generateTokenPair(
        {
          sub: (user as any)._id.toString(),
          email: user.email,
          name: (user as any).name || user.email,
          role: user.role,
          shopId: (user as any).shopId.toString(),
          branchId: (user as any).branchId?.toString(),
          cashierId: (user as any).cashierId,
        },
        {
          userAgent,
          ipAddress,
          clientType: 'pos',
        },
      );
    }

    await this.usersService.updateLastLogin((user as any)._id.toString());

    if (this.activityService) {
      await this.activityService.logActivity(
        (user as any).shopId.toString(),
        (user as any)._id.toString(),
        (user as any).name || user.email,
        user.role,
        'login_pin',
        { method: 'PIN' },
        ipAddress,
        userAgent,
        (user as any).branchId?.toString(), // Include branchId for branch-specific activity tracking
      );
    }

    return {
      user: {
        id: (user as any)._id,
        email: user.email,
        name: (user as any).name,
        cashierId: (user as any).cashierId,
        role: user.role,
        shopId: (user as any).shopId,
        branchId: (user as any).branchId,
      },
      shop: {
        id: shop._id,
        name: shop.name,
        status: shop.status,
      },
      tokens,
    };
  }

  async registerLockAvailability(user:any){
    if(user?.role!=='cashier'||!user.sessionId||!registerLockPilotAllowed(user.shopId)||!this.tokenService||!this.pinAttemptService)return {available:false};
    const account=await this.usersService.findById(user.sub);
    const shop=await this.shopsService.findById(user.shopId);
    return {available:!!account&&account.status==='active'&&account.role==='cashier'&&String((account as any).shopId)===user.shopId&&shop?.status==='active'&&await this.tokenService.isSessionActive(user.sessionId)};
  }

  async lockCashierRegister(user:any){
    if(user?.role!=='cashier'||!user.sessionId||!this.tokenService)throw new UnauthorizedException('Cashier session required');
    const account=await this.usersService.findById(user.sub);
    const shop=await this.shopsService.findById(user.shopId);
    if(!account||account.status!=='active'||account.role!=='cashier'||String((account as any).shopId)!==user.shopId||shop?.status!=='active')throw new UnauthorizedException('Register unavailable');
    return this.tokenService.lockRegister(user.sessionId,user.sub,user.shopId);
  }

  async unlockCashierRegister(ticket:string,shopId:string,pin:string,ipAddress:string){
    if(!this.tokenService||!this.pinAttemptService||typeof pin!=='string'||!/^\d{4,6}$/.test(pin)||typeof shopId!=='string'||!Types.ObjectId.isValid(shopId))throw new UnauthorizedException('Register unlock unavailable');
    this.pinAttemptService.assertAllowed(shopId,ipAddress);
    const {session,hash}=await this.tokenService.reserveRegisterUnlock(ticket,shopId);
    const account=await this.usersService.findById(String(session.userId));
    const shop=await this.shopsService.findById(shopId);
    if(!account||account.status!=='active'||account.role!=='cashier'||String((account as any).shopId)!==shopId||shop?.status!=='active'||!(await this.usersService.validatePin(account,pin))){
      this.pinAttemptService.recordFailure(shopId,ipAddress);
      throw new UnauthorizedException('Register unlock unavailable');
    }
    const user={id:String(session.userId),email:account.email,name:(account as any).name,role:'cashier',shopId,branchId:(account as any).branchId?.toString(),cashierId:(account as any).cashierId};
    const tokens=await this.tokenService.finishRegisterUnlock(session,hash,{sub:user.id,email:user.email,name:user.name,role:user.role,shopId,branchId:user.branchId,cashierId:user.cashierId});
    this.pinAttemptService.recordSuccess(shopId,ipAddress);
    return {user,shop:{id:shopId,name:shop.name,status:shop.status,currency:(shop as any).currency},tokens};
  }

  /**
   * Refresh token with rotation - uses refresh token to issue new token pair
   * This is the secure way to refresh - old refresh token is invalidated
   */
  async refreshTokenWithRotation(
    refreshToken: string,
    deviceInfo?: {
      deviceId?: string;
      deviceFingerprint?: string;
      ipAddress?: string;
      transportAllowed?: boolean;
      tokenSource?: string;
      expectedSessionId?: string;
    },
  ) {
    if (!this.tokenService) {
      throw new BadRequestException('Token service not available');
    }

    // This will validate the refresh token and rotate it
    const partialTokens = await this.tokenService.refreshAccessToken(refreshToken, deviceInfo);

    // Get session to find user info
    const session = await this.tokenService.isSessionActive(partialTokens.sessionId)
      ? await this.getUserFromSession(partialTokens.sessionId)
      : null;

    if (!session) {
      throw new UnauthorizedException('Session not found');
    }

    // CASHIER-P0 F-05: a disabled or deleted user must not be able to mint
    // new access tokens via refresh. The user lookup already fails for
    // deleted users (getUserFromSession → null); here we additionally
    // reject disabled accounts and burn their remaining tokens.
    if (session.role !== 'super_admin') {
      const user = await this.usersService.findById(session.userId);
      if (!user || user.status !== 'active' || (partialTokens.persistentPersonal === true && (user.role !== 'admin' || (user as any).emailVerified !== true || String((user as any).shopId) !== session.shopId))) {
        await this.tokenService
          .revokeAllUserTokens(
            session.userId,
            'Refresh attempted for disabled or deleted account',
          )
          .catch(() => undefined);
        throw new UnauthorizedException('Account is disabled or deleted');
      }
    }

    if (partialTokens.persistentPersonal === true && partialTokens.persistentPersonalRole !== session.role) {
      await this.tokenService.terminateSession(partialTokens.sessionId,'Personal session role changed');
      throw new UnauthorizedException('Personal session unavailable');
    }
    if (partialTokens.persistentPersonal === true && session.role === 'admin') {
      const shop = session.shopId ? await this.shopsService.findById(session.shopId) : null;
      if (!shop || shop.status !== 'active') { await this.tokenService.terminateSession(partialTokens.sessionId,'Personal session shop unavailable'); throw new UnauthorizedException('Shop unavailable'); }
    }
    // Generate new access token with user payload
    const accessToken = this.jwtService.sign({
      sub: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
      shopId: session.shopId,
      branchId: session.branchId,
      cashierId: session.cashierId,
      sessionId: partialTokens.sessionId,
      ...(partialTokens.persistentPersonal === true ? {persistentPersonal:true} : {}),
      jti: require('crypto').randomUUID(),
    });

    // Get shop info if applicable
    let shopInfo: any = null;
    if (session.shopId) {
      const shop = await this.shopsService.findById(session.shopId);
      if (shop) {
        shopInfo = {
          id: shop._id,
          name: shop.name,
          status: shop.status,
        };
      }
    }

    return {
      user: {
        id: session.userId,
        email: session.email,
        name: session.name,
        role: session.role,
        shopId: session.shopId,
        branchId: session.branchId,
        cashierId: session.cashierId,
      },
      shop: shopInfo,
      tokens: {
        accessToken,
        refreshToken: partialTokens.refreshToken,
        csrfToken: partialTokens.csrfToken,
        expiresIn: partialTokens.expiresIn,
        refreshExpiresIn: partialTokens.refreshExpiresIn,
        sessionId: partialTokens.sessionId,
        persistentPersonal:partialTokens.persistentPersonal === true,
      },
    };
  }

  /**
   * Helper to get user info from session
   */
  private async getUserFromSession(sessionId: string): Promise<{
    userId: string;
    email: string;
    name?: string;
    role: string;
    shopId?: string;
    branchId?: string;
    cashierId?: string;
  } | null> {
    try {
      // Get session details from token service
      const session = await this.tokenService?.getSessionById(sessionId);
      if (!session) {
        this.logger.warn(`Session not found: ${sessionId}`);
        return null;
      }

      const userId = session.userId.toString();

      // First try to find in regular users collection
      const user = await this.usersService.findById(userId);
      if (user) {
        const userDoc = user as any;
        return {
          userId: userDoc._id?.toString() || userDoc.id,
          email: user.email,
          name: user.name,
          role: user.role,
          shopId: session.shopId?.toString(),
          branchId: (user as any).branchId?.toString(),
          cashierId: (user as any).cashierId?.toString(),
        };
      }

      // If not found in users, check super admin collection
      if (this.superAdminModel) {
        const superAdmin = await this.superAdminModel.findById(userId);
        if (superAdmin && superAdmin.status === 'active') {
          return {
            userId: superAdmin._id.toString(),
            email: superAdmin.email,
            name: superAdmin.name,
            role: 'super_admin',
            shopId: undefined,
            branchId: undefined,
            cashierId: undefined,
          };
        }
      }

      this.logger.warn(`User not found for session: ${sessionId} (userId: ${userId})`);
      return null;
    } catch (err) {
      this.logger.error(`Failed to get user from session: ${err}`);
      return null;
    }
  }

  /**
   * Save login history record
   * For super admin audit purposes only
   */
  private async saveLoginHistory(data: {
    userId: any;
    email: string;
    name: string;
    role: string;
    shopId?: any;
    shopName?: string;
    loginMethod: string;
    status: string;
    ipAddress?: string;
    userAgent?: string;
    deviceInfo?: string;
    failureReason?: string;
  }): Promise<void> {
    try {
      const record = new this.loginHistoryModel({
        userId: data.userId ? new Types.ObjectId(data.userId.toString()) : undefined,
        email: data.email,
        name: data.name,
        role: data.role,
        shopId: data.shopId ? new Types.ObjectId(data.shopId.toString()) : undefined,
        shopName: data.shopName,
        loginMethod: data.loginMethod,
        status: data.status,
        ipAddress: data.ipAddress,
        userAgent: data.userAgent,
        deviceInfo: data.deviceInfo,
        failureReason: data.failureReason,
      });
      await record.save();
    } catch (err) {
      // Log but don't throw - login history should not block login flow
      this.logger.warn(`Failed to save login history: ${err}`);
    }
  }
}
