import type { PermissionMap } from '../lib/permissions';

async function req<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export interface DirectorDashboardData {
  today: string;
  timezone: string;
  range: { from: string; to: string; label: string };
  permissions: PermissionMap;
  kpis: {
    totalEmployees: number | null;
    activeEmployees: number | null;
    totalLeads: number | null;
    newLeads: number | null;
    inProgressLeads: number | null;
    interestedLeads: number | null;
    wonLeads: number | null;
    lostLeads: number | null;
    pendingFollowUps: number | null;
    dueTodayFollowUps: number | null;
    overdueFollowUps: number | null;
    upcomingMeetings: number | null;
    upcomingVisits: number | null;
    sheetsUploaded: number | null;
    sheetsAwaitingReview: number | null;
    sheetsApproved: number | null;
    recentActivitiesCount: number | null;
  };
  employeeOverview: Array<{
    userId: string;
    userCode: string;
    name: string;
    role: string;
    status: string;
    leadsCount: number;
    wonCount: number;
    interestedCount: number;
    overdueFollowUps: number;
    completedFollowUps: number;
    meetingsCompleted: number;
    visitsCompleted: number;
    sheetsUploaded: number;
    conversionRate: number;
  }>;
  roleOverview: Array<{
    role: string;
    employees: number;
    active: number;
    leads: number;
    won: number;
    overdue: number;
    sheets: number;
  }>;
  statusDistribution: Array<{ name: string; count: number; won: number; interested: number }>;
  productDistribution: Array<{ name: string; count: number; won: number; interested: number }>;
  campaignDistribution: Array<{ name: string; count: number; won: number; interested: number }>;
  stateDistribution: Array<{ name: string; count: number; won: number; interested: number }>;
  followUpSummary: { pending: number; dueToday: number; overdue: number; completed: number } | null;
  meetingSummary: { upcoming: number; completed: number; total: number; recent: Array<{ id: string; title: string; meetingDate: string; startTime: string; ownerName: string; status: string }> } | null;
  visitSummary: { upcoming: number; completed: number; total: number; recent: Array<{ id: string; title: string; visitDate: string; startTime: string; ownerName: string; city: string; status: string }> } | null;
  sheetSummary: {
    uploaded: number;
    awaitingReview: number;
    approved: number;
    recent: Array<{
      id: string;
      sheetCode: string;
      name: string;
      createdByName: string;
      creatorRole: string;
      status: string;
      totalRows: number;
      validRows: number;
      updatedAt: string;
    }>;
  } | null;
  recentActivities: Array<{
    id: string;
    leadId: string;
    leadToken: string;
    leadName: string;
    at: string;
    by: string;
    actorRole: string;
    ch: string;
    activityType: string;
    st: string;
    text: string;
  }>;
  filterOptions: {
    employees: Array<{ id: string; name: string; role: string; status: string }>;
    states: string[];
  };
}

export interface EmployeeOverviewRow {
  id: string;
  userCode: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
  emailVerified: boolean;
  joinedAt: string;
  lastLoginAt: string | null;
  canViewPerformance: boolean;
  assignedWork: number;
  leadsHandled: number | null;
  leadsUpdated: number | null;
  leadProgress: { newCount: number; inProgress: number; interested: number; won: number; lost: number } | null;
  followUps: { pending: number; overdue: number; completed: number } | null;
  meetingsCount: number | null;
  meetingsCompleted: number | null;
  visitsCount: number | null;
  visitsCompleted: number | null;
  recentActivitiesCount: number | null;
  lastActivityAt: string | null;
  conversionRate: number | null;
}

export interface EmployeeDetailData {
  employee: {
    id: string;
    userCode: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
    emailVerified: boolean;
    joinedAt: string;
    lastLoginAt: string | null;
  };
  canViewPerformance: boolean;
  assignedLeads: Array<{ id: string; token: string; name: string; institute: string; city: string; state: string; product: string; campaign: string; status: string; nextFollowUp: string; updatedAt: string }>;
  leadStatusSummary: Array<{ status: string; count: number }>;
  activityHistory: Array<{ id: string; leadId: string; leadToken: string; leadName: string; at: string; ch: string; activityType: string; st: string; outcome: string; text: string }>;
  followUpHistory: Array<{ id: string; followUpCode: string; leadId: string; leadToken: string; leadName: string; followUpDate: string; followUpTime: string; method: string; status: string; outcome: string; remarks: string }>;
  meetings: Array<{ id: string; meetingCode: string; title: string; meetingDate: string; startTime: string; mode: string; status: string; institutionName: string; outcome: string }>;
  visits: Array<{ id: string; visitCode: string; title: string; visitDate: string; startTime: string; city: string; status: string; institutionName: string; outcome: string }>;
  sheets: Array<{ id: string; sheetCode: string; name: string; sheetType: string; status: string; totalRows: number; validRows: number; role: string; updatedAt: string }>;
  allocations: Array<{ id: string; leadId: string; leadToken: string; leadName: string; direction: string; assignedToName: string; assignedByName: string; status: string; assignedAt: string }>;
  campaignActivity: {
    createdCampaigns: Array<{ id: string; name: string; status: string; source: string }>;
    leadCampaigns: Array<{ name: string; leads: number; won: number }>;
  };
  performanceSummary: {
    totalAssignedLeads: number;
    interestedLeads: number;
    wonLeads: number;
    lostLeads: number;
    conversionRate: number;
    followUpsCompleted: number;
    followUpsOverdue: number;
    meetingsCompleted: number;
    visitsCompleted: number;
  } | null;
  pendingWork: {
    overdueFollowUps: number;
    pendingFollowUps: number;
    upcomingMeetings: number;
    upcomingVisits: number;
    newLeads: number;
  };
}

export const directorApi = {
  getDashboard(params: Record<string, string | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    return req<DirectorDashboardData>(`/api/director/dashboard?${qs.toString()}`);
  },
  getEmployees(params?: { role?: string; status?: string; q?: string }) {
    const qs = new URLSearchParams();
    if (params?.role) qs.set('role', params.role);
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    return req<{
      today: string;
      employees: EmployeeOverviewRow[];
      summary: { total: number; active: number; pending: number; inactive: number };
    }>(`/api/director/employees?${qs.toString()}`);
  },
  getEmployeeDetail(id: string) {
    return req<EmployeeDetailData>(`/api/director/employees/${encodeURIComponent(id)}`);
  },
};
