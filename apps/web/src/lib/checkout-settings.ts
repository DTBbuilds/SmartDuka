/** User-safe checkout readiness messages. Never display raw server responses. */
export function checkoutSettingsMessage(reason: number | 'timeout' | 'network' | 'invalid'): string {
  if (reason === 401) return 'Your session could not be verified. Retry settings or sign in again if the problem continues.';
  if (reason === 403) return 'Your account could not access this shop’s settings. Retry or ask your shop administrator to check access.';
  if (reason === 'invalid') return 'The shop’s tax settings could not be verified. Retry or ask your shop administrator to review them.';
  if (reason === 'timeout' || reason === 'network') return 'We could not reach the shop settings service. Check your connection and retry.';
  if (reason === 404) return 'Shop settings are not available. Retry or contact your shop administrator.';
  return 'We could not load shop settings. Retry in a moment or contact support if the problem continues.';
}

/** Explicit disabled tax is valid; missing or malformed tax is never assumed to be zero. */
export function hasValidCheckoutTax(data: any): boolean {
  return typeof data?.tax?.enabled === 'boolean' &&
    typeof data.tax.rate === 'number' && Number.isFinite(data.tax.rate) &&
    data.tax.rate >= 0 && data.tax.rate <= 1;
}
