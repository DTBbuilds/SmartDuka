import { personalTransportAllowed, personalEnrollmentAllowed, privilegedEnrollmentAllowed, personalRenewalAllowed, personalExpiry, PERSONAL_SESSION_DAYS, PERSONAL_MAX_ROTATIONS } from './persistent-session-policy';
describe('persistent personal-session policy',()=>{
 const transport={enabled:'true',environment:'production',hostname:'api.smartduka.org',origin:'https://www.smartduka.org'};
 it('requires the explicitly enabled same-site production transport',()=>{
  expect(personalTransportAllowed(transport)).toBe(true);
  for(const patch of [{enabled:'false'},{environment:'development'},{hostname:'smartduka-91q6.onrender.com'},{origin:'https://evil.example'},{origin:undefined}]) expect(personalTransportAllowed({...transport,...patch})).toBe(false);
 });
 const deviceId='a'.repeat(32);
 const enrollment={transportAllowed:true,optedIn:true,role:'admin',emailVerified:true,shopStatus:'active',freshPasswordAndOtp:true,deviceId};
 it('enrols only a freshly verified active owner on an explicitly selected personal device',()=>{
  expect(personalEnrollmentAllowed(enrollment)).toBe(true);
  for(const patch of [{transportAllowed:false},{optedIn:false},{role:'cashier'},{role:'super_admin'},{emailVerified:false},{shopStatus:'suspended'},{freshPasswordAndOtp:false},{deviceId:'forged'}]) expect(personalEnrollmentAllowed({...enrollment,...patch})).toBe(false);
 });
 const renewal={transportAllowed:true,tokenSource:'personal_cookie',deviceId,storedDeviceId:deviceId,expectedSessionId:'session-a',storedSessionId:'session-a'};
 it('rejects fallback tokens, cross-device and cross-session renewal',()=>{
  expect(personalRenewalAllowed(renewal)).toBe(true);
  for(const patch of [{transportAllowed:false},{tokenSource:'body'},{tokenSource:'header'},{deviceId:'b'.repeat(32)},{expectedSessionId:'session-b'},{expectedSessionId:undefined}]) expect(personalRenewalAllowed({...renewal,...patch})).toBe(false);
 });
 it('keeps a seven-day renewal window under a hard thirty-day limit',()=>{
  const day=86400000,now=1800000000000,limit=now+PERSONAL_SESSION_DAYS*day;
  expect(personalExpiry(now,limit)).toBe(now+7*day);
  expect(personalExpiry(now+29*day,limit)).toBe(limit);
  expect(PERSONAL_MAX_ROTATIONS).toBeGreaterThan(30*24*4);
 });
});

describe('privileged enrolment',()=>{
 const request={transportAllowed:true,optedIn:true,role:'super_admin',accountStatus:'active',freshPasswordAndOtp:true,deviceId:'a'.repeat(32)};
 it('requires a separately verified active service provider',()=>{
 expect(privilegedEnrollmentAllowed(request)).toBe(true);
 for(const patch of [{transportAllowed:false},{optedIn:false},{role:'admin'},{accountStatus:'disabled'},{freshPasswordAndOtp:false},{deviceId:undefined}])expect(privilegedEnrollmentAllowed({...request,...patch})).toBe(false);
 });
});
