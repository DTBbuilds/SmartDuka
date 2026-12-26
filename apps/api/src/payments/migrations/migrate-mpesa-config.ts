/**
 * Retired. Copying the shop credentials to PaymentConfig would bypass
 * tenant binding, verification and the reservation interlock.
 * See docs/sd-mpesa-pos-005-acceptance.md for the replacement procedure.
 */
if (require.main === module) {
  console.error('Legacy M-Pesa copy disabled. No database was opened.');
  process.exitCode = 1;
}

export {};
