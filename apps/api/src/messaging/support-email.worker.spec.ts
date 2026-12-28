import { SupportEmailWorker } from './support-email.worker';
import { MessagingService } from './messaging.service';
import { Types } from 'mongoose';

describe('Support email and tenant boundaries', () => {
  const conversationId = new Types.ObjectId();
  const shopId = new Types.ObjectId();
  const ownerId = new Types.ObjectId();
  const messageId = new Types.ObjectId();
  const ops = 'operations@example.test';
  const originalEnabled = process.env.SUPPORT_EMAIL_ENABLED;
  const originalOps = process.env.SUPER_ADMIN_NOTIFICATION_EMAIL;
  const originalStart = process.env.SUPPORT_EMAIL_START_AT;
  beforeEach(()=>{process.env.SUPPORT_EMAIL_START_AT='2026-12-28T00:00:00.000Z';});
  afterEach(() => {
    if(originalStart===undefined)delete process.env.SUPPORT_EMAIL_START_AT;else process.env.SUPPORT_EMAIL_START_AT=originalStart;
    if (originalEnabled === undefined) delete process.env.SUPPORT_EMAIL_ENABLED;
    else process.env.SUPPORT_EMAIL_ENABLED = originalEnabled;
    if (originalOps === undefined) delete process.env.SUPER_ADMIN_NOTIFICATION_EMAIL;
    else process.env.SUPER_ADMIN_NOTIFICATION_EMAIL = originalOps;
  });

  function fixture(senderType: 'admin' | 'cashier' | 'super_admin', requesterRole:'admin'|'cashier'='admin') {
    const message = { _id: messageId, conversationId, senderType, content: 'private fixture text' };
    const messages = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ limit: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }) }) }) }) }),
      updateMany: jest.fn().mockResolvedValue({}),
      findOneAndUpdate: jest.fn().mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(message) }).mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    const conversations = { findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: conversationId, shopId, adminUserId: ownerId, requesterRole }) }) };
    const users = { findOne: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ email: 'owner@example.test' }) }) }) }) };
    const email = { getProviderStatus: jest.fn().mockReturnValue({ ready: true }), sendEmail: jest.fn().mockResolvedValue({ success: true }) };
    const logs = { findOne: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }) }) }) };
    const worker = new SupportEmailWorker(messages as any, conversations as any, users as any, email as any, logs as any);
    return { worker, messages, conversations, users, email, logs };
  }

  it('does not send when disabled or operational recipient is missing', async () => {
    process.env.SUPPORT_EMAIL_ENABLED = 'false';
    process.env.SUPER_ADMIN_NOTIFICATION_EMAIL = ops;
    const f = fixture('admin');
    await f.worker.deliverQueued();
    expect(f.email.sendEmail).not.toHaveBeenCalled();
    expect(f.messages.findOneAndUpdate).not.toHaveBeenCalled();
    process.env.SUPPORT_EMAIL_ENABLED = 'true';
    delete process.env.SUPER_ADMIN_NOTIFICATION_EMAIL;
    await f.worker.deliverQueued();
    expect(f.email.sendEmail).not.toHaveBeenCalled();
  });

  it('holds queued alerts without a valid explicit dispatch start',async()=>{
    process.env.SUPPORT_EMAIL_ENABLED='true';process.env.SUPER_ADMIN_NOTIFICATION_EMAIL=ops;
    delete process.env.SUPPORT_EMAIL_START_AT;
    const f=fixture('admin');await f.worker.deliverQueued();
    expect(f.messages.findOneAndUpdate).not.toHaveBeenCalled();expect(f.email.sendEmail).not.toHaveBeenCalled();
  });
  it('notifies the configured super-admin address for a shop message without exposing message content', async () => {
    process.env.SUPPORT_EMAIL_ENABLED = 'true';
    process.env.SUPER_ADMIN_NOTIFICATION_EMAIL = ops;
    const f = fixture('admin');
    await f.worker.deliverQueued();
    expect(f.email.sendEmail).toHaveBeenCalledTimes(1);
    expect(f.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: ops, category: 'support', idempotencyKey: 'support-message:' + String(messageId),
      text: expect.stringContaining('/super-admin/inbox?conversation=' + String(conversationId)),
    }));
    expect(JSON.stringify(f.email.sendEmail.mock.calls)).not.toContain('private fixture text');
    expect(f.users.findOne).not.toHaveBeenCalled();
    expect(f.messages.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: messageId, supportEmailState: 'sending' }), { $set: { supportEmailState: 'accepted' } });
  });

  it('routes a reply only to the verified active owner of that conversation', async () => {
    process.env.SUPPORT_EMAIL_ENABLED = 'true';
    process.env.SUPER_ADMIN_NOTIFICATION_EMAIL = ops;
    const f = fixture('super_admin');
    await f.worker.deliverQueued();
    expect(f.users.findOne).toHaveBeenCalledWith({ _id: ownerId, shopId, role: 'admin', status: 'active', emailVerified: true });
    expect(f.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.test', text: expect.stringContaining('/inbox?conversation=' + String(conversationId)),
    }));
  });

  it('routes cashier requests to operations and replies only to the initiating verified cashier',async()=>{
    process.env.SUPPORT_EMAIL_ENABLED='true';
    process.env.SUPER_ADMIN_NOTIFICATION_EMAIL=ops;
    const request=fixture('cashier','cashier');
    await request.worker.deliverQueued();
    expect(request.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({to:ops}));
    const reply=fixture('super_admin','cashier');
    await reply.worker.deliverQueued();
    expect(reply.users.findOne).toHaveBeenCalledWith({_id:ownerId,shopId,role:'cashier',status:'active',emailVerified:true});
    expect(reply.email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({to:'owner@example.test'}));
    expect(JSON.stringify(reply.email.sendEmail.mock.calls)).not.toContain('private fixture text');
    expect(reply.messages.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({supportEmailVersion:2}),expect.any(Object),expect.any(Object));
  });
  it('records an unconfirmed outcome rather than claiming delivery or blindly retrying', async () => {
    process.env.SUPPORT_EMAIL_ENABLED = 'true';
    process.env.SUPER_ADMIN_NOTIFICATION_EMAIL = ops;
    const f = fixture('admin');
    f.email.sendEmail.mockResolvedValueOnce({ success: false });
    await f.worker.deliverQueued();
    expect(f.messages.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: messageId }), { $set: { supportEmailState: 'unconfirmed' } });
    expect(f.email.sendEmail).toHaveBeenCalledTimes(1);
  });

  it.each([['delivered','delivered'], ['bounced','failed'], ['sent','accepted'], ['pending','unconfirmed']])('reconciles %s as %s without resending', async (status, state) => {
    const f = fixture('admin');
    f.messages.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ limit: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ _id: messageId, supportEmailState: 'unconfirmed' }]) }) }) }) }) });
    f.logs.findOne.mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ status }) }) }) });
    await f.worker.reconcileDelivery();
    expect(f.messages.updateOne).toHaveBeenCalledWith({ _id: messageId, supportEmailState: 'unconfirmed' }, { $set: { supportEmailState: state, supportEmailCheckedAt: expect.any(Date) } });
    expect(f.email.sendEmail).not.toHaveBeenCalled();
  });

  it('rejects cross-tenant and missing-tenant read receipts before changing messages', async () => {
    const conversation = { _id: conversationId, shopId };
    const conversations = { findById: jest.fn().mockResolvedValue(conversation), updateOne: jest.fn() };
    const messages = { updateMany: jest.fn() };
    const service = new MessagingService(conversations as any, messages as any);
    await expect(service.markAsRead(String(conversationId), String(ownerId), 'admin', String(new Types.ObjectId()))).rejects.toThrow('Access denied');
    await expect(service.markAsRead(String(conversationId), String(ownerId), 'admin')).rejects.toThrow('Access denied');
    expect(messages.updateMany).not.toHaveBeenCalled();
    expect(conversations.updateOne).not.toHaveBeenCalled();
  });
});
