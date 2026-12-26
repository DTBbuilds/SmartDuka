// Only choose an existing route. Workspace and API authorization still run.
export type RegistrationDestination = '/admin' | '/verification-pending' | '/verification-rejected' | '/onboarding' | '/login';

export function registrationDestination(role: unknown, sessionShopId: unknown, shop: { id?: unknown; status?: unknown } | null): RegistrationDestination {
  if (role !== 'admin' || typeof sessionShopId !== 'string' || !sessionShopId || sessionShopId !== shop?.id) return '/login';
  if (shop.status === 'active') return '/admin';
  if (shop.status === 'pending' || shop.status === 'verified') return '/verification-pending';
  if (shop.status === 'rejected') return '/verification-rejected';
  return '/onboarding';
}

export class RegistrationResultError extends Error {
  constructor(readonly outcome: 'unconfirmed' | 'rejected') {
    super(outcome === 'unconfirmed'
      ? 'We couldn’t confirm the result. Try signing in before creating another shop.'
      : 'We couldn’t create the shop. Review your details or sign in if you already registered.');
  }
}

// Decode claims for client routing only; this does not authenticate a token.
export function decodeWorkspaceClaims(token: string) {
  const segment = token.split('.')[1];
  if (!segment) throw new Error('Missing workspace session claims');
  const bytes = Uint8Array.from(atob(segment.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
