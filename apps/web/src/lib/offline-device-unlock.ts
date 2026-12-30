import { verifyOfflineGrant, type OfflineGrant, type OfflineGrantScope } from './offline-grant';

// Restricted ES256 WebAuthn assertion verifier. No authority is persisted.
// An online enrolment service must validate registration and issue the grant.
// This module is not connected to the register or API authentication.
const ORIGIN = 'https://www.smartduka.org';
const RP_ID = 'www.smartduka.org';
const CHALLENGE_MS = 60000;
const bytes = (s:string) => new TextEncoder().encode(s);
const b64 = (a:Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const hex = (a:ArrayBuffer) => Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,'0')).join('');
export type OfflineAssertion = {
  credentialId:string; clientDataJSON:ArrayBuffer; authenticatorData:ArrayBuffer; signature:ArrayBuffer;
};
// WebAuthn ES256 uses ASN.1 DER, while Web Crypto takes fixed-width r || s.
// Strictly accept only canonical positive P-256 integers.
export function es256DerToRaw(signature:ArrayBuffer):Uint8Array<ArrayBuffer>|null {
  const a=new Uint8Array(signature);
  if(a.length<8||a.length>72||a[0]!==0x30||a[1]!==a.length-2)return null;
  let cursor=2;
  const result=new Uint8Array(64);
  for(let i=0;i<2;i++){
    if(a[cursor++]!==2)return null;
    const n=a[cursor++];
    if(!n||n>33||cursor+n>a.length)return null;
    let value=a.subarray(cursor,cursor+n);cursor+=n;
    if(value[0]&0x80)return null;
    if(n>1&&value[0]===0){if(!(value[1]&0x80))return null;value=value.subarray(1);}
    if(value.length>32||value.every(b=>b===0))return null;
    result.set(value,32*i+32-value.length);
  }
  return cursor===a.length?result:null;
}
export async function prepareOfflineUnlock(input:{
  envelope:string; pinnedGrantKey:CryptoKey; expected:OfflineGrantScope; credentialSpki:ArrayBuffer;
  clock?:()=>number;
}):Promise<{ options:PublicKeyCredentialRequestOptions; verify:(assertion:OfflineAssertion)=>Promise<OfflineGrant|null> }|null>{
  try{
    const clock=input.clock??Date.now;
    const started=clock();
    const expected={...input.expected};
    const grant=await verifyOfflineGrant(input.envelope,input.pinnedGrantKey,expected,started);
    if(!grant||input.credentialSpki.byteLength>256||
      hex(await crypto.subtle.digest('SHA-256',input.credentialSpki))!==grant.credentialKeyDigest)return null;
    const key=await crypto.subtle.importKey('spki',input.credentialSpki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    const credentialId=Uint8Array.from(atob(grant.credentialId.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    if(b64(credentialId)!==grant.credentialId)return null;
    const challenge=crypto.getRandomValues(new Uint8Array(32));
    const expectedChallenge=b64(challenge);
    const rpHash=hex(await crypto.subtle.digest('SHA-256',bytes(RP_ID)));
    let used=false;
    return {
      options:{challenge:challenge.slice(),rpId:RP_ID,allowCredentials:[{type:'public-key',id:credentialId}],userVerification:'required',timeout:CHALLENGE_MS},
      async verify(assertion){
        if(used)return null;
        used=true; // consume before any asynchronous verification, including failure
        try{
          const now=clock();
          if(!Number.isFinite(now)||now<started||now>=started+CHALLENGE_MS||now>=grant.expiresAt||
            assertion.credentialId!==grant.credentialId||assertion.clientDataJSON.byteLength>4096||
            assertion.authenticatorData.byteLength!==37)return null;
          const client=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(assertion.clientDataJSON));
          if(client.type!=='webauthn.get'||client.origin!==ORIGIN||client.challenge!==expectedChallenge||
             (client.crossOrigin!==undefined&&client.crossOrigin!==false)||
             (client.topOrigin!==undefined&&client.topOrigin!==ORIGIN))return null;
          const auth=new Uint8Array(assertion.authenticatorData);
          // UP and UV required; disallow backup eligibility/state, attested data,
          // extensions and reserved flags in this narrow device credential profile.
          if(auth[32]!==0x05||hex(auth.slice(0,32).buffer)!==rpHash)return null;
          const signature=es256DerToRaw(assertion.signature);
          if(!signature)return null;
          const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',assertion.clientDataJSON));
          const signed=new Uint8Array(auth.length+hash.length);signed.set(auth);signed.set(hash,auth.length);
          if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,signed))return null;
          const finished=clock();
          return Number.isFinite(finished)&&finished>=now&&finished<started+CHALLENGE_MS&&finished<grant.expiresAt?grant:null;
        }catch{return null;}
      }
    };
  }catch{return null;}
}
