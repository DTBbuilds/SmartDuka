import { ownerDailyFacts } from './owner-daily-facts';
const sale=(overrides:any={})=>({status:'completed',currency:'KES',total:100,payments:[{status:'completed',amount:100}],refunds:[],...overrides});
describe('owner daily facts',()=>{
 it('separates billed sales, recorded tenders, pending orders and refunds',()=>{
   expect(ownerDailyFacts([sale({payments:[{status:'completed',amount:60},{status:'pending',amount:40}],refunds:[{status:'completed',amount:5},{status:'manual_required',amount:10}]}),sale({status:'pending',payments:[{status:'completed',amount:20}]}),sale({payments:[{status:'completed',amount:120}]})])).toEqual({completedOrders:2,pendingOrders:1,currency:'KES',billed:200,collected:200,outstanding:40,refunds:5});
 });
 it('does not mix currencies or relabel unlabelled amounts',()=>{
   expect(ownerDailyFacts([sale(),sale({currency:'AUD'})])).toMatchObject({completedOrders:2,billed:null,currency:null});
   expect(ownerDailyFacts([sale({currency:undefined})],'KES').collected).toBeNull();
 });
 it('distinguishes a known empty day from unavailable data',()=>{
   expect(ownerDailyFacts([],'AUD')).toMatchObject({currency:'AUD',billed:0,collected:0,completedOrders:0});
   expect(ownerDailyFacts([]).billed).toBeNull();
   expect(ownerDailyFacts([sale({total:NaN})]).billed).toBeNull();
 });
});
