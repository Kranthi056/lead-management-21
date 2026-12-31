import { prisma } from '../lib/prisma.ts';
import { permissionService } from './permissionService.ts';
import { auditService } from './auditService.ts';
import type { PublicUserDTO } from './authService.ts';

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);
const MAX_ATTACHMENT_BYTES = 1024 * 1024; // 1 MB safe inline cap

const VALID_PRIORITIES = new Set(['normal', 'high', 'urgent']);
const VALID_MODES = new Set(['everyone', 'role', 'selected', 'individual']);
const VALID_RECIPIENT_ROLES = new Set(['super_admin', 'director', 'marketing_manager', 'seo_manager', 'executive']);

async function nextCode(prefix: string, countFn: () => Promise<number>): Promise<string> {
  const count = await countFn();
  const rnd = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${String(count + 1).padStart(4, '0')}-${rnd}`;
}

function sanitizeAttachment(raw?: {
  name?: string;
  mime?: string;
  dataBase64?: string;
}): { name: string; mime: string; size: number; data: string } {
  if (!raw || !raw.dataBase64 || !raw.name) {
    return { name: '', mime: '', size: 0, data: '' };
  }
  const mime = String(raw.mime || '').trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIMES.has(mime)) {
    throw Object.assign(
      new Error('Unsupported attachment type. Allowed: PDF, PNG, JPG, TXT, CSV, Excel.'),
      { status: 400 },
    );
  }
  const cleanB64 = String(raw.dataBase64).replace(/^data:[^;]+;base64,/, '').trim();
  const approxBytes = Math.floor((cleanB64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_ATTACHMENT_BYTES) {
    throw Object.assign(new Error('Attachment must be smaller than 1 MB.'), { status: 400 });
  }
  const safeName = String(raw.name)
    .replace(/[/\\:*?"<>|]/g, '_')
    .trim()
    .slice(0, 120);
  return { name: safeName || 'attachment', mime, size: approxBytes, data: cleanB64 };
}

async function createNotificationSafe(input: {
  dedupeKey: string;
  userId: string;
  type: 'new_message' | 'new_reply' | 'ack_required' | 'ack_reminder';
  title: string;
  body: string;
  referenceId: string;
}) {
  try {
    await prisma.appNotification.create({
      data: {
        dedupeKey: input.dedupeKey,
        userId: input.userId,
        type: input.type,
        title: input.title.slice(0, 180),
        body: input.body.slice(0, 300),
        linkPage: 'communication',
        referenceId: input.referenceId,
      },
    });
  } catch (err) {
    // Unique constraint on dedupeKey prevents duplicate notifications silently
    if ((err as { code?: string }).code !== 'P2002') {
      console.error('Notification insert failed:', (err as Error).message);
    }
  }
}

export const communicationService = {
  async listRecipients(actor: PublicUserDTO) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.commAccess) {
      throw Object.assign(new Error('Communication access is disabled for your account.'), { status: 403 });
    }
    const users = await prisma.user.findMany({
      where: { status: 'active' },
      select: { id: true, userCode: true, name: true, email: true, role: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    return {
      recipients: users.filter((u) => u.id !== actor.id),
      allowedModes: {
        everyone: actor.role === 'super_admin' || perms.commSendEveryone,
        role: actor.role === 'super_admin' || perms.commSendByRole,
        selected: actor.role === 'super_admin' || perms.commSendSelected,
        individual: actor.role === 'super_admin' || perms.commSendIndividual,
      },
      permissions: perms,
    };
  },

  async createConversation(
    actor: PublicUserDTO,
    input: {
      subject: string;
      body: string;
      recipientMode: string;
      targetRoles?: string[];
      recipientIds?: string[];
      priority?: string;
      acknowledgementRequired?: boolean;
      attachment?: { name?: string; mime?: string; dataBase64?: string };
    },
    ipAddress: string,
  ) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.commAccess) {
      throw Object.assign(new Error('You do not have access to Communication.'), { status: 403 });
    }

    const mode = String(input.recipientMode || 'individual');
    if (!VALID_MODES.has(mode)) {
      throw Object.assign(new Error('Invalid recipient mode.'), { status: 400 });
    }

    // Strict backend enforcement of send permissions
    if (actor.role !== 'super_admin') {
      if (mode === 'everyone' && !perms.commSendEveryone) {
        throw Object.assign(new Error('You do not have permission to message everyone.'), { status: 403 });
      }
      if (mode === 'role' && !perms.commSendByRole) {
        throw Object.assign(new Error('You do not have permission to send role-wise messages.'), { status: 403 });
      }
      if (mode === 'selected' && !perms.commSendSelected) {
        throw Object.assign(new Error('You do not have permission to message selected employees.'), { status: 403 });
      }
      if (mode === 'individual' && !perms.commSendIndividual) {
        throw Object.assign(new Error('You do not have permission to send individual messages.'), { status: 403 });
      }
    }

    const subject = String(input.subject || '').trim();
    const body = String(input.body || '').trim();
    if (subject.length < 2) throw Object.assign(new Error('Message title is required.'), { status: 400 });
    if (body.length < 1) throw Object.assign(new Error('Message content is required.'), { status: 400 });

    const priority = VALID_PRIORITIES.has(String(input.priority)) ? String(input.priority) : 'normal';
    const attachment = sanitizeAttachment(input.attachment);

    // Resolve recipient user records
    let targetUsers: Array<{ id: string; name: string; role: string }> = [];
    const targetRoles: string[] = [];

    if (mode === 'everyone') {
      targetUsers = await prisma.user.findMany({
        where: { status: 'active', id: { not: actor.id } },
        select: { id: true, name: true, role: true },
      });
    } else if (mode === 'role') {
      const roles = (input.targetRoles || []).filter((r) => VALID_RECIPIENT_ROLES.has(r));
      if (roles.length === 0) {
        throw Object.assign(new Error('Select at least one valid recipient role.'), { status: 400 });
      }
      targetRoles.push(...roles);
      targetUsers = await prisma.user.findMany({
        where: { status: 'active', role: { in: roles }, id: { not: actor.id } },
        select: { id: true, name: true, role: true },
      });
    } else {
      const ids = [...new Set((input.recipientIds || []).filter((id) => id && id !== actor.id))];
      if (ids.length === 0) {
        throw Object.assign(new Error('Select at least one recipient.'), { status: 400 });
      }
      const chosenIds = mode === 'individual' ? [ids[0]] : ids;
      targetUsers = await prisma.user.findMany({
        where: { status: 'active', id: { in: chosenIds } },
        select: { id: true, name: true, role: true },
      });
    }

    if (targetUsers.length === 0) {
      throw Object.assign(new Error('No active recipients match your selection.'), { status: 400 });
    }

    const now = new Date();
    const conversationCode = await nextCode('CONV', () => prisma.communicationConversation.count());
    const messageCode = await nextCode('MSG', () => prisma.communicationMessage.count());
    const ackRequired = Boolean(input.acknowledgementRequired);

    const created = await prisma.$transaction(async (tx) => {
      const conv = await tx.communicationConversation.create({
        data: {
          conversationCode,
          subject: subject.slice(0, 200),
          createdById: actor.id,
          createdByName: actor.name,
          createdByRole: actor.role,
          recipientMode: mode,
          targetRolesJson: JSON.stringify(targetRoles),
          priority,
          acknowledgementRequired: ackRequired,
          lastMessageAt: now,
        },
      });

      const participantRows = [
        {
          conversationId: conv.id,
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          isSender: true,
          readAt: now,
          acknowledgedAt: ackRequired ? now : null,
        },
        ...targetUsers.map((u) => ({
          conversationId: conv.id,
          userId: u.id,
          userName: u.name,
          userRole: u.role,
          isSender: false,
          readAt: null,
          acknowledgedAt: null,
        })),
      ];

      await tx.communicationParticipant.createMany({ data: participantRows });

      const msg = await tx.communicationMessage.create({
        data: {
          messageCode,
          conversationId: conv.id,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          body: body.slice(0, 8000),
          attachmentName: attachment.name,
          attachmentMime: attachment.mime,
          attachmentSize: attachment.size,
          attachmentData: attachment.data,
          sentAt: now,
        },
      });

      return { conv, msg };
    });

    // Generate deduplicated notifications for recipients
    await Promise.all(
      targetUsers.map((u) =>
        createNotificationSafe({
          dedupeKey: `${ackRequired ? 'ack_req' : 'new_msg'}:${created.msg.id}:${u.id}`,
          userId: u.id,
          type: ackRequired ? 'ack_required' : 'new_message',
          title: ackRequired
            ? `Acknowledgement required: ${created.conv.subject}`
            : `New message: ${created.conv.subject}`,
          body: `From ${actor.name}: ${body.slice(0, 120)}`,
          referenceId: created.conv.id,
        }),
      ),
    );

    await auditService.log({
      event: 'message_sent',
      module: 'communication',
      recordId: created.conv.id,
      actorUserId: actor.id,
      actorEmail: actor.email,
      details: {
        conversationCode: created.conv.conversationCode,
        messageCode: created.msg.messageCode,
        recipientMode: mode,
        recipientCount: targetUsers.length,
        targetRoles,
        priority,
        acknowledgementRequired: ackRequired,
        hasAttachment: Boolean(attachment.name),
      },
      ipAddress,
    });

    return this.getConversation(actor, created.conv.id);
  },

  async listConversations(
    actor: PublicUserDTO,
    filters?: {
      box?: string; // inbox | sent | history | pending_ack
      q?: string;
      sender?: string;
      role?: string;
      readStatus?: string; // all | read | unread
      ackStatus?: string; // all | required | pending | acknowledged
      from?: string;
      to?: string;
    },
  ) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.commAccess) {
      throw Object.assign(new Error('You do not have access to Communication.'), { status: 403 });
    }

    const box = filters?.box || 'inbox';
    const isAdminOversight = actor.role === 'super_admin' && (box === 'history' || box === 'all');

    if (box === 'history' && actor.role !== 'super_admin' && !perms.commViewHistory) {
      throw Object.assign(new Error('You do not have permission to view communication history.'), { status: 403 });
    }

    const where: Record<string, unknown> = {};
    if (!isAdminOversight) {
      where.participants = { some: { userId: actor.id } };
    }
    if (box === 'sent') {
      where.createdById = actor.id;
    }
    if (box === 'pending_ack') {
      where.acknowledgementRequired = true;
    }

    const conversations = await prisma.communicationConversation.findMany({
      where,
      orderBy: { lastMessageAt: 'desc' },
      include: {
        participants: true,
        messages: {
          orderBy: { sentAt: 'desc' },
          take: 1,
          select: {
            id: true,
            messageCode: true,
            senderId: true,
            senderName: true,
            senderRole: true,
            body: true,
            attachmentName: true,
            sentAt: true,
          },
        },
        _count: { select: { messages: true } },
      },
      take: 200,
    });

    const q = (filters?.q || '').trim().toLowerCase();
    const senderQ = (filters?.sender || '').trim().toLowerCase();
    const roleFilter = filters?.role && filters.role !== 'all' ? filters.role : '';
    const readStatus = filters?.readStatus && filters.readStatus !== 'all' ? filters.readStatus : '';
    const ackStatus = filters?.ackStatus && filters.ackStatus !== 'all' ? filters.ackStatus : '';

    const items = conversations
      .map((c) => {
        const myPart = c.participants.find((p) => p.userId === actor.id) || null;
        const recipients = c.participants.filter((p) => !p.isSender);
        const readCount = recipients.filter((p) => Boolean(p.readAt)).length;
        const ackCount = recipients.filter((p) => Boolean(p.acknowledgedAt)).length;
        const pendingAckCount = c.acknowledgementRequired ? Math.max(0, recipients.length - ackCount) : 0;
        const isUnread = Boolean(myPart && !myPart.readAt);
        const myAckPending = Boolean(c.acknowledgementRequired && myPart && !myPart.isSender && !myPart.acknowledgedAt);
        const lastMsg = c.messages[0] || null;
        const canSeeSummary =
          actor.role === 'super_admin' || c.createdById === actor.id || perms.commViewAckReports;

        return {
          id: c.id,
          conversationCode: c.conversationCode,
          subject: c.subject,
          createdById: c.createdById,
          createdByName: c.createdByName,
          createdByRole: c.createdByRole,
          recipientMode: c.recipientMode,
          targetRoles: (() => {
            try {
              return JSON.parse(c.targetRolesJson) as string[];
            } catch {
              return [];
            }
          })(),
          priority: c.priority,
          acknowledgementRequired: c.acknowledgementRequired,
          messageCount: c._count.messages,
          lastMessage: lastMsg
            ? {
                id: lastMsg.id,
                messageCode: lastMsg.messageCode,
                senderName: lastMsg.senderName,
                senderRole: lastMsg.senderRole,
                preview: lastMsg.body.slice(0, 140),
                hasAttachment: Boolean(lastMsg.attachmentName),
                sentAt: lastMsg.sentAt.toISOString(),
              }
            : null,
          lastMessageAt: c.lastMessageAt.toISOString(),
          createdAt: c.createdAt.toISOString(),
          isParticipant: Boolean(myPart),
          isUnread,
          myReadAt: myPart?.readAt ? myPart.readAt.toISOString() : null,
          myAcknowledgedAt: myPart?.acknowledgedAt ? myPart.acknowledgedAt.toISOString() : null,
          myAckPending,
          recipientStats: canSeeSummary
            ? {
                total: recipients.length,
                read: readCount,
                unread: Math.max(0, recipients.length - readCount),
                acknowledged: ackCount,
                pendingAck: pendingAckCount,
              }
            : null,
          recipientNamesPreview: recipients.slice(0, 4).map((r) => r.userName),
          recipientCount: recipients.length,
        };
      })
      .filter((item) => {
        if (box === 'pending_ack' && !item.myAckPending && !(item.recipientStats && item.recipientStats.pendingAck > 0)) {
          return false;
        }
        if (senderQ && !item.createdByName.toLowerCase().includes(senderQ)) return false;
        if (roleFilter && item.createdByRole !== roleFilter && !item.targetRoles.includes(roleFilter)) return false;
        if (readStatus === 'unread' && !item.isUnread) return false;
        if (readStatus === 'read' && item.isUnread) return false;
        if (ackStatus === 'required' && !item.acknowledgementRequired) return false;
        if (ackStatus === 'pending' && !item.myAckPending && !(item.recipientStats && item.recipientStats.pendingAck > 0)) {
          return false;
        }
        if (ackStatus === 'acknowledged' && !item.myAcknowledgedAt) return false;
        if (filters?.from && item.createdAt.slice(0, 10) < filters.from) return false;
        if (filters?.to && item.createdAt.slice(0, 10) > filters.to) return false;
        if (q) {
          const hay = `${item.conversationCode} ${item.subject} ${item.createdByName} ${item.lastMessage?.preview || ''} ${item.recipientNamesPreview.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    return {
      conversations: items,
      unreadCount: items.filter((i) => i.isUnread).length,
      pendingAckCount: items.filter((i) => i.myAckPending).length,
      permissions: perms,
    };
  },

  async getConversation(actor: PublicUserDTO, conversationId: string) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.commAccess) {
      throw Object.assign(new Error('You do not have access to Communication.'), { status: 403 });
    }

    const conv = await prisma.communicationConversation.findUnique({
      where: { id: conversationId },
      include: {
        participants: { orderBy: [{ isSender: 'desc' }, { userName: 'asc' }] },
        messages: { orderBy: { sentAt: 'asc' } },
      },
    });
    if (!conv) throw Object.assign(new Error('Conversation not found.'), { status: 404 });

    const myPart = conv.participants.find((p) => p.userId === actor.id) || null;
    // Strict privacy: non-Super Admin users cannot open private conversations they are not a participant of
    if (actor.role !== 'super_admin' && !myPart) {
      throw Object.assign(new Error('You do not have access to this conversation.'), { status: 403 });
    }

    const canSeeAckReport =
      actor.role === 'super_admin' || conv.createdById === actor.id || perms.commViewAckReports;

    const recipients = conv.participants.filter((p) => !p.isSender);

    return {
      id: conv.id,
      conversationCode: conv.conversationCode,
      subject: conv.subject,
      createdById: conv.createdById,
      createdByName: conv.createdByName,
      createdByRole: conv.createdByRole,
      recipientMode: conv.recipientMode,
      targetRoles: (() => {
        try {
          return JSON.parse(conv.targetRolesJson) as string[];
        } catch {
          return [];
        }
      })(),
      priority: conv.priority,
      acknowledgementRequired: conv.acknowledgementRequired,
      createdAt: conv.createdAt.toISOString(),
      lastMessageAt: conv.lastMessageAt.toISOString(),
      canReply: actor.role === 'super_admin' || perms.commReply,
      canSeeAckReport,
      myStatus: myPart
        ? {
            isSender: myPart.isSender,
            readAt: myPart.readAt ? myPart.readAt.toISOString() : null,
            acknowledgedAt: myPart.acknowledgedAt ? myPart.acknowledgedAt.toISOString() : null,
            needsAck: conv.acknowledgementRequired && !myPart.isSender && !myPart.acknowledgedAt,
          }
        : null,
      participants: canSeeAckReport
        ? conv.participants.map((p) => ({
            userId: p.userId,
            userName: p.userName,
            userRole: p.userRole,
            isSender: p.isSender,
            readAt: p.readAt ? p.readAt.toISOString() : null,
            acknowledgedAt: p.acknowledgedAt ? p.acknowledgedAt.toISOString() : null,
            reminderSentAt: p.reminderSentAt ? p.reminderSentAt.toISOString() : null,
          }))
        : conv.participants.map((p) => ({
            userId: p.userId,
            userName: p.userName,
            userRole: p.userRole,
            isSender: p.isSender,
          })),
      ackSummary: canSeeAckReport
        ? {
            total: recipients.length,
            read: recipients.filter((r) => Boolean(r.readAt)).length,
            unread: recipients.filter((r) => !r.readAt).length,
            acknowledged: recipients.filter((r) => Boolean(r.acknowledgedAt)).length,
            pendingAck: conv.acknowledgementRequired ? recipients.filter((r) => !r.acknowledgedAt).length : 0,
          }
        : null,
      messages: conv.messages.map((m) => ({
        id: m.id,
        messageCode: m.messageCode,
        senderId: m.senderId,
        senderName: m.senderName,
        senderRole: m.senderRole,
        body: m.body,
        attachment: m.attachmentName
          ? {
              name: m.attachmentName,
              mime: m.attachmentMime,
              size: m.attachmentSize,
              downloadUrl: `/api/communication/messages/${encodeURIComponent(m.id)}/attachment`,
            }
          : null,
        sentAt: m.sentAt.toISOString(),
        parentMessageId: m.parentMessageId,
      })),
    };
  },

  async replyToConversation(
    actor: PublicUserDTO,
    conversationId: string,
    input: { body: string; attachment?: { name?: string; mime?: string; dataBase64?: string } },
    ipAddress: string,
  ) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && (!perms.commAccess || !perms.commReply)) {
      throw Object.assign(new Error('You do not have permission to reply to messages.'), { status: 403 });
    }

    const conv = await prisma.communicationConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true, messages: { orderBy: { sentAt: 'desc' }, take: 1 } },
    });
    if (!conv) throw Object.assign(new Error('Conversation not found.'), { status: 404 });

    const myPart = conv.participants.find((p) => p.userId === actor.id);
    if (actor.role !== 'super_admin' && !myPart) {
      throw Object.assign(new Error('You do not have access to this conversation.'), { status: 403 });
    }

    const body = String(input.body || '').trim();
    if (!body) throw Object.assign(new Error('Reply text is required.'), { status: 400 });

    const attachment = sanitizeAttachment(input.attachment);
    const now = new Date();
    const messageCode = await nextCode('MSG', () => prisma.communicationMessage.count());

    const reply = await prisma.$transaction(async (tx) => {
      const msg = await tx.communicationMessage.create({
        data: {
          messageCode,
          conversationId: conv.id,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          body: body.slice(0, 8000),
          attachmentName: attachment.name,
          attachmentMime: attachment.mime,
          attachmentSize: attachment.size,
          attachmentData: attachment.data,
          parentMessageId: conv.messages[0]?.id || null,
          sentAt: now,
        },
      });

      await tx.communicationConversation.update({
        where: { id: conv.id },
        data: { lastMessageAt: now },
      });

      // Mark other participants unread on the new reply (do NOT clear their explicit acknowledgement!)
      await tx.communicationParticipant.updateMany({
        where: { conversationId: conv.id, userId: { not: actor.id } },
        data: { readAt: null },
      });

      if (myPart) {
        await tx.communicationParticipant.update({
          where: { id: myPart.id },
          data: { readAt: now },
        });
      }

      return msg;
    });

    // Notify other participants once per reply
    const otherParticipants = conv.participants.filter((p) => p.userId !== actor.id);
    await Promise.all(
      otherParticipants.map((p) =>
        createNotificationSafe({
          dedupeKey: `reply:${reply.id}:${p.userId}`,
          userId: p.userId,
          type: 'new_reply',
          title: `New reply: ${conv.subject}`,
          body: `${actor.name}: ${body.slice(0, 120)}`,
          referenceId: conv.id,
        }),
      ),
    );

    await auditService.log({
      event: 'message_reply',
      module: 'communication',
      recordId: conv.id,
      actorUserId: actor.id,
      actorEmail: actor.email,
      details: {
        conversationCode: conv.conversationCode,
        messageCode: reply.messageCode,
        hasAttachment: Boolean(attachment.name),
      },
      ipAddress,
    });

    return this.getConversation(actor, conv.id);
  },

  async markRead(actor: PublicUserDTO, conversationId: string, ipAddress: string) {
    const conv = await prisma.communicationConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true },
    });
    if (!conv) throw Object.assign(new Error('Conversation not found.'), { status: 404 });

    const myPart = conv.participants.find((p) => p.userId === actor.id);
    if (!myPart) {
      if (actor.role === 'super_admin') return { ok: true };
      throw Object.assign(new Error('You do not have access to this conversation.'), { status: 403 });
    }

    if (!myPart.readAt) {
      await prisma.communicationParticipant.update({
        where: { id: myPart.id },
        data: { readAt: new Date() },
      });
      await auditService.log({
        event: 'message_read',
        module: 'communication',
        recordId: conv.id,
        actorUserId: actor.id,
        actorEmail: actor.email,
        details: { conversationCode: conv.conversationCode },
        ipAddress,
      });
    }

    // Mark related notifications as read
    await prisma.appNotification.updateMany({
      where: { userId: actor.id, referenceId: conv.id, isRead: false, type: { in: ['new_message', 'new_reply'] } },
      data: { isRead: true, readAt: new Date() },
    });

    return { ok: true };
  },

  async acknowledge(actor: PublicUserDTO, conversationId: string, ipAddress: string) {
    const conv = await prisma.communicationConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true },
    });
    if (!conv) throw Object.assign(new Error('Conversation not found.'), { status: 404 });

    const myPart = conv.participants.find((p) => p.userId === actor.id);
    if (!myPart) {
      throw Object.assign(new Error('You are not a recipient of this conversation.'), { status: 403 });
    }

    const now = new Date();
    await prisma.communicationParticipant.update({
      where: { id: myPart.id },
      data: {
        readAt: myPart.readAt || now,
        acknowledgedAt: myPart.acknowledgedAt || now,
      },
    });

    await prisma.appNotification.updateMany({
      where: { userId: actor.id, referenceId: conv.id, isRead: false },
      data: { isRead: true, readAt: now },
    });

    await auditService.log({
      event: 'message_acknowledged',
      module: 'communication',
      recordId: conv.id,
      actorUserId: actor.id,
      actorEmail: actor.email,
      details: { conversationCode: conv.conversationCode },
      ipAddress,
    });

    return this.getConversation(actor, conv.id);
  },

  async sendAckReminder(actor: PublicUserDTO, conversationId: string, ipAddress: string) {
    const perms = await permissionService.getEffectivePermissions(actor);
    const conv = await prisma.communicationConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true },
    });
    if (!conv) throw Object.assign(new Error('Conversation not found.'), { status: 404 });
    if (actor.role !== 'super_admin' && conv.createdById !== actor.id && !perms.commViewAckReports) {
      throw Object.assign(new Error('You do not have permission to send acknowledgement reminders.'), { status: 403 });
    }
    if (!conv.acknowledgementRequired) {
      throw Object.assign(new Error('This message does not require acknowledgement.'), { status: 400 });
    }

    const pending = conv.participants.filter((p) => !p.isSender && !p.acknowledgedAt);
    const todayKey = new Date().toISOString().slice(0, 10);

    await Promise.all(
      pending.map(async (p) => {
        await createNotificationSafe({
          dedupeKey: `ack_rem:${conv.id}:${p.userId}:${todayKey}`,
          userId: p.userId,
          type: 'ack_reminder',
          title: `Reminder: Acknowledge "${conv.subject}"`,
          body: `${actor.name} requested your acknowledgement on this message.`,
          referenceId: conv.id,
        });
        await prisma.communicationParticipant.update({
          where: { id: p.id },
          data: { reminderSentAt: new Date() },
        });
      }),
    );

    await auditService.log({
      event: 'ack_reminder_sent',
      module: 'communication',
      recordId: conv.id,
      actorUserId: actor.id,
      actorEmail: actor.email,
      details: { conversationCode: conv.conversationCode, pendingCount: pending.length },
      ipAddress,
    });

    return { ok: true, reminded: pending.length };
  },

  async getMessageAttachment(actor: PublicUserDTO, messageId: string) {
    const msg = await prisma.communicationMessage.findUnique({
      where: { id: messageId },
      include: { conversation: { include: { participants: true } } },
    });
    if (!msg || !msg.attachmentData) {
      throw Object.assign(new Error('Attachment not found.'), { status: 404 });
    }
    const isPart = msg.conversation.participants.some((p) => p.userId === actor.id);
    if (actor.role !== 'super_admin' && !isPart) {
      throw Object.assign(new Error('You do not have access to this attachment.'), { status: 403 });
    }
    return {
      name: msg.attachmentName,
      mime: msg.attachmentMime || 'application/octet-stream',
      buffer: Buffer.from(msg.attachmentData, 'base64'),
    };
  },

  async listNotifications(actor: PublicUserDTO) {
    const items = await prisma.appNotification.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return {
      notifications: items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        linkPage: n.linkPage,
        referenceId: n.referenceId,
        isRead: n.isRead,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      })),
      unreadCount: items.filter((n) => !n.isRead).length,
    };
  },

  async markNotificationRead(actor: PublicUserDTO, notificationId: string) {
    const n = await prisma.appNotification.findFirst({
      where: { id: notificationId, userId: actor.id },
    });
    if (!n) throw Object.assign(new Error('Notification not found.'), { status: 404 });
    await prisma.appNotification.update({
      where: { id: n.id },
      data: { isRead: true, readAt: new Date() },
    });
    return { ok: true };
  },

  async markAllNotificationsRead(actor: PublicUserDTO) {
    await prisma.appNotification.updateMany({
      where: { userId: actor.id, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { ok: true };
  },
};
