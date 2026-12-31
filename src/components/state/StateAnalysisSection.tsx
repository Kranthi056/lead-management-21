import * as React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Lock,
  MapPin,
  PieChart as PieChartIcon,
  RefreshCw,
  RotateCcw,
  Table2,
} from 'lucide-react';
import { STATUS_NAMES } from '@/src/lib/config';
import type { UserRole } from '@/src/lib/roles';
import { stateAnalysisApi, type StateAnalysisData } from '@/src/services/stateAnalysisApi';
import { cn, today } from '@/src/lib/utils';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { FieldLabel, Input, SelectNative } from '@/src/components/ui/input';

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: '10px',
  boxShadow: '0 8px 24px rgba(15,23,42,0.1)',
  fontSize: '12px',
  color: '#0f172a',
};

const CHART_COLORS = [
  '#1240e0',
  '#0d9488',
  '#0284c7',
  '#0f7a3a',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#475569',
  '#0891b2',
  '#65a30d',
];

interface StateAnalysisSectionProps {
  role: UserRole;
  title?: string;
  description?: string;
  onOpenLead?: (leadId: string) => void;
  defaultDimension?: 'lead' | 'institution';
}

/**
 * Embedded State-wise Analysis section (replaces standalone page & geographical map).
 * Uses ONLY Bar charts, Pie charts, and Tables backed by central /api/state-analysis.
 * Lead State and Institution State are kept strictly separate and independent.
 */
export function StateAnalysisSection({
  role,
  title = 'State-wise Analysis',
  description = 'Independent Lead State and Institution State breakdowns using bar charts, pie charts, and tables. Blank values show as "State Not Available" and are never guessed.',
  onOpenLead,
  defaultDimension = 'lead',
}: StateAnalysisSectionProps) {
  const [dimension, setDimension] = React.useState<'lead' | 'institution'>(defaultDimension);
  const [viewMode, setViewMode] = React.useState<'charts' | 'table'>('charts');
  const [trendMode, setTrendMode] = React.useState<'daily' | 'weekly' | 'monthly'>('monthly');

  const [period, setPeriod] = React.useState('all');
  const [customFrom, setCustomFrom] = React.useState(today());
  const [customTo, setCustomTo] = React.useState(today());
  const [leadStateFilter, setLeadStateFilter] = React.useState('');
  const [instStateFilter, setInstStateFilter] = React.useState('');
  const [cityFilter, setCityFilter] = React.useState('');
  const [districtFilter, setDistrictFilter] = React.useState('');
  const [productFilter, setProductFilter] = React.useState('');
  const [campaignFilter, setCampaignFilter] = React.useState('');
  const [sourceFilter, setSourceFilter] = React.useState('');
  const [employeeFilter, setEmployeeFilter] = React.useState('');
  const [roleFilter, setRoleFilter] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');

  const [data, setData] = React.useState<StateAnalysisData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [forbidden, setForbidden] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      const res = await stateAnalysisApi.get({
        dimension,
        period,
        from: period === 'custom' ? customFrom : undefined,
        to: period === 'custom' ? customTo : undefined,
        leadState: leadStateFilter || undefined,
        institutionState: instStateFilter || undefined,
        city: cityFilter || undefined,
        district: districtFilter || undefined,
        product: productFilter || undefined,
        campaign: campaignFilter || undefined,
        source: sourceFilter || undefined,
        employee: employeeFilter || undefined,
        role: roleFilter || undefined,
        status: statusFilter || undefined,
      });
      setData(res);
    } catch (e) {
      const msg = (e as Error).message || 'Could not load state-wise analysis.';
      if (/permission|forbidden|403/i.test(msg)) setForbidden(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [
    dimension,
    period,
    customFrom,
    customTo,
    leadStateFilter,
    instStateFilter,
    cityFilter,
    districtFilter,
    productFilter,
    campaignFilter,
    sourceFilter,
    employeeFilter,
    roleFilter,
    statusFilter,
  ]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const activeSelectedState = dimension === 'lead' ? leadStateFilter : instStateFilter;
  const handleToggleState = (stateName: string) => {
    if (dimension === 'lead') {
      setLeadStateFilter((prev) => (prev === stateName ? '' : stateName));
    } else {
      setInstStateFilter((prev) => (prev === stateName ? '' : stateName));
    }
  };

  const resetFilters = () => {
    setPeriod('all');
    setLeadStateFilter('');
    setInstStateFilter('');
    setCityFilter('');
    setDistrictFilter('');
    setProductFilter('');
    setCampaignFilter('');
    setSourceFilter('');
    setEmployeeFilter('');
    setRoleFilter('');
    setStatusFilter('');
  };

  const hasFilters = Boolean(
    period !== 'all' ||
      leadStateFilter ||
      instStateFilter ||
      cityFilter ||
      districtFilter ||
      productFilter ||
      campaignFilter ||
      sourceFilter ||
      employeeFilter ||
      roleFilter ||
      statusFilter,
  );

  // If permission revoked (e.g., Director without viewStateAnalysis), render quiet notice
  if (forbidden) {
    return (
      <Card className="border-amber-200/80 bg-amber-50/40">
        <CardContent className="p-6 flex items-center gap-3 text-sm text-amber-900">
          <Lock className="w-5 h-5 text-amber-700 shrink-0" />
          <div>
            <strong>State-wise Analysis Restricted.</strong> Ask your Super Admin to enable{' '}
            <em>View state-wise analysis</em> in Account Control.
          </div>
        </CardContent>
      </Card>
    );
  }

  const stateRows = data?.states || [];
  const barChartData = stateRows.slice(0, 10).map((s) => ({
    state: s.state,
    leads: s.leads,
    won: s.won,
    institutions: s.institutions,
  }));

  // Pie chart slices: top 7 states + "Other" bucket so pie remains readable
  const pieSourceKey = dimension === 'institution' ? 'institutions' : 'leads';
  const sortedForPie = [...stateRows]
    .filter((s) => s[pieSourceKey] > 0)
    .sort((a, b) => b[pieSourceKey] - a[pieSourceKey]);
  const pieData = sortedForPie.slice(0, 7).map((s) => ({
    name: s.state,
    value: s[pieSourceKey],
  }));
  const otherTotal = sortedForPie.slice(7).reduce((acc, s) => acc + s[pieSourceKey], 0);
  if (otherTotal > 0) {
    pieData.push({ name: 'Other States', value: otherTotal });
  }

  const trendData =
    trendMode === 'daily'
      ? (data?.trends.daily || []).map((d) => ({ label: d.date, count: d.count }))
      : trendMode === 'weekly'
        ? (data?.trends.weekly || []).map((w) => ({ label: w.week, count: w.count }))
        : (data?.trends.monthly || []).map((m) => ({ label: m.month, count: m.count }));

  return (
    <section aria-label={title} className="space-y-4">
      <Card className="overflow-hidden border-slate-200/90 shadow-xs">
        {/* Header */}
        <CardHeader className="pb-3 border-b border-slate-100 bg-slate-50/50">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-base font-display font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[var(--color-brand)]" />
                {title}
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">{description}</CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Independent Dimension Switcher */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setDimension('lead')}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors',
                    dimension === 'lead'
                      ? 'bg-[var(--color-brand)] text-white'
                      : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Lead State
                </button>
                <button
                  type="button"
                  onClick={() => setDimension('institution')}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors',
                    dimension === 'institution'
                      ? 'bg-[var(--color-brand)] text-white'
                      : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Institution State
                </button>
              </div>

              {/* Charts vs Table Switcher */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('charts')}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer',
                    viewMode === 'charts' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <PieChartIcon className="w-3.5 h-3.5" /> Charts
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={cn(
                    'px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer',
                    viewMode === 'table' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <Table2 className="w-3.5 h-3.5" /> Table
                </button>
              </div>

              <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="h-8">
                <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-4">
          {/* Honest SEO Manager Notice */}
          {(role === 'seo_manager' || data?.seoDataNote) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
              {data?.seoDataNote ||
                'SEO Manager view shows live SEO-tagged CRM leads only. External GA4 / Search Console traffic metrics are not connected.'}
            </div>
          )}

          {/* Independent State & Combined Filters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2.5 items-end">
            <FieldLabel>
              <span>Date Period</span>
              <SelectNative value={period} onChange={(e) => setPeriod(e.target.value)} className="h-8 text-xs">
                <option value="all">All Time</option>
                <option value="today">Today</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
                <option value="quarter">This Quarter</option>
                <option value="custom">Custom Range</option>
              </SelectNative>
            </FieldLabel>

            {period === 'custom' && (
              <>
                <FieldLabel>
                  <span>From</span>
                  <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 text-xs" />
                </FieldLabel>
                <FieldLabel>
                  <span>To</span>
                  <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 text-xs" />
                </FieldLabel>
              </>
            )}

            <FieldLabel>
              <span>Lead State</span>
              <SelectNative value={leadStateFilter} onChange={(e) => setLeadStateFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All lead states</option>
                <option value="State Not Available">State Not Available</option>
                {(data?.filterOptions.leadStates || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>Institution State</span>
              <SelectNative value={instStateFilter} onChange={(e) => setInstStateFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All institution states</option>
                <option value="State Not Available">State Not Available</option>
                {(data?.filterOptions.institutionStates || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>City</span>
              <SelectNative value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All cities</option>
                {(data?.filterOptions.cities || []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>District</span>
              <SelectNative value={districtFilter} onChange={(e) => setDistrictFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All districts</option>
                {(data?.filterOptions.districts || []).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>Product</span>
              <SelectNative value={productFilter} onChange={(e) => setProductFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All products</option>
                {(data?.filterOptions.products || []).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>Campaign</span>
              <SelectNative value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All campaigns</option>
                {(data?.filterOptions.campaigns || []).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            <FieldLabel>
              <span>Source</span>
              <SelectNative value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All sources</option>
                {(data?.filterOptions.sources || []).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            {role !== 'executive' && (
              <FieldLabel>
                <span>Employee</span>
                <SelectNative value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)} className="h-8 text-xs">
                  <option value="">All employees</option>
                  {(data?.filterOptions.employees || []).map((emp) => (
                    <option key={emp} value={emp}>{emp}</option>
                  ))}
                </SelectNative>
              </FieldLabel>
            )}

            <FieldLabel>
              <span>Lead Status</span>
              <SelectNative value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-8 text-xs">
                <option value="">All statuses</option>
                {STATUS_NAMES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </SelectNative>
            </FieldLabel>

            {role !== 'executive' && (
              <FieldLabel>
                <span>Role</span>
                <SelectNative value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="h-8 text-xs">
                  <option value="">All roles</option>
                  <option value="executive">Executive</option>
                  <option value="marketing_manager">Marketing Manager</option>
                  <option value="seo_manager">SEO Manager</option>
                </SelectNative>
              </FieldLabel>
            )}

            {hasFilters && (
              <div className="flex items-end">
                <Button variant="ghost" size="sm" onClick={resetFilters} className="h-8 text-xs text-slate-600">
                  <RotateCcw className="w-3 h-3" /> Reset
                </Button>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* KPI Strip */}
          {data && (
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
              {[
                { label: 'Unique Leads', value: data.totals.uniqueLeads, cls: 'text-slate-900' },
                { label: 'States Covered', value: data.totals.statesWithLeads, cls: 'text-blue-700' },
                {
                  label: 'State Not Available',
                  value: data.totals.missingStateLeads,
                  cls: data.totals.missingStateLeads ? 'text-amber-700' : 'text-slate-400',
                },
                { label: 'Institutions', value: data.totals.institutions, cls: 'text-slate-900' },
                { label: 'Won Leads', value: data.totals.wonLeads, cls: 'text-emerald-700' },
                { label: 'Conversion Rate', value: `${data.totals.conversionRate.toFixed(1)}%`, cls: 'text-emerald-700' },
                { label: 'Pending FU', value: data.totals.followUpsPending, cls: 'text-amber-700' },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide truncate">
                    {item.label}
                  </div>
                  <div className={cn('font-display text-lg font-bold tabular-nums mt-0.5', item.cls)}>
                    {item.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Main Charts View (Bar + Pie ONLY — zero geographical map) */}
          {viewMode === 'charts' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Bar Chart: State-wise Distribution */}
                <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4">
                  <div className="mb-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {dimension === 'lead'
                        ? 'Leads & Conversions by Lead State'
                        : 'Institutions & Associated Leads by Institution State'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Top 10 states. Click a bar to filter by that {dimension === 'lead' ? 'Lead State' : 'Institution State'}.
                    </p>
                  </div>
                  <div className="h-[260px]">
                    {barChartData.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        No records match the current filters.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={barChartData} margin={{ top: 8, right: 12, left: -12, bottom: 24 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis
                            dataKey="state"
                            tick={{ fontSize: 10, fill: '#475569' }}
                            interval={0}
                            angle={-20}
                            textAnchor="end"
                            height={52}
                            tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 13)}…` : v)}
                          />
                          <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Legend wrapperStyle={{ fontSize: '11px' }} />
                          {dimension === 'institution' && (
                            <Bar
                              dataKey="institutions"
                              name="Institutions"
                              fill="#0284c7"
                              radius={[4, 4, 0, 0]}
                              className="cursor-pointer"
                              onClick={(entry) => {
                                const st = (entry as unknown as { state?: string })?.state;
                                if (st) handleToggleState(st);
                              }}
                            />
                          )}
                          <Bar
                            dataKey="leads"
                            name={dimension === 'institution' ? 'Associated Leads' : 'Leads'}
                            fill="#1240e0"
                            radius={[4, 4, 0, 0]}
                            className="cursor-pointer"
                            onClick={(entry) => {
                              const st = (entry as unknown as { state?: string })?.state;
                              if (st) handleToggleState(st);
                            }}
                          />
                          {dimension === 'lead' && (
                            <Bar
                              dataKey="won"
                              name="Won (Converted)"
                              fill="#0f7a3a"
                              radius={[4, 4, 0, 0]}
                              className="cursor-pointer"
                              onClick={(entry) => {
                                const st = (entry as unknown as { state?: string })?.state;
                                if (st) handleToggleState(st);
                              }}
                            />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>

                {/* Pie Chart: Share by State */}
                <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4">
                  <div className="mb-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {dimension === 'lead'
                        ? 'Lead State Share'
                        : 'Institution State Share'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Proportional distribution across top states ({dimension === 'lead' ? 'unique leads' : 'institutions'}).
                    </p>
                  </div>
                  <div className="h-[260px]">
                    {pieData.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        No records match the current filters.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={pieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="46%"
                            outerRadius={78}
                            innerRadius={38}
                            paddingAngle={1}
                            onClick={(entry) => {
                              const nm = (entry as unknown as { name?: string })?.name;
                              if (nm && nm !== 'Other States') handleToggleState(nm);
                            }}
                            className="cursor-pointer"
                          >
                            {pieData.map((entry, idx) => (
                              <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip contentStyle={TOOLTIP_STYLE} />
                          <Legend
                            wrapperStyle={{ fontSize: '10px' }}
                            formatter={(val: string) => (val.length > 16 ? `${val.slice(0, 15)}…` : val)}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              </div>

              {/* Trend Bar Chart (Daily / Weekly / Monthly) + Product Bar Chart */}
              {data && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Lead Volume Trend</h3>
                        <p className="text-[11px] text-slate-500">Filtered distinct leads over time.</p>
                      </div>
                      <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                        {(['daily', 'weekly', 'monthly'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setTrendMode(m)}
                            className={cn(
                              'px-2 py-0.5 rounded font-semibold capitalize cursor-pointer',
                              trendMode === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50',
                            )}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="h-[210px]">
                      {trendData.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-xs text-slate-400">
                          No trend data available
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={trendData} margin={{ top: 8, right: 12, left: -16, bottom: 8 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#475569' }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                            <Bar dataKey="count" name="Leads" fill="#1240e0" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="mb-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {dimension === 'institution'
                          ? 'Institution-State Product Distribution'
                          : 'Lead-State Product Distribution'}
                      </h3>
                      <p className="text-[11px] text-slate-500">Top products within current state selection.</p>
                    </div>
                    <div className="h-[210px]">
                      {data.distributions.products.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-xs text-slate-400">
                          No product data
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={data.distributions.products.slice(0, 7)}
                            layout="vertical"
                            margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={110}
                              tick={{ fontSize: 10, fill: '#475569' }}
                              tickFormatter={(v: string) => (v.length > 16 ? `${v.slice(0, 15)}…` : v)}
                            />
                            <Tooltip contentStyle={TOOLTIP_STYLE} />
                            <Bar dataKey="count" name="Leads" fill="#0d9488" radius={[0, 4, 4, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Breakdown Tables (Campaign, Status, Employee Allocation) */}
              {data && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    {
                      title: dimension === 'institution' ? 'By Campaign (Institution State)' : 'By Campaign',
                      rows: data.distributions.campaigns,
                    },
                    { title: 'By Lead Status', rows: data.distributions.statuses },
                    { title: 'By Employee Allocation', rows: data.distributions.employees },
                  ].map((box) => (
                    <div key={box.title} className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <h4 className="text-xs font-semibold text-slate-900 mb-2">{box.title}</h4>
                      <div className="space-y-1 text-xs max-h-[190px] overflow-y-auto pr-1">
                        {box.rows.length === 0 ? (
                          <p className="py-4 text-center text-slate-400">No records</p>
                        ) : (
                          box.rows.slice(0, 10).map((r) => (
                            <div
                              key={r.name}
                              className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-0"
                            >
                              <span className="text-slate-700 truncate">{r.name}</span>
                              <span className="font-semibold text-slate-900 tabular-nums shrink-0">{r.count}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Full State Summary Table */
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/90 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="text-left px-3 py-2.5">{dimension === 'lead' ? 'Lead State' : 'Institution State'}</th>
                    <th className="text-right px-2.5 py-2.5">{dimension === 'institution' ? 'Assoc. Leads' : 'Leads'}</th>
                    <th className="text-right px-2.5 py-2.5">Inst.</th>
                    <th className="text-right px-2.5 py-2.5">New</th>
                    <th className="text-right px-2.5 py-2.5">Interested</th>
                    <th className="text-right px-2.5 py-2.5">Won</th>
                    <th className="text-right px-2.5 py-2.5">Lost</th>
                    <th className="text-right px-2.5 py-2.5">Conv.</th>
                    <th className="text-right px-2.5 py-2.5">FU Pend/Done</th>
                    <th className="text-right px-3 py-2.5">Mtg / Visit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {stateRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-400">
                        No leads recorded for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    stateRows.map((row) => (
                      <tr
                        key={row.state}
                        onClick={() => handleToggleState(row.state)}
                        className={cn(
                          'hover:bg-slate-50 cursor-pointer tabular-nums',
                          activeSelectedState === row.state && 'bg-blue-50/60',
                        )}
                      >
                        <td className="px-3 py-2.5 font-semibold text-slate-900">
                          {row.state === 'State Not Available' ? (
                            <span className="text-amber-800">{row.state}</span>
                          ) : (
                            row.state
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-semibold">{row.leads}</td>
                        <td className="px-2.5 py-2.5 text-right">{row.institutions}</td>
                        <td className="px-2.5 py-2.5 text-right text-blue-700">{row.newCount}</td>
                        <td className="px-2.5 py-2.5 text-right text-teal-700">{row.interested}</td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-emerald-700">{row.won}</td>
                        <td className="px-2.5 py-2.5 text-right text-red-600">{row.lost}</td>
                        <td className="px-2.5 py-2.5 text-right">{row.conversionRate.toFixed(1)}%</td>
                        <td className="px-2.5 py-2.5 text-right">
                          <span className="text-amber-700">{row.followUpsPending}</span>/{row.followUpsCompleted}
                        </td>
                        <td className="px-3 py-2.5 text-right">{row.meetings} / {row.visits}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Cross-state Mismatch Callout */}
          {data && data.sampleCrossStateMismatch.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Cross-state Leads Detected ({data.sampleCrossStateMismatch.length}) — Lead State &amp; Institution State preserved independently
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {data.sampleCrossStateMismatch.slice(0, 6).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenLead?.(m.id)}
                    className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-left text-xs hover:bg-amber-50 cursor-pointer"
                  >
                    <div className="font-semibold text-slate-900 truncate">
                      {m.name} <span className="font-mono text-[10px] text-slate-400">{m.token}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Lead: <strong>{m.leadState}</strong> · Institution: <strong>{m.institutionState}</strong>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
