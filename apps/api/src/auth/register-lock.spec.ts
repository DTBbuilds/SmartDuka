import 'reflect-metadata';
import { UnauthorizedException } from '@nestjs/common';
import { TokenService } from './token.service';
import { Types } from 'mongoose';
jest.mock('nanoid',()=>({nanoid:()=> 'fixture'}));

describe('Server-enforced register lock',()=>{
 const userId='507f1f77bcf86cd799439011',shopId='507f1f77bcf86cd799439012';
 const originalFlag=process.env.REGISTER_LOCK_ENABLED;
 const originalAllowlist=process.env.REGISTER_LOCK_PILOT_SHOP_IDS;
 afterEach(()=>{if(originalFlag===undefined)delete process.env.REGISTER_LOCK_ENABLED;else process.env.REGISTER_LOCK_ENABLED=originalFlag;if(originalAllowlist===undefined)delete process.env.REGISTER_LOCK_PILOT_SHOP_IDS;else process.env.REGISTER_LOCK_PILOT_SHOP_IDS=originalAllowlist;});
 function fixture(){
  process.env.REGISTER_LOCK_ENABLED='true';
  process.env.REGISTER_LOCK_PILOT_SHOP_IDS=shopId;
  const parent={_id:new Types.ObjectId(),sessionId:'old-session',userId:new Types.ObjectId(userId),shopId:new Types.ObjectId(shopId),expiresAt:new Date(Date.now()+600000)};
  const sessions={findOne:jest.fn(async()=>parent),updateOne:jest.fn(async()=>({modifiedCount:1})),findOneAndUpdate:jest.fn(async()=>parent)};
  const service=new TokenService({} as any,{} as any,{} as any,{} as any,sessions as any);
  return {service,sessions,parent};
 }
 it('is disabled without explicit release activation',async()=>{
  const {service,sessions}=fixture();delete process.env.REGISTER_LOCK_ENABLED;
  await expect(service.lockRegister('old-session',userId,shopId)).rejects.toThrow(UnauthorizedException);
  expect(sessions.findOne).not.toHaveBeenCalled();
 });
 it('does not allow a wildcard pilot',async()=>{
  const {service,sessions}=fixture();process.env.REGISTER_LOCK_PILOT_SHOP_IDS='*';
  await expect(service.lockRegister('old-session',userId,shopId)).rejects.toThrow(UnauthorizedException);
  expect(sessions.findOne).not.toHaveBeenCalled();
 });
 it('stores only a hashed lock ticket, bounded by the original expiry',async()=>{
  const {service,sessions,parent}=fixture();
  const result=await service.lockRegister('old-session',userId,shopId);
  expect(result.ticket).toMatch(/^[a-f0-9]{64}$/);
  expect(result.expiresAt).toBe(parent.expiresAt.toISOString());
  const args=(sessions.updateOne.mock.calls as unknown as Array<[any,any]>)[0];
  expect(args[0]).toMatchObject({isActive:true,registerLockedAt:{$exists:false}});
  expect(args[1].$set.registerLockHash).toMatch(/^[a-f0-9]{64}$/);
  expect(args[1].$set.registerLockHash).not.toBe(result.ticket);
  expect(args[1].$set.registerUnlockAttempts).toBe(0);
 });
 it('checks lock state on ordinary authenticated requests',async()=>{
  const {service,sessions}=fixture();
  await service.isSessionActive('old-session');
  expect(sessions.findOne).toHaveBeenCalledWith(expect.objectContaining({isActive:true,registerLockedAt:{$exists:false}}));
 });
 it('reserves a bounded attempt atomically for the named shop',async()=>{
  const {service,sessions}=fixture();
  await service.reserveRegisterUnlock('a'.repeat(64),shopId);
  expect(sessions.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({shopId:new Types.ObjectId(shopId),isActive:true,registerUnlockAttempts:{$lt:5},registerLockExpiresAt:expect.any(Object)}),{$inc:{registerUnlockAttempts:1}},{new:true});
 });
 it('rejects mismatched cashier or tenant before issuing replacement tokens',async()=>{
  const {service,parent}=fixture();
  const mint=jest.spyOn(service,'generateTokenPair');
  await expect(service.finishRegisterUnlock(parent as any,'hash',{sub:userId,email:'fixture@example.test',role:'cashier',shopId:'wrong-shop'})).rejects.toThrow(UnauthorizedException);
  expect(mint).not.toHaveBeenCalled();
 });
 it('never returns replacement credentials if the parent lock is no longer consumable',async()=>{
  const {service,sessions,parent}=fixture();
  jest.spyOn(service,'generateTokenPair').mockResolvedValue({accessToken:'fixture',refreshToken:'fixture',csrfToken:'fixture',sessionId:'new-session',expiresIn:900,refreshExpiresIn:600});
  const terminate=jest.spyOn(service,'terminateSession').mockResolvedValue(undefined);
  sessions.updateOne.mockResolvedValueOnce({modifiedCount:0});
  await expect(service.finishRegisterUnlock(parent as any,'hash',{sub:userId,email:'fixture@example.test',role:'cashier',shopId})).rejects.toThrow(UnauthorizedException);
  expect(terminate).toHaveBeenCalledWith('new-session','Register unlock not confirmed');
 });
});
