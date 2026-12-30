import { provisionalCashReceipt } from './provisional-cash-receipt';
import type { PendingOrder } from './db';

describe('provisional cash receipt',()=>{
  const scope={shopId:'shop',userId:'owner',branchId:'branch'};
  const row:PendingOrder={id:7,shopId:'shop',createdAt:1700000000000,
    outbox:{version:1,userId:'owner',branchId:'branch',state:'queued',attempts:1,nextAttemptAt:1700000000000,receiptCurrency:'KES'},
    payload:{items:[{productId:'p1',name:'Rice',quantity:2,unitPrice:50}],payments:[{method:'cash',amount:100,amountTendered:120,change:20}],status:'completed',isOffline:true,cashierId:'owner',cashOutbox:true,cashOutboxBranchId:'branch',expectedTotal:100,idempotencyKey:'local-sale-1234'}};
  it('produces a stable local reference and clear pending confirmation disclaimer',()=>{
    const receipt=provisionalCashReceipt(row,scope)!;
    expect(receipt.reference).toBe('LOCAL-local-sale-1234');
    expect(receipt.text).toContain('NOT A TAX INVOICE OR CONFIRMED SERVER ORDER');
    expect(receipt.text).toContain('Currency: KES');
    expect(receipt.text).toContain('Rice');
    expect(receipt.text).toContain('Awaiting server confirmation');
    expect(receipt.text).toContain('Do not collect cash again');
    expect(provisionalCashReceipt(row,scope)).toEqual(receipt);
  });
  it('rejects foreign scope, non-durable records, and missing or invalid currency',()=>{
    expect(provisionalCashReceipt(row,{...scope,userId:'other'})).toBeNull();
    expect(provisionalCashReceipt(row,{...scope,branchId:'other'})).toBeNull();
    expect(provisionalCashReceipt({...row,id:undefined},scope)).toBeNull();
    expect(provisionalCashReceipt({...row,outbox:{...row.outbox!,receiptCurrency:undefined}},scope)).toBeNull();
    expect(provisionalCashReceipt({...row,outbox:{...row.outbox!,receiptCurrency:'XXX'}},scope)).toBeNull();
    expect(provisionalCashReceipt({...row,payload:{...row.payload,payments:[{method:'mpesa',amount:100}]}},scope)).toBeNull();
  });
  it('labels rejected or exhausted replay as reconciliation required',()=>{
    expect(provisionalCashReceipt({...row,outbox:{...row.outbox!,state:'review'}},scope)?.text).toContain('Reconciliation required');
    expect(provisionalCashReceipt({...row,outbox:{...row.outbox!,attempts:12}},scope)?.text).toContain('Reconciliation required');
  });
});
