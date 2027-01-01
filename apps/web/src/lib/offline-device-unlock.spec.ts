import { prepareOfflineUnlock, es256DerToRaw, type OfflineAssertion } from './offline-device-unlock';
import type { OfflineGrant } from './offline-grant';

describe('restricted offline device unlock',()=>{
  const now=1700000000000;
  const encoder=new TextEncoder();
  const hex=(a:ArrayBuffer)=>Buffer.from(a).toString('hex');
  let issuer:CryptoKeyPair,device:CryptoKeyPair,spki:ArrayBuffer,grant:OfflineGrant;
  let envelope:string;
  beforeAll(async()=>{
    issuer=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']) as CryptoKeyPair;
    device=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']) as CryptoKeyPair;
    spki=await crypto.subtle.exportKey('spki',device.publicKey);
    grant={version:1,audience:'smartduka-offline-pos',role:'admin',purpose:'cash-only',shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:'Y3JlZGVudGlhbA',credentialKeyDigest:hex(await crypto.subtle.digest('SHA-256',spki)),catalogueDigest:'b'.repeat(64),issuedAt:now,expiresAt:now+900000};
    const payload=Buffer.from(JSON.stringify(grant)).toString('base64url');
    envelope=payload+'.'+Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},issuer.privateKey,encoder.encode(payload))).toString('base64url');
  });
  function der(raw:ArrayBuffer):ArrayBuffer {
    const bytes=new Uint8Array(raw);
    const parts=[bytes.slice(0,32),bytes.slice(32)].map(p=>{
      let offset=0;while(offset<p.length-1&&p[offset]===0)offset++;
      const v=Array.from(p.slice(offset));if(v[0]&128)v.unshift(0);
      return [2,v.length,...v];
    }).flat();
    return Uint8Array.from([48,parts.length,...parts]).buffer;
  }
  const prepare=(clock=()=>now)=>prepareOfflineUnlock({envelope,pinnedGrantKey:issuer.publicKey,expected:grant,credentialSpki:spki,clock});
  async function assertion(challenge:BufferSource,overrides:Record<string,unknown>={},flags=5,rpId='www.smartduka.org',key=device.privateKey):Promise<OfflineAssertion>{
    const client=encoder.encode(JSON.stringify({type:'webauthn.get',origin:'https://www.smartduka.org',challenge:Buffer.from(challenge as Uint8Array).toString('base64url'),crossOrigin:false,...overrides}));
    const auth=new Uint8Array(37);
    auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(rpId))));
    auth[32]=flags;
    const message=new Uint8Array(69);message.set(auth);message.set(new Uint8Array(await crypto.subtle.digest('SHA-256',client)),37);
    return {credentialId:grant.credentialId,clientDataJSON:client.buffer,authenticatorData:auth.buffer,signature:der(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,message))};
  }
  it('requires verified device presence and consumes a successful challenge',async()=>{
    const p=(await prepare())!;
    expect(p.options.userVerification).toBe('required');
    const response=await assertion(p.options.challenge);
    expect(await p.verify(response)).toEqual(grant);
    expect(await p.verify(response)).toBeNull();
  });
  it('rejects a stale challenge, different site, cross-origin context and absent user verification',async()=>{
    for(const change of [{challenge:'different'},{origin:'https://other.example'},{crossOrigin:true},{topOrigin:'https://other.example'}]){
      const p=(await prepare())!;
      expect(await p.verify(await assertion(p.options.challenge,change))).toBeNull();
      expect(await p.verify(await assertion(p.options.challenge))).toBeNull();
    }
    for(const flags of [1,4,13,21]){
      const p=(await prepare())!;
      expect(await p.verify(await assertion(p.options.challenge,{},flags))).toBeNull();
    }
  });
  it('rejects wrong RP and key substitution',async()=>{
    const p=(await prepare())!;
    expect(await p.verify(await assertion(p.options.challenge,{},5,'smartduka.org'))).toBeNull();
    const other=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']) as CryptoKeyPair;
    const otherSpki=await crypto.subtle.exportKey('spki',other.publicKey);
    expect(await prepareOfflineUnlock({envelope,pinnedGrantKey:issuer.publicKey,expected:grant,credentialSpki:otherSpki,clock:()=>now})).toBeNull();
    const p2=(await prepare())!;
    expect(await p2.verify(await assertion(p2.options.challenge,{},5,'www.smartduka.org',other.privateKey))).toBeNull();
  });
  it('rejects expired challenges and observed clock rollback',async()=>{
    let time=now;
    const p=(await prepare(()=>time))!;
    time=now+60000;
    expect(await p.verify(await assertion(p.options.challenge))).toBeNull();
    time=now;
    const p2=(await prepare(()=>time))!;
    time=now-1;
    expect(await p2.verify(await assertion(p2.options.challenge))).toBeNull();
  });
  it('rejects malformed DER',()=>{
    expect(es256DerToRaw(Uint8Array.from([48,6,2,1,0,2,1,1]).buffer)).toBeNull();
    expect(es256DerToRaw(Uint8Array.from([48,6,2,1,128,2,1,1]).buffer)).toBeNull();
    expect(es256DerToRaw(Uint8Array.from([48,7,2,2,0,1,2,1,1]).buffer)).toBeNull();
  });
});
