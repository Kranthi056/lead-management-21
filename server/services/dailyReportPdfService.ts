import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.ts';
import { auditService } from './auditService.ts';
import {
  collectDailyWork,
  formatIstDateTime,
  getPreviousIstDate,
  isValidReportDate,
  nextMidnightIstInfo,
  REPORT_TIMEZONE,
  type ActorRef,
  type CollectedActivityEntry,
  type OrgDailyTotals,
  type OtherActivityItem,
  type PendingWorkItem,
  type StateBreakdownItem,
} from './dailyWorkCollectionService.ts';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'daily-reports');

const BRAND_PRIMARY = '#1240e0';
const BRAND_DARK = '#0f172a';
const TEXT_MUTED = '#64748b';
const TEXT_BODY = '#1e293b';
const BORDER_COLOR = '#e2e8f0';
const ROW_ALT = '#f8fafc';
const FLAG_AMBER_BG = '#fffbeb';
const FLAG_AMBER_TEXT = '#92400e';
const FLAG_RED_BG = '#fef2f2';
const FLAG_RED_TEXT = '#991b1b';

const runningDates = new Set<string>();
let schedulerTimer: NodeJS.Timeout | null = null;
let nextScheduledRunIso: string | null = null;
let nextScheduledRunIst: string | null = null;
let lastSchedulerCheckAt: string | null = null;

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function sanitizeSegment(raw: string): string {
  return (raw || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

/**
 * Strictly confines any relative storage path inside STORAGE_ROOT.
 * Prevents path traversal attacks.
 */
export function resolveConfinedReportPath(storageRelPath: string): string {
  if (!storageRelPath || storageRelPath.includes('\0')) {
    throw Object.assign(new Error('Invalid report storage path.'), { status: 400 });
  }
  const normalizedRel = storageRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalizedRel.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw Object.assign(new Error('Access denied: invalid report path.'), { status: 403 });
  }
  const resolved = path.resolve(STORAGE_ROOT, normalizedRel);
  const rootWithSep = STORAGE_ROOT.endsWith(path.sep) ? STORAGE_ROOT : STORAGE_ROOT + path.sep;
  if (!resolved.startsWith(rootWithSep)) {
    throw Object.assign(new Error('Access denied: invalid report path.'), { status: 403 });
  }
  return resolved;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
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

function truncateText(text: string, maxLen: number): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(maxLen - 1, 1)) + '…';
}

interface PdfTableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

/**
 * Renders a branded PDF header at the top of page 1.
 */
function drawDocumentHeader(
  doc: PDFKit.PDFDocument,
  opts: {
    subtitle: string;
    reportDate: string;
    reportCode: string;
    version: number;
    generatedAtIst: string;
  },
) {
  const pageWidth = doc.page.width;
  const marginL = doc.page.margins.left;
  const marginR = doc.page.margins.right;
  const contentWidth = pageWidth - marginL - marginR;

  // Dark slate banner
  doc.rect(0, 0, pageWidth, 84).fill(BRAND_DARK);
  // Blue brand accent stripe
  doc.rect(0, 84, pageWidth, 4).fill(BRAND_PRIMARY);

  // Monogram badge ("IAE")
  doc.roundedRect(marginL, 18, 46, 46, 6).fill(BRAND_PRIMARY);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15).text('IAE', marginL, 33, {
    width: 46,
    align: 'center',
  });

  // Title & subtitle
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(17).text('IAE Lead Desk', marginL + 58, 22, {
    width: contentWidth - 220,
  });
  doc.fillColor('#cbd5e1').font('Helvetica').fontSize(9.5).text(opts.subtitle, marginL + 58, 44, {
    width: contentWidth - 220,
  });
  doc.fillColor('#94a3b8').font('Helvetica').fontSize(7.5).text(`Timezone: ${REPORT_TIMEZONE} (IST)`, marginL + 58, 59, {
    width: contentWidth - 220,
  });

  // Right metadata block
  const rightX = marginL + contentWidth - 190;
  doc.fillColor('#94a3b8').font('Helvetica').fontSize(7.5).text('REPORT DATE', rightX, 18, { width: 190, align: 'right' });
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(12).text(opts.reportDate, rightX, 29, { width: 190, align: 'right' });
  doc.fillColor('#cbd5e1').font('Helvetica').fontSize(7.5).text(`${opts.reportCode}  •  v${opts.version}`, rightX, 46, { width: 190, align: 'right' });
  doc.fillColor('#94a3b8').font('Helvetica').fontSize(7).text(`Generated: ${opts.generatedAtIst}`, rightX, 58, { width: 190, align: 'right' });

  doc.y = 104;
}

function drawSectionHeading(doc: PDFKit.PDFDocument, title: string, note?: string) {
  ensureSpace(doc, 46);
  const marginL = doc.page.margins.left;
  const contentWidth = doc.page.width - marginL - doc.page.margins.right;
  const y = doc.y + 8;

  doc.rect(marginL, y, 3, 14).fill(BRAND_PRIMARY);
  doc.fillColor(BRAND_DARK).font('Helvetica-Bold').fontSize(10.5).text(title, marginL + 9, y + 1, {
    width: contentWidth - 9,
  });
  doc.y = y + 18;
  if (note) {
    doc.fillColor(TEXT_MUTED).font('Helvetica').fontSize(7.5).text(note, marginL, doc.y, {
      width: contentWidth,
    });
    doc.y += 4;
  }
}

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): boolean {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 18;
  if (doc.y + neededHeight > bottomLimit) {
    doc.addPage();
    doc.y = doc.page.margins.top;
    return true;
  }
  return false;
}

function drawKpiGrid(
  doc: PDFKit.PDFDocument,
  cards: Array<{ label: string; value: string | number; accent?: string; sub?: string }>,
  cols = 4,
) {
  const marginL = doc.page.margins.left;
  const contentWidth = doc.page.width - marginL - doc.page.margins.right;
  const gap = 8;
  const cardW = (contentWidth - gap * (cols - 1)) / cols;
  const cardH = 44;

  for (let i = 0; i < cards.length; i += cols) {
    ensureSpace(doc, cardH + 8);
    const rowY = doc.y;
    const slice = cards.slice(i, i + cols);
    slice.forEach((c, idx) => {
      const x = marginL + idx * (cardW + gap);
      doc.roundedRect(x, rowY, cardW, cardH, 4).lineWidth(0.6).fillAndStroke('#ffffff', BORDER_COLOR);
      doc.rect(x, rowY, cardW, 2.5).fill(c.accent || BRAND_PRIMARY);
      doc.fillColor(TEXT_MUTED).font('Helvetica').fontSize(6.8).text(c.label.toUpperCase(), x + 7, rowY + 8, {
        width: cardW - 14,
        lineBreak: false,
      });
      doc.fillColor(BRAND_DARK).font('Helvetica-Bold').fontSize(13.5).text(String(c.value), x + 7, rowY + 19, {
        width: cardW - 14,
        lineBreak: false,
      });
      if (c.sub) {
        doc.fillColor(TEXT_MUTED).font('Helvetica').fontSize(6.2).text(c.sub, x + 7, rowY + 34, {
          width: cardW - 14,
          lineBreak: false,
        });
      }
    });
    doc.y = rowY + cardH + 7;
  }
}

function drawTable(
  doc: PDFKit.PDFDocument,
  columns: PdfTableColumn[],
  rows: Array<Array<string | number>>,
  options?: { emptyMessage?: string; rowHeight?: number; fontSize?: number; highlightRow?: (rowIdx: number, row: Array<string | number>) => 'amber' | 'red' | null },
) {
  const marginL = doc.page.margins.left;
  const totalWidth = columns.reduce((sum, c) => sum + c.width, 0);
  const fontSize = options?.fontSize ?? 7;
  const headerH = 20;
  const minRowH = options?.rowHeight ?? 18;

  if (rows.length === 0) {
    ensureSpace(doc, 26);
    const y = doc.y;
    doc.roundedRect(marginL, y, totalWidth, 22, 3).fillAndStroke('#f8fafc', BORDER_COLOR);
    doc.fillColor(TEXT_MUTED).font('Helvetica-Oblique').fontSize(7.5).text(
      options?.emptyMessage || 'No records recorded for this period.',
      marginL + 10,
      y + 7,
      { width: totalWidth - 20 },
    );
    doc.y = y + 28;
    return;
  }

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(marginL, y, totalWidth, headerH).fill('#f1f5f9');
    doc.moveTo(marginL, y + headerH).lineTo(marginL + totalWidth, y + headerH).lineWidth(0.8).stroke('#cbd5e1');
    let cx = marginL;
    columns.forEach((col) => {
      doc.fillColor('#334155').font('Helvetica-Bold').fontSize(6.6).text(col.label.toUpperCase(), cx + 4, y + 6, {
        width: col.width - 8,
        align: col.align || 'left',
        lineBreak: false,
      });
      cx += col.width;
    });
    doc.y = y + headerH;
  };

  ensureSpace(doc, headerH + minRowH + 8);
  drawHeader();

  rows.forEach((row, rIdx) => {
    // Measure max wrapped cell height safely
    doc.font('Helvetica').fontSize(fontSize);
    let maxH = minRowH;
    row.forEach((val, cIdx) => {
      const col = columns[cIdx];
      const str = String(val ?? '');
      const measured = doc.heightOfString(str, { width: col.width - 8 });
      if (measured + 8 > maxH) maxH = Math.min(measured + 8, 52);
    });

    const addedPage = ensureSpace(doc, maxH + 4);
    if (addedPage) {
      drawHeader();
    }

    const y = doc.y;
    const tone = options?.highlightRow ? options.highlightRow(rIdx, row) : null;
    const bg = tone === 'red' ? FLAG_RED_BG : tone === 'amber' ? FLAG_AMBER_BG : rIdx % 2 === 1 ? ROW_ALT : '#ffffff';
    doc.rect(marginL, y, totalWidth, maxH).fill(bg);
    doc.moveTo(marginL, y + maxH).lineTo(marginL + totalWidth, y + maxH).lineWidth(0.4).stroke(BORDER_COLOR);

    let cx = marginL;
    row.forEach((val, cIdx) => {
      const col = columns[cIdx];
      const str = truncateText(String(val ?? ''), Math.max(Math.floor(col.width * 0.72), 16));
      const textColor = tone === 'red' ? FLAG_RED_TEXT : tone === 'amber' ? FLAG_AMBER_TEXT : TEXT_BODY;
      doc.fillColor(textColor).font('Helvetica').fontSize(fontSize).text(str, cx + 4, y + 5, {
        width: col.width - 8,
        align: col.align || 'left',
        height: maxH - 6,
        ellipsis: true,
      });
      cx += col.width;
    });
    doc.y = y + maxH;
  });

  doc.y += 8;
}

function finalizeFooters(doc: PDFKit.PDFDocument, reportCode: string, reportDate: string) {
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(range.start + i);
    const marginL = doc.page.margins.left;
    const marginR = doc.page.margins.right;
    const contentWidth = doc.page.width - marginL - marginR;
    const footerY = doc.page.height - 30;

    doc.moveTo(marginL, footerY - 6).lineTo(marginL + contentWidth, footerY - 6).lineWidth(0.5).stroke(BORDER_COLOR);
    doc.fillColor(TEXT_MUTED).font('Helvetica').fontSize(7).text(
      `IAE Lead Desk  •  Confidential Internal Report  •  Ref: ${reportCode}  •  Date: ${reportDate} (IST)`,
      marginL,
      footerY,
      { width: contentWidth - 80, lineBreak: false },
    );
    doc.fillColor('#334155').font('Helvetica-Bold').fontSize(7).text(
      `Page ${i + 1} of ${totalPages}`,
      marginL + contentWidth - 80,
      footerY,
      { width: 80, align: 'right', lineBreak: false },
    );
  }
}

function writePdfToFile(
  fullPath: string,
  render: (doc: PDFKit.PDFDocument) => void,
): Promise<{ fileSizeBytes: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(fullPath));
    const tmpPath = `${fullPath}.tmp-${crypto.randomBytes(4).toString('hex')}`;
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 48, left: 40, right: 40 },
      bufferPages: true,
      info: {
        Title: path.basename(fullPath),
        Author: 'IAE Lead Desk',
        Creator: 'IAE Lead Desk Automated Daily Reporting',
      },
    });

    const hash = crypto.createHash('sha256');
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      chunks.push(chunk);
    });

    doc.on('error', (err) => {
      reject(err);
    });

    doc.on('end', () => {
      try {
        const buffer = Buffer.concat(chunks);
        fs.writeFileSync(tmpPath, buffer);
        fs.renameSync(tmpPath, fullPath);
        resolve({ fileSizeBytes: buffer.length, sha256: hash.digest('hex') });
      } catch (err) {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        reject(err);
      }
    });

    try {
      render(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function buildDatePathParts(reportDate: string): { yyyy: string; mm: string; dd: string; compact: string } {
  const [yyyy, mm, dd] = reportDate.split('-');
  return { yyyy, mm, dd, compact: `${yyyy}${mm}${dd}` };
}

async function nextReportVersion(
  reportDate: string,
  reportType: 'individual' | 'consolidated',
  employeeUserId: string | null,
): Promise<number> {
  const existing = await prisma.dailyReportFile.aggregate({
    where: { reportDate, reportType, employeeUserId },
    _max: { version: true },
  });
  return (existing._max.version || 0) + 1;
}

export async function generateIndividualReportPdf(params: {
  summary: {
    id: string;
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
  };
  runId: string;
  actor?: ActorRef;
  existingFileId?: string;
}) {
  const { summary, runId, actor } = params;
  const { yyyy, mm, dd, compact } = buildDatePathParts(summary.reportDate);
  const version = await nextReportVersion(summary.reportDate, 'individual', summary.employeeUserId);
  const shortEmp = sanitizeSegment(summary.employeeCode || summary.employeeUserId.slice(-6));
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const reportCode = `IND-${compact}-${shortEmp}-V${version}-${suffix}`;
  const filename = `${shortEmp}-${compact}-v${version}-${suffix}.pdf`;
  const storageRelPath = path.posix.join(yyyy, mm, dd, 'individual', filename);
  const fullPath = resolveConfinedReportPath(storageRelPath);
  const generatedAt = new Date();
  const generatedAtIst = formatIstDateTime(generatedAt);

  const fileRecord = await prisma.dailyReportFile.create({
    data: {
      reportCode,
      runId,
      reportDate: summary.reportDate,
      reportType: 'individual',
      employeeUserId: summary.employeeUserId,
      employeeCode: summary.employeeCode,
      employeeName: summary.employeeName,
      employeeRole: summary.employeeRole,
      version,
      isLatest: false,
      filename,
      storageRelPath,
      status: 'generating',
      generatedById: actor?.id || null,
      generatedByName: actor?.name || 'System Scheduler',
      generatedAt,
      summarySnapshotJson: JSON.stringify({
        totalLeadsHandled: summary.totalLeadsHandled,
        newLeadsAdded: summary.newLeadsAdded,
        leadsUpdated: summary.leadsUpdated,
        callsAttempted: summary.callsAttempted,
        callsConnected: summary.callsConnected,
        callsNotConnected: summary.callsNotConnected,
        callsMissingOutcome: summary.callsMissingOutcome,
        followUpsCompleted: summary.followUpsCompleted,
        followUpsPending: summary.followUpsPending,
        meetingsCount: summary.meetingsCount,
        visitsCount: summary.visitsCount,
        otherActivitiesCount: summary.otherActivitiesCount,
      }),
    },
  });

  try {
    const leadStates = safeJsonParse<StateBreakdownItem[]>(summary.leadStateBreakdownJson, []);
    const instStates = safeJsonParse<StateBreakdownItem[]>(summary.institutionStateBreakdownJson, []);
    const activities = safeJsonParse<CollectedActivityEntry[]>(summary.activitiesJson, []);
    const pendingWork = safeJsonParse<PendingWorkItem[]>(summary.pendingWorkJson, []);
    const missingOutcomes = safeJsonParse<PendingWorkItem[]>(summary.missingOutcomesJson, []);
    const otherActivities = safeJsonParse<OtherActivityItem[]>(summary.otherActivitiesJson, []);

    const { fileSizeBytes, sha256 } = await writePdfToFile(fullPath, (doc) => {
      drawDocumentHeader(doc, {
        subtitle: 'Individual Employee Daily Work Report',
        reportDate: summary.reportDate,
        reportCode,
        version,
        generatedAtIst,
      });

      // Section A: Employee Information
      drawSectionHeading(doc, 'A. Employee Information');
      drawTable(
        doc,
        [
          { label: 'Field', width: 120 },
          { label: 'Value', width: 138 },
          { label: 'Field', width: 120 },
          { label: 'Value', width: 137 },
        ],
        [
          ['Employee Name', summary.employeeName || 'Not Available', 'Employee Code', summary.employeeCode || 'Not Available'],
          ['Role', roleLabel(summary.employeeRole), 'Email', summary.employeeEmail || 'Not Available'],
          ['Reporting Date', `${summary.reportDate} (IST)`, 'Report Ref / Version', `${reportCode} (v${version})`],
        ],
      );

      // Section B: Daily Work Summary
      drawSectionHeading(doc, 'B. Daily Work Summary');
      drawKpiGrid(
        doc,
        [
          { label: 'Leads Handled', value: summary.totalLeadsHandled, accent: BRAND_PRIMARY },
          { label: 'New / Updated Leads', value: `${summary.newLeadsAdded} / ${summary.leadsUpdated}`, accent: '#0284c7' },
          { label: 'Calls Attempted', value: summary.callsAttempted, accent: '#2563eb' },
          {
            label: 'Conn / Not Conn / Miss',
            value: `${summary.callsConnected} / ${summary.callsNotConnected} / ${summary.callsMissingOutcome}`,
            accent: summary.callsMissingOutcome > 0 ? '#d97706' : '#059669',
          },
          { label: 'Follow-ups Completed', value: summary.followUpsCompleted, accent: '#059669' },
          { label: 'Follow-ups Pending', value: summary.followUpsPending, accent: summary.followUpsPending > 0 ? '#d97706' : '#64748b' },
          { label: 'Meetings / Visits', value: `${summary.meetingsCount} / ${summary.visitsCount}`, accent: '#7c3aed' },
          { label: 'Other CRM Activities', value: summary.otherActivitiesCount, accent: '#475569' },
        ],
        4,
      );

      // Section C: Lead State & Institution State (Strictly Separate)
      drawSectionHeading(
        doc,
        'C. Geographical Breakdown (Lead State vs Institution State)',
        'Lead State and Institution State are reported separately exactly as stored in the CRM and are never merged or substituted.',
      );
      drawTable(
        doc,
        [
          { label: 'Lead State (Separate Field)', width: 225 },
          { label: 'Leads', width: 95, align: 'right' },
          { label: 'Calls', width: 95, align: 'right' },
          { label: 'Follow-ups Done', width: 100, align: 'right' },
        ],
        leadStates.map((s) => [s.state, s.leads, s.calls, s.followUpsCompleted]),
        { emptyMessage: 'No Lead State records for this date.' },
      );

      drawTable(
        doc,
        [
          { label: 'Institution State (Separate Field)', width: 225 },
          { label: 'Leads', width: 95, align: 'right' },
          { label: 'Calls', width: 95, align: 'right' },
          { label: 'Follow-ups Done', width: 100, align: 'right' },
        ],
        instStates.map((s) => [s.state, s.leads, s.calls, s.followUpsCompleted]),
        { emptyMessage: 'No Institution State records for this date.' },
      );

      // Section D: Activity Details
      drawSectionHeading(doc, 'D. Activity Details (Timestamps in IST)');
      drawTable(
        doc,
        [
          { label: 'Time', width: 52 },
          { label: 'Type', width: 55 },
          { label: 'Lead / Ref', width: 96 },
          { label: 'Institution', width: 82 },
          { label: 'Lead St.', width: 54 },
          { label: 'Inst. St.', width: 54 },
          { label: 'Outcome', width: 56 },
          { label: 'Notes', width: 66 },
        ],
        activities.map((a) => [
          a.timeIst.replace(' IST', ''),
          a.channel,
          `${a.leadToken ? a.leadToken + ' ' : ''}${a.leadName}`,
          a.institute,
          a.leadState,
          a.institutionState,
          a.outcome || a.status || '—',
          a.text || '—',
        ]),
        {
          emptyMessage: 'No activities logged on this date.',
          fontSize: 6.3,
          highlightRow: (idx) => (activities[idx]?.callClassification === 'missing_outcome' ? 'amber' : null),
        },
      );

      // Section E: Pending Work & Missing Call Outcomes
      const combinedPending = [...missingOutcomes, ...pendingWork];
      drawSectionHeading(
        doc,
        'E. Pending Work & Missing Call Outcomes',
        missingOutcomes.length > 0
          ? `${missingOutcomes.length} call(s) were logged without a clear connected / not-connected outcome and require follow-through.`
          : 'All logged calls include recorded outcome details.',
      );
      drawTable(
        doc,
        [
          { label: 'Item Type', width: 84 },
          { label: 'Due Date', width: 62 },
          { label: 'Lead / Ref', width: 100 },
          { label: 'Lead State', width: 64 },
          { label: 'Inst. State', width: 64 },
          { label: 'Status', width: 66 },
          { label: 'Note', width: 75 },
        ],
        combinedPending.map((p) => [
          p.type === 'missing_call_outcome'
            ? 'Missing Call Outcome'
            : p.type === 'follow_up'
              ? 'Follow-up'
              : p.type === 'meeting'
                ? 'Meeting'
                : 'Visit',
          p.dueDate,
          `${p.leadToken ? p.leadToken + ' ' : ''}${p.leadName}`,
          p.leadState,
          p.institutionState,
          p.status,
          p.note || '—',
        ]),
        {
          emptyMessage: 'No pending follow-ups or missing call outcomes.',
          fontSize: 6.4,
          highlightRow: (idx) => {
            const item = combinedPending[idx];
            if (!item) return null;
            if (item.type === 'missing_call_outcome') return 'amber';
            if (item.status === 'Overdue') return 'red';
            return null;
          },
        },
      );

      if (otherActivities.length > 0) {
        drawSectionHeading(doc, 'F. Other Recorded CRM Activities');
        drawTable(
          doc,
          [
            { label: 'Time', width: 58 },
            { label: 'Activity', width: 80 },
            { label: 'Reference', width: 92 },
            { label: 'Title', width: 140 },
            { label: 'Detail', width: 145 },
          ],
          otherActivities.map((o) => [
            o.timeIst.replace(' IST', ''),
            o.type.replace(/_/g, ' '),
            o.reference,
            o.title,
            o.detail,
          ]),
          { fontSize: 6.5 },
        );
      }

      finalizeFooters(doc, reportCode, summary.reportDate);
    });

    const storedAt = new Date();
    // Mark older completed versions as non-latest WITHOUT deleting or overwriting them
    const updated = await prisma.$transaction(async (tx) => {
      await tx.dailyReportFile.updateMany({
        where: {
          reportDate: summary.reportDate,
          reportType: 'individual',
          employeeUserId: summary.employeeUserId,
          id: { not: fileRecord.id },
          isLatest: true,
        },
        data: { isLatest: false },
      });
      return tx.dailyReportFile.update({
        where: { id: fileRecord.id },
        data: {
          isLatest: true,
          fileSizeBytes,
          sha256,
          status: 'completed',
          storedAt,
          errorMessage: '',
        },
      });
    });

    await auditService.log({
      event: 'daily_pdf_generated',
      module: 'daily_reports',
      recordId: updated.id,
      actorUserId: actor?.id || null,
      targetUserId: summary.employeeUserId,
      actorEmail: actor?.email || '',
      details: { reportCode, reportDate: summary.reportDate, reportType: 'individual', version, fileSizeBytes },
      ipAddress: actor?.ipAddress || '',
    });

    return updated;
  } catch (err) {
    const msg = (err as Error)?.message || 'Failed to generate individual PDF';
    await prisma.dailyReportFile.update({
      where: { id: fileRecord.id },
      data: { status: 'failed', errorMessage: msg.slice(0, 500) },
    });
    await auditService.log({
      event: 'daily_pdf_failed',
      module: 'daily_reports',
      recordId: fileRecord.id,
      actorUserId: actor?.id || null,
      targetUserId: summary.employeeUserId,
      reason: msg.slice(0, 400),
      details: { reportDate: summary.reportDate, reportType: 'individual' },
      ipAddress: actor?.ipAddress || '',
    });
    throw err;
  }
}

export async function generateConsolidatedReportPdf(params: {
  reportDate: string;
  runId: string;
  orgTotals: OrgDailyTotals;
  summaries: Array<{
    employeeUserId: string;
    employeeCode: string;
    employeeName: string;
    employeeRole: string;
    totalLeadsHandled: number;
    newLeadsAdded: number;
    leadsUpdated: number;
    callsAttempted: number;
    callsConnected: number;
    callsNotConnected: number;
    callsMissingOutcome: number;
    followUpsCompleted: number;
    followUpsPending: number;
    meetingsCount: number;
    visitsCount: number;
    otherActivitiesCount: number;
  }>;
  leadStateBreakdown: StateBreakdownItem[];
  institutionStateBreakdown: StateBreakdownItem[];
  otherActivities: OtherActivityItem[];
  runMeta: {
    triggerMode: string;
    attemptCount: number;
    collectionStartedAt: Date | null;
    collectionCompletedAt: Date | null;
    individualPdfsCount: number;
  };
  actor?: ActorRef;
}) {
  const { reportDate, runId, orgTotals, summaries, leadStateBreakdown, institutionStateBreakdown, otherActivities, runMeta, actor } = params;
  const { yyyy, mm, dd, compact } = buildDatePathParts(reportDate);
  const version = await nextReportVersion(reportDate, 'consolidated', null);
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const reportCode = `CON-${compact}-V${version}-${suffix}`;
  const filename = `org-consolidated-${compact}-v${version}-${suffix}.pdf`;
  const storageRelPath = path.posix.join(yyyy, mm, dd, 'consolidated', filename);
  const fullPath = resolveConfinedReportPath(storageRelPath);
  const generatedAt = new Date();
  const generatedAtIst = formatIstDateTime(generatedAt);

  const fileRecord = await prisma.dailyReportFile.create({
    data: {
      reportCode,
      runId,
      reportDate,
      reportType: 'consolidated',
      employeeUserId: null,
      employeeCode: 'ORG',
      employeeName: 'Organisation Consolidated',
      employeeRole: 'all',
      version,
      isLatest: false,
      filename,
      storageRelPath,
      status: 'generating',
      generatedById: actor?.id || null,
      generatedByName: actor?.name || 'System Scheduler',
      generatedAt,
      summarySnapshotJson: JSON.stringify(orgTotals),
    },
  });

  try {
    const { fileSizeBytes, sha256 } = await writePdfToFile(fullPath, (doc) => {
      drawDocumentHeader(doc, {
        subtitle: 'Consolidated Organisation Daily Work Report',
        reportDate,
        reportCode,
        version,
        generatedAtIst,
      });

      // 1. Overall Organisation Summary
      drawSectionHeading(doc, '1. Overall Organisation Daily Summary');
      drawKpiGrid(
        doc,
        [
          { label: 'Employees Active / Work', value: `${orgTotals.employeesWithWork} / ${orgTotals.totalEmployeesScanned}`, accent: BRAND_PRIMARY },
          { label: 'Total Leads Handled', value: orgTotals.totalLeadsHandled, accent: '#0284c7' },
          { label: 'New / Updated Leads', value: `${orgTotals.newLeadsAdded} / ${orgTotals.leadsUpdated}`, accent: '#2563eb' },
          { label: 'Calls Attempted', value: orgTotals.callsAttempted, accent: '#1d4ed8' },
          { label: 'Connected Calls', value: orgTotals.callsConnected, accent: '#059669' },
          { label: 'Not Connected Calls', value: orgTotals.callsNotConnected, accent: '#64748b' },
          {
            label: 'Missing Call Outcomes',
            value: orgTotals.callsMissingOutcome,
            accent: orgTotals.callsMissingOutcome > 0 ? '#d97706' : '#059669',
          },
          { label: 'FU Completed / Pending', value: `${orgTotals.followUpsCompleted} / ${orgTotals.followUpsPending}`, accent: '#7c3aed' },
        ],
        4,
      );

      // 2. Employee-Wise Work Summary Table
      drawSectionHeading(doc, '2. Employee-Wise Daily Work Summary');
      drawTable(
        doc,
        [
          { label: 'Employee', width: 96 },
          { label: 'Role', width: 64 },
          { label: 'Leads', width: 34, align: 'right' },
          { label: 'New', width: 28, align: 'right' },
          { label: 'Upd', width: 28, align: 'right' },
          { label: 'Calls', width: 32, align: 'right' },
          { label: 'Conn', width: 30, align: 'right' },
          { label: 'NC', width: 26, align: 'right' },
          { label: 'Miss', width: 28, align: 'right' },
          { label: 'FU Ok', width: 32, align: 'right' },
          { label: 'FU Pd', width: 32, align: 'right' },
          { label: 'Mtg', width: 28, align: 'right' },
          { label: 'Vis', width: 26, align: 'right' },
          { label: 'Oth', width: 31, align: 'right' },
        ],
        summaries.map((s) => [
          `${s.employeeName}${s.employeeCode ? ` (${s.employeeCode})` : ''}`,
          roleLabel(s.employeeRole),
          s.totalLeadsHandled,
          s.newLeadsAdded,
          s.leadsUpdated,
          s.callsAttempted,
          s.callsConnected,
          s.callsNotConnected,
          s.callsMissingOutcome,
          s.followUpsCompleted,
          s.followUpsPending,
          s.meetingsCount,
          s.visitsCount,
          s.otherActivitiesCount,
        ]),
        {
          emptyMessage: 'No employee activity recorded on this date.',
          fontSize: 6.3,
          highlightRow: (idx) => ((summaries[idx]?.callsMissingOutcome || 0) > 0 ? 'amber' : null),
        },
      );

      // 3 & 4: Lead Handling, Calling & Follow-up Highlights
      drawSectionHeading(doc, '3. Lead Handling, Calling, Follow-Ups & Field Activity Summary');
      drawTable(
        doc,
        [
          { label: 'Metric Category', width: 170 },
          { label: 'Recorded Metric', width: 215 },
          { label: 'Count', width: 130, align: 'right' },
        ],
        [
          ['Lead Handling', 'Total Unique Leads Handled', orgTotals.totalLeadsHandled],
          ['Lead Handling', 'New Leads Added', orgTotals.newLeadsAdded],
          ['Lead Handling', 'Existing Leads Updated', orgTotals.leadsUpdated],
          ['Lead Handling', 'Leads Assigned / Allocated', orgTotals.leadsAssigned],
          ['Calling Activity', 'Total Calls Attempted', orgTotals.callsAttempted],
          ['Calling Activity', 'Connected Calls', orgTotals.callsConnected],
          ['Calling Activity', 'Not Connected Calls', orgTotals.callsNotConnected],
          ['Calling Activity', 'Calls with Missing Outcome (Flagged)', orgTotals.callsMissingOutcome],
          ['Follow-Ups', 'Follow-Ups Completed', orgTotals.followUpsCompleted],
          ['Follow-Ups', 'Follow-Ups Pending / Overdue', orgTotals.followUpsPending],
          ['Meetings & Visits', 'Meetings Scheduled / Completed', orgTotals.meetingsCount],
          ['Meetings & Visits', 'Field Visits Scheduled / Completed', orgTotals.visitsCount],
          ['Other CRM Work', 'Sheets Uploaded', orgTotals.sheetsUploadedCount],
          ['Other CRM Work', 'Campaigns Created / Updated', orgTotals.campaignsUpdatedCount],
        ],
        {
          highlightRow: (idx) => (idx === 7 && orgTotals.callsMissingOutcome > 0 ? 'amber' : null),
        },
      );

      // Flagged Employees Missing Call Outcomes
      const flaggedEmps = summaries.filter((s) => s.callsMissingOutcome > 0);
      if (flaggedEmps.length > 0) {
        drawSectionHeading(
          doc,
          '4. Missing Call Outcomes — Attention Required',
          'Calls listed below were saved without a recorded connected / not-connected outcome.',
        );
        drawTable(
          doc,
          [
            { label: 'Employee', width: 210 },
            { label: 'Role', width: 115 },
            { label: 'Calls Attempted', width: 95, align: 'right' },
            { label: 'Missing Outcomes', width: 95, align: 'right' },
          ],
          flaggedEmps.map((e) => [e.employeeName, roleLabel(e.employeeRole), e.callsAttempted, e.callsMissingOutcome]),
          { highlightRow: () => 'amber' },
        );
      }

      // 5. Lead State Breakdown (Strictly Separate)
      drawSectionHeading(
        doc,
        '5. Lead State Breakdown (Separate Field)',
        'Based strictly on the Lead State field on CRM lead records. Not merged with Institution State.',
      );
      drawTable(
        doc,
        [
          { label: 'Lead State', width: 225 },
          { label: 'Unique Leads', width: 95, align: 'right' },
          { label: 'Calls', width: 95, align: 'right' },
          { label: 'Follow-ups Completed', width: 100, align: 'right' },
        ],
        leadStateBreakdown.map((s) => [s.state, s.leads, s.calls, s.followUpsCompleted]),
        { emptyMessage: 'No Lead State data recorded for this date.' },
      );

      // 6. Institution State Breakdown (Strictly Separate)
      drawSectionHeading(
        doc,
        '6. Institution State Breakdown (Separate Field)',
        'Based strictly on the Institution State field on CRM lead records. Not merged with Lead State.',
      );
      drawTable(
        doc,
        [
          { label: 'Institution State', width: 225 },
          { label: 'Unique Leads', width: 95, align: 'right' },
          { label: 'Calls', width: 95, align: 'right' },
          { label: 'Follow-ups Completed', width: 100, align: 'right' },
        ],
        institutionStateBreakdown.map((s) => [s.state, s.leads, s.calls, s.followUpsCompleted]),
        { emptyMessage: 'No Institution State data recorded for this date.' },
      );

      // 7. Other Recorded CRM Activities
      drawSectionHeading(doc, '7. Other Recorded CRM Activities');
      drawTable(
        doc,
        [
          { label: 'Time', width: 56 },
          { label: 'Type', width: 70 },
          { label: 'Employee', width: 95 },
          { label: 'Reference', width: 82 },
          { label: 'Title / Detail', width: 212 },
        ],
        otherActivities.slice(0, 60).map((o) => [
          o.timeIst.replace(' IST', ''),
          o.type.replace(/_/g, ' '),
          o.employeeName,
          o.reference,
          `${o.title} — ${o.detail}`,
        ]),
        {
          emptyMessage: 'No sheet uploads, imports, campaigns, or allocation events recorded on this date.',
          fontSize: 6.3,
        },
      );

      // 8. Collection & PDF Generation Status
      drawSectionHeading(doc, '8. Collection & PDF Generation Status');
      drawTable(
        doc,
        [
          { label: 'Parameter', width: 185 },
          { label: 'Value', width: 330 },
        ],
        [
          ['Run ID', runId],
          ['Report Date (IST)', reportDate],
          ['Trigger Mode', `${runMeta.triggerMode} (Attempt #${runMeta.attemptCount})`],
          ['Collection Started', formatIstDateTime(runMeta.collectionStartedAt)],
          ['Collection Completed', formatIstDateTime(runMeta.collectionCompletedAt)],
          ['Total CRM Records Collected', orgTotals.totalRecordsCollected],
          ['Individual Employee PDFs Generated', runMeta.individualPdfsCount],
          ['Consolidated Report Status', 'Completed & Stored Centrally (Protected Access)'],
          ['Storage Organisation', `${yyyy} / ${mm} / ${dd} / consolidated / ${filename}`],
        ],
      );

      finalizeFooters(doc, reportCode, reportDate);
    });

    const storedAt = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      await tx.dailyReportFile.updateMany({
        where: {
          reportDate,
          reportType: 'consolidated',
          employeeUserId: null,
          id: { not: fileRecord.id },
          isLatest: true,
        },
        data: { isLatest: false },
      });
      return tx.dailyReportFile.update({
        where: { id: fileRecord.id },
        data: {
          isLatest: true,
          fileSizeBytes,
          sha256,
          status: 'completed',
          storedAt,
          errorMessage: '',
        },
      });
    });

    await auditService.log({
      event: 'daily_pdf_generated',
      module: 'daily_reports',
      recordId: updated.id,
      actorUserId: actor?.id || null,
      actorEmail: actor?.email || '',
      details: { reportCode, reportDate, reportType: 'consolidated', version, fileSizeBytes },
      ipAddress: actor?.ipAddress || '',
    });

    return updated;
  } catch (err) {
    const msg = (err as Error)?.message || 'Failed to generate consolidated PDF';
    await prisma.dailyReportFile.update({
      where: { id: fileRecord.id },
      data: { status: 'failed', errorMessage: msg.slice(0, 500) },
    });
    await auditService.log({
      event: 'daily_pdf_failed',
      module: 'daily_reports',
      recordId: fileRecord.id,
      actorUserId: actor?.id || null,
      reason: msg.slice(0, 400),
      details: { reportDate, reportType: 'consolidated' },
      ipAddress: actor?.ipAddress || '',
    });
    throw err;
  }
}

async function emitSafeNotification(input: {
  dedupeKey: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  referenceId: string;
}): Promise<boolean> {
  try {
    await prisma.appNotification.create({
      data: {
        dedupeKey: input.dedupeKey,
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        linkPage: 'dashboard',
        referenceId: input.referenceId,
      },
    });
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2002') {
      // Deduplicated — already sent
      return true;
    }
    console.error('Daily report notification failed:', (err as Error).message);
    return false;
  }
}

/**
 * Full coordinated 5E + 5F pipeline:
 * 1) Collect employee daily work (IST)
 * 2) ONLY if collection succeeded, generate individual PDFs + consolidated PDF
 * 3) Store centrally & emit deduplicated notifications
 */
export async function runDailyPipeline(params: {
  reportDate: string;
  triggerMode: 'scheduled' | 'manual' | 'retry';
  actor?: ActorRef;
  existingRunId?: string;
}): Promise<{
  run: Record<string, unknown>;
  individualFilesCount: number;
  consolidatedFileId: string | null;
  failedFilesCount: number;
}> {
  const { reportDate, triggerMode, actor, existingRunId } = params;
  if (!isValidReportDate(reportDate)) {
    throw Object.assign(new Error(`Invalid report date "${reportDate}". Expected YYYY-MM-DD.`), { status: 400 });
  }

  if (runningDates.has(reportDate)) {
    throw Object.assign(new Error(`A daily report run for ${reportDate} is already in progress.`), { status: 409 });
  }

  runningDates.add(reportDate);
  try {
    // Step 1: Collect daily work
    const collected = await collectDailyWork({ reportDate, triggerMode, actor, existingRunId });
    const runId = collected.runId;

    // Step 2: Begin PDF generation
    await prisma.dailyReportRun.update({
      where: { id: runId },
      data: { status: 'pdf_started', pdfStartedAt: new Date() },
    });

    const summaries = await prisma.dailyEmployeeWorkSummary.findMany({
      where: { reportDate },
      orderBy: [{ employeeName: 'asc' }],
    });

    let individualSuccess = 0;
    let failedCount = 0;
    const errors: string[] = [];
    const generatedIndividualFiles: Array<{ id: string; employeeUserId: string | null; reportCode: string }> = [];

    for (const summary of summaries) {
      try {
        const file = await generateIndividualReportPdf({ summary, runId, actor });
        individualSuccess += 1;
        generatedIndividualFiles.push({
          id: file.id,
          employeeUserId: file.employeeUserId,
          reportCode: file.reportCode,
        });
      } catch (err) {
        failedCount += 1;
        errors.push(`Individual (${summary.employeeName}): ${(err as Error).message}`);
      }
    }

    // Generate consolidated organisation PDF
    const currentRun = await prisma.dailyReportRun.findUnique({ where: { id: runId } });
    let consolidatedFile: { id: string; reportCode: string } | null = null;
    let consolidatedStatus = 'completed';
    try {
      const cf = await generateConsolidatedReportPdf({
        reportDate,
        runId,
        orgTotals: collected.orgTotals,
        summaries,
        leadStateBreakdown: collected.leadStateBreakdown,
        institutionStateBreakdown: collected.institutionStateBreakdown,
        otherActivities: collected.otherActivities,
        runMeta: {
          triggerMode,
          attemptCount: currentRun?.attemptCount || 1,
          collectionStartedAt: currentRun?.collectionStartedAt || null,
          collectionCompletedAt: currentRun?.collectionCompletedAt || null,
          individualPdfsCount: individualSuccess,
        },
        actor,
      });
      consolidatedFile = { id: cf.id, reportCode: cf.reportCode };
    } catch (err) {
      failedCount += 1;
      consolidatedStatus = 'failed';
      errors.push(`Consolidated: ${(err as Error).message}`);
    }

    // Step 3: Update run status
    const finalStatus = failedCount > 0 ? 'pdf_failed' : 'storage_completed';
    const finishedAt = new Date();

    // Emit safe deduplicated notifications
    let notifSent = 0;
    let notifFailed = 0;
    try {
      const [admins, directors] = await Promise.all([
        prisma.user.findMany({ where: { role: 'super_admin', status: 'active' }, select: { id: true } }),
        prisma.user.findMany({ where: { role: 'director', status: 'active' }, select: { id: true } }),
      ]);

      for (const file of generatedIndividualFiles) {
        if (!file.employeeUserId) continue;
        const ok = await emitSafeNotification({
          dedupeKey: `daily_pdf:${reportDate}:${file.employeeUserId}:individual`,
          userId: file.employeeUserId,
          type: 'daily_report_ready',
          title: `Daily Report Ready (${reportDate})`,
          body: `Your individual daily work PDF report (${file.reportCode}) is now available on your dashboard.`,
          referenceId: file.id,
        });
        if (ok) notifSent += 1;
        else notifFailed += 1;
      }

      if (consolidatedFile) {
        const recipients = [...admins, ...directors];
        for (const r of recipients) {
          const ok = await emitSafeNotification({
            dedupeKey: `daily_pdf:${reportDate}:${r.id}:consolidated`,
            userId: r.id,
            type: 'daily_report_ready',
            title: `Consolidated Daily Report Ready (${reportDate})`,
            body: `The organisation consolidated daily PDF report (${consolidatedFile.reportCode}) has been stored centrally.`,
            referenceId: consolidatedFile.id,
          });
          if (ok) notifSent += 1;
          else notifFailed += 1;
        }
      }

      if (failedCount > 0) {
        for (const adm of admins) {
          await emitSafeNotification({
            dedupeKey: `daily_pdf_fail:${reportDate}:${adm.id}:a${currentRun?.attemptCount || 1}`,
            userId: adm.id,
            type: 'daily_report_failed',
            title: `Daily Report Generation Issue (${reportDate})`,
            body: `${failedCount} PDF(s) failed to generate for ${reportDate}. Please review and retry from the dashboard.`,
            referenceId: runId,
          });
        }
      }
    } catch {
      notifFailed += 1;
    }

    const notificationStatus =
      notifFailed === 0 ? (notifSent > 0 ? 'sent' : 'skipped') : notifSent > 0 ? 'partial' : 'failed';

    const updatedRun = await prisma.dailyReportRun.update({
      where: { id: runId },
      data: {
        status: finalStatus,
        individualPdfsCount: individualSuccess,
        consolidatedPdfStatus: consolidatedStatus,
        pdfCompletedAt: finishedAt,
        storageCompletedAt: failedCount === 0 ? finishedAt : null,
        notificationStatus,
        errorMessage: errors.join(' | ').slice(0, 1000),
      },
    });

    return {
      run: updatedRun as unknown as Record<string, unknown>,
      individualFilesCount: individualSuccess,
      consolidatedFileId: consolidatedFile?.id || null,
      failedFilesCount: failedCount,
    };
  } catch (err) {
    // Collection failed — notify admins safely without generating invalid PDFs
    try {
      const admins = await prisma.user.findMany({
        where: { role: 'super_admin', status: 'active' },
        select: { id: true },
      });
      for (const adm of admins) {
        await emitSafeNotification({
          dedupeKey: `daily_col_fail:${reportDate}:${adm.id}:${Date.now()}`,
          userId: adm.id,
          type: 'daily_report_failed',
          title: `Daily Work Collection Failed (${reportDate})`,
          body: `Automatic work collection failed for ${reportDate}: ${(err as Error).message}. Reports were NOT generated to avoid incomplete data.`,
          referenceId: reportDate,
        });
      }
    } catch {
      // swallow notification error
    }
    throw err;
  } finally {
    runningDates.delete(reportDate);
  }
}

/**
 * Retry a failed individual or consolidated DailyReportFile without creating duplicates.
 */
export async function retrySingleReportFile(fileId: string, actor?: ActorRef) {
  const file = await prisma.dailyReportFile.findUnique({ where: { id: fileId } });
  if (!file) {
    throw Object.assign(new Error('Report file record not found.'), { status: 404 });
  }

  await auditService.log({
    event: 'daily_report_retry',
    module: 'daily_reports',
    recordId: file.id,
    actorUserId: actor?.id || null,
    actorEmail: actor?.email || '',
    details: { reportDate: file.reportDate, reportType: file.reportType, previousStatus: file.status },
    ipAddress: actor?.ipAddress || '',
  });

  if (file.reportType === 'individual' && file.employeeUserId) {
    const summary = await prisma.dailyEmployeeWorkSummary.findUnique({
      where: {
        reportDate_employeeUserId: {
          reportDate: file.reportDate,
          employeeUserId: file.employeeUserId,
        },
      },
    });
    if (!summary) {
      throw Object.assign(new Error('Daily summary missing for this employee. Retry the full day run instead.'), {
        status: 400,
      });
    }
    return generateIndividualReportPdf({ summary, runId: file.runId, actor });
  }

  // Consolidated retry
  const run = await prisma.dailyReportRun.findUnique({ where: { id: file.runId } });
  const summaries = await prisma.dailyEmployeeWorkSummary.findMany({
    where: { reportDate: file.reportDate },
    orderBy: { employeeName: 'asc' },
  });
  const orgTotals = safeJsonParse<OrgDailyTotals>(run?.orgTotalsJson, {
    totalEmployeesScanned: 0,
    employeesWithWork: 0,
    totalLeadsHandled: 0,
    newLeadsAdded: 0,
    leadsUpdated: 0,
    leadsAssigned: 0,
    callsAttempted: 0,
    callsConnected: 0,
    callsNotConnected: 0,
    callsMissingOutcome: 0,
    followUpsCompleted: 0,
    followUpsPending: 0,
    meetingsCount: 0,
    visitsCount: 0,
    sheetsUploadedCount: 0,
    campaignsUpdatedCount: 0,
    otherActivitiesCount: 0,
    totalActivitiesCount: 0,
    totalRecordsCollected: 0,
  });

  const result = await generateConsolidatedReportPdf({
    reportDate: file.reportDate,
    runId: file.runId,
    orgTotals,
    summaries,
    leadStateBreakdown: safeJsonParse<StateBreakdownItem[]>(run?.leadStateJson, []),
    institutionStateBreakdown: safeJsonParse<StateBreakdownItem[]>(run?.institutionStateJson, []),
    otherActivities: safeJsonParse<OtherActivityItem[]>(run?.otherActivitiesJson, []),
    runMeta: {
      triggerMode: 'retry',
      attemptCount: (run?.attemptCount || 1) + 1,
      collectionStartedAt: run?.collectionStartedAt || null,
      collectionCompletedAt: run?.collectionCompletedAt || null,
      individualPdfsCount: run?.individualPdfsCount || 0,
    },
    actor,
  });

  if (run) {
    await prisma.dailyReportRun.update({
      where: { id: run.id },
      data: {
        consolidatedPdfStatus: 'completed',
        status: 'storage_completed',
        storageCompletedAt: new Date(),
        errorMessage: '',
      },
    });
  }
  return result;
}

export async function getSchedulerStatus() {
  const info = nextMidnightIstInfo();
  const latestRun = await prisma.dailyReportRun.findFirst({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      reportDate: true,
      status: true,
      triggerMode: true,
      attemptCount: true,
      employeesWithWork: true,
      totalRecordsCollected: true,
      individualPdfsCount: true,
      consolidatedPdfStatus: true,
      notificationStatus: true,
      errorMessage: true,
      collectionCompletedAt: true,
      pdfCompletedAt: true,
      storageCompletedAt: true,
      createdAt: true,
    },
  });

  return {
    timezone: REPORT_TIMEZONE,
    scheduleLabel: 'Daily at 12:00 AM IST (Asia/Kolkata)',
    nextRunIso: nextScheduledRunIso || info.nextRunIso,
    nextRunIst: nextScheduledRunIst || info.nextRunIst,
    currentlyRunningDates: Array.from(runningDates),
    lastSchedulerCheckAt,
    latestRun: latestRun
      ? {
          ...latestRun,
          collectionCompletedAt: latestRun.collectionCompletedAt?.toISOString() || null,
          pdfCompletedAt: latestRun.pdfCompletedAt?.toISOString() || null,
          storageCompletedAt: latestRun.storageCompletedAt?.toISOString() || null,
          createdAt: latestRun.createdAt.toISOString(),
        }
      : null,
  };
}

function scheduleNextMidnightTick() {
  if (schedulerTimer) {
    clearTimeout(schedulerTimer);
    schedulerTimer = null;
  }
  const { delayMs, nextRunIso, nextRunIst } = nextMidnightIstInfo();
  nextScheduledRunIso = nextRunIso;
  nextScheduledRunIst = nextRunIst;

  // Guard against 32-bit Node setTimeout overflow (max ~24.8 days; ours is <=24h)
  schedulerTimer = setTimeout(async () => {
    const targetDate = getPreviousIstDate(new Date());
    lastSchedulerCheckAt = new Date().toISOString();
    try {
      console.log(`[DailyReportScheduler] Starting scheduled 12:00 AM IST run for ${targetDate}...`);
      await runDailyPipeline({ reportDate: targetDate, triggerMode: 'scheduled' });
      console.log(`[DailyReportScheduler] Completed scheduled run for ${targetDate}.`);
    } catch (err) {
      console.error(`[DailyReportScheduler] Scheduled run failed for ${targetDate}:`, (err as Error).message);
    } finally {
      scheduleNextMidnightTick();
    }
  }, delayMs);

  // Do not keep Node process alive on shutdown
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

/**
 * Starts the automatic 12:00 AM Asia/Kolkata scheduler and runs a safe catch-up
 * check for yesterday's report if missing.
 */
export function startDailyReportScheduler() {
  ensureDir(STORAGE_ROOT);
  scheduleNextMidnightTick();

  // Safe non-blocking catch-up check after server startup
  const catchUpTimer = setTimeout(async () => {
    try {
      const yesterdayIst = getPreviousIstDate(new Date());
      lastSchedulerCheckAt = new Date().toISOString();
      const existingConsolidated = await prisma.dailyReportFile.findFirst({
        where: {
          reportDate: yesterdayIst,
          reportType: 'consolidated',
          status: 'completed',
          isLatest: true,
        },
        select: { id: true },
      });
      if (!existingConsolidated && !runningDates.has(yesterdayIst)) {
        // Only run catch-up if no run already failed recently requiring manual inspection
        const existingRun = await prisma.dailyReportRun.findFirst({
          where: { reportDate: yesterdayIst },
          orderBy: { createdAt: 'desc' },
          select: { id: true, status: true },
        });
        if (!existingRun) {
          console.log(`[DailyReportScheduler] Startup catch-up for missing report ${yesterdayIst}...`);
          await runDailyPipeline({ reportDate: yesterdayIst, triggerMode: 'scheduled' });
        }
      }
    } catch (err) {
      console.error('[DailyReportScheduler] Startup catch-up check failed:', (err as Error).message);
    }
  }, 8000);

  if (typeof catchUpTimer.unref === 'function') {
    catchUpTimer.unref();
  }
}
