import { sealOfflineWorkspace, openOfflineWorkspace } from './offline-workspace-seal';
import type { OfflineGrant } from './offline-grant';
describe('sealed offline workspace storage',()=>{
  const now=1700000000000;
  const catalogue=new TextEncoder().encode('{"products":[{"name":"Rice"}]}').buffer;
  let issuer:CryptoKeyPair,grant:OfflineGrant,envelope:string;
  const prfOutput=new Uint8Array(32).fill(7).buffer;
  async function sign(value:OfflineGrant){
    const payload=Buffer.from(JSON.stringify(value)).toString('base64url');
    const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},issuer.privateKey,new TextEncoder().encode(payload));
    return payload+'.'+Buffer.from(signature).toString('base64url');
  }
  beforeAll(async()=>{
    issuer=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']) as CryptoKeyPair;
    grant={version:1,audience:'smartduka-offline-pos',role:'admin',purpose:'cash-only',shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:'Y3JlZGVudGlhbA',credentialKeyDigest:'d'.repeat(64),catalogueDigest:Buffer.from(await crypto.subtle.digest('SHA-256',catalogue)).toString('hex'),issuedAt:now,expiresAt:now+900000};
    envelope=await sign(grant);
  });
  const context=()=>({envelope,pinnedGrantKey:issuer.publicKey,expected:grant,prfOutput,now});
  it('seals catalogue with unique IVs and opens only the authenticated bytes',async()=>{
    const a=(await sealOfflineWorkspace(context(),catalogue))!;
    const b=(await sealOfflineWorkspace(context(),catalogue))!;
    expect(Buffer.from(a.iv).toString('hex')).not.toBe(Buffer.from(b.iv).toString('hex'));
    expect(Buffer.from(a.ciphertext).toString('hex')).not.toBe(Buffer.from(catalogue).toString('hex'));
    const opened=await openOfflineWorkspace(context(),a);
    expect(opened).not.toBeNull();
    expect(Buffer.from(opened!).toString('hex')).toBe(Buffer.from(catalogue).toString('hex'));
  });
  it('rejects wrong key material, ciphertext modification and wrong tenant',async()=>{
    const sealed=(await sealOfflineWorkspace(context(),catalogue))!;
    expect(await openOfflineWorkspace({...context(),prfOutput:new Uint8Array(32).fill(8).buffer},sealed)).toBeNull();
    expect(await openOfflineWorkspace({...context(),expected:{...grant,shopId:'other'}},sealed)).toBeNull();
    const modified=new Uint8Array(sealed.ciphertext.slice(0));modified[0]^=1;
    expect(await openOfflineWorkspace(context(),{...sealed,ciphertext:modified.buffer})).toBeNull();
  });
  it('rejects expired and replaced envelopes and catalogue digest mismatch',async()=>{
    const sealed=(await sealOfflineWorkspace(context(),catalogue))!;
    expect(await openOfflineWorkspace({...context(),now:grant.expiresAt},sealed)).toBeNull();
    const replacement=await sign({...grant,expiresAt:grant.expiresAt-1000});
    expect(await openOfflineWorkspace({...context(),envelope:replacement},sealed)).toBeNull();
    expect(await sealOfflineWorkspace(context(),new TextEncoder().encode('modified catalogue').buffer)).toBeNull();
    expect(await sealOfflineWorkspace({...context(),prfOutput:new ArrayBuffer(0)},catalogue)).toBeNull();
  });
});
