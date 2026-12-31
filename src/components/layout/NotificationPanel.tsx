import * as React from 'react';
import { AlertCircle, BarChart3, Bell, CheckSquare, Clock, CopyCheck, MessageSquare } from 'lucide-react';
import { classifyFollowUp } from '@/src/lib/businessRules';
import type { PageId } from '@/src/lib/config';
import type { Lead, LeadFilters } from '@/src/lib/types';
import { communicationApi, type AppNotificationItem } from '@/src/services/communicationApi';
import { computeDupSet, isOpen, today } from '@/src/lib/utils';

interface NotificationPanelProps {
  leads: Lead[];
  unreadReportsCount: number;
  unreadCommCount?: number;
  onNavigate: (page: PageId) => void;
  onGoLeads: (patch: Partial<LeadFilters>) => void;
  onOpenConversation?: (conversationId: string) => void;
  onCommCountChange?: (count: number) => void;
}

export function NotificationPanel({
  leads,
  unreadReportsCount,
  unreadCommCount = 0,
  onNavigate,
  onGoLeads,
  onOpenConversation,
  onCommCountChange,
}: NotificationPanelProps) {
  const [open, setOpen] = React.useState(false);
  const [commAlerts, setCommAlerts] = React.useState<AppNotificationItem[]>([]);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const onOut = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOut);
    return () => document.removeEventListener('mousedown', onOut);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    communicationApi
      .listNotifications()
      .then((res) => {
        setCommAlerts(res.notifications.slice(0, 5));
        onCommCountChange?.(res.unreadCount);
      })
      .catch(() => {
        // user may have commAccess revoked; silently omit
      });
  }, [open, onCommCountChange]);

  const t = today();
  const overdue = leads.filter((l) => classifyFollowUp(l.nextFollowUp, isOpen(l), t) === 'overdue').length;
  const dueToday = leads.filter((l) => classifyFollowUp(l.nextFollowUp, isOpen(l), t) === 'due_today').length;
  const dupCount = computeDupSet(leads).size;
  const totalAlerts =
    (overdue > 0 ? 1 : 0) +
    (dueToday > 0 ? 1 : 0) +
    (unreadReportsCount > 0 ? 1 : 0) +
    (dupCount > 0 ? 1 : 0) +
    unreadCommCount;

  const handleOpenComm = async (n: AppNotificationItem) => {
    setOpen(false);
    if (!n.isRead) {
      communicationApi.markNotificationRead(n.id).catch(() => undefined);
    }
    if (onOpenConversation && n.referenceId) {
      onOpenConversation(n.referenceId);
    } else {
      onNavigate('communication');
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Notifications"
        className="relative w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
      >
        <Bell className="w-4 h-4" />
        {totalAlerts > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center px-1 tabular-nums">
            {totalAlerts > 99 ? '99+' : totalAlerts}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+8px)] w-[320px] bg-white border border-slate-200 rounded-xl shadow-popover z-50 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">Notifications</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onNavigate('notifications');
              }}
              className="text-[11px] font-semibold text-[var(--color-brand)] hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
          <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
            {commAlerts.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => handleOpenComm(n)}
                className={`w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer ${
                  n.isRead ? 'opacity-70' : 'bg-blue-50/40'
                }`}
              >
                {n.type === 'ack_required' || n.type === 'ack_reminder' ? (
                  <CheckSquare className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <MessageSquare className="w-4 h-4 text-[var(--color-brand)] shrink-0 mt-0.5" />
                )}
                <div className="text-xs min-w-0">
                  <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                    {!n.isRead && <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-brand)] shrink-0" />}
                    <span className="truncate">{n.title}</span>
                  </div>
                  <div className="text-slate-500 mt-0.5 line-clamp-2">{n.body}</div>
                </div>
              </button>
            ))}

            {overdue > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNavigate('followups');
                }}
                className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    {overdue} overdue follow-up{overdue === 1 ? '' : 's'}
                  </div>
                  <div className="text-slate-500 mt-0.5">Open Follow-ups to clear past-due calls.</div>
                </div>
              </button>
            )}
            {dueToday > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNavigate('followups');
                }}
                className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
              >
                <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    {dueToday} follow-up{dueToday === 1 ? '' : 's'} due today
                  </div>
                  <div className="text-slate-500 mt-0.5">Scheduled for today in business timezone.</div>
                </div>
              </button>
            )}
            {unreadReportsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNavigate('reports');
                }}
                className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
              >
                <BarChart3 className="w-4 h-4 text-[var(--color-brand)] shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    {unreadReportsCount} periodic report{unreadReportsCount === 1 ? '' : 's'} ready
                  </div>
                  <div className="text-slate-500 mt-0.5">Daily, weekly, monthly &amp; yearly snapshots.</div>
                </div>
              </button>
            )}
            {dupCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onGoLeads({ special: 'dupes', range: 'all' });
                }}
                className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-start gap-2.5 cursor-pointer"
              >
                <CopyCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    {dupCount} possible duplicate leads
                  </div>
                  <div className="text-slate-500 mt-0.5">Same phone number or email detected.</div>
                </div>
              </button>
            )}
            {totalAlerts === 0 && commAlerts.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                No notifications
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
