import { prisma } from '../lib/prisma.ts';
import { auditService } from './auditService.ts';
import { DEFAULT_BUSINESS_TIMEZONE, isIsoDate } from '../lib/businessRules.ts';

export const REPORT_TIMEZONE = DEFAULT_BUSINESS_TIMEZONE; // Asia/Kolkata

export interface StateBreakdownItem {
  state: string;
  count: number;
  leads: number;
  calls: number;
  followUpsCompleted: number;
}

export interface CollectedActivityEntry {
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

export interface PendingWorkItem {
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

export interface OtherActivityItem {
  id: string;
  type: 'sheet_upload' | 'import_batch' | 'campaign_update' | 'allocation';
  timeIst: string;
  reference: string;
  title: string;
  detail: string;
  employeeName: string;
  employeeUserId: string;
}

export interface OrgDailyTotals {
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

export interface ActorRef {
  id?: string | null;
  name?: string;
  email?: string;
  ipAddress?: string;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const NOT_CONNECTED_RE =
  /\b(not[\s-]*connected|no[\s-]*answer|unanswered|busy|switched[\s-]*off|unreachable|ringing|declined|failed|did[\s-]*not[\s-]*pick|missed|voicemail|wrong[\s-]*number|disconnected|invalid[\s-]*number)\b/i;

const CONNECTED_RE =
  /\b(connected|interested|not[\s-]*interested|follow[\s-]?up|callback|call[\s-]*back|proposal|demo|meeting|won|converted|answered|spoken|discussed|hot|warm|cold|qualified|contacted|sent\s+details|scheduled|confirmed|agreed)\b/i;

const PLACEHOLDER_OUTCOMES = new Set(['', '-', 'n/a', 'na', 'none', 'pending', 'unknown', 'null', 'nil']);

export function isValidReportDate(value: unknown): value is string {
  return typeof value === 'string' && DATE_REGEX.test(value) && isIsoDate(value);
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata timezone for a given Date.
 */
export function getIstDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns the previous completed calendar day in Asia/Kolkata (YYYY-MM-DD).
 * E.g. at 00:05 AM on Jan 1 IST, returns Dec 31 of the prior year.
 */
export function getPreviousIstDate(refDate: Date = new Date()): string {
  const todayIst = getIstDateString(refDate);
  const middayIst = new Date(`${todayIst}T12:00:00.000+05:30`);
  middayIst.setUTCDate(middayIst.getUTCDate() - 1);
  return getIstDateString(middayIst);
}

/**
 * Returns exact UTC start/end Date bounds for a full Asia/Kolkata calendar day.
 */
export function getIstDayBoundsUtc(reportDate: string): { startUtc: Date; endUtc: Date } {
  if (!isValidReportDate(reportDate)) {
    throw new Error(`Invalid report date "${reportDate}". Expected YYYY-MM-DD.`);
  }
  const startUtc = new Date(`${reportDate}T00:00:00.000+05:30`);
  const endUtc = new Date(`${reportDate}T23:59:59.999+05:30`);
  return { startUtc, endUtc };
}

/**
 * Formats a Date into a readable Asia/Kolkata timestamp string.
 */
export function formatIstTime(date: Date | string | null | undefined): string {
  if (!date) return 'Not Available';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return 'Not Available';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: REPORT_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' IST'
  );
}

export function formatIstDateTime(date: Date | string | null | undefined): string {
  if (!date) return 'Not Available';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return 'Not Available';
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: REPORT_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' IST'
  );
}

/**
 * Milliseconds until the next 12:00:00 AM Asia/Kolkata (IST).
 * Uses a +2s safety margin so the tick always lands cleanly inside the new calendar day.
 */
export function nextMidnightIstInfo(now: Date = new Date()): { delayMs: number; nextRunIso: string; nextRunIst: string } {
  const todayIst = getIstDateString(now);
  const todayMidnight = new Date(`${todayIst}T00:00:00.000+05:30`);
  // Add exactly 24 hours to reach tomorrow's 00:00:00 IST (India has no DST).
  let nextMidnight = new Date(todayMidnight.getTime() + 24 * 60 * 60 * 1000);
  if (nextMidnight.getTime() <= now.getTime()) {
    nextMidnight = new Date(nextMidnight.getTime() + 24 * 60 * 60 * 1000);
  }
  const delayMs = Math.max(nextMidnight.getTime() - now.getTime() + 2000, 1000);
  return {
    delayMs,
    nextRunIso: nextMidnight.toISOString(),
    nextRunIst: formatIstDateTime(nextMidnight),
  };
}

function normalizeKey(v: string | null | undefined): string {
  return (v || '').trim().toLowerCase();
}

function normalizeStateLabel(v: string | null | undefined): string {
  const trimmed = (v || '').trim();
  return trimmed || 'Not Available';
}

export function isCallActivity(channel: string, activityType: string): boolean {
  const combined = `${channel || ''} ${activityType || ''}`.toLowerCase();
  return /\b(call|phone|dial|calling|outbound|inbound)\b/.test(combined);
}

export function classifyCallOutcome(
  outcome: string | null | undefined,
  text: string | null | undefined,
): 'connected' | 'not_connected' | 'missing_outcome' {
  const cleanOutcome = (outcome || '').trim();
  const cleanText = (text || '').trim();

  if (cleanOutcome && !PLACEHOLDER_OUTCOMES.has(cleanOutcome.toLowerCase())) {
    if (NOT_CONNECTED_RE.test(cleanOutcome)) return 'not_connected';
    if (CONNECTED_RE.test(cleanOutcome)) return 'connected';
    return 'connected';
  }

  // Fallback: inspect explicit activity note text if outcome column was left blank
  if (cleanText) {
    if (NOT_CONNECTED_RE.test(cleanText)) return 'not_connected';
    if (CONNECTED_RE.test(cleanText)) return 'connected';
  }

  return 'missing_outcome';
}

interface EmployeeAccumulator {
  userId: string;
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  employeeRole: string;
  leadsHandledIds: Set<string>;
  newLeadIds: Set<string>;
  updatedLeadIds: Set<string>;
  assignedLeadIds: Set<string>;
  callsAttempted: number;
  callsConnected: number;
  callsNotConnected: number;
  callsMissingOutcome: number;
  followUpsCompletedIds: Set<string>;
  followUpsPendingIds: Set<string>;
  meetingsIds: Set<string>;
  visitsIds: Set<string>;
  sheetsUploadedIds: Set<string>;
  campaignsUpdatedIds: Set<string>;
  otherActivityKeys: Set<string>;
  leadStateMap: Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>;
  institutionStateMap: Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>;
  activities: CollectedActivityEntry[];
  activityIds: Set<string>;
  pendingWork: PendingWorkItem[];
  pendingKeys: Set<string>;
  missingOutcomes: PendingWorkItem[];
  otherActivities: OtherActivityItem[];
  hasDayWork: boolean;
}

function createAccumulator(u: { id: string; userCode: string; name: string; email: string; role: string }): EmployeeAccumulator {
  return {
    userId: u.id,
    employeeCode: u.userCode,
    employeeName: u.name,
    employeeEmail: u.email,
    employeeRole: u.role,
    leadsHandledIds: new Set(),
    newLeadIds: new Set(),
    updatedLeadIds: new Set(),
    assignedLeadIds: new Set(),
    callsAttempted: 0,
    callsConnected: 0,
    callsNotConnected: 0,
    callsMissingOutcome: 0,
    followUpsCompletedIds: new Set(),
    followUpsPendingIds: new Set(),
    meetingsIds: new Set(),
    visitsIds: new Set(),
    sheetsUploadedIds: new Set(),
    campaignsUpdatedIds: new Set(),
    otherActivityKeys: new Set(),
    leadStateMap: new Map(),
    institutionStateMap: new Map(),
    activities: [],
    activityIds: new Set(),
    pendingWork: [],
    pendingKeys: new Set(),
    missingOutcomes: [],
    otherActivities: [],
    hasDayWork: false,
  };
}

function recordStateEntry(
  map: Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>,
  stateValue: string,
  leadId: string,
  incCall = false,
  incFollowUp = false,
) {
  const label = normalizeStateLabel(stateValue);
  let bucket = map.get(label);
  if (!bucket) {
    bucket = { leads: new Set(), calls: 0, followUpsCompleted: 0 };
    map.set(label, bucket);
  }
  if (leadId) bucket.leads.add(leadId);
  if (incCall) bucket.calls += 1;
  if (incFollowUp) bucket.followUpsCompleted += 1;
}

function serializeStateMap(
  map: Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>,
): StateBreakdownItem[] {
  return Array.from(map.entries())
    .map(([state, v]) => ({
      state,
      count: v.leads.size,
      leads: v.leads.size,
      calls: v.calls,
      followUpsCompleted: v.followUpsCompleted,
    }))
    .sort((a, b) => b.leads - a.leads || a.state.localeCompare(b.state));
}

function inUtcRange(dt: Date | null | undefined, startUtc: Date, endUtc: Date): boolean {
  if (!dt) return false;
  const t = dt.getTime();
  return t >= startUtc.getTime() && t <= endUtc.getTime();
}

export async function collectDailyWork(params: {
  reportDate: string;
  triggerMode: 'scheduled' | 'manual' | 'retry';
  actor?: ActorRef;
  existingRunId?: string;
}): Promise<{
  runId: string;
  reportDate: string;
  orgTotals: OrgDailyTotals;
  employeesWithWorkCount: number;
  leadStateBreakdown: StateBreakdownItem[];
  institutionStateBreakdown: StateBreakdownItem[];
  otherActivities: OtherActivityItem[];
}> {
  const { reportDate, triggerMode, actor, existingRunId } = params;
  const { startUtc, endUtc } = getIstDayBoundsUtc(reportDate);
  const collectionStartedAt = new Date();

  let run;
  if (existingRunId) {
    const existing = await prisma.dailyReportRun.findUnique({ where: { id: existingRunId } });
    if (existing) {
      run = await prisma.dailyReportRun.update({
        where: { id: existing.id },
        data: {
          status: 'collection_started',
          triggerMode,
          attemptCount: existing.attemptCount + 1,
          errorMessage: '',
          collectionStartedAt,
          triggeredByUserId: actor?.id || existing.triggeredByUserId || null,
          triggeredByName: actor?.name || existing.triggeredByName || 'System Scheduler',
        },
      });
    }
  }
  if (!run) {
    run = await prisma.dailyReportRun.create({
      data: {
        reportDate,
        timezone: REPORT_TIMEZONE,
        triggerMode,
        status: 'collection_started',
        attemptCount: 1,
        collectionStartedAt,
        triggeredByUserId: actor?.id || null,
        triggeredByName: actor?.name || 'System Scheduler',
      },
    });
  }

  await auditService.log({
    event: 'daily_collection_started',
    module: 'daily_reports',
    recordId: run.id,
    actorUserId: actor?.id || null,
    actorEmail: actor?.email || '',
    details: { reportDate, triggerMode, attemptCount: run.attemptCount, timezone: REPORT_TIMEZONE },
    ipAddress: actor?.ipAddress || '',
  });

  try {
    // Load users & team members for accurate employee attribution
    const [users, teamMembers] = await Promise.all([
      prisma.user.findMany({
        select: { id: true, userCode: true, name: true, email: true, role: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.teamMember.findMany({
        select: { id: true, name: true, email: true },
      }),
    ]);

    const userById = new Map<string, typeof users[number]>();
    const userByName = new Map<string, typeof users[number]>();
    const userByEmail = new Map<string, typeof users[number]>();
    const teamIdToUser = new Map<string, typeof users[number]>();
    const accumulators = new Map<string, EmployeeAccumulator>();

    for (const u of users) {
      userById.set(u.id, u);
      if (u.name) userByName.set(normalizeKey(u.name), u);
      if (u.email) userByEmail.set(normalizeKey(u.email), u);
      accumulators.set(u.id, createAccumulator(u));
    }

    for (const tm of teamMembers) {
      const matched =
        (tm.email && userByEmail.get(normalizeKey(tm.email))) ||
        (tm.name && userByName.get(normalizeKey(tm.name))) ||
        undefined;
      if (matched) teamIdToUser.set(tm.id, matched);
    }

    const resolveEmployee = (opts: {
      userId?: string | null;
      teamMemberId?: string | null;
      name?: string | null;
      email?: string | null;
    }): EmployeeAccumulator | null => {
      let matched = opts.userId ? userById.get(opts.userId) : undefined;
      if (!matched && opts.teamMemberId) matched = teamIdToUser.get(opts.teamMemberId);
      if (!matched && opts.email) matched = userByEmail.get(normalizeKey(opts.email));
      if (!matched && opts.name) matched = userByName.get(normalizeKey(opts.name));
      if (!matched) return null;
      return accumulators.get(matched.id) || null;
    };

    // Fetch actual CRM records for the IST calendar day in parallel
    const [
      activities,
      newAndUpdatedLeads,
      allocations,
      completedFollowUps,
      pendingFollowUps,
      meetings,
      visits,
      sheets,
      importBatches,
      campaigns,
    ] = await Promise.all([
      prisma.activity.findMany({
        where: {
          OR: [
            { at: reportDate },
            { createdAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
              owner: true,
              ownerId: true,
              status: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.lead.findMany({
        where: {
          isArchived: false,
          OR: [
            { createdAt: { gte: startUtc, lte: endUtc } },
            { updatedAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: {
          id: true,
          token: true,
          name: true,
          institute: true,
          state: true,
          institutionState: true,
          owner: true,
          ownerId: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.leadAllocation.findMany({
        where: { assignedAt: { gte: startUtc, lte: endUtc } },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
            },
          },
        },
        orderBy: { assignedAt: 'asc' },
      }),
      prisma.followUp.findMany({
        where: {
          status: 'completed',
          OR: [
            { completedAt: { gte: startUtc, lte: endUtc } },
            { completedAt: null, followUpDate: reportDate },
          ],
        },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
            },
          },
        },
        orderBy: { updatedAt: 'asc' },
      }),
      prisma.followUp.findMany({
        where: {
          status: 'scheduled',
          followUpDate: { lte: reportDate },
        },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
            },
          },
        },
        orderBy: { followUpDate: 'asc' },
      }),
      prisma.meeting.findMany({
        where: {
          OR: [
            { meetingDate: reportDate },
            { createdAt: { gte: startUtc, lte: endUtc } },
            { updatedAt: { gte: startUtc, lte: endUtc }, status: 'Completed' },
          ],
        },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.visit.findMany({
        where: {
          OR: [
            { visitDate: reportDate },
            { createdAt: { gte: startUtc, lte: endUtc } },
            { updatedAt: { gte: startUtc, lte: endUtc }, status: 'Completed' },
          ],
        },
        include: {
          lead: {
            select: {
              id: true,
              token: true,
              name: true,
              institute: true,
              state: true,
              institutionState: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.sheet.findMany({
        where: {
          OR: [
            { uploadedAt: { gte: startUtc, lte: endUtc } },
            { createdAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: {
          id: true,
          sheetCode: true,
          name: true,
          createdById: true,
          createdByName: true,
          totalRows: true,
          validRows: true,
          sheetType: true,
          uploadedAt: true,
          createdAt: true,
        },
      }),
      prisma.importBatch.findMany({
        where: {
          OR: [
            { createdAt: { gte: startUtc, lte: endUtc } },
            { confirmedAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: {
          id: true,
          batchCode: true,
          originalFilename: true,
          status: true,
          uploadedById: true,
          uploadedByName: true,
          confirmedById: true,
          confirmedByName: true,
          totalRows: true,
          newCount: true,
          existingCount: true,
          confirmedAt: true,
          createdAt: true,
        },
      }),
      prisma.campaign.findMany({
        where: {
          OR: [
            { createdAt: { gte: startUtc, lte: endUtc } },
            { updatedAt: { gte: startUtc, lte: endUtc } },
          ],
        },
        select: {
          id: true,
          campaignCode: true,
          name: true,
          status: true,
          createdById: true,
          updatedById: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    // Org-level deduplicated trackers
    const orgLeadsHandled = new Set<string>();
    const orgNewLeads = new Set<string>();
    const orgUpdatedLeads = new Set<string>();
    const orgAssignedLeads = new Set<string>();
    const orgLeadStateMap = new Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>();
    const orgInstStateMap = new Map<string, { leads: Set<string>; calls: number; followUpsCompleted: number }>();
    const orgOtherActivities: OtherActivityItem[] = [];
    const seenActivityIds = new Set<string>();
    let orgCallsAttempted = 0;
    let orgCallsConnected = 0;
    let orgCallsNotConnected = 0;
    let orgCallsMissingOutcome = 0;
    const orgCompletedFollowUpIds = new Set<string>();
    const orgPendingFollowUpIds = new Set<string>();
    const orgMeetingIds = new Set<string>();
    const orgVisitIds = new Set<string>();
    const orgSheetIds = new Set<string>();
    const orgCampaignIds = new Set<string>();

    // 1. Activities (calls, updates, notes, meetings/visits logged as activity, etc.)
    for (const act of activities) {
      if (seenActivityIds.has(act.id)) continue;
      seenActivityIds.add(act.id);

      const emp = resolveEmployee({
        userId: act.updatedByUserId || act.ownerUserId,
        teamMemberId: act.lead?.ownerId,
        name: act.updatedByName || act.by || act.lead?.owner,
      });

      const isCall = isCallActivity(act.ch, act.activityType);
      const callClass: CollectedActivityEntry['callClassification'] = isCall
        ? classifyCallOutcome(act.outcome, act.text)
        : 'n/a';

      const leadState = normalizeStateLabel(act.lead?.state);
      const institutionState = normalizeStateLabel(act.lead?.institutionState);

      if (act.leadId) {
        orgLeadsHandled.add(act.leadId);
        recordStateEntry(orgLeadStateMap, leadState, act.leadId, isCall, false);
        recordStateEntry(orgInstStateMap, institutionState, act.leadId, isCall, false);
      }

      if (isCall) {
        orgCallsAttempted += 1;
        if (callClass === 'connected') orgCallsConnected += 1;
        else if (callClass === 'not_connected') orgCallsNotConnected += 1;
        else if (callClass === 'missing_outcome') orgCallsMissingOutcome += 1;
      }

      if (emp && !emp.activityIds.has(act.id)) {
        emp.activityIds.add(act.id);
        emp.hasDayWork = true;
        if (act.leadId) {
          emp.leadsHandledIds.add(act.leadId);
          recordStateEntry(emp.leadStateMap, leadState, act.leadId, isCall, false);
          recordStateEntry(emp.institutionStateMap, institutionState, act.leadId, isCall, false);
        }
        if (isCall) {
          emp.callsAttempted += 1;
          if (callClass === 'connected') emp.callsConnected += 1;
          else if (callClass === 'not_connected') emp.callsNotConnected += 1;
          else if (callClass === 'missing_outcome') {
            emp.callsMissingOutcome += 1;
            const missKey = `miss:${act.id}`;
            if (!emp.pendingKeys.has(missKey)) {
              emp.pendingKeys.add(missKey);
              emp.missingOutcomes.push({
                id: act.id,
                type: 'missing_call_outcome',
                dueDate: act.at || reportDate,
                dueTime: formatIstTime(act.createdAt),
                leadId: act.leadId,
                leadToken: act.lead?.token || '',
                leadName: act.lead?.name || 'Not Available',
                institute: act.lead?.institute || 'Not Available',
                leadState,
                institutionState,
                methodOrMode: act.ch || 'Call',
                status: 'Missing Outcome',
                note: (act.text || 'Call logged without outcome').slice(0, 140),
              });
            }
          }
        } else if (!act.ch.toLowerCase().includes('meeting') && !act.ch.toLowerCase().includes('visit')) {
          emp.otherActivityKeys.add(`act:${act.id}`);
        }

        emp.activities.push({
          id: act.id,
          timeIst: formatIstTime(act.createdAt),
          date: act.at || reportDate,
          channel: act.ch || act.activityType || 'Note',
          activityType: act.activityType || act.ch || 'Activity',
          leadId: act.leadId,
          leadToken: act.lead?.token || '',
          leadName: act.lead?.name || 'Not Available',
          institute: act.lead?.institute || 'Not Available',
          leadState,
          institutionState,
          outcome: act.outcome || (callClass === 'missing_outcome' ? 'Missing Outcome' : ''),
          callClassification: callClass,
          status: act.st || '',
          text: (act.text || '').slice(0, 220),
          sourceSheetName: act.sourceSheetName || '',
          nextActionDate: act.nextActionDate || '',
        });
      }
    }

    // 2. Leads created or updated on reportDate
    for (const lead of newAndUpdatedLeads) {
      const isNew = inUtcRange(lead.createdAt, startUtc, endUtc);
      const isUpdated = !isNew && inUtcRange(lead.updatedAt, startUtc, endUtc);
      if (!isNew && !isUpdated) continue;

      const leadState = normalizeStateLabel(lead.state);
      const institutionState = normalizeStateLabel(lead.institutionState);

      orgLeadsHandled.add(lead.id);
      if (isNew) orgNewLeads.add(lead.id);
      if (isUpdated) orgUpdatedLeads.add(lead.id);
      recordStateEntry(orgLeadStateMap, leadState, lead.id, false, false);
      recordStateEntry(orgInstStateMap, institutionState, lead.id, false, false);

      const emp = resolveEmployee({
        teamMemberId: lead.ownerId,
        name: lead.owner,
      });
      if (emp) {
        emp.hasDayWork = true;
        emp.leadsHandledIds.add(lead.id);
        if (isNew) emp.newLeadIds.add(lead.id);
        if (isUpdated) emp.updatedLeadIds.add(lead.id);
        recordStateEntry(emp.leadStateMap, leadState, lead.id, false, false);
        recordStateEntry(emp.institutionStateMap, institutionState, lead.id, false, false);
      }
    }

    // 3. Lead allocations on reportDate
    for (const alloc of allocations) {
      const leadState = normalizeStateLabel(alloc.lead?.state);
      const institutionState = normalizeStateLabel(alloc.lead?.institutionState);
      orgAssignedLeads.add(alloc.leadId);
      orgLeadsHandled.add(alloc.leadId);
      recordStateEntry(orgLeadStateMap, leadState, alloc.leadId, false, false);
      recordStateEntry(orgInstStateMap, institutionState, alloc.leadId, false, false);

      const assignee = resolveEmployee({
        userId: alloc.assignedToId,
        name: alloc.assignedToName,
      });
      if (assignee) {
        assignee.hasDayWork = true;
        assignee.assignedLeadIds.add(alloc.leadId);
        assignee.leadsHandledIds.add(alloc.leadId);
        recordStateEntry(assignee.leadStateMap, leadState, alloc.leadId, false, false);
        recordStateEntry(assignee.institutionStateMap, institutionState, alloc.leadId, false, false);
      }

      const allocator = resolveEmployee({
        userId: alloc.assignedById,
        name: alloc.assignedByName,
      });
      if (allocator) {
        const key = `alloc:${alloc.id}`;
        if (!allocator.otherActivityKeys.has(key)) {
          allocator.otherActivityKeys.add(key);
          allocator.hasDayWork = true;
          const item: OtherActivityItem = {
            id: alloc.id,
            type: 'allocation',
            timeIst: formatIstTime(alloc.assignedAt),
            reference: alloc.lead?.token || alloc.leadId,
            title: `Lead allocated to ${alloc.assignedToName}`,
            detail: `${alloc.lead?.name || 'Lead'} (${alloc.allocationMode})`,
            employeeName: allocator.employeeName,
            employeeUserId: allocator.userId,
          };
          allocator.otherActivities.push(item);
          orgOtherActivities.push(item);
        }
      }
    }

    // 4. Follow-ups completed on reportDate
    for (const fu of completedFollowUps) {
      if (orgCompletedFollowUpIds.has(fu.id)) continue;
      orgCompletedFollowUpIds.add(fu.id);

      const leadState = normalizeStateLabel(fu.lead?.state);
      const institutionState = normalizeStateLabel(fu.lead?.institutionState);
      if (fu.leadId) {
        orgLeadsHandled.add(fu.leadId);
        recordStateEntry(orgLeadStateMap, leadState, fu.leadId, false, true);
        recordStateEntry(orgInstStateMap, institutionState, fu.leadId, false, true);
      }

      const emp = resolveEmployee({
        userId: fu.completedByUserId || fu.executiveUserId,
        name: fu.completedByName || fu.executiveName,
      });
      if (emp) {
        emp.hasDayWork = true;
        emp.followUpsCompletedIds.add(fu.id);
        if (fu.leadId) {
          emp.leadsHandledIds.add(fu.leadId);
          recordStateEntry(emp.leadStateMap, leadState, fu.leadId, false, true);
          recordStateEntry(emp.institutionStateMap, institutionState, fu.leadId, false, true);
        }
        // Only append to activities table if not already logged via an Activity record referencing this followUpId
        const alreadyInActs = activities.some((a) => a.followUpId === fu.id);
        if (!alreadyInActs) {
          emp.activities.push({
            id: `fu:${fu.id}`,
            timeIst: formatIstTime(fu.completedAt || fu.updatedAt),
            date: reportDate,
            channel: fu.method || 'Follow-up',
            activityType: 'Follow-up Completed',
            leadId: fu.leadId,
            leadToken: fu.lead?.token || '',
            leadName: fu.lead?.name || 'Not Available',
            institute: fu.lead?.institute || 'Not Available',
            leadState,
            institutionState,
            outcome: fu.outcome || 'Completed',
            callClassification: isCallActivity(fu.method, '')
              ? classifyCallOutcome(fu.outcome, fu.remarks)
              : 'n/a',
            status: 'completed',
            text: (fu.remarks || fu.outcome || 'Follow-up completed').slice(0, 220),
            sourceSheetName: '',
            nextActionDate: fu.nextFollowUpDate || '',
          });
        }
      }
    }

    // 5. Pending follow-ups due on or before reportDate
    for (const fu of pendingFollowUps) {
      if (orgPendingFollowUpIds.has(fu.id)) continue;
      orgPendingFollowUpIds.add(fu.id);

      const leadState = normalizeStateLabel(fu.lead?.state);
      const institutionState = normalizeStateLabel(fu.lead?.institutionState);
      const emp = resolveEmployee({
        userId: fu.executiveUserId || fu.createdByUserId,
        name: fu.executiveName || fu.createdByName,
      });
      if (emp) {
        emp.followUpsPendingIds.add(fu.id);
        const key = `fupend:${fu.id}`;
        if (!emp.pendingKeys.has(key)) {
          emp.pendingKeys.add(key);
          emp.pendingWork.push({
            id: fu.id,
            type: 'follow_up',
            dueDate: fu.followUpDate,
            dueTime: fu.followUpTime || 'Not Available',
            leadId: fu.leadId,
            leadToken: fu.lead?.token || '',
            leadName: fu.lead?.name || 'Not Available',
            institute: fu.lead?.institute || 'Not Available',
            leadState,
            institutionState,
            methodOrMode: fu.method || 'Call',
            status: fu.followUpDate < reportDate ? 'Overdue' : 'Pending',
            note: (fu.remarks || '').slice(0, 140),
          });
        }
      }
    }

    // 6. Meetings
    for (const mt of meetings) {
      if (orgMeetingIds.has(mt.id)) continue;
      orgMeetingIds.add(mt.id);

      const leadState = normalizeStateLabel(mt.lead?.state);
      const institutionState = normalizeStateLabel(mt.lead?.institutionState);
      if (mt.leadId) {
        orgLeadsHandled.add(mt.leadId);
        recordStateEntry(orgLeadStateMap, leadState, mt.leadId, false, false);
        recordStateEntry(orgInstStateMap, institutionState, mt.leadId, false, false);
      }

      const emp = resolveEmployee({
        userId: mt.ownerUserId || mt.createdByUserId,
        name: mt.ownerName || mt.createdByName,
      });
      if (emp) {
        emp.hasDayWork = true;
        emp.meetingsIds.add(mt.id);
        if (mt.leadId) {
          emp.leadsHandledIds.add(mt.leadId);
          recordStateEntry(emp.leadStateMap, leadState, mt.leadId, false, false);
          recordStateEntry(emp.institutionStateMap, institutionState, mt.leadId, false, false);
        }
        emp.activities.push({
          id: `mt:${mt.id}`,
          timeIst: mt.startTime || formatIstTime(mt.createdAt),
          date: mt.meetingDate || reportDate,
          channel: 'Meeting',
          activityType: mt.meetingType || 'Meeting',
          leadId: mt.leadId || '',
          leadToken: mt.lead?.token || mt.meetingCode,
          leadName: mt.lead?.name || mt.contactPerson || mt.title,
          institute: mt.lead?.institute || mt.institutionName || 'Not Available',
          leadState,
          institutionState,
          outcome: mt.outcome || mt.status,
          callClassification: 'n/a',
          status: mt.status,
          text: `${mt.title}${mt.remarks ? ' — ' + mt.remarks : ''}`.slice(0, 220),
          sourceSheetName: '',
          nextActionDate: mt.nextFollowUpDate || '',
        });
        if (['Planned', 'Confirmed', 'Rescheduled', 'Missed'].includes(mt.status)) {
          const key = `mtpend:${mt.id}`;
          if (!emp.pendingKeys.has(key)) {
            emp.pendingKeys.add(key);
            emp.pendingWork.push({
              id: mt.id,
              type: 'meeting',
              dueDate: mt.meetingDate,
              dueTime: mt.startTime || 'Not Available',
              leadId: mt.leadId || '',
              leadToken: mt.lead?.token || mt.meetingCode,
              leadName: mt.lead?.name || mt.contactPerson || mt.title,
              institute: mt.lead?.institute || mt.institutionName || 'Not Available',
              leadState,
              institutionState,
              methodOrMode: mt.mode || 'Online',
              status: mt.status,
              note: mt.title.slice(0, 140),
            });
          }
        }
      }
    }

    // 7. Visits
    for (const vt of visits) {
      if (orgVisitIds.has(vt.id)) continue;
      orgVisitIds.add(vt.id);

      const leadState = normalizeStateLabel(vt.lead?.state);
      const institutionState = normalizeStateLabel(vt.lead?.institutionState);
      if (vt.leadId) {
        orgLeadsHandled.add(vt.leadId);
        recordStateEntry(orgLeadStateMap, leadState, vt.leadId, false, false);
        recordStateEntry(orgInstStateMap, institutionState, vt.leadId, false, false);
      }

      const emp = resolveEmployee({
        userId: vt.ownerUserId || vt.createdByUserId,
        name: vt.ownerName || vt.createdByName,
      });
      if (emp) {
        emp.hasDayWork = true;
        emp.visitsIds.add(vt.id);
        if (vt.leadId) {
          emp.leadsHandledIds.add(vt.leadId);
          recordStateEntry(emp.leadStateMap, leadState, vt.leadId, false, false);
          recordStateEntry(emp.institutionStateMap, institutionState, vt.leadId, false, false);
        }
        emp.activities.push({
          id: `vt:${vt.id}`,
          timeIst: vt.startTime || formatIstTime(vt.createdAt),
          date: vt.visitDate || reportDate,
          channel: 'Visit',
          activityType: vt.visitReason || 'Field Visit',
          leadId: vt.leadId || '',
          leadToken: vt.lead?.token || vt.visitCode,
          leadName: vt.lead?.name || vt.contactPerson || vt.title,
          institute: vt.lead?.institute || vt.institutionName || 'Not Available',
          leadState,
          institutionState,
          outcome: vt.outcome || vt.status,
          callClassification: 'n/a',
          status: vt.status,
          text: `${vt.title}${vt.city ? ' (' + vt.city + ')' : ''}${vt.remarks ? ' — ' + vt.remarks : ''}`.slice(0, 220),
          sourceSheetName: '',
          nextActionDate: vt.nextFollowUpDate || '',
        });
        if (['Planned', 'Confirmed', 'Rescheduled', 'Missed'].includes(vt.status)) {
          const key = `vtpend:${vt.id}`;
          if (!emp.pendingKeys.has(key)) {
            emp.pendingKeys.add(key);
            emp.pendingWork.push({
              id: vt.id,
              type: 'visit',
              dueDate: vt.visitDate,
              dueTime: vt.startTime || 'Not Available',
              leadId: vt.leadId || '',
              leadToken: vt.lead?.token || vt.visitCode,
              leadName: vt.lead?.name || vt.contactPerson || vt.title,
              institute: vt.lead?.institute || vt.institutionName || 'Not Available',
              leadState,
              institutionState,
              methodOrMode: vt.city || 'Field Visit',
              status: vt.status,
              note: vt.title.slice(0, 140),
            });
          }
        }
      }
    }

    // 8. Sheets uploaded & Import batches
    for (const sh of sheets) {
      if (orgSheetIds.has(sh.id)) continue;
      orgSheetIds.add(sh.id);
      const emp = resolveEmployee({ userId: sh.createdById, name: sh.createdByName });
      const item: OtherActivityItem = {
        id: sh.id,
        type: 'sheet_upload',
        timeIst: formatIstTime(sh.uploadedAt || sh.createdAt),
        reference: sh.sheetCode,
        title: `Sheet: ${sh.name}`,
        detail: `${sh.sheetType === 'manual' ? 'Manual Sheet' : 'Uploaded Sheet'} — ${sh.validRows}/${sh.totalRows} valid rows`,
        employeeName: emp?.employeeName || sh.createdByName || 'Unknown',
        employeeUserId: emp?.userId || '',
      };
      orgOtherActivities.push(item);
      if (emp) {
        emp.hasDayWork = true;
        emp.sheetsUploadedIds.add(sh.id);
        emp.otherActivityKeys.add(`sh:${sh.id}`);
        emp.otherActivities.push(item);
      }
    }

    for (const batch of importBatches) {
      const emp = resolveEmployee({
        userId: batch.confirmedById || batch.uploadedById,
        name: batch.confirmedByName || batch.uploadedByName,
      });
      const item: OtherActivityItem = {
        id: batch.id,
        type: 'import_batch',
        timeIst: formatIstTime(batch.confirmedAt || batch.createdAt),
        reference: batch.batchCode,
        title: `Import: ${batch.originalFilename}`,
        detail: `Status: ${batch.status} — ${batch.newCount} new, ${batch.existingCount} existing (${batch.totalRows} rows)`,
        employeeName: emp?.employeeName || batch.uploadedByName || 'Unknown',
        employeeUserId: emp?.userId || '',
      };
      orgOtherActivities.push(item);
      if (emp) {
        emp.hasDayWork = true;
        emp.otherActivityKeys.add(`batch:${batch.id}`);
        emp.otherActivities.push(item);
      }
    }

    // 9. Campaigns updated/created
    for (const cmp of campaigns) {
      if (orgCampaignIds.has(cmp.id)) continue;
      orgCampaignIds.add(cmp.id);
      const emp = resolveEmployee({ userId: cmp.updatedById || cmp.createdById });
      const item: OtherActivityItem = {
        id: cmp.id,
        type: 'campaign_update',
        timeIst: formatIstTime(cmp.updatedAt || cmp.createdAt),
        reference: cmp.campaignCode || cmp.id,
        title: `Campaign: ${cmp.name}`,
        detail: `Status: ${cmp.status}`,
        employeeName: emp?.employeeName || 'System',
        employeeUserId: emp?.userId || '',
      };
      orgOtherActivities.push(item);
      if (emp) {
        emp.hasDayWork = true;
        emp.campaignsUpdatedIds.add(cmp.id);
        emp.otherActivityKeys.add(`cmp:${cmp.id}`);
        emp.otherActivities.push(item);
      }
    }

    const activeUsersCount = users.filter((u) => u.status === 'active').length;
    const allAccumulators = Array.from(accumulators.values());
    const employeesWithWorkList = allAccumulators.filter(
      (e) => e.hasDayWork || e.followUpsPendingIds.size > 0,
    );

    const orgTotals: OrgDailyTotals = {
      totalEmployeesScanned: activeUsersCount || users.length,
      employeesWithWork: allAccumulators.filter((e) => e.hasDayWork).length,
      totalLeadsHandled: orgLeadsHandled.size,
      newLeadsAdded: orgNewLeads.size,
      leadsUpdated: orgUpdatedLeads.size,
      leadsAssigned: orgAssignedLeads.size,
      callsAttempted: orgCallsAttempted,
      callsConnected: orgCallsConnected,
      callsNotConnected: orgCallsNotConnected,
      callsMissingOutcome: orgCallsMissingOutcome,
      followUpsCompleted: orgCompletedFollowUpIds.size,
      followUpsPending: orgPendingFollowUpIds.size,
      meetingsCount: orgMeetingIds.size,
      visitsCount: orgVisitIds.size,
      sheetsUploadedCount: orgSheetIds.size,
      campaignsUpdatedCount: orgCampaignIds.size,
      otherActivitiesCount: orgOtherActivities.length,
      totalActivitiesCount:
        seenActivityIds.size + orgMeetingIds.size + orgVisitIds.size + orgCompletedFollowUpIds.size,
      totalRecordsCollected:
        seenActivityIds.size +
        orgNewLeads.size +
        orgAssignedLeads.size +
        orgCompletedFollowUpIds.size +
        orgMeetingIds.size +
        orgVisitIds.size +
        orgSheetIds.size +
        importBatches.length +
        orgCampaignIds.size,
    };

    const leadStateBreakdown = serializeStateMap(orgLeadStateMap);
    const institutionStateBreakdown = serializeStateMap(orgInstStateMap);

    const collectedAt = new Date();

    // Upsert summaries atomically so retries/re-runs NEVER create duplicate summaries
    await prisma.$transaction(async (tx) => {
      for (const emp of employeesWithWorkList) {
        const empLeadState = serializeStateMap(emp.leadStateMap);
        const empInstState = serializeStateMap(emp.institutionStateMap);

        await tx.dailyEmployeeWorkSummary.upsert({
          where: {
            reportDate_employeeUserId: {
              reportDate,
              employeeUserId: emp.userId,
            },
          },
          update: {
            runId: run.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.employeeName,
            employeeEmail: emp.employeeEmail,
            employeeRole: emp.employeeRole,
            totalLeadsHandled: emp.leadsHandledIds.size,
            newLeadsAdded: emp.newLeadIds.size,
            leadsUpdated: emp.updatedLeadIds.size,
            leadsAssigned: emp.assignedLeadIds.size,
            callsAttempted: emp.callsAttempted,
            callsConnected: emp.callsConnected,
            callsNotConnected: emp.callsNotConnected,
            callsMissingOutcome: emp.callsMissingOutcome,
            followUpsCompleted: emp.followUpsCompletedIds.size,
            followUpsPending: emp.followUpsPendingIds.size,
            meetingsCount: emp.meetingsIds.size,
            visitsCount: emp.visitsIds.size,
            sheetsUploadedCount: emp.sheetsUploadedIds.size,
            campaignsUpdatedCount: emp.campaignsUpdatedIds.size,
            otherActivitiesCount: emp.otherActivityKeys.size,
            totalActivitiesCount: emp.activities.length,
            leadStateBreakdownJson: JSON.stringify(empLeadState),
            institutionStateBreakdownJson: JSON.stringify(empInstState),
            activitiesJson: JSON.stringify(emp.activities),
            pendingWorkJson: JSON.stringify(emp.pendingWork),
            missingOutcomesJson: JSON.stringify(emp.missingOutcomes),
            otherActivitiesJson: JSON.stringify(emp.otherActivities),
            status: 'collection_completed',
            collectedAt,
          },
          create: {
            runId: run.id,
            reportDate,
            employeeUserId: emp.userId,
            employeeCode: emp.employeeCode,
            employeeName: emp.employeeName,
            employeeEmail: emp.employeeEmail,
            employeeRole: emp.employeeRole,
            totalLeadsHandled: emp.leadsHandledIds.size,
            newLeadsAdded: emp.newLeadIds.size,
            leadsUpdated: emp.updatedLeadIds.size,
            leadsAssigned: emp.assignedLeadIds.size,
            callsAttempted: emp.callsAttempted,
            callsConnected: emp.callsConnected,
            callsNotConnected: emp.callsNotConnected,
            callsMissingOutcome: emp.callsMissingOutcome,
            followUpsCompleted: emp.followUpsCompletedIds.size,
            followUpsPending: emp.followUpsPendingIds.size,
            meetingsCount: emp.meetingsIds.size,
            visitsCount: emp.visitsIds.size,
            sheetsUploadedCount: emp.sheetsUploadedIds.size,
            campaignsUpdatedCount: emp.campaignsUpdatedIds.size,
            otherActivitiesCount: emp.otherActivityKeys.size,
            totalActivitiesCount: emp.activities.length,
            leadStateBreakdownJson: JSON.stringify(empLeadState),
            institutionStateBreakdownJson: JSON.stringify(empInstState),
            activitiesJson: JSON.stringify(emp.activities),
            pendingWorkJson: JSON.stringify(emp.pendingWork),
            missingOutcomesJson: JSON.stringify(emp.missingOutcomes),
            otherActivitiesJson: JSON.stringify(emp.otherActivities),
            status: 'collection_completed',
            collectedAt,
          },
        });
      }

      await tx.dailyReportRun.update({
        where: { id: run.id },
        data: {
          status: 'collection_completed',
          collectionCompletedAt: collectedAt,
          totalEmployeesScanned: orgTotals.totalEmployeesScanned,
          employeesWithWork: orgTotals.employeesWithWork,
          totalRecordsCollected: orgTotals.totalRecordsCollected,
          orgTotalsJson: JSON.stringify(orgTotals),
          leadStateJson: JSON.stringify(leadStateBreakdown),
          institutionStateJson: JSON.stringify(institutionStateBreakdown),
          otherActivitiesJson: JSON.stringify(orgOtherActivities),
          errorMessage: '',
        },
      });
    });

    await auditService.log({
      event: 'daily_collection_completed',
      module: 'daily_reports',
      recordId: run.id,
      actorUserId: actor?.id || null,
      actorEmail: actor?.email || '',
      details: {
        reportDate,
        employeesWithWork: orgTotals.employeesWithWork,
        totalRecordsCollected: orgTotals.totalRecordsCollected,
        callsMissingOutcome: orgTotals.callsMissingOutcome,
      },
      ipAddress: actor?.ipAddress || '',
    });

    return {
      runId: run.id,
      reportDate,
      orgTotals,
      employeesWithWorkCount: employeesWithWorkList.length,
      leadStateBreakdown,
      institutionStateBreakdown,
      otherActivities: orgOtherActivities,
    };
  } catch (err) {
    const message = (err as Error)?.message || 'Daily work collection failed unexpectedly';
    await prisma.dailyReportRun.update({
      where: { id: run.id },
      data: {
        status: 'collection_failed',
        consolidatedPdfStatus: 'skipped',
        errorMessage: message.slice(0, 1000),
      },
    });

    await auditService.log({
      event: 'daily_collection_failed',
      module: 'daily_reports',
      recordId: run.id,
      actorUserId: actor?.id || null,
      actorEmail: actor?.email || '',
      reason: message.slice(0, 500),
      details: { reportDate, triggerMode, attemptCount: run.attemptCount },
      ipAddress: actor?.ipAddress || '',
    });

    throw err;
  }
}
