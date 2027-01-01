import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Server-owned records only. Registration must verify WebAuthn registration,
// fresh owner reauthentication and explicit consent before writing a record.
@Schema({timestamps:true,collection:'offline_device_credentials'})
export class OfflineDeviceCredential {
  @Prop({required:true,unique:true,immutable:true}) credentialId:string;
  @Prop({required:true,immutable:true}) shopId:string;
  @Prop({required:true,immutable:true}) userId:string;
  @Prop({required:true,immutable:true}) branchId:string;
  @Prop({required:true,immutable:true}) deviceId:string;
  @Prop({required:true,type:Buffer,immutable:true}) publicKeySpki:Buffer;
  @Prop({required:true,immutable:true}) credentialKeyDigest:string;
  @Prop({required:true,immutable:true,enum:['ES256']}) algorithm:'ES256';
  @Prop({required:true,immutable:true}) backupEligible:boolean;
  @Prop({required:true,immutable:true}) enrolledAt:Date;
  @Prop({required:true,default:false}) active:boolean;
  @Prop() revokedAt?:Date;
}
export type OfflineDeviceCredentialDocument=OfflineDeviceCredential & Document;
export const OfflineDeviceCredentialSchema=SchemaFactory.createForClass(OfflineDeviceCredential);
OfflineDeviceCredentialSchema.index({shopId:1,userId:1,branchId:1,deviceId:1,active:1});
