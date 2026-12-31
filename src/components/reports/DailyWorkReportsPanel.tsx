import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  History,
  Phone,
  Play,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { cn } from '@/src/lib/utils';
import {
  dailyReportsApi,
  getPreviousIstDateClient,
  type DailyReportFileItem,
  type DailyReportRunItem,
  type DailyStateBreakdown,
  type DailySummaryResponse,
  type SchedulerStatusResponse,
} from '@/src/services/dailyReportsApi';

interface DailyWorkReportsPanelProps {
  mode: 'employee' | 'admin' | 'director';
  title?: string;
}

function roleLabel(role: string): string {
  const map: Record<string, string> = {
    super_admin: 'Super Admin',
    director: 'Director',
    marketing_manager: 'Marketing Manager',
    seo_manager: 'SEO Manager',
    executive: 'Executive',
  };
  return map[role] || role || 'Employee';
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatIstStamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' IST'
  );
}

function statusMeta(status: string): { label: string; cls: string } {
  const map: Record<string, { label: string; cls: string }> = {
    storage_completed: { label: 'Completed & Stored', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    completed: { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    pdf_completed: { label: 'PDF Completed', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    collection_completed: { label: 'Collection Done', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    collection_started: { label: 'Collecting…', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    pdf_started: { label: 'Generating PDFs…', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    generating: { label: 'Generating…', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    collection_failed: { label: 'Collection Failed', cls: 'bg-red-50 text-red-700 border-red-200' },
    pdf_failed: { label: 'PDF Failed', cls: 'bg-red-50 text-red-700 border-red-200' },
    failed: { label: 'Failed', cls: 'bg-red-50 text-red-700 border-red-200' },
    awaiting_retry: { label: 'Awaiting Retry', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    sent: { label: 'Notified', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    partial: { label: 'Partial Alerts', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
    skipped: { label: 'Skipped', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
    pending: { label: 'Pending', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  };
  return map[status] || { label: status.replace(/_/g, ' '), cls: 'bg-slate-100 text-slate-700 border-slate-200' };
}

function StatusChip({ status }: { status: string }) {
  const m = statusMeta(status);
  return (
    <span className={cn('inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap', m.cls)}>
      {m.label}
    </span>
  );
}

function StateBreakdownTable({ title, rows }: { title: string; rows: DailyStateBreakdown[] }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-800">{title}</span>
        <span className="text-[10px] text-slate-500">Separate CRM field</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-5 px-3 text-center text-xs text-slate-400">No records for this date.</p>
      ) : (
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white border-b border-slate-100">
              <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className="text-left px-3 py-1.5 font-semibold">State</th>
                <th className="text-right px-2 py-1.5 font-semibold">Leads</th>
                <th className="text-right px-2 py-1.5 font-semibold">Calls</th>
                <th className="text-right px-3 py-1.5 font-semibold">FU Done</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.state} className="hover:bg-slate-50/70">
                  <td className="px-3 py-1.5 font-medium text-slate-800">{r.state}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">{r.leads}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">{r.calls}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700 font-medium">{r.followUpsCompleted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DailyWorkReportsPanel({ mode, title }: DailyWorkReportsPanelProps) {
  const isAdmin = mode === 'admin';
  const isDirector = mode === 'director';
  const isEmployee = mode === 'employee';

  const [selectedDate, setSelectedDate] = useState<string>(() => getPreviousIstDateClient());
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');
  const [reportTypeFilter, setReportTypeFilter] = useState<string>('');
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'summary' | 'pdfs' | 'runs'>('summary');

  const [scheduler, setScheduler] = useState<SchedulerStatusResponse | null>(null);
  const [summaryData, setSummaryData] = useState<DailySummaryResponse | null>(null);
  const [files, setFiles] = useState<DailyReportFileItem[]>([]);
  const [runs, setRuns] = useState<DailyReportRunItem[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string>('');
  const [notice, setNotice] = useState<string>('');

  const [previewFile, setPreviewFile] = useState<DailyReportFileItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [schedRes, sumRes, filesRes] = await Promise.all([
        dailyReportsApi.getSchedulerStatus(),
        dailyReportsApi.getSummary({
          date: selectedDate,
          employeeId: isEmployee ? undefined : selectedEmployeeId || undefined,
        }),
        dailyReportsApi.listFiles({
          employeeId: isEmployee ? undefined : selectedEmployeeId || undefined,
          reportType: isEmployee ? undefined : reportTypeFilter || undefined,
          includeHistory: showHistory,
        }),
      ]);
      setScheduler(schedRes);
      setSummaryData(sumRes);
      setFiles(filesRes.files);

      if (isAdmin || isDirector) {
        const runsRes = await dailyReportsApi.listRuns();
        setRuns(runsRes.runs);
      }
    } catch (err) {
      setError((err as Error).message || 'Failed to load daily work reports.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedEmployeeId, reportTypeFilter, showHistory, isEmployee, isAdmin, isDirector]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleRunNow = async () => {
    if (!isAdmin || running) return;
    setRunning(true);
    setError('');
    setNotice('');
    try {
      const res = await dailyReportsApi.triggerRun(selectedDate);
      if (res.failedFilesCount > 0) {
        setNotice(`Collection completed for ${selectedDate}, but ${res.failedFilesCount} PDF(s) failed. Use Retry in Process Monitor or PDF Library.`);
      } else {
        setNotice(`Daily collection & PDFs completed for ${selectedDate}: ${res.individualFilesCount} individual + 1 consolidated report stored securely.`);
      }
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Failed to run daily report pipeline.');
      await loadData();
    } finally {
      setRunning(false);
    }
  };

  const handleRetryRun = async (runId: string) => {
    if (!isAdmin || retryingId) return;
    setRetryingId(runId);
    setError('');
    setNotice('');
    try {
      await dailyReportsApi.retryRun(runId);
      setNotice('Retry completed successfully without duplicating existing summaries.');
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'Retry failed.');
      await loadData();
    } finally {
      setRetryingId(null);
    }
  };

  const handleRetryFile = async (fileId: string) => {
    if (!isAdmin || retryingId) return;
    setRetryingId(fileId);
    setError('');
    setNotice('');
    try {
      const res = await dailyReportsApi.retryFile(fileId);
      setNotice(`Regenerated ${res.file.reportCode} (v${res.file.version}) and stored centrally.`);
      await loadData();
    } catch (err) {
      setError((err as Error).message || 'PDF retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleDownload = async (file: DailyReportFileItem) => {
    setError('');
    try {
      await dailyReportsApi.downloadPdf(file);
    } catch (err) {
      setError((err as Error).message || 'Failed to download PDF.');
    }
  };

  const handlePreview = async (file: DailyReportFileItem) => {
    setError('');
    setPreviewFile(file);
    setPreviewLoading(true);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    try {
      const url = await dailyReportsApi.fetchViewBlobUrl(file);
      setPreviewUrl(url);
    } catch (err) {
      setError((err as Error).message || 'Failed to preview PDF.');
      setPreviewFile(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewFile(null);
  };

  const heading =
    title ||
    (isEmployee
      ? 'My Daily Work Summary & PDF Reports'
      : isDirector
        ? 'Organisation Daily Work & PDF Reports (Read-only)'
        : 'Automated Daily Work Collection & PDF Reports');

  const ownSummary = summaryData?.summary || null;
  const orgTotals = summaryData?.orgTotals || null;
  const activeRun = summaryData?.run || null;
  const employeesList = summaryData?.employees || [];
  const leadStates = isEmployee
    ? ownSummary?.leadStateBreakdown || []
    : summaryData?.leadStateBreakdown || [];
  const instStates = isEmployee
    ? ownSummary?.institutionStateBreakdown || []
    : summaryData?.institutionStateBreakdown || [];

  return (
    <Card className="overflow-hidden border-slate-200/90">
      <CardHeader className="pb-3 border-b border-slate-100 bg-slate-50/50">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base flex items-center gap-2 text-slate-900">
              <FileText className="w-4 h-4 text-[var(--color-brand)] shrink-0" />
              <span>{heading}</span>
            </CardTitle>
            <CardDescription className="text-xs mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {scheduler?.scheduleLabel || 'Daily at 12:00 AM IST (Asia/Kolkata)'}
              </span>
              {scheduler?.nextRunIst && (
                <span className="text-slate-500">Next run: {scheduler.nextRunIst}</span>
              )}
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <ShieldCheck className="w-3 h-3" />
                Protected storage
              </span>
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Report date"
                className="text-xs font-medium text-slate-800 bg-transparent focus:outline-none tabular-nums"
              />
            </div>

            {!isEmployee && summaryData?.employeeOptions && summaryData.employeeOptions.length > 0 && (
              <select
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                aria-label="Filter employee"
                className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-1 focus:ring-[var(--color-brand)]"
              >
                <option value="">All employees</option>
                {summaryData.employeeOptions.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.userCode})
                  </option>
                ))}
              </select>
            )}

            <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading} className="h-8">
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              Refresh
            </Button>

            {isAdmin && (
              <Button size="sm" onClick={() => void handleRunNow()} disabled={running} className="h-8 bg-[var(--color-brand)] hover:bg-blue-700 text-white">
                <Play className="w-3.5 h-3.5" />
                {running ? 'Running…' : 'Run for Date'}
              </Button>
            )}
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2 border-t border-slate-200/60">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'summary'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70',
              )}
            >
              Daily Summary
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pdfs')}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5',
                activeTab === 'pdfs'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70',
              )}
            >
              <FileText className="w-3.5 h-3.5" />
              {isEmployee ? 'My PDF Reports' : 'Stored PDF Library'}
              <span className="text-[10px] opacity-80">({files.length})</span>
            </button>
            {(isAdmin || isDirector) && (
              <button
                type="button"
                onClick={() => setActiveTab('runs')}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5',
                  activeTab === 'runs'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70',
                )}
              >
                <History className="w-3.5 h-3.5" />
                Process Monitor
              </button>
            )}
          </div>

          {!isEmployee && activeRun && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Status ({selectedDate}):</span>
              <StatusChip status={activeRun.status} />
              {isAdmin && (activeRun.status === 'collection_failed' || activeRun.status === 'pdf_failed' || activeRun.status === 'awaiting_retry') && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRetryRun(activeRun.id)}
                  disabled={retryingId === activeRun.id}
                  className="h-6 px-2 text-[11px] border-amber-300 text-amber-800 hover:bg-amber-50"
                >
                  Retry Run
                </Button>
              )}
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-4 space-y-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="flex-1">{notice}</span>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-400">Loading daily work reports…</div>
        ) : activeTab === 'summary' ? (
          isEmployee ? (
            !ownSummary ? (
              <div className="py-8 text-center text-xs text-slate-500 space-y-1">
                <p className="font-medium text-slate-700">No daily report snapshot available for {selectedDate}.</p>
                <p>Reports are generated automatically every night at 12:00 AM IST for the previous completed calendar day.</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Leads Handled</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{ownSummary.totalLeadsHandled}</div>
                    <div className="text-[10px] text-slate-500">{ownSummary.newLeadsAdded} new · {ownSummary.leadsUpdated} upd</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Calls Attempted</div>
                    <div className="text-xl font-bold text-blue-700 tabular-nums mt-0.5">{ownSummary.callsAttempted}</div>
                    <div className="text-[10px] text-slate-500">{ownSummary.callsConnected} conn · {ownSummary.callsNotConnected} NC</div>
                  </div>
                  <div className={cn('rounded-lg border p-3', ownSummary.callsMissingOutcome > 0 ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-white')}>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Missing Outcomes</div>
                    <div className={cn('text-xl font-bold tabular-nums mt-0.5', ownSummary.callsMissingOutcome > 0 ? 'text-amber-800' : 'text-emerald-700')}>
                      {ownSummary.callsMissingOutcome}
                    </div>
                    <div className="text-[10px] text-slate-500">{ownSummary.callsMissingOutcome > 0 ? 'Needs update' : 'All logged'}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">FU Completed</div>
                    <div className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{ownSummary.followUpsCompleted}</div>
                    <div className="text-[10px] text-slate-500">{ownSummary.followUpsPending} pending</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Meetings / Visits</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{ownSummary.meetingsCount} / {ownSummary.visitsCount}</div>
                    <div className="text-[10px] text-slate-500">Scheduled &amp; done</div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 bg-white">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Other Activities</div>
                    <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{ownSummary.otherActivitiesCount}</div>
                    <div className="text-[10px] text-slate-500">Sheets, imports, etc.</div>
                  </div>
                </div>

                {summaryData?.reportFile && summaryData.reportFile.status === 'completed' && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-semibold text-slate-900">Your Daily PDF Report ({selectedDate}):</span>{' '}
                      <span className="font-mono text-[11px] text-slate-600">{summaryData.reportFile.reportCode}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" className="h-7 text-xs bg-white" onClick={() => void handlePreview(summaryData.reportFile!)}>
                        <Eye className="w-3.5 h-3.5" /> View
                      </Button>
                      <Button size="sm" className="h-7 text-xs bg-[var(--color-brand)] text-white" onClick={() => void handleDownload(summaryData.reportFile!)}>
                        <Download className="w-3.5 h-3.5" /> Download PDF
                      </Button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <StateBreakdownTable title="Lead State Breakdown" rows={leadStates} />
                  <StateBreakdownTable title="Institution State Breakdown" rows={instStates} />
                </div>

                {ownSummary.missingOutcomes.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-3">
                    <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5 mb-2">
                      <Phone className="w-3.5 h-3.5" />
                      Calls Missing Outcomes ({ownSummary.missingOutcomes.length})
                    </div>
                    <ul className="space-y-1 text-xs text-amber-900/90">
                      {ownSummary.missingOutcomes.map((m) => (
                        <li key={m.id} className="flex flex-wrap justify-between gap-2">
                          <span>
                            <strong>{m.leadName}</strong> {m.leadToken ? `(${m.leadToken})` : ''} — {m.note}
                          </span>
                          <span className="tabular-nums text-[11px] text-amber-800">{m.dueTime}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          ) : !orgTotals ? (
            <div className="py-8 text-center text-xs text-slate-500 space-y-2">
              <p className="font-medium text-slate-700">No daily report collection found for {selectedDate}.</p>
              {activeRun?.status === 'collection_failed' && (
                <p className="text-red-700">
                  Last collection failed: {activeRun.errorMessage || 'Unknown error'}. Final PDFs were blocked to protect reporting accuracy.
                </p>
              )}
              {isAdmin && (
                <Button size="sm" onClick={() => void handleRunNow()} disabled={running} className="bg-[var(--color-brand)] text-white">
                  <Play className="w-3.5 h-3.5" /> Collect &amp; Generate PDFs for {selectedDate}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Org Daily Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Employees w/ Work</div>
                  <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
                    {orgTotals.employeesWithWork} <span className="text-xs font-normal text-slate-400">/ {orgTotals.totalEmployeesScanned}</span>
                  </div>
                  <div className="text-[10px] text-slate-500">{orgTotals.totalRecordsCollected} records</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Leads Handled</div>
                  <div className="text-xl font-bold text-blue-700 tabular-nums mt-0.5">{orgTotals.totalLeadsHandled}</div>
                  <div className="text-[10px] text-slate-500">{orgTotals.newLeadsAdded} new · {orgTotals.leadsUpdated} upd</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Calls Attempted</div>
                  <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{orgTotals.callsAttempted}</div>
                  <div className="text-[10px] text-slate-500">{orgTotals.callsConnected} conn · {orgTotals.callsNotConnected} NC</div>
                </div>
                <div className={cn('rounded-lg border p-3', orgTotals.callsMissingOutcome > 0 ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-white')}>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Missing Outcomes</div>
                  <div className={cn('text-xl font-bold tabular-nums mt-0.5', orgTotals.callsMissingOutcome > 0 ? 'text-amber-800' : 'text-emerald-700')}>
                    {orgTotals.callsMissingOutcome}
                  </div>
                  <div className="text-[10px] text-slate-500">{orgTotals.callsMissingOutcome > 0 ? 'Flagged calls' : 'Clean logs'}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Follow-ups</div>
                  <div className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{orgTotals.followUpsCompleted}</div>
                  <div className="text-[10px] text-slate-500">{orgTotals.followUpsPending} pending</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 bg-white">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Meetings / Visits</div>
                  <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{orgTotals.meetingsCount} / {orgTotals.visitsCount}</div>
                  <div className="text-[10px] text-slate-500">{orgTotals.otherActivitiesCount} other events</div>
                </div>
              </div>

              {/* Consolidated PDF Quick Banner */}
              {summaryData?.consolidatedFile && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">Consolidated Organisation PDF ({selectedDate})</span>
                    <span className="font-mono text-[11px] text-slate-600">{summaryData.consolidatedFile.reportCode}</span>
                    <StatusChip status={summaryData.consolidatedFile.status} />
                  </div>
                  <div className="flex items-center gap-2">
                    {summaryData.consolidatedFile.status === 'completed' ? (
                      <>
                        <Button size="sm" variant="outline" className="h-7 text-xs bg-white" onClick={() => void handlePreview(summaryData.consolidatedFile!)}>
                          <Eye className="w-3.5 h-3.5" /> View
                        </Button>
                        <Button size="sm" className="h-7 text-xs bg-[var(--color-brand)] text-white" onClick={() => void handleDownload(summaryData.consolidatedFile!)}>
                          <Download className="w-3.5 h-3.5" /> Download PDF
                        </Button>
                      </>
                    ) : isAdmin ? (
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void handleRetryFile(summaryData.consolidatedFile!.id)}>
                        Retry PDF
                      </Button>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Employee-wise Summary Table */}
              {summaryData?.canViewEmployeeDetails !== false && (
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-slate-500" />
                      Employee-wise Daily Work Summary
                    </span>
                    <span className="text-[10px] text-slate-500">{employeesList.length} employee(s)</span>
                  </div>
                  {employeesList.length === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-400">No employee activity collected for this date.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="border-b border-slate-200 bg-white text-[10px] uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="text-left px-3 py-2 font-semibold">Employee</th>
                            <th className="text-left px-2 py-2 font-semibold">Role</th>
                            <th className="text-right px-2 py-2 font-semibold">Leads</th>
                            <th className="text-right px-2 py-2 font-semibold">New/Upd</th>
                            <th className="text-right px-2 py-2 font-semibold">Calls</th>
                            <th className="text-right px-2 py-2 font-semibold">Conn</th>
                            <th className="text-right px-2 py-2 font-semibold">NC</th>
                            <th className="text-right px-2 py-2 font-semibold">Missing</th>
                            <th className="text-right px-2 py-2 font-semibold">FU Done</th>
                            <th className="text-right px-2 py-2 font-semibold">FU Pend</th>
                            <th className="text-right px-2 py-2 font-semibold">Mtg/Vis</th>
                            <th className="text-right px-3 py-2 font-semibold">Other</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {employeesList.map((e) => (
                            <tr key={e.id} className={cn('hover:bg-slate-50', e.callsMissingOutcome > 0 && 'bg-amber-50/40')}>
                              <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                                {e.employeeName}{' '}
                                <span className="font-mono text-[10px] text-slate-400">{e.employeeCode}</span>
                              </td>
                              <td className="px-2 py-2 text-slate-600 whitespace-nowrap">{roleLabel(e.employeeRole)}</td>
                              <td className="px-2 py-2 text-right tabular-nums">{e.totalLeadsHandled}</td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-600">{e.newLeadsAdded}/{e.leadsUpdated}</td>
                              <td className="px-2 py-2 text-right tabular-nums font-medium">{e.callsAttempted}</td>
                              <td className="px-2 py-2 text-right tabular-nums text-emerald-700">{e.callsConnected}</td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-500">{e.callsNotConnected}</td>
                              <td className={cn('px-2 py-2 text-right tabular-nums font-semibold', e.callsMissingOutcome > 0 ? 'text-amber-700' : 'text-slate-400')}>
                                {e.callsMissingOutcome}
                              </td>
                              <td className="px-2 py-2 text-right tabular-nums text-emerald-700">{e.followUpsCompleted}</td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-600">{e.followUpsPending}</td>
                              <td className="px-2 py-2 text-right tabular-nums text-slate-600">{e.meetingsCount}/{e.visitsCount}</td>
                              <td className="px-3 py-2 text-right tabular-nums text-slate-600">{e.otherActivitiesCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Separate Lead State & Institution State Tables */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <StateBreakdownTable title="Lead State Breakdown (Separate)" rows={leadStates} />
                <StateBreakdownTable title="Institution State Breakdown (Separate)" rows={instStates} />
              </div>
            </div>
          )
        ) : activeTab === 'pdfs' ? (
          <div className="space-y-3">
            {!isEmployee && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reportTypeFilter}
                  onChange={(e) => setReportTypeFilter(e.target.value)}
                  aria-label="Filter report type"
                  className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
                >
                  <option value="">All report types</option>
                  <option value="consolidated">Consolidated (Org)</option>
                  <option value="individual">Individual (Employee)</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showHistory}
                    onChange={(e) => setShowHistory(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Include earlier versions
                </label>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              {files.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">No stored PDF reports match your filters yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Date</th>
                        <th className="text-left px-2 py-2 font-semibold">Report Ref</th>
                        <th className="text-left px-2 py-2 font-semibold">Type</th>
                        <th className="text-left px-2 py-2 font-semibold">Employee</th>
                        <th className="text-left px-2 py-2 font-semibold">Status</th>
                        <th className="text-right px-2 py-2 font-semibold">Size</th>
                        <th className="text-right px-3 py-2 font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {files.map((f) => (
                        <tr key={f.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 tabular-nums whitespace-nowrap font-medium text-slate-800">{f.reportDate}</td>
                          <td className="px-2 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {f.reportCode}
                            <span className="ml-1 text-slate-400">v{f.version}</span>
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap capitalize text-slate-700">{f.reportType}</td>
                          <td className="px-2 py-2 whitespace-nowrap text-slate-700">
                            {f.reportType === 'consolidated' ? 'Organisation' : f.employeeName}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap"><StatusChip status={f.status} /></td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-500 whitespace-nowrap">{formatBytes(f.fileSizeBytes)}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {f.status === 'completed' && (
                                <>
                                  <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => void handlePreview(f)}>
                                    <Eye className="w-3 h-3" /> View
                                  </Button>
                                  <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => void handleDownload(f)}>
                                    <Download className="w-3 h-3" /> PDF
                                  </Button>
                                </>
                              )}
                              {isAdmin && (f.status === 'failed' || f.status === 'awaiting_retry') && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-[11px] border-amber-300 text-amber-800"
                                  disabled={retryingId === f.id}
                                  onClick={() => void handleRetryFile(f.id)}
                                >
                                  Retry
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Process Monitor Tab (Admin & Director) */
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {runs.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">No collection runs recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Report Date</th>
                      <th className="text-left px-2 py-2 font-semibold">Status</th>
                      <th className="text-left px-2 py-2 font-semibold">Trigger</th>
                      <th className="text-right px-2 py-2 font-semibold">Records</th>
                      <th className="text-right px-2 py-2 font-semibold">Ind PDFs</th>
                      <th className="text-left px-2 py-2 font-semibold">Consolidated</th>
                      <th className="text-left px-2 py-2 font-semibold">Alerts</th>
                      <th className="text-left px-2 py-2 font-semibold">Completed</th>
                      {isAdmin && <th className="text-right px-3 py-2 font-semibold">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.map((r) => (
                      <tr key={r.id} className={cn('hover:bg-slate-50', r.status.includes('failed') && 'bg-red-50/40')}>
                        <td className="px-3 py-2 font-medium tabular-nums whitespace-nowrap">{r.reportDate}</td>
                        <td className="px-2 py-2 whitespace-nowrap"><StatusChip status={r.status} /></td>
                        <td className="px-2 py-2 capitalize text-slate-600 whitespace-nowrap">
                          {r.triggerMode} #{r.attemptCount}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{r.totalRecordsCollected}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{r.individualPdfsCount}</td>
                        <td className="px-2 py-2 whitespace-nowrap"><StatusChip status={r.consolidatedPdfStatus} /></td>
                        <td className="px-2 py-2 whitespace-nowrap"><StatusChip status={r.notificationStatus} /></td>
                        <td className="px-2 py-2 text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                          {formatIstStamp(r.storageCompletedAt || r.pdfCompletedAt || r.collectionCompletedAt)}
                        </td>
                        {isAdmin && (
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {(r.status.includes('failed') || r.status === 'awaiting_retry') && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px] border-amber-300 text-amber-800"
                                disabled={retryingId === r.id}
                                onClick={() => void handleRetryRun(r.id)}
                              >
                                Retry
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </CardContent>

      {/* In-App Protected PDF Viewer Modal (no public URL, Blob stream only) */}
      {previewFile && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {previewFile.reportType === 'consolidated'
                    ? `Consolidated Daily Report (${previewFile.reportDate})`
                    : `${previewFile.employeeName} — Daily Report (${previewFile.reportDate})`}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {previewFile.reportCode} • v{previewFile.version} • {formatBytes(previewFile.fileSizeBytes)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" className="h-8 bg-[var(--color-brand)] text-white" onClick={() => void handleDownload(previewFile)}>
                  <Download className="w-3.5 h-3.5" /> Download
                </Button>
                <Button size="sm" variant="outline" className="h-8" onClick={closePreview} aria-label="Close preview">
                  <X className="w-4 h-4" />
                </Button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100">
              {previewLoading || !previewUrl ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500">
                  Loading protected PDF document…
                </div>
              ) : (
                <iframe
                  title={previewFile.reportCode}
                  src={previewUrl}
                  className="w-full h-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
