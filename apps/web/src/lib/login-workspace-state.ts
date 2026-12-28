/** Only an ID in the current shop list can qualify as a remembered shop. */
export function resolveCashierShopChoice(
  shops: ReadonlyArray<{ id: string; status?: string }>,
  explicitPreferredId: string | undefined,
  deviceRememberedId: string | undefined,
): { shopId: string; step: 'shop' | 'pin' } {
  const validId = (id: string | undefined) => !!id && shops.some(shop => shop.id === id && shop.status !== 'suspended');
  const rememberedId = validId(explicitPreferredId)
    ? explicitPreferredId!
    : validId(deviceRememberedId) ? deviceRememberedId! : null;
  return {
    shopId: rememberedId ?? '',
    step: rememberedId ? 'pin' : 'shop',
  };
}
