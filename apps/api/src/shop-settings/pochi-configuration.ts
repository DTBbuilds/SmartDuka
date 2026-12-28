/** The payment identifier is reserved until checkout acceptance.
 * A format check does not prove wallet ownership, operator or registration.
 */
export const POCHI_PAYMENT_METHOD='pochi_la_biashara';
export function isPochiDestination(value:unknown):value is string{
 return typeof value==='string'&&/^\+254[17]\d{8}$/.test(value);
}
