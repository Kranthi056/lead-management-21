import * as React from 'react';
import {
  Activity,
  Briefcase,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { directorApi, type EmployeeDetailData, type EmployeeOverviewRow } from '@/src/services/directorApi';
import { cn, fmtD } from '@/src/lib/utils';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input, SelectNative } from '@/src/components/ui/input';
import { StatusBadge } from '@/src/components/ui/crm-badges';

const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super Admin',
  director: 'Director',
  marketing_manager: 'Marketing Manager',
  seo_manager: 'SEO Manager',
  executive: 'Executive',
};

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending_invitation: 'bg-amber-50 text-amber-800 border-amber-200',
  inactive: 'bg-slate-100 text-slate-600 border-slate-200',
  deactivated: 'bg-red-50 text-red-700 border-red-200',
};

function fmtDateTime(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return `${fmtD(iso)} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

interface EmployeeOverviewPageProps {
  initialEmployeeId?: string | null;
  onClearInitialEmployee?: () => void;
  onOpenLead?: (leadId: string) => void;
}

export function EmployeeOverviewPage({
  initialEmployeeId,
  onClearInitialEmployee,
  onOpenLead,
}: EmployeeOverviewPageProps) {
  const [rows, setRows] = React.useState<EmployeeOverviewRow[]>([]);
  const [summary, setSummary] = React.useState({ total: 0, active: 0, pending: 0, inactive: 0 });
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [forbidden, setForbidden] = React.useState(false);

  const [query, setQuery] = React.useState('');
  const [roleFilter, setRoleFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');

  const [selectedId, setSelectedId] = React.useState<string | null>(initialEmployeeId || null);
  const [detail, setDetail] = React.useState<EmployeeDetailData | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState('');
  const [detailTab, setDetailTab] = React.useState<'overview' | 'leads' | 'activity' | 'followups' | 'schedule' | 'sheets' | 'campaigns'>('overview');

  const load = React.useCallback(async () => {
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      const res = await directorApi.getEmployees({
        role: roleFilter || undefined,
        status: statusFilter || undefined,
        q: query.trim() || undefined,
      });
      setRows(res.employees);
      setSummary(res.summary);
    } catch (e) {
      const msg = (e as Error).message || 'Could not load employees.';
      if (/permission|forbidden|403/i.test(msg)) setForbidden(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [roleFilter, statusFilter, query]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (initialEmployeeId) {
      setSelectedId(initialEmployeeId);
      onClearInitialEmployee?.();
    }
  }, [initialEmployeeId, onClearInitialEmployee]);

  React.useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    setDetailError('');
    setDetailTab('overview');
    directorApi
      .getEmployeeDetail(selectedId)
      .then((res) => setDetail(res))
      .catch((e) => setDetailError((e as Error).message || 'Could not load employee detail.'))
      .finally(() => setDetailLoading(false));
  }, [selectedId]);

  if (forbidden) {
    return (
      <Card className="max-w-lg mx-auto my-12">
        <CardContent className="p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900">Employee Overview Restricted</h2>
          <p className="text-sm text-slate-500">
            Super Admin has disabled <strong>View all employee accounts</strong> for your account.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Employee Overview
            </h1>
            <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-brand)]" />
              Read-only Directory
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Monitor employee accounts, assigned work, lead progress, follow-ups, meetings, visits and pending workloads. Passwords and credentials are never shown.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Employees</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-0.5">{summary.total}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Active</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-0.5">{summary.active}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Pending Activation</div>
          <div className="font-display text-2xl font-bold text-amber-700 tabular-nums mt-0.5">{summary.pending}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Inactive / Deactivated</div>
          <div className="font-display text-2xl font-bold text-slate-600 tabular-nums mt-0.5">{summary.inactive}</div>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, email, phone, user ID…"
              className="pl-8.5 h-9 text-xs"
            />
          </div>
          <SelectNative value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="h-9 text-xs">
            <option value="">All roles</option>
            <option value="director">Director</option>
            <option value="marketing_manager">Marketing Manager</option>
            <option value="seo_manager">SEO Manager</option>
            <option value="executive">Executive</option>
            <option value="super_admin">Super Admin</option>
          </SelectNative>
          <SelectNative value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 text-xs">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="pending_invitation">Pending Invitation</option>
            <option value="inactive">Inactive</option>
            <option value="deactivated">Deactivated</option>
          </SelectNative>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{error}</div>
      )}

      {/* Employee Directory Table */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[var(--color-brand)]" />
            Employees ({rows.length})
          </CardTitle>
          <CardDescription className="text-xs">Select any employee row to view their 10-section read-only monitoring profile.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50/90 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  <th className="text-left px-4 py-2.5">Employee</th>
                  <th className="text-left px-3 py-2.5">Role</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                  <th className="text-left px-3 py-2.5 whitespace-nowrap">Joined / Last Login</th>
                  <th className="text-right px-3 py-2.5">Leads</th>
                  <th className="text-right px-3 py-2.5">Won</th>
                  <th className="text-right px-3 py-2.5">FU (P/O/D)</th>
                  <th className="text-right px-3 py-2.5">Mtg / Visit</th>
                  <th className="text-right px-3 py-2.5">Conv.</th>
                  <th className="text-right px-4 py-2.5">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">Loading employees…</td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">No employees match your filter.</td>
                  </tr>
                ) : (
                  rows.map((emp) => (
                    <tr
                      key={emp.id}
                      onClick={() => setSelectedId(emp.id)}
                      className="hover:bg-slate-50 cursor-pointer tabular-nums"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{emp.name}</div>
                        <div className="text-[11px] text-slate-500">{emp.email}</div>
                        <div className="text-[10px] font-mono text-slate-400">{emp.userCode}</div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{ROLE_LABEL[emp.role] || emp.role}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className={cn('inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold', STATUS_BADGE[emp.status] || STATUS_BADGE.inactive)}>
                          {emp.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                        <div>{fmtD(emp.joinedAt)}</div>
                        <div className="text-[10px] text-slate-400">{emp.lastLoginAt ? fmtDateTime(emp.lastLoginAt) : 'Never logged in'}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold">{emp.leadsHandled ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">{emp.leadProgress?.won ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {emp.followUps ? (
                          <>
                            <span className="text-amber-700">{emp.followUps.pending}</span>/
                            <span className={emp.followUps.overdue ? 'text-red-600 font-semibold' : 'text-slate-400'}>{emp.followUps.overdue}</span>/
                            <span className="text-emerald-700">{emp.followUps.completed}</span>
                          </>
                        ) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {emp.meetingsCount !== null ? `${emp.meetingsCompleted}/${emp.meetingsCount}` : '—'} ·{' '}
                        {emp.visitsCount !== null ? `${emp.visitsCompleted}/${emp.visitsCount}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium">
                        {emp.conversionRate !== null ? `${emp.conversionRate.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="inline-flex items-center gap-1 text-[var(--color-brand)] font-semibold">
                          <Eye className="w-3.5 h-3.5" /> View
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 10-Section Read-only Detail Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex justify-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedId(null);
          }}
        >
          <div className="w-full max-w-[720px] bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 flex flex-col animate-fade-in">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    {detail?.employee.userCode || 'Loading…'}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    Read-only
                  </span>
                </div>
                <h2 className="font-display text-lg font-bold text-slate-900 truncate mt-0.5">
                  {detail?.employee.name || 'Employee Profile'}
                </h2>
                {detail && (
                  <p className="text-xs text-slate-500">
                    {ROLE_LABEL[detail.employee.role] || detail.employee.role} · {detail.employee.email}
                  </p>
                )}
              </div>
              <Button variant="ghost" size="icon" onClick={() => setSelectedId(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </Button>
            </div>

            {detailLoading ? (
              <p className="py-12 text-center text-xs text-slate-400">Loading employee profile…</p>
            ) : detailError ? (
              <div className="m-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{detailError}</div>
            ) : detail ? (
              <div className="p-6 space-y-5">
                {/* Section Tabs */}
                <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2.5">
                  {[
                    { id: 'overview', label: 'Overview & Pending' },
                    { id: 'leads', label: `Assigned Leads (${detail.assignedLeads.length})` },
                    { id: 'activity', label: `Activity (${detail.activityHistory.length})` },
                    { id: 'followups', label: `Follow-ups (${detail.followUpHistory.length})` },
                    { id: 'schedule', label: `Meetings & Visits (${detail.meetings.length + detail.visits.length})` },
                    { id: 'sheets', label: `Sheets & Alloc (${detail.sheets.length + detail.allocations.length})` },
                    { id: 'campaigns', label: 'Campaigns' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id as typeof detailTab)}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors',
                        detailTab === t.id
                          ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {detailTab === 'overview' && (
                  <div className="space-y-5">
                    {/* 1. Employee Information */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div><span className="text-slate-500 block">Status</span><span className="font-semibold text-slate-900">{detail.employee.status.replace(/_/g, ' ')}</span></div>
                      <div><span className="text-slate-500 block">Phone</span><span className="font-semibold text-slate-900">{detail.employee.phone || '—'}</span></div>
                      <div><span className="text-slate-500 block">Email Verified</span><span className="font-semibold text-slate-900">{detail.employee.emailVerified ? 'Yes' : 'Pending'}</span></div>
                      <div><span className="text-slate-500 block">Joined</span><span className="font-semibold text-slate-900 tabular-nums">{fmtD(detail.employee.joinedAt)}</span></div>
                      <div className="col-span-2"><span className="text-slate-500 block">Last Login</span><span className="font-semibold text-slate-900 tabular-nums">{fmtDateTime(detail.employee.lastLoginAt)}</span></div>
                    </div>

                    {/* 10. Pending Work */}
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <Briefcase className="w-3.5 h-3.5" /> Pending Work Queue
                      </h3>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                        <div className="rounded-lg border border-red-200 bg-red-50/60 p-3"><div className="text-red-700 text-[10px] font-semibold">Overdue FU</div><div className="font-display text-xl font-bold text-red-700 tabular-nums">{detail.pendingWork.overdueFollowUps}</div></div>
                        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3"><div className="text-amber-800 text-[10px] font-semibold">Pending FU</div><div className="font-display text-xl font-bold text-amber-800 tabular-nums">{detail.pendingWork.pendingFollowUps}</div></div>
                        <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3"><div className="text-blue-700 text-[10px] font-semibold">New Leads</div><div className="font-display text-xl font-bold text-blue-700 tabular-nums">{detail.pendingWork.newLeads}</div></div>
                        <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-slate-500 text-[10px] font-semibold">Upcoming Mtgs</div><div className="font-display text-xl font-bold text-slate-900 tabular-nums">{detail.pendingWork.upcomingMeetings}</div></div>
                        <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="text-slate-500 text-[10px] font-semibold">Upcoming Visits</div><div className="font-display text-xl font-bold text-slate-900 tabular-nums">{detail.pendingWork.upcomingVisits}</div></div>
                      </div>
                    </div>

                    {/* 9. Performance Summary */}
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Performance Summary
                      </h3>
                      {detail.performanceSummary ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg border border-slate-200 p-3"><div className="text-slate-500">Assigned Leads</div><div className="font-display text-xl font-bold tabular-nums">{detail.performanceSummary.totalAssignedLeads}</div></div>
                          <div className="rounded-lg border border-slate-200 p-3"><div className="text-slate-500">Interested</div><div className="font-display text-xl font-bold text-teal-700 tabular-nums">{detail.performanceSummary.interestedLeads}</div></div>
                          <div className="rounded-lg border border-slate-200 p-3"><div className="text-slate-500">Won</div><div className="font-display text-xl font-bold text-emerald-700 tabular-nums">{detail.performanceSummary.wonLeads}</div></div>
                          <div className="rounded-lg border border-slate-200 p-3"><div className="text-slate-500">Conversion</div><div className="font-display text-xl font-bold tabular-nums">{detail.performanceSummary.conversionRate.toFixed(1)}%</div></div>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                          Role performance metrics are restricted by Super Admin permission settings.
                        </div>
                      )}
                    </div>

                    {/* 3. Lead Status Summary */}
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Lead Status Summary</h3>
                      {detail.leadStatusSummary.length === 0 ? (
                        <p className="text-xs text-slate-400">No leads assigned yet.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {detail.leadStatusSummary.map((s) => (
                            <span key={s.status} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs">
                              <StatusBadge status={s.status} className="text-[10px] py-0 px-1.5" />
                              <strong className="tabular-nums">{s.count}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {detailTab === 'leads' && (
                  <div className="space-y-2">
                    {detail.assignedLeads.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-400">No assigned leads.</p>
                    ) : (
                      detail.assignedLeads.map((l) => (
                        <div
                          key={l.id}
                          onClick={() => {
                            if (onOpenLead) {
                              setSelectedId(null);
                              onOpenLead(l.id);
                            }
                          }}
                          className="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[10px] text-slate-400">{l.token}</span>
                              <span className="font-semibold text-slate-900 truncate">{l.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {[l.institute, l.city, l.state, l.product].filter(Boolean).join(' · ') || '—'}
                            </div>
                          </div>
                          <StatusBadge status={l.status} className="text-[10px] shrink-0" />
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === 'activity' && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5" /> Activity History
                    </h3>
                    {detail.activityHistory.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-400">No activity recorded.</p>
                    ) : (
                      detail.activityHistory.map((a) => (
                        <div key={a.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{a.leadName} <span className="font-mono text-[10px] text-slate-400">{a.leadToken}</span></span>
                            <span className="text-[10px] text-slate-400 tabular-nums">{fmtDateTime(a.at)}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">{a.ch || a.activityType}</span>
                            {a.st && <span className="text-[10px] font-semibold text-[var(--color-brand)]">→ {a.st}</span>}
                            {a.outcome && <span className="text-[10px] text-emerald-700 font-medium">{a.outcome}</span>}
                          </div>
                          <p className="text-slate-600">{a.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === 'followups' && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5" /> Follow-up History
                    </h3>
                    {detail.followUpHistory.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-400">No follow-ups recorded.</p>
                    ) : (
                      detail.followUpHistory.map((f) => (
                        <div key={f.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{f.leadName} · {f.method}</span>
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">{f.status}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">{fmtD(f.followUpDate)} {f.followUpTime}</div>
                          {f.remarks && <p className="text-slate-600">{f.remarks}</p>}
                          {f.outcome && <p className="text-emerald-700 font-medium">Outcome: {f.outcome}</p>}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === 'schedule' && (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <Video className="w-3.5 h-3.5" /> Meetings ({detail.meetings.length})
                      </h3>
                      {detail.meetings.length === 0 ? (
                        <p className="text-xs text-slate-400">No meetings recorded.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.meetings.map((m) => (
                            <div key={m.id} className="rounded-lg border border-slate-200 p-3 text-xs flex items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-slate-900">{m.title}</div>
                                <div className="text-[11px] text-slate-500 tabular-nums">{fmtD(m.meetingDate)} {m.startTime} · {m.mode} {m.institutionName ? `· ${m.institutionName}` : ''}</div>
                                {m.outcome && <div className="text-emerald-700 mt-0.5">{m.outcome}</div>}
                              </div>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold">{m.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" /> Visits ({detail.visits.length})
                      </h3>
                      {detail.visits.length === 0 ? (
                        <p className="text-xs text-slate-400">No visits recorded.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.visits.map((v) => (
                            <div key={v.id} className="rounded-lg border border-slate-200 p-3 text-xs flex items-start justify-between gap-2">
                              <div>
                                <div className="font-semibold text-slate-900">{v.title}</div>
                                <div className="text-[11px] text-slate-500 tabular-nums">{fmtD(v.visitDate)} {v.startTime} · {v.city || v.institutionName || '—'}</div>
                                {v.outcome && <div className="text-emerald-700 mt-0.5">{v.outcome}</div>}
                              </div>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold">{v.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {detailTab === 'sheets' && (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <FileSpreadsheet className="w-3.5 h-3.5" /> Sheets ({detail.sheets.length})
                      </h3>
                      {detail.sheets.length === 0 ? (
                        <p className="text-xs text-slate-400">No sheets linked.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.sheets.map((s) => (
                            <div key={s.id} className="rounded-lg border border-slate-200 p-3 text-xs flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-slate-900">{s.name}</div>
                                <div className="text-[11px] text-slate-500">{s.sheetCode} · {s.validRows}/{s.totalRows} rows · {s.role}</div>
                              </div>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold">{s.status.replace(/_/g, ' ')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Allocations ({detail.allocations.length})</h3>
                      {detail.allocations.length === 0 ? (
                        <p className="text-xs text-slate-400">No lead allocations recorded.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.allocations.map((a) => (
                            <div key={a.id} className="rounded-lg border border-slate-200 p-2.5 text-xs flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-slate-900">{a.leadName} <span className="font-mono text-[10px] text-slate-400">{a.leadToken}</span></div>
                                <div className="text-[11px] text-slate-500">{a.direction}: {a.assignedByName} → {a.assignedToName}</div>
                              </div>
                              <span className="text-[10px] text-slate-400 tabular-nums">{fmtD(a.assignedAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {detailTab === 'campaigns' && (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                        <CalendarDays className="w-3.5 h-3.5" /> Campaigns Created ({detail.campaignActivity.createdCampaigns.length})
                      </h3>
                      {detail.campaignActivity.createdCampaigns.length === 0 ? (
                        <p className="text-xs text-slate-400">No campaigns created by this employee.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.campaignActivity.createdCampaigns.map((c) => (
                            <div key={c.id} className="rounded-lg border border-slate-200 p-3 text-xs flex items-center justify-between">
                              <div>
                                <div className="font-semibold text-slate-900">{c.name}</div>
                                <div className="text-[11px] text-slate-500">{c.source || '—'}</div>
                              </div>
                              <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold">{c.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Lead Campaigns Handled</h3>
                      {detail.campaignActivity.leadCampaigns.length === 0 ? (
                        <p className="text-xs text-slate-400">No campaign-tagged leads.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {detail.campaignActivity.leadCampaigns.map((c) => (
                            <div key={c.name} className="rounded-lg border border-slate-200 px-3 py-2 text-xs flex items-center justify-between tabular-nums">
                              <span className="font-medium text-slate-800">{c.name}</span>
                              <span className="text-slate-600">{c.leads} leads · <strong className="text-emerald-700">{c.won} won</strong></span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
