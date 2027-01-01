import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';

const WINDOW_MS = 15 * 60 * 1000;
const FRESH_PROOF_MS = 60 * 1000;
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;

// INTERNAL server evidence only. Never construct this record from a request DTO.
// The future enrolment service must consume its verified challenge atomically,
// then load the authoritative account, shop, session, credential and catalogue.
export type OfflineIssuanceEvidence = {
  user: { id:string; shopId:string; role:string; status:string; emailVerified:boolean; branchId:string };
  shop: { id:string; ownerId:string; status:string; deleted:boolean; flagged:boolean };
  session: { id:string; userId:string; shopId:string; deviceId:string; active:boolean; locked:boolean; expiresAt:number };
  credential: { id:string; userId:string; shopId:string; deviceId:string; publicKeySpki:Buffer; active:boolean; verifiedAt:number; backupEligible:boolean; userVerified:boolean };
  catalogue: { shopId:string; branchId:string; serialized:Buffer; generatedAt:number; expiresAt:number };
  reauthenticatedAt:number;
};

export function issueOfflineGrant(evidence:OfflineIssuanceEvidence, config:{
  enabled:boolean; privateKeyPem:string; pinnedPublicKeyDigest:string;
}, now=Date.now()):string|null {
  try {
    if(config.enabled!==true||!Number.isSafeInteger(now))return null;
    const {user,shop,session,credential,catalogue,reauthenticatedAt}=evidence;
    const fresh=(time:number)=>Number.isSafeInteger(time)&&time<=now&&time>now-FRESH_PROOF_MS;
    if(!id(user.id)||!id(shop.id)||!id(session.id)||typeof user.branchId!=='string'||user.branchId.length>128||
       user.role!=='admin'||user.status!=='active'||user.emailVerified!==true||
       user.shopId!==shop.id||shop.ownerId!==user.id||shop.status!=='active'||shop.deleted!==false||shop.flagged!==false||
       session.userId!==user.id||session.shopId!==shop.id||session.active!==true||session.locked!==false||
       !/^[a-f0-9]{32}$/.test(session.deviceId)||!Number.isSafeInteger(session.expiresAt)||
       credential.userId!==user.id||credential.shopId!==shop.id||credential.deviceId!==session.deviceId||
       credential.active!==true||credential.userVerified!==true||credential.backupEligible!==false||
       typeof credential.id!=='string'||!/^[A-Za-z0-9_-]{1,1024}$/.test(credential.id)||
       Buffer.from(credential.id,'base64url').toString('base64url')!==credential.id||
       !fresh(credential.verifiedAt)||!fresh(reauthenticatedAt)||
       catalogue.shopId!==shop.id||catalogue.branchId!==user.branchId||
       !fresh(catalogue.generatedAt)||!Number.isSafeInteger(catalogue.expiresAt)||
       !Buffer.isBuffer(catalogue.serialized)||!catalogue.serialized.length||catalogue.serialized.length>8*1024*1024||
       !Buffer.isBuffer(credential.publicKeySpki)||credential.publicKeySpki.length>256)return null;
    const expiresAt=Math.min(now+WINDOW_MS,session.expiresAt,catalogue.expiresAt);
    if(expiresAt<=now)return null;
    const privateKey=createPrivateKey(config.privateKeyPem);
    const deviceKey=createPublicKey({key:credential.publicKeySpki,format:'der',type:'spki'});
    if(privateKey.asymmetricKeyType!=='ec'||privateKey.asymmetricKeyDetails?.namedCurve!=='prime256v1'||
       deviceKey.asymmetricKeyType!=='ec'||deviceKey.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null;
    const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
    const issuerPublic=createPublicKey(privateKey).export({format:'der',type:'spki'});
    if(digest(issuerPublic)!==config.pinnedPublicKeyDigest)return null;
    const grant={
      version:1,audience:'smartduka-offline-pos',role:'admin',purpose:'cash-only',
      shopId:shop.id,userId:user.id,branchId:user.branchId,sessionId:session.id,deviceId:session.deviceId,
      credentialId:credential.id,credentialKeyDigest:digest(credential.publicKeySpki),
      catalogueDigest:digest(catalogue.serialized),issuedAt:now,expiresAt,
    };
    const payload=Buffer.from(JSON.stringify(grant),'utf8').toString('base64url');
    const signature=sign('sha256',Buffer.from(payload,'ascii'),{key:privateKey,dsaEncoding:'ieee-p1363'});
    return payload+'.'+signature.toString('base64url');
  }catch{return null;}
}
