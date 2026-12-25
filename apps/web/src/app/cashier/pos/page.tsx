import { redirect } from 'next/navigation';

// Compatibility route: use the single authoritative POS rather than the
// obsolete preview terminal that hard-coded 16% VAT and lacked checkout.
export default function LegacyCashierPOSPage() {
  redirect('/pos');
}
