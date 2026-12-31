import crypto from 'crypto';
import fs from 'fs';
import readline from 'readline';
import type { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { prisma } from '../lib/prisma.ts';
import { normalizeNameKey as normalizeInstitutionKey, todayInTimezone } from '../lib/businessRules.ts';
import { formatPhoneDisplay, looksLikeEmail, normalizeEmailValue, normalizePhoneKey } from '../lib/phone.ts';
import { parseCustomFieldsJson } from '../repositories/leadRepository.ts';
import { auditService } from './auditService.ts';
import type { PublicUserDTO } from './authService.ts';
import { columnConfigService } from './columnConfigService.ts';
import { settingsService } from './settingsService.ts';
import { normalizeFieldKey, type TemplateFieldConfig } from './templateService.ts';
import { analyzeColumnsHybrid, recordApprovedMappings } from './aiColumnMappingService.ts';

export type ImportFieldKey =
  | 'name'
  | 'phone'
  | 'institutionPhone'
  | 'email'
  | 'workEmail'
  | 'institute'
  | 'designation'
  | 'city'
  | 'state'
  | 'institutionState'
  | 'source'
  | 'campaign'
  | 'product'
  | 'enquiryDate'
  | 'value'
  | 'notes';

const VALID_FIELD_KEYS = new Set<string>([
  'name', 'phone', 'institutionPhone', 'email', 'workEmail', 'institute',
  'designation', 'city', 'state', 'institutionState', 'source', 'campaign',
  'product', 'enquiryDate', 'value', 'notes',
]);

const STAGING_CHUNK_SIZE = 500;
const CONFIRM_CHUNK_SIZE = 500;
const INSERT_CHUNK_SIZE = 500;

export interface WorksheetDTO {
  id: string;
  batchId: string;
  sheetOrder: number;
  worksheetName: string;
  contentKind: 'data' | 'empty' | 'informational';
  selected: boolean;
  headerRowIndex: number;
  totalRows: number;
  totalColumns: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  processedRows: number;
  remainingRows: number;
  importedCount: number;
  matchedCount: number;
  skippedCount: number;
  failedCount: number;
  status: string;
  aiStatus: string;
  aiMessage: string;
  errorMessage: string;
  detectedColumns: Array<Record<string, unknown>>;
  columnMapping: Record<string, number>;
  unknownColumns: string[];
  warnings: string[];
  cleaningSummary: Array<Record<string, unknown>>;
}

export interface WorkbookSummaryDTO {
  totalWorksheets: number;
  dataWorksheets: number;
  emptyWorksheets: number;
  informationalWorksheets: number;
  selectedWorksheets: number;
  completedWorksheets: number;
  failedWorksheets: number;
  skippedWorksheets: number;
  totalRows: number;
  totalValidRows: number;
  totalInvalidRows: number;
  totalDuplicateRows: number;
  totalImportedRows: number;
  totalMatchedRows: number;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function cleanPrefixRules(val: string, rules: string[]): { value: string; matchedRule: string | null; warning?: string } {
  const s = String(val ?? '').trim();
  if (!s) return { value: '', matchedRule: null };
  for (const rule of rules) {
    const r = String(rule || '').trim();
    if (!r) continue;
    const escaped = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}\\s*`, 'i');
    if (re.test(s)) {
      const stripped = s.replace(re, '').trim();
      return { value: stripped, matchedRule: r };
    }
  }
  return { value: s, matchedRule: null };
}

function toDateStr(val: unknown): string {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3];
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const d = new Date(s);
  if (!isNaN(d.getTime()) && d.getFullYear() >= 1990 && d.getFullYear() <= 2100) {
    return d.toISOString().slice(0, 10);
  }
  return '';
}

function scoreHeaderRow(row: unknown[]): number {
  const hints = [
    'name', 'phone', 'mobile', 'tel', 'whatsapp', 'email', 'mail',
    'institute', 'institution', 'college', 'school', 'university', 'organization', 'company',
    'city', 'state', 'source', 'campaign', 'product', 'course', 'designation', 'date', 'remarks', 'notes',
    'contact', 'value', 'lead', 'status',
  ];
  let score = 0;
  let nonEmpty = 0;
  for (const cell of row || []) {
    const s = String(cell ?? '').trim().toLowerCase();
    if (!s) continue;
    nonEmpty++;
    if (s.length <= 60) {
      if (hints.some((h) => s.includes(h))) score += 4;
      if (/[a-z]/i.test(s) && !looksLikeEmail(s)) score += 0.5;
    }
  }
  if (nonEmpty <= 1) return 0;
  return score;
}

function detectHeaderRowIndex(rows: unknown[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const limit = Math.min(rows.length, 40);
  for (let i = 0; i < limit; i++) {
    const sc = scoreHeaderRow(rows[i] || []);
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }
  return bestScore >= 4 ? bestIdx : 0;
}

function rowHasAnyValue(row: unknown[] | undefined): boolean {
  if (!row || row.length === 0) return false;
  for (const c of row) {
    if (c !== null && c !== undefined && String(c).trim() !== '') return true;
  }
  return false;
}

function tokenNumber(tok: string | null | undefined): number {
  if (!tok) return 0;
  const m = tok.match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function formatToken(n: number): string {
  return `IAE-${String(n).padStart(4, '0')}`;
}

async function* streamCsvRows(filePath: string): AsyncGenerator<string[]> {
  const rs = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
  let buffer = '';
  let inQuotes = false;

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            q = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        q = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  for await (const rawLine of rl) {
    const line = buffer ? `${buffer}\n${rawLine}` : rawLine.replace(/^\uFEFF/, '');
    let quoteCount = 0;
    for (let i = 0; i < rawLine.length; i++) {
      if (rawLine[i] === '"') quoteCount++;
    }
    if (quoteCount % 2 === 1) inQuotes = !inQuotes;
    if (inQuotes) {
      buffer = line;
      continue;
    }
    buffer = '';
    yield parseLine(line);
  }
  if (buffer) {
    yield parseLine(buffer);
  }
}

export function loadWorkbookSafe(filePath: string, ext: string): XLSX.WorkBook {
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
  try {
    return xlsxRead(fileBuffer, {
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
}

export function serializeWorksheetDTO(ws: {
  id: string;
  batchId: string;
  sheetOrder: number;
  worksheetName: string;
  contentKind: string;
  selected: boolean;
  headerRowIndex: number;
  totalRows: number;
  totalColumns: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  processedRows: number;
  remainingRows: number;
  importedCount: number;
  matchedCount: number;
  skippedCount: number;
  failedCount: number;
  status: string;
  aiStatus: string;
  aiMessage: string;
  errorMessage: string;
  detectedColumnsJson: string;
  columnMappingJson: string;
  unknownColumnsJson: string;
  warningsJson: string;
  cleaningSummaryJson: string;
}): WorksheetDTO {
  return {
    id: ws.id,
    batchId: ws.batchId,
    sheetOrder: ws.sheetOrder,
    worksheetName: ws.worksheetName,
    contentKind: (ws.contentKind === 'empty' || ws.contentKind === 'informational' ? ws.contentKind : 'data'),
    selected: Boolean(ws.selected),
    headerRowIndex: ws.headerRowIndex,
    totalRows: ws.totalRows,
    totalColumns: ws.totalColumns,
    validRows: ws.validRows,
    invalidRows: ws.invalidRows,
    newCount: ws.newCount,
    existingCount: ws.existingCount,
    possibleDupCount: ws.possibleDupCount,
    inFileDupCount: ws.inFileDupCount,
    cleanedCellsCount: ws.cleanedCellsCount,
    processedRows: ws.processedRows,
    remainingRows: ws.remainingRows,
    importedCount: ws.importedCount,
    matchedCount: ws.matchedCount,
    skippedCount: ws.skippedCount,
    failedCount: ws.failedCount,
    status: ws.status,
    aiStatus: ws.aiStatus || 'not_run',
    aiMessage: ws.aiMessage || '',
    errorMessage: ws.errorMessage || '',
    detectedColumns: safeJsonParse(ws.detectedColumnsJson, []),
    columnMapping: safeJsonParse(ws.columnMappingJson, {}),
    unknownColumns: safeJsonParse(ws.unknownColumnsJson, []),
    warnings: safeJsonParse(ws.warningsJson, []),
    cleaningSummary: safeJsonParse(ws.cleaningSummaryJson, []),
  };
}

export function computeWorkbookSummary(worksheets: WorksheetDTO[]): WorkbookSummaryDTO {
  return worksheets.reduce<WorkbookSummaryDTO>(
    (acc, w) => {
      acc.totalWorksheets += 1;
      if (w.contentKind === 'data') acc.dataWorksheets += 1;
      else if (w.contentKind === 'empty') acc.emptyWorksheets += 1;
      else acc.informationalWorksheets += 1;
      if (w.selected) acc.selectedWorksheets += 1;
      if (w.status === 'completed' || w.status === 'completed_with_errors') acc.completedWorksheets += 1;
      if (w.status === 'failed') acc.failedWorksheets += 1;
      if (w.status === 'skipped') acc.skippedWorksheets += 1;
      acc.totalRows += w.totalRows;
      acc.totalValidRows += w.validRows;
      acc.totalInvalidRows += w.invalidRows;
      acc.totalDuplicateRows += w.existingCount + w.possibleDupCount + w.inFileDupCount;
      acc.totalImportedRows += w.importedCount;
      acc.totalMatchedRows += w.matchedCount;
      return acc;
    },
    {
      totalWorksheets: 0,
      dataWorksheets: 0,
      emptyWorksheets: 0,
      informationalWorksheets: 0,
      selectedWorksheets: 0,
      completedWorksheets: 0,
      failedWorksheets: 0,
      skippedWorksheets: 0,
      totalRows: 0,
      totalValidRows: 0,
      totalInvalidRows: 0,
      totalDuplicateRows: 0,
      totalImportedRows: 0,
      totalMatchedRows: 0,
    },
  );
}

interface MatchedLeadLite {
  id: string;
  token: string;
  name: string;
  phone: string;
  phoneKey: string;
  email: string;
  workEmail: string;
  institute: string;
  owner: string;
  sheetNames: string[];
}

async function lookupExistingMatches(items: Array<{
  phoneKey: string;
  email: string;
  workEmail: string;
  name: string;
  institute: string;
}>): Promise<{
  byPhone: Map<string, MatchedLeadLite>;
  byEmail: Map<string, MatchedLeadLite>;
  byNameInst: Map<string, MatchedLeadLite>;
}> {
  const phones = [...new Set(items.map((i) => i.phoneKey).filter((p) => p.length >= 8))];
  const emails = [...new Set(items.flatMap((i) => [i.email, i.workEmail]).filter(Boolean))];
  const names = [...new Set(items.filter((i) => i.name.length >= 3 && i.institute.length >= 4).map((i) => i.name))];

  const byPhone = new Map<string, MatchedLeadLite>();
  const byEmail = new Map<string, MatchedLeadLite>();
  const byNameInst = new Map<string, MatchedLeadLite>();

  const orClauses: Prisma.LeadWhereInput[] = [];
  if (phones.length > 0) orClauses.push({ phoneKey: { in: phones } });
  if (emails.length > 0) {
    orClauses.push({ email: { in: emails } });
    orClauses.push({ workEmail: { in: emails } });
  }
  if (names.length > 0 && names.length <= 250) {
    orClauses.push({ name: { in: names } });
  }
  if (orClauses.length === 0) return { byPhone, byEmail, byNameInst };

  const found = await prisma.lead.findMany({
    where: { isArchived: false, OR: orClauses },
    select: {
      id: true,
      token: true,
      name: true,
      phone: true,
      phoneKey: true,
      email: true,
      workEmail: true,
      institute: true,
      owner: true,
      sheetReferences: { select: { sheetName: true }, take: 5 },
    },
  });

  for (const r of found) {
    const lite: MatchedLeadLite = {
      id: r.id,
      token: r.token || '',
      name: r.name,
      phone: r.phone,
      phoneKey: r.phoneKey,
      email: r.email.toLowerCase(),
      workEmail: r.workEmail.toLowerCase(),
      institute: r.institute,
      owner: r.owner,
      sheetNames: r.sheetReferences.map((sr) => sr.sheetName),
    };
    if (lite.phoneKey && !byPhone.has(lite.phoneKey)) byPhone.set(lite.phoneKey, lite);
    if (lite.email && !byEmail.has(lite.email)) byEmail.set(lite.email, lite);
    if (lite.workEmail && !byEmail.has(lite.workEmail)) byEmail.set(lite.workEmail, lite);
    const nKey = lite.name.trim().toLowerCase();
    const iKey = normalizeInstitutionKey(lite.institute);
    if (nKey.length >= 3 && iKey.length >= 4) {
      const k = `${nKey}|${iKey}`;
      if (!byNameInst.has(k)) byNameInst.set(k, lite);
    }
  }
  return { byPhone, byEmail, byNameInst };
}

function classifyWorksheetContent(params: {
  dataRowCount: number;
  columnMapping: Record<string, number>;
  validRows: number;
  invalidRows: number;
}): 'data' | 'empty' | 'informational' {
  if (params.dataRowCount === 0) return 'empty';
  const hasContactMapping = Boolean(
    params.columnMapping.phone !== undefined ||
    params.columnMapping.email !== undefined ||
    params.columnMapping.workEmail !== undefined ||
    params.columnMapping.institutionPhone !== undefined,
  );
  // Content-based classification: NEVER exclude solely by tab name (e.g. "Read Me" / "Info")
  if (!hasContactMapping && params.validRows === 0) {
    return 'informational';
  }
  return 'data';
}

export async function analyzeSingleWorksheetData(params: {
  batchId: string;
  worksheetId: string;
  sheetOrder: number;
  worksheetName: string;
  productName: string;
  headerRowOverride?: number;
  mappingOverride?: Record<string, number | null | undefined>;
  cleaningRules: string[];
  templateFields?: TemplateFieldConfig[];
  iterateAllRows: () => AsyncGenerator<unknown[]>;
  firstRowsPreview: unknown[][];
  actor: PublicUserDTO;
  sheetId: string;
  sheetDisplayName: string;
}): Promise<{
  totalRows: number;
  totalColumns: number;
  validRows: number;
  invalidRows: number;
  newCount: number;
  existingCount: number;
  possibleDupCount: number;
  inFileDupCount: number;
  cleanedCellsCount: number;
  contentKind: 'data' | 'empty' | 'informational';
  status: string;
  aiStatus: string;
  aiMessage: string;
  detectedColumns: Array<Record<string, unknown>>;
  columnMapping: Record<string, number>;
  unknownColumns: string[];
  warnings: string[];
}> {
  const {
    batchId, worksheetId, worksheetName, productName, headerRowOverride,
    mappingOverride, cleaningRules, templateFields, iterateAllRows, firstRowsPreview,
  } = params;

  // Clear previously staged rows ONLY for this worksheet
  await prisma.importBatchRow.deleteMany({ where: { batchId, worksheetId } });

  const nonEmptyPreview = firstRowsPreview.filter(rowHasAnyValue);
  if (nonEmptyPreview.length === 0) {
    await prisma.importBatchWorksheet.update({
      where: { id: worksheetId },
      data: {
        contentKind: 'empty',
        selected: false,
        headerRowIndex: 0,
        totalRows: 0,
        totalColumns: 0,
        validRows: 0,
        invalidRows: 0,
        newCount: 0,
        existingCount: 0,
        possibleDupCount: 0,
        inFileDupCount: 0,
        cleanedCellsCount: 0,
        processedRows: 0,
        remainingRows: 0,
        status: 'empty',
        aiStatus: 'skipped',
        aiMessage: 'Worksheet is empty (no data rows detected).',
        errorMessage: '',
        detectedColumnsJson: '[]',
        columnMappingJson: '{}',
        unknownColumnsJson: '[]',
        warningsJson: JSON.stringify(['Empty worksheet — no data rows detected.']),
        cleaningSummaryJson: '[]',
      },
    });
    return {
      totalRows: 0,
      totalColumns: 0,
      validRows: 0,
      invalidRows: 0,
      newCount: 0,
      existingCount: 0,
      possibleDupCount: 0,
      inFileDupCount: 0,
      cleanedCellsCount: 0,
      contentKind: 'empty',
      status: 'empty',
      aiStatus: 'skipped',
      aiMessage: 'Worksheet is empty.',
      detectedColumns: [],
      columnMapping: {},
      unknownColumns: [],
      warnings: ['Empty worksheet — no data rows detected.'],
    };
  }

  const headerIdx =
    headerRowOverride !== undefined && headerRowOverride >= 0 && headerRowOverride < firstRowsPreview.length
      ? headerRowOverride
      : detectHeaderRowIndex(firstRowsPreview);

  const headerRow = (firstRowsPreview[headerIdx] || []) as unknown[];
  const sampleRawRows: unknown[][] = [];
  for (let i = headerIdx + 1; i < firstRowsPreview.length; i++) {
    if (rowHasAnyValue(firstRowsPreview[i])) {
      sampleRawRows.push(firstRowsPreview[i]);
      if (sampleRawRows.length >= 25) break;
    }
  }

  const width = Math.max(headerRow.length, ...sampleRawRows.map((r) => (r || []).length), 0);
  const headers = Array.from({ length: width }, (_, idx) => {
    const val = String(headerRow[idx] ?? '').trim();
    return val || `Column ${idx + 1}`;
  });
  const headerKeys = headers.map((h) => normalizeFieldKey(h));

  const sampleRowObjs: Array<Record<string, string>> = sampleRawRows.map((r) => {
    const obj: Record<string, string> = {};
    for (let c = 0; c < width; c++) {
      const cell = r[c];
      obj[headers[c]] = cell instanceof Date ? toDateStr(cell) : String(cell ?? '').trim();
    }
    return obj;
  });

  let manualHeaderMapping: Record<string, string | null> | undefined;
  if (mappingOverride) {
    manualHeaderMapping = {};
    for (const h of headers) manualHeaderMapping[h] = null;
    for (const [fk, colIdx] of Object.entries(mappingOverride)) {
      if (VALID_FIELD_KEYS.has(fk) && typeof colIdx === 'number' && colIdx >= 0 && colIdx < width) {
        manualHeaderMapping[headers[colIdx]] = fk;
      }
    }
  }

  const hybrid = await analyzeColumnsHybrid({
    headers,
    sampleRows: sampleRowObjs,
    manualMapping: manualHeaderMapping,
    useAi: !mappingOverride,
  });

  const columnMapping: Record<string, number> = {};
  const mappedColSet = new Set<number>();
  const detectedColumns = hybrid.detectedColumns.map((dc) => {
    const mappedTo = dc.suggestedField && VALID_FIELD_KEYS.has(dc.suggestedField) ? dc.suggestedField : null;
    if (mappedTo && columnMapping[mappedTo] === undefined && !mappedColSet.has(dc.index)) {
      columnMapping[mappedTo] = dc.index;
      mappedColSet.add(dc.index);
    }
    return {
      index: dc.index,
      header: dc.header,
      sample: dc.samples[0] || '',
      samples: dc.samples.slice(0, 5),
      dataType: dc.dataType,
      mappedTo,
      suggestedField: dc.suggestedField,
      confidence: dc.confidence,
      confidenceScore: dc.confidenceScore,
      source: dc.source,
      reason: dc.reason,
      warning: dc.warning || '',
      status: dc.status,
    };
  });

  const unknownColumns = headers.filter((_, idx) => !mappedColSet.has(idx) && !/^Column \d+$/.test(headers[idx]));

  const warnings: string[] = [];
  if (hybrid.conflicts.length > 0) {
    for (const cf of hybrid.conflicts) {
      warnings.push(`Multiple columns matched "${cf.field}": ${cf.headers.join(', ')}`);
    }
  }

  const seenPhone = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  const cleaningSummary: Array<Record<string, unknown>> = [];

  let totalRows = 0;
  let validRows = 0;
  let invalidRows = 0;
  let newCount = 0;
  let existingCount = 0;
  let possibleDupCount = 0;
  let inFileDupCount = 0;
  let cleanedCellsCount = 0;

  interface StagedTemp {
    rowNumber: number;
    errors: string[];
    warnings: string[];
    cleaned: boolean;
    phoneKey: string;
    email: string;
    workEmail: string;
    data: Record<string, string>;
    extraFields: Record<string, string>;
  }

  const flushChunk = async (chunk: StagedTemp[]) => {
    if (chunk.length === 0) return;
    const { byPhone, byEmail, byNameInst } = await lookupExistingMatches(
      chunk.map((c) => ({
        phoneKey: c.phoneKey,
        email: c.email,
        workEmail: c.workEmail,
        name: c.data.name,
        institute: c.data.institute,
      })),
    );

    const rowsToInsert: Prisma.ImportBatchRowCreateManyInput[] = [];
    for (const item of chunk) {
      let classification: 'new' | 'existing_match' | 'possible_duplicate' | 'in_file_duplicate' | 'invalid' = 'new';
      let matchReason = '';
      let matchedLead: MatchedLeadLite | null = null;
      let duplicateOfRow: number | null = null;

      if (item.errors.length > 0) {
        classification = 'invalid';
        invalidRows++;
      } else {
        validRows++;
        const pDup = item.phoneKey ? seenPhone.get(item.phoneKey) : undefined;
        const eDup = (item.email ? seenEmail.get(item.email) : undefined) ?? (item.workEmail ? seenEmail.get(item.workEmail) : undefined);
        if (pDup !== undefined) {
          classification = 'in_file_duplicate';
          duplicateOfRow = pDup;
          matchReason = `Duplicate phone inside worksheet "${worksheetName}" (matches row ${pDup})`;
          inFileDupCount++;
        } else if (eDup !== undefined) {
          classification = 'in_file_duplicate';
          duplicateOfRow = eDup;
          matchReason = `Duplicate email inside worksheet "${worksheetName}" (matches row ${eDup})`;
          inFileDupCount++;
        } else {
          if (item.phoneKey) seenPhone.set(item.phoneKey, item.rowNumber);
          if (item.email) seenEmail.set(item.email, item.rowNumber);
          if (item.workEmail) seenEmail.set(item.workEmail, item.rowNumber);

          const exPhone = item.phoneKey ? byPhone.get(item.phoneKey) : undefined;
          const exEmail = (item.email ? byEmail.get(item.email) : undefined) ?? (item.workEmail ? byEmail.get(item.workEmail) : undefined);
          const nKey = item.data.name.trim().toLowerCase();
          const iKey = normalizeInstitutionKey(item.data.institute);
          const exNameInst = nKey.length >= 3 && iKey.length >= 4 ? byNameInst.get(`${nKey}|${iKey}`) : undefined;

          if (exPhone || exEmail) {
            matchedLead = exPhone || exEmail || null;
            classification = 'existing_match';
            matchReason = exPhone ? 'Matched existing central lead by phone' : 'Matched existing central lead by email';
            existingCount++;
          } else if (exNameInst) {
            matchedLead = exNameInst;
            classification = 'possible_duplicate';
            matchReason = 'Possible duplicate: exact name & institution with different contact info';
            possibleDupCount++;
          } else {
            classification = 'new';
            newCount++;
          }
        }
      }

      const previewObj = {
        rowNumber: item.rowNumber,
        worksheetId,
        worksheetName,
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
        conflicts: [],
        duplicateOfRow,
        cleaned: item.cleaned,
        data: item.data,
        extraFields: item.extraFields,
      };

      rowsToInsert.push({
        batchId,
        worksheetId,
        rowNumber: item.rowNumber,
        classification,
        valid: previewObj.valid,
        cleaned: item.cleaned,
        phoneKey: item.phoneKey,
        emailKey: item.email || item.workEmail || '',
        matchedLeadId: previewObj.matchedLeadId,
        duplicateOfRow,
        rowJson: JSON.stringify(previewObj),
      });
    }

    await prisma.importBatchRow.createMany({ data: rowsToInsert });
    totalRows += chunk.length;
  };

  let rawIdx = 0;
  let chunk: StagedTemp[] = [];
  for await (const rawRow of iterateAllRows()) {
    const idx = rawIdx++;
    if (idx <= headerIdx) continue;
    if (!rowHasAnyValue(rawRow)) continue;

    const rowNumber = idx + 1;
    const errors: string[] = [];
    const rowWarnings: string[] = [];
    let rowCleaned = false;

    const getField = (fk: ImportFieldKey): { raw: string; cleaned: string } => {
      const colIdx = columnMapping[fk];
      if (colIdx === undefined) return { raw: '', cleaned: '' };
      const cell = rawRow[colIdx];
      if (cell instanceof Date) {
        const ds = toDateStr(cell);
        return { raw: ds, cleaned: ds };
      }
      const rawStr = String(cell ?? '').trim();
      if (!rawStr) return { raw: '', cleaned: '' };
      if (fk === 'enquiryDate') {
        const ds = toDateStr(rawStr);
        if (!ds) rowWarnings.push(`Unrecognized enquiry date "${rawStr}" — left blank.`);
        return { raw: rawStr, cleaned: ds };
      }
      const res = cleanPrefixRules(rawStr, cleaningRules);
      if (res.matchedRule && res.value !== rawStr) {
        cleanedCellsCount++;
        rowCleaned = true;
        if (cleaningSummary.length < 100) {
          cleaningSummary.push({
            rowNumber,
            column: headers[colIdx] || fk,
            field: fk,
            rawValue: rawStr,
            cleanedValue: res.value,
            rule: res.matchedRule,
          });
        }
      }
      return { raw: rawStr, cleaned: res.value };
    };

    const nameF = getField('name');
    const phoneF = getField('phone');
    const instPhoneF = getField('institutionPhone');
    const emailF = getField('email');
    const workEmailF = getField('workEmail');
    const instituteF = getField('institute');
    const designationF = getField('designation');
    const cityF = getField('city');
    const stateF = getField('state');
    const instStateF = getField('institutionState');
    const sourceF = getField('source');
    const campaignF = getField('campaign');
    const productF = getField('product');
    const enquiryDateF = getField('enquiryDate');
    const valueF = getField('value');
    const notesF = getField('notes');

    const extraFields: Record<string, string> = {};
    for (let c = 0; c < width; c++) {
      if (mappedColSet.has(c)) continue;
      const cellVal = rawRow[c];
      if (cellVal === undefined || cellVal === null || String(cellVal).trim() === '') continue;
      extraFields[headers[c]] = cellVal instanceof Date ? toDateStr(cellVal) : String(cellVal).trim();
    }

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

    const email = normalizeEmailValue(emailF.cleaned);
    if (email && !looksLikeEmail(email)) errors.push(`Invalid email address "${emailF.cleaned}".`);
    const workEmail = normalizeEmailValue(workEmailF.cleaned);
    if (workEmail && !looksLikeEmail(workEmail)) errors.push(`Invalid work email address "${workEmailF.cleaned}".`);
    if (!pk && !email && !workEmail) errors.push('Missing both phone number and email address.');

    // Optional template validation
    if (templateFields && templateFields.length > 0) {
      for (const tf of templateFields.filter((f) => f.active !== false && f.required)) {
        const matchIdx = headerKeys.findIndex(
          (hk) =>
            hk === normalizeFieldKey(tf.fieldKey) ||
            hk === normalizeFieldKey(tf.fieldName) ||
            hk === normalizeFieldKey(tf.displayName),
        );
        const val = matchIdx >= 0 ? String(rawRow[matchIdx] ?? '').trim() : '';
        if (!val) errors.push(`Template required field "${tf.displayName || tf.fieldName}" is empty.`);
      }
    }

    chunk.push({
      rowNumber,
      errors,
      warnings: rowWarnings,
      cleaned: rowCleaned,
      phoneKey: pk,
      email,
      workEmail,
      data: {
        name: nameF.cleaned,
        phone: formattedPhone,
        rawPhone: phoneF.raw,
        institutionPhone: instPhoneF.cleaned ? formatPhoneDisplay(instPhoneF.cleaned) : '',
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
    }
  }
  if (chunk.length > 0) await flushChunk(chunk);

  const contentKind = classifyWorksheetContent({
    dataRowCount: totalRows,
    columnMapping,
    validRows,
    invalidRows,
  });

  if (contentKind === 'informational') {
    warnings.push(
      'This worksheet appears to contain informational/non-lead content (no contact fields detected). It is excluded by default — select it manually if you want to import it.',
    );
  }

  const wsStatus =
    contentKind === 'empty'
      ? 'empty'
      : contentKind === 'informational'
        ? 'informational'
        : validRows === 0 && totalRows > 0
          ? 'validation_failed'
          : hybrid.hasUncertainMappings || hybrid.conflicts.length > 0
            ? 'mapping_required'
            : 'ready_for_confirmation';

  // Preserve previous user selection when re-mapping; default select only 'data' worksheets on first analysis
  const existingWs = await prisma.importBatchWorksheet.findUnique({ where: { id: worksheetId }, select: { selected: true, status: true } });
  const shouldSelect = mappingOverride !== undefined && existingWs
    ? existingWs.selected
    : contentKind === 'data';

  await prisma.importBatchWorksheet.update({
    where: { id: worksheetId },
    data: {
      contentKind,
      selected: shouldSelect,
      headerRowIndex: headerIdx,
      totalRows,
      totalColumns: width,
      validRows,
      invalidRows,
      newCount,
      existingCount,
      possibleDupCount,
      inFileDupCount,
      cleanedCellsCount,
      processedRows: totalRows,
      remainingRows: 0,
      status: wsStatus,
      aiStatus: hybrid.aiStatus,
      aiMessage: hybrid.aiMessage,
      errorMessage: '',
      detectedColumnsJson: JSON.stringify(detectedColumns),
      columnMappingJson: JSON.stringify(columnMapping),
      unknownColumnsJson: JSON.stringify(unknownColumns),
      warningsJson: JSON.stringify(warnings),
      cleaningSummaryJson: JSON.stringify(cleaningSummary),
    },
  });

  if (unknownColumns.length > 0 && contentKind === 'data') {
    await columnConfigService
      .detectAndRegisterUploadedFields({
        headers: unknownColumns,
        sheetId: params.sheetId,
        sheetName: `${params.sheetDisplayName} (${worksheetName})`,
        actorId: params.actor.id,
      })
      .catch(() => {});
  }

  return {
    totalRows,
    totalColumns: width,
    validRows,
    invalidRows,
    newCount,
    existingCount,
    possibleDupCount,
    inFileDupCount,
    cleanedCellsCount,
    contentKind,
    status: wsStatus,
    aiStatus: hybrid.aiStatus,
    aiMessage: hybrid.aiMessage,
    detectedColumns,
    columnMapping,
    unknownColumns,
    warnings,
  };
}

export async function syncBatchAggregatesFromWorksheets(batchId: string) {
  const worksheets = await prisma.importBatchWorksheet.findMany({
    where: { batchId },
    orderBy: { sheetOrder: 'asc' },
  });
  if (worksheets.length === 0) return;

  const dataOrSelected = worksheets.filter((w) => w.selected || w.contentKind === 'data');
  const sumSource = dataOrSelected.length > 0 ? dataOrSelected : worksheets;
  const primary = worksheets.find((w) => w.contentKind === 'data') || worksheets[0];

  const totalRows = sumSource.reduce((s, w) => s + w.totalRows, 0);
  const validRows = sumSource.reduce((s, w) => s + w.validRows, 0);
  const invalidRows = sumSource.reduce((s, w) => s + w.invalidRows, 0);
  const newCount = sumSource.reduce((s, w) => s + w.newCount, 0);
  const existingCount = sumSource.reduce((s, w) => s + w.existingCount, 0);
  const possibleDupCount = sumSource.reduce((s, w) => s + w.possibleDupCount, 0);
  const inFileDupCount = sumSource.reduce((s, w) => s + w.inFileDupCount, 0);
  const cleanedCellsCount = sumSource.reduce((s, w) => s + w.cleanedCellsCount, 0);

  const anyNeedsMapping = worksheets.some((w) => w.selected && w.status === 'mapping_required');
  const anyReady = worksheets.some((w) => w.selected && w.status === 'ready_for_confirmation');
  const progressStage =
    totalRows === 0 || (validRows === 0 && !anyReady && !anyNeedsMapping)
      ? 'validation_failed'
      : anyNeedsMapping
        ? 'mapping_required'
        : 'ready_for_confirmation';

  const batch = await prisma.importBatch.findUnique({ where: { id: batchId }, select: { sheetId: true } });
  await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      sheetTabName: primary.worksheetName,
      headerRowIndex: primary.headerRowIndex,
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
      aiStatus: primary.aiStatus,
      aiMessage: primary.aiMessage,
      detectedColumnsJson: primary.detectedColumnsJson,
      columnMappingJson: primary.columnMappingJson,
      unknownColumnsJson: primary.unknownColumnsJson,
      warningsJson: primary.warningsJson,
      cleaningSummaryJson: primary.cleaningSummaryJson,
      progressStage,
    },
  });
  if (batch?.sheetId) {
    await prisma.sheet.update({
      where: { id: batch.sheetId },
      data: { totalRows, validRows, invalidRows },
    });
  }
}

export async function analyzeWorkbookAllWorksheets(params: {
  batchId: string;
  filePath: string;
  ext: string;
  headerRowOverride?: number;
  actor: PublicUserDTO;
  ipAddress?: string;
}) {
  const { batchId, filePath, ext, headerRowOverride, actor, ipAddress = '' } = params;
  const startedAt = new Date();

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

  const settings = await settingsService.getSettings();
  const cleaningRules = settings.cleaningRules?.length ? settings.cleaningRules : ['p:', 'f:', 'tel:', 'mob:', 'ph:'];

  let templateFields: TemplateFieldConfig[] | undefined;
  if (batch.templateVersionId) {
    const ver = await prisma.sheetTemplateVersion.findUnique({ where: { id: batch.templateVersionId } });
    if (ver) templateFields = safeJsonParse<TemplateFieldConfig[]>(ver.fieldsJson, []);
  }

  // Clear previous staged rows and worksheet records when re-analyzing the entire workbook from scratch
  await prisma.importBatchRow.deleteMany({ where: { batchId } });
  await prisma.importBatchWorksheet.deleteMany({ where: { batchId } });

  if (ext === '.csv') {
    const firstRows: unknown[][] = [];
    for await (const row of streamCsvRows(filePath)) {
      firstRows.push(row);
      if (firstRows.length >= 40) break;
    }
    const ws = await prisma.importBatchWorksheet.create({
      data: {
        batchId,
        sheetOrder: 0,
        worksheetName: 'CSV',
        status: 'analysing',
      },
    });
    await analyzeSingleWorksheetData({
      batchId,
      worksheetId: ws.id,
      sheetOrder: 0,
      worksheetName: 'CSV',
      productName: batch.product?.name || '',
      headerRowOverride,
      cleaningRules,
      templateFields,
      firstRowsPreview: firstRows,
      iterateAllRows: () => streamCsvRows(filePath),
      actor,
      sheetId: batch.sheetId,
      sheetDisplayName: batch.sheet.name,
    });
  } else {
    const workbook = loadWorkbookSafe(filePath, ext);
    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      throw Object.assign(new Error('The uploaded file contains no readable worksheets.'), { status: 400 });
    }

    for (let order = 0; order < workbook.SheetNames.length; order++) {
      const sheetName = workbook.SheetNames[order];
      const worksheet = workbook.Sheets[sheetName];
      const rawRows = worksheet
        ? XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '', raw: true })
        : [];
      const firstRows = rawRows.slice(0, 40);

      const wsRecord = await prisma.importBatchWorksheet.create({
        data: {
          batchId,
          sheetOrder: order,
          worksheetName: sheetName,
          status: 'analysing',
        },
      });

      await analyzeSingleWorksheetData({
        batchId,
        worksheetId: wsRecord.id,
        sheetOrder: order,
        worksheetName: sheetName,
        productName: batch.product?.name || '',
        headerRowOverride: order === 0 ? headerRowOverride : undefined,
        cleaningRules,
        templateFields,
        firstRowsPreview: firstRows,
        async *iterateAllRows() {
          for (let i = 0; i < rawRows.length; i++) {
            yield rawRows[i] || [];
          }
        },
        actor,
        sheetId: batch.sheetId,
        sheetDisplayName: batch.sheet.name,
      });
    }
  }

  await syncBatchAggregatesFromWorksheets(batchId);
  const updatedBatch = await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      status: 'awaiting_confirmation',
      previewRowsJson: '[]',
      errorMessage: '',
      jobFinishedAt: new Date(),
    },
  });
  await prisma.sheet.update({
    where: { id: batch.sheetId },
    data: { importStatus: 'awaiting_confirmation' },
  });

  await auditService.log({
    event: 'import_preview_generated',
    module: 'imports',
    recordId: batchId,
    actorUserId: actor.id,
    actorEmail: actor.email,
    newValue: {
      batchCode: batch.batchCode,
      totalRows: updatedBatch.totalRows,
      validRows: updatedBatch.validRows,
      invalidRows: updatedBatch.invalidRows,
    },
    ipAddress,
  });
}

export async function confirmMultiWorksheetImport(params: {
  batchId: string;
  onlyWorksheetId?: string;
  existingAction: 'merge_empty' | 'skip_existing';
  includePossibleDuplicates: boolean;
  idempotencyKey?: string;
  actor: PublicUserDTO;
  ipAddress?: string;
}) {
  const { batchId, onlyWorksheetId, existingAction, includePossibleDuplicates, idempotencyKey, actor, ipAddress = '' } = params;

  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { sheet: true, product: true },
  });
  if (!batch) return;

  const allWorksheets = await prisma.importBatchWorksheet.findMany({
    where: { batchId },
    orderBy: { sheetOrder: 'asc' },
  });

  const targetWorksheets = onlyWorksheetId
    ? allWorksheets.filter((w) => w.id === onlyWorksheetId)
    : allWorksheets.filter((w) => w.selected && w.contentKind !== 'empty');

  if (!onlyWorksheetId) {
    // Mark non-selected worksheets clearly as skipped
    const skippedIds = allWorksheets.filter((w) => !w.selected && w.status !== 'completed').map((w) => w.id);
    if (skippedIds.length > 0) {
      await prisma.importBatchWorksheet.updateMany({
        where: { id: { in: skippedIds } },
        data: { status: 'skipped', remainingRows: 0 },
      });
    }
  }

  await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      status: 'importing',
      progressStage: 'importing',
      errorMessage: '',
      jobStartedAt: new Date(),
      jobFinishedAt: null,
    },
  });

  const tz = await settingsService.getTimezone();
  const today = todayInTimezone(tz);

  // Shared high-watermarks & caches across all worksheets in this workbook
  const tokenRows = await prisma.lead.findMany({ select: { token: true } });
  let maxTok = 0;
  for (const r of tokenRows) {
    const n = tokenNumber(r.token);
    if (n > maxTok) maxTok = n;
  }

  const instRows = await prisma.institution.findMany({ select: { id: true, nameKey: true, institutionCode: true } });
  const instByKey = new Map(instRows.map((r) => [r.nameKey, r.id]));
  let maxInstCode = 0;
  for (const r of instRows) {
    const m = r.institutionCode.match(/(\d+)$/);
    if (m) maxInstCode = Math.max(maxInstCode, Number(m[1]));
  }

  const campaignRows = await prisma.campaign.findMany({ select: { id: true, name: true } });
  const campaignByName = new Map(campaignRows.map((c) => [c.name.trim(), c.id]));

  const activeProducts = await prisma.product.findMany({ where: { active: true }, select: { id: true, name: true, nameKey: true } });
  const activeProductByKey = new Map(activeProducts.map((p) => [p.nameKey, p]));
  const resolveProduct = (rowProduct: string): { product: string; productId: string | null } => {
    if (batch.productId && batch.product?.name) return { product: batch.product.name, productId: batch.productId };
    const t = String(rowProduct || '').trim();
    if (!t) return { product: '', productId: null };
    const m = activeProductByKey.get(t.toLowerCase().replace(/\s+/g, ' '));
    return m ? { product: m.name, productId: m.id } : { product: t, productId: null };
  };

  const existingRefs = await prisma.leadSheetReference.findMany({
    where: { batchId },
    select: { sheetRefId: true },
  });
  const alreadyImportedRefIds = new Set(existingRefs.map((r) => r.sheetRefId));

  let totalAdded = 0;
  let totalMatched = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;
  let totalFailed = 0;
  let failedWorksheetsCount = 0;
  const errorDetails: string[] = [];

  for (const ws of targetWorksheets) {
    // Already completed worksheet — skip safely for idempotency
    if (!onlyWorksheetId && ws.status === 'completed') {
      totalAdded += ws.importedCount;
      totalMatched += ws.matchedCount;
      continue;
    }

    let wsAdded = ws.importedCount;
    let wsMatched = ws.matchedCount;
    let wsSkipped = 0;
    let wsFailed = 0;
    let wsProcessed = 0;
    const wsErrors: string[] = [];

    try {
      await prisma.importBatchWorksheet.update({
        where: { id: ws.id },
        data: { status: 'importing', errorMessage: '', remainingRows: ws.totalRows },
      });

      // Learn approved mappings for this worksheet
      try {
        const detected = safeJsonParse<Array<{ header?: string; mappedTo?: string | null }>>(ws.detectedColumnsJson, []);
        const approved: Record<string, string | null> = {};
        for (const d of detected) {
          if (d.header && d.mappedTo && VALID_FIELD_KEYS.has(d.mappedTo)) approved[d.header] = d.mappedTo;
        }
        if (Object.keys(approved).length > 0) await recordApprovedMappings(approved, actor.id);
      } catch {
        // non-blocking
      }

      let lastRowNum = 0;
      while (true) {
        const staged = await prisma.importBatchRow.findMany({
          where: { batchId, worksheetId: ws.id, rowNumber: { gt: lastRowNum } },
          orderBy: { rowNumber: 'asc' },
          take: CONFIRM_CHUNK_SIZE,
        });
        if (staged.length === 0) break;
        lastRowNum = staged[staged.length - 1].rowNumber;

        const parsedRows = staged
          .map((s) => safeJsonParse<{
            rowNumber: number;
            classification: string;
            matchedLeadId: string | null;
            data: Record<string, string>;
            extraFields?: Record<string, string>;
          } | null>(s.rowJson, null))
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        // Cache campaigns & institutions
        for (const row of parsedRows) {
          if (row.classification === 'invalid' || row.classification === 'in_file_duplicate') continue;
          const campName = String(row.data.campaign || '').trim();
          if (campName && !campaignByName.has(campName)) {
            const c = await prisma.campaign.upsert({
              where: { name: campName },
              update: {},
              create: { name: campName, source: String(row.data.source || '') },
            }).catch(() => null);
            if (c) campaignByName.set(campName, c.id);
          }
          const instName = String(row.data.institute || '').trim();
          const instKey = normalizeInstitutionKey(instName);
          if (instName && instKey && !instByKey.has(instKey)) {
            maxInstCode++;
            const ins = await prisma.institution.upsert({
              where: { nameKey: instKey },
              update: {},
              create: {
                institutionCode: `INS-${String(maxInstCode).padStart(4, '0')}`,
                name: instName,
                nameKey: instKey,
                city: String(row.data.city || ''),
                state: String(row.data.institutionState || ''), // NEVER copy Lead.state!
                createdById: actor.id,
                updatedById: actor.id,
              },
            }).catch(() => null);
            if (ins) instByKey.set(instKey, ins.id);
          }
        }

        const leadsToCreate: Prisma.LeadCreateManyInput[] = [];
        const refsToCreate: Prisma.LeadSheetReferenceCreateManyInput[] = [];
        const activitiesToCreate: Prisma.ActivityCreateManyInput[] = [];

        const existingIds = [...new Set(parsedRows.filter((r) => r.classification === 'existing_match' && r.matchedLeadId).map((r) => r.matchedLeadId!))];
        const existingLeadMap = new Map<string, Record<string, unknown>>();
        if (existingIds.length > 0) {
          const found = await prisma.lead.findMany({ where: { id: { in: existingIds } } });
          for (const f of found) existingLeadMap.set(f.id, f as unknown as Record<string, unknown>);
        }

        for (const row of parsedRows) {
          wsProcessed++;
          const wsSlug = ws.worksheetName.length > 60
            ? `${ws.worksheetName.slice(0, 50)}_${crypto.createHash('sha1').update(ws.worksheetName).digest('hex').slice(0, 6)}`
            : ws.worksheetName;
          const refId = `WS${ws.sheetOrder}:${wsSlug}:R${row.rowNumber}`;
          if (alreadyImportedRefIds.has(refId)) {
            wsSkipped++;
            continue;
          }
          if (row.classification === 'invalid' || row.classification === 'in_file_duplicate') {
            wsSkipped++;
            continue;
          }
          if (row.classification === 'possible_duplicate' && !includePossibleDuplicates) {
            wsSkipped++;
            continue;
          }

          if (row.classification === 'existing_match' && row.matchedLeadId) {
            const existing = existingLeadMap.get(row.matchedLeadId);
            if (!existing) {
              wsFailed++;
              if (wsErrors.length < 25) wsErrors.push(`Row ${row.rowNumber}: Matched lead no longer exists.`);
              continue;
            }
            wsMatched++;
            if (existingAction === 'merge_empty') {
              const patch: Record<string, string | null> = {};
              for (const fk of ['email', 'workEmail', 'institute', 'institutionPhone', 'designation', 'city', 'state', 'institutionState', 'source', 'campaign', 'value']) {
                if (!String(existing[fk] || '') && row.data[fk]) patch[fk] = row.data[fk];
              }
              const extraEntries = Object.entries(row.extraFields || {}).filter(([, v]) => Boolean(v));
              if (extraEntries.length > 0) {
                const curCustom = parseCustomFieldsJson(String(existing.customFieldsJson || '{}'));
                let changed = false;
                for (const [k, v] of extraEntries) {
                  const nk = normalizeFieldKey(k);
                  if (nk && !curCustom[nk]) {
                    curCustom[nk] = v;
                    changed = true;
                  }
                }
                if (changed) patch.customFieldsJson = JSON.stringify(curCustom);
              }
              if (Object.keys(patch).length > 0) {
                await prisma.lead.update({ where: { id: row.matchedLeadId }, data: patch });
                totalUpdated++;
              }
            }
            refsToCreate.push({
              leadId: row.matchedLeadId,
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

          // New lead creation (PART 1: nextFollowUp ALWAYS '', PART 7: never fabricate name or enquiryDate!)
          const pk = normalizePhoneKey(row.data.phone);
          const leadId = `L_${crypto.randomBytes(6).toString('hex')}`;
          maxTok++;
          const token = formatToken(maxTok);
          const resolvedProd = resolveProduct(row.data.product || '');
          const instKey = normalizeInstitutionKey(row.data.institute || '');
          const customObj: Record<string, string> = {};
          for (const [k, v] of Object.entries(row.extraFields || {})) {
            if (!v) continue;
            const nk = normalizeFieldKey(k);
            if (nk) customObj[nk] = v;
          }
          // Store source worksheet identity cleanly inside customFields for auditability
          customObj._source_worksheet = ws.worksheetName;
          customObj._source_worksheet_order = String(ws.sheetOrder + 1);

          leadsToCreate.push({
            id: leadId,
            token,
            name: row.data.name || '',
            phone: row.data.phone || '',
            phoneKey: pk,
            institutionPhone: row.data.institutionPhone || '',
            email: row.data.email || '',
            workEmail: row.data.workEmail || '',
            institute: row.data.institute || '',
            designation: row.data.designation || '',
            city: row.data.city || '',
            state: row.data.state || '',
            institutionState: row.data.institutionState || '',
            source: row.data.source || '',
            campaign: row.data.campaign || '',
            product: resolvedProd.product,
            productId: resolvedProd.productId,
            institutionId: instKey ? instByKey.get(instKey) || null : null,
            campaignId: row.data.campaign ? campaignByName.get(row.data.campaign.trim()) || null : null,
            owner: '',
            status: 'New',
            enquiryDate: row.data.enquiryDate || '',
            nextFollowUp: '', // NEVER auto-generated on import!
            value: row.data.value || '',
            enquiry: row.data.notes || '',
            customFieldsJson: JSON.stringify(customObj),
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

          activitiesToCreate.push({
            leadId,
            at: today,
            by: actor.name,
            ownerUserId: actor.id,
            actorRole: actor.role,
            ch: 'Import',
            activityType: 'lead_imported',
            oldValue: '',
            newValue: ws.worksheetName,
            sourceSheetId: batch.sheetId,
            sourceSheetName: batch.sheet.name,
            productName: resolvedProd.product,
            campaignName: row.data.campaign || '',
            sourceEventKey: `imp:${batch.id}:${refId}`,
            text: `Imported from "${batch.originalFilename}" · Worksheet [${ws.sheetOrder + 1}] "${ws.worksheetName}" (row ${row.rowNumber})`,
          });

          alreadyImportedRefIds.add(refId);
          wsAdded++;
        }

        for (let i = 0; i < leadsToCreate.length; i += INSERT_CHUNK_SIZE) {
          await prisma.lead.createMany({ data: leadsToCreate.slice(i, i + INSERT_CHUNK_SIZE) });
        }
        for (let i = 0; i < refsToCreate.length; i += INSERT_CHUNK_SIZE) {
          await prisma.leadSheetReference.createMany({ data: refsToCreate.slice(i, i + INSERT_CHUNK_SIZE) });
        }
        for (let i = 0; i < activitiesToCreate.length; i += INSERT_CHUNK_SIZE) {
          await prisma.activity.createMany({ data: activitiesToCreate.slice(i, i + INSERT_CHUNK_SIZE) });
        }

        await prisma.importBatchWorksheet.update({
          where: { id: ws.id },
          data: {
            processedRows: wsProcessed,
            remainingRows: Math.max(0, ws.totalRows - wsProcessed),
            importedCount: wsAdded,
            matchedCount: wsMatched,
            skippedCount: wsSkipped,
            failedCount: wsFailed,
          },
        });
      }

      const wsFinalStatus = wsFailed > 0 ? 'completed_with_errors' : 'completed';
      await prisma.importBatchWorksheet.update({
        where: { id: ws.id },
        data: {
          status: wsFinalStatus,
          processedRows: ws.totalRows,
          remainingRows: 0,
          importedCount: wsAdded,
          matchedCount: wsMatched,
          skippedCount: wsSkipped,
          failedCount: wsFailed,
          errorMessage: wsErrors.length > 0 ? wsErrors.slice(0, 5).join(' | ') : '',
        },
      });
    } catch (wsErr) {
      failedWorksheetsCount++;
      const msg = (wsErr as Error).message || `Worksheet "${ws.worksheetName}" failed during import.`;
      wsErrors.push(msg);
      errorDetails.push(`Worksheet "${ws.worksheetName}": ${msg}`);
      await prisma.importBatchWorksheet.update({
        where: { id: ws.id },
        data: {
          status: 'failed',
          failedCount: Math.max(1, wsFailed),
          errorMessage: msg,
        },
      });
    }

    totalAdded += wsAdded;
    totalMatched += wsMatched;
    totalSkipped += wsSkipped;
    totalFailed += wsFailed;
    if (wsErrors.length > 0 && errorDetails.length < 40) {
      errorDetails.push(...wsErrors.slice(0, 5).map((e) => `[${ws.worksheetName}] ${e}`));
    }
  }

  // Re-aggregate final status across ALL worksheets in the workbook
  const refreshedWs = await prisma.importBatchWorksheet.findMany({ where: { batchId } });
  const sumAdded = refreshedWs.reduce((s, w) => s + w.importedCount, 0);
  const sumMatched = refreshedWs.reduce((s, w) => s + w.matchedCount, 0);
  const sumSkipped = refreshedWs.reduce((s, w) => s + w.skippedCount, 0);
  const sumFailed = refreshedWs.reduce((s, w) => s + w.failedCount, 0);
  const anyWsFailed = refreshedWs.some((w) => w.status === 'failed');
  const anyWsCompletedWithErr = refreshedWs.some((w) => w.status === 'completed_with_errors');
  const anyWsSucceeded = refreshedWs.some((w) => w.status === 'completed' || w.status === 'completed_with_errors');

  const totalEligible = sumAdded + sumMatched;
  const nextStatus = anyWsFailed && !anyWsSucceeded
    ? 'import_failed'
    : totalEligible > 0
      ? 'allocation_pending'
      : 'confirmed';
  const progressStage = anyWsFailed
    ? anyWsSucceeded
      ? 'completed_with_errors'
      : 'failed'
    : anyWsCompletedWithErr
      ? 'completed_with_errors'
      : 'completed';

  const confirmResult = {
    added: sumAdded,
    matchedExisting: sumMatched,
    updatedExisting: totalUpdated,
    skipped: sumSkipped,
    failed: sumFailed,
    totalEligible,
    existingAction,
    includePossibleDuplicates,
    errorDetails: errorDetails.slice(0, 25),
    confirmedAt: new Date().toISOString(),
  };

  await prisma.$transaction(async (tx) => {
    await tx.importBatch.update({
      where: { id: batchId },
      data: {
        status: nextStatus,
        progressStage,
        processedRows: batch.totalRows,
        remainingRows: 0,
        confirmedById: actor.id,
        confirmedByName: actor.name,
        confirmedAt: new Date(),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        confirmResultJson: JSON.stringify(confirmResult),
        errorMessage: anyWsFailed
          ? `${failedWorksheetsCount || refreshedWs.filter((w) => w.status === 'failed').length} worksheet(s) failed during import. Succeeded worksheets were preserved.`
          : sumFailed > 0
            ? `${sumFailed} row(s) had errors during import.`
            : '',
        jobFinishedAt: new Date(),
      },
    });
    await tx.sheet.update({
      where: { id: batch.sheetId },
      data: {
        importStatus: nextStatus,
        status: batch.sheet.status === 'draft' && anyWsSucceeded ? 'submitted' : batch.sheet.status,
        submittedRows: totalEligible,
      },
    });
  });

  await auditService.log({
    event: anyWsFailed && !anyWsSucceeded ? 'import_confirmation_failed' : 'import_confirmed',
    module: 'imports',
    recordId: batchId,
    actorUserId: actor.id,
    actorEmail: actor.email,
    newValue: {
      batchCode: batch.batchCode,
      worksheetsProcessed: targetWorksheets.length,
      added: sumAdded,
      matchedExisting: sumMatched,
      failed: sumFailed,
      anyWsFailed,
    },
    ipAddress,
  });

  return { added: totalAdded, matched: totalMatched, skipped: totalSkipped, failed: totalFailed, progressStage };
}

export async function reprocessSingleWorksheet(params: {
  batchId: string;
  worksheetId: string;
  filePath: string;
  ext: string;
  headerRowOverride?: number;
  mappingOverride: Record<string, number | null | undefined>;
  actor: PublicUserDTO;
}) {
  const { batchId, worksheetId, filePath, ext, headerRowOverride, mappingOverride, actor } = params;

  const batch = await prisma.importBatch.findUnique({
    where: { id: batchId },
    include: { product: true, sheet: true },
  });
  if (!batch) throw Object.assign(new Error('Import batch not found.'), { status: 404 });

  const ws = await prisma.importBatchWorksheet.findFirst({
    where: { id: worksheetId, batchId },
  });
  if (!ws) throw Object.assign(new Error('Worksheet not found in this import batch.'), { status: 404 });

  const settings = await settingsService.getSettings();
  const cleaningRules = settings.cleaningRules?.length ? settings.cleaningRules : ['p:', 'f:', 'tel:', 'mob:', 'ph:'];

  let templateFields: TemplateFieldConfig[] | undefined;
  if (batch.templateVersionId) {
    const ver = await prisma.sheetTemplateVersion.findUnique({ where: { id: batch.templateVersionId } });
    if (ver) templateFields = safeJsonParse<TemplateFieldConfig[]>(ver.fieldsJson, []);
  }

  await prisma.importBatchWorksheet.update({
    where: { id: ws.id },
    data: { status: 'analysing', errorMessage: '' },
  });

  if (ext === '.csv') {
    const firstRows: unknown[][] = [];
    for await (const row of streamCsvRows(filePath)) {
      firstRows.push(row);
      if (firstRows.length >= 40) break;
    }
    await analyzeSingleWorksheetData({
      batchId,
      worksheetId: ws.id,
      sheetOrder: ws.sheetOrder,
      worksheetName: ws.worksheetName,
      productName: batch.product?.name || '',
      headerRowOverride: headerRowOverride ?? ws.headerRowIndex,
      mappingOverride,
      cleaningRules,
      templateFields,
      firstRowsPreview: firstRows,
      iterateAllRows: () => streamCsvRows(filePath),
      actor,
      sheetId: batch.sheetId,
      sheetDisplayName: batch.sheet.name,
    });
  } else {
    const workbook = loadWorkbookSafe(filePath, ext);
    const sheetName = workbook.SheetNames[ws.sheetOrder] === ws.worksheetName
      ? ws.worksheetName
      : workbook.SheetNames.find((n) => n === ws.worksheetName);
    if (!sheetName) {
      throw Object.assign(new Error(`Worksheet "${ws.worksheetName}" was not found in the stored workbook.`), { status: 404 });
    }
    const worksheet = workbook.Sheets[sheetName];
    const rawRows = worksheet
      ? XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '', raw: true })
      : [];
    const firstRows = rawRows.slice(0, 40);

    await analyzeSingleWorksheetData({
      batchId,
      worksheetId: ws.id,
      sheetOrder: ws.sheetOrder,
      worksheetName: ws.worksheetName,
      productName: batch.product?.name || '',
      headerRowOverride: headerRowOverride ?? ws.headerRowIndex,
      mappingOverride,
      cleaningRules,
      templateFields,
      firstRowsPreview: firstRows,
      async *iterateAllRows() {
        for (let i = 0; i < rawRows.length; i++) {
          yield rawRows[i] || [];
        }
      },
      actor,
      sheetId: batch.sheetId,
      sheetDisplayName: batch.sheet.name,
    });
  }

  await syncBatchAggregatesFromWorksheets(batchId);
  await prisma.importBatch.update({
    where: { id: batchId },
    data: { status: 'awaiting_confirmation', errorMessage: '', jobFinishedAt: new Date() },
  });
}
