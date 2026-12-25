import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, Connection, Types } from 'mongoose';
import request from 'supertest';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { TokenService } from '../../auth/token.service';
import { ShopSchema } from '../../shops/schemas/shop.schema';
import { ProductSchema } from '../../inventory/schemas/product.schema';
import { OrderSchema } from '../../sales/schemas/order.schema';
import { ReconciliationSchema } from '../../financial/reconciliation.schema';
import { ActivitySchema } from '../../activity/schemas/activity.schema';
import { SetupJourneyController } from '../../shops/setup-journey.controller';
import { SetupJourneyService } from '../../shops/services/setup-journey.service';
import { CustomerSuccessController } from '../customer-success.controller';
import { CustomerSuccessService } from './customer-success.service';

// Isolated HTTP acceptance with real JWT signature/expiry and role guards,
// real Mongo evidence, and a stubbed session lookup. No production services.
describe('customer success authenticated HTTP acceptance', () => {
  jest.setTimeout(300000);
  let mongo: MongoMemoryServer, db: Connection, app: INestApplication;
  const a = new Types.ObjectId(), b = new Types.ObjectId(), deleted = new Types.ObjectId();
  const secret = 'fixture-only-customer-success-signing-key';
  const jwt = new JwtService({ secret });
  const session = { isSessionActive: jest.fn(async (id: string) => id === 'active-fixture-session') };
  const token = (role: string, shopId = String(a), sessionId = 'active-fixture-session', expiresIn = 300) =>
    jwt.sign({ sub: 'fixture-actor', role, shopId, sessionId, email: 'fixture@example.test' }, { expiresIn });
  const base = '/api/v1/super-admin/customer-success/shops';
  const auth = (value: string) => 'Bearer ' + value;
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri('customer-success-http')).asPromise();
    const shops = db.model('Shop', ShopSchema);
    const products = db.model('Product', ProductSchema);
    const orders = db.model('Order', OrderSchema);
    const reconciliations = db.model('Reconciliation', ReconciliationSchema);
    const activities = db.model('Activity', ActivitySchema);
    await Promise.all([shops.init(), products.init(), orders.init(), reconciliations.init(), activities.init()]);
    const now = new Date();
    await shops.collection.insertMany([
      { _id: a, name: 'New fixture', shopId: 'CS-A', email: 'a@example.test', phone: '+61400000101', status: 'active', createdAt: now },
      { _id: b, name: 'Selling fixture', shopId: 'CS-B', email: 'b@example.test', phone: '+61400000102', status: 'active', createdAt: now },
      { _id: deleted, name: 'Deleted fixture', shopId: 'CS-C', email: 'c@example.test', phone: '+61400000103', status: 'active', createdAt: now, deletedAt: now },
    ] as any);
    await products.collection.insertOne({ shopId: b, name: 'Fixture product', status: 'active', price: 100 } as any);
    await orders.collection.insertOne({ shopId: b, status: 'completed', paymentStatus: 'paid', transactionType: 'sale' } as any);
    await activities.collection.insertMany([
      { shopId: a, action: 'heartbeat', timestamp: now, createdAt: now },
      { shopId: b, action: 'checkout', timestamp: now, createdAt: now },
    ] as any);
    const journey = new SetupJourneyService(shops as any, products as any, orders as any, reconciliations as any);
    const service = new CustomerSuccessService(shops as any, activities as any, journey);
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [CustomerSuccessController, SetupJourneyController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: new ConfigService({ JWT_SECRET: secret }) },
        { provide: TokenService, useValue: session },
        { provide: SetupJourneyService, useValue: journey },
        { provide: CustomerSuccessService, useValue: service },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterAll(async () => { await app?.close(); await db?.close(); await mongo?.stop(); });
  it('rejects anonymous, expired, wrongly signed and revoked sessions', async () => {
    await request(app.getHttpServer()).get(base).expect(401);
    await request(app.getHttpServer()).get(base).set('Authorization', auth(token('super_admin', String(a), 'active-fixture-session', -10))).expect(401);
    const wrong = new JwtService({ secret: 'wrong-fixture-key' }).sign({ role: 'super_admin' });
    await request(app.getHttpServer()).get(base).set('Authorization', auth(wrong)).expect(401);
    await request(app.getHttpServer()).get(base).set('Authorization', auth(token('super_admin', String(a), 'revoked'))).expect(401);
  });
  it.each(['admin', 'cashier', 'branch_admin'])('denies %s both super-admin evidence routes', async role => {
    await request(app.getHttpServer()).get(base).set('Authorization', auth(token(role))).expect(403);
    await request(app.getHttpServer()).get(base + '/' + String(b)).set('Authorization', auth(token(role))).expect(403);
  });
  it('returns only qualifying evidence and no contact fields to a signed super-admin session', async () => {
    const res = await request(app.getHttpServer()).get(base).set('Authorization', auth(token('super_admin'))).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.rows.find((r: any) => r.shopId === String(a))).toMatchObject({ saleReadyProduct: false, paidSale: false, lastObservedBusinessActivity: null, stage: 'first_product' });
    expect(res.body.rows.find((r: any) => r.shopId === String(b))).toMatchObject({ saleReadyProduct: true, paidSale: true, stage: 'selling_recent_activity' });
    expect(JSON.stringify(res.body)).not.toContain('@example.test');
    expect(JSON.stringify(res.body)).not.toContain('+6140000');
    await request(app.getHttpServer()).get(base + '/' + String(deleted)).set('Authorization', auth(token('super_admin'))).expect(404);
  });
  it('binds the owner guide to JWT shop rather than a requested foreign shop', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/shops/setup-journey?shopId=' + String(b)).set('Authorization', auth(token('admin'))).expect(200);
    expect(res.body).toMatchObject({ approved: true, product: false, paidSale: false });
    const other = await request(app.getHttpServer()).get('/api/v1/shops/setup-journey').set('Authorization', auth(token('admin', String(b)))).expect(200);
    expect(other.body).toMatchObject({ approved: true, product: true, paidSale: true });
    await request(app.getHttpServer()).get('/api/v1/shops/setup-journey').set('Authorization', auth(token('cashier'))).expect(403);
  });
});
