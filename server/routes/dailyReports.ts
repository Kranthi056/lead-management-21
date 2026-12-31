import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.ts';
import { getClientIp } from '../lib/security.ts';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.ts';
import { auditService } from '../services/auditService.ts';
import { permissionService } from '../services/permissionService.ts';
import {
  getPreviousIstDate,
  isValidReportDate,
  REPORT_TIMEZONE,
} from '../services/dailyWorkCollectionService.ts';
import {
  getSchedulerStatus,
  resolveConfinedReportPath,
  retrySingleReportFile,
  runDailyPipeline,
} from '../services/dailyReportPdfService.ts';

export const dailyReportsRouter = Router();

dailyReportsRouter.use(requireAuth);

const runRequestSchema = z.object({
  reportDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Report date must be YYYY-MM-DD').optional(),
});

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function logForbiddenAccess(req: AuthenticatedRequest, reason: string, recordId = '') {
  if (!req.authUser) return;
  await auditService.log({
    event: 'unauthorized_access_attempt',
    module: 'daily_reports',
    recordId,
    actorUserId: req.authUser.id,
    actorEmail: req.authUser.email,
    reason,
    details: { role: req.authUser.role, path: req.originalUrl, method: req.method },
    ipAddress: getClientIp(req),
  });
}

async function canDirectorViewDailyReports(user: NonNullable<AuthenticatedRequest['authUser']>): Promise<{
  allowedOrg: boolean;
  allowedEmployees: boolean;
}> {
  if (user.role === 'super_admin') {
    return { allowedOrg: true, allowedEmployees: true };
  }
  if (user.role !== 'director') {
    return { allowedOrg: false, allowedEmployees: false };
  }
  const [dashAllowed, empAllowed] = await Promise.all([
    permissionService.hasPermission(user, 'viewDirectorDashboard'),
    permissionService.hasPermission(user, 'viewAllEmployees'),
  ]);
  return { allowedOrg: dashAllowed || empAllowed, allowedEmployees: empAllowed };
}

function serializeSummary(row: {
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
  leadStateBreakdownJson: string;
  institutionStateBreakdownJson: string;
  activitiesJson: string;
  pendingWorkJson: string;
  missingOutcomesJson: string;
  otherActivitiesJson: string;
  status: string;
  collectedAt: Date;
}) {
  return {
    id: row.id,
    runId: row.runId,
    reportDate: row.reportDate,
    employeeUserId: row.employeeUserId,
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    employeeEmail: row.employeeEmail,
    employeeRole: row.employeeRole,
    totalLeadsHandled: row.totalLeadsHandled,
    newLeadsAdded: row.newLeadsAdded,
    leadsUpdated: row.leadsUpdated,
    leadsAssigned: row.leadsAssigned,
    callsAttempted: row.callsAttempted,
    callsConnected: row.callsConnected,
    callsNotConnected: row.callsNotConnected,
    callsMissingOutcome: row.callsMissingOutcome,
    followUpsCompleted: row.followUpsCompleted,
    followUpsPending: row.followUpsPending,
    meetingsCount: row.meetingsCount,
    visitsCount: row.visitsCount,
    sheetsUploadedCount: row.sheetsUploadedCount,
    campaignsUpdatedCount: row.campaignsUpdatedCount,
    otherActivitiesCount: row.otherActivitiesCount,
    totalActivitiesCount: row.totalActivitiesCount,
    leadStateBreakdown: parseJson(row.leadStateBreakdownJson, []),
    institutionStateBreakdown: parseJson(row.institutionStateBreakdownJson, []),
    activities: parseJson(row.activitiesJson, []),
    pendingWork: parseJson(row.pendingWorkJson, []),
    missingOutcomes: parseJson(row.missingOutcomesJson, []),
    otherActivities: parseJson(row.otherActivitiesJson, []),
    status: row.status,
    collectedAt: row.collectedAt.toISOString(),
  };
}

function serializeFile(f: {
  id: string;
  reportCode: string;
  runId: string;
  reportDate: string;
  reportType: string;
  employeeUserId: string | null;
  employeeCode: string;
  employeeName: string;
  employeeRole: string;
  version: number;
  isLatest: boolean;
  filename: string;
  fileSizeBytes: number;
  sha256: string;
  status: string;
  errorMessage: string;
  generatedByName: string;
  generatedAt: Date | null;
  storedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: f.id,
    reportCode: f.reportCode,
    runId: f.runId,
    reportDate: f.reportDate,
    reportType: f.reportType,
    employeeUserId: f.employeeUserId,
    employeeCode: f.employeeCode,
    employeeName: f.employeeName,
    employeeRole: f.employeeRole,
    version: f.version,
    isLatest: f.isLatest,
    filename: f.filename,
    fileSizeBytes: f.fileSizeBytes,
    sha256: f.sha256,
    status: f.status,
    errorMessage: f.errorMessage,
    generatedByName: f.generatedByName,
    generatedAt: f.generatedAt ? f.generatedAt.toISOString() : null,
    storedAt: f.storedAt ? f.storedAt.toISOString() : null,
    createdAt: f.createdAt.toISOString(),
    downloadUrl: `/api/daily-reports/files/${f.id}/download`,
    viewUrl: `/api/daily-reports/files/${f.id}/view`,
  };
}

// ============================================================
// Scheduler & Process Monitoring Status
// ============================================================

dailyReportsRouter.get('/scheduler-status', async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser!;
    const status = await getSchedulerStatus();
    if (user.role === 'super_admin' || user.role === 'director') {
      return res.json(status);
    }
    return res.json({
      timezone: status.timezone,
      scheduleLabel: status.scheduleLabel,
      nextRunIso: status.nextRunIso,
      nextRunIst: status.nextRunIst,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================
// Daily Work Summary (Role-Scoped)
// ============================================================

dailyReportsRouter.get('/summary', async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser!;
    const rawDate = typeof req.query.date === 'string' && req.query.date.trim()
      ? req.query.date.trim()
      : getPreviousIstDate();

    if (!isValidReportDate(rawDate)) {
      return res.status(400).json({ error: 'Invalid date parameter. Expected YYYY-MM-DD.' });
    }

    const requestedEmpId = typeof req.query.employeeId === 'string' && req.query.employeeId.trim()
      ? req.query.employeeId.trim()
      : '';

    const isAdminOrDirector = user.role === 'super_admin' || user.role === 'director';
    if (!isAdminOrDirector) {
      // Employees / MM / SEO can ONLY view their own daily summary
      if (requestedEmpId && requestedEmpId !== user.id) {
        await logForbiddenAccess(req, 'Attempted to access another employee daily work summary', requestedEmpId);
        return res.status(403).json({ error: 'You can only view your own daily work summary.' });
      }
      const own = await prisma.dailyEmployeeWorkSummary.findUnique({
        where: { reportDate_employeeUserId: { reportDate: rawDate, employeeUserId: user.id } },
      });
      const ownReportFile = await prisma.dailyReportFile.findFirst({
        where: {
          reportDate: rawDate,
          reportType: 'individual',
          employeeUserId: user.id,
          isLatest: true,
        },
        orderBy: { version: 'desc' },
      });
      return res.json({
        reportDate: rawDate,
        timezone: REPORT_TIMEZONE,
        scope: 'self',
        summary: own ? serializeSummary(own) : null,
        reportFile: ownReportFile ? serializeFile(ownReportFile) : null,
      });
    }

    // Admin or Director
    const access = await canDirectorViewDailyReports(user);
    if (!access.allowedOrg) {
      return res.status(403).json({ error: 'You do not have permission to view daily work reports.' });
    }

    const latestRun = await prisma.dailyReportRun.findFirst({
      where: { reportDate: rawDate },
      orderBy: { createdAt: 'desc' },
    });

    const summaryWhere: { reportDate: string; employeeUserId?: string } = { reportDate: rawDate };
    if (requestedEmpId) summaryWhere.employeeUserId = requestedEmpId;

    const employeeRows = access.allowedEmployees
      ? await prisma.dailyEmployeeWorkSummary.findMany({
          where: summaryWhere,
          orderBy: [{ totalLeadsHandled: 'desc' }, { callsAttempted: 'desc' }, { employeeName: 'asc' }],
        })
      : [];

    const consolidatedFile = await prisma.dailyReportFile.findFirst({
      where: {
        reportDate: rawDate,
        reportType: 'consolidated',
        isLatest: true,
      },
      orderBy: { version: 'desc' },
    });

    // Also include employee dropdown list of users who have any daily summaries historically
    const employeeOptions = access.allowedEmployees
      ? await prisma.user.findMany({
          where: { status: { in: ['active', 'inactive'] } },
          select: { id: true, userCode: true, name: true, role: true },
          orderBy: { name: 'asc' },
        })
      : [];

    return res.json({
      reportDate: rawDate,
      timezone: REPORT_TIMEZONE,
      scope: user.role === 'super_admin' ? 'admin' : 'director',
      canViewEmployeeDetails: access.allowedEmployees,
      run: latestRun
        ? {
            id: latestRun.id,
            reportDate: latestRun.reportDate,
            status: latestRun.status,
            triggerMode: latestRun.triggerMode,
            attemptCount: latestRun.attemptCount,
            employeesWithWork: latestRun.employeesWithWork,
            totalEmployeesScanned: latestRun.totalEmployeesScanned,
            totalRecordsCollected: latestRun.totalRecordsCollected,
            individualPdfsCount: latestRun.individualPdfsCount,
            consolidatedPdfStatus: latestRun.consolidatedPdfStatus,
            notificationStatus: latestRun.notificationStatus,
            errorMessage: latestRun.errorMessage,
            triggeredByName: latestRun.triggeredByName,
            collectionStartedAt: latestRun.collectionStartedAt?.toISOString() || null,
            collectionCompletedAt: latestRun.collectionCompletedAt?.toISOString() || null,
            pdfStartedAt: latestRun.pdfStartedAt?.toISOString() || null,
            pdfCompletedAt: latestRun.pdfCompletedAt?.toISOString() || null,
            storageCompletedAt: latestRun.storageCompletedAt?.toISOString() || null,
          }
        : null,
      orgTotals: parseJson(latestRun?.orgTotalsJson, null),
      leadStateBreakdown: parseJson(latestRun?.leadStateJson, []),
      institutionStateBreakdown: parseJson(latestRun?.institutionStateJson, []),
      otherActivities: parseJson(latestRun?.otherActivitiesJson, []),
      consolidatedFile: consolidatedFile ? serializeFile(consolidatedFile) : null,
      employees: employeeRows.map(serializeSummary),
      employeeOptions,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================
// Centralised Report Files List (Strict Role Scoping)
// ============================================================

dailyReportsRouter.get('/files', async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.authUser!;
    const { date, from, to, employeeId, reportType, status, includeHistory } = req.query;

    const where: Record<string, unknown> = {};

    if (includeHistory !== 'true') {
      where.isLatest = true;
    }

    if (typeof date === 'string' && date.trim()) {
      if (!isValidReportDate(date.trim())) {
        return res.status(400).json({ error: 'Invalid date parameter.' });
      }
      where.reportDate = date.trim();
    } else {
      const dateRange: Record<string, string> = {};
      if (typeof from === 'string' && isValidReportDate(from.trim())) dateRange.gte = from.trim();
      if (typeof to === 'string' && isValidReportDate(to.trim())) dateRange.lte = to.trim();
      if (Object.keys(dateRange).length > 0) where.reportDate = dateRange;
    }

    if (typeof status === 'string' && ['generating', 'completed', 'failed', 'awaiting_retry'].includes(status)) {
      where.status = status;
    }

    if (user.role === 'super_admin') {
      if (typeof reportType === 'string' && (reportType === 'individual' || reportType === 'consolidated')) {
        where.reportType = reportType;
      }
      if (typeof employeeId === 'string' && employeeId.trim()) {
        where.employeeUserId = employeeId.trim();
      }
    } else if (user.role === 'director') {
      const access = await canDirectorViewDailyReports(user);
      if (!access.allowedOrg) {
        return res.status(403).json({ error: 'You do not have permission to view daily report PDFs.' });
      }
      if (!access.allowedEmployees) {
        where.reportType = 'consolidated';
      } else {
        if (typeof reportType === 'string' && (reportType === 'individual' || reportType === 'consolidated')) {
          where.reportType = reportType;
        }
        if (typeof employeeId === 'string' && employeeId.trim()) {
          where.employeeUserId = employeeId.trim();
        }
      }
    } else {
      // Executives, Marketing Managers, SEO Managers: ONLY own individual PDFs
      if (typeof employeeId === 'string' && employeeId.trim() && employeeId.trim() !== user.id) {
        await logForbiddenAccess(req, 'Attempted to list another employee daily PDF reports', employeeId.trim());
        return res.status(403).json({ error: 'You can only access your own daily PDF reports.' });
      }
      if (reportType === 'consolidated') {
        await logForbiddenAccess(req, 'Attempted to list consolidated organisation daily PDF reports');
        return res.status(403).json({ error: 'Consolidated organisation reports are restricted.' });
      }
      where.reportType = 'individual';
      where.employeeUserId = user.id;
    }

    const files = await prisma.dailyReportFile.findMany({
      where,
      orderBy: [{ reportDate: 'desc' }, { reportType: 'asc' }, { version: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    res.json({ files: files.map(serializeFile) });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================
// Protected Server-Side PDF Download & Inline View
// ============================================================

async function streamAuthorizedPdf(req: AuthenticatedRequest, res: import('express').Response, mode: 'download' | 'view') {
  try {
    const user = req.authUser!;
    const file = await prisma.dailyReportFile.findUnique({ where: { id: req.params.id } });
    if (!file) {
      return res.status(404).json({ error: 'Daily report PDF not found.' });
    }

    // Enforce strict server-side RBAC before touching disk
    if (user.role === 'super_admin') {
      // allowed
    } else if (user.role === 'director') {
      const access = await canDirectorViewDailyReports(user);
      if (file.reportType === 'consolidated' && !access.allowedOrg) {
        await logForbiddenAccess(req, 'Director lacks permission for consolidated daily report PDF', file.id);
        return res.status(403).json({ error: 'You do not have permission to access this report.' });
      }
      if (file.reportType === 'individual' && !access.allowedEmployees) {
        await logForbiddenAccess(req, 'Director lacks permission for employee individual daily PDF', file.id);
        return res.status(403).json({ error: 'You do not have permission to access individual employee reports.' });
      }
    } else {
      if (file.reportType !== 'individual' || file.employeeUserId !== user.id) {
        await logForbiddenAccess(req, 'User attempted to access unauthorized daily report PDF', file.id);
        return res.status(403).json({ error: 'You can only download or view your own daily PDF reports.' });
      }
    }

    if (file.status !== 'completed') {
      return res.status(409).json({ error: `This report is not ready yet (status: ${file.status}).` });
    }

    const fullPath = resolveConfinedReportPath(file.storageRelPath);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Stored PDF file is missing on the server. Please retry generation.' });
    }

    await auditService.log({
      event: 'daily_report_downloaded',
      module: 'daily_reports',
      recordId: file.id,
      actorUserId: user.id,
      targetUserId: file.employeeUserId || null,
      actorEmail: user.email,
      details: {
        reportCode: file.reportCode,
        reportDate: file.reportDate,
        reportType: file.reportType,
        mode,
      },
      ipAddress: getClientIp(req),
    });

    const safeFilename = file.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader(
      'Content-Disposition',
      `${mode === 'download' ? 'attachment' : 'inline'}; filename="${safeFilename}"`,
    );

    const stream = fs.createReadStream(fullPath);
    stream.on('error', (err) => {
      console.error('Failed streaming PDF:', err.message);
      if (!res.headersSent) res.status(500).json({ error: 'Failed to read PDF file.' });
    });
    stream.pipe(res);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
}

dailyReportsRouter.get('/files/:id/download', (req: AuthenticatedRequest, res) => {
  void streamAuthorizedPdf(req, res, 'download');
});

dailyReportsRouter.get('/files/:id/view', (req: AuthenticatedRequest, res) => {
  void streamAuthorizedPdf(req, res, 'view');
});

// ============================================================
// Process Monitoring Run History (Admin & Director Read-Only)
// ============================================================

dailyReportsRouter.get('/runs', requireRole('super_admin', 'director'), async (req: AuthenticatedRequest, res) => {
  try {
    const { from, to, status } = req.query;
    const where: Record<string, unknown> = {};
    const dateRange: Record<string, string> = {};
    if (typeof from === 'string' && isValidReportDate(from.trim())) dateRange.gte = from.trim();
    if (typeof to === 'string' && isValidReportDate(to.trim())) dateRange.lte = to.trim();
    if (Object.keys(dateRange).length > 0) where.reportDate = dateRange;
    if (typeof status === 'string' && status.trim()) where.status = status.trim();

    const runs = await prisma.dailyReportRun.findMany({
      where,
      orderBy: [{ reportDate: 'desc' }, { createdAt: 'desc' }],
      take: 60,
    });

    res.json({
      runs: runs.map((r) => ({
        id: r.id,
        reportDate: r.reportDate,
        timezone: r.timezone,
        triggerMode: r.triggerMode,
        status: r.status,
        attemptCount: r.attemptCount,
        employeesWithWork: r.employeesWithWork,
        totalEmployeesScanned: r.totalEmployeesScanned,
        totalRecordsCollected: r.totalRecordsCollected,
        individualPdfsCount: r.individualPdfsCount,
        consolidatedPdfStatus: r.consolidatedPdfStatus,
        notificationStatus: r.notificationStatus,
        errorMessage: r.errorMessage,
        triggeredByName: r.triggeredByName,
        collectionStartedAt: r.collectionStartedAt?.toISOString() || null,
        collectionCompletedAt: r.collectionCompletedAt?.toISOString() || null,
        pdfStartedAt: r.pdfStartedAt?.toISOString() || null,
        pdfCompletedAt: r.pdfCompletedAt?.toISOString() || null,
        storageCompletedAt: r.storageCompletedAt?.toISOString() || null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// ============================================================
// Manual Trigger & Retry Controls (Super Admin Only)
// ============================================================

dailyReportsRouter.post('/run', requireRole('super_admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = runRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid report date.' });
    }
    const reportDate = parsed.data.reportDate || getPreviousIstDate();
    if (!isValidReportDate(reportDate)) {
      return res.status(400).json({ error: 'Invalid calendar date.' });
    }

    const result = await runDailyPipeline({
      reportDate,
      triggerMode: 'manual',
      actor: {
        id: req.authUser!.id,
        name: req.authUser!.name,
        email: req.authUser!.email,
        ipAddress: getClientIp(req),
      },
    });
    res.status(201).json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

dailyReportsRouter.post('/runs/:id/retry', requireRole('super_admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const existing = await prisma.dailyReportRun.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ error: 'Report run not found.' });
    }

    await auditService.log({
      event: 'daily_report_retry',
      module: 'daily_reports',
      recordId: existing.id,
      actorUserId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      details: { reportDate: existing.reportDate, previousStatus: existing.status },
      ipAddress: getClientIp(req),
    });

    const result = await runDailyPipeline({
      reportDate: existing.reportDate,
      triggerMode: 'retry',
      existingRunId: existing.id,
      actor: {
        id: req.authUser!.id,
        name: req.authUser!.name,
        email: req.authUser!.email,
        ipAddress: getClientIp(req),
      },
    });
    res.json(result);
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});

dailyReportsRouter.post('/files/:id/retry', requireRole('super_admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const file = await retrySingleReportFile(req.params.id, {
      id: req.authUser!.id,
      name: req.authUser!.name,
      email: req.authUser!.email,
      ipAddress: getClientIp(req),
    });
    res.json({ file: serializeFile(file) });
  } catch (err) {
    const e = err as Error & { status?: number };
    res.status(e.status || 500).json({ error: e.message });
  }
});
