import {canResumeRetailSession,sameRenewedSession,classifySessionRecovery,isPersonalSessionClaim,canAttemptSessionRecovery} from './retail-session-policy';
describe('retail session continuity boundaries',()=>{
 const now=1800000000000,claims={sub:'owner',shopId:'shop-a',role:'admin',sessionId:'session-a',exp:now/1000+900};
 it('respects the existing idle boundary',()=>{
  expect(canResumeRetailSession(String(now-10*60*1000),now)).toBe(true);
  for(const t of [null,undefined,'',NaN,now+1,now-30*60*1000])expect(canResumeRetailSession(t,now)).toBe(false);
 });
 it('only accepts the same user, tenant, role and server session with a fresh access token',()=>{
  expect(sameRenewedSession(claims,claims,now)).toBe(true);
  for(const patch of [{sub:'different'},{shopId:'shop-b'},{role:'cashier'},{sessionId:'different'},{sessionId:undefined},{exp:now/1000}])expect(sameRenewedSession(claims,{...claims,...patch},now)).toBe(false);
 });
});

describe('session recovery after a transient renewal failure',()=>{
 const now=1800000000000,previous={sub:'owner',shopId:'shop-a',role:'admin',sessionId:'session-a',exp:now/1000-1},fresh={...previous,exp:now/1000+900};
 it('retains the original credential for a retry, not for workspace access',()=>{
  expect(classifySessionRecovery('old','old',previous,previous,now)).toBe('retry');
 });
 it('accepts another tab renewal only for the same server session',()=>{
  expect(classifySessionRecovery('old','new',previous,fresh,now)).toBe('resume');
  for(const patch of [{sub:'other'},{shopId:'other'},{role:'cashier'},{sessionId:'other'},{exp:now/1000}]) expect(classifySessionRecovery('old','new',previous,{...fresh,...patch},now)).toBe('stop');
 });
 it('stops after logout, revocation or malformed replacement',()=>{
  expect(classifySessionRecovery('old',null,previous,null,now)).toBe('stop');
  expect(classifySessionRecovery('old','malformed',previous,null,now)).toBe('stop');
 });
});

describe('personal session recovery hint',()=>{
 const now=1800000000000,claim={role:'admin',sessionId:'session-a',persistentPersonal:true};
 it('allows a personal owner to attempt server recovery after inactivity',()=>{
  expect(isPersonalSessionClaim(claim)).toBe(true);
  expect(canAttemptSessionRecovery(claim,now-86400000,now)).toBe(true);
 });
 it('does not change shared cashier or unenrolled super admin policy',()=>{
  expect(canAttemptSessionRecovery({...claim,role:'cashier'},now-86400000,now)).toBe(false);
  expect(canAttemptSessionRecovery({...claim,role:'super_admin',persistentPersonal:false},now-86400000,now)).toBe(false);
  expect(canAttemptSessionRecovery({...claim,role:'super_admin'},now-86400000,now)).toBe(true);
  expect(canAttemptSessionRecovery({...claim,persistentPersonal:false},now-86400000,now)).toBe(false);
  expect(canAttemptSessionRecovery({...claim,sessionId:undefined},now-86400000,now)).toBe(false);
 });
});
