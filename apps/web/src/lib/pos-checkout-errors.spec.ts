import { canQueueCashCheckout, checkoutIssue, PosCheckoutError, readPosSettings } from './pos-checkout-errors';

describe('POS checkout recovery', () => {
  test('accepts owner-configured tax and explicit tax-off without defaults', async () => {
    for (const tax of [{ enabled: false, rate: 0 }, { enabled: true, rate: 0.1, inclusive: true }]) {
      await expect(readPosSettings(Response.json({ tax }))).resolves.toEqual({ tax });
    }
  });

  test.each([{}, { tax: null }, { tax: { enabled: false } }, { tax: { enabled: true, rate: 10 } }])('does not infer a policy from %j', async (payload) => {
    await expect(readPosSettings(Response.json(payload))).rejects.toMatchObject({ reason: 'invalid' });
  });

  test.each([[401, 'session'], [403, 'access'], [503, 'unavailable']])('keeps settings HTTP %s actionable', async (status, reason) => {
    await expect(readPosSettings(new Response('', { status: Number(status) }))).rejects.toMatchObject({ reason });
  });

  test('does not expose response or exception details to cashiers', () => {
    const detail = 'internal database provider detail';
    expect(checkoutIssue(new PosCheckoutError(500, { message: detail }))).toMatchObject({ title: 'Sale not confirmed' });
    expect(checkoutIssue(new Error(detail)).message).not.toContain(detail);
    expect(checkoutIssue(new PosCheckoutError(400, { message: [detail] })).message).not.toContain(detail);
  });

  test('handles older API responses as well as typed codes', () => {
    expect(new PosCheckoutError(503, { message: 'Shop tax settings unavailable. Retry checkout.' }).taxFailure).toBe('unavailable');
    expect(new PosCheckoutError(503, { code: 'POS_TAX_REVIEW' }).taxFailure).toBe('invalid');
    expect(checkoutIssue(new PosCheckoutError(409, { code: 'POS_QUOTE_CHANGED' })).title).toMatch(/total changed/i);
    expect(checkoutIssue(new PosCheckoutError(400, { code: 'POS_STOCK_CHANGED' })).title).toMatch(/stock changed/i);
    expect(checkoutIssue(new PosCheckoutError(409, { message: 'Airtel reference already used' })).title).toBe('Sale not confirmed');
  });

  test('Pochi review errors retain the recorded payment warning',()=>{
    expect(checkoutIssue(new PosCheckoutError(409,{code:'POS_POCHI_REVIEW'}))).toMatchObject({title:'Pochi reconciliation required'});
    expect(checkoutIssue(new PosCheckoutError(409,{code:'POS_POCHI_NOT_READY'})).message).toMatch(/existing payment/i);
  });

  test('stock rejections include valid cart limits without leaking an internal message', () => {
    const issue = new PosCheckoutError(400, { code: 'POS_STOCK_CHANGED', message: 'private detail', stockIssues: [
      { productId: 'p1', available: 2, requested: 3 },
      { productId: 'invalid', available: -1, requested: 2 },
      { productId: 'not-a-rejection', available: 4, requested: 2 },
    ] });
    expect(issue.stockIssues).toEqual([{ productId: 'p1', available: 2, requested: 3 }]);
    expect(issue.issue.message).not.toContain('private detail');
    expect(new PosCheckoutError(400, { message: 'Insufficient stock: private detail' }).stockFailure).toBe(true);
  });

  test('only genuine cash transport failures are eligible for the offline queue', () => {
    expect(canQueueCashCheckout('cash', new PosCheckoutError(0))).toBe(true);
    expect(canQueueCashCheckout('cash', new PosCheckoutError(503))).toBe(true);
    expect(canQueueCashCheckout('cash', new PosCheckoutError(503, { code: 'POS_TAX_REVIEW' }))).toBe(false);
    expect(canQueueCashCheckout('cash', new PosCheckoutError(409))).toBe(false);
    expect(canQueueCashCheckout('cash', new TypeError('UI error'))).toBe(false);
    for (const method of ['mpesa', 'send_money', 'airtel_money', 'pochi_la_biashara', 'stripe', null]) {
      expect(canQueueCashCheckout(method, new PosCheckoutError(0))).toBe(false);
    }
  });
});
