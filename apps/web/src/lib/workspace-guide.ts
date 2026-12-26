import type { SetupJourney } from './setup-journey';

// Increment only for meaningful changes to this guide, not every deployment.
export const WORKSPACE_GUIDE_VERSION = '1';
export function guideStorageKey(shopId: string, actor: string) {
  return 'smartduka:workspace-guide:' + JSON.stringify([shopId, actor, WORKSPACE_GUIDE_VERSION]);
}
export function recommendedGuideStep(journey: SetupJourney | null, mobileMoney = false): number {
  if (!journey?.approved || !journey.product) return 0;
  if (!journey.paidSale) return 1;
  if (!journey.reconciliation) return mobileMoney ? 3 : 2;
  return mobileMoney ? 4 : 3;
}
export const BASIC_PRODUCT_CSV = 'name,price,stock,cost,sku,barcode,category\n';
