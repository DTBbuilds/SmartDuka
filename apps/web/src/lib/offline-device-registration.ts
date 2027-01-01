// Browser registration ceremony adapter. The challenge, account handle and
// exclusions MUST originate from a freshly reauthenticated server endpoint.
// The returned evidence is untrusted until a server WebAuthn registration
// verifier validates the attestation object, RP, origin, challenge and policy.
const RP_ID='www.smartduka.org';
const ORIGIN='https://www.smartduka.org';
const decode=(s:unknown,max:number):Uint8Array<ArrayBuffer>|null=>{
  try{
    if(typeof s!=='string'||!s.length||s.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(s))return null;
    const a=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    return a.length<=max&&encode(a)===s?a:null;
  }catch{return null;}
};
const encode=(b:Uint8Array)=>{let s='';for(const v of b)s+=String.fromCharCode(v);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
export type RegistrationOffer={challenge:string;userHandle:string;expiresAt:number;excludedCredentials:string[]};
export function offlineRegistrationOptions(offer:RegistrationOffer,now=Date.now()):PublicKeyCredentialCreationOptions|null{
  try{
    const challenge=decode(offer.challenge,32),userHandle=decode(offer.userHandle,64);
    if(!challenge||challenge.length!==32||!userHandle||!Number.isSafeInteger(now)||
      !Number.isSafeInteger(offer.expiresAt)||offer.expiresAt<=now||offer.expiresAt-now>60000||
      !Array.isArray(offer.excludedCredentials)||offer.excludedCredentials.length>64)return null;
    const excluded=offer.excludedCredentials.map(id=>decode(id,768));
    if(excluded.some(id=>!id))return null;
    return {challenge,rp:{id:RP_ID,name:'SmartDuka'},user:{id:userHandle,name:'SmartDuka offline register',displayName:'SmartDuka offline register'},
      pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:offer.expiresAt-now,attestation:'direct',
      authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'},
      excludeCredentials:excluded.map(id=>({type:'public-key',id:id!})),
      extensions:{prf:{}} as AuthenticationExtensionsClientInputs};
  }catch{return null;}
}
export async function collectOfflineRegistration(offer:RegistrationOffer){
  if(typeof window==='undefined'||!window.isSecureContext||window.location.origin!==ORIGIN||window.top!==window||
     typeof PublicKeyCredential==='undefined'||!navigator.credentials)return null;
  const options=offlineRegistrationOptions(offer);
  if(!options)return null;
  try{
    const result=await navigator.credentials.create({publicKey:options});
    if(!(result instanceof PublicKeyCredential)||!(result.response instanceof AuthenticatorAttestationResponse)||
      result.type!=='public-key'||result.authenticatorAttachment!=='platform'||Date.now()>=offer.expiresAt)return null;
    const response=result.response;
    if(result.rawId.byteLength===0||result.rawId.byteLength>768||response.clientDataJSON.byteLength>4096||
      response.attestationObject.byteLength===0||response.attestationObject.byteLength>65536)return null;
    const extensions=result.getClientExtensionResults() as {prf?:{enabled?:boolean}};
    // A client extension result is only a compatibility hint, never a server
    // registration proof. Do not send PRF output or store credential secrets.
    if(extensions.prf?.enabled!==true)return null;
    return {credentialId:encode(new Uint8Array(result.rawId)),clientDataJSON:encode(new Uint8Array(response.clientDataJSON)),
      attestationObject:encode(new Uint8Array(response.attestationObject)),prfSupported:true};
  }catch{return null;}
}
