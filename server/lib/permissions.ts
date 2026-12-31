export type PermissionKey =
  // Director monitoring & dashboard permissions (Phase 5A–5C)
  | 'viewDirectorDashboard'
  | 'viewAllEmployees'
  | 'viewExecutivePerformance'
  | 'viewMarketingPerformance'
  | 'viewSeoPerformance'
  | 'viewDirectorPerformance'
  | 'viewAllLeads'
  | 'viewSheetManagement'
  | 'viewLeadActivity'
  | 'viewFollowUps'
  | 'viewMeetings'
  | 'viewVisits'
  | 'viewCalendar'
  | 'viewStateAnalysis'
  | 'viewDailyReports'
  // Communication permissions (Phase 5D) — configurable per role/account
  | 'commAccess'
  | 'commSendEveryone'
  | 'commSendByRole'
  | 'commSendSelected'
  | 'commSendIndividual'
  | 'commReply'
  | 'commViewHistory'
  | 'commViewAckReports';

export type PermissionMap = Record<PermissionKey, boolean>;

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
  group: 'director_monitoring' | 'communication';
  directorOnly?: boolean;
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  // Director monitoring permissions
  { key: 'viewDirectorDashboard', label: 'View Director dashboard', description: 'Access the organisation-wide Director overview dashboard.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewAllEmployees', label: 'View all employee accounts', description: 'View read-only Employee Overview directory and work profiles.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewExecutivePerformance', label: 'View Executive performance', description: 'Monitor Executive leads, follow-ups, meetings, visits and conversion metrics.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewMarketingPerformance', label: 'View Marketing Manager performance', description: 'Monitor Marketing Manager sheet, campaign and allocation metrics.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewSeoPerformance', label: 'View SEO Manager performance', description: 'Monitor SEO Manager uploads, review queue and source metrics.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewDirectorPerformance', label: 'View Director performance', description: 'View Director oversight activity metrics.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewAllLeads', label: 'View All Leads', description: 'Read-only access to the central lead register.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewSheetManagement', label: 'View Sheet Management', description: 'Read-only visibility into uploaded sheets and review status.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewLeadActivity', label: 'View Lead Activity', description: 'Read-only access to organisation-wide lead activity logs.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewFollowUps', label: 'View Follow-ups', description: 'Read-only access to pending, due today and overdue follow-ups.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewMeetings', label: 'View Meetings', description: 'Read-only access to scheduled and completed meetings.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewVisits', label: 'View Visits', description: 'Read-only access to scheduled and completed site visits.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewCalendar', label: 'View Calendar', description: 'Read-only access to the unified meetings and visits calendar.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewStateAnalysis', label: 'View state-wise analysis', description: 'Access India state-wise Lead State and Institution State analysis.', group: 'director_monitoring', directorOnly: true },
  { key: 'viewDailyReports', label: 'View daily reports', description: 'Ready for automated daily PDF reports in Phase 5E/5F.', group: 'director_monitoring', directorOnly: true },
  // Communication permissions
  { key: 'commAccess', label: 'Can access Communication', description: 'Open the shared Communication inbox and notifications.', group: 'communication' },
  { key: 'commSendEveryone', label: 'Can send messages to everyone', description: 'Broadcast messages to all active employees.', group: 'communication' },
  { key: 'commSendByRole', label: 'Can send role-wise messages', description: 'Send messages to all active users of selected roles.', group: 'communication' },
  { key: 'commSendSelected', label: 'Can send to selected employees', description: 'Send messages to multiple manually selected employees.', group: 'communication' },
  { key: 'commSendIndividual', label: 'Can send individual messages', description: 'Send direct messages to a single employee.', group: 'communication' },
  { key: 'commReply', label: 'Can reply', description: 'Reply inside permitted communication threads.', group: 'communication' },
  { key: 'commViewHistory', label: 'Can view communication history', description: 'Browse permitted past messages and threads with search filters.', group: 'communication' },
  { key: 'commViewAckReports', label: 'Can view acknowledgement reports', description: 'View recipient read and acknowledgement status reports.', group: 'communication' },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_DEFINITIONS.map((p) => p.key);

export function getDefaultPermissionsForRole(role: string): PermissionMap {
  if (role === 'super_admin') {
    return Object.fromEntries(ALL_PERMISSION_KEYS.map((k) => [k, true])) as PermissionMap;
  }

  if (role === 'director') {
    // Monitoring views enabled by default; Super Admin can independently revoke any of them.
    // Communication sending defaults conservatively — Super Admin grants broadcast/role/ack report powers.
    return {
      viewDirectorDashboard: true,
      viewAllEmployees: true,
      viewExecutivePerformance: true,
      viewMarketingPerformance: true,
      viewSeoPerformance: true,
      viewDirectorPerformance: true,
      viewAllLeads: true,
      viewSheetManagement: true,
      viewLeadActivity: true,
      viewFollowUps: true,
      viewMeetings: true,
      viewVisits: true,
      viewCalendar: true,
      viewStateAnalysis: true,
      viewDailyReports: false,
      commAccess: true,
      commSendEveryone: false,
      commSendByRole: false,
      commSendSelected: false,
      commSendIndividual: false,
      commReply: true,
      commViewHistory: true,
      commViewAckReports: false,
    };
  }

  if (role === 'marketing_manager') {
    return {
      viewDirectorDashboard: false,
      viewAllEmployees: false,
      viewExecutivePerformance: false,
      viewMarketingPerformance: false,
      viewSeoPerformance: false,
      viewDirectorPerformance: false,
      viewAllLeads: true,
      viewSheetManagement: true,
      viewLeadActivity: true,
      viewFollowUps: true,
      viewMeetings: true,
      viewVisits: true,
      viewCalendar: true,
      viewStateAnalysis: true,
      viewDailyReports: false,
      commAccess: true,
      commSendEveryone: false,
      commSendByRole: false,
      commSendSelected: false,
      commSendIndividual: false,
      commReply: true,
      commViewHistory: true,
      commViewAckReports: false,
    };
  }

  if (role === 'seo_manager') {
    return {
      viewDirectorDashboard: false,
      viewAllEmployees: false,
      viewExecutivePerformance: false,
      viewMarketingPerformance: false,
      viewSeoPerformance: false,
      viewDirectorPerformance: false,
      viewAllLeads: true,
      viewSheetManagement: false,
      viewLeadActivity: false,
      viewFollowUps: true,
      viewMeetings: false,
      viewVisits: false,
      viewCalendar: false,
      viewStateAnalysis: true,
      viewDailyReports: false,
      commAccess: true,
      commSendEveryone: false,
      commSendByRole: false,
      commSendSelected: false,
      commSendIndividual: false,
      commReply: true,
      commViewHistory: true,
      commViewAckReports: false,
    };
  }

  // Executive defaults
  return {
    viewDirectorDashboard: false,
    viewAllEmployees: false,
    viewExecutivePerformance: false,
    viewMarketingPerformance: false,
    viewSeoPerformance: false,
    viewDirectorPerformance: false,
    viewAllLeads: false,
    viewSheetManagement: false,
    viewLeadActivity: true,
    viewFollowUps: true,
    viewMeetings: true,
    viewVisits: true,
    viewCalendar: true,
    viewStateAnalysis: true,
    viewDailyReports: false,
    commAccess: true,
    commSendEveryone: false,
    commSendByRole: false,
    commSendSelected: false,
    commSendIndividual: false,
    commReply: true,
    commViewHistory: true,
    commViewAckReports: false,
  };
}

export function resolveEffectivePermissions(
  role: string,
  overridesJson?: string | null,
): PermissionMap {
  const base = getDefaultPermissionsForRole(role);
  // Super Admin always retains all permissions
  if (role === 'super_admin') return base;

  if (!overridesJson) return base;
  try {
    const parsed = JSON.parse(overridesJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return base;
    for (const key of ALL_PERMISSION_KEYS) {
      if (typeof parsed[key] === 'boolean') {
        base[key] = parsed[key] as boolean;
      }
    }
  } catch {
    // ignore malformed override json and use defaults
  }
  return base;
}

export function sanitizePermissionPatch(
  patch: Record<string, unknown>,
): Partial<PermissionMap> {
  const out: Partial<PermissionMap> = {};
  for (const key of ALL_PERMISSION_KEYS) {
    if (typeof patch[key] === 'boolean') {
      out[key] = patch[key] as boolean;
    }
  }
  return out;
}
