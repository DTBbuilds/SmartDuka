import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback, Profile, StrategyOptions } from 'passport-google-oauth20';

export type GoogleProfile = {
  googleId: string;
  email: string;
  name: string;
  avatarUrl?: string;
  emailVerified: boolean;
  emailAuthoritative: boolean;
};

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  private readonly logger = new Logger(GoogleStrategy.name);
  private static _isConfigured = false;

  constructor(private readonly configService: ConfigService) {
    const clientID = configService.get<string>('GOOGLE_CLIENT_ID');
    const clientSecret = configService.get<string>('GOOGLE_CLIENT_SECRET');

    const isDev = process.env.NODE_ENV !== 'production';
    const defaultCallbackUrl = isDev 
      ? 'http://localhost:5000/api/v1/auth/google/callback'
      : 'https://smartduka-91q6.onrender.com/api/v1/auth/google/callback';

    // Check if credentials are real (not placeholder/missing)
    const hasValidCredentials = !!(
      clientID && 
      clientSecret && 
      clientID !== 'not-configured' && 
      clientSecret !== 'not-configured' &&
      clientID !== 'your-google-client-id.apps.googleusercontent.com' &&
      clientSecret !== 'your-google-client-secret'
    );

    GoogleStrategy._isConfigured = hasValidCredentials;
    
    const options: StrategyOptions = {
      clientID: clientID || 'placeholder-will-be-blocked',
      clientSecret: clientSecret || 'placeholder-will-be-blocked',
      callbackURL: configService.get<string>('GOOGLE_CALLBACK_URL') || defaultCallbackUrl,
      scope: ['email', 'profile'],
    };
    super(options);

    if (!hasValidCredentials) {
      this.logger.warn(
        'Google OAuth is NOT configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your .env file. ' +
        'See .env.example for setup instructions. Google login will be disabled until configured.',
      );
    } else {
      this.logger.log('Google OAuth is configured and ready.');
    }
  }

  /**
   * Check if Google OAuth credentials are properly configured.
   * Used by the controller to block requests before they reach Google.
   */
  static isConfigured(): boolean {
    return GoogleStrategy._isConfigured;
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: Profile,
    done: VerifyCallback,
  ): Promise<void> {
    const { id, emails, displayName, photos } = profile;

    // These claims originate from Google's server-side UserInfo response,
    // not a request body or an unverified browser token.
    const email = emails?.[0]?.value || '';
    const claims = profile._json as { email?: string; email_verified?: boolean; verified_email?: boolean; hd?: string };
    const verified = claims?.email_verified === true || claims?.verified_email === true;
    if (!id || !email || !verified || claims?.email?.toLowerCase() !== email.toLowerCase()) {
      return done(new Error('Google did not provide a verified email identity'));
    }
    const emailAuthoritative = email.toLowerCase().endsWith('@gmail.com') ||
      (typeof claims.hd === 'string' && claims.hd.length > 0);
    const user: GoogleProfile = {
      googleId: id,
      email,
      emailVerified: true,
      emailAuthoritative,
      name: displayName || '',
      avatarUrl: photos?.[0]?.value,
    };

    done(null, user);
  }
}
