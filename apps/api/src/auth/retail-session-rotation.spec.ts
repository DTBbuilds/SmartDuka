import 'reflect-metadata';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { TokenService } from './token.service';
jest.mock('nanoid',()=>({nanoid:()=> 'fixture'}));

describe('Retail session rotation fences',()=>{
 const now=Date.now();
 function fixture(){
  const old={_id:'old-id',userId:'user-a',shopId:'shop-a',tokenHash:'hash',rotationCount:0,isRevoked:false,expiresAt:new Date(now+3600000)};
  const session={_id:'session-id',sessionId:'session-a',userId:'user-a',shopId:'shop-a',refreshTokenId:old._id,isActive:true,expiresAt:new Date(now+1800000)};
  let consumed=false;
  const refresh={
   findOne:jest.fn(async()=>({...old})),
   updateOne:jest.fn(async(filter:any)=>{
    if(filter.isRevoked===false){if(consumed)return {modifiedCount:0};consumed=true;}
    return {modifiedCount:1};
   }),
   create:jest.fn(async()=>({_id:'new-id'})),
   updateMany:jest.fn(),
  };
  const sessions={findOne:jest.fn(async()=>({...session})),updateOne:jest.fn(async()=>({modifiedCount:1})),findOneAndUpdate:jest.fn(async()=>({...session,refreshTokenId:'new-id',isActive:false}))};
  const service=new TokenService({} as any,{} as any,refresh as any,{} as any,sessions as any);
  jest.spyOn(service,'verifyTokenHash').mockResolvedValue(true);
  jest.spyOn(service,'hashToken').mockResolvedValue('replacement-hash');
  return {service,refresh,sessions,old,session};
 }
 it('allows only one concurrent renewal, preserving the original session expiry',async()=>{
  const {service,refresh,sessions,session}=fixture();
  const result=await Promise.allSettled([service.refreshAccessToken('fixture-token'),service.refreshAccessToken('fixture-token')]);
  const successes=result.filter(x=>x.status==='fulfilled');
  expect(successes).toHaveLength(1);
  expect(result.filter(x=>x.status==='rejected')).toHaveLength(1);
  expect(refresh.create).toHaveBeenCalledTimes(1);
  expect(refresh.create).toHaveBeenCalledWith(expect.objectContaining({expiresAt:session.expiresAt,rotationCount:1}));
  expect(sessions.updateOne).toHaveBeenCalledWith(expect.objectContaining({refreshTokenId:'old-id',isActive:true}),expect.objectContaining({$set:expect.objectContaining({refreshTokenId:'new-id'})}));
 });
 it('revokes an orphan replacement when the session ends during rotation',async()=>{
  const {service,refresh,sessions}=fixture();
  sessions.updateOne.mockResolvedValueOnce({modifiedCount:0});
  await expect(service.refreshAccessToken('fixture-token')).rejects.toThrow(UnauthorizedException);
  expect(refresh.updateOne).toHaveBeenCalledWith({_id:'new-id'},{$set:expect.objectContaining({isRevoked:true})});
 });
 it('does not consume or revoke other sessions on a bad token hash',async()=>{
  const {service,refresh,sessions}=fixture();
  jest.spyOn(service,'verifyTokenHash').mockResolvedValue(false);
  await expect(service.refreshAccessToken('wrong-token')).rejects.toThrow(UnauthorizedException);
  expect(refresh.updateOne).not.toHaveBeenCalled();expect(refresh.updateMany).not.toHaveBeenCalled();expect(sessions.findOne).not.toHaveBeenCalled();
 });
 it('rejects an already consumed rotation token without issuing a new token',async()=>{
  const {service,refresh,old}=fixture();
  refresh.findOne.mockResolvedValueOnce({...old,isRevoked:true,revokedReason:'Token rotation'} as any);
  await expect(service.refreshAccessToken('fixture-token')).rejects.toThrow(ConflictException);
  expect(refresh.create).not.toHaveBeenCalled();
 });
 it('terminates the current authoritative session pointer',async()=>{
  const {service,refresh,sessions}=fixture();
  await service.terminateSession('session-a','User logout');
  expect(sessions.findOneAndUpdate).toHaveBeenCalledWith({sessionId:'session-a'},{$set:expect.objectContaining({isActive:false})},{new:true});
  expect(refresh.updateOne).toHaveBeenCalledWith({_id:'new-id'},expect.objectContaining({isRevoked:true}));
 });
});
