import { offlineWorkspacePrfInput, verifiedOfflineWorkspaceOperation } from './offline-workspace-device';
import type { OfflineGrantScope } from './offline-grant';

describe('offline workspace device adapter boundary',()=>{
  const scope:OfflineGrantScope={shopId:'shop',userId:'owner',branchId:'branch',sessionId:'session',deviceId:'a'.repeat(32),credentialId:'Y3JlZGVudGlhbA',credentialKeyDigest:'d'.repeat(64),catalogueDigest:'e'.repeat(64)};
  it('uses deterministic, domain-separated 32-byte input for the exact credential scope',async()=>{
    const first=await offlineWorkspacePrfInput(scope);
    expect(first.byteLength).toBe(32);
    const hex=(buffer:ArrayBuffer)=>Buffer.from(buffer).toString('hex');
    expect(hex(await offlineWorkspacePrfInput({...scope}))).toBe(hex(first));
    for(const change of [{shopId:'other'},{userId:'other'},{branchId:'other'},{sessionId:'other'},{deviceId:'b'.repeat(32)},{credentialId:'other'},{credentialKeyDigest:'f'.repeat(64)}]){
      expect(hex(await offlineWorkspacePrfInput({...scope,...change}))).not.toBe(hex(first));
    }
    expect(hex(await offlineWorkspacePrfInput({...scope,catalogueDigest:'f'.repeat(64)}))).toBe(hex(first));
  });
  it('cannot expose or seal workspace data outside a secure browser ceremony',async()=>{
    const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']) as CryptoKeyPair;
    const context={envelope:'invalid',pinnedGrantKey:keys.publicKey,expected:scope,credentialSpki:new ArrayBuffer(0)};
    expect(await verifiedOfflineWorkspaceOperation(context,{kind:'seal',catalogue:new ArrayBuffer(1)})).toBeNull();
    expect(await verifiedOfflineWorkspaceOperation(context,{kind:'open',sealed:{version:1,iv:new Uint8Array(12),ciphertext:new ArrayBuffer(32)}})).toBeNull();
  });
});
