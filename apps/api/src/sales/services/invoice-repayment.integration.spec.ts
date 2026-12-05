import { createConnection, Connection, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { InvoiceSchema } from '../schemas/invoice.schema';
import { OrderSchema } from '../schemas/order.schema';
import { ShopSchema } from '../../shops/schemas/shop.schema';
import { CustomerBalancesService } from '../../financial/customer-balances.service';
import { InvoiceService } from './invoice.service';

jest.mock('nanoid', () => ({ nanoid: () => 'TEST' }));

// Real MongoDB/Mongoose predicates, no provider calls or production data.
describe('SD-PRODUCT-001D2B repayment database acceptance', () => {
  jest.setTimeout(300_000);
  let mongo: MongoMemoryServer;
  let connection: Connection;
  let invoices: any;
  let shops: any;
  let orders: any;
  let service: InvoiceService;
  let balances: CustomerBalancesService;
  const shop = new Types.ObjectId();
  const other = new Types.ObjectId();
  const actor = new Types.ObjectId().toString();
  const request = {
    requestId: '12345678-1234-1234-1234-123456789012',
    currency: 'AUD',
    amount: 60,
    method: 'cash' as const,
  };
  const second = { ...request, requestId: '22345678-1234-1234-1234-123456789012' };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    connection = await createConnection(mongo.getUri('smartduka-repayment-acceptance')).asPromise();
    invoices = connection.model('Invoice', InvoiceSchema);
    shops = connection.model('Shop', ShopSchema);
    orders = connection.model('Order', OrderSchema);
    await Promise.all([invoices.init(), shops.init(), orders.init()]);
    service = new InvoiceService(invoices, orders, {} as any, shops);
    balances = new CustomerBalancesService(shops, invoices, orders);
  });

  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });

  beforeEach(async () => {
    await Promise.all([invoices.deleteMany({}), shops.deleteMany({}), orders.deleteMany({})]);
    // Deliberately minimal shop records: only authority fields are used.
    await shops.collection.insertMany([
      { _id: shop, name: 'Test shop', email: 'one@example.test', phone: '+61400000001', shopId: 'TEST-ONE', status: 'active', currency: 'AUD' },
      { _id: other, name: 'Other shop', email: 'two@example.test', phone: '+61400000002', shopId: 'TEST-TWO', status: 'active', currency: 'AUD' },
    ]);
  });

  async function fixture(overrides: Record<string, unknown> = {}) {
    return invoices.create({
      shopId: shop, invoiceNumber: 'INV-' + new Types.ObjectId().toString(),
      businessName: 'Test shop', customerName: 'Test customer',
      type: 'sale', issueDate: new Date(), dueDate: new Date(),
      subtotal: 100, taxAmount: 0, total: 100, amountPaid: 0, amountDue: 100,
      status: 'sent', paymentStatus: 'unpaid', currency: 'AUD',
      currencySource: 'shop_at_creation', repaymentRevision: 0, payments: [],
      ...overrides,
    });
  }
  const pay = (id: string, dto = request, owner = actor, tenant = shop.toString()) =>
    service.recordPayment(tenant, id, dto, owner);

  it('commits a concurrent identical request once and projects real history', async () => {
    const row = await fixture();
    const id = row.id;
    await Promise.all(Array.from({ length: 8 }, () => pay(id)));
    const saved = await invoices.findById(id).lean();
    expect(saved).toMatchObject({ amountPaid: 60, amountDue: 40, repaymentRevision: 1, paymentStatus: 'partial' });
    expect(saved.payments).toHaveLength(1);
    expect(saved.payments[0]).toMatchObject({ paymentId: request.requestId, recordedBy: actor, amount: 60, method: 'cash', approvalStatus: 'auto_approved' });
    expect(saved.payments[0].date).toBeInstanceOf(Date);
    const view = await balances.read(shop.toString());
    expect(view.invoices).toEqual([expect.objectContaining({
      id, recordedPaid: 60, balance: 40, flags: [],
      history: [expect.objectContaining({ amount: 60, method: 'cash', status: 'auto_approved' })],
    })]);
    expect((await balances.read(other.toString())).invoices).toEqual([]);
    await pay(id, { ...second, amount: 40 });
    await pay(id, { ...second, amount: 40 });
    const settled = await invoices.findById(id).lean();
    expect(settled).toMatchObject({ amountPaid: 100, amountDue: 0, repaymentRevision: 2, status: 'paid', paymentStatus: 'paid' });
    expect(settled.payments).toHaveLength(2);
    expect((await balances.read(shop.toString())).invoices).toEqual([]);
  });

  it('prevents concurrent overpayment by distinct requests', async () => {
    const row = await fixture();
    const results = await Promise.allSettled([pay(row.id), pay(row.id, second)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const saved = await invoices.findById(row.id).lean();
    expect(saved).toMatchObject({ amountPaid: 60, amountDue: 40, repaymentRevision: 1 });
    expect(saved.payments).toHaveLength(1);
  });

  it('replays a committed request after an ambiguous response and rejects changed payload or actor', async () => {
    const row = await fixture();
    const initial = await pay(row.id);
    const replay = await pay(row.id);
    expect(replay.payments[0].date).toEqual(initial.payments[0].date);
    await expect(pay(row.id, { ...request, amount: 50 })).rejects.toThrow('differs');
    await expect(pay(row.id, request, other.toString())).rejects.toThrow('differs');
    expect((await invoices.findById(row.id).lean()).payments).toHaveLength(1);
  });

  it('rejects tenant mismatch, missing provenance, pending approval and linked invoices', async () => {
    const normal = await fixture();
    await expect(pay(normal.id, request, actor, other.toString())).rejects.toThrow('not found');
    const legacy = await fixture({ currencySource: undefined });
    const pending = await fixture({ payments: [{ date: new Date(), method: 'cash', amount: 10, paymentId: 'pending', approvalStatus: 'pending' }] });
    const linked = await fixture({ orderId: new Types.ObjectId() });
    for (const row of [legacy, pending, linked]) {
      await expect(pay(row.id)).rejects.toThrow();
      const saved = await invoices.findById(row.id).lean();
      expect(saved).toMatchObject({ amountPaid: 0, amountDue: 100, repaymentRevision: 0 });
      expect(saved.payments.some((p: any) => p.paymentId === request.requestId)).toBe(false);
    }
  });

  it('allows exactly one winner in a cancellation versus repayment race', async () => {
    const row = await fixture();
    const results = await Promise.allSettled([
      pay(row.id),
      service.cancelInvoice(shop.toString(), row.id, 'Test cancellation'),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const saved = await invoices.findById(row.id).lean();
    if (saved.status === 'cancelled') {
      expect(saved).toMatchObject({ amountPaid: 0, amountDue: 100, paymentStatus: 'cancelled' });
      expect(saved.payments).toHaveLength(0);
    } else {
      expect(saved).toMatchObject({ amountPaid: 60, amountDue: 40, paymentStatus: 'partial' });
      expect(saved.payments).toHaveLength(1);
    }
  });
});
