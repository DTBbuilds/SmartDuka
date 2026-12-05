import { dailyActions, parseOwnerActions } from './owner-actions';
const base={date:'2026-12-04',timezone:'Africa/Nairobi',asOf:'2026-12-04T10:00:00Z',branchId:null,pendingOrders:0,earlierPendingOrders:0,refundReviewOrders:0,sharedLowStock:0,pendingVariances:0,reconciliationsToday:1};
describe('daily owner actions',()=>{
 it('does not invent work on known clear signals',()=>expect(dailyActions(parseOwnerActions(base))).toEqual([]));
 it('shows earlier pending orders and manual refund reviews first',()=>expect(dailyActions({...base,pendingOrders:5,earlierPendingOrders:2,refundReviewOrders:1,sharedLowStock:3}).map(a=>a.id)).toEqual(['earlier','refund','pending','stock']));
 it('preserves unknown signals and distinguishes absence of a daily record',()=>expect(dailyActions({...base,sharedLowStock:null,reconciliationsToday:0})).toMatchObject([{id:'stock',count:null},{id:'close',count:0}]));
 it('rejects a wrong scope or invalid count',()=>{expect(()=>parseOwnerActions(base,'other')).toThrow();expect(()=>parseOwnerActions({...base,pendingOrders:-1})).toThrow();});
});
