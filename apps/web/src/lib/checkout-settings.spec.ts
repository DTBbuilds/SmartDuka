import { checkoutSettingsMessage, hasValidCheckoutTax } from './checkout-settings';

describe('checkout settings readiness', () => {
  it('accepts explicit disabled and configured tax', () => {
    expect(hasValidCheckoutTax({ tax: { enabled: false, rate: 0 } })).toBe(true);
    expect(hasValidCheckoutTax({ tax: { enabled: true, rate: 0.1 } })).toBe(true);
  });
  it.each([null, {}, { tax: null }, { tax: { rate: 0 } },
    { tax: { enabled: false } }, { tax: { enabled: true, rate: '0.1' } },
    { tax: { enabled: true, rate: -1 } }, { tax: { enabled: true, rate: 2 } },
    { tax: { enabled: true, rate: NaN } }])('rejects unresolved or invalid policy: %p', (data) => {
    expect(hasValidCheckoutTax(data)).toBe(false);
  });
  it('distinguishes authorization, invalid policy, network, and service failures', () => {
    expect(checkoutSettingsMessage(401)).toMatch(/sign in/i);
    expect(checkoutSettingsMessage(403)).toMatch(/administrator/i);
    expect(checkoutSettingsMessage('invalid')).toMatch(/tax settings/i);
    expect(checkoutSettingsMessage('network')).toMatch(/connection/i);
    expect(checkoutSettingsMessage('timeout')).toMatch(/connection/i);
    expect(checkoutSettingsMessage(500)).toMatch(/retry/i);
  });
});
