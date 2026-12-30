import { CURRENCIES, formatMoney } from './currency';
import { sameOutboxScope, validOutboxPayload, type CashOutboxScope } from './cash-outbox';
import type { PendingOrder } from './db';

export function validReceiptCurrency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) && Object.prototype.hasOwnProperty.call(CURRENCIES,value);
}
export type ProvisionalCashReceipt = { reference: string; text: string };
// This is an acknowledgement of an unresolved durable local cash intent,
// not a tax invoice, server order, payment-provider confirmation or new sale.
export function provisionalCashReceipt(row: PendingOrder, scope: CashOutboxScope): ProvisionalCashReceipt | null {
  if (!row || !Number.isSafeInteger(row.id) || row.id! <= 0 ||
      !sameOutboxScope(row,scope) || !validOutboxPayload(row.payload,scope) ||
      !['queued','sending','review'].includes(row.outbox!.state) ||
      !validReceiptCurrency(row.outbox!.receiptCurrency) ||
      !Number.isFinite(row.createdAt) || row.createdAt <= 0 ||
      !Number.isFinite(new Date(row.createdAt).getTime())) return null;
  const currency = row.outbox!.receiptCurrency!;
  const money = (amount: number) => formatMoney(amount,currency);
  const safe = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,200);
  const reference = 'LOCAL-' + row.payload.idempotencyKey!;
  const payment = row.payload.payments[0];
  const lines = [
    'SMARTDUKA — PROVISIONAL CASH RECEIPT',
    'NOT A TAX INVOICE OR CONFIRMED SERVER ORDER',
    'Local reference: '+reference,
    'Recorded on device: '+new Date(row.createdAt).toISOString(),
    'Currency: '+currency,
    '',
    ...row.payload.items.map(item=>safe(typeof item.name==='string' && item.name ? item.name : 'Item')+' | '+item.quantity+' × '+money(item.unitPrice)),
    '',
    'Recorded sale total: '+money(row.payload.expectedTotal!),
    'Cash tendered: '+money(payment.amountTendered!),
    'Recorded change: '+money(payment.change!),
    row.outbox!.state==='review' || row.outbox!.attempts>=12
      ? 'Status: Reconciliation required'
      : 'Status: Awaiting server confirmation',
    'Keep this reference. Do not collect cash again for this sale.',
    'A final receipt may be issued after server reconciliation.',
  ];
  return {reference,text:lines.join('\n')};
}
