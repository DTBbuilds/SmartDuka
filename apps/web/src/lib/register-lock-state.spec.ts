import {canPreserveRegisterDraft,readLockRecord,readRegisterDraft,resolveDraftLines,sameRegisterScope,validDraftLines} from './register-lock-state';
const now=1800000000000,scope={userId:'cashier-a',shopId:'shop-a',branchId:'branch-a',sessionId:'session-a'};
const lines=[{productId:'product-a',quantity:2,unitPrice:100}];
describe('Register lock draft safety',()=>{
 it('withholds unresolved payments and complex drafts',()=>{
  const base={busy:false,paymentPending:false,hasCustomer:false,hasDiscount:false,hasHeldSales:false,hasNotes:false,hasSpecialOrder:false};
  expect(canPreserveRegisterDraft(base)).toBe(true);
  for(const k of Object.keys(base))expect(canPreserveRegisterDraft({...base,[k]:true})).toBe(false);
 });
 it('rejects malformed, duplicate and expired drafts',()=>{
  expect(validDraftLines([...lines,...lines])).toBe(false);
  expect(validDraftLines([{...lines[0],quantity:0}])).toBe(false);
  expect(readRegisterDraft(JSON.stringify({scope,lines,expiresAt:now}),now)).toBeNull();
  expect(readRegisterDraft(JSON.stringify({scope,lines,expiresAt:now+1}),now)?.lines).toEqual(lines);
 });
 it('requires exact account, shop, branch and replacement session scope',()=>{
  for(const [key,value] of Object.entries(scope))expect(sameRegisterScope(scope,{...scope,[key]:value+'-other'})).toBe(false);
 });
 it('checks expiry and ticket shape',()=>{
  expect(readLockRecord(JSON.stringify({scope,ticket:'a'.repeat(64),expiresAt:now+100}),now)?.scope).toEqual(scope);
  expect(readLockRecord(JSON.stringify({scope,ticket:'bad',expiresAt:now+100}),now)).toBeNull();
 });
 it('restores only available products with unchanged pricing',()=>{
  const p={_id:'product-a',name:'Example',price:100,stock:3};
  expect(resolveDraftLines(lines,[p])).toMatchObject([{productId:p._id,quantity:2,unitPrice:100}]);
  expect(resolveDraftLines(lines,[{...p,stock:1}])).toBeNull();
  expect(resolveDraftLines(lines,[{...p,price:99}])).toBeNull();
  expect(resolveDraftLines(lines,[])).toBeNull();
 });
});
