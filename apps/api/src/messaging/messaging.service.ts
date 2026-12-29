import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Conversation, ConversationDocument } from './schemas/conversation.schema';
import { Message, MessageDocument } from './schemas/message.schema';
import { CreateConversationDto, SendMessageDto, UpdateConversationDto } from './dto/messaging.dto';

@Injectable()
export class MessagingService {
  constructor(
    @InjectModel(Conversation.name) private conversationModel: Model<ConversationDocument>,
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
  ) {}

  private shopScope(shopId:string,userId:string,role:'admin'|'cashier'){
    if(!Types.ObjectId.isValid(shopId)||!Types.ObjectId.isValid(userId))throw new ForbiddenException('Shop account required');
    const scope={shopId:new Types.ObjectId(shopId)};
    return role==='cashier'?{...scope,requesterRole:'cashier',adminUserId:new Types.ObjectId(userId)}:{...scope,requesterRole:{$ne:'cashier'}};
  }

  private assertThreadAccess(conversation:ConversationDocument,userId:string,role:'admin'|'cashier'|'super_admin',shopId?:string){
    if(role==='super_admin')return;
    if(!shopId||String(conversation.shopId)!==shopId||
       (role==='cashier'?(conversation.requesterRole!=='cashier'||String(conversation.adminUserId)!==userId):conversation.requesterRole==='cashier'))throw new ForbiddenException('Access denied to this conversation');
  }

  // Create a new conversation (shop account initiates)
  async createConversation(
    shopId: string,
    userId: string,
    dto: CreateConversationDto,
    requesterRole:'admin'|'cashier'='admin',
  ): Promise<ConversationDocument> {
    if (!Types.ObjectId.isValid(shopId) || !Types.ObjectId.isValid(userId)) throw new ForbiddenException('Shop account required');
    if (!dto.subject?.trim() || !dto.initialMessage?.trim()) throw new BadRequestException('Subject and message required');
    const conversation = new this.conversationModel({
      shopId: new Types.ObjectId(shopId),
      adminUserId: new Types.ObjectId(userId),
      requesterRole,
      subject: dto.subject,
      type: dto.type || 'general',
      priority: dto.priority || 'normal',
      status: 'open',
      unreadCountSuperAdmin: 0,
    });

    const saved = await conversation.save();

    // If there's an initial message, create it
    if (dto.initialMessage) {
      await this.sendMessage(shopId, userId, requesterRole, {
        conversationId: (saved._id as any).toString(),
        content: dto.initialMessage,
      });
    }

    return (await this.conversationModel.findById(saved._id)) ?? saved;
  }

  // Send a message
  async sendMessage(
    shopId: string,
    senderId: string,
    senderType: 'admin' | 'cashier' | 'super_admin',
    dto: SendMessageDto,
  ): Promise<MessageDocument> {
    if (!Types.ObjectId.isValid(dto.conversationId) || !Types.ObjectId.isValid(senderId)) throw new BadRequestException('Invalid message identity');
    if (!dto.content?.trim()) throw new BadRequestException('Message required');
    const conversation = await this.conversationModel.findById(dto.conversationId);
    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    // Verify access
    this.assertThreadAccess(conversation,senderId,senderType,shopId);

    if (conversation.status === 'closed') throw new BadRequestException('This ticket is closed');
    const message = new this.messageModel({
      conversationId: new Types.ObjectId(dto.conversationId),
      senderId: new Types.ObjectId(senderId),
      senderType,
      content: dto.content,
      attachments: dto.attachments || [],
      status: 'sent',
      supportEmailState: 'queued',
      supportEmailVersion:2,
    });

    const saved = await message.save();

    // Update conversation with last message info
    const updateData: any = {
      lastMessageId: saved._id,
      lastMessageAt: new Date(),
      lastMessagePreview: dto.content.substring(0, 100),
      status: senderType !== 'super_admin' && ['resolved', 'pending'].includes(conversation.status) ? 'open' : conversation.status,
    };

    // Increment unread count for the other party
    if (senderType !== 'super_admin') {
      updateData.$inc = { unreadCountSuperAdmin: 1 };
    } else {
      updateData.$inc = { unreadCountAdmin: 1 };
    }

    await this.conversationModel.findByIdAndUpdate(dto.conversationId, updateData);

    return saved;
  }

  // Get conversations for shop admin
  async getAdminConversations(
    shopId: string,
    options: { status?: string; page?: number; limit?: number } = {},
    userId?:string,
    role:'admin'|'cashier'='admin',
  ) {
    const { status } = options;
    const page = Math.max(1, Math.min(10000, Number.isSafeInteger(options.page) ? options.page! : 1));
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(options.limit) ? options.limit! : 20));
    if(!Types.ObjectId.isValid(shopId))throw new ForbiddenException('Shop account required');
    const query: any = role==='cashier'?this.shopScope(shopId,userId??'',role):{shopId:new Types.ObjectId(shopId),requesterRole:{$ne:'cashier'}};
    if (status) query.status = status;

    const [conversations, total] = await Promise.all([
      this.conversationModel
        .find(query)
        .sort({ lastMessageAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.conversationModel.countDocuments(query),
    ]);

    return { conversations, total, page, limit, pages: Math.ceil(total / limit) };
  }

  // Get conversations for super admin
  async getSuperAdminConversations(
    options: { status?: string; priority?: string; page?: number; limit?: number } = {},
  ) {
    const { status, priority } = options;
    const page = Math.max(1, Math.min(10000, Number.isSafeInteger(options.page) ? options.page! : 1));
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(options.limit) ? options.limit! : 20));
    const query: any = {};
    if (status) query.status = status;
    if (priority) query.priority = priority;

    const [conversations, total] = await Promise.all([
      this.conversationModel
        .find(query)
        .sort({ lastMessageAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.conversationModel.countDocuments(query),
    ]);

    return { conversations, total, page, limit, pages: Math.ceil(total / limit) };
  }

  // Get messages for a conversation
  async getMessages(
    conversationId: string,
    userId: string,
    userType: 'admin' | 'cashier' | 'super_admin',
    shopId?: string,
    options: { page?: number; limit?: number } = {},
  ) {
    const page = Math.max(1, Math.min(10000, Number.isSafeInteger(options.page) ? options.page! : 1));
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(options.limit) ? options.limit! : 50));

    const conversation = await this.conversationModel.findById(conversationId);
    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    // Verify access
    this.assertThreadAccess(conversation,userId,userType,shopId);

    const [messages, total] = await Promise.all([
      this.messageModel
        .find({ conversationId: new Types.ObjectId(conversationId), deleted: { $ne: true } })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.messageModel.countDocuments({ 
        conversationId: new Types.ObjectId(conversationId), 
        deleted: { $ne: true } 
      }),
    ]);

    return { 
      messages: messages.reverse(), // Return in chronological order
      total, 
      page, 
      limit, 
      pages: Math.ceil(total / limit),
      conversation,
    };
  }

  // Mark messages as read
  async markAsRead(
    conversationId: string,
    userId: string,
    userType: 'admin' | 'cashier' | 'super_admin',
    shopId?: string,
  ) {
    const conversation = await this.conversationModel.findById(conversationId);
    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    this.assertThreadAccess(conversation,userId,userType,shopId);
    // Mark all unread messages from the other party as read
    const otherSenderType = userType === 'super_admin' ? {$in:['admin','cashier'] as ('admin'|'cashier')[]} : 'super_admin';
    await this.messageModel.updateMany(
      {
        conversationId: new Types.ObjectId(conversationId),
        senderType: otherSenderType,
        status: { $ne: 'read' },
      },
      {
        status: 'read',
        readAt: new Date(),
        readBy: new Types.ObjectId(userId),
      },
    );

    // Reset unread count
    const updateField = userType !== 'super_admin' ? 'unreadCountAdmin' : 'unreadCountSuperAdmin';
    // Do not erase a newer message's unread count if it arrived during this read.
    await this.conversationModel.updateOne({ _id: conversation._id, lastMessageId: conversation.lastMessageId ?? null }, { $set: { [updateField]: 0 } });

    return { success: true };
  }

  // Update conversation (super admin can assign, change status, etc.)
  async updateConversation(
    conversationId: string,
    dto: UpdateConversationDto,
  ): Promise<ConversationDocument> {
    const update: any = { ...dto };
    
    if (dto.status === 'resolved') {
      update.resolvedAt = new Date();
    }

    if (dto.superAdminId) {
      update.superAdminId = new Types.ObjectId(dto.superAdminId);
    }

    const conversation = await this.conversationModel.findByIdAndUpdate(
      conversationId,
      update,
      { new: true },
    );

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    return conversation;
  }

  // Get unread counts
  async getUnreadCount(userId: string, userType: 'admin' | 'cashier' | 'super_admin', shopId?: string) {
    if (userType !== 'super_admin' && !shopId) throw new ForbiddenException('Shop account required');
    if (userType !== 'super_admin' && shopId) {
      const result = await this.conversationModel.aggregate([
        { $match: this.shopScope(shopId,userId,userType) },
        { $group: { _id: null, total: { $sum: '$unreadCountAdmin' } } },
      ]);
      return { unreadCount: result[0]?.total || 0 };
    } else {
      const result = await this.conversationModel.aggregate([
        { $group: { _id: null, total: { $sum: '$unreadCountSuperAdmin' } } },
      ]);
      return { unreadCount: result[0]?.total || 0 };
    }
  }

  // Get single conversation
  async getConversation(conversationId: string): Promise<ConversationDocument | null> {
    return this.conversationModel.findById(conversationId);
  }
}
