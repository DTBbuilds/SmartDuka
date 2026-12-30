import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { issueOfflineGrant, type OfflineIssuanceEvidence } from './offline-grant-issuer';

describe('offline grant issuer — internal server evidence boundary',()=>{
  const now=1700000000000;
  const issuer=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const device=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
  const config={enabled:true,privateKeyPem:issuer.privateKey.export({format:'pem',type:'pkcs8'}).toString(),pinnedPublicKeyDigest:digest(issuer.publicKey.export({format:'der',type:'spki'}))};
  function evidence():OfflineIssuanceEvidence{return {
    user:{id:'owner',shopId:'shop',role:'admin',status:'active',emailVerified:true,branchId:'branch'},
    shop:{id:'shop',ownerId:'owner',status:'active',deleted:false,flagged:false},
    session:{id:'session',userId:'owner',shopId:'shop',deviceId:'a'.repeat(32),active:true,locked:false,expiresAt:now+120000},
    credential:{id:'Y3JlZGVudGlhbA',userId:'owner',shopId:'shop',deviceId:'a'.repeat(32),publicKeySpki:device.publicKey.export({format:'der',type:'spki'}),active:true,verifiedAt:now,userVerified:true,backupEligible:false},
    catalogue:{shopId:'shop',branchId:'branch',serialized:Buffer.from('authoritative catalogue bytes'),generatedAt:now,expiresAt:now+600000},
    reauthenticatedAt:now,
  };}
  it('signs exact scoped claims and derives both digests from server bytes',()=>{
    const e=evidence();const result=issueOfflineGrant(e,config,now)!;
    const [payload,signature]=result.split('.');
    expect(Buffer.from(signature,'base64url')).toHaveLength(64);
    expect(verify('sha256',Buffer.from(payload,'ascii'),{key:issuer.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload,'base64url').toString())).toEqual({
      version:1,audience:'smartduka-offline-pos',role:'admin',purpose:'cash-only',shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:e.credential.id,credentialKeyDigest:digest(e.credential.publicKeySpki),catalogueDigest:digest(e.catalogue.serialized),issuedAt:now,expiresAt:now+120000
    });
  });
  it('caps grant expiry at fifteen minutes and catalogue expiry',()=>{
    const e=evidence();e.session.expiresAt=now+3600000;e.catalogue.expiresAt=now+3600000;
    const parse=(x:string)=>JSON.parse(Buffer.from(x.split('.')[0],'base64url').toString());
    expect(parse(issueOfflineGrant(e,config,now)!).expiresAt).toBe(now+900000);
    e.catalogue.expiresAt=now+1000;
    expect(parse(issueOfflineGrant(e,config,now)!).expiresAt).toBe(now+1000);
  });
  it('requires explicit enablement and matching issuer key pin',()=>{
    expect(issueOfflineGrant(evidence(),{...config,enabled:false},now)).toBeNull();
    expect(issueOfflineGrant(evidence(),{...config,pinnedPublicKeyDigest:'0'.repeat(64)},now)).toBeNull();
    expect(issueOfflineGrant(evidence(),{...config,privateKeyPem:'invalid'},now)).toBeNull();
  });
  it('rejects foreign, revoked, locked or ineligible evidence',()=>{
    const mutations:Array<(e:OfflineIssuanceEvidence)=>void>=[
      e=>{e.user.role='cashier';},e=>{e.user.emailVerified=false;},e=>{e.user.status='disabled';},
      e=>{e.shop.ownerId='other';},e=>{e.shop.status='suspended';},e=>{e.shop.flagged=true;},
      e=>{e.session.active=false;},e=>{e.session.locked=true;},e=>{e.session.shopId='other';},
      e=>{e.credential.active=false;},e=>{e.credential.backupEligible=true;},e=>{e.credential.userVerified=false;},
      e=>{e.credential.deviceId='b'.repeat(32);},e=>{e.catalogue.branchId='other';},
      e=>{e.credential.publicKeySpki=Buffer.from('invalid');},
    ];
    for(const mutate of mutations){const e=evidence();mutate(e);expect(issueOfflineGrant(e,config,now)).toBeNull();}
  });
  it('rejects stale proof, future proof, expired session and expired catalogue',()=>{
    const mutations:Array<(e:OfflineIssuanceEvidence)=>void>=[
      e=>{e.reauthenticatedAt=now-60000;},e=>{e.credential.verifiedAt=now+1;},
      e=>{e.catalogue.generatedAt=now-60000;},e=>{e.catalogue.expiresAt=now;},
      e=>{e.session.expiresAt=now;},
    ];
    for(const mutate of mutations){const e=evidence();mutate(e);expect(issueOfflineGrant(e,config,now)).toBeNull();}
  });
});
