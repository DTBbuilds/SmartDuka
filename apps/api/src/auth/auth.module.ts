/* eslint-disable @typescript-eslint/no-unused-vars */
import { Module, forwardRef } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { TokenService } from './token.service';
import { OAuthExchangeService } from './services/oauth-exchange.service';
import { OfflineDeviceChallengeService } from './services/offline-device-challenge.service';
import { OfflineDeviceRegistryService } from './services/offline-device-registry.service';
import { OfflineDeviceRegistrationService } from './services/offline-device-registration.service';
import { OfflineRegistrationChallenge, OfflineRegistrationChallengeSchema } from './schemas/offline-registration-challenge.schema';
import { OfflineDeviceCredential, OfflineDeviceCredentialSchema } from './schemas/offline-device-credential.schema';
import { OfflineDeviceChallenge, OfflineDeviceChallengeSchema } from './schemas/offline-device-challenge.schema';
import { OAuthExchangeTicket, OAuthExchangeTicketSchema, OAuthState, OAuthStateSchema } from './schemas/oauth-exchange-ticket.schema';
import { OtpService } from './services/otp.service';
import { DeviceFingerprintService } from './services/device-fingerprint.service';
import { UsersModule } from '../users/users.module';
import { ShopsModule } from '../shops/shops.module';
import { ActivityModule } from '../activity/activity.module';
import { ShopSettingsModule } from '../shop-settings/shop-settings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { SubscriptionStatusGuard } from './guards/subscription-status.guard';
import { SuperAdmin, SuperAdminSchema } from './schemas/super-admin.schema';
import { Subscription, SubscriptionSchema } from '../subscriptions/schemas/subscription.schema';
import { RefreshToken, RefreshTokenSchema } from './schemas/refresh-token.schema';
import { PasswordResetToken, PasswordResetTokenSchema } from './schemas/password-reset-token.schema';
import { Session, SessionSchema } from './schemas/session.schema';
import { Otp, OtpSchema } from './schemas/otp.schema';
import { LoginHistory, LoginHistorySchema } from './schemas/login-history.schema';
import { DeviceFingerprint, DeviceFingerprintSchema } from './schemas/device-fingerprint.schema';
import { CookieService } from './services/cookie.service';
import { CsrfService } from './services/csrf.service';
import { LoginAttemptService } from './services/login-attempt.service';
import { PinAttemptService } from './services/pin-attempt.service';
import { CsrfGuard } from './guards/csrf.guard';
import { RefreshTokenGuard } from './guards/refresh-token.guard';
import { JwtCookieAuthGuard } from './guards/jwt-cookie-auth.guard';
import { PinRateLimitGuard } from './guards/pin-rate-limit.guard';

@Module({
  imports: [
    UsersModule,
    ShopsModule,
    ActivityModule,
    ShopSettingsModule,
    NotificationsModule,
    forwardRef(() => SubscriptionsModule),
    PassportModule,
    MongooseModule.forFeature([
      {
        name: 'SuperAdmin',
        schema: SuperAdminSchema,
        collection: 'super_admins',
      },
      {
        name: Subscription.name,
        schema: SubscriptionSchema,
      },
      {
        name: RefreshToken.name,
        schema: RefreshTokenSchema,
      },
      {
        name: PasswordResetToken.name,
        schema: PasswordResetTokenSchema,
      },
      {
        name: Session.name,
        schema: SessionSchema,
      },
      {
        name: Otp.name,
        schema: OtpSchema,
      },
      {
        name: LoginHistory.name,
        schema: LoginHistorySchema,
      },
      {
        name: DeviceFingerprint.name,
        schema: DeviceFingerprintSchema,
      },
    { name: OAuthExchangeTicket.name, schema: OAuthExchangeTicketSchema },
    { name: OAuthState.name, schema: OAuthStateSchema },
    { name: OfflineDeviceChallenge.name, schema: OfflineDeviceChallengeSchema },
    { name: OfflineDeviceCredential.name, schema: OfflineDeviceCredentialSchema },
    { name: OfflineRegistrationChallenge.name, schema: OfflineRegistrationChallengeSchema },
  ]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET') ?? 'your-secret-key',
        signOptions: { expiresIn: '30m' }, // Short-lived access tokens
      }),
    }),
  ],
  providers: [
    OfflineDeviceChallengeService,
    OfflineDeviceRegistryService,
    OfflineDeviceRegistrationService,
    AuthService,
    TokenService,
    OAuthExchangeService,
    OtpService,
    DeviceFingerprintService,
    CookieService,
    CsrfService,
    LoginAttemptService,
    PinAttemptService,
    PinRateLimitGuard,
    JwtStrategy,
    OAuthExchangeService,
    GoogleStrategy,
    SubscriptionStatusGuard,
    CsrfGuard,
    RefreshTokenGuard,
    JwtCookieAuthGuard,
  ],
  controllers: [AuthController],
  exports: [
    AuthService,
    TokenService,
    OAuthExchangeService,
    OAuthExchangeService,
    OtpService,
    DeviceFingerprintService,
    CookieService,
    CsrfService,
    LoginAttemptService,
    SubscriptionStatusGuard,
    CsrfGuard,
    RefreshTokenGuard,
    JwtCookieAuthGuard,
  ],
})
export class AuthModule {}
