import { profitabilityFacts,saleEvidence } from './profit-evidence-facts';
import { ProfitEvidenceController } from './profit-evidence.controller';
const sale={currency:'AUD',total:110,tax:10,paymentStatus:'paid',payments:[{status:'completed',amount:110}],items:[{quantity:2,cost:30}]};
describe('profit evidence',()=>{
 it('uses tax-exclusive billed amount and stored positive unit costs',()=>expect(saleEvidence(sale)).toEqual({reason:null,currency:'AUD',revenue:10000,cost:6000,gross:4000}));
 it('preserves a genuine loss',()=>expect(saleEvidence({...sale,items:[{quantity:2,cost:60}]})).toMatchObject({gross:-2000}));
 it('withholds incomplete and default-zero costs',()=>{for(const cost of [0,undefined,NaN])expect(profitabilityFacts([sale,{...sale,items:[{quantity:1,cost}]}],[],false,false)).toMatchObject({eligible:1,issues:{cost_review:1},cohortGross:null});});
 it('blocks refunds and unconfirmed payment facts',()=>{expect(saleEvidence({...sale,refunds:[{amount:10,status:'completed'}]})).toMatchObject({reason:'adjustment_review'});expect(saleEvidence({...sale,payments:[{amount:20,status:'completed'}]})).toMatchObject({reason:'payment_review'});});
 it('separates currencies and corrected expense records',()=>{
  const x=profitabilityFacts([sale,{...sale,currency:'KES'}],[{currency:'AUD',minorAmount:500,status:'recorded'},{currency:'AUD',minorAmount:200,status:'voided'}],false,false);
  expect(x.cohortGross).toMatchObject({AUD:{gross:4000},KES:{gross:4000}});expect(x.recordedExpenses).toEqual({AUD:500});
 });
 it('withholds bounded results independently',()=>expect(profitabilityFacts([sale],[],true,false)).toMatchObject({cohortGross:null,recordedExpenses:{}}));
 it('denies non-owner requests',()=>{const service={read:jest.fn()};expect(()=>new ProfitEvidenceController(service as any).read({role:'cashier',shopId:'x'})).toThrow('Shop admin required');expect(service.read).not.toHaveBeenCalled();});
});
