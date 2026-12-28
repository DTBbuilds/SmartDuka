import {digestFinancialEvidence} from './digest-financial-evidence';
import {profitabilityFacts} from '../financial/profit-evidence-facts';
const sale={currency:'KES',total:1160,tax:160,paymentStatus:'paid',payments:[{amount:1160,status:'completed'}],items:[{cost:600,quantity:1}]};
describe('digest financial authority',()=>{
 it('uses validated gross and recorded expenses without claiming net profit',()=>{
  const p=profitabilityFacts([sale],[{currency:'KES',minorAmount:10000,status:'recorded'},{currency:'KES',minorAmount:999,status:'voided'}],false,false);
  const result=digestFinancialEvidence('KES',1,p,[]);
  expect(result).toMatchObject({grossProfit:400,costOfGoodsSold:600,grossMargin:40,recordedExpenses:100,reason:null});
 });
 it('withholds unsupported costs, mismatched cohorts and mixed expense currencies',()=>{
  const p=profitabilityFacts([sale],[{currency:'AUD',minorAmount:100,status:'recorded'}],false,false);
  expect(digestFinancialEvidence('KES',2,p,null)).toMatchObject({grossProfit:null,recordedExpenses:null});
  const bad=profitabilityFacts([{...sale,items:[{cost:0,quantity:1}]}],[],false,false);
  expect(digestFinancialEvidence('KES',1,bad,null).grossProfit).toBeNull();
 });
 it('never converts truncated or unavailable cashbook sources to zero',()=>{
  const p=profitabilityFacts([],[],false,false);
  const result=digestFinancialEvidence('KES',0,p,[{source:'pos',available:true,truncated:true,totals:{KES:100}},{source:'refund',available:true,truncated:false,totals:{KES:500,AUD:250}}]);
  expect(result.movements).toEqual([{source:'pos',status:'review',totals:[]},{source:'repayment',status:'unavailable',totals:[]},{source:'refund',status:'complete',totals:[{currency:'KES',amount:5},{currency:'AUD',amount:2.5}]},{source:'expense',status:'unavailable',totals:[]}]);
 });
 it('honours zero decimal currency and source-specific totals',()=>{
  const result=digestFinancialEvidence('UGX',0,null,[{source:'pos',available:true,truncated:false,totals:{UGX:1000}}]);
  expect(result.movements[0].totals).toEqual([{currency:'UGX',amount:1000}]);
 });
});
