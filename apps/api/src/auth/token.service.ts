import { Injectable, UnauthorizedException, ConflictException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as bcrypt from 'bcryptjs';
import { RefreshToken, RefreshTokenDocument } from './schemas/refresh-token.schema';
import { PasswordResetToken, PasswordResetTokenDocument } from './schemas/password-reset-token.schema';
import { Session, SessionDocument } from './schemas/session.schema';
import { CsrfService } from './services/csrf.service';
import {registerLockPilotAllowed} from './register-lock-pilot';
import { PERSONAL_SESSION_DAYS, PERSONAL_MAX_ROTATIONS, personalExpiry, personalRenewalAllowed, validPersonalDeviceId } from './persistent-session-policy';

export interface TokenPayload {
  sub: string;
  email: string;
  name?: string;
  role: string;
  shopId?: string;
  branchId?: string;
  cashierId?: string;
  jti?: string;
  sessionId?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  sessionId: string;
  persistentPersonal?: boolean;
  persistentPersonalRole?: 'admin'|'super_admin';
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);
  
  // Token expiry times - Industry MVP best practices
  // Access tokens: Short-lived (15 min) - limits exposure if compromised
  // Refresh tokens: Medium-lived (7 days) - balance between security and UX
  // Absolute session limit: 30 days - forces re-authentication periodically
  private readonly ACCESS_TOKEN_EXPIRY = '15m'; // 15 minutes (industry standard)
  private readonly REFRESH_TOKEN_EXPIRY_DAYS = 7; // 7 days (not 30 - too long)
  private readonly ABSOLUTE_SESSION_EXPIRY_DAYS = 30; // Max session lifetime
  private readonly MAX_REFRESH_ROTATIONS = 100; // Prevent infinite rotation attacks
  private readonly PASSWORD_RESET_EXPIRY_HOURS = 1; // 1 hour

  private readonly csrfService: CsrfService;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectModel(RefreshToken.name) private refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(PasswordResetToken.name) private passwordResetTokenModel: Model<PasswordResetTokenDocument>,
    @InjectModel(Session.name) private sessionModel: Model<SessionDocument>,
  ) {
    this.csrfService = new CsrfService();
  }

  /**
   * Generate a cryptographically secure random token
   */
  generateSecureToken(length: number = 32): string {
    return crypto.randomBytes(length).toString('hex');
  }

  /**
   * Generate a unique JWT ID (jti)
   */
  generateJti(): string {
    return crypto.randomUUID();
  }

  /**
   * Hash a token for secure storage
   */
  async hashToken(token: string): Promise<string> {
    return bcrypt.hash(token, 10);
  }

  /**
   * Verify a token against its hash
   */
  async verifyTokenHash(token: string, hash: string): Promise<boolean> {
    return bcrypt.compare(token, hash);
  }

  /**
   * Generate access and refresh token pair
   */
  async generateTokenPair(
    payload: TokenPayload,
    deviceInfo?: {
      deviceId?: string;
      deviceFingerprint?: string;
      userAgent?: string;
      ipAddress?: string;
      clientType?: string;
    },
    maximumExpiry?: Date,
    persistentPersonal = false,
  ): Promise<TokenPair> {
    const persistentPersonalRole = payload.role === 'admin' && payload.shopId ? 'admin' : payload.role === 'super_admin' && !payload.shopId && process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED === 'true' ? 'super_admin' : undefined;
    if (persistentPersonal && (process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED !== 'true' || !persistentPersonalRole || !validPersonalDeviceId(deviceInfo?.deviceId) || maximumExpiry)) throw new UnauthorizedException('Personal session unavailable');
    const jti = this.generateJti();
    const sessionId = this.generateSecureToken(16);
    
    // Generate access token with short expiry
    const accessToken = this.jwtService.sign(
      { ...payload, jti, sessionId, ...(persistentPersonal ? {persistentPersonal:true} : {}) },
      { expiresIn: this.ACCESS_TOKEN_EXPIRY },
    );

    // Generate refresh token
    const refreshToken = this.generateSecureToken(64);
    const refreshTokenHash = await this.hashToken(refreshToken);
    
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + this.REFRESH_TOKEN_EXPIRY_DAYS);
    if(maximumExpiry){
      if(!Number.isFinite(maximumExpiry.getTime())||maximumExpiry.getTime()<=Date.now())throw new UnauthorizedException('Session expired');
      expiresAt.setTime(Math.min(expiresAt.getTime(),maximumExpiry.getTime()));
    }

    const sessionExpiry = persistentPersonal ? new Date(Date.now() + PERSONAL_SESSION_DAYS * 86400000) : expiresAt;
    // Store refresh token in database
    const storedRefreshToken = await this.refreshTokenModel.create({
      userId: new Types.ObjectId(payload.sub),
      shopId: payload.shopId ? new Types.ObjectId(payload.shopId) : undefined,
      token: refreshToken.substring(0, 16), // Store partial for lookup
      tokenHash: refreshTokenHash,
      expiresAt,
      deviceId: deviceInfo?.deviceId,
      deviceFingerprint: deviceInfo?.deviceFingerprint,
      userAgent: deviceInfo?.userAgent,
      ipAddress: deviceInfo?.ipAddress,
      clientType: deviceInfo?.clientType || 'web',
    });

    // Create session record
    await this.sessionModel.create({
      userId: new Types.ObjectId(payload.sub),
      shopId: payload.shopId ? new Types.ObjectId(payload.shopId) : undefined,
      sessionId,
      accessTokenJti: jti,
      refreshTokenId: storedRefreshToken._id,
      lastActivityAt: new Date(),
      expiresAt: sessionExpiry,
      ...(persistentPersonal ? {persistentPersonal:true,persistentPersonalRole} : {}),
      deviceId: deviceInfo?.deviceId,
      deviceFingerprint: deviceInfo?.deviceFingerprint,
      userAgent: deviceInfo?.userAgent,
      ipAddress: deviceInfo?.ipAddress,
      clientType: deviceInfo?.clientType || 'web',
    });

    // Generate CSRF token
    const csrfToken = this.csrfService.generateToken();

    this.logger.log(`Token pair generated for user ${payload.email} (session: ${sessionId})`);

    return {
      accessToken,
      refreshToken,
      csrfToken,
      expiresIn: 15 * 60, // 15 minutes in seconds
      refreshExpiresIn: Math.max(0,Math.floor((expiresAt.getTime()-Date.now())/1000)),
      sessionId,
      ...(persistentPersonal ? {persistentPersonal:true,persistentPersonalRole} : {}),
    };
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshAccessToken(
    refreshToken: string,
    deviceInfo?: {
      deviceId?: string;
      deviceFingerprint?: string;
      ipAddress?: string;
      transportAllowed?: boolean;
      tokenSource?: string;
      expectedSessionId?: string;
    },
  ): Promise<TokenPair> {
    const tokenPrefix = refreshToken.substring(0, 16);
    const storedToken = await this.refreshTokenModel.findOne({
      token: tokenPrefix,
      expiresAt: { $gt: new Date() },
    });
    if (!storedToken || !(await this.verifyTokenHash(refreshToken, storedToken.tokenHash))) {
      // A prefix match alone is not evidence of theft and must not revoke another user's sessions.
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (storedToken.isRevoked) {
      if (storedToken.revokedReason === 'Token rotation') {
        throw new ConflictException('Refresh already consumed; use the current session token');
      }
      throw new UnauthorizedException('Refresh token revoked');
    }
    const session = await this.sessionModel.findOne({
      refreshTokenId: storedToken._id,
      userId: storedToken.userId,
      isActive: true,
      registerLockedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    });
    if (!session || String(session.shopId ?? '') !== String(storedToken.shopId ?? '')) {
      throw new UnauthorizedException('Session not found or expired');
    }
    if (session.persistentPersonal === true) {
      if (session.persistentPersonalRole !== 'admin' && !(session.persistentPersonalRole === 'super_admin' && process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED === 'true')) throw new UnauthorizedException('Personal session unavailable');
      if (!personalRenewalAllowed({transportAllowed: deviceInfo?.transportAllowed === true && process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED === 'true', tokenSource:deviceInfo?.tokenSource, deviceId:deviceInfo?.deviceId, storedDeviceId:session.deviceId, expectedSessionId:deviceInfo?.expectedSessionId, storedSessionId:session.sessionId})) throw new UnauthorizedException('Personal session verification required');
    } else if (deviceInfo?.tokenSource === 'personal_cookie') { throw new UnauthorizedException('Personal session unavailable'); }
    if (deviceInfo?.deviceFingerprint && storedToken.deviceFingerprint &&
        deviceInfo.deviceFingerprint !== storedToken.deviceFingerprint) {
      this.logger.warn('Refresh device fingerprint changed');
    }
    if (storedToken.rotationCount >= (session.persistentPersonal === true ? PERSONAL_MAX_ROTATIONS : this.MAX_REFRESH_ROTATIONS)) {
      await this.terminateSession(session.sessionId, 'Max refresh rotations exceeded');
      throw new UnauthorizedException('Session expired. Please log in again.');
    }

    // Single-consumer compare-and-set. Concurrent requests cannot both
    // mint a usable replacement. Crashes fail closed, never resurrect a token.
    const claimed = await this.refreshTokenModel.updateOne(
      { _id: storedToken._id, isRevoked: false, expiresAt: { $gt: new Date() } },
      { $set: { isRevoked: true, revokedAt: new Date(), revokedReason: 'Token rotation' } },
    );
    if (claimed.modifiedCount !== 1) {
      throw new ConflictException('Refresh already consumed; use the current session token');
    }

    const newRefreshToken = this.generateSecureToken(64);
    const newRefreshTokenHash = await this.hashToken(newRefreshToken);
    // Preserve the existing session expiration; renewal is not a lifetime extension.
    const expiresAt = new Date(session.persistentPersonal === true ? personalExpiry(Date.now(),session.expiresAt.getTime()) : Math.min(session.expiresAt.getTime(), Date.now() + this.REFRESH_TOKEN_EXPIRY_DAYS * 86400000));
    const newStoredRefreshToken = await this.refreshTokenModel.create({
      userId: storedToken.userId,
      shopId: storedToken.shopId,
      token: newRefreshToken.substring(0, 16),
      tokenHash: newRefreshTokenHash,
      expiresAt,
      deviceId: storedToken.deviceId || deviceInfo?.deviceId,
      deviceFingerprint: storedToken.deviceFingerprint || deviceInfo?.deviceFingerprint,
      ipAddress: deviceInfo?.ipAddress,
      clientType: storedToken.clientType,
      rotationCount: storedToken.rotationCount + 1,
    });
    try {
      const advanced = await this.sessionModel.updateOne(
        { _id: session._id, refreshTokenId: storedToken._id, isActive: true, registerLockedAt:{$exists:false}, expiresAt: { $gt: new Date() } },
        { $set: { refreshTokenId: newStoredRefreshToken._id, lastActivityAt: new Date() } },
      );
      if (advanced.modifiedCount !== 1) throw new UnauthorizedException('Session ended during renewal');
    } catch (err) {
      await this.refreshTokenModel.updateOne(
        { _id: newStoredRefreshToken._id },
        { $set: { isRevoked: true, revokedAt: new Date(), revokedReason: 'Session renewal not confirmed' } },
      ).catch(() => undefined);
      throw err;
    }
    // Audit linkage is non-authoritative; the session pointer is the authority.
    await this.refreshTokenModel.updateOne(
      { _id: storedToken._id },
      { $set: { replacedByToken: newStoredRefreshToken._id } },
    ).catch(() => undefined);

    return {
      accessToken: '',
      refreshToken: newRefreshToken,
      csrfToken: this.csrfService.generateToken(),
      // Preserve the auth module's existing 30-minute renewal JWT policy.
      expiresIn: 30 * 60,
      refreshExpiresIn: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
      sessionId: session.sessionId,
      ...(session.persistentPersonal === true ? {persistentPersonal:true,persistentPersonalRole:session.persistentPersonalRole} : {}),
    };
  }

  /** A lock is a server-side access denial, not a client overlay. */
  async lockRegister(sessionId:string,userId:string,shopId:string){
    if(!registerLockPilotAllowed(shopId))throw new UnauthorizedException('Register locking is not available');
    if(!Types.ObjectId.isValid(userId)||!Types.ObjectId.isValid(shopId)||!sessionId)throw new UnauthorizedException('Session unavailable');
    const now=new Date();
    const session=await this.sessionModel.findOne({sessionId,userId:new Types.ObjectId(userId),shopId:new Types.ObjectId(shopId),isActive:true,registerLockedAt:{$exists:false},expiresAt:{$gt:now}});
    if(!session)throw new UnauthorizedException('Session unavailable');
    const ticket=this.generateSecureToken(32);
    const lockHash=crypto.createHash('sha256').update(ticket).digest('hex');
    const until=new Date(Math.min(session.expiresAt.getTime(),now.getTime()+8*60*60*1000));
    const locked=await this.sessionModel.updateOne({_id:session._id,isActive:true,registerLockedAt:{$exists:false},expiresAt:{$gt:now}},{$set:{registerLockedAt:now,registerLockExpiresAt:until,registerLockHash:lockHash,registerUnlockAttempts:0}});
    if(locked.modifiedCount!==1)throw new ConflictException('Register lock could not be confirmed');
    return {ticket,expiresAt:until.toISOString()};
  }

  /** Count each attempt durably before validating the PIN. No plaintext ticket is stored. */
  async reserveRegisterUnlock(ticket:string,shopId:string){
    if(!registerLockPilotAllowed(shopId)||!Types.ObjectId.isValid(shopId)||typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket))throw new UnauthorizedException('Register unlock unavailable');
    const hash=crypto.createHash('sha256').update(ticket).digest('hex');
    const now=new Date();
    const session=await this.sessionModel.findOneAndUpdate({shopId:new Types.ObjectId(shopId),registerLockHash:hash,isActive:true,registerLockedAt:{$exists:true},registerLockExpiresAt:{$gt:now},expiresAt:{$gt:now},registerUnlockAttempts:{$lt:5}},{$inc:{registerUnlockAttempts:1}},{new:true});
    if(!session)throw new UnauthorizedException('Register unlock unavailable. Sign in again.');
    return {session,hash};
  }

  /** Old JWTs never become valid again: issue a replacement session, then
   * consume the locked parent by CAS before returning any credentials. */
  async finishRegisterUnlock(parent:SessionDocument,hash:string,payload:TokenPayload){
    if(!registerLockPilotAllowed(payload.shopId)||payload.role!=='cashier'||payload.sub!==String(parent.userId)||payload.shopId!==String(parent.shopId))throw new UnauthorizedException('Register unlock unavailable');
    const tokens=await this.generateTokenPair(payload,{clientType:'pos'},parent.expiresAt);
    try{
      const consumed=await this.sessionModel.updateOne({_id:parent._id,isActive:true,registerLockHash:hash,registerLockExpiresAt:{$gt:new Date()},expiresAt:{$gt:new Date()}},{$set:{isActive:false,terminatedAt:new Date(),terminatedReason:'Register unlocked into replacement session'},$unset:{registerLockHash:1}});
      if(consumed.modifiedCount!==1)throw new UnauthorizedException('Register unlock no longer available');
      if(!(await this.isSessionActive(tokens.sessionId)))throw new UnauthorizedException('Replacement session unavailable');
      return tokens;
    }catch(err){
      await this.terminateSession(tokens.sessionId,'Register unlock not confirmed').catch(()=>undefined);
      throw err;
    }
  }

  /**
   * Generate password reset token
   */
  async generatePasswordResetToken(
    userId: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<string> {
    // Invalidate any existing reset tokens for this user
    await this.passwordResetTokenModel.updateMany(
      { userId: new Types.ObjectId(userId), isUsed: false },
      { isUsed: true, usedAt: new Date() },
    );

    const token = this.generateSecureToken(32);
    const tokenHash = await this.hashToken(token);
    
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + this.PASSWORD_RESET_EXPIRY_HOURS);

    await this.passwordResetTokenModel.create({
      userId: new Types.ObjectId(userId),
      token: token.substring(0, 16), // Store partial for lookup
      tokenHash,
      expiresAt,
      ipAddress,
      userAgent,
    });

    this.logger.log(`Password reset token generated for user ${userId}`);
    return token;
  }

  /**
   * Verify and consume password reset token
   */
  async verifyPasswordResetToken(token: string): Promise<string> {
    const tokenPrefix = token.substring(0, 16);
    // P1-13A: atomic single-use consume (CAS). The previous
    // findOne→save sequence allowed two concurrent redemptions to both
    // observe isUsed:false and both succeed. The conditional update
    // marks the token used exactly once; the loser gets null.
    const candidates = await this.passwordResetTokenModel
      .find({ token: tokenPrefix, isUsed: false, expiresAt: { $gt: new Date() } })
      .exec();

    if (candidates.length === 0) {
      throw new UnauthorizedException('Invalid or expired reset token');
    }

    // Verify the hash against the unused candidate(s) first — a wrong
    // token must not consume anything.
    let matched: any = null;
    for (const candidate of candidates) {
      if (await this.verifyTokenHash(token, candidate.tokenHash)) {
        matched = candidate;
        break;
      }
    }
    if (!matched) {
      throw new UnauthorizedException('Invalid reset token');
    }

    const consumed = await this.passwordResetTokenModel
      .findOneAndUpdate(
        { _id: matched._id, isUsed: false },
        { $set: { isUsed: true, usedAt: new Date() } },
        { new: false },
      )
      .exec();

    if (!consumed || consumed.isUsed) {
      // Another concurrent redemption won the consume.
      throw new UnauthorizedException('Reset token already used');
    }

    return consumed.userId.toString();
  }

  /**
   * Revoke a specific refresh token
   */
  async revokeRefreshToken(token: string, reason?: string): Promise<void> {
    const tokenPrefix = token.substring(0, 16);
    await this.refreshTokenModel.updateOne(
      { token: tokenPrefix },
      { isRevoked: true, revokedAt: new Date(), revokedReason: reason },
    );
  }

  /**
   * Revoke all refresh tokens for a user (logout all devices)
   */
  async revokeAllUserTokens(userId: string, reason?: string): Promise<number> {
    const result = await this.refreshTokenModel.updateMany(
      { userId: new Types.ObjectId(userId), isRevoked: false },
      { isRevoked: true, revokedAt: new Date(), revokedReason: reason },
    );

    // Terminate all sessions
    await this.sessionModel.updateMany(
      { userId: new Types.ObjectId(userId), isActive: true },
      { isActive: false, terminatedAt: new Date(), terminatedReason: reason },
    );

    this.logger.log(`Revoked ${result.modifiedCount} tokens for user ${userId}`);
    return result.modifiedCount;
  }

  /**
   * Get active sessions for a user
   */
  async getUserSessions(userId: string): Promise<SessionDocument[]> {
    return this.sessionModel.find({
      userId: new Types.ObjectId(userId),
      isActive: true,
    }).sort({ lastActivityAt: -1 });
  }

  /**
   * Terminate a specific session
   */
  async terminateSession(sessionId: string, reason?: string, ownerId?: string): Promise<void> {
    const session = await this.sessionModel.findOneAndUpdate(
      { sessionId, ...(ownerId ? {userId:new Types.ObjectId(ownerId)} : {}) },
      { $set: { isActive: false, terminatedAt: new Date(), terminatedReason: reason } },
      { new: true },
    );
    if (!session && ownerId) throw new UnauthorizedException('Session unavailable');
    if (session) {
      // Revoke associated refresh token
      if (session.refreshTokenId) {
        await this.refreshTokenModel.updateOne(
          { _id: session.refreshTokenId },
          { isRevoked: true, revokedAt: new Date(), revokedReason: reason },
        );
      }
    }
  }

  /** Revoke an enrolled session using its cookie even after access-token expiry. */
  async revokePersonalSession(refreshToken: unknown, deviceId: unknown, expectedSessionId: unknown, transportAllowed: boolean): Promise<void> {
    if (typeof refreshToken !== 'string' || !/^[a-f0-9]{128}$/.test(refreshToken) || !validPersonalDeviceId(deviceId) || typeof expectedSessionId !== 'string' || !/^[a-f0-9]{32}$/.test(expectedSessionId)) throw new UnauthorizedException('Personal session unavailable');
    const session=await this.sessionModel.findOne({sessionId:expectedSessionId,persistentPersonal:true,deviceId,isActive:true});
    if(!session || !personalRenewalAllowed({transportAllowed,tokenSource:'personal_cookie',deviceId,storedDeviceId:session.deviceId,expectedSessionId,storedSessionId:session.sessionId})) throw new UnauthorizedException('Personal session unavailable');
    const stored=await this.refreshTokenModel.findOne({_id:session.refreshTokenId,userId:session.userId,token:refreshToken.substring(0,16),isRevoked:false,expiresAt:{$gt:new Date()}});
    if(!stored || !(await this.verifyTokenHash(refreshToken,stored.tokenHash))) throw new UnauthorizedException('Personal session unavailable');
    await this.terminateSession(session.sessionId,'Personal device signed out');
  }

  /**
   * Validate session is still active
   */
  async isSessionActive(sessionId: string): Promise<boolean> {
    const session = await this.sessionModel.findOne({
      sessionId,
      isActive: true,
      registerLockedAt:{$exists:false},
      expiresAt: { $gt: new Date() },
    });
    return !!session && (session.persistentPersonal !== true || (process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED === 'true' && (session.persistentPersonalRole === 'admin' || (session.persistentPersonalRole === 'super_admin' && process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED === 'true'))));
  }

  /**
   * Get session by ID with user info
   */
  async getSessionById(sessionId: string): Promise<SessionDocument | null> {
    // sessionId here is the random `sessionId` field (hex string), not Mongo _id
    return this.sessionModel.findOne({ sessionId, isActive: true, registerLockedAt:{$exists:false} }).exec();
  }

  async getAllActiveSessions(): Promise<SessionDocument[]> {
    return this.sessionModel
      .find({
        isActive: true,
        expiresAt: { $gt: new Date() },
      })
      .sort({ lastActivityAt: -1 })
      .exec();
  }

  /**
   * Get user info from session (looks up user details)
   */
  async getUserInfoFromSession(sessionId: string): Promise<{
    userId: string;
    shopId?: string;
  } | null> {
    const session = await this.sessionModel.findOne({
      sessionId,
      isActive: true,
    });
    
    if (!session) return null;
    
    return {
      userId: session.userId.toString(),
      shopId: session.shopId?.toString(),
    };
  }

  /**
   * Update session activity
   */
  async updateSessionActivity(sessionId: string): Promise<void> {
    await this.sessionModel.updateOne(
      { sessionId },
      { lastActivityAt: new Date() },
    );
  }

  /**
   * Cleanup expired tokens (called by cron job)
   */
  async cleanupExpiredTokens(): Promise<{ refreshTokens: number; resetTokens: number; sessions: number }> {
    const now = new Date();
    
    const refreshResult = await this.refreshTokenModel.deleteMany({
      $or: [
        { expiresAt: { $lt: now } },
        { isRevoked: true, revokedAt: { $lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      ],
    });

    const resetResult = await this.passwordResetTokenModel.deleteMany({
      $or: [
        { expiresAt: { $lt: now } },
        { isUsed: true },
      ],
    });

    const sessionResult = await this.sessionModel.deleteMany({
      $or: [
        { expiresAt: { $lt: now } },
        { isActive: false, terminatedAt: { $lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      ],
    });

    this.logger.log(`Cleanup: ${refreshResult.deletedCount} refresh tokens, ${resetResult.deletedCount} reset tokens, ${sessionResult.deletedCount} sessions`);

    return {
      refreshTokens: refreshResult.deletedCount,
      resetTokens: resetResult.deletedCount,
      sessions: sessionResult.deletedCount,
    };
  }
}
