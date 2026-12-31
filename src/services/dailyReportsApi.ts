export interface DailyStateBreakdown {
  state: string;
  count: number;
  leads: number;
  calls: number;
  followUpsCompleted: number;
}

export interface DailyActivityItem {
  id: string;
  timeIst: string;
  date: string;
  channel: string;
  activityType: string;
  leadId: string;
  leadToken: string;
  leadName: string;
  institute: string;
  leadState: string;
  institutionState: string;
  outcome: string;
  callClassification: 'connected' | 'not_connected' | 'missing_outcome' | 'n/a';
  status: string;
  text: string;
  sourceSheetName: string;
  nextActionDate: string;
}

export interface DailyPendingItem {
  id: string;
  type: 'follow_up' | 'meeting' | 'visit' | 'missing_call_outcome';
  dueDate: string;
  dueTime: string;
  leadId: string;
  leadToken: string;
  leadName: string;
  institute: string;
  leadState: string;
  institutionState: string;
  methodOrMode: string;
  status: string;
  note: string;
}

export interface DailyEmployeeSummary {
  id: string;
  runId: string;
  reportDate: string;
  employeeUserId: string;
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  employeeRole: string;
  totalLeadsHandled: number;
  newLeadsAdded: number;
  leadsUpdated: number;
  leadsAssigned: number;
  callsAttempted: number;
  callsConnected: number;
  callsNotConnected: number;
  callsMissingOutcome: number;
  followUpsCompleted: number;
  followUpsPending: number;
  meetingsCount: number;
  visitsCount: number;
  sheetsUploadedCount: number;
  campaignsUpdatedCount: number;
  otherActivitiesCount: number;
  totalActivitiesCount: number;
  leadStateBreakdown: DailyStateBreakdown[];
  institutionStateBreakdown: DailyStateBreakdown[];
  activities: DailyActivityItem[];
  pendingWork: DailyPendingItem[];
  missingOutcomes: DailyPendingItem[];
  status: string;
  collectedAt: string;
}

export interface DailyReportFileItem {
  id: string;
  reportCode: string;
  runId: string;
  reportDate: string;
  reportType: 'individual' | 'consolidated';
  employeeUserId: string | null;
  employeeCode: string;
  employeeName: string;
  employeeRole: string;
  version: number;
  isLatest: boolean;
  filename: string;
  fileSizeBytes: number;
  sha256: string;
  status: 'generating' | 'completed' | 'failed' | 'awaiting_retry';
  errorMessage: string;
  generatedByName: string;
  generatedAt: string | null;
  storedAt: string | null;
  createdAt: string;
  downloadUrl: string;
  viewUrl: string;
}

export interface DailyReportRunItem {
  id: string;
  reportDate: string;
  timezone: string;
  triggerMode: string;
  status: string;
  attemptCount: number;
  employeesWithWork: number;
  totalEmployeesScanned: number;
  totalRecordsCollected: number;
  individualPdfsCount: number;
  consolidatedPdfStatus: string;
  notificationStatus: string;
  errorMessage: string;
  triggeredByName: string;
  collectionStartedAt: string | null;
  collectionCompletedAt: string | null;
  pdfStartedAt: string | null;
  pdfCompletedAt: string | null;
  storageCompletedAt: string | null;
  createdAt: string;
}

export interface DailyOrgTotals {
  totalEmployeesScanned: number;
  employeesWithWork: number;
  totalLeadsHandled: number;
  newLeadsAdded: number;
  leadsUpdated: number;
  leadsAssigned: number;
  callsAttempted: number;
  callsConnected: number;
  callsNotConnected: number;
  callsMissingOutcome: number;
  followUpsCompleted: number;
  followUpsPending: number;
  meetingsCount: number;
  visitsCount: number;
  sheetsUploadedCount: number;
  campaignsUpdatedCount: number;
  otherActivitiesCount: number;
  totalActivitiesCount: number;
  totalRecordsCollected: number;
}

export interface SchedulerStatusResponse {
  timezone: string;
  scheduleLabel: string;
  nextRunIso: string;
  nextRunIst: string;
  currentlyRunningDates?: string[];
  latestRun?: DailyReportRunItem | null;
}

export interface DailySummaryResponse {
  reportDate: string;
  timezone: string;
  scope: 'self' | 'admin' | 'director';
  canViewEmployeeDetails?: boolean;
  summary?: DailyEmployeeSummary | null;
  reportFile?: DailyReportFileItem | null;
  run?: DailyReportRunItem | null;
  orgTotals?: DailyOrgTotals | null;
  leadStateBreakdown?: DailyStateBreakdown[];
  institutionStateBreakdown?: DailyStateBreakdown[];
  consolidatedFile?: DailyReportFileItem | null;
  employees?: DailyEmployeeSummary[];
  employeeOptions?: Array<{ id: string; userCode: string; name: string; role: string }>;
}

async function apiJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function getPreviousIstDateClient(): string {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayIst = fmt.format(now);
  const d = new Date(`${todayIst}T12:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() - 1);
  return fmt.format(d);
}

export const dailyReportsApi = {
  getSchedulerStatus(): Promise<SchedulerStatusResponse> {
    return apiJson('/api/daily-reports/scheduler-status');
  },

  getSummary(params: { date: string; employeeId?: string }): Promise<DailySummaryResponse> {
    const qs = new URLSearchParams({ date: params.date });
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    return apiJson(`/api/daily-reports/summary?${qs.toString()}`);
  },

  listFiles(params?: {
    date?: string;
    from?: string;
    to?: string;
    employeeId?: string;
    reportType?: string;
    status?: string;
    includeHistory?: boolean;
  }): Promise<{ files: DailyReportFileItem[] }> {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.employeeId) qs.set('employeeId', params.employeeId);
    if (params?.reportType) qs.set('reportType', params.reportType);
    if (params?.status) qs.set('status', params.status);
    if (params?.includeHistory) qs.set('includeHistory', 'true');
    return apiJson(`/api/daily-reports/files?${qs.toString()}`);
  },

  listRuns(params?: { from?: string; to?: string; status?: string }): Promise<{ runs: DailyReportRunItem[] }> {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.status) qs.set('status', params.status);
    return apiJson(`/api/daily-reports/runs?${qs.toString()}`);
  },

  triggerRun(reportDate: string): Promise<{ individualFilesCount: number; consolidatedFileId: string | null; failedFilesCount: number }> {
    return apiJson('/api/daily-reports/run', {
      method: 'POST',
      body: JSON.stringify({ reportDate }),
    });
  },

  retryRun(runId: string): Promise<{ individualFilesCount: number; consolidatedFileId: string | null; failedFilesCount: number }> {
    return apiJson(`/api/daily-reports/runs/${encodeURIComponent(runId)}/retry`, {
      method: 'POST',
    });
  },

  retryFile(fileId: string): Promise<{ file: DailyReportFileItem }> {
    return apiJson(`/api/daily-reports/files/${encodeURIComponent(fileId)}/retry`, {
      method: 'POST',
    });
  },

  /**
   * Securely downloads an authorised PDF using fetch + Blob URL so no public URL is ever exposed.
   */
  async downloadPdf(file: DailyReportFileItem): Promise<void> {
    const res = await fetch(file.downloadUrl, { credentials: 'include' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error || `Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = file.filename || `${file.reportCode}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
  },

  /**
   * Fetches an authorised PDF and returns a temporary Blob URL for in-app iframe preview modal.
   */
  async fetchViewBlobUrl(file: DailyReportFileItem): Promise<string> {
    const res = await fetch(file.viewUrl, { credentials: 'include' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error || `Preview failed (${res.status})`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};
