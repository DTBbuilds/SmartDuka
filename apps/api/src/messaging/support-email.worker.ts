import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Message, MessageDocument } from './schemas/message.schema';
import { Conversation, ConversationDocument } from './schemas/conversation.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { EmailLog, EmailLogDocument } from '../super-admin/schemas/email-log.schema';
import { EmailService } from '../notifications/email.service';

@Injectable()
export class SupportEmailWorker {
  private readonly logger = new Logger(SupportEmailWorker.name);
  private busy = false;
  constructor(
    @InjectModel(Message.name) private readonly messages: Model<MessageDocument>,
    @InjectModel(Conversation.name) private readonly conversations: Model<ConversationDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly email: EmailService,
    @InjectModel(EmailLog.name) private readonly logs: Model<EmailLogDocument>,
  ) {}

  private operationsRecipient() {
    const value = process.env.SUPER_ADMIN_NOTIFICATION_EMAIL?.trim();
    return value && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value) ? value : null;
  }

  private dispatchStart(){
    const value=process.env.SUPPORT_EMAIL_START_AT?.trim();
    if(!value||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))return null;
    const timestamp=new Date(value);
    return Number.isFinite(+timestamp)?timestamp:null;
  }

  async health() {
    const rows = await this.messages.aggregate<{ _id: string; count: number }>([
      { $match: { supportEmailState: { $exists: true }, deleted: { $ne: true } } },
      { $group: { _id: '$supportEmailState', count: { $sum: 1 } } },
    ]);
    const start=this.dispatchStart();
    const counts=Object.fromEntries(rows.map(row => [row._id, row.count]));
    const held=await this.messages.countDocuments({supportEmailState:'queued',deleted:{$ne:true},...(start?{$or:[{supportEmailVersion:{$ne:2}},{createdAt:{$lt:start}}]}:{})});
    return {
      dispatchStartConfigured:!!start,
      enabled: process.env.SUPPORT_EMAIL_ENABLED === 'true',
      recipientConfigured: !!this.operationsRecipient(),
      providerReady: this.email.getProviderStatus().ready,
      counts:{...counts,queued:Math.max(0,(counts.queued??0)-held),held},
      asOf: new Date(),
    };
  }

  // Reconcile only existing support intents against the authoritative email log.
  // No resend or recipient lookup is performed by this read/reconcile path.
  async reconcileDelivery() {
    const candidates = await this.messages.find({ supportEmailState: { $in: ['accepted', 'unconfirmed'] }, deleted: { $ne: true } })
      .sort({ supportEmailCheckedAt: 1, _id: 1 }).limit(50).select('_id supportEmailState').lean().exec();
    for (const message of candidates) {
      const evidence = await this.logs.findOne({ idempotencyKey: 'support-message:' + String(message._id), category: 'support' }).select('status').lean().exec();
      const state = evidence?.status === 'delivered' ? 'delivered' : ['failed', 'bounced', 'spam'].includes(evidence?.status || '') ? 'failed' : evidence?.status === 'sent' ? 'accepted' : message.supportEmailState;
      await this.messages.updateOne({ _id: message._id, supportEmailState: message.supportEmailState }, { $set: { supportEmailState: state, supportEmailCheckedAt: new Date() } });
    }
  }

  // A successful persisted message wakes the worker immediately; cron recovers missed wakeups.
  kick(){void this.deliverQueued();}

  // Opt-in operational configuration; never send old conversations in bulk.
  @Cron('*/30 * * * * *')
  async deliverQueued() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.reconcileDelivery();
      if (process.env.SUPPORT_EMAIL_ENABLED !== 'true') return;
      const operations = this.operationsRecipient();
      const start=this.dispatchStart();
      if (!operations || !start || !this.email.getProviderStatus().ready) return;
      // A crashed/ambiguous provider attempt needs review, not blind replay.
      await this.messages.updateMany({
        supportEmailState: 'sending',
        supportEmailAttemptedAt: { $lt: new Date(Date.now() - 15 * 60 * 1000) },
      }, { $set: { supportEmailState: 'unconfirmed' } });
      for (let i = 0; i < 10 && process.env.SUPPORT_EMAIL_ENABLED === 'true'; i++) {
        const message = await this.messages.findOneAndUpdate(
          { supportEmailState: 'queued', supportEmailVersion:2, createdAt:{$gte:start}, deleted: { $ne: true } },
          { $set: { supportEmailState: 'sending', supportEmailAttemptedAt: new Date() } },
          { new: true, sort: { createdAt: 1 } },
        ).exec();
        if (!message) break;
        try {
          const conversation = await this.conversations.findById(message.conversationId).exec();
          if (!conversation) throw new Error('Missing conversation');
          const staff = message.senderType === 'super_admin';
          if (!staff && !['admin','cashier'].includes(message.senderType)) throw new Error('Unsupported sender');
          const owner = staff ? await this.users.findOne({
            _id: conversation.adminUserId, shopId: conversation.shopId,
            role: conversation.requesterRole==='cashier'?'cashier':'admin', status: 'active', emailVerified: true,
          }).select('email').lean().exec() : null;
          const recipient = staff ? owner?.email?.trim() : operations;
          if (!recipient || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)) throw new Error('No verified support recipient');
          const route = staff ? '/inbox' : '/super-admin/inbox';
          const url = 'https://www.smartduka.org' + route + '?conversation=' + encodeURIComponent(String(conversation._id));
          const subject = staff ? 'SmartDuka Support has replied' : 'New SmartDuka support message';
          const text = (staff ? 'Our support team has replied to your ticket.' : 'A shop has sent a support message.') + ' Sign in to view the conversation and reply.';
          const result = await this.email.sendEmail({
            to: recipient, subject, category: 'support',
            shopId: String(conversation.shopId), templateName: 'support_message_alert',
            idempotencyKey: 'support-message:' + String(message._id),
            useSingleProvider: true,
            html: '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;border-top:4px solid #f97316;padding:24px"><h2>SmartDuka Support</h2><p>' + text + '</p><p><a href="' + url + '">Open support ticket</a></p><p>For your privacy, the message is available only after sign-in. Please reply in SmartDuka.</p></div>',
            text: text + '\n' + url,
          });
          // A provider error may be ambiguous. The EmailLog holds delivery evidence.
          await this.messages.updateOne({ _id: message._id, supportEmailState: 'sending' }, {
            $set: { supportEmailState: result.success ? 'accepted' : 'unconfirmed' },
          });
        } catch {
          await this.messages.updateOne({ _id: message._id, supportEmailState: 'sending' }, {
            $set: { supportEmailState: 'unconfirmed' },
          });
          this.logger.warn('Support email attempt requires review');
        }
      }
    } catch {
      this.logger.warn('Support email queue unavailable');
    } finally {
      this.busy = false;
    }
  }
}
