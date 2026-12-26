import { decodeWorkspaceClaims, registrationDestination } from './registration-handoff';

describe('registration handoff', () => {
  test.each([
    ['active', '/admin'], ['pending', '/verification-pending'],
    ['verified', '/verification-pending'], ['rejected', '/verification-rejected'],
    ['suspended', '/onboarding'],
  ])('honours the persisted shop state %s', (status, path) => {
    expect(registrationDestination('admin', 'owned', { id: 'owned', status })).toBe(path);
  });

  test('does not route to a workspace for missing or mismatched claims', () => {
    const shop = { id: 'owned', status: 'active' };
    expect(registrationDestination('admin', 'other', shop)).toBe('/login');
    expect(registrationDestination('cashier', 'owned', shop)).toBe('/login');
    expect(registrationDestination('admin', 'owned', null)).toBe('/login');
  });

  test('reads base64url and Unicode correctly on the first dashboard load', () => {
    const claims = { role: 'admin', shopId: 'owned', name: 'Muthoni 🌻' };
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    expect(decodeWorkspaceClaims(`fixture.${payload}.fixture`)).toEqual(claims);
  });
});
