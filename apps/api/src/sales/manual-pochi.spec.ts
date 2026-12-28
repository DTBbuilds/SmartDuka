import {assertPochiIntent,validateManualPochi} from './manual-pochi';
const base=()=>({items:[],idempotencyKey:'pochi-test-001',expectedTotal:100,payments:[{method:'pochi_la_biashara',amount:100,reference:' abcd12345 ',manualPochiDestination:'+254700000001',cashierConfirmedReceipt:true}]});
const context={destination:'+254700000001',currency:'KES',payable:100};
describe('Pochi receipt evidence',()=>{
 it('normalises reference without claiming provider verification',()=>expect(validateManualPochi(base(),context)).toBe('ABCD12345'));
 it.each([{isOffline:true},{loyaltyPointsToRedeem:1},{idempotencyKey:undefined},{expectedTotal:99},{status:'pending'},{status:'void'}])('refuses unsupported checkout %o',patch=>expect(()=>assertPochiIntent({...base(),...patch} as any)).toThrow());
 it('rejects aliases, missing confirmation, split tender and changed amounts',()=>{
  const d=base();expect(()=>assertPochiIntent({...d,payments:[{...d.payments[0],method:' POCHI_LA_BIASHARA '}]})).toThrow();
  expect(()=>assertPochiIntent({...d,payments:[{...d.payments[0],cashierConfirmedReceipt:false}]})).toThrow();
  expect(()=>assertPochiIntent({...d,payments:[...d.payments,...d.payments]})).toThrow();
  expect(()=>validateManualPochi(d,{...context,payable:101})).toThrow();
  expect(()=>validateManualPochi(d,{...context,currency:'AUD'})).toThrow();
 });
});
