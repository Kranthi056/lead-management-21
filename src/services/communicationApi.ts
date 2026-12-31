import type { PermissionMap } from '../lib/permissions';

async function req<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options?.headers ?? {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export interface CommRecipient {
  id: string;
  userCode: string;
  name: string;
  email: string;
  role: string;
}

export interface ConversationListItem {
  id: string;
  conversationCode: string;
  subject: string;
  createdById: string;
  createdByName: string;
  createdByRole: string;
  recipientMode: 'everyone' | 'role' | 'selected' | 'individual';
  targetRoles: string[];
  priority: 'normal' | 'high' | 'urgent';
  acknowledgementRequired: boolean;
  messageCount: number;
  lastMessage: {
    id: string;
    messageCode: string;
    senderName: string;
    senderRole: string;
    preview: string;
    hasAttachment: boolean;
    sentAt: string;
  } | null;
  lastMessageAt: string;
  createdAt: string;
  isParticipant: boolean;
  isUnread: boolean;
  myReadAt: string | null;
  myAcknowledgedAt: string | null;
  myAckPending: boolean;
  recipientStats: {
    total: number;
    read: number;
    unread: number;
    acknowledged: number;
    pendingAck: number;
  } | null;
  recipientNamesPreview: string[];
  recipientCount: number;
}

export interface ConversationDetail {
  id: string;
  conversationCode: string;
  subject: string;
  createdById: string;
  createdByName: string;
  createdByRole: string;
  recipientMode: string;
  targetRoles: string[];
  priority: 'normal' | 'high' | 'urgent';
  acknowledgementRequired: boolean;
  createdAt: string;
  lastMessageAt: string;
  canReply: boolean;
  canSeeAckReport: boolean;
  myStatus: {
    isSender: boolean;
    readAt: string | null;
    acknowledgedAt: string | null;
    needsAck: boolean;
  } | null;
  participants: Array<{
    userId: string;
    userName: string;
    userRole: string;
    isSender: boolean;
    readAt?: string | null;
    acknowledgedAt?: string | null;
    reminderSentAt?: string | null;
  }>;
  ackSummary: {
    total: number;
    read: number;
    unread: number;
    acknowledged: number;
    pendingAck: number;
  } | null;
  messages: Array<{
    id: string;
    messageCode: string;
    senderId: string;
    senderName: string;
    senderRole: string;
    body: string;
    attachment: {
      name: string;
      mime: string;
      size: number;
      downloadUrl: string;
    } | null;
    sentAt: string;
    parentMessageId: string | null;
  }>;
}

export interface AppNotificationItem {
  id: string;
  type: 'new_message' | 'new_reply' | 'ack_required' | 'ack_reminder';
  title: string;
  body: string;
  linkPage: string;
  referenceId: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export const communicationApi = {
  getRecipients() {
    return req<{
      recipients: CommRecipient[];
      allowedModes: { everyone: boolean; role: boolean; selected: boolean; individual: boolean };
      permissions: PermissionMap;
    }>('/api/communication/recipients');
  },
  listConversations(params: Record<string, string | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    return req<{
      conversations: ConversationListItem[];
      unreadCount: number;
      pendingAckCount: number;
      permissions: PermissionMap;
    }>(`/api/communication/conversations?${qs.toString()}`);
  },
  getConversation(id: string) {
    return req<{ conversation: ConversationDetail }>(`/api/communication/conversations/${encodeURIComponent(id)}`);
  },
  createConversation(payload: {
    subject: string;
    body: string;
    recipientMode: 'everyone' | 'role' | 'selected' | 'individual';
    targetRoles?: string[];
    recipientIds?: string[];
    priority?: 'normal' | 'high' | 'urgent';
    acknowledgementRequired?: boolean;
    attachment?: { name: string; mime: string; dataBase64: string };
  }) {
    return req<{ conversation: ConversationDetail }>('/api/communication/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  reply(id: string, payload: { body: string; attachment?: { name: string; mime: string; dataBase64: string } }) {
    return req<{ conversation: ConversationDetail }>(`/api/communication/conversations/${encodeURIComponent(id)}/replies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  markRead(id: string) {
    return req<{ ok: boolean }>(`/api/communication/conversations/${encodeURIComponent(id)}/read`, { method: 'POST' });
  },
  acknowledge(id: string) {
    return req<{ conversation: ConversationDetail }>(`/api/communication/conversations/${encodeURIComponent(id)}/acknowledge`, {
      method: 'POST',
    });
  },
  sendReminder(id: string) {
    return req<{ ok: boolean; reminded: number }>(`/api/communication/conversations/${encodeURIComponent(id)}/remind`, {
      method: 'POST',
    });
  },
  listNotifications() {
    return req<{ notifications: AppNotificationItem[]; unreadCount: number }>('/api/communication/notifications');
  },
  markNotificationRead(id: string) {
    return req<{ ok: boolean }>(`/api/communication/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
  },
  markAllNotificationsRead() {
    return req<{ ok: boolean }>('/api/communication/notifications/read-all', { method: 'POST' });
  },
};
