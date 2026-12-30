import { generateKeyPairSync } from 'node:crypto';
import { Connection, createConnection, Model } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { OfflineRegistrationChallenge, OfflineRegistrationChallengeDocument, OfflineRegistrationChallengeSchema } from '../schemas/offline-registration-challenge.schema';
import { OfflineDeviceCredential, OfflineDeviceCredentialDocument, OfflineDeviceCredentialSchema } from '../schemas/offline-device-credential.schema';
import { OfflineDeviceRegistrationService, RegistrationAuthority, RegistrationVerifier } from './offline-device-registration.service';

describe('offline registration orchestration (disposable MongoDB; mock attestation adapter)',()=>{
  jest.setTimeout(120000);
  let mongo:MongoMemoryServer,connection:Connection;
  let challenges:Model<OfflineRegistrationChallengeDocument>,credentials:Model<OfflineDeviceCredentialDocument>,service:OfflineDeviceRegistrationService;
  let authority:RegistrationAuthority;
  const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'});
  const credentialId=Buffer.from('fixture-device').toString('base64url');
  const load=async()=>authority;
  const verifier:RegistrationVerifier=async()=>({credentialId,publicKeySpki:key,algorithm:'ES256',userVerified:true,backupEligible:false,trustedPlatformAttestation:true});
  function evidence(challenge:string,extra:Record<string,unknown>={}){
    return {credentialId,clientDataJSON:Buffer.from(JSON.stringify({type:'webauthn.create',origin:'https://www.smartduka.org',challenge,...extra})).toString('base64url'),attestationObject:Buffer.from('synthetic adapter fixture').toString('base64url'),prfSupported:true};
  }
  beforeAll(async()=>{
    mongo=await MongoMemoryServer.create();
    connection=await createConnection(mongo.getUri('offline-registration-test')).asPromise();
    challenges=connection.model<OfflineRegistrationChallengeDocument>(OfflineRegistrationChallenge.name,OfflineRegistrationChallengeSchema);
    credentials=connection.model<OfflineDeviceCredentialDocument>(OfflineDeviceCredential.name,OfflineDeviceCredentialSchema);
    await Promise.all([challenges.init(),credentials.init()]);
    service=new OfflineDeviceRegistrationService(challenges,credentials);
  });
  beforeEach(async()=>{
    await Promise.all([challenges.deleteMany({}),credentials.deleteMany({})]);
    authority={scope:{shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32)},reauthenticatedAt:Date.now(),eligible:true,consented:true};
  });
  afterAll(async()=>{await connection?.close();await mongo?.stop();});
  it('fails closed without a verifier, owner eligibility or consent',async()=>{
    expect(await service.prepare(load,undefined)).toBeNull();
    expect(await service.prepare(async()=>({...authority,eligible:false}),verifier)).toBeNull();
    expect(await service.prepare(async()=>({...authority,consented:false}),verifier)).toBeNull();
    expect(await service.prepare(async()=>({...authority,reauthenticatedAt:Date.now()-60000}),verifier)).toBeNull();
  });
  it('creates exactly one credential across concurrent completion and does not store raw challenge',async()=>{
    const offer=(await service.prepare(load,verifier))!;
    expect(JSON.stringify(await challenges.findOne().lean())).not.toContain(offer.challenge);
    const results=await Promise.all(Array.from({length:4},()=>service.complete(load,verifier,offer.challenge,evidence(offer.challenge))));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await credentials.countDocuments()).toBe(1);
    expect(await credentials.findOne().lean()).toMatchObject({credentialId,shopId:'shop',userId:'owner',branchId:'branch',active:true});
  });
  it('rejects wrong origin, untrusted attestation or missing user verification and consumes each proof',async()=>{
    for(const variant of [
      {proof:(c:string)=>evidence(c,{origin:'https://other.example'}),adapter:verifier},
      {proof:(c:string)=>evidence(c),adapter:async(input:Parameters<RegistrationVerifier>[0])=>{const v=await verifier(input);return v?{...v,trustedPlatformAttestation:false}:null;}},
      {proof:(c:string)=>evidence(c),adapter:async(input:Parameters<RegistrationVerifier>[0])=>{const v=await verifier(input);return v?{...v,userVerified:false}:null;}},
    ]){
      const offer=(await service.prepare(load,verifier))!;
      expect(await service.complete(load,variant.adapter,offer.challenge,variant.proof(offer.challenge))).toBeNull();
      expect(await service.complete(load,verifier,offer.challenge,evidence(offer.challenge))).toBeNull();
    }
    expect(await credentials.countDocuments()).toBe(0);
  });
  it('rejects cross-scope completion and rechecks authority after verifier returns',async()=>{
    const offer=(await service.prepare(load,verifier))!;
    expect(await service.complete(async()=>({...authority,scope:{...authority.scope,shopId:'other'}}),verifier,offer.challenge,evidence(offer.challenge))).toBeNull();
    const revoked:RegistrationVerifier=async(input)=>{authority={...authority,eligible:false};return verifier(input);};
    expect(await service.complete(load,revoked,offer.challenge,evidence(offer.challenge))).toBeNull();
    expect(await credentials.countDocuments()).toBe(0);
  });
  it('never rebinds a credential ID, including a previously revoked credential',async()=>{
    const offer=(await service.prepare(load,verifier))!;
    expect(await service.complete(load,verifier,offer.challenge,evidence(offer.challenge))).not.toBeNull();
    await credentials.updateOne({credentialId},{$set:{active:false,revokedAt:new Date()}});
    const again=(await service.prepare(load,verifier))!;
    expect(again.excludedCredentials).toContain(credentialId);
    expect(await service.complete(load,verifier,again.challenge,evidence(again.challenge))).toBeNull();
    expect(await credentials.countDocuments({active:true})).toBe(0);
  });
});
