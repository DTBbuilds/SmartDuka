import { airtelCheckoutBlock, cardCheckoutBlock, mpesaCheckoutBlock } from './pos-payment-options';

describe('POS payment method availability', () => {
  const verified = { isConfigured: true, isEnabled: true, isVerified: true };
  it('does not mistake absent status for missing credentials', () => {
    expect(mpesaCheckoutBlock(null)?.tab).toBeUndefined();
    expect(cardCheckoutBlock(undefined)?.tab).toBeUndefined();
  });
  it('routes unfinished merchant setup to the right settings', () => {
    expect(mpesaCheckoutBlock({ ...verified, isConfigured: false })?.tab).toBe('mpesa');
    expect(mpesaCheckoutBlock({ ...verified, isVerified: false })?.tab).toBe('mpesa');
    expect(airtelCheckoutBlock('setup')?.tab).toBe('airtel');
    expect(cardCheckoutBlock(false)?.tab).toBe('stripe');
  });
  it('distinguishes a verified configuration from live STK availability', () => {
    expect(mpesaCheckoutBlock({ ...verified, initiationAllowed: false })).toMatchObject({ label: 'STK paused' });
    expect(mpesaCheckoutBlock(verified)).toMatchObject({ label: 'Status unavailable' });
    expect(mpesaCheckoutBlock({ ...verified, initiationAllowed: true })).toBeNull();
  });
  it('does not direct a saved Airtel Till through setup again when checkout is blocked', () => {
    expect(airtelCheckoutBlock('unavailable')?.tab).toBeUndefined();
    expect(airtelCheckoutBlock('ready', 'A payment is pending')?.detail).toBe('A payment is pending');
    expect(airtelCheckoutBlock('ready')).toBeNull();
    expect(cardCheckoutBlock(true)).toBeNull();
  });
});
