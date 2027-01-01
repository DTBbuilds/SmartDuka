import { offlineRegistrationOptions } from './offline-device-registration';
describe('offline registration browser options',()=>{
  const now=1700000000000;
  const offer={challenge:Buffer.alloc(32,1).toString('base64url'),userHandle:Buffer.from('opaque-account').toString('base64url'),expiresAt:now+60000,excludedCredentials:[Buffer.from('existing').toString('base64url')]};
  it('requires platform verification, ES256 and PRF support request',()=>{
    const options=offlineRegistrationOptions(offer,now)!;
    expect(options.rp.id).toBe('www.smartduka.org');
    expect(options.authenticatorSelection).toEqual({authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'});
    expect(options.pubKeyCredParams).toEqual([{type:'public-key',alg:-7}]);
    expect(options.attestation).toBe('direct');
    expect(options.extensions).toEqual({prf:{}});
    expect(options.excludeCredentials).toHaveLength(1);
  });
  it('rejects expired or malformed registration offers',()=>{
    for(const invalid of [{expiresAt:now},{expiresAt:now+60001},{challenge:'invalid'},{userHandle:'!'},{excludedCredentials:['!']}]){
      expect(offlineRegistrationOptions({...offer,...invalid},now)).toBeNull();
    }
  });
});
