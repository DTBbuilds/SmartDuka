import {assertCashOutboxIntent,assertCashOutboxReplay,cashOutboxPilotAllowed} from './cash-outbox';
const shop='507f1f77bcf86cd799439011',user='cashier-a',branch='branch-a';
const dto=()=>({items:[{productId:'p',name:'Test',quantity:1,unitPrice:100}],cashOutbox:true,cashOutboxBranchId:branch,cashierId:user,idempotencyKey:'cash-fixture-001',status:'completed' as const,expectedTotal:100,payments:[{method:'cash',amount:100,amountTendered:120,change:20}]});
describe('Cash outbox authority',()=>{
 it('requires explicitly enabled named shop',()=>{expect(cashOutboxPilotAllowed(shop,'true',shop)).toBe(true);expect(cashOutboxPilotAllowed(shop,'true','*')).toBe(false);expect(cashOutboxPilotAllowed(shop,'false',shop)).toBe(false);});
 it('accepts exact full cash and original scope',()=>expect(assertCashOutboxIntent(dto(),user,branch)).toBe(true));
 it('rejects changed actors, branches, quotes and linked customers',()=>{
  expect(()=>assertCashOutboxIntent(dto(),'other',branch)).toThrow();
  expect(()=>assertCashOutboxIntent(dto(),user,'other')).toThrow();
  expect(()=>assertCashOutboxIntent({...dto(),expectedTotal:101},user,branch)).toThrow();
  expect(()=>assertCashOutboxIntent({...dto(),customerId:'customer'},user,branch)).toThrow();
  expect(()=>assertCashOutboxIntent({...dto(),payments:[{...dto().payments[0],method:'mpesa'}]},user,branch)).toThrow();
 });
 it('replays only a fully completed matching cash sale',()=>{
  const order={cashOutboxCompletion:'complete',userId:user,branchId:branch,status:'completed',paymentStatus:'paid',total:100,payments:[{method:'cash',status:'completed',amount:100,amountTendered:120,change:20}]};
  expect(()=>assertCashOutboxReplay(order,dto(),user,branch)).not.toThrow();
  expect(()=>assertCashOutboxReplay(order,{...dto(),payments:[{...dto().payments[0],amountTendered:130,change:30}]},user,branch)).toThrow();
  for(const patch of [{cashOutboxCompletion:'recording'},{cashOutboxCompletion:'review'},{userId:'other'},{total:99},{status:'pending'}])expect(()=>assertCashOutboxReplay({...order,...patch},dto(),user,branch)).toThrow();
 });
});
