import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { OfflineDeviceChallenge, OfflineDeviceChallengeDocument } from '../schemas/offline-device-challenge.schema';

const CHALLENGE_MS=60_000;
const RP_ID='www.smartduka.org';
const ORIGIN='https://www.smartduka.org';
const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const canonical=(s:unknown,n:number):s is string=>typeof s==='string'&&s.length>0&&s.length<=n&&/^[A-Za-z0-9_-]+$/.test(s)&&Buffer.from(s,'base64url').toString('base64url')===s;
export type OfflineChallengeScope={
  shopId:string;userId:string;branchId:string;sessionId:string;deviceId:string;credentialId:string;credentialKeyDigest:string;
};
export type OfflineServerAssertion={credentialId:string;clientDataJSON:string;authenticatorData:string;signature:string};
const id=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=128;
function validScope(s:OfflineChallengeScope):boolean{
  return !!s&&id(s.shopId)&&id(s.userId)&&id(s.branchId)&&id(s.sessionId)&&
    /^[a-f0-9]{32}$/.test(s.deviceId)&&canonical(s.credentialId,1024)&&/^[a-f0-9]{64}$/.test(s.credentialKeyDigest);
}
function scopeQuery(s:OfflineChallengeScope){
  return {shopId:s.shopId,userId:s.userId,branchId:s.branchId,sessionId:s.sessionId,deviceId:s.deviceId,credentialId:s.credentialId,credentialKeyDigest:s.credentialKeyDigest};
}
function decode(s:unknown,max:number):Buffer|null{
  if(!canonical(s,Math.ceil(max*4/3)))return null;
  const b=Buffer.from(s,'base64url');return b.length<=max?b:null;
}

// The trusted evidence loader must supply scope and enrolled SPKI from server
// records. This service is intentionally not an endpoint and cannot enrol a
// new credential, authenticate a session, or issue a grant by itself.
@Injectable()
export class OfflineDeviceChallengeService{
  constructor(@InjectModel(OfflineDeviceChallenge.name) private readonly challenges:Model<OfflineDeviceChallengeDocument>){}
  async issue(scope:OfflineChallengeScope,now=Date.now()):Promise<{challenge:string;expiresAt:number}|null>{
    if(!validScope(scope)||!Number.isSafeInteger(now))return null;
    const challenge=randomBytes(32).toString('base64url');
    const expiresAt=now+CHALLENGE_MS;
    await this.challenges.create({...scopeQuery(scope),challengeHash:digest(challenge),purpose:'grant_assertion',expiresAt:new Date(expiresAt),consumed:false});
    return {challenge,expiresAt};
  }
  async consumeAndVerify(scope:OfflineChallengeScope,challenge:string,assertion:OfflineServerAssertion,enrolledSpki:Buffer,clock=Date.now):Promise<{verifiedAt:number}|null>{
    try{
      const now=clock();
      if(!validScope(scope)||!Number.isSafeInteger(now)||!canonical(challenge,43)||Buffer.from(challenge,'base64url').length!==32)return null;
      // Atomic compare-and-set, including expiry and full identity scope.
      // Consume before parsing untrusted assertion data; even a failed
      // assertion cannot reuse this challenge.
      const row=await this.challenges.findOneAndUpdate({...scopeQuery(scope),challengeHash:digest(challenge),purpose:'grant_assertion',consumed:false,expiresAt:{$gt:new Date(now)}},{$set:{consumed:true,consumedAt:new Date(now)}},{new:false}).exec();
      if(!row)return null;
      if(!Buffer.isBuffer(enrolledSpki)||enrolledSpki.length>256||digest(enrolledSpki)!==scope.credentialKeyDigest||assertion?.credentialId!==scope.credentialId)return null;
      const client=decode(assertion.clientDataJSON,4096),auth=decode(assertion.authenticatorData,37),signature=decode(assertion.signature,72);
      if(!client||!auth||auth.length!==37||!signature||signature.length<8)return null;
      const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(client));
      if(data.type!=='webauthn.get'||data.origin!==ORIGIN||data.challenge!==challenge||
        (data.crossOrigin!==undefined&&data.crossOrigin!==false)||(data.topOrigin!==undefined&&data.topOrigin!==ORIGIN))return null;
      // User presence + verification only, no backup eligibility/state or extensions.
      if(auth[32]!==0x05||auth.subarray(0,32).toString('hex')!==digest(RP_ID))return null;
      const key=createPublicKey({key:enrolledSpki,format:'der',type:'spki'});
      if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null;
      const signed=Buffer.concat([auth,createHash('sha256').update(client).digest()]);
      if(!verify('sha256',signed,key,signature))return null;
      const finished=clock();
      if(!Number.isSafeInteger(finished)||finished<now||finished>=row.expiresAt.getTime())return null;
      return {verifiedAt:finished};
    }catch{return null;}
  }
}
