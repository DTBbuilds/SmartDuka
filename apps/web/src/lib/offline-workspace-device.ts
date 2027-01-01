import { prepareOfflineUnlock } from './offline-device-unlock';
import { openOfflineWorkspace, sealOfflineWorkspace, type SealedOfflineWorkspace } from './offline-workspace-seal';
import type { OfflineGrantScope } from './offline-grant';

// Stable, domain-separated PRF evaluation input for this exact credential
// and scope. The authenticator's secret output is never stored or transmitted.
export async function offlineWorkspacePrfInput(s:OfflineGrantScope):Promise<ArrayBuffer>{
  return crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([
    'smartduka-offline-workspace-prf-v1',s.shopId,s.userId,s.branchId,s.sessionId,
    s.deviceId,s.credentialId,s.credentialKeyDigest,
  ])));
}
type DeviceWorkspaceContext={envelope:string;pinnedGrantKey:CryptoKey;expected:OfflineGrantScope;credentialSpki:ArrayBuffer};
type Operation={kind:'seal';catalogue:ArrayBuffer}|{kind:'open';sealed:SealedOfflineWorkspace};
type Result={kind:'seal';sealed:SealedOfflineWorkspace}|{kind:'open';catalogue:ArrayBuffer};
const encode=(v:Uint8Array)=>{let s='';for(const n of v)s+=String.fromCharCode(n);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
// This adapter is intentionally not exposed as a route or register action.
// The strict assertion profile is unchanged: authenticator extensions that
// change the signed data shape are rejected until independently validated.
export async function verifiedOfflineWorkspaceOperation(context:DeviceWorkspaceContext,operation:Operation):Promise<Result|null>{
  if(typeof window==='undefined'||!window.isSecureContext||window.location.origin!=='https://www.smartduka.org'||
    window.top!==window||typeof PublicKeyCredential==='undefined'||!navigator.credentials||document.visibilityState!=='visible')return null;
  let secret:ArrayBuffer|undefined;
  try{
    const expected={...context.expected};
    const envelope=context.envelope;
    const startWall=Date.now(),startMono=performance.now();
    const clock=()=>{
      const wall=Date.now(),elapsed=performance.now()-startMono;
      if(!Number.isFinite(elapsed)||elapsed<0||wall<startWall||Math.abs(wall-startWall-elapsed)>5000)return NaN;
      return wall;
    };
    const pending=await prepareOfflineUnlock({...context,expected,envelope,clock});
    if(!pending)return null;
    const salt=await offlineWorkspacePrfInput(expected);
    const options:PublicKeyCredentialRequestOptions={...pending.options,extensions:{prf:{eval:{first:salt}}} as AuthenticationExtensionsClientInputs};
    const credential=await navigator.credentials.get({publicKey:options});
    if(!(credential instanceof PublicKeyCredential)||credential.type!=='public-key'||
      !(credential.response instanceof AuthenticatorAssertionResponse)||credential.rawId.byteLength>768)return null;
    const ext=credential.getClientExtensionResults() as {prf?:{results?:{first?:ArrayBuffer}}};
    secret=ext.prf?.results?.first;
    if(!(secret instanceof ArrayBuffer)||secret.byteLength!==32)return null;
    const proof=await pending.verify({credentialId:encode(new Uint8Array(credential.rawId)),clientDataJSON:credential.response.clientDataJSON,
      authenticatorData:credential.response.authenticatorData,signature:credential.response.signature});
    if(!proof||document.visibilityState!=='visible')return null;
    const now=clock();
    if(!Number.isFinite(now)||now>=proof.expiresAt)return null;
    const keyContext={envelope,pinnedGrantKey:context.pinnedGrantKey,expected,prfOutput:secret,now};
    let result:Result|null=null;
    if(operation.kind==='seal'){
      const sealed=await sealOfflineWorkspace(keyContext,operation.catalogue);
      if(sealed)result={kind:'seal',sealed};
    }else{
      const catalogue=await openOfflineWorkspace(keyContext,operation.sealed);
      if(catalogue)result={kind:'open',catalogue};
    }
    const finished=clock();
    if(!Number.isFinite(finished)||finished<now||finished>=proof.expiresAt||document.visibilityState!=='visible'){
      if(result?.kind==='open')new Uint8Array(result.catalogue).fill(0);
      return null;
    }
    return result;
  }catch{return null;}
  finally{if(secret instanceof ArrayBuffer)new Uint8Array(secret).fill(0);}
}
