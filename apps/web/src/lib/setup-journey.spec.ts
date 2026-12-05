import { parseSetupJourney, setupComplete, setupSteps } from './setup-journey';
describe('setup journey evidence', () => {
  it('preserves unknown milestones for unapproved shops', () => {
    const v = parseSetupJourney({approved:false,product:null,paidSale:null,reconciliation:null});
    expect(setupSteps(v).filter(s=>s.done===true)).toHaveLength(0);
    expect(setupComplete(v)).toBe(false);
  });
  it('does not treat missing values or strings as evidence', () => {
    expect(()=>parseSetupJourney({approved:true,product:true,paidSale:'true'})).toThrow();
    expect(()=>parseSetupJourney({approved:false,product:true,paidSale:null,reconciliation:null})).toThrow();
  });
  it('recognises only all confirmed steps as complete', () => {
    const v = parseSetupJourney({approved:true,product:true,paidSale:true,reconciliation:false});
    expect(setupComplete(v)).toBe(false);
    expect(setupComplete({...v,reconciliation:true})).toBe(true);
  });
});
