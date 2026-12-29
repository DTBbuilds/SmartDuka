import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Connection, createConnection, Model, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { TokenService } from './token.service';
import { RefreshToken, RefreshTokenDocument, RefreshTokenSchema } from './schemas/refresh-token.schema';
import { Session, SessionDocument, SessionSchema } from './schemas/session.schema';
import { PasswordResetToken, PasswordResetTokenDocument, PasswordResetTokenSchema } from './schemas/password-reset-token.schema';

describe('personal device token lifecycle (disposable MongoDB)', () => {
  jest.setTimeout(120000);
  let mongo: MongoMemoryServer;
  let connection: Connection;
  let service: TokenService;
  let sessions: Model<SessionDocument>;
  let refreshTokens: Model<RefreshTokenDocument>;
  const previousFlag = process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED;
  const previousPrivilegedFlag = process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED;
  const deviceId = 'a'.repeat(32);
  const day = 86400000;
  const owner = { sub: new Types.ObjectId().toHexString(), email: 'owner@example.test', role: 'admin', shopId: new Types.ObjectId().toHexString() };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    connection = await createConnection(mongo.getUri('personal-session-test')).asPromise();
    const refresh = connection.model<RefreshTokenDocument>(RefreshToken.name, RefreshTokenSchema);
    const session = connection.model<SessionDocument>(Session.name, SessionSchema);
    const reset = connection.model<PasswordResetTokenDocument>(PasswordResetToken.name, PasswordResetTokenSchema);
    sessions = session;
    refreshTokens = refresh;
    service = new TokenService(new JwtService({ secret: 'disposable-test-only-signing-key' }), new ConfigService(), refresh, reset, session);
    await Promise.all([refresh.init(), session.init()]);
  });

  beforeEach(() => {
    process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED = 'true';
    process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED = 'false';
  });

  afterAll(async () => {
    if (previousFlag === undefined) delete process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED;
    else process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED = previousFlag;
    if (previousPrivilegedFlag === undefined) delete process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED;
    else process.env.PERSISTENT_SUPER_ADMIN_SESSIONS_ENABLED = previousPrivilegedFlag;
    await connection?.close();
    await mongo?.stop();
  });

  const enrol = () => service.generateTokenPair(owner, { deviceId, clientType: 'mobile' }, undefined, true);
  const context = (sessionId: string) => ({ deviceId, tokenSource: 'personal_cookie', transportAllowed: true, expectedSessionId: sessionId });

  it('renews after inactivity within the rolling window without changing identity or absolute expiry', async () => {
    const pair = await enrol();
    const original = await sessions.findOne({ sessionId: pair.sessionId }).orFail();
    expect(original.persistentPersonalRole).toBe('admin');
    expect(original.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * day);
    await sessions.updateOne({ _id: original._id }, { $set: { lastActivityAt: new Date(Date.now() - day) } });
    const renewed = await service.refreshAccessToken(pair.refreshToken, context(pair.sessionId));
    const current = await sessions.findOne({ sessionId: pair.sessionId }).orFail();
    expect(renewed.sessionId).toBe(pair.sessionId);
    expect(renewed.persistentPersonal).toBe(true);
    expect(renewed.refreshToken).not.toBe(pair.refreshToken);
    expect(current.expiresAt.getTime()).toBe(original.expiresAt.getTime());
    expect(String(current.shopId)).toBe(owner.shopId);
    expect(String(current.userId)).toBe(owner.sub);
    expect(renewed.refreshExpiresIn).toBeGreaterThan(0);
    expect(renewed.refreshExpiresIn).toBeLessThanOrEqual(7 * day / 1000);
    await expect(service.refreshAccessToken(pair.refreshToken, context(pair.sessionId))).rejects.toThrow();
  });

  it('rejects mismatched device, session and token source without consuming the valid token', async () => {
    const pair = await enrol();
    const valid = context(pair.sessionId);
    for (const invalid of [{ ...valid, deviceId: 'b'.repeat(32) }, { ...valid, expectedSessionId: 'c'.repeat(32) }, { ...valid, tokenSource: 'body' }, { ...valid, transportAllowed: false }]) {
      await expect(service.refreshAccessToken(pair.refreshToken, invalid)).rejects.toThrow(UnauthorizedException);
    }
    await expect(service.refreshAccessToken(pair.refreshToken, valid)).resolves.toMatchObject({ sessionId: pair.sessionId });
  });

  it('allows exactly one consumer of a concurrent refresh', async () => {
    const pair = await enrol();
    const results = await Promise.allSettled([service.refreshAccessToken(pair.refreshToken, context(pair.sessionId)), service.refreshAccessToken(pair.refreshToken, context(pair.sessionId))]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('enforces expired refresh credentials and the hard session deadline', async () => {
    const idle = await enrol();
    const idleSession = await sessions.findOne({ sessionId: idle.sessionId }).orFail();
    await refreshTokens.updateOne({ _id: idleSession.refreshTokenId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(service.refreshAccessToken(idle.refreshToken, context(idle.sessionId))).rejects.toThrow(UnauthorizedException);
    const hard = await enrol();
    await sessions.updateOne({ sessionId: hard.sessionId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(service.refreshAccessToken(hard.refreshToken, context(hard.sessionId))).rejects.toThrow(UnauthorizedException);
    expect(await service.isSessionActive(hard.sessionId)).toBe(false);
  });

  it('revokes only the matching personal session on logout', async () => {
    const pair = await enrol();
    const other = await enrol();
    await expect(service.revokePersonalSession(pair.refreshToken, 'b'.repeat(32), pair.sessionId, true)).rejects.toThrow(UnauthorizedException);
    await service.revokePersonalSession(pair.refreshToken, deviceId, pair.sessionId, true);
    expect(await service.isSessionActive(pair.sessionId)).toBe(false);
    expect(await service.isSessionActive(other.sessionId)).toBe(true);
    await expect(service.refreshAccessToken(pair.refreshToken, context(pair.sessionId))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects persistent enrolment for cashiers and disabled privileged accounts', async () => {
    await expect(service.generateTokenPair({ ...owner, role: 'cashier' }, { deviceId }, undefined, true)).rejects.toThrow(UnauthorizedException);
    await expect(service.generateTokenPair({ ...owner, role: 'super_admin', shopId: undefined }, { deviceId }, undefined, true)).rejects.toThrow(UnauthorizedException);
    process.env.PERSISTENT_PERSONAL_SESSIONS_ENABLED = 'false';
    await expect(enrol()).rejects.toThrow(UnauthorizedException);
  });
});
