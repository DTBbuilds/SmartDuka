import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createConnection, Connection, Model } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { OfflineDeviceChallenge, OfflineDeviceChallengeDocument, OfflineDeviceChallengeSchema } from '../schemas/offline-device-challenge.schema';
import { OfflineDeviceChallengeService, OfflineChallengeScope } from './offline-device-challenge.service';

describe('offline challenge single-use ledger (disposable MongoDB)',()=>{
  jest.setTimeout(120000);
  let mongo:MongoMemoryServer;
  let connection:Connection;
  let model:Model<OfflineDeviceChallengeDocument>;
  let service:OfflineDeviceChallengeService;
  const device=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki=device.publicKey.export({format:'der',type:'spki'});
  const hash=(data:Buffer|string)=>createHash('sha256').update(data).digest();
  const scope:OfflineChallengeScope={shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:'Y3JlZGVudGlhbA',credentialKeyDigest:hash(spki).toString('hex')};
  beforeAll(async()=>{
    mongo=await MongoMemoryServer.create();
    connection=await createConnection(mongo.getUri('offline-challenge-test')).asPromise();
    model=connection.model<OfflineDeviceChallengeDocument>(OfflineDeviceChallenge.name,OfflineDeviceChallengeSchema);
    await model.init();
    service=new OfflineDeviceChallengeService(model);
  });
  afterAll(async()=>{await connection?.close();await mongo?.stop();});
  function assertion(challenge:string,overrides:Record<string,unknown>={},flags=5,rp='www.smartduka.org',key=device.privateKey){
    const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:'https://www.smartduka.org',challenge,crossOrigin:false,...overrides}));
    const auth=Buffer.alloc(37);hash(rp).copy(auth);auth[32]=flags;
    const signature=sign('sha256',Buffer.concat([auth,hash(client)]),key);
    return {credentialId:scope.credentialId,clientDataJSON:client.toString('base64url'),authenticatorData:auth.toString('base64url'),signature:signature.toString('base64url')};
  }
  it('stores hashed challenge and admits exactly one concurrent assertion',async()=>{
    const issued=(await service.issue(scope))!;
    const row=await model.findOne({challengeHash:hash(issued.challenge).toString('hex')}).orFail();
    expect(JSON.stringify(row.toObject())).not.toContain(issued.challenge);
    const proof=assertion(issued.challenge);
    const results=await Promise.all(Array.from({length:4},()=>service.consumeAndVerify(scope,issued.challenge,proof,spki)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await model.findById(row._id).orFail()).consumed).toBe(true);
  });
  it('does not consume a challenge for a different session, branch, shop or device',async()=>{
    const issued=(await service.issue(scope))!;
    const proof=assertion(issued.challenge);
    for(const altered of [{shopId:'other'},{userId:'other'},{branchId:'other'},{sessionId:'other'},{deviceId:'b'.repeat(32)}]){
      expect(await service.consumeAndVerify({...scope,...altered},issued.challenge,proof,spki)).toBeNull();
    }
    expect(await service.consumeAndVerify(scope,issued.challenge,proof,spki)).not.toBeNull();
  });
  it('consumes invalid assertions and refuses origin, challenge, RP and flag mismatches',async()=>{
    for(const make of [(c:string)=>assertion(c,{origin:'https://other.example'}),(c:string)=>assertion(c,{challenge:'wrong'}),(c:string)=>assertion(c,{crossOrigin:true}),(c:string)=>assertion(c,{},1),(c:string)=>assertion(c,{},13),(c:string)=>assertion(c,{},5,'smartduka.org')]){
      const issued=(await service.issue(scope))!;
      expect(await service.consumeAndVerify(scope,issued.challenge,make(issued.challenge),spki)).toBeNull();
      expect(await service.consumeAndVerify(scope,issued.challenge,assertion(issued.challenge),spki)).toBeNull();
    }
  });
  it('rejects an expired challenge and a substituted enrolled key',async()=>{
    const expired=(await service.issue(scope,Date.now()-61000))!;
    expect(await service.consumeAndVerify(scope,expired.challenge,assertion(expired.challenge),spki)).toBeNull();
    const issued=(await service.issue(scope))!;
    const attacker=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    expect(await service.consumeAndVerify(scope,issued.challenge,assertion(issued.challenge,{},5,'www.smartduka.org',attacker.privateKey),attacker.publicKey.export({format:'der',type:'spki'}))).toBeNull();
    expect(await service.consumeAndVerify(scope,issued.challenge,assertion(issued.challenge),spki)).toBeNull();
  });
  it('rejects an empty or noncanonical scope before issuing a challenge',async()=>{
    expect(await service.issue({...scope,branchId:''})).toBeNull();
    expect(await service.issue({...scope,credentialId:'!'})).toBeNull();
  });
});
