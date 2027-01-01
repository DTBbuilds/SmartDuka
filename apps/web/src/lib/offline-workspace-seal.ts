import { verifyOfflineGrant, type OfflineGrantScope } from './offline-grant';

// Cryptographic storage primitive, not authorization. Invoke only within a
// verified user-presence ceremony. Never persist PRF output or derived keys.
// No local workspace data is exposed by the current app or service worker.
const MAX_BYTES=8*1024*1024;
const bytes=(v:string)=>new TextEncoder().encode(v);
const hex=(v:ArrayBuffer)=>Array.from(new Uint8Array(v),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async(v:BufferSource)=>hex(await crypto.subtle.digest('SHA-256',v));
export type SealedOfflineWorkspace={version:1;iv:Uint8Array<ArrayBuffer>;ciphertext:ArrayBuffer};
type WorkspaceContext={envelope:string;pinnedGrantKey:CryptoKey;expected:OfflineGrantScope;prfOutput:ArrayBuffer;now?:number};
async function prepare(context:WorkspaceContext){
  const grant=await verifyOfflineGrant(context.envelope,context.pinnedGrantKey,context.expected,context.now??Date.now());
  if(!grant||context.prfOutput.byteLength!==32)return null;
  const root=await crypto.subtle.importKey('raw',context.prfOutput,'HKDF',false,['deriveKey']);
  const binding=bytes(JSON.stringify(['smartduka-offline-workspace-v1',grant.shopId,grant.userId,grant.branchId,grant.sessionId,grant.deviceId,grant.credentialId,grant.credentialKeyDigest]));
  const salt=await crypto.subtle.digest('SHA-256',binding);
  const key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt,info:bytes('catalogue-at-rest-v1')},root,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  // Bind ciphertext to exact signed envelope, including its expiry and
  // catalogue digest. Renewing a grant requires a new sealed snapshot.
  return {grant,key,aad:bytes(context.envelope)};
}
export async function sealOfflineWorkspace(context:WorkspaceContext,catalogue:ArrayBuffer):Promise<SealedOfflineWorkspace|null>{
  try{
    if(!catalogue.byteLength||catalogue.byteLength>MAX_BYTES)return null;
    const p=await prepare(context);
    if(!p||await digest(catalogue)!==p.grant.catalogueDigest)return null;
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:p.aad,tagLength:128},p.key,catalogue);
    return {version:1,iv,ciphertext};
  }catch{return null;}
}
export async function openOfflineWorkspace(context:WorkspaceContext,sealed:SealedOfflineWorkspace):Promise<ArrayBuffer|null>{
  try{
    if(sealed?.version!==1||!(sealed.iv instanceof Uint8Array)||sealed.iv.byteLength!==12||
      !(sealed.ciphertext instanceof ArrayBuffer)||sealed.ciphertext.byteLength<=16||sealed.ciphertext.byteLength>MAX_BYTES+16)return null;
    const p=await prepare(context);
    if(!p)return null;
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:sealed.iv,additionalData:p.aad,tagLength:128},p.key,sealed.ciphertext);
    return await digest(plaintext)===p.grant.catalogueDigest?plaintext:null;
  }catch{return null;}
}
