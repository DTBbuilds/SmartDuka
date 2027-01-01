import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Internal challenge ledger. No bearer tokens, passwords or private keys.
@Schema({timestamps:true,collection:'offline_device_challenges'})
export class OfflineDeviceChallenge {
  @Prop({required:true,unique:true}) challengeHash:string;
  @Prop({required:true}) shopId:string;
  @Prop({required:true}) userId:string;
  @Prop({required:true}) branchId:string;
  @Prop({required:true}) sessionId:string;
  @Prop({required:true}) deviceId:string;
  @Prop({required:true}) credentialId:string;
  @Prop({required:true}) credentialKeyDigest:string;
  @Prop({required:true,enum:['grant_assertion']}) purpose:'grant_assertion';
  @Prop({required:true}) expiresAt:Date;
  @Prop({required:true,default:false}) consumed:boolean;
  @Prop() consumedAt?:Date;
}
export type OfflineDeviceChallengeDocument=OfflineDeviceChallenge & Document;
export const OfflineDeviceChallengeSchema=SchemaFactory.createForClass(OfflineDeviceChallenge);
OfflineDeviceChallengeSchema.index({expiresAt:1},{expireAfterSeconds:0});
