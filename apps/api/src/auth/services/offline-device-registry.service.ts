import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createPublicKey } from 'node:crypto';
import { OfflineDeviceCredential, OfflineDeviceCredentialDocument } from '../schemas/offline-device-credential.schema';
import { OfflineDeviceChallengeService, OfflineChallengeScope, OfflineServerAssertion } from './offline-device-challenge.service';

type DeviceScope = Omit<OfflineChallengeScope,'credentialKeyDigest'>;
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128;
const valid=(s:DeviceScope)=>!!s&&id(s.shopId)&&id(s.userId)&&id(s.branchId)&&id(s.sessionId)&&
  /^[a-f0-9]{32}$/.test(s.deviceId)&&typeof s.credentialId==='string'&&/^[A-Za-z0-9_-]{1,1024}$/.test(s.credentialId)&&
  Buffer.from(s.credentialId,'base64url').toString('base64url')===s.credentialId;
const query=(s:DeviceScope)=>({shopId:s.shopId,userId:s.userId,branchId:s.branchId,deviceId:s.deviceId,credentialId:s.credentialId});

// Internal only. The caller must authenticate the owner, current session,
// branch, shop and reauthentication before invoking this service.
// No registration endpoint or generic public-key write method is exposed.
@Injectable()
export class OfflineDeviceRegistryService {
  constructor(
    @InjectModel(OfflineDeviceCredential.name) private readonly credentials:Model<OfflineDeviceCredentialDocument>,
    private readonly challenges:OfflineDeviceChallengeService,
  ){}

  private async lookup(scope:DeviceScope,now:number){
    if(!valid(scope)||!Number.isSafeInteger(now))return null;
    const row=await this.credentials.findOne({...query(scope),active:true,algorithm:'ES256',backupEligible:false,revokedAt:{$exists:false},enrolledAt:{$lte:new Date(now)}}).exec();
    if(!row||!Buffer.isBuffer(row.publicKeySpki)||row.publicKeySpki.length>256)return null;
    const spki=Buffer.from(row.publicKeySpki);
    const digest=createHash('sha256').update(spki).digest('hex');
    if(digest!==row.credentialKeyDigest)return null;
    const key=createPublicKey({key:spki,format:'der',type:'spki'});
    if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null;
    return {spki,digest};
  }

  async prepareAssertion(scope:DeviceScope,now=Date.now()){
    try{
      const record=await this.lookup(scope,now);
      if(!record)return null;
      return await this.challenges.issue({...scope,credentialKeyDigest:record.digest},now);
    }catch{return null;}
  }

  async verifyAssertion(scope:DeviceScope,challenge:string,assertion:OfflineServerAssertion,clock=Date.now){
    try{
      const now=clock();
      const record=await this.lookup(scope,now);
      if(!record)return null;
      const proof=await this.challenges.consumeAndVerify({...scope,credentialKeyDigest:record.digest},challenge,assertion,record.spki,clock);
      if(!proof)return null;
      // Re-read after proof consumption to reject a concurrent revocation.
      const latest=await this.lookup(scope,clock());
      if(!latest||latest.digest!==record.digest)return null;
      return {verifiedAt:proof.verifiedAt,publicKeySpki:latest.spki,credentialKeyDigest:latest.digest};
    }catch{return null;}
  }

  async revoke(scope:DeviceScope,now=Date.now()):Promise<boolean>{
    if(!valid(scope)||!Number.isSafeInteger(now))return false;
    const result=await this.credentials.updateOne({...query(scope),active:true,revokedAt:{$exists:false}},
      {$set:{active:false,revokedAt:new Date(now)}}).exec();
    return result.modifiedCount===1;
  }
}
