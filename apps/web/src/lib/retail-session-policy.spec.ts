import {canResumeRetailSession,sameRenewedSession} from './retail-session-policy';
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
