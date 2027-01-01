// Verification foundation only. A valid grant is NOT a login, access token,
// or user-presence proof. Do not expose the offline register until a separate
// device-bound unlock and authenticated provisioning flow are implemented.
export const OFFLINE_GRANT_MAX_AGE_MS = 15 * 60 * 1000;
export type OfflineGrantScope = {
  shopId:string; userId:string; branchId:string; sessionId:string; deviceId:string;
  credentialId:string; credentialKeyDigest:string; catalogueDigest:string;
};
export type OfflineGrant = OfflineGrantScope & {
  version:1; audience:'smartduka-offline-pos'; role:'admin'; purpose:'cash-only';
  issuedAt:number; expiresAt:number;
};
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128;
const base64url=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v);
const decode=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const fields=['shopId','userId','branchId','sessionId','deviceId','credentialId','credentialKeyDigest','catalogueDigest'] as const;
function validScope(s:unknown):s is OfflineGrantScope {
  const g=s as OfflineGrantScope;
  return !!g&&id(g.shopId)&&id(g.userId)&&typeof g.branchId==='string'&&g.branchId.length<=128&&
    id(g.sessionId)&&/^[a-f0-9]{32}$/.test(g.deviceId)&&base64url(g.credentialId,1024)&&
    /^[a-f0-9]{64}$/.test(g.credentialKeyDigest)&&/^[a-f0-9]{64}$/.test(g.catalogueDigest);
}
export async function verifyOfflineGrant(
  envelope:unknown, pinnedVerificationKey:CryptoKey, expected:OfflineGrantScope, now=Date.now()
):Promise<OfflineGrant|null> {
  try {
    if(!validScope(expected)||!Number.isFinite(now)||pinnedVerificationKey.type!=='public'||
      pinnedVerificationKey.algorithm.name!=='ECDSA'||
      (pinnedVerificationKey.algorithm as EcKeyAlgorithm).namedCurve!=='P-256')return null;
    if(typeof envelope!=='string'||envelope.length>8192)return null;
    const parts=envelope.split('.');
    if(parts.length!==2||!base64url(parts[0],7000)||!base64url(parts[1],100))return null;
    const signature=decode(parts[1]);
    if(signature.byteLength!==64)return null;
    const authenticated=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pinnedVerificationKey,
      signature,new TextEncoder().encode(parts[0]));
    if(!authenticated)return null;
    const g=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(parts[0])));
    if(!validScope(g)||fields.some(k=>g[k]!==expected[k]))return null;
    const grant = g as OfflineGrant;
    if(grant.version!==1||grant.audience!=='smartduka-offline-pos'||grant.role!=='admin'||grant.purpose!=='cash-only'||
      !Number.isSafeInteger(grant.issuedAt)||!Number.isSafeInteger(grant.expiresAt)||grant.issuedAt>now||
      grant.expiresAt<=now||grant.expiresAt-grant.issuedAt>OFFLINE_GRANT_MAX_AGE_MS)return null;
    return grant;
  }catch{return null;}
}
