import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { DEFAULT_CONFIG } from '../../prisma/seed.ts';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.ts';
import { todayInTimezone, normalizeNameKey as normalizeInstitutionKey } from '../lib/businessRules.ts';
import { formatPhoneDisplay, looksLikeEmail, normalizeEmailValue, normalizePhoneKey } from '../lib/phone.ts';
import { auditService } from './auditService.ts';
import type { PublicUserDTO } from './authService.ts';
import { settingsService } from './settingsService.ts';
import { compareCentralLeadIdAsc, parseCustomFieldsJson } from '../repositories/leadRepository.ts';
import { allocationService } from './allocationService.ts';
import {
  normalizeFieldKey,
  templateService,
  type TemplateFieldConfig,
} from './templateService.ts';
import { columnConfigService } from './columnConfigService.ts';
import {
  analyzeColumnsHybrid,
  normalizeHeader,
  recordApprovedMappings,
  type DetectedColumnAnalysis,
} from './aiColumnMappingService.ts';
import {
  analyzeWorkbookAllWorksheets,
  computeWorkbookSummary,
  confirmMultiWorksheetImport,
  reprocessSingleWorksheet,
  serializeWorksheetDTO,
  syncBatchAggregatesFromWorksheets,
  type WorkbookSummaryDTO,
  type WorksheetDTO,
} from './importWorksheetService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOAD_DIR = path.resolve(__dirname, '../../storage/uploads');

export const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xlsm', '.xls', '.csv']);
export const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
const STAGING_CHUNK_SIZE = 500;
const CONFIRM_CHUNK_SIZE = 500;
const DUP_QUERY_CHUNK = 500;
const ELIGIBLE_LEADS_CAP = 500;

export const IMPORT_FIELD_DEFS = [
  { key: 'name', label: 'Name', required: false },
  { key: 'phone', label: 'Phone', required: false },
  { key: 'email', label: 'Email', required: false },
  { key: 'workEmail', label: 'Work Email', required: false },
  { key: 'institute', label: 'Institution', required: false },
  { key: 'institutionPhone', label: 'Institution Phone', required: false },
  { key: 'designation', label: 'Designation', required: false },
  { key: 'city', label: 'City / District', required: false },
  { key: 'state', label: 'Lead State', required: false },
  { key: 'institutionState', label: 'Institution State', required: false },
  { key: 'source', label: 'Source', required: false },
  { key: 'campaign', label: 'Campaign', required: false },
  { key: 'product', label: 'Product', required: false },
  { key: 'enquiryDate', label: 'Enquiry Date', required: false },
  { key: 'value', label: 'Estimated Value', required: false },
  { key: 'notes', label: 'Notes / Remarks', required: false },
] as const;

export type ImportFieldKey = (typeof IMPORT_FIELD_DEFS)[number]['key'];
const VALID_FIELD_KEYS = new Set<string>(IMPORT_FIELD_DEFS.map((d) => d.key));
const VALID_EXTENSIONS_LIST = ['.xlsx', '.xlsm', '.xls', '.csv'];

export interface CleaningOperation {
  rowNumber: number;
  column: string;
  field: string;
  rawValue: string;
  cleanedValue: string;
  rule: string;
}

export interface RowConflict {
  field: string;
  existingValue: string;
  importedValue: string;
}

export interface PreviewRow {
  rowNumber: number;
  classification: 'new' | 'existing_match' | 'possible_duplicate' | 'in_file_duplicate' | 'invalid';
  valid: boolean;
  errors: string[];
  warnings: string[];
  matchedLeadId: string | null;
  matchedLeadToken: string | null;
  matchedLeadName: string | null;
  matchedLeadOwner: string | null;
  matchedSheets: string[];
  matchReason: string;
  conflicts: RowConflict[];
  duplicateOfRow: number | null;
  cleaned: boolean;
  data: {
    name: string;
    phone: string;
    rawPhone: string;
    institutionPhone: string;
    email: string;
    workEmail: string;
    institute: string;
    designation: string;
    city: string;
    state: string;
    institutionState: string;
    source: string;
    campaign: string;
    product: string;
    enquiryDate: string;
    value: string;
    notes: string;
  };
  extraFields: Record<string, string>;
}

export interface DetectedColumnDTO {
  index: number;
  header: string;
  sample: string;
  samples?: string[];
  dataType?: string;
  mappedTo: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none' | 'unmapped';
  confidenceScore?: number;
  source?: string;
  status?: string;
  reason?: string;
  conflictWith?: string[];
  warning?: string;
}

export interface ImportBatchDTO {
  id: string;
  batchCode: string;
  sheetId: string;
  sheetCode: string;
  sheetName: string;
  productId: string | null;
  productName: string;
  templateId: string | null;
  templateVersionId: string | null;
  templateName: string;
  templateVersion: string;
  originalFilename: string;
  fileMimeType: string;
  fileSizeBytes: number;
  headerRowIndex: number;
  sheetTabName: string;
  status: string;
  progressStage: string;
  processedRows: number;
  remainingRows: number;
  aiStatus: string;
  aiMessage: string;
  cancelRequested: boolean;
  jobStartedAt: string | null;
  jobFinishedAt: string | null;
  uploadedById: string;
  uploadedByName: string;
  uploadedByRole: string;
  confirmedById: string | null;
  confirmedByName: string;
  confirmedAt: string | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  errorMessage: string;
  detectedColumns: DetectedColumnDTO[];
  columnMapping: Record<string, number | undefined>;
  unknownColumns: string[];
  cleaningConfig: string[];
  cleaningSummary: CleaningOperation[];
  warnings: string[];
  previewRows: PreviewRow[];
  previewRowsTotal: number;
  confirmResult: Record<string, unknown>;
  eligibleLeads: Array<{
    id: string;
    token: string;
    name: string;
    phone: string;
    email: string;
    institute: string;
    owner: string;
    status: string;
    approvalStatus: string;
    product: string;
  }>;
  eligibleLeadsTotal: number;
  allocations: Array<{
    id: string;
    leadId: string;
    leadToken: string;
    leadName: string;
    assignedToId: string | null;
    assignedToName: string;
    assignedToRole: string;
    assignedByName: string;
    assignedByRole: string;
    previousOwner: string;
    allocationMode: string;
    status: string;
    note: string;
    assignedAt: string;
  }>;
  worksheets?: WorksheetDTO[];
  worksheetSummary?: WorkbookSummaryDTO;
  createdAt: string;
  updatedAt: string;
}

export function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

export function resolveSafeUploadPath(storageRef: string): string {
  ensureUploadDir();
  const safeName = path.basename(String(storageRef || ''));
  if (!safeName || safeName === '.' || safeName === '..') {
    throw Object.assign(new Error('Invalid file reference.'), { status: 400 });
  }
  const resolved = path.resolve(UPLOAD_DIR, safeName);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    throw Object.assign(new Error('Access denied for file path.'), { status: 403 });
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

function normalizeNameKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(dr|prof|mr|mrs|ms)\.?\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateStr(v: unknown): string {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 30000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 864e5));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (dmy) {
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yr}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  }
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return '';
}

function cleanValueWithRules(
  raw: string,
  rules: string[],
): { value: string; matchedRule: string | null; warning: string | null } {
  const trimmed = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return { value: '', matchedRule: null, warning: null };

  for (const rule of rules) {
    const cleanRule = rule.trim().toLowerCase();
    if (!cleanRule || !cleanRule.endsWith(':')) continue;
    const re = new RegExp(`^${escapeRegex(cleanRule)}\\s*`, 'i');
    if (re.test(trimmed)) {
      const stripped = trimmed.replace(re, '').trim();
      if (!stripped) {
        return {
          value: trimmed,
          matchedRule: null,
          warning: `Prefix "${cleanRule}" detected with no remaining value.`,
        };
      }
      return { value: stripped, matchedRule: cleanRule, warning: null };
    }
  }
  return { value: trimmed, matchedRule: null, warning: null };
}

function tokenNumber(t: string | null | undefined): number {
  const m = String(t || '').match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function formatToken(n: number): string {
  return `${DEFAULT_CONFIG.tokenPrefix}${String(n).padStart(5, '0')}`;
}

async function generateNextSheetCode(): Promise<string> {
  const rows = await prisma.sheet.findMany({ select: { sheetCode: true } });
  let max = 0;
  for (const r of rows) {
    const m = String(r.sheetCode || '').match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `SH-${String(max + 1).padStart(4, '0')}`;
}

async function generateNextBatchCode(): Promise<string> {
  const rows = await prisma.importBatch.findMany({ select: { batchCode: true } });
  let max = 0;
  for (const r of rows) {
    const m = String(r.batchCode || '').match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `IMP-${String(max + 1).padStart(4, '0')}`;
}

/**
 * RFC-4180 compliant streaming CSV line parser supporting quoted commas,
 * escaped quotes (""), BOM, CRLF/LF, and multi-line quoted cells.
 */
async function* streamCsvRows(filePath: string): AsyncGenerator<string[]> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 128 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let inQuotes = false;
  let currentField = '';
  let currentRow: string[] = [];
  let isFirstLine = true;

  for await (let line of rl) {
    if (isFirstLine) {
      line = line.replace(/^\uFEFF/, '');
      isFirstLine = false;
    }
    if (inQuotes) {
      currentField += '\n';
    }
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            currentField += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          currentField += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          currentRow.push(currentField);
          currentField = '';
        } else {
          currentField += ch;
        }
      }
    }
    if (!inQuotes) {
      currentRow.push(currentField);
      yield currentRow;
      currentRow = [];
      currentField = '';
    }
  }
  if (currentRow.length > 0 || currentField !== '') {
    currentRow.push(currentField);
    yield currentRow;
  }
}

async function readSpreadsheetRows(
  filePath: string,
  ext: string,
  headerRowOverride?: number,
  tabName?: string,
): Promise<{
  rawHeaderCandidateRows: unknown[][];
  headerIdx: number;
  sheetTabName: string;
  iterateDataRows: () => AsyncGenerator<unknown[]>;
}> {
  if (ext === '.csv') {
    const firstRows: string[][] = [];
    let count = 0;
    for await (const row of streamCsvRows(filePath)) {
      firstRows.push(row);
      count++;
      if (count >= 40) break;
    }
    const headerIdx =
      headerRowOverride !== undefined && headerRowOverride >= 0 && headerRowOverride < Math.max(firstRows.length, 1)
        ? headerRowOverride
        : detectHeaderRow(firstRows);
    return {
      rawHeaderCandidateRows: firstRows,
      headerIdx,
      sheetTabName: 'CSV',
      async *iterateDataRows() {
        let idx = 0;
        for await (const row of streamCsvRows(filePath)) {
          if (idx > headerIdx) yield row;
          idx++;
        }
      },
    };
  }

  // Use fs.readFileSync + XLSX.read instead of XLSX.readFile because SheetJS ESM
  // namespace imports (`import * as XLSX from 'xlsx'`) do not expose `readFile` in Node ESM.
  const xlsxRead =
    (typeof XLSX.read === 'function' ? XLSX.read : undefined) ||
    (XLSX as unknown as { default?: { read?: typeof XLSX.read } }).default?.read;
  if (!xlsxRead) {
    throw new Error('Spreadsheet parser (XLSX.read) is unavailable in this runtime.');
  }
  const fileBuffer = fs.readFileSync(filePath);
  if (ext === '.xlsx' || ext === '.xlsm') {
    const isZip =
      fileBuffer.length >= 4 &&
      fileBuffer[0] === 0x50 &&
      fileBuffer[1] === 0x4b &&
      (fileBuffer[2] === 0x03 || fileBuffer[2] === 0x05 || fileBuffer[2] === 0x07);
    if (!isZip) {
      throw Object.assign(
        new Error(`The uploaded ${ext} file is not a valid Excel workbook (corrupt or renamed file).`),
        { status: 400 },
      );
    }
  } else if (ext === '.xls') {
    const isOleOrZip =
      fileBuffer.length >= 4 &&
      ((fileBuffer[0] === 0xd0 && fileBuffer[1] === 0xcf && fileBuffer[2] === 0x11 && fileBuffer[3] === 0xe0) ||
        (fileBuffer[0] === 0x50 && fileBuffer[1] === 0x4b));
    if (!isOleOrZip) {
      throw Object.assign(
        new Error('The uploaded .xls file is not a valid Excel workbook (corrupt or renamed file).'),
        { status: 400 },
      );
    }
  }
  let workbook: XLSX.WorkBook;
  try {
    workbook = xlsxRead(fileBuffer, {
      type: 'buffer',
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      dense: true,
    });
  } catch (parseErr) {
    throw Object.assign(
      new Error(`Could not read spreadsheet file (${(parseErr as Error).message || 'corrupt or unsupported workbook'}).`),
      { status: 400 },
    );
  }
  const sheetTabName =
    tabName && workbook.SheetNames.includes(tabName) ? tabName : workbook.SheetNames[0];
  if (!sheetTabName) {
    throw Object.assign(new Error('The uploaded file contains no readable worksheets.'), { status: 400 });
  }
  const worksheet = workbook.Sheets[sheetTabName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
    header: 1,
    defval: '',
    raw: true,
  });
  const firstRows = rawRows.slice(0, 40);
  const headerIdx =
    headerRowOverride !== undefined && headerRowOverride >= 0 && headerRowOverride < rawRows.length
      ? headerRowOverride
      : detectHeaderRow(firstRows);

  return {
    rawHeaderCandidateRows: firstRows,
    headerIdx,
    sheetTabName,
    async *iterateDataRows() {
      for (let i = headerIdx + 1; i < rawRows.length; i++) {
        yield rawRows[i] || [];
      }
    },
  };
}

function scoreHeaderRowCandidate(row: unknown[]): number {
  const knownHints = [
    'name', 'phone', 'mobile', 'tel', 'whatsapp', 'email', 'mail',
    'institute', 'institution', 'college', 'school', 'university', 'organization',
    'city', 'state', 'source', 'campaign', 'product', 'course', 'designation', 'date', 'remarks', 'notes',
  ];
  let score = 0;
  for (const cell of row || []) {
    if (typeof cell !== 'string') continue;
    const norm = normalizeHeader(cell);
    if (!norm) continue;
    if (knownHints.some((h) => norm === h || norm.includes(h))) score++;
  }
  return score;
}

function detectHeaderRow(rows: unknown[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  rows.slice(0, 20).forEach((r, idx) => {
    const score = scoreHeaderRowCandidate(r || []);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  return bestScore >= 2 ? bestIdx : 0;
}

function buildTemplateMappingByHeader(
  headers: string[],
  templateFields?: TemplateFieldConfig[],
): Record<string, string | null> | undefined {
  if (!templateFields || templateFields.length === 0) return undefined;
  const aliasToCore: Record<string, ImportFieldKey> = {
    phone_number: 'phone',
    mobile: 'phone',
    mobile_number: 'phone',
    whatsapp: 'phone',
    contact_number: 'phone',
    institution_phone: 'institutionPhone',
    office_phone: 'institutionPhone',
    full_name: 'name',
    lead_name: 'name',
    contact_name: 'name',
    institution_name: 'institute',
    institution: 'institute',
    college: 'institute',
    college_name: 'institute',
    institution_state: 'institutionState',
    lead_state: 'state',
    email_address: 'email',
    work_email: 'workEmail',
    official_email: 'workEmail',
    campaign_name: 'campaign',
    lead_source: 'source',
    enquiry_date: 'enquiryDate',
    remarks: 'notes',
    enquiry: 'notes',
    enquiry_details: 'notes',
  };
  const headerKeys = headers.map((h) => normalizeFieldKey(h));
  const map: Record<string, string | null> = {};
  const usedIdx = new Set<number>();
  const usedField = new Set<string>();

  for (const tf of templateFields.filter((f) => f.active !== false)) {
    const targetKey = VALID_FIELD_KEYS.has(tf.fieldKey)
      ? tf.fieldKey
      : aliasToCore[tf.fieldKey];
    if (!targetKey || usedField.has(targetKey)) continue;
    const candidateKeys = new Set([
      normalizeFieldKey(tf.fieldKey),
      normalizeFieldKey(tf.fieldName),
      normalizeFieldKey(tf.displayName),
    ]);
    const matchIdx = headerKeys.findIndex((hk, idx) => !usedIdx.has(idx) && candidateKeys.has(hk));
    if (matchIdx >= 0) {
      map[headers[matchIdx]] = targetKey;
      usedIdx.add(matchIdx);
      usedField.add(targetKey);
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

interface ExistingLeadMatchInfo {
  id: string;
  token: string | null;
  name: string;
  phone: string;
  phoneKey: string;
  email: string;
  workEmail: string;
  institute: string;
  city: string;
  owner: string;
  sheetNames: string[];
}

/**
 * Chunked indexed duplicate lookup against existing Lead rows.
 * NEVER loads the entire Lead table into memory.
 */
async function lookupExistingMatchesForChunk(
  rows: Array<{
    phoneKey: string;
    email: string;
    workEmail: string;
    name: string;
    institute: string;
  }>,
): Promise<{
  byPhone: Map<string, ExistingLeadMatchInfo>;
  byEmail: Map<string, ExistingLeadMatchInfo>;
  byNameInst: Map<string, ExistingLeadMatchInfo>;
}> {
  const byPhone = new Map<string, ExistingLeadMatchInfo>();
  const byEmail = new Map<string, ExistingLeadMatchInfo>();
  const byNameInst = new Map<string, ExistingLeadMatchInfo>();

  const phoneKeys = [...new Set(rows.map((r) => r.phoneKey).filter((k) => k.length >= 8))];
  const emails = [
    ...new Set(
      rows
        .flatMap((r) => [r.email, r.workEmail])
        .map((e) => normalizeEmailValue(e))
        .filter(Boolean),
    ),
  ];

  // Collect exact non-empty (name, institute) pairs to check possible_duplicate safely
  const pairTargets = new Set<string>();
  const instTargets = new Set<string>();
  for (const r of rows) {
    const nk = normalizeNameKey(r.name);
    const ik = normalizeNameKey(r.institute);
    // Require both name (>= 3 chars) and institute (>= 4 chars) to avoid matching generic names/institutions
    if (nk.length >= 3 && ik.length >= 4) {
      pairTargets.add(`${nk}::${ik}`);
      instTargets.add(r.institute.trim());
    }
  }

  const selectShape = {
    id: true,
    token: true,
    name: true,
    phone: true,
    phoneKey: true,
    email: true,
    workEmail: true,
    institute: true,
    city: true,
    owner: true,
    sheetReferences: {
      select: {
        sheetName: true,
        sheetRef: { select: { name: true } },
      },
      take: 10,
    },
  } as const;

  const indexLead = (l: {
    id: string;
    token: string | null;
    name: string;
    phone: string;
    phoneKey: string;
    email: string;
    workEmail: string;
    institute: string;
    city: string;
    owner: string;
    sheetReferences: Array<{ sheetName: string; sheetRef: { name: string } | null }>;
  }) => {
    const info: ExistingLeadMatchInfo = {
      id: l.id,
      token: l.token,
      name: l.name,
      phone: l.phone,
      phoneKey: l.phoneKey || normalizePhoneKey(l.phone),
      email: normalizeEmailValue(l.email),
      workEmail: normalizeEmailValue(l.workEmail),
      institute: l.institute,
      city: l.city,
      owner: l.owner,
      sheetNames: [...new Set(l.sheetReferences.map((sr) => sr.sheetRef?.name || sr.sheetName).filter(Boolean))],
    };
    if (info.phoneKey.length >= 8 && !byPhone.has(info.phoneKey)) byPhone.set(info.phoneKey, info);
    if (info.email && !byEmail.has(info.email)) byEmail.set(info.email, info);
    if (info.workEmail && !byEmail.has(info.workEmail)) byEmail.set(info.workEmail, info);
    const nk = normalizeNameKey(info.name);
    const ik = normalizeNameKey(info.institute);
    if (nk.length >= 3 && ik.length >= 4) {
      const pk = `${nk}::${ik}`;
      if (!byNameInst.has(pk)) byNameInst.set(pk, info);
    }
  };

  for (let i = 0; i < phoneKeys.length; i += DUP_QUERY_CHUNK) {
    const slice = phoneKeys.slice(i, i + DUP_QUERY_CHUNK);
    const hits = await prisma.lead.findMany({
      where: { phoneKey: { in: slice } },
      select: selectShape,
    });
    for (const h of hits) indexLead(h);
  }

  for (let i = 0; i < emails.length; i += DUP_QUERY_CHUNK) {
    const slice = emails.slice(i, i + DUP_QUERY_CHUNK);
    const hits = await prisma.lead.findMany({
      where: {
        OR: [{ email: { in: slice } }, { workEmail: { in: slice } }],
      },
      select: selectShape,
    });
    for (const h of hits) indexLead(h);
  }

  // Only query possible_duplicate candidates when chunk actually has (name, institute) pairs
  if (pairTargets.size > 0 && instTargets.size > 0) {
    const instArray = [...instTargets].slice(0, 400);
    for (let i = 0; i < instArray.length; i += 200) {
      const slice = instArray.slice(i, i + 200);
      const hits = await prisma.lead.findMany({
        where: { institute: { in: slice } },
        select: selectShape,
      });
      for (const h of hits) {
        const nk = normalizeNameKey(h.name);
        const ik = normalizeNameKey(h.institute);
        if (pairTargets.has(`${nk}::${ik}`)) {
          indexLead(h);
        }
      }
    }
  }

  return { byPhone, byEmail, byNameInst };
}

async function isCancelRequested(batchId: string): Promise<boolean> {
  const row = await prisma.importBatch.findUnique({
    where: { id: batchId },
    select: { cancelRequested: true },
  });
  return Boolean(row?.cancelRequested);
}

/**
 * Processes an import batch in the background (streaming CSV / chunked XLSX, hybrid AI mapping,
 * indexed duplicate detection, staged ImportBatchRow persistence with live progress updates).
 */
async function runBatchAnalysisPipeline(params: {
  batchId: string;
  headerRowOverride?: number;
  mappingOverride?: Record<string, number | null | undefined>;
  actor: PublicUserDTO;
  ipAddress?: string;
  useAi?: boolean;
}) {
  const { batchId, headerRowOverride, mappingOverride, actor, ipAddress = '', useAi = true } = params;
  const startedAt = new Date();

  try {
    const batch = await prisma.importBatch.findUnique({
      where: { id: batchId },
      include: { product: true, sheet: true },
    });
    if (!batch) return;

    await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'processing',
        progressStage: 'analysing',
        cancelRequested: false,
        errorMessage: '',
        processedRows: 0,
        remainingRows: 0,
        jobStartedAt: startedAt,
        jobFinishedAt: null,
      },
    });

    const filePath = resolveSafeUploadPath(batch.fileStorageRef);
    if (!fs.existsSync(filePath)) {
      throw new Error('Uploaded file could not be found on server storage.');
    }
    const ext = path.extname(batch.originalFilename).toLowerCase();

    // Multi-worksheet engine handles .xlsx/.xlsm/.xls AND single-worksheet .csv uniformly
    if (mappingOverride) {
      const targetWs =
        (await prisma.importBatchWorksheet.findFirst({
          where: { batchId, contentKind: 'data' },
          orderBy: { sheetOrder: 'asc' },
        })) ||
        (await prisma.importBatchWorksheet.findFirst({
          where: { batchId },
          orderBy: { sheetOrder: 'asc' },
        }));
      if (targetWs) {
        await reprocessSingleWorksheet({
          batchId,
          worksheetId: targetWs.id,
          filePath,
          ext,
          headerRowOverride,
          mappingOverride,
          actor,
        });
        return;
      }
    } else {
      await analyzeWorkbookAllWorksheets({
        batchId,
        filePath,
        ext,
        headerRowOverride,
        actor,
        ipAddress,
      });
      return;
    }

    const settings = await settingsService.getSettings();
    const cleaningRules = settings.cleaningRules?.length
      ? settings.cleaningRules
      : ['p:', 'f:', 'tel:', 'mob:', 'ph:'];

    let templateFields: TemplateFieldConfig[] | undefined;
    if (batch.templateVersionId) {
      const ver = await prisma.sheetTemplateVersion.findUnique({ where: { id: batch.templateVersionId } });
      if (ver) {
        templateFields = safeJsonParse<TemplateFieldConfig[]>(ver.fieldsJson, []);
      }
    }

    const parsed = await readSpreadsheetRows(filePath, ext, headerRowOverride, batch.sheetTabName || undefined);
    const headerRow = (parsed.rawHeaderCandidateRows[parsed.headerIdx] || []) as unknown[];

    // Read up to 25 sample rows for column analysis & hybrid AI mapping
    const sampleRawRows: unknown[][] = [];
    for await (const r of parsed.iterateDataRows()) {
      const hasVal = r.some((c) => c !== null && c !== undefined && String(c).trim() !== '');
      if (!hasVal) continue;
      sampleRawRows.push(r);
      if (sampleRawRows.length >= 25) break;
    }

    const width = Math.max(
      headerRow.length,
      ...sampleRawRows.map((r) => (r || []).length),
      0,
    );
    const headers = Array.from({ length: width }, (_, idx) => {
      const val = String(headerRow[idx] ?? '').trim();
      return val || `Column ${idx + 1}`;
    });

    const sampleRowObjs: Array<Record<string, string>> = sampleRawRows.map((r) => {
      const obj: Record<string, string> = {};
      for (let c = 0; c < width; c++) {
        const cell = r[c];
        obj[headers[c]] = cell instanceof Date ? toDateStr(cell) : String(cell ?? '').trim();
      }
      return obj;
    });

    // Build manualMapping by header if user passed column index override
    let manualHeaderMapping: Record<string, string | null> | undefined;
    if (mappingOverride) {
      manualHeaderMapping = {};
      for (const h of headers) manualHeaderMapping[h] = null;
      for (const def of IMPORT_FIELD_DEFS) {
        const idx = mappingOverride[def.key];
        if (typeof idx === 'number' && idx >= 0 && idx < width) {
          manualHeaderMapping[headers[idx]] = def.key;
        }
      }
    }

    const templateMapping = buildTemplateMappingByHeader(headers, templateFields);

    const hybrid = await analyzeColumnsHybrid({
      headers,
      sampleRows: sampleRowObjs,
      manualMapping: manualHeaderMapping,
      templateMapping,
      useAi: useAi && !mappingOverride,
    });

    // Convert header mapping back to fieldKey -> colIndex (keeping legacy API shape)
    const columnMapping: Record<string, number | undefined> = {};
    const mappedColSet = new Set<number>();
    for (const col of hybrid.detectedColumns) {
      if (col.suggestedField && VALID_FIELD_KEYS.has(col.suggestedField)) {
        if (columnMapping[col.suggestedField] === undefined) {
          columnMapping[col.suggestedField] = col.index;
          mappedColSet.add(col.index);
        }
      }
    }
    if (mappingOverride) {
      for (const def of IMPORT_FIELD_DEFS) {
        if (def.key in mappingOverride) {
          const v = mappingOverride[def.key];
          if (typeof v === 'number' && v >= 0 && v < width) {
            columnMapping[def.key] = v;
            mappedColSet.add(v);
          } else {
            delete columnMapping[def.key];
          }
        }
      }
    }

    const detectedColumns: DetectedColumnDTO[] = hybrid.detectedColumns.map((c: DetectedColumnAnalysis) => ({
      index: c.index,
      header: c.header,
      sample: c.samples[0] || '',
      samples: c.samples,
      dataType: c.dataType,
      mappedTo: c.suggestedField,
      confidence: c.confidence,
      confidenceScore: c.confidenceScore,
      source: c.source,
      status: c.status,
      reason: c.reason,
      ...(c.conflictWith?.length ? { conflictWith: c.conflictWith } : {}),
      ...(c.warning ? { warning: c.warning } : {}),
    }));

    const unknownColumns = headers.filter((_, idx) => !mappedColSet.has(idx));
    const fileWarnings: string[] = [];

    if (hybrid.conflicts.length > 0) {
      for (const cf of hybrid.conflicts) {
        fileWarnings.push(`Mapping conflict for "${cf.field}": ${cf.headers.join(', ')} — please map only one column.`);
      }
    }
    if (columnMapping.phone === undefined && columnMapping.email === undefined && columnMapping.workEmail === undefined) {
      fileWarnings.push('Neither Phone nor Email column was detected. Please verify column mappings before confirming.');
    }
    if (unknownColumns.length > 0) {
      fileWarnings.push(
        `${unknownColumns.length} unmapped column(s) preserved as custom fields: ${unknownColumns.slice(0, 6).join(', ')}${unknownColumns.length > 6 ? '…' : ''}.`,
      );
    }

    // Clear previous staged rows (for remap / retry)
    await prisma.importBatchRow.deleteMany({ where: { batchId } });

    await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        headerRowIndex: parsed.headerIdx,
        sheetTabName: parsed.sheetTabName,
        progressStage: 'duplicate_checking',
        aiStatus: hybrid.aiStatus,
        aiMessage: hybrid.aiMessage,
        aiMappingJson: JSON.stringify(hybrid.aiSuggestions),
        detectedColumnsJson: JSON.stringify(detectedColumns),
        columnMappingJson: JSON.stringify(columnMapping),
        unknownColumnsJson: JSON.stringify(unknownColumns),
        cleaningConfigJson: JSON.stringify(cleaningRules),
        warningsJson: JSON.stringify(fileWarnings),
      },
    });

    // Save/learn manual mappings when user explicitly saves mapping
    if (manualHeaderMapping) {
      await recordApprovedMappings(manualHeaderMapping, actor.id);
    }

    // Stage all rows in 500-row chunks with indexed duplicate checking
    const seenPhoneInFile = new Map<string, number>();
    const seenEmailInFile = new Map<string, number>();
    const cleaningSummary: CleaningOperation[] = [];
    const headerKeys = headers.map((h) => normalizeFieldKey(h));
    const productName = batch.product?.name || '';

    let totalRows = 0;
    let validRows = 0;
    let invalidRows = 0;
    let newCount = 0;
    let existingCount = 0;
    let possibleDupCount = 0;
    let inFileDupCount = 0;
    let cleanedCellsCount = 0;
    let rawIdx = 0;
    let cancelled = false;

    type ParsedChunkRow = {
      rowNumber: number;
      errors: string[];
      warnings: string[];
      cleaned: boolean;
      phoneKey: string;
      email: string;
      workEmail: string;
      data: PreviewRow['data'];
      extraFields: Record<string, string>;
    };

    const flushChunk = async (chunk: ParsedChunkRow[]) => {
      if (chunk.length === 0) return;
      if (await isCancelRequested(batchId)) {
        cancelled = true;
        return;
      }

      const dupLookup = await lookupExistingMatchesForChunk(
        chunk.map((c) => ({
          phoneKey: c.phoneKey,
          email: c.email,
          workEmail: c.workEmail,
          name: c.data.name,
          institute: c.data.institute,
        })),
      );

      const stagedBatch: Array<{
        batchId: string;
        rowNumber: number;
        classification: string;
        valid: boolean;
        cleaned: boolean;
        phoneKey: string;
        emailKey: string;
        matchedLeadId: string | null;
        duplicateOfRow: number | null;
        rowJson: string;
      }> = [];

      for (const item of chunk) {
        let classification: PreviewRow['classification'] = 'new';
        let matchedLead: ExistingLeadMatchInfo | null = null;
        let matchReason = '';
        let duplicateOfRow: number | null = null;
        const conflicts: RowConflict[] = [];

        if (item.errors.length > 0) {
          classification = 'invalid';
          invalidRows++;
        } else {
          validRows++;
          const inFilePhoneHit = item.phoneKey.length >= 8 ? seenPhoneInFile.get(item.phoneKey) : undefined;
          const inFileEmailHit =
            (item.email && seenEmailInFile.get(item.email)) ||
            (item.workEmail && seenEmailInFile.get(item.workEmail)) ||
            undefined;

          if (inFilePhoneHit || inFileEmailHit) {
            classification = 'in_file_duplicate';
            duplicateOfRow = inFilePhoneHit || inFileEmailHit || null;
            matchReason = inFilePhoneHit
              ? `Duplicate phone inside file (matches row ${inFilePhoneHit})`
              : `Duplicate email inside file (matches row ${inFileEmailHit})`;
            inFileDupCount++;
          } else {
            if (item.phoneKey.length >= 8) seenPhoneInFile.set(item.phoneKey, item.rowNumber);
            if (item.email) seenEmailInFile.set(item.email, item.rowNumber);
            if (item.workEmail) seenEmailInFile.set(item.workEmail, item.rowNumber);

            const phoneMatch = item.phoneKey.length >= 8 ? dupLookup.byPhone.get(item.phoneKey) : undefined;
            const emailMatch =
              (item.email && dupLookup.byEmail.get(item.email)) ||
              (item.workEmail && dupLookup.byEmail.get(item.workEmail)) ||
              undefined;
            const nk = normalizeNameKey(item.data.name);
            const ik = normalizeNameKey(item.data.institute);
            const nameInstMatch =
              nk.length >= 3 && ik.length >= 4 ? dupLookup.byNameInst.get(`${nk}::${ik}`) : undefined;

            if (phoneMatch || emailMatch) {
              matchedLead = phoneMatch || emailMatch || null;
              matchReason =
                phoneMatch && emailMatch
                  ? 'Matched existing central lead by phone & email'
                  : phoneMatch
                    ? 'Matched existing central lead by phone'
                    : 'Matched existing central lead by email';

              if (matchedLead) {
                const pairs: Array<[string, string, string]> = [
                  ['Name', matchedLead.name, item.data.name],
                  ['Institution', matchedLead.institute, item.data.institute],
                  ['City', matchedLead.city, item.data.city],
                  ['Email', matchedLead.email, item.email],
                  ['Phone', matchedLead.phone, item.data.phone],
                ];
                for (const [label, oldVal, newVal] of pairs) {
                  if (oldVal && newVal && oldVal.trim().toLowerCase() !== newVal.trim().toLowerCase()) {
                    conflicts.push({ field: label, existingValue: oldVal, importedValue: newVal });
                  }
                }
              }
              classification = 'existing_match';
              existingCount++;
              if (conflicts.length > 0) {
                item.warnings.push(
                  `${conflicts.length} field conflict(s) with existing lead ${matchedLead?.token || matchedLead?.id}. Existing values are preserved unless updated manually.`,
                );
              }
            } else if (nameInstMatch) {
              matchedLead = nameInstMatch;
              matchReason = 'Possible duplicate: exact name & institution with different contact info';
              classification = 'possible_duplicate';
              possibleDupCount++;
              item.warnings.push(
                `Possible duplicate of ${matchedLead.token || matchedLead.id} (${matchedLead.name}). Review before confirming.`,
              );
            } else {
              classification = 'new';
              newCount++;
            }
          }
        }

        const previewObj: PreviewRow = {
          rowNumber: item.rowNumber,
          classification,
          valid: item.errors.length === 0,
          errors: item.errors,
          warnings: item.warnings,
          matchedLeadId: matchedLead?.id || null,
          matchedLeadToken: matchedLead?.token || null,
          matchedLeadName: matchedLead?.name || null,
          matchedLeadOwner: matchedLead?.owner || null,
          matchedSheets: matchedLead?.sheetNames || [],
          matchReason,
          conflicts,
          duplicateOfRow,
          cleaned: item.cleaned,
          data: item.data,
          extraFields: item.extraFields,
        };

        stagedBatch.push({
          batchId,
          rowNumber: item.rowNumber,
          classification,
          valid: previewObj.valid,
          cleaned: previewObj.cleaned,
          phoneKey: item.phoneKey,
          emailKey: item.email || item.workEmail || '',
          matchedLeadId: previewObj.matchedLeadId,
          duplicateOfRow,
          rowJson: JSON.stringify(previewObj),
        });
      }

      await prisma.importBatchRow.createMany({ data: stagedBatch });
      totalRows += chunk.length;

      // Update live progress counters after each chunk
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          totalRows,
          processedRows: totalRows,
          validRows,
          invalidRows,
          newCount,
          existingCount,
          possibleDupCount,
          inFileDupCount,
          cleanedCellsCount,
        },
      });
    };

    let chunk: ParsedChunkRow[] = [];
    for await (const rawRow of parsed.iterateDataRows()) {
      const currentIdx = rawIdx++;
      const hasAnyValue = (rawRow || []).some((c) => c !== null && c !== undefined && String(c).trim() !== '');
      if (!hasAnyValue) continue;

      const rowNumber = parsed.headerIdx + 2 + currentIdx;
      const errors: string[] = [];
      const warnings: string[] = [];
      let rowCleaned = false;

      const getCleanField = (fieldKey: ImportFieldKey): { raw: string; cleaned: string } => {
        const colIdx = columnMapping[fieldKey];
        if (colIdx === undefined) return { raw: '', cleaned: '' };
        const cell = rawRow[colIdx];
        if (cell instanceof Date) {
          const ds = toDateStr(cell);
          return { raw: ds, cleaned: ds };
        }
        const rawStr = String(cell ?? '').trim();
        if (!rawStr) return { raw: '', cleaned: '' };
        if (fieldKey === 'enquiryDate') {
          const ds = toDateStr(rawStr);
          if (!ds) warnings.push(`Unrecognized enquiry date "${rawStr}" — left blank.`);
          return { raw: rawStr, cleaned: ds };
        }
        const res = cleanValueWithRules(rawStr, cleaningRules);
        if (res.warning) warnings.push(`${headers[colIdx]}: ${res.warning}`);
        if (res.matchedRule && res.value !== rawStr) {
          cleanedCellsCount++;
          rowCleaned = true;
          if (cleaningSummary.length < 250) {
            cleaningSummary.push({
              rowNumber,
              column: headers[colIdx] || fieldKey,
              field: fieldKey,
              rawValue: rawStr,
              cleanedValue: res.value,
              rule: res.matchedRule,
            });
          }
        }
        return { raw: rawStr, cleaned: res.value };
      };

      const nameF = getCleanField('name');
      const phoneF = getCleanField('phone');
      const instPhoneF = getCleanField('institutionPhone');
      const emailF = getCleanField('email');
      const workEmailF = getCleanField('workEmail');
      const instituteF = getCleanField('institute');
      const designationF = getCleanField('designation');
      const cityF = getCleanField('city');
      const stateF = getCleanField('state');
      const instStateF = getCleanField('institutionState');
      const sourceF = getCleanField('source');
      const campaignF = getCleanField('campaign');
      const productF = getCleanField('product');
      const enquiryDateF = getCleanField('enquiryDate');
      const valueF = getCleanField('value');
      const notesF = getCleanField('notes');

      // Preserve unknown/unmapped columns as custom fields without losing data
      const extraFields: Record<string, string> = {};
      for (let c = 0; c < width; c++) {
        if (mappedColSet.has(c)) continue;
        const cellVal = rawRow[c];
        if (cellVal === undefined || cellVal === null || String(cellVal).trim() === '') continue;
        const rawVal = cellVal instanceof Date ? toDateStr(cellVal) : String(cellVal).trim();
        const cleanedExtra = cleanValueWithRules(rawVal, cleaningRules);
        if (cleanedExtra.matchedRule && cleanedExtra.value !== rawVal) {
          cleanedCellsCount++;
          rowCleaned = true;
          if (cleaningSummary.length < 250) {
            cleaningSummary.push({
              rowNumber,
              column: headers[c],
              field: 'extra',
              rawValue: rawVal,
              cleanedValue: cleanedExtra.value,
              rule: cleanedExtra.matchedRule,
            });
          }
        }
        extraFields[headers[c]] = cleanedExtra.value;
      }

      // Normalize & validate phone without discarding country codes or accepting emails
      const pk = normalizePhoneKey(phoneF.cleaned);
      let formattedPhone = '';
      if (phoneF.cleaned) {
        if (looksLikeEmail(phoneF.cleaned) || /[a-z@]/i.test(phoneF.cleaned.replace(/^(?:p|ph|phone|tel|mob|mobile|whatsapp|wa|f|fax):\s*/i, ''))) {
          errors.push(`Invalid phone number "${phoneF.cleaned}".`);
        } else if (pk.length < 8 || pk.length > 15) {
          errors.push(`Phone number "${phoneF.cleaned}" must contain 8–15 digits.`);
        } else {
          formattedPhone = formatPhoneDisplay(phoneF.cleaned);
        }
      }

      const formattedInstPhone = instPhoneF.cleaned ? formatPhoneDisplay(instPhoneF.cleaned) : '';
      const email = normalizeEmailValue(emailF.cleaned);
      if (email && !looksLikeEmail(email)) {
        errors.push(`Invalid email address "${emailF.cleaned}".`);
      }
      const workEmail = normalizeEmailValue(workEmailF.cleaned);
      if (workEmail && !looksLikeEmail(workEmail)) {
        errors.push(`Invalid work email address "${workEmailF.cleaned}".`);
      }

      if (!pk && !email && !workEmail) {
        errors.push('Missing both phone number and email address.');
      }

      // Template validation rules (when template selected)
      if (templateFields && templateFields.length > 0) {
        const coreValues: Record<string, string> = {
          name: nameF.cleaned,
          phone: phoneF.cleaned,
          institutionPhone: instPhoneF.cleaned,
          institution_phone: instPhoneF.cleaned,
          email: emailF.cleaned,
          workEmail: workEmailF.cleaned,
          work_email: workEmailF.cleaned,
          institute: instituteF.cleaned,
          institution_name: instituteF.cleaned,
          designation: designationF.cleaned,
          city: cityF.cleaned,
          state: stateF.cleaned,
          institutionState: instStateF.cleaned,
          institution_state: instStateF.cleaned,
          source: sourceF.cleaned,
          campaign: campaignF.cleaned,
          product: productF.cleaned || productName,
          enquiryDate: enquiryDateF.cleaned,
          enquiry_date: enquiryDateF.cleaned,
          value: valueF.cleaned,
          notes: notesF.cleaned,
          enquiry: notesF.cleaned,
        };
        for (const tf of templateFields.filter((f) => f.active !== false)) {
          const label = tf.displayName || tf.fieldName;
          let val = coreValues[tf.fieldKey];
          if (val === undefined) {
            const matchIdx = headerKeys.findIndex(
              (hk) =>
                hk === normalizeFieldKey(tf.fieldKey) ||
                hk === normalizeFieldKey(tf.fieldName) ||
                hk === normalizeFieldKey(tf.displayName),
            );
            val = matchIdx >= 0 ? String(rawRow[matchIdx] ?? '').trim() : '';
          }
          if (tf.required && !val) {
            errors.push(`Template required field "${label}" is empty.`);
            continue;
          }
          if (!val) continue;
          if (tf.validationRule === 'email' && !looksLikeEmail(normalizeEmailValue(val))) {
            errors.push(`Template field "${label}" must be a valid email address.`);
          } else if (tf.validationRule === 'phone' && normalizePhoneKey(val).length < 8) {
            errors.push(`Template field "${label}" must be a valid phone number.`);
          } else if (tf.validationRule === 'number' && !Number.isFinite(Number(val.replace(/[, ]+/g, '')))) {
            errors.push(`Template field "${label}" must be numeric.`);
          } else if (tf.validationRule === 'date' && !toDateStr(val)) {
            warnings.push(`Template field "${label}" has unrecognized date "${val}".`);
          } else if (tf.validationRule === 'url' && !/^https?:\/\//i.test(val)) {
            errors.push(`Template field "${label}" must start with http:// or https://.`);
          }
        }
      }

      // PART 7: Do NOT fabricate missing name from email prefix or '(no name)' — leave blank!
      // PART 7: Do NOT copy today into missing enquiryDate — leave blank!
      // PART 2: Do NOT copy Lead State into Institution State, or Work Email into Email!
      chunk.push({
        rowNumber,
        errors,
        warnings,
        cleaned: rowCleaned,
        phoneKey: pk,
        email,
        workEmail,
        data: {
          name: nameF.cleaned,
          phone: formattedPhone,
          rawPhone: phoneF.raw,
          institutionPhone: formattedInstPhone,
          email,
          workEmail,
          institute: instituteF.cleaned,
          designation: designationF.cleaned,
          city: cityF.cleaned,
          state: stateF.cleaned,
          institutionState: instStateF.cleaned,
          source: sourceF.cleaned,
          campaign: campaignF.cleaned,
          product: productName || productF.cleaned,
          enquiryDate: enquiryDateF.cleaned,
          value: valueF.cleaned,
          notes: notesF.cleaned,
        },
        extraFields,
      });

      if (chunk.length >= STAGING_CHUNK_SIZE) {
        await flushChunk(chunk);
        chunk = [];
        if (cancelled) break;
      }
    }

    if (!cancelled && chunk.length > 0) {
      await flushChunk(chunk);
    }

    if (cancelled) {
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'cancelled',
          progressStage: 'cancelled',
          errorMessage: 'Processing cancelled by user.',
          jobFinishedAt: new Date(),
        },
      });
      return;
    }

    const finalStage =
      totalRows === 0 || (totalRows > 0 && validRows === 0)
        ? 'validation_failed'
        : hybrid.hasUncertainMappings || hybrid.conflicts.length > 0
          ? 'mapping_required'
          : 'ready_for_confirmation';

    await prisma.$transaction(async (tx) => {
      await tx.sheet.update({
        where: { id: batch.sheetId },
        data: {
          totalRows,
          validRows,
          invalidRows,
          importStatus: 'awaiting_confirmation',
        },
      });
      await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'awaiting_confirmation',
          progressStage: finalStage,
          totalRows,
          processedRows: totalRows,
          remainingRows: 0,
          validRows,
          invalidRows,
          newCount,
          existingCount,
          possibleDupCount,
          inFileDupCount,
          cleanedCellsCount,
          cleaningSummaryJson: JSON.stringify(cleaningSummary),
          warningsJson: JSON.stringify(fileWarnings),
          previewRowsJson: '[]', // Stored paginated in ImportBatchRow
          errorMessage: '',
          jobFinishedAt: new Date(),
        },
      });
    });

    if (unknownColumns.length > 0) {
      try {
        await columnConfigService.detectAndRegisterUploadedFields({
          headers: unknownColumns,
          sheetId: batch.sheetId,
          sheetName: batch.sheet.name,
          actorId: actor.id,
        });
      } catch {
        // Non-blocking
      }
    }

    await auditService.log({
      event: mappingOverride ? 'import_mapping_updated' : 'import_preview_generated',
      module: 'imports',
      recordId: batchId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      newValue: {
        batchCode: batch.batchCode,
        totalRows,
        validRows,
        invalidRows,
        newCount,
        existingCount,
        possibleDupCount,
        inFileDupCount,
        aiStatus: hybrid.aiStatus,
      },
      ipAddress,
    });
  } catch (err) {
    const msg = (err as Error).message || 'Failed to process uploaded file.';
    const failedBatch = await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'import_failed',
        progressStage: 'failed',
        errorMessage: msg,
        jobFinishedAt: new Date(),
      },
    }).catch(() => null);
    if (failedBatch?.sheetId) {
      await prisma.sheet.update({
        where: { id: failedBatch.sheetId },
        data: { importStatus: 'import_failed' },
      }).catch(() => {});
    }
    await auditService.log({
      event: 'import_processing_failed',
      module: 'imports',
      recordId: batchId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      reason: msg,
      ipAddress,
    }).catch(() => {});
  }
}

/**
 * Bulk high-performance confirmation engine using chunked ImportBatchRow reads,
 * cached Campaign/Institution maps, and 500-row createMany inserts.
 * Safe for 50K+ records, cancellable, and idempotent on retry.
 */
async function runBatchConfirmationPipeline(params: {
  batchId: string;
  existingAction: 'merge_empty' | 'skip_existing';
  includePossibleDuplicates: boolean;
  idempotencyKey?: string;
  actor: PublicUserDTO;
  ipAddress?: string;
}) {
  const { batchId, existingAction, includePossibleDuplicates, idempotencyKey, actor, ipAddress = '' } = params;
  const startedAt = new Date();

  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { sheet: true, product: true },
  });
  if (!batch) return;

  const wsCount = await prisma.importBatchWorksheet.count({ where: { batchId } });
  if (wsCount > 0) {
    await confirmMultiWorksheetImport({
      batchId,
      existingAction,
      includePossibleDuplicates,
      idempotencyKey,
      actor,
      ipAddress,
    });
    return;
  }

  let added = 0;
  let matchedExisting = 0;
  let updatedExisting = 0;
  let skipped = 0;
  let failed = 0;
  let processed = 0;
  const errorDetails: string[] = [];

  try {
    await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'importing',
        progressStage: 'importing',
        cancelRequested: false,
        processedRows: 0,
        remainingRows: batch.totalRows,
        errorMessage: '',
        jobStartedAt: startedAt,
        jobFinishedAt: null,
      },
    });

    // Record user-confirmed column mappings into LearnedColumnMapping so future imports learn
    try {
      const detected = safeJsonParse<DetectedColumnDTO[]>(batch.detectedColumnsJson, []);
      const approvedMap: Record<string, string | null> = {};
      for (const col of detected) {
        if (col.header && col.mappedTo && VALID_FIELD_KEYS.has(col.mappedTo)) {
          approvedMap[col.header] = col.mappedTo;
        }
      }
      if (Object.keys(approvedMap).length > 0) {
        await recordApprovedMappings(approvedMap, actor.id);
      }
    } catch {
      // Non-blocking learning step
    }

    const tz = await settingsService.getTimezone();
    const today = todayInTimezone(tz);

    // Pre-fetch high watermark token & existing lead IDs only as lightweight scalar set
    const tokenRows = await prisma.lead.findMany({ select: { token: true } });
    let maxTok = 0;
    for (const r of tokenRows) {
      const n = tokenNumber(r.token);
      if (n > maxTok) maxTok = n;
    }

    const instRows = await prisma.institution.findMany({
      select: { id: true, nameKey: true, institutionCode: true },
    });
    const instByKey = new Map(instRows.map((r) => [r.nameKey, r.id]));
    let maxInstCode = 0;
    for (const r of instRows) {
      const m = r.institutionCode.match(/(\d+)$/);
      if (m) maxInstCode = Math.max(maxInstCode, Number(m[1]));
    }

    const campaignRows = await prisma.campaign.findMany({ select: { id: true, name: true } });
    const campaignByName = new Map(campaignRows.map((c) => [c.name.trim(), c.id]));

    const activeProductRows = await prisma.product.findMany({
      where: { active: true },
      select: { id: true, name: true, nameKey: true },
    });
    const activeProductByKey = new Map(activeProductRows.map((p) => [p.nameKey, p]));
    const resolveRowProduct = (rowProduct: string): { product: string; productId: string | null } => {
      if (batch.productId && batch.product?.name) {
        return { product: batch.product.name, productId: batch.productId };
      }
      const trimmed = String(rowProduct || '').trim();
      if (!trimmed) return { product: '', productId: null };
      const key = trimmed.toLowerCase().replace(/\s+/g, ' ');
      const matched = activeProductByKey.get(key);
      if (matched) return { product: matched.name, productId: matched.id };
      return { product: trimmed, productId: null };
    };

    // Track already-imported sheetRefIds for idempotent retry safety
    const existingRefRows = await prisma.leadSheetReference.findMany({
      where: { batchId: batch.id },
      select: { sheetRefId: true },
    });
    const alreadyImportedRefIds = new Set(existingRefRows.map((r) => r.sheetRefId));

    let lastRowNumber = 0;
    let cancelled = false;

    while (true) {
      if (await isCancelRequested(batchId)) {
        cancelled = true;
        break;
      }

      const staged = await prisma.importBatchRow.findMany({
        where: { batchId, rowNumber: { gt: lastRowNumber } },
        orderBy: { rowNumber: 'asc' },
        take: CONFIRM_CHUNK_SIZE,
      });
      if (staged.length === 0) break;
      lastRowNumber = staged[staged.length - 1].rowNumber;

      const parsedRows = staged.map((s) => safeJsonParse<PreviewRow>(s.rowJson, null as unknown as PreviewRow)).filter(Boolean);

      // Ensure campaigns & institutions exist for new rows in this chunk
      const newCampaignNames = new Set<string>();
      const newInstitutions = new Map<string, { name: string; city: string; institutionState: string }>();

      for (const row of parsedRows) {
        if (row.classification === 'invalid' || row.classification === 'in_file_duplicate') continue;
        if (row.classification === 'possible_duplicate' && !includePossibleDuplicates) continue;
        if (row.classification === 'existing_match') continue;

        const cName = (row.data.campaign || '').trim();
        if (cName && !campaignByName.has(cName)) newCampaignNames.add(cName);

        const iName = (row.data.institute || '').trim();
        if (iName) {
          const ik = normalizeInstitutionKey(iName);
          if (ik && !instByKey.has(ik) && !newInstitutions.has(ik)) {
            newInstitutions.set(ik, {
              name: iName,
              city: (row.data.city || '').trim(),
              // PART 2: NEVER copy Lead State into Institution.state — only use explicit institutionState!
              institutionState: (row.data.institutionState || '').trim(),
            });
          }
        }
      }

      if (newCampaignNames.size > 0) {
        const names = [...newCampaignNames];
        await prisma.campaign.createMany({
          data: names.map((name) => ({ name, active: true, status: 'active' })),
        }).catch(async () => {
          for (const name of names) {
            await prisma.campaign.upsert({
              where: { name },
              update: {},
              create: { name, active: true, status: 'active' },
            }).catch(() => {});
          }
        });
        const refreshedCamps = await prisma.campaign.findMany({
          where: { name: { in: names } },
          select: { id: true, name: true },
        });
        for (const c of refreshedCamps) campaignByName.set(c.name.trim(), c.id);
      }

      if (newInstitutions.size > 0) {
        const toInsert = [...newInstitutions.entries()].map(([nameKey, info]) => ({
          id: `ins_${crypto.randomUUID().slice(0, 12)}`,
          institutionCode: `INS-${String(++maxInstCode).padStart(5, '0')}`,
          name: info.name,
          nameKey,
          city: info.city,
          state: info.institutionState,
          status: 'active',
          createdById: actor.id,
          updatedById: actor.id,
        }));
        await prisma.institution.createMany({ data: toInsert }).catch(async () => {
          for (const inst of toInsert) {
            await prisma.institution.upsert({
              where: { nameKey: inst.nameKey },
              update: {},
              create: inst,
            }).catch(() => {});
          }
        });
        const refreshedInsts = await prisma.institution.findMany({
          where: { nameKey: { in: [...newInstitutions.keys()] } },
          select: { id: true, nameKey: true },
        });
        for (const ins of refreshedInsts) instByKey.set(ins.nameKey, ins.id);
      }

      // Build bulk arrays for new leads
      const leadsToCreate: Prisma.LeadCreateManyInput[] = [];
      const refsToCreate: Array<{
        leadId: string;
        sheetId: string;
        batchId: string;
        sheetName: string;
        sheetRefId: string;
        source: string;
        importedById: string;
      }> = [];
      const activitiesToCreate: Array<{
        leadId: string;
        at: string;
        by: string;
        ownerUserId: string;
        actorRole: string;
        ch: string;
        activityType: string;
        oldValue: string;
        newValue: string;
        sourceSheetId: string;
        sourceSheetName: string;
        productName: string;
        campaignName: string;
        sourceEventKey: string | null;
        text: string;
      }> = [];

      // Collect existing_match updates separately
      const existingMatches = parsedRows.filter(
        (r) => r.classification === 'existing_match' && r.matchedLeadId,
      );
      const existingLeadMap = new Map<string, {
        id: string;
        email: string;
        workEmail: string;
        institute: string;
        institutionPhone: string;
        designation: string;
        city: string;
        state: string;
        institutionState: string;
        source: string;
        campaign: string;
        product: string;
        value: string;
        customFieldsJson: string;
      }>();
      if (existingMatches.length > 0) {
        const ids = [...new Set(existingMatches.map((m) => m.matchedLeadId!))];
        const found = await prisma.lead.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            email: true,
            workEmail: true,
            institute: true,
            institutionPhone: true,
            designation: true,
            city: true,
            state: true,
            institutionState: true,
            source: true,
            campaign: true,
            product: true,
            value: true,
            customFieldsJson: true,
          },
        });
        for (const f of found) existingLeadMap.set(f.id, f);
      }

      // Check existing ID collisions for deterministic `L${phoneKey}` IDs
      const candidateLeadIds = parsedRows
        .filter((r) => r.classification === 'new' || (r.classification === 'possible_duplicate' && includePossibleDuplicates))
        .map((r) => normalizePhoneKey(r.data.phone))
        .filter((pk) => pk.length >= 8)
        .map((pk) => `L${pk}`);
      const takenIds = new Set<string>();
      if (candidateLeadIds.length > 0) {
        const existingIdRows = await prisma.lead.findMany({
          where: { id: { in: [...new Set(candidateLeadIds)] } },
          select: { id: true },
        });
        for (const r of existingIdRows) takenIds.add(r.id);
      }

      for (const row of parsedRows) {
        processed++;
        const refId = `R${row.rowNumber}`;

        if (alreadyImportedRefIds.has(refId)) {
          skipped++;
          continue;
        }

        if (row.classification === 'invalid' || row.classification === 'in_file_duplicate') {
          skipped++;
          continue;
        }

        if (row.classification === 'possible_duplicate' && !includePossibleDuplicates) {
          skipped++;
          continue;
        }

        const extraEntries = Object.entries(row.extraFields || {}).filter(([, v]) => Boolean(v));
        const extraNote = extraEntries.length
          ? `Additional columns from "${batch.sheet.name}": ${extraEntries.map(([k, v]) => `${k}: ${v}`).join(' | ')}`
          : '';

        if (row.classification === 'existing_match' && row.matchedLeadId) {
          const existingLead = existingLeadMap.get(row.matchedLeadId);
          if (!existingLead) {
            failed++;
            if (errorDetails.length < 50) {
              errorDetails.push(`Row ${row.rowNumber}: Matched lead ${row.matchedLeadId} no longer exists.`);
            }
            continue;
          }
          matchedExisting++;

          if (existingAction === 'merge_empty') {
            const patch: Record<string, string | null> = {};
            const fillKeys: Array<keyof typeof row.data> = [
              'email', 'workEmail', 'institute', 'institutionPhone', 'designation',
              'city', 'state', 'institutionState', 'source', 'campaign', 'value',
            ];
            for (const fk of fillKeys) {
              const cur = String((existingLead as unknown as Record<string, unknown>)[fk] || '');
              const inc = String(row.data[fk] || '');
              if (!cur && inc) patch[fk] = inc;
            }
            if (!existingLead.product) {
              const resolvedProd = resolveRowProduct(row.data.product);
              if (resolvedProd.product) {
                patch.product = resolvedProd.product;
                patch.productId = resolvedProd.productId;
              }
            }
            if (extraEntries.length > 0) {
              const existingCustom = parseCustomFieldsJson(existingLead.customFieldsJson);
              let addedCustom = false;
              for (const [k, v] of extraEntries) {
                const normKey = normalizeFieldKey(k);
                if (normKey && !existingCustom[normKey]) {
                  existingCustom[normKey] = v;
                  addedCustom = true;
                }
              }
              if (addedCustom) patch.customFieldsJson = JSON.stringify(existingCustom);
            }
            if (Object.keys(patch).length > 0) {
              await prisma.lead.update({ where: { id: existingLead.id }, data: patch });
              updatedExisting++;
            }
            const notesToAdd: string[] = [];
            if (row.data.notes) notesToAdd.push(row.data.notes);
            if (extraNote) notesToAdd.push(extraNote);
            if (notesToAdd.length > 0) {
              activitiesToCreate.push({
                leadId: existingLead.id,
                at: row.data.enquiryDate || today,
                by: actor.name,
                ownerUserId: actor.id,
                actorRole: actor.role,
                ch: 'Imported',
                activityType: 'remarks_added',
                oldValue: '',
                newValue: '',
                sourceSheetId: batch.sheetId,
                sourceSheetName: batch.sheet.name,
                productName: existingLead.product || '',
                campaignName: row.data.campaign || '',
                sourceEventKey: null,
                text: `[Sheet: ${batch.sheet.name}] ${notesToAdd.join(' · ')}`,
              });
            }
          }

          refsToCreate.push({
            leadId: existingLead.id,
            sheetId: batch.sheetId,
            batchId: batch.id,
            sheetName: batch.sheet.name,
            sheetRefId: refId,
            source: row.data.source || '',
            importedById: actor.id,
          });
          alreadyImportedRefIds.add(refId);
          continue;
        }

        // New central Lead record
        const pk = normalizePhoneKey(row.data.phone);
        const preferredId = pk.length >= 8 ? `L${pk}` : '';
        const leadId =
          preferredId && !takenIds.has(preferredId)
            ? preferredId
            : `L${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
        takenIds.add(leadId);
        const token = formatToken(++maxTok);

        const cName = (row.data.campaign || '').trim();
        const campaignId = cName ? campaignByName.get(cName) || null : null;
        const iName = (row.data.institute || '').trim();
        const instKey = iName ? normalizeInstitutionKey(iName) : '';
        const institutionId = instKey ? instByKey.get(instKey) || null : null;
        const resolvedProd = resolveRowProduct(row.data.product);

        const customFieldsMap: Record<string, string> = {};
        for (const [k, v] of extraEntries) {
          const normKey = normalizeFieldKey(k);
          if (normKey && v) customFieldsMap[normKey] = v;
        }

        leadsToCreate.push({
          id: leadId,
          token,
          name: (row.data.name || '').trim(),
          phone: row.data.phone || '',
          phoneKey: pk,
          institutionPhone: row.data.institutionPhone || '',
          email: row.data.email || '',
          workEmail: row.data.workEmail || '',
          institute: iName,
          institutionId,
          designation: row.data.designation || '',
          city: row.data.city || '',
          state: row.data.state || '',
          institutionState: row.data.institutionState || '',
          source: row.data.source || '',
          campaign: cName,
          campaignId,
          product: resolvedProd.product,
          productId: resolvedProd.productId,
          owner: '',
          status: 'New',
          // PART 7: Do NOT fill today when enquiryDate was absent in file
          enquiryDate: row.data.enquiryDate ? String(row.data.enquiryDate).slice(0, 10) : '',
          enquiry: row.data.notes || '',
          customFieldsJson: JSON.stringify(customFieldsMap),
          version: 1,
          // PART 1: NEVER auto-generate nextFollowUp on import
          nextFollowUp: '',
          value: row.data.value || '',
          lastContact: '',
          approvalStatus: 'approved',
        });

        refsToCreate.push({
          leadId,
          sheetId: batch.sheetId,
          batchId: batch.id,
          sheetName: batch.sheet.name,
          sheetRefId: refId,
          source: row.data.source || '',
          importedById: actor.id,
        });
        alreadyImportedRefIds.add(refId);

        activitiesToCreate.push({
          leadId,
          at: row.data.enquiryDate || today,
          by: actor.name,
          ownerUserId: actor.id,
          actorRole: actor.role,
          ch: 'Imported',
          activityType: 'lead_imported',
          oldValue: '',
          newValue: batch.sheet.name,
          sourceSheetId: batch.sheetId,
          sourceSheetName: batch.sheet.name,
          productName: resolvedProd.product,
          campaignName: cName,
          sourceEventKey: `batch:import:${batch.id}:${leadId}`,
          text: `Lead imported from sheet "${batch.sheet.name}" (Row ${row.rowNumber})`,
        });

        if (row.data.notes) {
          activitiesToCreate.push({
            leadId,
            at: row.data.enquiryDate || today,
            by: actor.name,
            ownerUserId: actor.id,
            actorRole: actor.role,
            ch: 'Imported',
            activityType: 'remarks_added',
            oldValue: '',
            newValue: '',
            sourceSheetId: batch.sheetId,
            sourceSheetName: batch.sheet.name,
            productName: resolvedProd.product,
            campaignName: cName,
            sourceEventKey: null,
            text: row.data.notes,
          });
        }
        if (extraNote) {
          activitiesToCreate.push({
            leadId,
            at: row.data.enquiryDate || today,
            by: actor.name,
            ownerUserId: actor.id,
            actorRole: actor.role,
            ch: 'Imported',
            activityType: 'remarks_added',
            oldValue: '',
            newValue: '',
            sourceSheetId: batch.sheetId,
            sourceSheetName: batch.sheet.name,
            productName: resolvedProd.product,
            campaignName: cName,
            sourceEventKey: null,
            text: extraNote,
          });
        }

        added++;
      }

      // Execute chunked bulk inserts in a fast single SQLite transaction
      await prisma.$transaction(async (tx) => {
        if (leadsToCreate.length > 0) {
          await tx.lead.createMany({ data: leadsToCreate });
        }
        if (refsToCreate.length > 0) {
          await tx.leadSheetReference.createMany({ data: refsToCreate });
        }
        if (activitiesToCreate.length > 0) {
          await tx.activity.createMany({ data: activitiesToCreate });
        }
      });

      const remaining = Math.max(0, batch.totalRows - processed);
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          processedRows: processed,
          remainingRows: remaining,
          confirmResultJson: JSON.stringify({
            added,
            matchedExisting,
            updatedExisting,
            skipped,
            failed,
            totalEligible: added + matchedExisting,
            existingAction,
            includePossibleDuplicates,
            errorDetails: errorDetails.slice(0, 25),
          }),
        },
      });
    }

    if (cancelled) {
      await prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: 'cancelled',
          progressStage: 'cancelled',
          errorMessage: `Import cancelled after processing ${processed} of ${batch.totalRows} row(s). Click Retry to resume remaining rows safely.`,
          jobFinishedAt: new Date(),
        },
      });
      return;
    }

    const totalEligible = added + matchedExisting;
    const nextStatus = totalEligible > 0 ? 'allocation_pending' : 'confirmed';
    const progressStage = failed > 0 ? 'completed_with_errors' : 'completed';
    const confirmResult = {
      added,
      matchedExisting,
      updatedExisting,
      skipped,
      failed,
      totalEligible,
      existingAction,
      includePossibleDuplicates,
      errorDetails: errorDetails.slice(0, 25),
      confirmedAt: new Date().toISOString(),
    };

    await prisma.$transaction(async (tx) => {
      await tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status: nextStatus,
          progressStage,
          processedRows: batch.totalRows,
          remainingRows: 0,
          confirmedById: actor.id,
          confirmedByName: actor.name,
          confirmedAt: new Date(),
          idempotencyKey: idempotencyKey || `${batch.id}-confirmed`,
          confirmResultJson: JSON.stringify(confirmResult),
          errorMessage: failed > 0 ? `${failed} row(s) had errors during import.` : '',
          jobFinishedAt: new Date(),
        },
      });

      await tx.sheet.update({
        where: { id: batch.sheetId },
        data: {
          importStatus: nextStatus,
          status: batch.sheet.status === 'draft' ? 'submitted' : batch.sheet.status,
          previousStatus: batch.sheet.status,
          submittedRows: totalEligible,
        },
      });

      await tx.sheetHistoryEvent.create({
        data: {
          sheetId: batch.sheetId,
          event: 'submitted',
          fromStatus: batch.sheet.status,
          toStatus: batch.sheet.status === 'draft' ? 'submitted' : batch.sheet.status,
          actorUserId: actor.id,
          actorName: actor.name,
          actorEmail: actor.email,
          actorRole: actor.role,
          note: `Confirmed import ${batch.batchCode}: ${added} new lead(s), ${matchedExisting} matched existing, ${skipped} skipped${failed ? `, ${failed} failed` : ''}.`,
        },
      });
    });

    await auditService.log({
      event: 'import_confirmed',
      module: 'imports',
      recordId: batch.id,
      actorUserId: actor.id,
      actorEmail: actor.email,
      newValue: {
        batchCode: batch.batchCode,
        sheetCode: batch.sheet.sheetCode,
        product: batch.product?.name || '',
        added,
        matchedExisting,
        updatedExisting,
        skipped,
        failed,
      },
      ipAddress,
    });
  } catch (err) {
    const msg = (err as Error).message || 'Import confirmation failed.';
    await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'import_failed',
        progressStage: 'failed',
        errorMessage: msg,
        jobFinishedAt: new Date(),
      },
    }).catch(() => {});
    await prisma.sheet.update({
      where: { id: batch.sheetId },
      data: { importStatus: 'import_failed' },
    }).catch(() => {});
    await auditService.log({
      event: 'import_confirmation_failed',
      module: 'imports',
      recordId: batchId,
      actorUserId: actor.id,
      actorEmail: actor.email,
      reason: msg,
      ipAddress,
    }).catch(() => {});
  }
}

function serializeBatchDTO(
  batch: {
    id: string;
    batchCode: string;
    sheetId: string;
    productId: string | null;
    templateId?: string | null;
    templateVersionId?: string | null;
    templateName?: string;
    templateVersion?: string;
    originalFilename: string;
    fileMimeType: string;
    fileSizeBytes: number;
    headerRowIndex: number;
    sheetTabName: string;
    status: string;
    progressStage?: string;
    processedRows?: number;
    remainingRows?: number;
    aiStatus?: string;
    aiMessage?: string;
    cancelRequested?: boolean;
    jobStartedAt?: Date | null;
    jobFinishedAt?: Date | null;
    uploadedById: string;
    uploadedByName: string;
    uploadedByRole: string;
    confirmedById: string | null;
    confirmedByName: string;
    confirmedAt: Date | null;
    totalRows: number;
    validRows: number;
    invalidRows: number;
    newCount: number;
    existingCount: number;
    possibleDupCount: number;
    inFileDupCount: number;
    cleanedCellsCount: number;
    errorMessage: string;
    detectedColumnsJson: string;
    columnMappingJson: string;
    unknownColumnsJson: string;
    cleaningConfigJson: string;
    cleaningSummaryJson: string;
    warningsJson: string;
    previewRowsJson: string;
    confirmResultJson: string;
    createdAt: Date;
    updatedAt: Date;
    sheet: { sheetCode: string; name: string };
    product: { name: string } | null;
    allocations?: Array<{
      id: string;
      leadId: string;
      assignedToId: string | null;
      assignedToName: string;
      assignedToRole: string;
      assignedByName: string;
      assignedByRole: string;
      previousOwner: string;
      allocationMode: string;
      status: string;
      note: string;
      assignedAt: Date;
      lead: { token: string | null; name: string };
    }>;
    worksheets?: Parameters<typeof serializeWorksheetDTO>[0][];
  },
  eligibleLeads: ImportBatchDTO['eligibleLeads'] = [],
  eligibleLeadsTotal = 0,
  previewRowsOverride?: PreviewRow[],
): ImportBatchDTO {
  const previewRows = previewRowsOverride ?? safeJsonParse(batch.previewRowsJson, []);
  return {
    id: batch.id,
    batchCode: batch.batchCode,
    sheetId: batch.sheetId,
    sheetCode: batch.sheet.sheetCode,
    sheetName: batch.sheet.name,
    productId: batch.productId ?? null,
    productName: batch.product?.name || '',
    templateId: batch.templateId ?? null,
    templateVersionId: batch.templateVersionId ?? null,
    templateName: batch.templateName || '',
    templateVersion: batch.templateVersion || '',
    originalFilename: batch.originalFilename,
    fileMimeType: batch.fileMimeType,
    fileSizeBytes: batch.fileSizeBytes,
    headerRowIndex: batch.headerRowIndex,
    sheetTabName: batch.sheetTabName,
    status: batch.status,
    progressStage: batch.progressStage || (batch.status === 'processing' ? 'analysing' : 'ready_for_confirmation'),
    processedRows: batch.processedRows ?? batch.totalRows,
    remainingRows: batch.remainingRows ?? 0,
    aiStatus: batch.aiStatus || 'not_run',
    aiMessage: batch.aiMessage || '',
    cancelRequested: Boolean(batch.cancelRequested),
    jobStartedAt: batch.jobStartedAt ? batch.jobStartedAt.toISOString() : null,
    jobFinishedAt: batch.jobFinishedAt ? batch.jobFinishedAt.toISOString() : null,
    uploadedById: batch.uploadedById,
    uploadedByName: batch.uploadedByName,
    uploadedByRole: batch.uploadedByRole,
    confirmedById: batch.confirmedById,
    confirmedByName: batch.confirmedByName,
    confirmedAt: batch.confirmedAt ? batch.confirmedAt.toISOString() : null,
    totalRows: batch.totalRows,
    validRows: batch.validRows,
    invalidRows: batch.invalidRows,
    newCount: batch.newCount,
    existingCount: batch.existingCount,
    possibleDupCount: batch.possibleDupCount,
    inFileDupCount: batch.inFileDupCount,
    cleanedCellsCount: batch.cleanedCellsCount,
    errorMessage: batch.errorMessage,
    detectedColumns: safeJsonParse(batch.detectedColumnsJson, []),
    columnMapping: safeJsonParse(batch.columnMappingJson, {}),
    unknownColumns: safeJsonParse(batch.unknownColumnsJson, []),
    cleaningConfig: safeJsonParse(batch.cleaningConfigJson, []),
    cleaningSummary: safeJsonParse(batch.cleaningSummaryJson, []),
    warnings: safeJsonParse(batch.warningsJson, []),
    previewRows,
    previewRowsTotal: batch.totalRows,
    confirmResult: safeJsonParse(batch.confirmResultJson, {}),
    eligibleLeads,
    eligibleLeadsTotal: eligibleLeadsTotal || eligibleLeads.length,
    allocations: (batch.allocations || []).map((a) => ({
      id: a.id,
      leadId: a.leadId,
      leadToken: a.lead.token || '',
      leadName: a.lead.name,
      assignedToId: a.assignedToId ?? null,
      assignedToName: a.assignedToName,
      assignedToRole: a.assignedToRole || 'executive',
      assignedByName: a.assignedByName,
      assignedByRole: a.assignedByRole,
      previousOwner: a.previousOwner,
      allocationMode: a.allocationMode,
      status: a.status,
      note: a.note,
      assignedAt: a.assignedAt.toISOString(),
    })),
    worksheets: batch.worksheets ? batch.worksheets.map(serializeWorksheetDTO) : undefined,
    worksheetSummary: batch.worksheets ? computeWorkbookSummary(batch.worksheets.map(serializeWorksheetDTO)) : undefined,
    createdAt: batch.createdAt.toISOString(),
    updatedAt: batch.updatedAt.toISOString(),
  };
}

async function getEligibleLeadsForSheet(sheetId: string): Promise<{
  leads: ImportBatchDTO['eligibleLeads'];
  total: number;
}> {
  const total = await prisma.leadSheetReference.count({ where: { sheetId } });
  const refs = await prisma.leadSheetReference.findMany({
    where: { sheetId },
    take: ELIGIBLE_LEADS_CAP,
    include: {
      lead: {
        select: {
          id: true,
          token: true,
          name: true,
          phone: true,
          email: true,
          institute: true,
          owner: true,
          status: true,
          approvalStatus: true,
          product: true,
          isArchived: true,
        },
      },
    },
    orderBy: { importedAt: 'desc' },
  });
  const seen = new Set<string>();
  const out: ImportBatchDTO['eligibleLeads'] = [];
  for (const r of refs) {
    if (seen.has(r.lead.id) || r.lead.isArchived) continue;
    seen.add(r.lead.id);
    out.push({
      id: r.lead.id,
      token: r.lead.token || '',
      name: r.lead.name,
      phone: r.lead.phone,
      email: r.lead.email,
      institute: r.lead.institute,
      owner: r.lead.owner,
      status: r.lead.status,
      approvalStatus: r.lead.approvalStatus,
      product: r.lead.product,
    });
  }
  return { leads: out.sort(compareCentralLeadIdAsc), total };
}

async function createBatchRecord(params: {
  productId?: string;
  sheetName: string;
  description?: string;
  templateId?: string;
  templateVersionId?: string;
  originalFilename: string;
  storageFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  actor: PublicUserDTO;
}) {
  const requestedProductId = (params.productId || '').trim();
  let product: { id: string; name: string; active: boolean } | null = null;
  if (requestedProductId) {
    product = await prisma.product.findUnique({ where: { id: requestedProductId } });
    if (!product || !product.active) {
      throw Object.assign(
        new Error('Please select a valid active category / product, or leave it blank for a general upload.'),
        { status: 400 },
      );
    }
  }

  const sheetName = params.sheetName.trim();
  if (sheetName.length < 2) {
    throw Object.assign(new Error('Sheet Name is required (at least 2 characters).'), { status: 400 });
  }

  let selectedTemplate: { id: string; name: string } | null = null;
  let selectedVersion: { id: string; versionLabel: string; fields: TemplateFieldConfig[] } | null = null;
  if (params.templateId?.trim()) {
    const resolved = await templateService.getApprovedVersionForUpload(
      params.templateId.trim(),
      params.templateVersionId?.trim() || undefined,
    );
    selectedTemplate = { id: resolved.template.id, name: resolved.template.name };
    selectedVersion = {
      id: resolved.version.id,
      versionLabel: resolved.version.versionLabel,
      fields: resolved.version.fields,
    };
  }

  const now = new Date();
  const sheetCode = await generateNextSheetCode();
  const batchCode = await generateNextBatchCode();

  return prisma.$transaction(async (tx) => {
    const sheet = await tx.sheet.create({
      data: {
        sheetCode,
        name: sheetName,
        createdById: params.actor.id,
        createdByName: params.actor.name,
        creatorRole: params.actor.role,
        productId: product?.id ?? null,
        templateId: selectedTemplate?.id || null,
        templateVersionId: selectedVersion?.id || null,
        templateName: selectedTemplate?.name || '',
        templateVersion: selectedVersion?.versionLabel || '',
        originalFilename: params.originalFilename,
        fileStorageRef: params.storageFilename,
        importStatus: 'processing',
        uploadedAt: now,
        status: 'draft',
        totalRows: 0,
        validRows: 0,
        invalidRows: 0,
        description: (params.description || '').trim(),
        history: {
          create: {
            event: 'sheet_created',
            fromStatus: '',
            toStatus: 'draft',
            actorUserId: params.actor.id,
            actorName: params.actor.name,
            actorEmail: params.actor.email,
            actorRole: params.actor.role,
            note: `Uploaded ${params.originalFilename} (${(params.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB)${product ? ` under category "${product.name}"` : ''}. Queued for analysis.`,
          },
        },
      },
    });

    return tx.importBatch.create({
      data: {
        batchCode,
        sheetId: sheet.id,
        productId: product?.id ?? null,
        templateId: selectedTemplate?.id || null,
        templateVersionId: selectedVersion?.id || null,
        templateName: selectedTemplate?.name || '',
        templateVersion: selectedVersion?.versionLabel || '',
        originalFilename: params.originalFilename,
        fileStorageRef: params.storageFilename,
        fileMimeType: params.mimeType || 'application/octet-stream',
        fileSizeBytes: params.fileSizeBytes,
        headerRowIndex: 0,
        sheetTabName: '',
        status: 'processing',
        progressStage: 'uploaded',
        uploadedById: params.actor.id,
        uploadedByName: params.actor.name,
        uploadedByRole: params.actor.role,
      },
      include: {
        sheet: { select: { sheetCode: true, name: true } },
        product: { select: { name: true } },
        allocations: { include: { lead: { select: { token: true, name: true } } } },
      },
    });
  });
}

export const importBatchService = {
  /**
   * Startup recovery: any batch left in `processing` or `importing` when the process
   * restarted is cleanly transitioned to `import_failed` so users can safely Retry.
   */
  async recoverInterruptedBatches(): Promise<number> {
    const res = await prisma.importBatch.updateMany({
      where: { status: { in: ['processing', 'importing'] } },
      data: {
        status: 'import_failed',
        progressStage: 'failed',
        errorMessage: 'Interrupted by server restart. Click Retry to resume safely.',
        jobFinishedAt: new Date(),
      },
    });
    return res.count;
  },

  /**
   * Streaming file upload entry point supporting files up to 100 MB with zero
   * full-file base64 buffering in memory.
   */
  async createBatchFromStreamedFile(params: {
    productId?: string;
    sheetName: string;
    description?: string;
    templateId?: string;
    templateVersionId?: string;
    originalFilename: string;
    storageFilename: string;
    mimeType?: string;
    fileSizeBytes: number;
    actor: PublicUserDTO;
    ipAddress?: string;
    sync?: boolean;
  }): Promise<ImportBatchDTO> {
    const originalFilename = path.basename(String(params.originalFilename || '').trim());
    const ext = path.extname(originalFilename).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw Object.assign(
        new Error(`Unsupported file type "${ext || 'unknown'}". Upload ${VALID_EXTENSIONS_LIST.join(', ')}.`),
        { status: 400 },
      );
    }
    if (params.fileSizeBytes <= 0) {
      throw Object.assign(new Error('Uploaded file appears empty.'), { status: 400 });
    }
    if (params.fileSizeBytes > MAX_FILE_BYTES) {
      throw Object.assign(new Error('File exceeds the 100 MB maximum upload size.'), { status: 413 });
    }

    const batch = await createBatchRecord({
      productId: params.productId,
      sheetName: params.sheetName,
      description: params.description,
      templateId: params.templateId,
      templateVersionId: params.templateVersionId,
      originalFilename,
      storageFilename: params.storageFilename,
      mimeType: params.mimeType || 'application/octet-stream',
      fileSizeBytes: params.fileSizeBytes,
      actor: params.actor,
    });

    if (params.sync) {
      await runBatchAnalysisPipeline({
        batchId: batch.id,
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
      return this.getBatchDetail(batch.id, params.actor);
    }

    setImmediate(() => {
      void runBatchAnalysisPipeline({
        batchId: batch.id,
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
    });

    return serializeBatchDTO(batch, []);
  },

  /**
   * Backward-compatible base64 upload endpoint (now supporting up to 100 MB and
   * running analysis in the background).
   */
  async uploadAndProcess(params: {
    productId?: string;
    sheetName: string;
    description?: string;
    templateId?: string;
    templateVersionId?: string;
    filename: string;
    mimeType?: string;
    base64Content: string;
    actor: PublicUserDTO;
    ipAddress?: string;
    sync?: boolean;
  }): Promise<ImportBatchDTO> {
    const originalFilename = path.basename(String(params.filename || '').trim());
    const ext = path.extname(originalFilename).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw Object.assign(
        new Error(`Unsupported file type "${ext || 'unknown'}". Upload ${VALID_EXTENSIONS_LIST.join(', ')}.`),
        { status: 400 },
      );
    }

    const rawB64 = String(params.base64Content || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!rawB64) {
      throw Object.assign(new Error('Uploaded file content is empty.'), { status: 400 });
    }
    const buffer = Buffer.from(rawB64, 'base64');
    if (buffer.length === 0) {
      throw Object.assign(new Error('Uploaded file appears empty.'), { status: 400 });
    }
    if (buffer.length > MAX_FILE_BYTES) {
      throw Object.assign(new Error('File exceeds the 100 MB maximum upload size.'), { status: 413 });
    }

    ensureUploadDir();
    const storageFilename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    const targetPath = resolveSafeUploadPath(storageFilename);
    fs.writeFileSync(targetPath, buffer);

    return this.createBatchFromStreamedFile({
      productId: params.productId,
      sheetName: params.sheetName,
      description: params.description,
      templateId: params.templateId,
      templateVersionId: params.templateVersionId,
      originalFilename,
      storageFilename,
      mimeType: params.mimeType,
      fileSizeBytes: buffer.length,
      actor: params.actor,
      ipAddress: params.ipAddress,
      sync: params.sync,
    });
  },

  async updateMappingAndReprocess(params: {
    batchId: string;
    headerRowIndex?: number;
    mapping: Record<string, number | null | undefined>;
    actor: PublicUserDTO;
    ipAddress?: string;
    sync?: boolean;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({
      where: { id: params.batchId },
      include: { product: true, sheet: true },
    });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    if (['confirmed', 'allocation_pending', 'allocation_completed'].includes(batch.status)) {
      throw Object.assign(new Error('This import batch has already been confirmed and cannot be remapped.'), { status: 409 });
    }

    if (params.sync) {
      await runBatchAnalysisPipeline({
        batchId: batch.id,
        headerRowOverride: params.headerRowIndex,
        mappingOverride: params.mapping,
        actor: params.actor,
        ipAddress: params.ipAddress,
        useAi: false,
      });
      return this.getBatchDetail(batch.id, params.actor);
    }

    const updated = await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'processing',
        progressStage: 'validating',
        cancelRequested: false,
        errorMessage: '',
      },
      include: {
        sheet: { select: { sheetCode: true, name: true } },
        product: { select: { name: true } },
        allocations: { include: { lead: { select: { token: true, name: true } } } },
      },
    });

    setImmediate(() => {
      void runBatchAnalysisPipeline({
        batchId: batch.id,
        headerRowOverride: params.headerRowIndex,
        mappingOverride: params.mapping,
        actor: params.actor,
        ipAddress: params.ipAddress,
        useAi: false,
      });
    });

    return serializeBatchDTO(updated, []);
  },

  async confirmImport(params: {
    batchId: string;
    existingAction: 'merge_empty' | 'skip_existing';
    includePossibleDuplicates: boolean;
    idempotencyKey?: string;
    actor: PublicUserDTO;
    ipAddress?: string;
    sync?: boolean;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({
      where: { id: params.batchId },
      include: { sheet: true, product: true },
    });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    if (['confirmed', 'allocation_pending', 'allocation_completed'].includes(batch.status)) {
      return this.getBatchDetail(batch.id, params.actor);
    }
    if (batch.status === 'importing') {
      return this.getBatchDetail(batch.id, params.actor);
    }

    if (params.idempotencyKey) {
      const existingByKey = await prisma.importBatch.findUnique({
        where: { idempotencyKey: params.idempotencyKey },
      });
      if (existingByKey) {
        if (existingByKey.id === batch.id && existingByKey.confirmedAt) {
          return this.getBatchDetail(batch.id, params.actor);
        }
        if (existingByKey.id !== batch.id) {
          throw Object.assign(new Error('Idempotency key was already used by another import batch.'), { status: 409 });
        }
      }
    }

    // Store options before launching background worker
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: 'importing',
        progressStage: 'importing',
        cancelRequested: false,
        errorMessage: '',
        confirmResultJson: JSON.stringify({
          existingAction: params.existingAction,
          includePossibleDuplicates: params.includePossibleDuplicates,
        }),
      },
    });

    if (params.sync) {
      await runBatchConfirmationPipeline({
        batchId: batch.id,
        existingAction: params.existingAction,
        includePossibleDuplicates: params.includePossibleDuplicates,
        idempotencyKey: params.idempotencyKey,
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
      return this.getBatchDetail(batch.id, params.actor);
    }

    setImmediate(() => {
      void runBatchConfirmationPipeline({
        batchId: batch.id,
        existingAction: params.existingAction,
        includePossibleDuplicates: params.includePossibleDuplicates,
        idempotencyKey: params.idempotencyKey,
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
    });

    return this.getBatchDetail(batch.id, params.actor);
  },

  async cancelBatch(batchId: string, actor: PublicUserDTO): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, actor);

    if (!['processing', 'importing'].includes(batch.status)) {
      return this.getBatchDetail(batchId, actor);
    }

    await prisma.importBatch.update({
      where: { id: batchId },
      data: { cancelRequested: true },
    });
    return this.getBatchDetail(batchId, actor);
  },

  async retryBatch(batchId: string, actor: PublicUserDTO, ipAddress = ''): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({
      where: { id: batchId },
      include: { worksheets: { orderBy: { sheetOrder: 'asc' } } },
    });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, actor);

    const hasFailedWs = batch.worksheets.some((w) => w.status === 'failed');
    if (!['import_failed', 'cancelled'].includes(batch.status) && !hasFailedWs && batch.progressStage !== 'completed_with_errors') {
      throw Object.assign(new Error('Only failed or cancelled import batches can be retried.'), { status: 409 });
    }

    const stagedCount = await prisma.importBatchRow.count({ where: { batchId } });
    if (stagedCount > 0 && (batch.totalRows > 0 || batch.worksheets.some((w) => w.totalRows > 0))) {
      const prevOpts = safeJsonParse<{ existingAction?: 'merge_empty' | 'skip_existing'; includePossibleDuplicates?: boolean }>(
        batch.confirmResultJson,
        {},
      );
      if (batch.worksheets.length > 0) {
        await prisma.importBatch.update({
          where: { id: batchId },
          data: { status: 'importing', progressStage: 'importing', errorMessage: '', cancelRequested: false },
        });
        setImmediate(() => {
          void confirmMultiWorksheetImport({
            batchId,
            existingAction: prevOpts.existingAction || 'merge_empty',
            includePossibleDuplicates: Boolean(prevOpts.includePossibleDuplicates),
            actor,
            ipAddress,
          });
        });
        return this.getBatchDetail(batchId, actor);
      }
      return this.confirmImport({
        batchId,
        existingAction: prevOpts.existingAction || 'merge_empty',
        includePossibleDuplicates: Boolean(prevOpts.includePossibleDuplicates),
        actor,
        ipAddress,
      });
    }

    const filePath = resolveSafeUploadPath(batch.fileStorageRef);
    if (!fs.existsSync(filePath)) {
      throw Object.assign(
        new Error('The original uploaded file is no longer available on server storage. Please upload the file again.'),
        { status: 404 },
      );
    }

    await prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'processing',
        progressStage: 'analysing',
        cancelRequested: false,
        errorMessage: '',
      },
    });
    setImmediate(() => {
      void runBatchAnalysisPipeline({
        batchId,
        headerRowOverride: batch.headerRowIndex,
        actor,
        ipAddress,
      });
    });
    return this.getBatchDetail(batchId, actor);
  },

  async updateWorksheetMapping(params: {
    batchId: string;
    worksheetId: string;
    headerRowIndex?: number;
    mapping: Record<string, number | null | undefined>;
    actor: PublicUserDTO;
    ipAddress?: string;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    if (['confirmed', 'allocation_pending', 'allocation_completed'].includes(batch.status)) {
      throw Object.assign(new Error('This import batch has already been confirmed and cannot be remapped.'), { status: 409 });
    }

    const filePath = resolveSafeUploadPath(batch.fileStorageRef);
    if (!fs.existsSync(filePath)) {
      throw Object.assign(new Error('Original uploaded file is no longer available on disk.'), { status: 404 });
    }
    const ext = path.extname(batch.originalFilename).toLowerCase();

    await reprocessSingleWorksheet({
      batchId: params.batchId,
      worksheetId: params.worksheetId,
      filePath,
      ext,
      headerRowOverride: params.headerRowIndex,
      mappingOverride: params.mapping,
      actor: params.actor,
    });

    return this.getBatchDetail(params.batchId, params.actor);
  },

  async updateWorksheetSelection(params: {
    batchId: string;
    worksheetId: string;
    selected: boolean;
    actor: PublicUserDTO;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    const ws = await prisma.importBatchWorksheet.findFirst({
      where: { id: params.worksheetId, batchId: params.batchId },
    });
    if (!ws) throw Object.assign(new Error('Worksheet not found in this import batch.'), { status: 404 });
    if (params.selected && ws.contentKind === 'empty') {
      throw Object.assign(new Error('Empty worksheets contain no rows to import.'), { status: 400 });
    }

    await prisma.importBatchWorksheet.update({
      where: { id: ws.id },
      data: { selected: params.selected },
    });
    await syncBatchAggregatesFromWorksheets(params.batchId);
    return this.getBatchDetail(params.batchId, params.actor);
  },

  async selectAllWorksheets(params: {
    batchId: string;
    mode: 'eligible' | 'all_non_empty' | 'none';
    actor: PublicUserDTO;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    if (params.mode === 'none') {
      await prisma.importBatchWorksheet.updateMany({
        where: { batchId: params.batchId },
        data: { selected: false },
      });
    } else if (params.mode === 'all_non_empty') {
      await prisma.importBatchWorksheet.updateMany({
        where: { batchId: params.batchId, contentKind: { not: 'empty' } },
        data: { selected: true },
      });
      await prisma.importBatchWorksheet.updateMany({
        where: { batchId: params.batchId, contentKind: 'empty' },
        data: { selected: false },
      });
    } else {
      await prisma.importBatchWorksheet.updateMany({
        where: { batchId: params.batchId, contentKind: 'data' },
        data: { selected: true },
      });
      await prisma.importBatchWorksheet.updateMany({
        where: { batchId: params.batchId, contentKind: { not: 'data' } },
        data: { selected: false },
      });
    }
    await syncBatchAggregatesFromWorksheets(params.batchId);
    return this.getBatchDetail(params.batchId, params.actor);
  },

  async retryWorksheet(params: {
    batchId: string;
    worksheetId: string;
    actor: PublicUserDTO;
    ipAddress?: string;
    sync?: boolean;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    const ws = await prisma.importBatchWorksheet.findFirst({
      where: { id: params.worksheetId, batchId: params.batchId },
    });
    if (!ws) throw Object.assign(new Error('Worksheet not found in this import batch.'), { status: 404 });
    if (!['failed', 'completed_with_errors', 'skipped'].includes(ws.status)) {
      throw Object.assign(new Error('Only failed, partial-error, or skipped worksheets can be retried.'), { status: 409 });
    }

    const prevOpts = safeJsonParse<{ existingAction?: 'merge_empty' | 'skip_existing'; includePossibleDuplicates?: boolean }>(
      batch.confirmResultJson,
      {},
    );

    await prisma.importBatchWorksheet.update({
      where: { id: ws.id },
      data: { selected: true, status: 'importing', errorMessage: '' },
    });

    if (params.sync) {
      await confirmMultiWorksheetImport({
        batchId: params.batchId,
        onlyWorksheetId: ws.id,
        existingAction: prevOpts.existingAction || 'merge_empty',
        includePossibleDuplicates: Boolean(prevOpts.includePossibleDuplicates),
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
      return this.getBatchDetail(params.batchId, params.actor);
    }

    setImmediate(() => {
      void confirmMultiWorksheetImport({
        batchId: params.batchId,
        onlyWorksheetId: ws.id,
        existingAction: prevOpts.existingAction || 'merge_empty',
        includePossibleDuplicates: Boolean(prevOpts.includePossibleDuplicates),
        actor: params.actor,
        ipAddress: params.ipAddress,
      });
    });

    return this.getBatchDetail(params.batchId, params.actor);
  },

  async getBatchRows(params: {
    batchId: string;
    worksheetId?: string;
    actor: PublicUserDTO;
    page?: number;
    pageSize?: number;
    filter?: string;
    search?: string;
  }): Promise<{ rows: PreviewRow[]; total: number; page: number; pageSize: number; totalPages: number }> {
    const batch = await prisma.importBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    const page = Math.max(1, Math.floor(params.page || 1));
    const pageSize = Math.min(200, Math.max(10, Math.floor(params.pageSize || 50)));
    const filter = (params.filter || 'all').trim();
    const search = (params.search || '').trim().toLowerCase();

    const where: Record<string, unknown> = { batchId: params.batchId };
    if (params.worksheetId) where.worksheetId = params.worksheetId;
    if (filter === 'cleaned') where.cleaned = true;
    else if (filter !== 'all') where.classification = filter;

    if (search) {
      where.OR = [
        { phoneKey: { contains: search.replace(/\D/g, '') || search } },
        { emailKey: { contains: search } },
        { rowJson: { contains: search } },
      ];
    }

    const [total, rawRows] = await Promise.all([
      prisma.importBatchRow.count({ where }),
      prisma.importBatchRow.findMany({
        where,
        orderBy: { rowNumber: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const rows = rawRows
      .map((r) => safeJsonParse<PreviewRow | null>(r.rowJson, null))
      .filter((r): r is PreviewRow => r !== null);

    return {
      rows,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  },

  async allocateLeads(params: {
    batchId: string;
    mode: 'single' | 'round_robin' | 'custom_counts' | 'manual';
    leadIds: string[];
    employeeIds?: string[];
    customCounts?: Array<{ employeeId: string; count: number }>;
    manualAssignments?: Array<{ leadId: string; employeeId: string }>;
    allowReassign?: boolean;
    note?: string;
    actor: PublicUserDTO;
    ipAddress?: string;
  }): Promise<ImportBatchDTO> {
    const batch = await prisma.importBatch.findUnique({
      where: { id: params.batchId },
      include: { sheet: true, product: true },
    });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, params.actor);

    if (!['confirmed', 'allocation_pending', 'allocation_completed', 'allocation_failed'].includes(batch.status)) {
      throw Object.assign(new Error('Confirm the import before allocating leads.'), { status: 409 });
    }

    await allocationService.allocateSheetLeads({
      sheetId: batch.sheetId,
      batchId: batch.id,
      mode: params.mode,
      leadIds: params.leadIds,
      employeeIds: params.employeeIds,
      customCounts: params.customCounts,
      manualAssignments: params.manualAssignments,
      allowReassign: params.allowReassign,
      note: params.note,
      actor: params.actor,
      ipAddress: params.ipAddress,
    });

    return this.getBatchDetail(batch.id, params.actor);
  },

  assertCanAccessBatch(batch: { uploadedById: string; uploadedByRole: string }, actor: PublicUserDTO) {
    if (actor.role === 'super_admin') return;
    if (actor.role === 'marketing_manager') {
      if (batch.uploadedById === actor.id || batch.uploadedByRole === 'marketing_manager' || batch.uploadedByRole === 'super_admin') {
        return;
      }
    }
    throw Object.assign(new Error('You do not have permission to access this import batch.'), { status: 403 });
  },

  async listBatches(actor: PublicUserDTO): Promise<ImportBatchDTO[]> {
    const where =
      actor.role === 'super_admin'
        ? {}
        : {
            OR: [
              { uploadedById: actor.id },
              { uploadedByRole: 'marketing_manager' },
              { uploadedByRole: 'super_admin' },
            ],
          };

    const rows = await prisma.importBatch.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        sheet: { select: { sheetCode: true, name: true } },
        product: { select: { name: true } },
        allocations: {
          include: { lead: { select: { token: true, name: true } } },
          orderBy: { assignedAt: 'desc' },
          take: 50,
        },
        worksheets: { orderBy: { sheetOrder: 'asc' } },
      },
    });
    return rows.map((r) => serializeBatchDTO(r, [], 0, []));
  },

  async getBatchDetail(id: string, actor: PublicUserDTO): Promise<ImportBatchDTO> {
    const row = await prisma.importBatch.findUnique({
      where: { id },
      include: {
        sheet: { select: { sheetCode: true, name: true } },
        product: { select: { name: true } },
        allocations: {
          include: { lead: { select: { token: true, name: true } } },
          orderBy: { assignedAt: 'desc' },
          take: 200,
        },
        worksheets: { orderBy: { sheetOrder: 'asc' } },
      },
    });
    if (!row) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(row, actor);

    const eligibleRes = ['confirmed', 'allocation_pending', 'allocation_completed', 'allocation_failed'].includes(row.status)
      ? await getEligibleLeadsForSheet(row.sheetId)
      : { leads: [], total: 0 };

    const primaryWs = row.worksheets.find((w) => w.contentKind === 'data') || row.worksheets[0];
    const firstRows = await prisma.importBatchRow.findMany({
      where: primaryWs ? { batchId: id, worksheetId: primaryWs.id } : { batchId: id },
      orderBy: { rowNumber: 'asc' },
      take: 50,
    });
    const previewRows = firstRows
      .map((r) => safeJsonParse<PreviewRow | null>(r.rowJson, null))
      .filter((r): r is PreviewRow => r !== null);

    return serializeBatchDTO(row, eligibleRes.leads, eligibleRes.total, previewRows);
  },

  async getOriginalFileForDownload(id: string, actor: PublicUserDTO): Promise<{ filename: string; path: string; mimeType: string }> {
    const batch = await prisma.importBatch.findUnique({ where: { id } });
    if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });
    this.assertCanAccessBatch(batch, actor);
    const filePath = resolveSafeUploadPath(batch.fileStorageRef);
    if (!fs.existsSync(filePath)) {
      throw Object.assign(new Error('Original file is no longer available on disk.'), { status: 404 });
    }
    return {
      filename: batch.originalFilename.replace(/[^A-Za-z0-9._ -]/g, '_'),
      path: filePath,
      mimeType: batch.fileMimeType || 'application/octet-stream',
    };
  },
};
