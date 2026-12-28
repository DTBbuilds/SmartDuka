// Only known checkout conditions may supply customer-facing copy.
export type PosIssue = { title: string; message: string };
export type SettingsFailure = 'session' | 'access' | 'invalid' | 'unavailable';

export class PosSettingsError extends Error {
  constructor(readonly reason: SettingsFailure) {
    super(reason);
  }
}

export async function readPosSettings(response: Response) {
  if (response.status === 401) throw new PosSettingsError('session');
  if (response.status === 403) throw new PosSettingsError('access');
  if (!response.ok) throw new PosSettingsError('unavailable');
  const settings = await response.json().catch(() => null);
  const tax = settings?.tax;
  if (typeof tax?.enabled !== 'boolean' || !Number.isFinite(tax.rate) || tax.rate < 0 || tax.rate > 1) {
    throw new PosSettingsError('invalid');
  }
  return settings;
}

export const settingsIssues: Record<SettingsFailure, PosIssue> = {
  session: { title: 'Sign in to continue checkout', message: 'Your session could not be verified. Sign in again before taking payment.' },
  access: { title: 'Shop settings aren’t accessible', message: 'Make sure you are in the right shop, or ask the shop owner to check your access.' },
  invalid: { title: 'Shop tax settings need review', message: 'Ask the shop owner to check the tax settings, then retry here. Your cart is unchanged.' },
  unavailable: { title: 'Couldn’t load shop settings', message: 'Check your connection and retry here. Your cart is unchanged.' },
};

export type PosStockIssue = { productId: string; requested: number; available: number };

export function readPosStockIssues(input: unknown): PosStockIssue[] {
  if (!Array.isArray(input)) return [];
  return input.filter((line): line is PosStockIssue =>
    line && typeof line.productId === 'string' && Number.isFinite(line.requested) && line.requested >= 1 &&
    Number.isFinite(line.available) && line.available >= 0 && line.available < line.requested
  );
}

export class PosCheckoutError extends Error {
  readonly stockFailure: boolean;
  readonly stockIssues: PosStockIssue[];
  readonly issue: PosIssue;
  readonly taxFailure: SettingsFailure | null;
  constructor(readonly status: number, body?: { message?: unknown; code?: unknown; stockIssues?: unknown }) {
    super('Checkout request was rejected');
    const legacy = typeof body?.message === 'string' ? body.message : '';
    const code = body?.code;
    this.stockFailure = (status === 400 || status === 409) && (code === 'POS_STOCK_CHANGED' || /^(Insufficient stock|Product not found or unavailable)/.test(legacy));
    this.stockIssues = this.stockFailure ? readPosStockIssues(body?.stockIssues) : [];
    this.taxFailure = code === 'POS_TAX_REVIEW' || legacy.startsWith('Shop tax settings require review') ? 'invalid'
      : code === 'POS_TAX_UNAVAILABLE' || legacy.startsWith('Shop tax settings unavailable') ? 'unavailable' : null;
    if (this.taxFailure) this.issue = settingsIssues[this.taxFailure];
    else if (code==='POS_CASH_OUTBOX_REVIEW') this.issue={title:'Cash sale requires reconciliation',message:'Preserve the original sale and review existing records. Do not collect cash again.'};
    else if (code==='POS_POCHI_REVIEW') this.issue={title:'Pochi reconciliation required',message:'Review the existing order and payment evidence. Do not create another sale for the same receipt.'};
    else if (code==='POS_POCHI_NOT_READY') this.issue={title:'Pochi recording unavailable',message:'Check existing payment evidence before attempting another checkout.'};
    else if (status === 401) this.issue = settingsIssues.session;
    else if (status === 403) this.issue = settingsIssues.access;
    else if (code === 'POS_QUOTE_CHANGED' || legacy.startsWith('Checkout quote mismatch')) {
      this.issue = { title: 'The checkout total changed', message: 'Review the latest prices and tax, then restart checkout with the updated total.' };
    } else if (this.stockFailure) {
      this.issue = { title: 'Stock changed', message: 'Check the available stock and update the quantities in your cart before trying again.' };
    } else if (status === 429) {
      this.issue = { title: 'Too many checkout attempts', message: 'Wait a moment and check Orders before trying again.' };
    } else if (status === 0 || status === 409 || status === 408 || status >= 500) {
      this.issue = unconfirmedCheckout;
    } else {
      this.issue = { title: 'Checkout couldn’t be completed', message: 'Review your cart and payment details. If the problem continues, contact support.' };
    }
  }
}

const unconfirmedCheckout = {
  title: 'Sale not confirmed',
  message: 'Check Orders and the payment provider before trying again. Do not take payment twice.',
};

export function checkoutIssue(error: unknown): PosIssue {
  return error instanceof PosCheckoutError ? error.issue : unconfirmedCheckout;
}

export function canQueueCashCheckout(method: string | null, error: unknown): boolean {
  return method === 'cash' && (
    error instanceof PosCheckoutError && !error.taxFailure && (error.status === 0 || error.status === 408 || error.status >= 500)
  );
}
