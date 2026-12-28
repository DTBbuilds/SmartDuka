import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection, createConnection, Types } from 'mongoose';
import request from 'supertest';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { TokenService } from '../auth/token.service';
import { SupportEmailWorker } from './support-email.worker';
import { MessagingController } from './messaging.controller';
import { MessagingService } from './messaging.service';
import { ConversationSchema } from './schemas/conversation.schema';
import { MessageSchema } from './schemas/message.schema';

describe('Support authenticated HTTP acceptance (disposable database)', () => {
  jest.setTimeout(300000);
  let mongo: MongoMemoryServer, db: Connection, app: INestApplication;
  const shopA = new Types.ObjectId(), shopB = new Types.ObjectId();
  const ownerA = new Types.ObjectId(), ownerB = new Types.ObjectId(), operator = new Types.ObjectId();
  const secret = 'support-acceptance-fixture-only';
  const jwt = new JwtService({ secret });
  const auth = (role: string, shop = shopA, actor = ownerA, sessionId = 'active') =>
    'Bearer ' + jwt.sign({ sub: String(actor), shopId: String(shop), role, sessionId, email: 'fixture@example.test' }, { expiresIn: 300 });
  const base = '/api/v1/messaging';
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri('support-http')).asPromise();
    const conversations = db.model('Conversation', ConversationSchema);
    const messages = db.model('Message', MessageSchema);
    await Promise.all([conversations.init(), messages.init()]);
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [MessagingController],
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: new ConfigService({ JWT_SECRET: secret }) },
        { provide: TokenService, useValue: { isSessionActive: async (id: string) => id === 'active' } },
        { provide: MessagingService, useValue: new MessagingService(conversations as any, messages as any) },
        { provide: SupportEmailWorker, useValue: { kick: jest.fn(), health: async () => ({ enabled: false, recipientConfigured: false, providerReady: false, counts: {} }) } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterAll(async () => { await app?.close(); await db?.close(); await mongo?.stop(); });

  it('rejects anonymous and revoked requests and denies owner access to platform inbox', async () => {
    await request(app.getHttpServer()).get(base + '/conversations').expect(401);
    await request(app.getHttpServer()).get(base + '/conversations').set('Authorization', auth('admin', shopA, ownerA, 'revoked')).expect(401);
    await request(app.getHttpServer()).get(base + '/super-admin/conversations').set('Authorization', auth('admin')).expect(403);
    await request(app.getHttpServer()).get(base + '/super-admin/email-health').set('Authorization', auth('admin')).expect(403);
    await request(app.getHttpServer()).get(base + '/super-admin/email-health').set('Authorization', auth('super_admin', shopA, operator)).expect(200);
    await request(app.getHttpServer()).get(base + '/super-admin/conversations').set('Authorization', auth('cashier')).expect(403);
  });

  it('isolates cashier tickets from other cashiers and shop admins and permits the originating cashier to reply',async()=>{
    const cashierId=new Types.ObjectId(), otherId=new Types.ObjectId();
    const cashier=auth('cashier',shopA,cashierId), other=auth('cashier',shopA,otherId), owner=auth('admin'), foreign=auth('cashier',shopB,cashierId), staff=auth('super_admin',shopA,operator);
    const created=await request(app.getHttpServer()).post(base+'/conversations').set('Authorization',cashier).send({subject:'Cashier help',initialMessage:'Fixture help'}).expect(201);
    expect(created.body.requesterRole).toBe('cashier');
    const id=String(created.body._id),thread=base+'/conversations/'+id;
    for(const actor of [other,owner,foreign]){
      await request(app.getHttpServer()).get(thread+'/messages').set('Authorization',actor).expect(403);
      await request(app.getHttpServer()).post(thread+'/read').set('Authorization',actor).expect(403);
      await request(app.getHttpServer()).post(base+'/messages').set('Authorization',actor).send({conversationId:id,content:'Forbidden'}).expect(403);
      const list=await request(app.getHttpServer()).get(base+'/conversations').set('Authorization',actor).expect(200);
      expect(list.body.conversations.some((x:any)=>x._id===id)).toBe(false);
    }
    const sent=await request(app.getHttpServer()).post(base+'/super-admin/messages').set('Authorization',staff).send({conversationId:id,content:'Fixture response'}).expect(201);
    expect(sent.body.supportEmailVersion).toBe(2);
    const list=await request(app.getHttpServer()).get(thread+'/messages').set('Authorization',cashier).expect(200);
    expect(list.body.messages[0]).toMatchObject({senderType:'cashier',supportEmailVersion:2});
    await request(app.getHttpServer()).post(thread+'/read').set('Authorization',cashier).expect(201);
    await request(app.getHttpServer()).post(base+'/messages').set('Authorization',cashier).send({conversationId:id,content:'Thank you'}).expect(201);
  });
  it('persists request and reply, isolates tenants, tracks unread, reopens and closes tickets', async () => {
    const owner = auth('admin'), foreign = auth('admin', shopB, ownerB), staff = auth('super_admin', shopA, operator);
    const created = await request(app.getHttpServer()).post(base + '/conversations').set('Authorization', owner).send({ subject: 'Fixture import help', type: 'support', initialMessage: 'My fixture needs help' }).expect(201);
    const id = String(created.body._id);
    expect(created.body.unreadCountSuperAdmin).toBe(1);
    const thread = base + '/conversations/' + id;
    await request(app.getHttpServer()).get(thread + '/messages').set('Authorization', foreign).expect(403);
    await request(app.getHttpServer()).post(thread + '/read').set('Authorization', foreign).expect(403);
    await request(app.getHttpServer()).post(base + '/messages').set('Authorization', foreign).send({ conversationId: id, content: 'Foreign write' }).expect(403);
    const foreignList = await request(app.getHttpServer()).get(base + '/conversations').set('Authorization', foreign).expect(200);
    expect(foreignList.body.total).toBe(0);
    const read = await request(app.getHttpServer()).get(base + '/super-admin/conversations/' + id + '/messages').set('Authorization', staff).expect(200);
    expect(read.body.messages).toHaveLength(1);
    expect(read.body.messages[0]).toMatchObject({ senderType: 'admin', supportEmailState: 'queued' });
    await request(app.getHttpServer()).post(base + '/super-admin/conversations/' + id + '/read').set('Authorization', staff).expect(201);
    const reply = await request(app.getHttpServer()).post(base + '/super-admin/messages').set('Authorization', staff).send({ conversationId: id, content: 'Fixture support reply' }).expect(201);
    expect(reply.body).toMatchObject({ senderType: 'super_admin', supportEmailState: 'queued' });
    const inbox = await request(app.getHttpServer()).get(thread + '/messages').set('Authorization', owner).expect(200);
    expect(inbox.body.messages.map((m: { content: string }) => m.content)).toEqual(['My fixture needs help', 'Fixture support reply']);
    expect(inbox.body.conversation.unreadCountAdmin).toBe(1);
    await request(app.getHttpServer()).post(thread + '/read').set('Authorization', owner).expect(201);
    const count = await request(app.getHttpServer()).get(base + '/unread-count').set('Authorization', owner).expect(200);
    expect(count.body.unreadCount).toBe(0);
    await request(app.getHttpServer()).put(base + '/super-admin/conversations/' + id).set('Authorization', staff).send({ status: 'resolved' }).expect(200);
    await request(app.getHttpServer()).post(base + '/messages').set('Authorization', owner).send({ conversationId: id, content: 'Still need assistance' }).expect(201);
    const reopened = await request(app.getHttpServer()).get(thread + '/messages').set('Authorization', owner).expect(200);
    expect(reopened.body.conversation.status).toBe('open');
    await request(app.getHttpServer()).put(base + '/super-admin/conversations/' + id).set('Authorization', staff).send({ status: 'closed' }).expect(200);
    await request(app.getHttpServer()).post(base + '/messages').set('Authorization', owner).send({ conversationId: id, content: 'Closed write' }).expect(400);
    expect(await db.model('Message').countDocuments({ conversationId: new Types.ObjectId(id) })).toBe(3);
  });
});
