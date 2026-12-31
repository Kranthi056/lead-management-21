import * as React from 'react';
import { Bell, CheckCheck, CheckSquare, MessageSquare, RefreshCw } from 'lucide-react';
import { communicationApi, type AppNotificationItem } from '@/src/services/communicationApi';
import { cn, fmtD } from '@/src/lib/utils';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return `${fmtD(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

interface NotificationsPageProps {
  onOpenConversation: (conversationId: string) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function NotificationsPage({
  onOpenConversation,
  onUnreadCountChange,
}: NotificationsPageProps) {
  const [items, setItems] = React.useState<AppNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [filter, setFilter] = React.useState<'all' | 'unread'>('all');
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');

  const load = React.useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await communicationApi.listNotifications();
      setItems(res.notifications);
      setUnreadCount(res.unreadCount);
      onUnreadCountChange?.(res.unreadCount);
    } catch (e) {
      setError((e as Error).message || 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadCountChange]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleMarkRead = async (n: AppNotificationItem) => {
    if (!n.isRead) {
      await communicationApi.markNotificationRead(n.id).catch(() => undefined);
    }
    if (n.referenceId) {
      onOpenConversation(n.referenceId);
    } else {
      void load();
    }
  };

  const handleMarkAll = async () => {
    await communicationApi.markAllNotificationsRead().catch(() => undefined);
    void load();
  };

  const visible = filter === 'unread' ? items.filter((n) => !n.isRead) : items;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Notifications
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Deduplicated message, reply, acknowledgement request and reminder alerts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleMarkAll} disabled={unreadCount === 0}>
            <CheckCheck className="w-3.5 h-3.5" />
            Mark All Read ({unreadCount})
          </Button>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={cn(
            'rounded-lg border px-3 py-1 text-xs font-semibold cursor-pointer',
            filter === 'all' ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white' : 'border-slate-200 bg-white text-slate-600',
          )}
        >
          All ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={cn(
            'rounded-lg border px-3 py-1 text-xs font-semibold cursor-pointer',
            filter === 'unread' ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white' : 'border-slate-200 bg-white text-slate-600',
          )}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{error}</div>
      )}

      <Card className="overflow-hidden">
        <CardContent className="p-0 divide-y divide-slate-100">
          {loading && items.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-400">Loading notifications…</p>
          ) : visible.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-slate-400">
              <Bell className="w-8 h-8 text-slate-200 mx-auto" />
              <p className="text-xs font-medium text-slate-500">No notifications here.</p>
            </div>
          ) : (
            visible.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => void handleMarkRead(n)}
                className={cn(
                  'w-full text-left px-5 py-3.5 flex items-start gap-3 hover:bg-slate-50 cursor-pointer transition-colors',
                  !n.isRead && 'bg-blue-50/40',
                )}
              >
                <div
                  className={cn(
                    'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
                    n.type === 'ack_required' || n.type === 'ack_reminder'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-blue-100 text-[var(--color-brand)]',
                  )}
                >
                  {n.type === 'ack_required' || n.type === 'ack_reminder' ? (
                    <CheckSquare className="w-4 h-4" />
                  ) : (
                    <MessageSquare className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn('text-xs text-slate-900 truncate flex items-center gap-1.5', !n.isRead && 'font-bold')}>
                      {!n.isRead && <span className="w-2 h-2 rounded-full bg-[var(--color-brand)] shrink-0" />}
                      {n.title}
                    </span>
                    <span className="text-[10px] text-slate-400 whitespace-nowrap tabular-nums">
                      {fmtDateTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">{n.body}</p>
                </div>
              </button>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
