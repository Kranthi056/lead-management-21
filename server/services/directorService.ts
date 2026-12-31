import { prisma } from '../lib/prisma.ts';
import { dateRangeForPeriod, todayInTimezone } from '../lib/businessRules.ts';
import { settingsService } from './settingsService.ts';
import { permissionService } from './permissionService.ts';
import type { PublicUserDTO } from './authService.ts';
import type { PermissionMap } from '../lib/permissions.ts';

const IN_PROGRESS_STATUSES = new Set(['Contacted', 'Follow-up', 'Demo scheduled', 'Proposal sent', 'No response']);
const LOST_STATUSES = new Set(['Not interested', 'Invalid']);
const STATE_UNAVAILABLE = 'State Not Available';

export interface DirectorFilterParams {
  period?: string;
  from?: string;
  to?: string;
  role?: string;
  employee?: string;
  product?: string;
  campaign?: string;
  status?: string;
  state?: string;
}

function normalizeState(raw?: string | null): string {
  const s = String(raw || '').trim();
  return s ? s : STATE_UNAVAILABLE;
}

function canViewRolePerf(perms: PermissionMap, role: string): boolean {
  if (role === 'executive') return perms.viewExecutivePerformance;
  if (role === 'marketing_manager') return perms.viewMarketingPerformance;
  if (role === 'seo_manager') return perms.viewSeoPerformance;
  if (role === 'director') return perms.viewDirectorPerformance;
  return true;
}

function leadMatchesEmployee(
  lead: {
    owner: string;
    allocations: Array<{ assignedToId: string | null; assignedToName: string; assignedToRole: string; status: string }>;
  },
  emp: { id: string; name: string },
): boolean {
  const activeAllocs = lead.allocations.filter((a) => a.status === 'active');
  if (activeAllocs.length > 0) {
    return activeAllocs.some(
      (a) =>
        (a.assignedToId && a.assignedToId === emp.id) ||
        (a.assignedToName && a.assignedToName.trim().toLowerCase() === emp.name.trim().toLowerCase()),
    );
  }
  return Boolean(lead.owner && lead.owner.trim().toLowerCase() === emp.name.trim().toLowerCase());
}

export const directorService = {
  async getDashboardSummary(actor: PublicUserDTO, filters: DirectorFilterParams) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.viewDirectorDashboard) {
      throw Object.assign(new Error('You do not have permission to view the Director dashboard.'), { status: 403 });
    }

    const tz = await settingsService.getTimezone();
    const today = todayInTimezone(tz);
    const hasCustomRange = Boolean(filters.from || filters.to || (filters.period && filters.period !== 'all'));
    const range = hasCustomRange
      ? dateRangeForPeriod(filters.period || 'month', tz, filters.from, filters.to)
      : { from: '2000-01-01', to: '2099-12-31', label: 'All Time' };

    const [users, allLeads, allSheets, allMeetings, allVisits, allFollowUps, recentActivities] = await Promise.all([
      prisma.user.findMany({
        where: { role: { not: 'super_admin' } },
        select: {
          id: true,
          userCode: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          status: true,
          emailVerified: true,
          lastLoginAt: true,
          createdAt: true,
        },
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
      }),
      prisma.lead.findMany({
        where: { isArchived: false },
        select: {
          id: true,
          token: true,
          name: true,
          owner: true,
          status: true,
          product: true,
          campaign: true,
          source: true,
          state: true,
          institutionState: true,
          value: true,
          enquiryDate: true,
          nextFollowUp: true,
          wonAt: true,
          createdAt: true,
          updatedAt: true,
          institutionRef: { select: { state: true } },
          allocations: {
            where: { status: 'active' },
            select: { assignedToId: true, assignedToName: true, assignedToRole: true, assignedById: true, status: true },
          },
          sheetReferences: {
            select: { sheetId: true, sheetName: true, sheetRef: { select: { id: true, createdById: true } } },
          },
        },
      }),
      prisma.sheet.findMany({
        select: {
          id: true,
          sheetCode: true,
          name: true,
          createdById: true,
          createdByName: true,
          creatorRole: true,
          status: true,
          totalRows: true,
          validRows: true,
          uploadedAt: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.meeting.findMany({
        select: {
          id: true,
          meetingCode: true,
          title: true,
          meetingDate: true,
          startTime: true,
          ownerUserId: true,
          ownerName: true,
          status: true,
          productName: true,
          institutionName: true,
        },
      }),
      prisma.visit.findMany({
        select: {
          id: true,
          visitCode: true,
          title: true,
          visitDate: true,
          startTime: true,
          ownerUserId: true,
          ownerName: true,
          status: true,
          productName: true,
          city: true,
          institutionName: true,
        },
      }),
      prisma.followUp.findMany({
        select: {
          id: true,
          leadId: true,
          executiveUserId: true,
          executiveName: true,
          followUpDate: true,
          status: true,
          createdByUserId: true,
        },
      }),
      prisma.activity.findMany({
        take: 40,
        orderBy: [{ at: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          leadId: true,
          at: true,
          by: true,
          actorRole: true,
          ch: true,
          activityType: true,
          st: true,
          outcome: true,
          text: true,
          productName: true,
          campaignName: true,
          lead: { select: { token: true, name: true } },
        },
      }),
    ]);

    const roleFilter = filters.role && filters.role !== 'all' ? filters.role : '';
    const employeeFilter = filters.employee && filters.employee !== 'all' ? filters.employee : '';
    const productFilter = filters.product && filters.product !== 'all' ? filters.product : '';
    const campaignFilter = filters.campaign && filters.campaign !== 'all' ? filters.campaign : '';
    const statusFilter = filters.status && filters.status !== 'all' ? filters.status : '';
    const stateFilter = filters.state && filters.state !== 'all' ? filters.state : '';

    const selectedEmp = employeeFilter
      ? users.find((u) => u.id === employeeFilter || u.name.toLowerCase() === employeeFilter.toLowerCase())
      : null;

    // Filter unique central leads (counted strictly once per Lead.id)
    const filteredLeads = allLeads.filter((l) => {
      const refDate = l.enquiryDate || l.createdAt.toISOString().slice(0, 10);
      if (hasCustomRange && (refDate < range.from || refDate > range.to)) return false;
      if (productFilter && l.product !== productFilter) return false;
      if (campaignFilter && l.campaign !== campaignFilter) return false;
      if (statusFilter && l.status !== statusFilter) return false;
      if (stateFilter) {
        const lState = normalizeState(l.state);
        if (lState !== stateFilter) return false;
      }
      if (selectedEmp && !leadMatchesEmployee(l, selectedEmp)) return false;
      if (!selectedEmp && roleFilter) {
        const roleUserIds = new Set(users.filter((u) => u.role === roleFilter).map((u) => u.id));
        const roleUserNames = new Set(users.filter((u) => u.role === roleFilter).map((u) => u.name.toLowerCase()));
        const matchAlloc = l.allocations.some(
          (a) => (a.assignedToId && roleUserIds.has(a.assignedToId)) || roleUserNames.has((a.assignedToName || '').toLowerCase()),
        );
        const matchOwner = Boolean(l.owner && roleUserNames.has(l.owner.toLowerCase()));
        if (!matchAlloc && !matchOwner) return false;
      }
      return true;
    });

    const filteredLeadIds = new Set(filteredLeads.map((l) => l.id));

    // Employee counts (respect viewAllEmployees)
    const visibleUsers = roleFilter ? users.filter((u) => u.role === roleFilter) : users;
    const totalEmployees = perms.viewAllEmployees || actor.role === 'super_admin' ? visibleUsers.length : 0;
    const activeEmployees =
      perms.viewAllEmployees || actor.role === 'super_admin'
        ? visibleUsers.filter((u) => u.status === 'active').length
        : 0;

    // Lead counts (respect viewAllLeads)
    const canLeads = actor.role === 'super_admin' || perms.viewAllLeads;
    const leadKpis = {
      totalLeads: canLeads ? filteredLeads.length : null,
      newLeads: canLeads ? filteredLeads.filter((l) => l.status === 'New').length : null,
      inProgressLeads: canLeads ? filteredLeads.filter((l) => IN_PROGRESS_STATUSES.has(l.status)).length : null,
      interestedLeads: canLeads ? filteredLeads.filter((l) => l.status === 'Interested').length : null,
      wonLeads: canLeads ? filteredLeads.filter((l) => l.status === 'Won').length : null,
      lostLeads: canLeads ? filteredLeads.filter((l) => LOST_STATUSES.has(l.status)).length : null,
    };

    // Follow-up summary (respect viewFollowUps)
    const canFollowUps = actor.role === 'super_admin' || perms.viewFollowUps;
    const scopedFollowUps = allFollowUps.filter((f) => {
      if (selectedEmp && f.executiveUserId !== selectedEmp.id && f.createdByUserId !== selectedEmp.id && f.executiveName.toLowerCase() !== selectedEmp.name.toLowerCase()) {
        return false;
      }
      if ((productFilter || campaignFilter || statusFilter || stateFilter) && !filteredLeadIds.has(f.leadId)) {
        return false;
      }
      return true;
    });
    const followUpSummary = canFollowUps
      ? {
          pending: scopedFollowUps.filter((f) => f.status === 'scheduled').length,
          dueToday: scopedFollowUps.filter((f) => f.status === 'scheduled' && f.followUpDate === today).length,
          overdue: scopedFollowUps.filter((f) => f.status === 'scheduled' && f.followUpDate && f.followUpDate < today).length,
          completed: scopedFollowUps.filter((f) => f.status === 'completed' && (!hasCustomRange || (f.followUpDate >= range.from && f.followUpDate <= range.to))).length,
        }
      : null;

    // Meetings & Visits summary (respect viewMeetings / viewVisits)
    const canMeetings = actor.role === 'super_admin' || perms.viewMeetings;
    const canVisits = actor.role === 'super_admin' || perms.viewVisits;
    const scopedMeetings = allMeetings.filter((m) => {
      if (selectedEmp && m.ownerUserId !== selectedEmp.id && m.ownerName.toLowerCase() !== selectedEmp.name.toLowerCase()) return false;
      if (productFilter && m.productName !== productFilter) return false;
      return true;
    });
    const scopedVisits = allVisits.filter((v) => {
      if (selectedEmp && v.ownerUserId !== selectedEmp.id && v.ownerName.toLowerCase() !== selectedEmp.name.toLowerCase()) return false;
      if (productFilter && v.productName !== productFilter) return false;
      return true;
    });
    const meetingSummary = canMeetings
      ? {
          upcoming: scopedMeetings.filter((m) => (m.status === 'Planned' || m.status === 'Confirmed' || m.status === 'Rescheduled') && m.meetingDate >= today).length,
          completed: scopedMeetings.filter((m) => m.status === 'Completed' && (!hasCustomRange || (m.meetingDate >= range.from && m.meetingDate <= range.to))).length,
          total: scopedMeetings.length,
          recent: scopedMeetings.slice(0, 6),
        }
      : null;
    const visitSummary = canVisits
      ? {
          upcoming: scopedVisits.filter((v) => (v.status === 'Planned' || v.status === 'Confirmed' || v.status === 'Rescheduled') && v.visitDate >= today).length,
          completed: scopedVisits.filter((v) => v.status === 'Completed' && (!hasCustomRange || (v.visitDate >= range.from && v.visitDate <= range.to))).length,
          total: scopedVisits.length,
          recent: scopedVisits.slice(0, 6),
        }
      : null;

    // Sheet summary (respect viewSheetManagement)
    const canSheets = actor.role === 'super_admin' || perms.viewSheetManagement;
    const scopedSheets = allSheets.filter((s) => {
      if (selectedEmp && s.createdById !== selectedEmp.id) return false;
      if (roleFilter && s.creatorRole !== roleFilter) return false;
      if (hasCustomRange) {
        const d = (s.uploadedAt || s.createdAt).toISOString().slice(0, 10);
        if (d < range.from || d > range.to) return false;
      }
      return true;
    });
    const sheetSummary = canSheets
      ? {
          uploaded: scopedSheets.length,
          awaitingReview: scopedSheets.filter((s) => s.status === 'awaiting_review' || s.status === 'under_review' || s.status === 'submitted').length,
          approved: scopedSheets.filter((s) => s.status === 'approved').length,
          recent: scopedSheets.slice(0, 6).map((s) => ({
            id: s.id,
            sheetCode: s.sheetCode,
            name: s.name,
            createdByName: s.createdByName || '—',
            creatorRole: s.creatorRole || '—',
            status: s.status,
            totalRows: s.totalRows,
            validRows: s.validRows,
            updatedAt: s.updatedAt.toISOString(),
          })),
        }
      : null;

    // Distributions (only when viewAllLeads allowed)
    const buildDist = (getter: (l: (typeof filteredLeads)[number]) => string) => {
      const map = new Map<string, { name: string; count: number; won: number; interested: number }>();
      for (const l of filteredLeads) {
        const k = (getter(l) || '').trim() || 'Unspecified';
        const row = map.get(k) || { name: k, count: 0, won: 0, interested: 0 };
        row.count++;
        if (l.status === 'Won') row.won++;
        if (l.status === 'Interested') row.interested++;
        map.set(k, row);
      }
      return [...map.values()].sort((a, b) => b.count - a.count);
    };

    const statusDistribution = canLeads ? buildDist((l) => l.status) : [];
    const productDistribution = canLeads ? buildDist((l) => l.product) : [];
    const campaignDistribution = canLeads ? buildDist((l) => l.campaign) : [];
    const stateDistribution =
      actor.role === 'super_admin' || perms.viewStateAnalysis
        ? buildDist((l) => normalizeState(l.state))
        : [];

    // Employee-wise & Role-wise performance overview (respect per-role performance flags)
    const employeeOverview = visibleUsers
      .filter((u) => actor.role === 'super_admin' || (perms.viewAllEmployees && canViewRolePerf(perms, u.role)))
      .map((u) => {
        const empLeads = filteredLeads.filter((l) => leadMatchesEmployee(l, u));
        const empFu = scopedFollowUps.filter((f) => f.executiveUserId === u.id || f.executiveName.toLowerCase() === u.name.toLowerCase());
        const empMeet = scopedMeetings.filter((m) => m.ownerUserId === u.id || m.ownerName.toLowerCase() === u.name.toLowerCase());
        const empVisit = scopedVisits.filter((v) => v.ownerUserId === u.id || v.ownerName.toLowerCase() === u.name.toLowerCase());
        const empSheets = allSheets.filter((s) => s.createdById === u.id);
        const won = empLeads.filter((l) => l.status === 'Won').length;
        return {
          userId: u.id,
          userCode: u.userCode,
          name: u.name,
          role: u.role,
          status: u.status,
          leadsCount: empLeads.length,
          wonCount: won,
          interestedCount: empLeads.filter((l) => l.status === 'Interested').length,
          overdueFollowUps: empFu.filter((f) => f.status === 'scheduled' && f.followUpDate && f.followUpDate < today).length,
          completedFollowUps: empFu.filter((f) => f.status === 'completed').length,
          meetingsCompleted: empMeet.filter((m) => m.status === 'Completed').length,
          visitsCompleted: empVisit.filter((v) => v.status === 'Completed').length,
          sheetsUploaded: empSheets.length,
          conversionRate: empLeads.length > 0 ? Math.round((won / empLeads.length) * 1000) / 10 : 0,
        };
      });

    const roleMap = new Map<
      string,
      { role: string; employees: number; active: number; leads: number; won: number; overdue: number; sheets: number }
    >();
    for (const u of users) {
      if (actor.role !== 'super_admin' && !canViewRolePerf(perms, u.role)) continue;
      const cur = roleMap.get(u.role) || { role: u.role, employees: 0, active: 0, leads: 0, won: 0, overdue: 0, sheets: 0 };
      cur.employees++;
      if (u.status === 'active') cur.active++;
      const row = employeeOverview.find((e) => e.userId === u.id);
      if (row) {
        cur.leads += row.leadsCount;
        cur.won += row.wonCount;
        cur.overdue += row.overdueFollowUps;
        cur.sheets += row.sheetsUploaded;
      }
      roleMap.set(u.role, cur);
    }

    // Recent activities (respect viewLeadActivity)
    const canActivities = actor.role === 'super_admin' || perms.viewLeadActivity;
    const filteredActivities = canActivities
      ? recentActivities
          .filter((a) => {
            if (selectedEmp && a.by.toLowerCase() !== selectedEmp.name.toLowerCase()) return false;
            if (roleFilter && a.actorRole !== roleFilter) return false;
            if (productFilter && a.productName !== productFilter) return false;
            if (campaignFilter && a.campaignName !== campaignFilter) return false;
            return true;
          })
          .slice(0, 20)
          .map((a) => ({
            id: a.id,
            leadId: a.leadId,
            leadToken: a.lead?.token || '',
            leadName: a.lead?.name || 'Lead',
            at: a.at,
            by: a.by || 'System',
            actorRole: a.actorRole || '',
            ch: a.ch || '',
            activityType: a.activityType || '',
            st: a.st || '',
            text: a.text,
          }))
      : [];

    // Filter options for UI dropdowns
    const availableStates = [...new Set(allLeads.map((l) => normalizeState(l.state)))].sort();
    const availableEmployees = users.map((u) => ({ id: u.id, name: u.name, role: u.role, status: u.status }));

    return {
      today,
      timezone: tz,
      range,
      permissions: perms,
      kpis: {
        totalEmployees: perms.viewAllEmployees || actor.role === 'super_admin' ? totalEmployees : null,
        activeEmployees: perms.viewAllEmployees || actor.role === 'super_admin' ? activeEmployees : null,
        ...leadKpis,
        pendingFollowUps: followUpSummary?.pending ?? null,
        dueTodayFollowUps: followUpSummary?.dueToday ?? null,
        overdueFollowUps: followUpSummary?.overdue ?? null,
        upcomingMeetings: meetingSummary?.upcoming ?? null,
        upcomingVisits: visitSummary?.upcoming ?? null,
        sheetsUploaded: sheetSummary?.uploaded ?? null,
        sheetsAwaitingReview: sheetSummary?.awaitingReview ?? null,
        sheetsApproved: sheetSummary?.approved ?? null,
        recentActivitiesCount: canActivities ? filteredActivities.length : null,
      },
      employeeOverview,
      roleOverview: [...roleMap.values()],
      statusDistribution,
      productDistribution: productDistribution.slice(0, 12),
      campaignDistribution: campaignDistribution.slice(0, 12),
      stateDistribution: stateDistribution.slice(0, 12),
      followUpSummary,
      meetingSummary,
      visitSummary,
      sheetSummary,
      recentActivities: filteredActivities,
      filterOptions: {
        employees: perms.viewAllEmployees || actor.role === 'super_admin' ? availableEmployees : [],
        states: availableStates,
      },
    };
  },

  async getEmployeeOverview(actor: PublicUserDTO, filters?: { role?: string; status?: string; q?: string }) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.viewAllEmployees) {
      throw Object.assign(new Error('You do not have permission to view employee accounts.'), { status: 403 });
    }

    const tz = await settingsService.getTimezone();
    const today = todayInTimezone(tz);

    const [users, leads, activities, followUps, meetings, visits, sheets] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          userCode: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          status: true,
          emailVerified: true,
          lastLoginAt: true,
          createdAt: true,
          // Strictly NEVER select passwordHash or token fields
        },
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
      }),
      prisma.lead.findMany({
        where: { isArchived: false },
        select: {
          id: true,
          owner: true,
          status: true,
          updatedAt: true,
          allocations: {
            where: { status: 'active' },
            select: { assignedToId: true, assignedToName: true, assignedToRole: true, status: true },
          },
        },
      }),
      prisma.activity.findMany({
        select: { id: true, leadId: true, at: true, by: true, ownerUserId: true },
        orderBy: { at: 'desc' },
      }),
      prisma.followUp.findMany({
        select: { id: true, executiveUserId: true, executiveName: true, createdByUserId: true, followUpDate: true, status: true },
      }),
      prisma.meeting.findMany({
        select: { id: true, ownerUserId: true, ownerName: true, status: true, meetingDate: true },
      }),
      prisma.visit.findMany({
        select: { id: true, ownerUserId: true, ownerName: true, status: true, visitDate: true },
      }),
      prisma.sheet.findMany({
        select: { id: true, createdById: true, assignedToId: true, status: true },
      }),
    ]);

    const q = (filters?.q || '').trim().toLowerCase();
    const filteredUsers = users.filter((u) => {
      if (u.role === 'super_admin' && actor.role !== 'super_admin') return false;
      if (filters?.role && filters.role !== 'all' && u.role !== filters.role) return false;
      if (filters?.status && filters.status !== 'all' && u.status !== filters.status) return false;
      if (q) {
        const hay = `${u.userCode} ${u.name} ${u.email} ${u.role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const employees = filteredUsers.map((u) => {
      const canPerf = actor.role === 'super_admin' || canViewRolePerf(perms, u.role);
      const assignedLeads = leads.filter((l) => leadMatchesEmployee(l, u));
      const userActs = activities.filter(
        (a) => a.ownerUserId === u.id || (a.by && a.by.trim().toLowerCase() === u.name.trim().toLowerCase()),
      );
      const updatedLeadIds = new Set(userActs.map((a) => a.leadId));
      const userFu = followUps.filter(
        (f) => f.executiveUserId === u.id || f.createdByUserId === u.id || f.executiveName.toLowerCase() === u.name.toLowerCase(),
      );
      const userMeetings = meetings.filter(
        (m) => m.ownerUserId === u.id || m.ownerName.toLowerCase() === u.name.toLowerCase(),
      );
      const userVisits = visits.filter(
        (v) => v.ownerUserId === u.id || v.ownerName.toLowerCase() === u.name.toLowerCase(),
      );
      const userSheets = sheets.filter((s) => s.createdById === u.id || s.assignedToId === u.id);
      const won = assignedLeads.filter((l) => l.status === 'Won').length;
      const interested = assignedLeads.filter((l) => l.status === 'Interested').length;
      const inProgress = assignedLeads.filter((l) => IN_PROGRESS_STATUSES.has(l.status)).length;

      return {
        id: u.id,
        userCode: u.userCode,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        status: u.status,
        emailVerified: u.emailVerified,
        joinedAt: u.createdAt.toISOString(),
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        canViewPerformance: canPerf,
        assignedWork: assignedLeads.length + userSheets.length,
        leadsHandled: canPerf ? assignedLeads.length : null,
        leadsUpdated: canPerf ? updatedLeadIds.size : null,
        leadProgress: canPerf
          ? {
              newCount: assignedLeads.filter((l) => l.status === 'New').length,
              inProgress,
              interested,
              won,
              lost: assignedLeads.filter((l) => LOST_STATUSES.has(l.status)).length,
            }
          : null,
        followUps: canPerf
          ? {
              pending: userFu.filter((f) => f.status === 'scheduled').length,
              overdue: userFu.filter((f) => f.status === 'scheduled' && f.followUpDate && f.followUpDate < today).length,
              completed: userFu.filter((f) => f.status === 'completed').length,
            }
          : null,
        meetingsCount: canPerf ? userMeetings.length : null,
        meetingsCompleted: canPerf ? userMeetings.filter((m) => m.status === 'Completed').length : null,
        visitsCount: canPerf ? userVisits.length : null,
        visitsCompleted: canPerf ? userVisits.filter((v) => v.status === 'Completed').length : null,
        recentActivitiesCount: canPerf ? userActs.length : null,
        lastActivityAt: canPerf && userActs[0] ? userActs[0].at : null,
        conversionRate: canPerf && assignedLeads.length > 0 ? Math.round((won / assignedLeads.length) * 1000) / 10 : canPerf ? 0 : null,
      };
    });

    return {
      today,
      employees,
      summary: {
        total: employees.length,
        active: employees.filter((e) => e.status === 'active').length,
        pending: employees.filter((e) => e.status === 'pending_invitation').length,
        inactive: employees.filter((e) => e.status === 'inactive' || e.status === 'deactivated').length,
      },
    };
  },

  async getEmployeeDetail(actor: PublicUserDTO, targetUserId: string) {
    const perms = await permissionService.getEffectivePermissions(actor);
    if (actor.role !== 'super_admin' && !perms.viewAllEmployees) {
      throw Object.assign(new Error('You do not have permission to view employee details.'), { status: 403 });
    }

    const user = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        userCode: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        emailVerified: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
    if (!user) throw Object.assign(new Error('Employee not found.'), { status: 404 });
    if (user.role === 'super_admin' && actor.role !== 'super_admin') {
      throw Object.assign(new Error('You do not have permission to view this account.'), { status: 403 });
    }

    const tz = await settingsService.getTimezone();
    const today = todayInTimezone(tz);
    const canPerf = actor.role === 'super_admin' || canViewRolePerf(perms, user.role);

    const [allLeads, activities, followUps, meetings, visits, sheets, allocations, campaigns] = await Promise.all([
      prisma.lead.findMany({
        where: { isArchived: false },
        select: {
          id: true,
          token: true,
          name: true,
          institute: true,
          city: true,
          state: true,
          product: true,
          campaign: true,
          owner: true,
          status: true,
          nextFollowUp: true,
          updatedAt: true,
          allocations: {
            where: { status: 'active' },
            select: { assignedToId: true, assignedToName: true, assignedToRole: true, assignedAt: true, status: true },
          },
        },
      }),
      prisma.activity.findMany({
        where: {
          OR: [
            { ownerUserId: user.id },
            { by: user.name },
          ],
        },
        orderBy: [{ at: 'desc' }, { createdAt: 'desc' }],
        take: 40,
        include: { lead: { select: { token: true, name: true } } },
      }),
      prisma.followUp.findMany({
        where: {
          OR: [
            { executiveUserId: user.id },
            { createdByUserId: user.id },
            { executiveName: user.name },
          ],
        },
        orderBy: [{ followUpDate: 'desc' }],
        take: 40,
        include: { lead: { select: { token: true, name: true, status: true } } },
      }),
      prisma.meeting.findMany({
        where: { OR: [{ ownerUserId: user.id }, { ownerName: user.name }] },
        orderBy: { meetingDate: 'desc' },
        take: 30,
      }),
      prisma.visit.findMany({
        where: { OR: [{ ownerUserId: user.id }, { ownerName: user.name }] },
        orderBy: { visitDate: 'desc' },
        take: 30,
      }),
      prisma.sheet.findMany({
        where: { OR: [{ createdById: user.id }, { assignedToId: user.id }] },
        orderBy: { updatedAt: 'desc' },
        take: 25,
      }),
      prisma.leadAllocation.findMany({
        where: { OR: [{ assignedToId: user.id }, { assignedById: user.id }] },
        orderBy: { assignedAt: 'desc' },
        take: 25,
        include: { lead: { select: { token: true, name: true, status: true } } },
      }),
      prisma.campaign.findMany({
        where: { createdById: user.id },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
    ]);

    const assignedLeads = allLeads.filter((l) => leadMatchesEmployee(l, user));

    // Lead status summary
    const statusMap = new Map<string, number>();
    for (const l of assignedLeads) {
      statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1);
    }
    const leadStatusSummary = [...statusMap.entries()].map(([status, count]) => ({ status, count }));

    // Campaign activity from assigned leads + owned campaigns
    const campMap = new Map<string, { name: string; leads: number; won: number }>();
    for (const l of assignedLeads) {
      if (!l.campaign) continue;
      const cur = campMap.get(l.campaign) || { name: l.campaign, leads: 0, won: 0 };
      cur.leads++;
      if (l.status === 'Won') cur.won++;
      campMap.set(l.campaign, cur);
    }

    const wonCount = assignedLeads.filter((l) => l.status === 'Won').length;
    const overdueFollowUps = followUps.filter((f) => f.status === 'scheduled' && f.followUpDate && f.followUpDate < today);
    const pendingFollowUps = followUps.filter((f) => f.status === 'scheduled');
    const upcomingMeetings = meetings.filter((m) => (m.status === 'Planned' || m.status === 'Confirmed') && m.meetingDate >= today);
    const upcomingVisits = visits.filter((v) => (v.status === 'Planned' || v.status === 'Confirmed') && v.visitDate >= today);

    return {
      employee: {
        id: user.id,
        userCode: user.userCode,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        status: user.status,
        emailVerified: user.emailVerified,
        joinedAt: user.createdAt.toISOString(),
        lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      },
      canViewPerformance: canPerf,
      assignedLeads:
        actor.role === 'super_admin' || perms.viewAllLeads
          ? assignedLeads.slice(0, 100).map((l) => ({
              id: l.id,
              token: l.token || '',
              name: l.name,
              institute: l.institute,
              city: l.city,
              state: normalizeState(l.state),
              product: l.product,
              campaign: l.campaign,
              status: l.status,
              nextFollowUp: l.nextFollowUp,
              updatedAt: l.updatedAt.toISOString(),
            }))
          : [],
      leadStatusSummary: actor.role === 'super_admin' || perms.viewAllLeads ? leadStatusSummary : [],
      activityHistory:
        actor.role === 'super_admin' || perms.viewLeadActivity
          ? activities.map((a) => ({
              id: a.id,
              leadId: a.leadId,
              leadToken: a.lead?.token || '',
              leadName: a.lead?.name || 'Lead',
              at: a.at,
              ch: a.ch,
              activityType: a.activityType,
              st: a.st || '',
              outcome: a.outcome,
              text: a.text,
            }))
          : [],
      followUpHistory:
        actor.role === 'super_admin' || perms.viewFollowUps
          ? followUps.map((f) => ({
              id: f.id,
              followUpCode: f.followUpCode,
              leadId: f.leadId,
              leadToken: f.lead?.token || '',
              leadName: f.lead?.name || 'Lead',
              followUpDate: f.followUpDate,
              followUpTime: f.followUpTime,
              method: f.method,
              status: f.status,
              outcome: f.outcome,
              remarks: f.remarks,
            }))
          : [],
      meetings:
        actor.role === 'super_admin' || perms.viewMeetings
          ? meetings.map((m) => ({
              id: m.id,
              meetingCode: m.meetingCode,
              title: m.title,
              meetingDate: m.meetingDate,
              startTime: m.startTime,
              mode: m.mode,
              status: m.status,
              institutionName: m.institutionName,
              outcome: m.outcome,
            }))
          : [],
      visits:
        actor.role === 'super_admin' || perms.viewVisits
          ? visits.map((v) => ({
              id: v.id,
              visitCode: v.visitCode,
              title: v.title,
              visitDate: v.visitDate,
              startTime: v.startTime,
              city: v.city,
              status: v.status,
              institutionName: v.institutionName,
              outcome: v.outcome,
            }))
          : [],
      sheets:
        actor.role === 'super_admin' || perms.viewSheetManagement
          ? sheets.map((s) => ({
              id: s.id,
              sheetCode: s.sheetCode,
              name: s.name,
              sheetType: s.sheetType,
              status: s.status,
              totalRows: s.totalRows,
              validRows: s.validRows,
              role: s.createdById === user.id ? 'Creator' : 'Assigned',
              updatedAt: s.updatedAt.toISOString(),
            }))
          : [],
      allocations: allocations.map((a) => ({
        id: a.id,
        leadId: a.leadId,
        leadToken: a.lead?.token || '',
        leadName: a.lead?.name || 'Lead',
        direction: a.assignedToId === user.id ? 'Assigned to employee' : 'Allocated by employee',
        assignedToName: a.assignedToName,
        assignedByName: a.assignedByName,
        status: a.status,
        assignedAt: a.assignedAt.toISOString(),
      })),
      campaignActivity: {
        createdCampaigns: campaigns.map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          source: c.source,
        })),
        leadCampaigns: [...campMap.values()].sort((a, b) => b.leads - a.leads),
      },
      performanceSummary: canPerf
        ? {
            totalAssignedLeads: assignedLeads.length,
            interestedLeads: assignedLeads.filter((l) => l.status === 'Interested').length,
            wonLeads: wonCount,
            lostLeads: assignedLeads.filter((l) => LOST_STATUSES.has(l.status)).length,
            conversionRate: assignedLeads.length > 0 ? Math.round((wonCount / assignedLeads.length) * 1000) / 10 : 0,
            followUpsCompleted: followUps.filter((f) => f.status === 'completed').length,
            followUpsOverdue: overdueFollowUps.length,
            meetingsCompleted: meetings.filter((m) => m.status === 'Completed').length,
            visitsCompleted: visits.filter((v) => v.status === 'Completed').length,
          }
        : null,
      pendingWork: {
        overdueFollowUps: overdueFollowUps.length,
        pendingFollowUps: pendingFollowUps.length,
        upcomingMeetings: upcomingMeetings.length,
        upcomingVisits: upcomingVisits.length,
        newLeads: assignedLeads.filter((l) => l.status === 'New').length,
      },
    };
  },
};
