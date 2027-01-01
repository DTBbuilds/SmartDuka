import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createPublicKey, randomBytes } from 'node:crypto';
import { OfflineRegistrationChallenge, OfflineRegistrationChallengeDocument } from '../schemas/offline-registration-challenge.schema';
import { OfflineDeviceCredential, OfflineDeviceCredentialDocument } from '../schemas/offline-device-credential.schema';

const ORIGIN='https://www.smartduka.org';
const RP_ID='www.smartduka.org';
const TTL=60_000;
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128;
const canonical=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v)&&Buffer.from(v,'base64url').toString('base64url')===v;
export type RegistrationScope={shopId:string;userId:string;branchId:string;sessionId:string;deviceId:string};
export type RegistrationEvidence={credentialId:string;clientDataJSON:string;attestationObject:string;prfSupported:boolean};
// Internal authority from a fresh owner reauthentication and authoritative
// session/shop/branch lookup, never a request DTO. The loader must fail closed.
export type RegistrationAuthority={scope:RegistrationScope;reauthenticatedAt:number;eligible:boolean;consented:boolean};
export type RegistrationVerification={
  credentialId:string;publicKeySpki:Buffer;algorithm:'ES256';userVerified:boolean;
  backupEligible:boolean;trustedPlatformAttestation:boolean;
};
// Adapter contract for an independently reviewed WebAuthn library plus
// approved attestation trust policy. No implementation is configured yet.
export type RegistrationVerifier=(input:{
  evidence:RegistrationEvidence;challenge:string;expectedOrigin:string;expectedRpId:string;
})=>Promise<RegistrationVerification|null>;
type ReloadAuthority=()=>Promise<RegistrationAuthority|null>;
const scopeQuery=(s:RegistrationScope)=>({shopId:s.shopId,userId:s.userId,branchId:s.branchId,sessionId:s.sessionId,deviceId:s.deviceId});
const validScope=(s:RegistrationScope)=>!!s&&id(s.shopId)&&id(s.userId)&&id(s.branchId)&&id(s.sessionId)&&/^[a-f0-9]{32}$/.test(s.deviceId);
function fresh(a:RegistrationAuthority|null,now:number):a is RegistrationAuthority{
  return !!a&&validScope(a.scope)&&a.eligible===true&&a.consented===true&&Number.isSafeInteger(now)&&
    Number.isSafeInteger(a.reauthenticatedAt)&&a.reauthenticatedAt<=now&&a.reauthenticatedAt>now-TTL;
}
function same(a:RegistrationScope,b:RegistrationScope){
  return Object.keys(scopeQuery(a)).every(k=>a[k as keyof RegistrationScope]===b[k as keyof RegistrationScope]);
}
@Injectable()
export class OfflineDeviceRegistrationService{
  constructor(
    @InjectModel(OfflineRegistrationChallenge.name) private readonly challenges:Model<OfflineRegistrationChallengeDocument>,
    @InjectModel(OfflineDeviceCredential.name) private readonly credentials:Model<OfflineDeviceCredentialDocument>,
  ){}
  async prepare(load:ReloadAuthority,verifier:RegistrationVerifier|undefined,clock=Date.now){
    try{
      if(!verifier)return null;
      const a=await load(),now=clock();
      if(!fresh(a,now))return null;
      const scope=scopeQuery(a.scope);
      const existing=await this.credentials.find({shopId:scope.shopId,userId:scope.userId}).select('credentialId').limit(65).exec();
      if(existing.length>64)return null;
      const challenge=randomBytes(32).toString('base64url');
      const expiresAt=Math.min(now+TTL,a.reauthenticatedAt+TTL);
      await this.challenges.create({...scope,challengeHash:hash(challenge),reauthenticatedAt:new Date(a.reauthenticatedAt),expiresAt:new Date(expiresAt),consumed:false});
      const userHandle=createHash('sha256').update(JSON.stringify(['smartduka-offline-registration-v1',scope.shopId,scope.userId])).digest('base64url');
      return {challenge,userHandle,expiresAt,excludedCredentials:existing.map(x=>x.credentialId)};
    }catch{return null;}
  }
  async complete(load:ReloadAuthority,verifier:RegistrationVerifier|undefined,challenge:string,evidence:RegistrationEvidence,clock=Date.now){
    try{
      if(!verifier||!canonical(challenge,43)||Buffer.from(challenge,'base64url').length!==32)return null;
      const a=await load(),now=clock();
      if(!fresh(a,now))return null;
      const scope=scopeQuery(a.scope);
      const row=await this.challenges.findOneAndUpdate({...scope,challengeHash:hash(challenge),consumed:false,
        reauthenticatedAt:new Date(a.reauthenticatedAt),expiresAt:{$gt:new Date(now)}},{$set:{consumed:true,consumedAt:new Date(now)}},{new:false}).exec();
      if(!row)return null;
      if(!evidence||!canonical(evidence.credentialId,1024)||!canonical(evidence.clientDataJSON,5462)||
        !canonical(evidence.attestationObject,87382)||evidence.prfSupported!==true)return null;
      const clientBytes=Buffer.from(evidence.clientDataJSON,'base64url');
      if(clientBytes.length>4096||Buffer.from(evidence.attestationObject,'base64url').length>65536)return null;
      const client=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(clientBytes));
      if(client.type!=='webauthn.create'||client.origin!==ORIGIN||client.challenge!==challenge||
        (client.crossOrigin!==undefined&&client.crossOrigin!==false)||(client.topOrigin!==undefined&&client.topOrigin!==ORIGIN))return null;
      const verified=await verifier({evidence,challenge,expectedOrigin:ORIGIN,expectedRpId:RP_ID});
      if(!verified||verified.credentialId!==evidence.credentialId||verified.algorithm!=='ES256'||verified.userVerified!==true||
        verified.backupEligible!==false||verified.trustedPlatformAttestation!==true||
        !Buffer.isBuffer(verified.publicKeySpki)||verified.publicKeySpki.length>256)return null;
      const key=createPublicKey({key:verified.publicKeySpki,format:'der',type:'spki'});
      if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null;
      const spki=key.export({format:'der',type:'spki'});
      const latest=await load(),finished=clock();
      if(!fresh(latest,finished)||finished<now||finished>=row.expiresAt.getTime()||
        latest.reauthenticatedAt!==a.reauthenticatedAt||!same(scope,latest.scope))return null;
      // Unique credential ID, no upsert/rebinding of prior or revoked records.
      // No public endpoint invokes this internal service.
      const record=await this.credentials.create({shopId:scope.shopId,userId:scope.userId,branchId:scope.branchId,deviceId:scope.deviceId,
        credentialId:verified.credentialId,publicKeySpki:spki,credentialKeyDigest:hash(spki),
        algorithm:'ES256',backupEligible:false,enrolledAt:new Date(finished),active:true});
      return {credentialId:record.credentialId,credentialKeyDigest:record.credentialKeyDigest};
    }catch{return null;}
  }
}
