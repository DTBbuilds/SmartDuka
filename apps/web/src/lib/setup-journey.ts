export type SetupJourney = { approved: boolean; product: boolean | null; paidSale: boolean | null; reconciliation: boolean | null };
export function parseSetupJourney(value: unknown): SetupJourney {
  if (!value || typeof value !== 'object') throw new Error('Invalid setup response');
  const v = value as SetupJourney;
  if (typeof v.approved !== 'boolean') throw new Error('Invalid approval status');
  const fields = [v.product, v.paidSale, v.reconciliation];
  if (v.approved ? fields.some(x => typeof x !== 'boolean') : fields.some(x => x !== null)) throw new Error('Invalid setup evidence');
  return v;
}
export function setupSteps(journey: SetupJourney) {
  return [
    { id:'approval', label:'Business approved', done:journey.approved },
    { id:'product', label:'Add a product', done:journey.product },
    { id:'sale', label:'Record a completed paid sale', done:journey.paidSale },
    { id:'close', label:'Complete daily reconciliation', done:journey.reconciliation },
  ];
}
export function setupComplete(journey: SetupJourney): boolean {
  return setupSteps(journey).every(step => step.done === true);
}
