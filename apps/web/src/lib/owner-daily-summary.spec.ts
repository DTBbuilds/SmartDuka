import {parseOwnerDailySummary} from './owner-daily-summary';
const sample={date:'2026-12-04',timezone:'Africa/Nairobi',asOf:'2026-12-04T12:00:00Z',branchId:null,currency:'KES',completedOrders:0,pendingOrders:0,billed:0,collected:0,outstanding:0,refunds:0};
describe('owner daily summary',()=>{
 it('preserves known zeros',()=>expect(parseOwnerDailySummary(sample).billed).toBe(0));
 it('preserves unavailable money',()=>expect(parseOwnerDailySummary({...sample,currency:null,billed:null,collected:null,outstanding:null,refunds:null}).collected).toBeNull());
 it('rejects malformed or wrong-branch responses',()=>{expect(()=>parseOwnerDailySummary(sample,'other')).toThrow();expect(()=>parseOwnerDailySummary({...sample,billed:NaN})).toThrow();expect(()=>parseOwnerDailySummary({...sample,currency:null})).toThrow();});
});
