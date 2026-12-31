import * as React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertCircle,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Lock,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { STATUS_NAMES, type PageId } from '@/src/lib/config';
import type { AppSettings, DateFilters, Lead, LeadFilters, TeamMember } from '@/src/lib/types';
import { directorApi, type DirectorDashboardData } from '@/src/services/directorApi';
import { cn, fmtD, today } from '@/src/lib/utils';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { FieldLabel, Input, SelectNative } from '@/src/components/ui/input';
import { KPIOverviewCard } from './KPIOverviewCard';

const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super Admin',
  director: 'Director',
  marketing_manager: 'Marketing Manager',
  seo_manager: 'SEO Manager',
  executive: 'Executive',
};

const CHART_COLORS = ['#1240e0', '#0d9488', '#2563eb', '#d97706', '#0f7a3a', '#7c3aed', '#dc2626', '#64748b'];

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: '10px',
  boxShadow: '0 8px 24px rgba(15,23,42,0.1)',
  fontSize: '12px',
  color: '#0f172a',
};

interface DirectorDashboardProps {
  leads: Lead[];
  team: TeamMember[];
  settings: AppSettings;
  owners: string[];
  filters: DateFilters;
  onFiltersChange: (patch: Partial<DateFilters>) => void;
  onGoLeads: (patch: Partial<LeadFilters>) => void;
  onNavigate: (page: PageId) => void;
  onNavigateSheets?: (tab: 'overview' | 'all' | 'my' | 'allocations') => void;
  onNavigateSchedule?: (tab: 'meetings' | 'visits' | 'calendar') => void;
  onOpenEmployee?: (userId: string) => void;
  onOpenLead?: (leadId: string) => void;
  onOpenPeriodicReport: (days: number) => void;
  seenTick: number;
}

export function DirectorDashboard({
  settings,
  onGoLeads,
  onNavigate,
  onNavigateSheets,
  onNavigateSchedule,
  onOpenEmployee,
  onOpenLead,
}: DirectorDashboardProps) {
  const [period, setPeriod] = React.useState('month');
  const [customFrom, setCustomFrom] = React.useState(today());
  const [customTo, setCustomTo] = React.useState(today());
  const [roleFilter, setRoleFilter] = React.useState('');
  const [employeeFilter, setEmployeeFilter] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('');
  const [campaignFilter, setCampaignFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [stateFilter, setStateFilter] = React.useState('');

  const [data, setData] = React.useState<DirectorDashboardData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [forbidden, setForbidden] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      const res = await directorApi.getDashboard({
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        role: roleFilter || undefined,
        employeeId: employeeFilter || undefined,
        product: productFilter || undefined,
        campaign: campaignFilter || undefined,
        status: statusFilter || undefined,
        state: stateFilter || undefined,
      });
      setData(res);
    } catch (e) {
      const msg = (e as Error).message || 'Could not load Director dashboard.';
      if (/permission|forbidden|403/i.test(msg)) setForbidden(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [period, customFrom, customTo, roleFilter, employeeFilter, productFilter, campaignFilter, statusFilter, stateFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const resetFilters = () => {
    setPeriod('month');
    setRoleFilter('');
    setEmployeeFilter('');
    setProductFilter('');
    setCampaignFilter('');
    setStatusFilter('');
    setStateFilter('');
  };

  if (forbidden) {
    return (
      <Card className="max-w-lg mx-auto my-12">
        <CardContent className="p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Director Dashboard Restricted
          </h2>
          <p className="text-sm text-slate-500">
            Access to the Director dashboard is currently disabled for your account. Ask your Super Admin to enable <strong>View Director dashboard</strong> in Account Control.
          </p>
        </CardContent>
      </Card>
    );
  }

  const k = data?.kpis;
  const perms = data?.permissions;

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Director Monitoring Dashboard
            </h1>
            <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-brand)]" />
              Read-only Oversight
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {data
              ? `Organisation-wide live view · ${data.range.label} (${data.range.from} to ${data.range.to}, ${data.timezone}) · Only modules permitted by Super Admin are displayed.`
              : 'Loading organisation-wide metrics…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {perms?.viewAllEmployees && (
            <Button variant="outline" size="sm" onClick={() => onNavigate('employees')}>
              <Users className="w-3.5 h-3.5" />
              Employee Overview
            </Button>
          )}
          {perms?.commAccess && (
            <Button size="sm" onClick={() => onNavigate('communication')}>
              Communication
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-3.5 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5 items-end">
          <FieldLabel>
            <span>Date Range</span>
            <SelectNative value={period} onChange={(e) => setPeriod(e.target.value)} className="h-9 text-xs">
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="quarter">This Quarter</option>
              <option value="all">All Time</option>
              <option value="custom">Custom</option>
            </SelectNative>
          </FieldLabel>

          {period === 'custom' && (
            <>
              <FieldLabel>
                <span>From</span>
                <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-9 text-xs" />
              </FieldLabel>
              <FieldLabel>
                <span>To</span>
                <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-9 text-xs" />
              </FieldLabel>
            </>
          )}

          <FieldLabel>
            <span>Role</span>
            <SelectNative value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All roles</option>
              <option value="executive">Executive</option>
              <option value="marketing_manager">Marketing Manager</option>
              <option value="seo_manager">SEO Manager</option>
              <option value="director">Director</option>
            </SelectNative>
          </FieldLabel>

          <FieldLabel>
            <span>Employee</span>
            <SelectNative value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All employees</option>
              {(data?.filterOptions.employees || []).map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({ROLE_LABEL[emp.role] || emp.role})
                </option>
              ))}
            </SelectNative>
          </FieldLabel>

          <FieldLabel>
            <span>Product</span>
            <SelectNative value={productFilter} onChange={(e) => setProductFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All products</option>
              {settings.products.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </SelectNative>
          </FieldLabel>

          <FieldLabel>
            <span>Campaign</span>
            <SelectNative value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All campaigns</option>
              {settings.campaigns.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </SelectNative>
          </FieldLabel>

          <FieldLabel>
            <span>Lead Status</span>
            <SelectNative value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All statuses</option>
              {STATUS_NAMES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </SelectNative>
          </FieldLabel>

          <FieldLabel>
            <span>State</span>
            <SelectNative value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className="h-9 text-xs">
              <option value="">All states</option>
              {(data?.filterOptions.states || []).map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </SelectNative>
          </FieldLabel>

          <div className="flex items-end">
            <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9 w-full text-xs">
              Reset
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Employee & Lead KPI Overview Cards */}
      {k && (
        <section aria-label="Director KPI summary" className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
            {k.totalEmployees !== null && (
              <KPIOverviewCard
                label="Total Employees"
                value={k.totalEmployees}
                icon={Users}
                onClick={() => onNavigate('employees')}
              />
            )}
            {k.activeEmployees !== null && (
              <KPIOverviewCard
                label="Active Employees"
                value={k.activeEmployees}
                icon={UserCheck}
                accent="text-emerald-700 bg-emerald-50"
                onClick={() => onNavigate('employees')}
              />
            )}
            {k.totalLeads !== null && (
              <KPIOverviewCard
                label="Total Leads"
                value={k.totalLeads}
                icon={Sparkles}
                onClick={() => onGoLeads({})}
              />
            )}
            {k.newLeads !== null && (
              <KPIOverviewCard
                label="New Leads"
                value={k.newLeads}
                icon={Sparkles}
                accent="text-blue-700 bg-blue-50"
                onClick={() => onGoLeads({ status: 'New' })}
              />
            )}
            {k.inProgressLeads !== null && (
              <KPIOverviewCard
                label="In Progress"
                value={k.inProgressLeads}
                icon={Activity}
                accent="text-amber-700 bg-amber-50"
                onClick={() => onGoLeads({ special: 'open' })}
              />
            )}
            {k.interestedLeads !== null && (
              <KPIOverviewCard
                label="Interested"
                value={k.interestedLeads}
                icon={TrendingUp}
                accent="text-teal-700 bg-teal-50"
                onClick={() => onGoLeads({ status: 'Interested' })}
              />
            )}
            {k.wonLeads !== null && (
              <KPIOverviewCard
                label="Won Leads"
                value={k.wonLeads}
                icon={CheckCircle2}
                accent="text-emerald-700 bg-emerald-50"
                valueClass="text-emerald-700"
                onClick={() => onGoLeads({ status: 'Won' })}
              />
            )}
            {k.lostLeads !== null && (
              <KPIOverviewCard
                label="Lost / Not Int."
                value={k.lostLeads}
                icon={XCircle}
                accent="text-red-700 bg-red-50"
                onClick={() => onGoLeads({ status: 'Not interested' })}
              />
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
            {k.pendingFollowUps !== null && (
              <KPIOverviewCard
                label="Pending Follow-ups"
                value={k.pendingFollowUps}
                icon={CalendarClock}
                accent="text-amber-700 bg-amber-50"
                onClick={() => onNavigate('followups')}
              />
            )}
            {k.dueTodayFollowUps !== null && (
              <KPIOverviewCard
                label="Due Today"
                value={k.dueTodayFollowUps}
                icon={CalendarClock}
                accent="text-blue-700 bg-blue-50"
                onClick={() => onNavigate('followups')}
              />
            )}
            {k.overdueFollowUps !== null && (
              <KPIOverviewCard
                label="Overdue Follow-ups"
                value={k.overdueFollowUps}
                icon={AlertCircle}
                accent="text-red-700 bg-red-50"
                valueClass={k.overdueFollowUps > 0 ? 'text-red-600' : undefined}
                onClick={() => onNavigate('followups')}
              />
            )}
            {k.upcomingMeetings !== null && (
              <KPIOverviewCard
                label="Upcoming Meetings"
                value={k.upcomingMeetings}
                icon={Video}
                accent="text-blue-700 bg-blue-50"
                onClick={() => (onNavigateSchedule ? onNavigateSchedule('meetings') : onNavigate('schedule'))}
              />
            )}
            {k.upcomingVisits !== null && (
              <KPIOverviewCard
                label="Upcoming Visits"
                value={k.upcomingVisits}
                icon={MapPin}
                accent="text-teal-700 bg-teal-50"
                onClick={() => (onNavigateSchedule ? onNavigateSchedule('visits') : onNavigate('schedule'))}
              />
            )}
            {k.sheetsUploaded !== null && (
              <KPIOverviewCard
                label="Sheets Uploaded"
                value={k.sheetsUploaded}
                icon={FileSpreadsheet}
                onClick={() => (onNavigateSheets ? onNavigateSheets('overview') : onNavigate('sheets'))}
              />
            )}
            {k.sheetsAwaitingReview !== null && (
              <KPIOverviewCard
                label="Awaiting Review"
                value={k.sheetsAwaitingReview}
                icon={FileSpreadsheet}
                accent="text-amber-700 bg-amber-50"
                onClick={() => (onNavigateSheets ? onNavigateSheets('overview') : onNavigate('sheets'))}
              />
            )}
            {k.recentActivitiesCount !== null && (
              <KPIOverviewCard
                label="Recent Activities"
                value={k.recentActivitiesCount}
                icon={Activity}
                accent="text-slate-700 bg-slate-100"
                onClick={() => onNavigate('activity')}
              />
            )}
          </div>
        </section>
      )}

      {/* Charts Row 1: Role-wise & Status */}
      {data && (data.roleOverview.length > 0 || data.statusDistribution.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.roleOverview.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Role-wise Organisation Overview</CardTitle>
                <CardDescription className="text-xs">Active staff, distinct leads, won deals and overdue follow-ups by role.</CardDescription>
              </CardHeader>
              <CardContent className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.roleOverview.map((r) => ({ ...r, roleLabel: ROLE_LABEL[r.role] || r.role }))}
                    margin={{ top: 8, right: 12, left: -16, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="roleLabel" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="employees" name="Employees" fill="#64748b" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="leads" name="Leads" fill="#1240e0" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="won" name="Won" fill="#0f7a3a" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="overdue" name="Overdue FU" fill="#dc2626" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {data.statusDistribution.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Lead Status Distribution</CardTitle>
                <CardDescription className="text-xs">Distinct leads grouped by current CRM stage.</CardDescription>
              </CardHeader>
              <CardContent className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.statusDistribution} margin={{ top: 8, right: 12, left: -16, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#475569' }} interval={0} angle={-18} textAnchor="end" height={48} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="count" name="Leads" radius={[4, 4, 0, 0]}>
                      {data.statusDistribution.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Charts Row 2: Products, Campaigns, States */}
      {data && (data.productDistribution.length > 0 || data.campaignDistribution.length > 0 || data.stateDistribution.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {perms?.viewAllLeads && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Product-wise Leads</CardTitle>
                <CardDescription className="text-xs">Leads vs won conversions by product.</CardDescription>
              </CardHeader>
              <CardContent className="h-[220px]">
                {data.productDistribution.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">No data for selected filters</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.productDistribution.slice(0, 6)} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                      <YAxis type="category" dataKey="name" width={95} tick={{ fontSize: 10, fill: '#475569' }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Bar dataKey="count" name="Leads" fill="#1240e0" radius={[0, 4, 4, 0]} />
                      <Bar dataKey="won" name="Won" fill="#0f7a3a" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          )}

          {perms?.viewAllLeads && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Campaign-wise Leads</CardTitle>
                <CardDescription className="text-xs">Top campaigns in selected range.</CardDescription>
              </CardHeader>
              <CardContent className="h-[220px]">
                {data.campaignDistribution.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">No data for selected filters</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.campaignDistribution.slice(0, 6)} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                      <YAxis type="category" dataKey="name" width={95} tick={{ fontSize: 10, fill: '#475569' }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Bar dataKey="count" name="Leads" fill="#0d9488" radius={[0, 4, 4, 0]} />
                      <Bar dataKey="won" name="Won" fill="#0f7a3a" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Employee-wise Work Overview Table */}
      {data && perms?.viewAllEmployees && (
        <Card className="overflow-hidden">
          <CardHeader className="pb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Employee-wise Work Overview</CardTitle>
              <CardDescription className="text-xs">
                Click any employee to inspect their full read-only work profile and pending queues.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => onNavigate('employees')}>
              Full Directory
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/90 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="text-left px-4 py-2.5">Employee</th>
                    <th className="text-left px-3 py-2.5">Role</th>
                    <th className="text-right px-3 py-2.5">Leads</th>
                    <th className="text-right px-3 py-2.5">Interested</th>
                    <th className="text-right px-3 py-2.5">Won</th>
                    <th className="text-right px-3 py-2.5">Conv.</th>
                    <th className="text-right px-3 py-2.5">FU Overdue</th>
                    <th className="text-right px-3 py-2.5">Meetings</th>
                    <th className="text-right px-3 py-2.5">Visits</th>
                    <th className="text-right px-3 py-2.5">Sheets</th>
                    <th className="text-right px-4 py-2.5">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.employeeOverview.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                        No employees found for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    data.employeeOverview.map((emp) => (
                      <tr
                        key={emp.userId}
                        onClick={() => (onOpenEmployee ? onOpenEmployee(emp.userId) : onNavigate('employees'))}
                        className="hover:bg-slate-50 cursor-pointer tabular-nums"
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{emp.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{emp.userCode}</div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{ROLE_LABEL[emp.role] || emp.role}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{emp.leadsCount}</td>
                        <td className="px-3 py-2.5 text-right text-teal-700">{emp.interestedCount}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-emerald-700">{emp.wonCount}</td>
                        <td className="px-3 py-2.5 text-right">{emp.conversionRate.toFixed(1)}%</td>
                        <td className={cn('px-3 py-2.5 text-right font-semibold', emp.overdueFollowUps ? 'text-red-600' : 'text-slate-400')}>
                          {emp.overdueFollowUps}
                        </td>
                        <td className="px-3 py-2.5 text-right">{emp.meetingsCompleted}</td>
                        <td className="px-3 py-2.5 text-right">{emp.visitsCompleted}</td>
                        <td className="px-3 py-2.5 text-right">{emp.sheetsUploaded}</td>
                        <td className="px-4 py-2.5 text-right">
                          <span className="inline-flex items-center gap-1 text-[var(--color-brand)] font-medium">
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
      )}

      {/* Summaries Grid: Sheets, Meetings, Visits & Recent Activities */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.sheetSummary && (
            <Card className="overflow-hidden">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-[var(--color-brand)]" />
                    Sheet Upload &amp; Review Summary
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {data.sheetSummary.uploaded} uploaded · {data.sheetSummary.awaitingReview} awaiting review · {data.sheetSummary.approved} approved
                  </CardDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => (onNavigateSheets ? onNavigateSheets('overview') : onNavigate('sheets'))} className="text-xs">
                  View Sheets
                </Button>
              </CardHeader>
              <CardContent className="p-0">
                {data.sheetSummary.recent.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">No sheets uploaded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {data.sheetSummary.recent.slice(0, 6).map((s) => (
                      <div key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{s.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.sheetCode} · {s.createdByName} · {s.validRows}/{s.totalRows} rows
                          </div>
                        </div>
                        <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 whitespace-nowrap">
                          {s.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {(data.meetingSummary || data.visitSummary) && (
            <Card className="overflow-hidden">
              <CardHeader className="pb-2 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-sm flex items-center gap-1.5">
                    <CalendarDays className="w-4 h-4 text-[var(--color-brand)]" />
                    Meetings &amp; Visits Snapshot
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {data.meetingSummary ? `${data.meetingSummary.upcoming} upcoming / ${data.meetingSummary.completed} done meetings` : ''}
                    {data.meetingSummary && data.visitSummary ? ' · ' : ''}
                    {data.visitSummary ? `${data.visitSummary.upcoming} upcoming / ${data.visitSummary.completed} done visits` : ''}
                  </CardDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onNavigate('schedule')} className="text-xs">
                  Open Schedule
                </Button>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-slate-100">
                {(data.meetingSummary?.recent || []).slice(0, 3).map((m) => (
                  <div key={m.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                        <Video className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="truncate">{m.title}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {fmtD(m.meetingDate)} {m.startTime} · {m.ownerName}
                      </div>
                    </div>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 whitespace-nowrap">
                      {m.status}
                    </span>
                  </div>
                ))}
                {(data.visitSummary?.recent || []).slice(0, 3).map((v) => (
                  <div key={v.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                        <span className="truncate">{v.title}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {fmtD(v.visitDate)} {v.startTime} · {v.city || v.ownerName}
                      </div>
                    </div>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 whitespace-nowrap">
                      {v.status}
                    </span>
                  </div>
                ))}
                {(data.meetingSummary?.recent.length || 0) === 0 && (data.visitSummary?.recent.length || 0) === 0 && (
                  <p className="py-6 text-center text-xs text-slate-400">No meetings or visits scheduled yet.</p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Recent Org Activity */}
      {data && perms?.viewLeadActivity && (
        <Card className="overflow-hidden">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-[var(--color-brand)]" />
                Recent Organisation Activity
              </CardTitle>
              <CardDescription className="text-xs">Read-only log of latest lead updates across the team.</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('activity')} className="text-xs">
              View All Activity
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {data.recentActivities.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No recent lead activities recorded.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.recentActivities.slice(0, 10).map((act) => (
                  <div
                    key={act.id}
                    onClick={() => onOpenLead?.(act.leadId)}
                    className={cn(
                      'px-4 py-2.5 flex items-start justify-between gap-3 text-xs',
                      onOpenLead && 'hover:bg-slate-50 cursor-pointer',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{act.leadName}</span>
                        {act.leadToken && <span className="font-mono text-[10px] text-slate-400">{act.leadToken}</span>}
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {act.ch || act.activityType}
                        </span>
                        {act.st && (
                          <span className="text-[10px] font-semibold text-[var(--color-brand)]">→ {act.st}</span>
                        )}
                      </div>
                      <p className="text-slate-600 mt-0.5 line-clamp-1">{act.text}</p>
                    </div>
                    <div className="text-right shrink-0 text-[10px] text-slate-400 tabular-nums">
                      <div className="font-medium text-slate-600">{act.by}</div>
                      <div>{fmtD(act.at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
