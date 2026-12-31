import * as React from 'react';
import {
  Bell,
  CheckCircle2,
  CheckSquare,
  Download,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  communicationApi,
  type CommRecipient,
  type ConversationDetail,
  type ConversationListItem,
} from '@/src/services/communicationApi';
import type { PermissionMap } from '@/src/lib/permissions';
import { cn, fmtD } from '@/src/lib/utils';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { FieldLabel, Input, SelectNative, Textarea } from '@/src/components/ui/input';

const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super Admin',
  director: 'Director',
  marketing_manager: 'Marketing Manager',
  seo_manager: 'SEO Manager',
  executive: 'Executive',
};

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const MAX_ATTACHMENT_BYTES = 1024 * 1024; // 1MB

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return `${fmtD(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

interface CommunicationPageProps {
  permissions: PermissionMap | null;
  initialConversationId?: string | null;
  onClearInitialConversation?: () => void;
  onUnreadCountChange?: (count: number) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function CommunicationPage({
  permissions,
  initialConversationId,
  onClearInitialConversation,
  onUnreadCountChange,
  onNotify,
}: CommunicationPageProps) {
  const [tab, setTab] = React.useState<'inbox' | 'sent' | 'pending_ack' | 'history'>('inbox');
  const [search, setSearch] = React.useState('');
  const [priorityFilter, setPriorityFilter] = React.useState('');
  const [readFilter, setReadFilter] = React.useState('');
  const [conversations, setConversations] = React.useState<ConversationListItem[]>([]);
  const [effectivePerms, setEffectivePerms] = React.useState<PermissionMap | null>(permissions);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [pendingAckCount, setPendingAckCount] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [forbidden, setForbidden] = React.useState(false);
  const [error, setError] = React.useState('');

  const [selectedId, setSelectedId] = React.useState<string | null>(initialConversationId || null);
  const [detail, setDetail] = React.useState<ConversationDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [replyBody, setReplyBody] = React.useState('');
  const [replyAttachment, setReplyAttachment] = React.useState<{ name: string; mime: string; dataBase64: string } | null>(null);
  const [sendingReply, setSendingReply] = React.useState(false);
  const [acknowledging, setAcknowledging] = React.useState(false);
  const [reminding, setReminding] = React.useState(false);

  // Compose Modal
  const [composeOpen, setComposeOpen] = React.useState(false);
  const [recipients, setRecipients] = React.useState<CommRecipient[]>([]);
  const [allowedModes, setAllowedModes] = React.useState({
    everyone: false,
    role: false,
    selected: false,
    individual: false,
  });
  const [cSubject, setCSubject] = React.useState('');
  const [cBody, setCBody] = React.useState('');
  const [cMode, setCMode] = React.useState<'everyone' | 'role' | 'selected' | 'individual'>('individual');
  const [cRoles, setCRoles] = React.useState<string[]>([]);
  const [cRecipientIds, setCRecipientIds] = React.useState<string[]>([]);
  const [cPriority, setCPriority] = React.useState<'normal' | 'high' | 'urgent'>('normal');
  const [cAckRequired, setCAckRequired] = React.useState(false);
  const [cAttachment, setCAttachment] = React.useState<{ name: string; mime: string; dataBase64: string } | null>(null);
  const [creating, setCreating] = React.useState(false);

  const canCompose = Boolean(
    allowedModes.everyone || allowedModes.role || allowedModes.selected || allowedModes.individual,
  );

  const loadRecipients = React.useCallback(async () => {
    try {
      const res = await communicationApi.getRecipients();
      setRecipients(res.recipients);
      setAllowedModes(res.allowedModes);
      setEffectivePerms(res.permissions);
      const firstMode = (['everyone', 'role', 'selected', 'individual'] as const).find(
        (m) => res.allowedModes[m],
      );
      if (firstMode) setCMode(firstMode);
    } catch {
      // handled by list call if forbidden
    }
  }, []);

  const loadList = React.useCallback(async () => {
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      const res = await communicationApi.listConversations({
        tab,
        q: search.trim() || undefined,
        priority: priorityFilter || undefined,
        readStatus: readFilter || undefined,
      });
      setConversations(res.conversations);
      setUnreadCount(res.unreadCount);
      setPendingAckCount(res.pendingAckCount);
      setEffectivePerms(res.permissions);
      onUnreadCountChange?.(res.unreadCount);
    } catch (e) {
      const msg = (e as Error).message || 'Could not load communication threads.';
      if (/permission|forbidden|403/i.test(msg)) setForbidden(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [tab, search, priorityFilter, readFilter, onUnreadCountChange]);

  React.useEffect(() => {
    void loadRecipients();
  }, [loadRecipients]);

  React.useEffect(() => {
    void loadList();
  }, [loadList]);

  React.useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
      onClearInitialConversation?.();
    }
  }, [initialConversationId, onClearInitialConversation]);

  const openThread = React.useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await communicationApi.getConversation(id);
      setDetail(res.conversation);
      // Automatically mark as read (STRICTLY separate from Acknowledge)
      if (res.conversation.myStatus && !res.conversation.myStatus.readAt) {
        await communicationApi.markRead(id).catch(() => undefined);
        void loadList();
      }
    } catch (e) {
      onNotify((e as Error).message || 'Could not open conversation.', 'error');
    } finally {
      setDetailLoading(false);
    }
  }, [loadList, onNotify]);

  React.useEffect(() => {
    if (selectedId) {
      void openThread(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: { name: string; mime: string; dataBase64: string } | null) => void,
  ) => {
    const file = e.target.files?.[0];
    if (!file) {
      setter(null);
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      onNotify('Attachment must be 1 MB or smaller.', 'error');
      e.target.value = '';
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      onNotify('Unsupported file type. Allowed: PNG, JPEG, PDF, TXT, CSV, XLSX, DOCX.', 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setter({ name: file.name, mime: file.type, dataBase64: base64 });
    };
    reader.readAsDataURL(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cSubject.trim() || !cBody.trim()) {
      onNotify('Subject and message body are required.', 'error');
      return;
    }
    if (cMode === 'role' && cRoles.length === 0) {
      onNotify('Select at least one target role.', 'error');
      return;
    }
    if ((cMode === 'selected' || cMode === 'individual') && cRecipientIds.length === 0) {
      onNotify('Select at least one recipient.', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await communicationApi.createConversation({
        subject: cSubject.trim(),
        body: cBody.trim(),
        recipientMode: cMode,
        targetRoles: cMode === 'role' ? cRoles : undefined,
        recipientIds: cMode === 'selected' || cMode === 'individual' ? cRecipientIds : undefined,
        priority: cPriority,
        acknowledgementRequired: cAckRequired,
        attachment: cAttachment || undefined,
      });
      setComposeOpen(false);
      setCSubject('');
      setCBody('');
      setCRoles([]);
      setCRecipientIds([]);
      setCPriority('normal');
      setCAckRequired(false);
      setCAttachment(null);
      onNotify('Message sent.');
      setSelectedId(res.conversation.id);
      setDetail(res.conversation);
      await loadList();
    } catch (err) {
      onNotify((err as Error).message || 'Failed to send message.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !replyBody.trim()) return;
    setSendingReply(true);
    try {
      const res = await communicationApi.reply(detail.id, {
        body: replyBody.trim(),
        attachment: replyAttachment || undefined,
      });
      setDetail(res.conversation);
      setReplyBody('');
      setReplyAttachment(null);
      onNotify('Reply sent.');
      void loadList();
    } catch (err) {
      onNotify((err as Error).message || 'Failed to send reply.', 'error');
    } finally {
      setSendingReply(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!detail) return;
    setAcknowledging(true);
    try {
      const res = await communicationApi.acknowledge(detail.id);
      setDetail(res.conversation);
      onNotify('Message acknowledged.');
      void loadList();
    } catch (err) {
      onNotify((err as Error).message || 'Could not acknowledge message.', 'error');
    } finally {
      setAcknowledging(false);
    }
  };

  const handleRemind = async () => {
    if (!detail) return;
    setReminding(true);
    try {
      const res = await communicationApi.sendReminder(detail.id);
      onNotify(`Acknowledgement reminder sent to ${res.reminded} recipient(s).`);
      void openThread(detail.id);
    } catch (err) {
      onNotify((err as Error).message || 'Could not send reminder.', 'error');
    } finally {
      setReminding(false);
    }
  };

  if (forbidden) {
    return (
      <Card className="max-w-lg mx-auto my-12">
        <CardContent className="p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900">Communication Disabled</h2>
          <p className="text-sm text-slate-500">
            Super Admin has disabled <strong>Can access Communication</strong> for your account.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Communication
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Shared internal messaging across all roles with threaded replies, explicit acknowledgements, and read tracking.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={() => void loadList()} disabled={loading}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            Refresh
          </Button>
          {canCompose && (
            <Button size="sm" onClick={() => setComposeOpen(true)}>
              <Plus className="w-4 h-4" />
              Compose Message
            </Button>
          )}
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'inbox' as const, label: 'Inbox', badge: unreadCount },
            { id: 'sent' as const, label: 'Sent', badge: 0 },
            { id: 'pending_ack' as const, label: 'Pending Acknowledgements', badge: pendingAckCount },
            ...(effectivePerms?.commViewHistory ? [{ id: 'history' as const, label: 'History', badge: 0 }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors',
                tab === t.id
                  ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              )}
            >
              {t.label}
              {t.badge > 0 && (
                <span
                  className={cn(
                    'px-1.5 rounded-full text-[10px] font-bold tabular-nums',
                    tab === t.id ? 'bg-white/25 text-white' : 'bg-red-100 text-red-700',
                  )}
                >
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search subject or message…"
              className="pl-8 h-8 text-xs w-[190px]"
            />
          </div>
          <SelectNative value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className="h-8 text-xs w-[120px]">
            <option value="">All priority</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </SelectNative>
          <SelectNative value={readFilter} onChange={(e) => setReadFilter(e.target.value)} className="h-8 text-xs w-[115px]">
            <option value="">All status</option>
            <option value="unread">Unread</option>
            <option value="read">Read</option>
          </SelectNative>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{error}</div>
      )}

      {/* Split Inbox & Thread Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[520px]">
        {/* Conversation List */}
        <Card className="lg:col-span-5 overflow-hidden flex flex-col">
          <div className="divide-y divide-slate-100 overflow-y-auto max-h-[640px]">
            {loading && conversations.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-400">Loading messages…</p>
            ) : conversations.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-2">
                <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-medium text-slate-600">No conversations in this view.</p>
                {canCompose && (
                  <p className="text-[11px] text-slate-400">Use Compose Message to start a thread.</p>
                )}
              </div>
            ) : (
              conversations.map((c) => {
                const isActive = selectedId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={cn(
                      'w-full text-left p-3.5 transition-colors cursor-pointer space-y-1.5',
                      isActive ? 'bg-blue-50/70' : c.isUnread ? 'bg-slate-50/90 hover:bg-slate-100/70' : 'hover:bg-slate-50',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-1.5">
                        {c.isUnread && <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] shrink-0" />}
                        <span className={cn('text-xs truncate', c.isUnread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800')}>
                          {c.subject}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap tabular-nums">
                        {fmtD(c.lastMessageAt)}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-500 line-clamp-1">
                      {c.lastMessage ? `${c.lastMessage.senderName}: ${c.lastMessage.preview}` : '—'}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[10px] text-slate-500">
                        From {c.createdByName}
                      </span>
                      {c.priority !== 'normal' && (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                            c.priority === 'urgent' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800',
                          )}
                        >
                          {c.priority}
                        </span>
                      )}
                      {c.myAckPending && (
                        <span className="rounded bg-amber-100 text-amber-900 px-1.5 py-0.5 text-[10px] font-semibold inline-flex items-center gap-0.5">
                          <CheckSquare className="w-2.5 h-2.5" /> Ack Required
                        </span>
                      )}
                      {c.myAcknowledgedAt && (
                        <span className="rounded bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold">
                          Acknowledged
                        </span>
                      )}
                      {c.recipientStats && (
                        <span className="ml-auto text-[10px] text-slate-500 tabular-nums">
                          Read {c.recipientStats.read}/{c.recipientStats.total}
                          {c.acknowledgementRequired
                            ? ` · Ack ${c.recipientStats.acknowledged}/${c.recipientStats.total}`
                            : ''}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>

        {/* Thread Viewer */}
        <Card className="lg:col-span-7 flex flex-col overflow-hidden">
          {!selectedId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-slate-400 space-y-2">
              <MessageSquare className="w-10 h-10 text-slate-200" />
              <p className="text-sm font-medium text-slate-500">Select a conversation to read</p>
              <p className="text-xs">Opening a message marks it as Read. Acknowledgement always requires clicking the Acknowledge button.</p>
            </div>
          ) : detailLoading ? (
            <div className="flex-1 flex items-center justify-center p-10 text-xs text-slate-400">Loading thread…</div>
          ) : detail ? (
            <div className="flex flex-col h-full">
              {/* Thread Header */}
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] text-slate-400">{detail.conversationCode}</span>
                      {detail.priority !== 'normal' && (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                            detail.priority === 'urgent' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800',
                          )}
                        >
                          {detail.priority}
                        </span>
                      )}
                    </div>
                    <h2 className="font-display text-base font-bold text-slate-900 mt-0.5">{detail.subject}</h2>
                    <p className="text-[11px] text-slate-500">
                      Started by <strong>{detail.createdByName}</strong> ({ROLE_LABEL[detail.createdByRole] || detail.createdByRole}) ·{' '}
                      {fmtDateTime(detail.createdAt)} · To: {detail.recipientMode === 'everyone' ? 'Everyone' : detail.recipientMode === 'role' ? detail.targetRoles.map((r) => ROLE_LABEL[r] || r).join(', ') : `${detail.participants.filter((p) => !p.isSender).length} recipient(s)`}
                    </p>
                  </div>

                  {/* Separate Explicit Acknowledge Button */}
                  {detail.acknowledgementRequired && detail.myStatus && !detail.myStatus.isSender && (
                    detail.myStatus.acknowledgedAt ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Acknowledged
                      </span>
                    ) : (
                      <Button size="sm" onClick={handleAcknowledge} disabled={acknowledging} className="shrink-0">
                        <CheckSquare className="w-3.5 h-3.5" />
                        {acknowledging ? 'Saving…' : 'Acknowledge'}
                      </Button>
                    )
                  )}
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 max-h-[380px]">
                {detail.messages.map((m) => (
                  <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-900">{m.senderName}</span>
                        <span className="text-[10px] text-slate-400">({ROLE_LABEL[m.senderRole] || m.senderRole})</span>
                        {m.messageCode && (
                          <span className="font-mono text-[10px] text-slate-400">{m.messageCode}</span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 tabular-nums">{fmtDateTime(m.sentAt)}</span>
                    </div>
                    <p className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">{m.body}</p>
                    {m.attachment && (
                      <a
                        href={m.attachment.downloadUrl}
                        download={m.attachment.name}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-[var(--color-brand)] hover:bg-blue-50 mt-1"
                      >
                        <Paperclip className="w-3 h-3" />
                        {m.attachment.name} ({Math.ceil(m.attachment.size / 1024)} KB)
                        <Download className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>

              {/* Acknowledgement Report (Sender / Super Admin / commViewAckReports) */}
              {detail.canSeeAckReport && detail.ackSummary && (
                <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[var(--color-brand)]" />
                      Read &amp; Acknowledgement Report
                      <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                        ({detail.ackSummary.read}/{detail.ackSummary.total} read · {detail.ackSummary.unread} unread
                        {detail.acknowledgementRequired
                          ? ` · ${detail.ackSummary.acknowledged}/${detail.ackSummary.total} acknowledged · ${detail.ackSummary.pendingAck} pending`
                          : ''})
                      </span>
                    </div>
                    {detail.acknowledgementRequired && detail.ackSummary.pendingAck > 0 && (
                      <Button size="sm" variant="outline" onClick={handleRemind} disabled={reminding} className="h-7 text-[11px]">
                        <Bell className="w-3 h-3" />
                        {reminding ? 'Sending…' : 'Send Reminder'}
                      </Button>
                    )}
                  </div>
                  <div className="max-h-[120px] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {detail.participants
                      .filter((p) => !p.isSender)
                      .map((p) => (
                        <div key={p.userId} className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-medium text-slate-900 truncate block">{p.userName}</span>
                            <span className="text-[10px] text-slate-400">{ROLE_LABEL[p.userRole] || p.userRole}</span>
                          </div>
                          <div className="text-right shrink-0 text-[10px]">
                            <div className={p.readAt ? 'text-blue-700' : 'text-slate-400'}>
                              {p.readAt ? `Read ${fmtD(p.readAt)}` : 'Unread'}
                            </div>
                            {detail.acknowledgementRequired && (
                              <div className={p.acknowledgedAt ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-medium'}>
                                {p.acknowledgedAt ? `Ack ${fmtD(p.acknowledgedAt)}` : 'Pending Ack'}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Reply Composer */}
              {detail.canReply ? (
                <form onSubmit={handleReply} className="border-t border-slate-200 p-4 space-y-2 bg-white">
                  <Textarea
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write a reply to this thread…"
                    className="min-h-[64px] text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer hover:text-slate-900">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>{replyAttachment ? replyAttachment.name : 'Attach file (max 1 MB)'}</span>
                      <input type="file" className="sr-only" onChange={(e) => handleFileChange(e, setReplyAttachment)} />
                    </label>
                    <Button type="submit" size="sm" disabled={sendingReply || !replyBody.trim()}>
                      <Send className="w-3.5 h-3.5" />
                      {sendingReply ? 'Sending…' : 'Send Reply'}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="border-t border-slate-200 px-5 py-3 text-[11px] text-slate-500 bg-slate-50">
                  Replies are disabled for your account on this thread.
                </div>
              )}
            </div>
          ) : null}
        </Card>
      </div>

      {/* Compose Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setComposeOpen(false);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-2xl animate-fade-in">
            <div className="sticky top-0 bg-white px-6 py-4 border-b border-slate-100 flex items-center justify-between z-10">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">Compose Message</h2>
                <p className="text-xs text-slate-500">Send internal communication to permitted recipients.</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setComposeOpen(false)} aria-label="Close">
                <X className="w-4 h-4" />
              </Button>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4">
              {/* Recipient Mode */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">Send To</span>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    { id: 'everyone' as const, label: 'Everyone' },
                    { id: 'role' as const, label: 'By Role' },
                    { id: 'selected' as const, label: 'Selected Employees' },
                    { id: 'individual' as const, label: 'Individual' },
                  ]).map((m) =>
                    allowedModes[m.id] ? (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setCMode(m.id);
                          setCRecipientIds([]);
                          setCRoles([]);
                        }}
                        className={cn(
                          'rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer',
                          cMode === m.id
                            ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                        )}
                      >
                        {m.label}
                      </button>
                    ) : null,
                  )}
                </div>
              </div>

              {cMode === 'role' && (
                <div className="flex flex-wrap gap-2">
                  {['director', 'marketing_manager', 'seo_manager', 'executive', 'super_admin'].map((r) => (
                    <label key={r} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cRoles.includes(r)}
                        onChange={() =>
                          setCRoles((prev) =>
                            prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r],
                          )
                        }
                      />
                      {ROLE_LABEL[r] || r}
                    </label>
                  ))}
                </div>
              )}

              {cMode === 'individual' && (
                <FieldLabel>
                  <span>Select Employee *</span>
                  <SelectNative
                    value={cRecipientIds[0] || ''}
                    onChange={(e) => setCRecipientIds(e.target.value ? [e.target.value] : [])}
                  >
                    <option value="">Choose recipient…</option>
                    {recipients.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({ROLE_LABEL[r.role] || r.role})
                      </option>
                    ))}
                  </SelectNative>
                </FieldLabel>
              )}

              {cMode === 'selected' && (
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    Select Employees ({cRecipientIds.length} selected)
                  </span>
                  <div className="max-h-[140px] overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {recipients.map((r) => (
                      <label key={r.id} className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={cRecipientIds.includes(r.id)}
                          onChange={() =>
                            setCRecipientIds((prev) =>
                              prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id],
                            )
                          }
                        />
                        <span className="font-medium text-slate-900">{r.name}</span>
                        <span className="text-[10px] text-slate-400 ml-auto">{ROLE_LABEL[r.role] || r.role}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <FieldLabel>
                <span>Title / Subject *</span>
                <Input
                  value={cSubject}
                  onChange={(e) => setCSubject(e.target.value)}
                  placeholder="e.g. Monthly follow-up target reminder"
                  required
                />
              </FieldLabel>

              <FieldLabel>
                <span>Message *</span>
                <Textarea
                  value={cBody}
                  onChange={(e) => setCBody(e.target.value)}
                  placeholder="Write your announcement or message…"
                  className="min-h-[100px]"
                  required
                />
              </FieldLabel>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <FieldLabel>
                  <span>Priority</span>
                  <SelectNative value={cPriority} onChange={(e) => setCPriority(e.target.value as 'normal' | 'high' | 'urgent')}>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </SelectNative>
                </FieldLabel>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cAckRequired}
                    onChange={(e) => setCAckRequired(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Require explicit acknowledgement
                </label>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer hover:text-slate-900">
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{cAttachment ? cAttachment.name : 'Attach safe file (PNG, JPEG, PDF, TXT, CSV, XLSX, DOCX · max 1 MB)'}</span>
                  <input type="file" className="sr-only" onChange={(e) => handleFileChange(e, setCAttachment)} />
                </label>
                {cAttachment && (
                  <button type="button" onClick={() => setCAttachment(null)} className="text-red-600 hover:underline cursor-pointer">
                    Remove
                  </button>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={() => setComposeOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  <Send className="w-4 h-4" />
                  {creating ? 'Sending…' : 'Send Message'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
