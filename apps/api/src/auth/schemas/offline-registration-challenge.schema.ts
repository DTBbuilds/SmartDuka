import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Separate purpose from grant assertions; credential identity is unknown
// until registration verification succeeds.
@Schema({timestamps:true,collection:'offline_registration_challenges'})
export class OfflineRegistrationChallenge {
  @Prop({required:true,unique:true}) challengeHash:string;
  @Prop({required:true}) shopId:string;
  @Prop({required:true}) userId:string;
  @Prop({required:true}) branchId:string;
  @Prop({required:true}) sessionId:string;
  @Prop({required:true}) deviceId:string;
  @Prop({required:true}) reauthenticatedAt:Date;
  @Prop({required:true}) expiresAt:Date;
  @Prop({required:true,default:false}) consumed:boolean;
  @Prop() consumedAt?:Date;
}
export type OfflineRegistrationChallengeDocument=OfflineRegistrationChallenge & Document;
export const OfflineRegistrationChallengeSchema=SchemaFactory.createForClass(OfflineRegistrationChallenge);
OfflineRegistrationChallengeSchema.index({expiresAt:1},{expireAfterSeconds:0});
