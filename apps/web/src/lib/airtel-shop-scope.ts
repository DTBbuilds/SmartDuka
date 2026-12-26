// Require the authenticated shop and reject conflicting cached profile IDs.
export function airtelShopScope(userShopId?: string, profile?: { id?: string; _id?: unknown } | null) {
  if (!userShopId?.trim()) return null;
  if ([profile?.id, profile?._id].some(id => id && id !== userShopId)) return null;
  return userShopId;
}
