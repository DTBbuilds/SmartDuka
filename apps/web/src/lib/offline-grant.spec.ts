import { verifyOfflineGrant, OFFLINE_GRANT_MAX_AGE_MS, type OfflineGrant } from './offline-grant';

describe('offline grant signature and scope foundation',()=>{
  const now=1700000000000;
  const scope={shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:'credential_1',credentialKeyDigest:'d'.repeat(64),catalogueDigest:'b'.repeat(64)};
  const grant:OfflineGrant={...scope,version:1,audience:'smartduka-offline-pos',role:'admin',purpose:'cash-only',issuedAt:now,expiresAt:now+OFFLINE_GRANT_MAX_AGE_MS};
  let keys:CryptoKeyPair;
  beforeAll(async()=>{keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']) as CryptoKeyPair;});
  async function sign(value:unknown,key=keys.privateKey){
    const encoded=Buffer.from(JSON.stringify(value)).toString('base64url');
    const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,new TextEncoder().encode(encoded));
    return encoded+'.'+Buffer.from(signature).toString('base64url');
  }
  it('accepts a signed exact scope within its limited lifetime',async()=>{
    expect(await verifyOfflineGrant(await sign(grant),keys.publicKey,scope,now)).toEqual(grant);
  });
  it('rejects tampering and an untrusted signer',async()=>{
    const valid=await sign(grant);
    const altered=Buffer.from(JSON.stringify({...grant,userId:'other'})).toString('base64url')+'.'+valid.split('.')[1];
    expect(await verifyOfflineGrant(altered,keys.publicKey,{...scope,userId:'other'},now)).toBeNull();
    const other=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']) as CryptoKeyPair;
    expect(await verifyOfflineGrant(await sign(grant,other.privateKey),keys.publicKey,scope,now)).toBeNull();
  });
  it('rejects wrong shop, branch, session, device, credential or catalogue digest',async()=>{
    const valid=await sign(grant);
    for(const altered of [{shopId:'other'},{branchId:'other'},{sessionId:'other'},{deviceId:'c'.repeat(32)},{credentialId:'other'},{credentialKeyDigest:'e'.repeat(64)},{catalogueDigest:'c'.repeat(64)}]){
      expect(await verifyOfflineGrant(valid,keys.publicKey,{...scope,...altered},now)).toBeNull();
    }
  });
  it('rejects expiry, future issuance, oversized lifetime and other authorities',async()=>{
    expect(await verifyOfflineGrant(await sign(grant),keys.publicKey,scope,grant.expiresAt)).toBeNull();
    for(const altered of [{issuedAt:now+1},{expiresAt:grant.expiresAt+1},{role:'cashier'},{purpose:'online'},{audience:'api'}]){
      expect(await verifyOfflineGrant(await sign({...grant,...altered}),keys.publicKey,scope,now)).toBeNull();
    }
    expect(await verifyOfflineGrant('malformed',keys.publicKey,scope,now)).toBeNull();
  });
});
