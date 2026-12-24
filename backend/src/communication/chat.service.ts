import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { FirebaseService } from '../common/firebase/firebase.service';
import { ConversationType, NotificationType } from '../common/types/domain.enums';
import { serializeDoc, toDate } from '../common/utils/firestore.util';
import { NotificationsService } from '../notifications/notifications.service';
import { CommunicationGateway } from './communication.gateway';
import {
  assertConversationMember,
  assertMeetingAccess,
  loadUserDirectoryMap,
} from './communication.helpers';
import {
  CreateConversationDto,
  EditMessageDto,
  SendMessageDto,
  UpdateConversationDto,
} from './dto/communication.dto';

const ALLOWED_COMM_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv',
  'text/plain',
]);

const ALLOWED_COMM_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.csv',
  '.txt',
]);

@Injectable()
export class ChatService {
  private readonly commUploadDir: string;
  private readonly maxBytes: number;

  constructor(
    private readonly firebase: FirebaseService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogsService,
    private readonly notifications: NotificationsService,
    private readonly gateway: CommunicationGateway,
  ) {
    const baseDir = path.resolve(
      this.config.get<string>('UPLOAD_DIR') || './storage/documents',
    );
    this.commUploadDir = path.join(baseDir, 'comm');
    this.maxBytes = Number(
      this.config.get('MAX_COMM_UPLOAD_BYTES') || 25 * 1024 * 1024,
    );
    fs.mkdirSync(this.commUploadDir, { recursive: true });
  }

  async getDirectory(actor: AuthUser) {
    const dirMap = await loadUserDirectoryMap(this.firebase);
    const rolesSnap = await this.firebase.db.collection('roles').limit(20).get();
    const roleMap = new Map<number, string>();
    for (const r of rolesSnap.docs) {
      const d = r.data();
      roleMap.set(Number(d.id), String(d.name || d.code || ''));
    }

    return Array.from(dirMap.values())
      .filter((u) => u.isActive)
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        designation: u.designation,
        roleCode: u.roleCode,
        roleName: roleMap.get(u.roleId) || u.roleCode,
        isCurrentUser: u.id === actor.id,
      }));
  }

  private hydrateConversation(
    conv: Record<string, any>,
    userMap: Map<number, any>,
    actorId: number,
  ): Record<string, any> {
    const participantIds = Array.isArray(conv.participantIds)
      ? conv.participantIds.map(Number)
      : [];
    const participants = participantIds
      .map((pid) => userMap.get(pid))
      .filter(Boolean)
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        designation: u.designation,
        roleCode: u.roleCode,
      }));

    const otherUser =
      conv.type === ConversationType.DIRECT
        ? participants.find((p) => p.id !== actorId) || participants[0] || null
        : null;

    const unreadCounts = (conv.unreadCounts || {}) as Record<string, number>;
    return {
      ...conv,
      participants,
      displayName:
        conv.type === ConversationType.DIRECT
          ? otherUser?.name || 'Direct Conversation'
          : conv.name || 'Group Conversation',
      unreadCount: Number(unreadCounts[String(actorId)] || 0),
    };
  }

  async listConversations(actor: AuthUser, search?: string) {
    const db = this.firebase.db;
    const [convSnap, userMap] = await Promise.all([
      db
        .collection('conversations')
        .where('participantIds', 'array-contains', actor.id)
        .limit(100)
        .get(),
      loadUserDirectoryMap(this.firebase),
    ]);

    let items = convSnap.docs
      .map((d) => this.hydrateConversation({ id: d.id, ...serializeDoc(d.data()) }, userMap, actor.id))
      .sort((a, b) => {
        const at = a.lastMessageAt ? toDate(a.lastMessageAt).getTime() : toDate(a.createdAt).getTime();
        const bt = b.lastMessageAt ? toDate(b.lastMessageAt).getTime() : toDate(b.createdAt).getTime();
        return bt - at;
      });

    if (search) {
      const needle = search.trim().toLowerCase();
      items = items.filter(
        (c) =>
          String(c.displayName || '').toLowerCase().includes(needle) ||
          String(c.lastMessageText || '').toLowerCase().includes(needle) ||
          c.participants.some((p: { name: string }) => p.name.toLowerCase().includes(needle)),
      );
    }

    return items;
  }

  async createConversation(dto: CreateConversationDto, actor: AuthUser, ip?: string) {
    const db = this.firebase.db;
    const userMap = await loadUserDirectoryMap(this.firebase);

    const uniqueIds = Array.from(
      new Set([actor.id, ...(dto.participantIds || []).map(Number)].filter((id) => id > 0)),
    );

    for (const pid of uniqueIds) {
      const u = userMap.get(pid);
      if (!u || !u.isActive) {
        throw new BadRequestException(`Participant user #${pid} is invalid or inactive`);
      }
    }

    if (dto.type === ConversationType.DIRECT) {
      if (uniqueIds.length !== 2) {
        throw new BadRequestException('A direct conversation requires exactly one other participant');
      }
      const sorted = [...uniqueIds].sort((a, b) => a - b);
      const directKey = `dm:${sorted[0]}:${sorted[1]}`;
      const existingSnap = await db
        .collection('conversations')
        .where('directKey', '==', directKey)
        .limit(1)
        .get();

      if (!existingSnap.empty) {
        const doc = existingSnap.docs[0];
        return this.hydrateConversation({ id: doc.id, ...serializeDoc(doc.data()) }, userMap, actor.id);
      }

      const now = new Date();
      const id = randomUUID();
      const record = {
        id,
        type: ConversationType.DIRECT,
        directKey,
        name: null,
        description: null,
        participantIds: sorted,
        adminIds: sorted,
        createdById: actor.id,
        lastMessageText: null,
        lastMessageAt: null,
        lastMessageById: null,
        lastMessageByName: null,
        unreadCounts: Object.fromEntries(sorted.map((pid) => [String(pid), 0])),
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('conversations').doc(id).set(record);
      await this.audit.log({
        userId: actor.id,
        userName: actor.name,
        action: 'CONVERSATION_CREATED',
        entityType: 'conversation',
        entityId: id,
        summary: `Started direct conversation with ${userMap.get(sorted.find((x) => x !== actor.id)!)?.name}`,
        ipAddress: ip,
      });

      const hydrated = this.hydrateConversation(record, userMap, actor.id);
      this.gateway.emitToUsers(sorted, 'chat:conversation', hydrated);
      return hydrated;
    }

    // GROUP conversation
    if (!dto.name || !dto.name.trim()) {
      throw new BadRequestException('Group name is required');
    }
    if (uniqueIds.length < 2) {
      throw new BadRequestException('Select at least one other participant for a group conversation');
    }

    const now = new Date();
    const id = randomUUID();
    const record = {
      id,
      type: ConversationType.GROUP,
      directKey: null,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      participantIds: uniqueIds,
      adminIds: [actor.id],
      createdById: actor.id,
      lastMessageText: null,
      lastMessageAt: null,
      lastMessageById: null,
      lastMessageByName: null,
      unreadCounts: Object.fromEntries(uniqueIds.map((pid) => [String(pid), 0])),
      createdAt: now,
      updatedAt: now,
    };

    await db.collection('conversations').doc(id).set(record);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'GROUP_CONVERSATION_CREATED',
      entityType: 'conversation',
      entityId: id,
      summary: `Created group chat "${record.name}" (${uniqueIds.length} members)`,
      ipAddress: ip,
    });

    const others = uniqueIds.filter((pid) => pid !== actor.id);
    await Promise.all(
      others.map((uid) =>
        this.notifications.notifyUser({
          userId: uid,
          type: NotificationType.GROUP_INVITE,
          title: `Added to group: ${record.name}`,
          message: `${actor.name} added you to "${record.name}".`,
          entityType: 'conversation',
          entityId: id,
        }),
      ),
    );

    const hydrated = this.hydrateConversation(record, userMap, actor.id);
    this.gateway.emitToUsers(uniqueIds, 'chat:conversation', hydrated);
    return hydrated;
  }

  async updateConversation(
    conversationId: string,
    dto: UpdateConversationDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const { ref, conv, participantIds } = await assertConversationMember(
      this.firebase,
      conversationId,
      actor.id,
    );

    if (conv.type !== ConversationType.GROUP) {
      throw new BadRequestException('Only group conversations can be updated');
    }

    const adminIds = Array.isArray(conv.adminIds) ? conv.adminIds.map(Number) : [];
    if (!adminIds.includes(actor.id) && actor.roleCode !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only a group administrator can update group settings or members');
    }

    const userMap = await loadUserDirectoryMap(this.firebase);
    const nextParticipants = new Set<number>(participantIds);

    if (dto.addParticipantIds?.length) {
      for (const pid of dto.addParticipantIds.map(Number)) {
        const u = userMap.get(pid);
        if (!u || !u.isActive) {
          throw new BadRequestException(`User #${pid} is invalid or inactive`);
        }
        nextParticipants.add(pid);
      }
    }

    if (dto.removeParticipantIds?.length) {
      for (const pid of dto.removeParticipantIds.map(Number)) {
        if (pid === Number(conv.createdById)) {
          throw new BadRequestException('The group creator cannot be removed');
        }
        nextParticipants.delete(pid);
      }
    }

    if (nextParticipants.size < 2) {
      throw new BadRequestException('A group must have at least 2 participants');
    }

    const finalIds = Array.from(nextParticipants);
    const prevUnread = (conv.unreadCounts || {}) as Record<string, number>;
    const nextUnread = Object.fromEntries(
      finalIds.map((pid) => [String(pid), Number(prevUnread[String(pid)] || 0)]),
    );

    const updates: Record<string, unknown> = {
      participantIds: finalIds,
      unreadCounts: nextUnread,
      updatedAt: new Date(),
    };
    if (dto.name !== undefined) updates.name = dto.name.trim();
    if (dto.description !== undefined) updates.description = dto.description.trim() || null;

    await ref.update(updates);
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'GROUP_CONVERSATION_UPDATED',
      entityType: 'conversation',
      entityId: conversationId,
      summary: `Updated group conversation "${updates.name || conv.name}"`,
      ipAddress: ip,
    });

    const newlyAdded = finalIds.filter((pid) => !participantIds.includes(pid) && pid !== actor.id);
    await Promise.all(
      newlyAdded.map((uid) =>
        this.notifications.notifyUser({
          userId: uid,
          type: NotificationType.GROUP_INVITE,
          title: `Added to group: ${String(updates.name || conv.name)}`,
          message: `${actor.name} added you to the group conversation.`,
          entityType: 'conversation',
          entityId: conversationId,
        }),
      ),
    );

    const updatedSnap = await ref.get();
    const hydrated = this.hydrateConversation(
      { id: updatedSnap.id, ...serializeDoc(updatedSnap.data()!) },
      userMap,
      actor.id,
    );
    this.gateway.emitToUsers(finalIds, 'chat:conversation', hydrated);
    return hydrated;
  }

  async getMessages(
    conversationId: string,
    actor: AuthUser,
    cursor?: string,
    limit = 30,
  ) {
    const { ref } = await assertConversationMember(this.firebase, conversationId, actor.id);
    const pageLimit = Math.min(50, Math.max(1, Number(limit) || 30));

    let q: FirebaseFirestore.Query = ref
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(pageLimit + 1);

    if (cursor) {
      const cursorSnap = await ref.collection('messages').doc(cursor).get();
      if (cursorSnap.exists) {
        q = q.startAfter(cursorSnap);
      }
    }

    const snap = await q.get();
    const hasMore = snap.docs.length > pageLimit;
    const docs = hasMore ? snap.docs.slice(0, pageLimit) : snap.docs;
    const items = docs
      .map((d) => ({ id: d.id, ...serializeDoc(d.data()) }))
      .reverse();

    return {
      items,
      hasMore,
      nextCursor: hasMore ? docs[docs.length - 1].id : null,
    };
  }

  async sendMessage(
    conversationId: string,
    dto: SendMessageDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const { ref: convRef, conv, participantIds } = await assertConversationMember(
      this.firebase,
      conversationId,
      actor.id,
    );

    const bodyText = dto.body?.trim() || '';
    const attachmentIds = Array.isArray(dto.attachmentIds) ? dto.attachmentIds : [];
    if (!bodyText && attachmentIds.length === 0) {
      throw new BadRequestException('Message text or attachment is required');
    }

    let replyToPreview: { id: string; senderName: string; body: string } | null = null;
    if (dto.replyToId) {
      const replySnap = await convRef.collection('messages').doc(dto.replyToId).get();
      if (!replySnap.exists) {
        throw new BadRequestException('Referenced reply message was not found in this conversation');
      }
      const rd = replySnap.data()!;
      replyToPreview = {
        id: replySnap.id,
        senderName: String(rd.senderName || ''),
        body: String(rd.body || '[Attachment]').slice(0, 140),
      };
    }

    const attachments: Array<{
      attachmentId: string;
      originalName: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    for (const attId of attachmentIds) {
      const attSnap = await this.firebase.db.collection('communication_attachments').doc(attId).get();
      if (!attSnap.exists) {
        throw new BadRequestException(`Attachment ${attId} not found`);
      }
      const att = attSnap.data()!;
      if (att.scope !== 'CONVERSATION' || att.conversationId !== conversationId) {
        throw new ForbiddenException('Attachment does not belong to this conversation');
      }
      if (Number(att.uploadedById) !== actor.id) {
        throw new ForbiddenException('You can only attach files you uploaded');
      }
      attachments.push({
        attachmentId: attSnap.id,
        originalName: String(att.originalName),
        mimeType: String(att.mimeType),
        sizeBytes: Number(att.sizeBytes),
      });
    }

    const now = new Date();
    const msgId = randomUUID();
    const messageRecord = {
      id: msgId,
      conversationId,
      senderId: actor.id,
      senderName: actor.name,
      senderDesignation: actor.designation,
      body: bodyText,
      replyToId: replyToPreview ? replyToPreview.id : null,
      replyToPreview,
      attachments,
      deliveredToIds: [actor.id],
      readByIds: [actor.id],
      editedAt: null,
      deletedAt: null,
      deletedById: null,
      createdAt: now,
      updatedAt: now,
    };

    const previewText = bodyText
      ? bodyText.slice(0, 140)
      : `Shared ${attachments.length} file${attachments.length > 1 ? 's' : ''}: ${attachments[0]?.originalName || ''}`;

    const prevUnread = (conv.unreadCounts || {}) as Record<string, number>;
    const nextUnread: Record<string, number> = {};
    for (const pid of participantIds) {
      nextUnread[String(pid)] =
        pid === actor.id ? 0 : Number(prevUnread[String(pid)] || 0) + 1;
    }

    const batch = this.firebase.db.batch();
    batch.set(convRef.collection('messages').doc(msgId), messageRecord);
    batch.update(convRef, {
      lastMessageText: previewText,
      lastMessageAt: now,
      lastMessageById: actor.id,
      lastMessageByName: actor.name,
      unreadCounts: nextUnread,
      updatedAt: now,
    });
    await batch.commit();

    this.gateway.emitToConversation(conversationId, 'chat:message', messageRecord);
    this.gateway.emitToUsers(participantIds, 'chat:conversation-updated', {
      conversationId,
      lastMessageText: previewText,
      lastMessageAt: now.toISOString(),
      lastMessageById: actor.id,
      lastMessageByName: actor.name,
      unreadCounts: nextUnread,
    });

    const recipients = participantIds.filter((pid) => pid !== actor.id);
    const notifType =
      attachments.length > 0 ? NotificationType.DOCUMENT_SHARED : NotificationType.CHAT_MESSAGE;
    const convLabel =
      conv.type === ConversationType.GROUP ? String(conv.name || 'Group Chat') : actor.name;

    await Promise.all(
      recipients.map((uid) =>
        this.notifications.notifyUser({
          userId: uid,
          type: notifType,
          title:
            attachments.length > 0
              ? `Document shared in ${convLabel}`
              : `New message from ${actor.name}`,
          message: previewText,
          entityType: 'conversation',
          entityId: conversationId,
        }),
      ),
    );

    if (attachments.length > 0) {
      await this.audit.log({
        userId: actor.id,
        userName: actor.name,
        action: 'CHAT_DOCUMENT_SHARED',
        entityType: 'conversation',
        entityId: conversationId,
        summary: `Shared ${attachments.length} attachment(s) in conversation`,
        ipAddress: ip,
      });
    }

    return messageRecord;
  }

  async markConversationRead(conversationId: string, actor: AuthUser) {
    const { ref: convRef, conv, participantIds } = await assertConversationMember(
      this.firebase,
      conversationId,
      actor.id,
    );

    const prevUnread = (conv.unreadCounts || {}) as Record<string, number>;
    const nextUnread = { ...prevUnread, [String(actor.id)]: 0 };
    await convRef.update({ unreadCounts: nextUnread, updatedAt: new Date() });

    const recentSnap = await convRef
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(25)
      .get();

    if (!recentSnap.empty) {
      const batch = this.firebase.db.batch();
      let dirty = false;
      for (const d of recentSnap.docs) {
        const readBy = Array.isArray(d.data().readByIds) ? d.data().readByIds.map(Number) : [];
        if (!readBy.includes(actor.id)) {
          batch.update(d.ref, {
            readByIds: FieldValue.arrayUnion(actor.id),
            deliveredToIds: FieldValue.arrayUnion(actor.id),
          });
          dirty = true;
        }
      }
      if (dirty) await batch.commit();
    }

    this.gateway.emitToConversation(conversationId, 'chat:read', {
      conversationId,
      userId: actor.id,
      readAt: new Date().toISOString(),
    });
    this.gateway.emitToUsers(participantIds, 'chat:unread-cleared', {
      conversationId,
      userId: actor.id,
    });
    return { success: true };
  }

  async editMessage(
    conversationId: string,
    messageId: string,
    dto: EditMessageDto,
    actor: AuthUser,
    ip?: string,
  ) {
    const { ref: convRef } = await assertConversationMember(
      this.firebase,
      conversationId,
      actor.id,
    );
    const msgRef = convRef.collection('messages').doc(messageId);
    const snap = await msgRef.get();
    if (!snap.exists) throw new NotFoundException('Message not found');

    const msg = snap.data()!;
    if (msg.deletedAt) throw new BadRequestException('Deleted messages cannot be edited');
    if (Number(msg.senderId) !== actor.id) {
      throw new ForbiddenException('You can only edit your own messages');
    }

    const now = new Date();
    const updatedBody = dto.body.trim();
    await msgRef.update({ body: updatedBody, editedAt: now, updatedAt: now });
    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'CHAT_MESSAGE_EDITED',
      entityType: 'message',
      entityId: messageId,
      summary: `Edited message in conversation ${conversationId}`,
      ipAddress: ip,
    });

    const payload = { id: messageId, ...serializeDoc(msg), body: updatedBody, editedAt: now, updatedAt: now };
    this.gateway.emitToConversation(conversationId, 'chat:message-updated', payload);
    return payload;
  }

  async deleteMessage(
    conversationId: string,
    messageId: string,
    actor: AuthUser,
    ip?: string,
  ) {
    const { ref: convRef, conv } = await assertConversationMember(
      this.firebase,
      conversationId,
      actor.id,
    );
    const msgRef = convRef.collection('messages').doc(messageId);
    const snap = await msgRef.get();
    if (!snap.exists) throw new NotFoundException('Message not found');

    const msg = snap.data()!;
    const adminIds = Array.isArray(conv.adminIds) ? conv.adminIds.map(Number) : [];
    const isGroupAdmin = conv.type === ConversationType.GROUP && adminIds.includes(actor.id);
    if (Number(msg.senderId) !== actor.id && !isGroupAdmin) {
      throw new ForbiddenException('You can only delete your own messages');
    }

    const now = new Date();
    await msgRef.update({
      body: '[Message deleted]',
      attachments: [],
      deletedAt: now,
      deletedById: actor.id,
      updatedAt: now,
    });

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'CHAT_MESSAGE_DELETED',
      entityType: 'message',
      entityId: messageId,
      summary: `Deleted message in conversation ${conversationId}`,
      ipAddress: ip,
    });

    const payload = {
      id: messageId,
      conversationId,
      body: '[Message deleted]',
      attachments: [],
      deletedAt: now,
      deletedById: actor.id,
    };
    this.gateway.emitToConversation(conversationId, 'chat:message-deleted', payload);
    return { success: true };
  }

  async uploadAttachment(
    scope: 'CONVERSATION' | 'MEETING',
    targetId: string,
    file: Express.Multer.File,
    actor: AuthUser,
    ip?: string,
  ) {
    if (!file) throw new BadRequestException('File is required');
    if (file.size > this.maxBytes) {
      throw new BadRequestException(
        `File exceeds maximum allowed size (${Math.round(this.maxBytes / (1024 * 1024))}MB)`,
      );
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_COMM_MIME_TYPES.has(file.mimetype) || !ALLOWED_COMM_EXTENSIONS.has(ext)) {
      throw new BadRequestException(`Unsupported file format: ${file.mimetype}`);
    }

    if (scope === 'CONVERSATION') {
      await assertConversationMember(this.firebase, targetId, actor.id);
    } else {
      await assertMeetingAccess(this.firebase, Number(targetId), actor, {
        requireParticipantForPrivate: true,
      });
    }

    const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const storageKey = `${randomUUID()}${safeExt}`;
    const fullPath = path.join(this.commUploadDir, storageKey);
    await fs.promises.writeFile(fullPath, file.buffer);

    const id = randomUUID();
    const now = new Date();
    const record = {
      id,
      scope,
      conversationId: scope === 'CONVERSATION' ? targetId : null,
      meetingId: scope === 'MEETING' ? Number(targetId) : null,
      originalName: file.originalname.slice(0, 250),
      storageKey,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      uploadedById: actor.id,
      uploadedByName: actor.name,
      createdAt: now,
    };

    try {
      await this.firebase.db.collection('communication_attachments').doc(id).set(record);
      if (scope === 'MEETING') {
        await this.firebase.db
          .collection('meetings')
          .doc(String(Number(targetId)))
          .update({
            attachmentIds: FieldValue.arrayUnion(id),
            updatedAt: now,
          });
        this.gateway.emitToMeeting(Number(targetId), 'meeting:attachment', record);
      }
      await this.audit.log({
        userId: actor.id,
        userName: actor.name,
        action: 'COMM_ATTACHMENT_UPLOADED',
        entityType: scope === 'CONVERSATION' ? 'conversation' : 'meeting',
        entityId: targetId,
        summary: `Uploaded private attachment "${record.originalName}"`,
        ipAddress: ip,
      });
      return record;
    } catch (err) {
      await fs.promises.unlink(fullPath).catch(() => undefined);
      throw err;
    }
  }

  async listConversationDocuments(conversationId: string, actor: AuthUser) {
    await assertConversationMember(this.firebase, conversationId, actor.id);
    const snap = await this.firebase.db
      .collection('communication_attachments')
      .where('conversationId', '==', conversationId)
      .limit(100)
      .get();
    return snap.docs
      .map((d) => serializeDoc(d.data()))
      .sort((a, b) => toDate(b.createdAt).getTime() - toDate(a.createdAt).getTime());
  }

  async getAttachmentDownload(attachmentId: string, actor: AuthUser, ip?: string) {
    const snap = await this.firebase.db
      .collection('communication_attachments')
      .doc(attachmentId)
      .get();
    if (!snap.exists) throw new NotFoundException('Attachment not found');

    const att = serializeDoc(snap.data()!);
    if (att.scope === 'CONVERSATION' && att.conversationId) {
      await assertConversationMember(this.firebase, String(att.conversationId), actor.id);
    } else if (att.scope === 'MEETING' && att.meetingId) {
      await assertMeetingAccess(this.firebase, Number(att.meetingId), actor, {
        requireParticipantForPrivate: true,
      });
    } else {
      throw new ForbiddenException('Unauthorized attachment scope');
    }

    const fullPath = path.join(this.commUploadDir, path.basename(String(att.storageKey)));
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Attachment file not found on storage');
    }

    await this.audit.log({
      userId: actor.id,
      userName: actor.name,
      action: 'COMM_ATTACHMENT_DOWNLOADED',
      entityType: 'attachment',
      entityId: attachmentId,
      summary: `Accessed private attachment "${att.originalName}"`,
      ipAddress: ip,
    });

    return {
      meta: {
        originalName: String(att.originalName),
        mimeType: String(att.mimeType),
      },
      stream: fs.createReadStream(fullPath),
    };
  }
}
