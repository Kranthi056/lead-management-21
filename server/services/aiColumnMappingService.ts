import { GoogleGenAI } from '@google/genai';
import { prisma } from '../lib/prisma.ts';
import { looksLikeEmail, looksLikePhone } from '../lib/phone.ts';

export type ImportCrmFieldKey =
  | 'name'
  | 'phone'
  | 'email'
  | 'workEmail'
  | 'institute'
  | 'institutionPhone'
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

export type ColumnDataType =
  | 'email'
  | 'phone'
  | 'date'
  | 'currency'
  | 'number'
  | 'text'
  | 'empty'
  | 'mixed';

export type ColumnMappingSource =
  | 'manual'
  | 'template'
  | 'learned'
  | 'ai'
  | 'rule'
  | 'content'
  | 'unmapped';

export type ColumnMappingStatus =
  | 'auto_mapped'
  | 'needs_confirmation'
  | 'conflict'
  | 'unmapped'
  | 'manual';

export interface DetectedColumnAnalysis {
  header: string;
  normalized: string;
  index: number;
  samples: string[];
  dataType: ColumnDataType;
  suggestedField: ImportCrmFieldKey | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  confidenceScore: number; // 0..100
  source: ColumnMappingSource;
  status: ColumnMappingStatus;
  reason: string;
  conflictWith?: string[];
  warning?: string;
}

export interface HybridMappingResult {
  detectedColumns: DetectedColumnAnalysis[];
  columnMapping: Record<string, ImportCrmFieldKey | null>;
  unknownColumns: string[];
  aiStatus: 'used' | 'unavailable' | 'fallback' | 'skipped';
  aiMessage: string;
  aiSuggestions: Record<string, { field: string | null; confidence: number; reason: string }>;
  hasUncertainMappings: boolean;
  conflicts: Array<{ field: string; headers: string[] }>;
}

const VALID_FIELD_SET = new Set<string>([
  'name',
  'phone',
  'email',
  'workEmail',
  'institute',
  'institutionPhone',
  'designation',
  'city',
  'state',
  'institutionState',
  'source',
  'campaign',
  'product',
  'enquiryDate',
  'value',
  'notes',
]);

export function normalizeHeader(h: string): string {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[_/\-.]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const HEADER_SYNONYMS: Array<{ field: ImportCrmFieldKey; exact: string[]; contains?: string[] }> = [
  {
    field: 'workEmail',
    exact: [
      'work email', 'work email id', 'work mail', 'official email', 'official email id',
      'official mail', 'office email', 'office mail', 'business email', 'business email id',
      'corporate email', 'company email', 'institution email', 'institute email',
      'institutional email', 'college email', 'school email', 'org email', 'alternate email',
      'alt email', 'secondary email', 'email 2', 'email2', 'mail 2', 'other email',
    ],
  },
  {
    field: 'email',
    exact: [
      'email', 'email id', 'emailid', 'email address', 'e mail', 'e mail id', 'e mail address',
      'mail', 'mail id', 'mail address', 'contact email', 'personal email', 'primary email',
      'lead email', 'user email', 'respondent email', 'email 1', 'email1',
    ],
  },
  {
    field: 'institutionPhone',
    exact: [
      'institution phone', 'institute phone', 'college phone', 'school phone', 'university phone',
      'office phone', 'office number', 'office no', 'office contact', 'office tel', 'office telephone',
      'institution contact', 'institute contact', 'institute mobile', 'institution mobile',
      'college contact', 'school contact', 'landline', 'landline no', 'landline number',
      'institute tel', 'institution tel', 'org phone', 'organization phone', 'company phone',
      'alt phone', 'alternate phone', 'alternate mobile', 'secondary phone', 'phone 2', 'phone2',
    ],
  },
  {
    field: 'phone',
    exact: [
      'phone', 'phone number', 'phone no', 'phoneno', 'ph', 'ph no', 'ph number',
      'mobile', 'mobile number', 'mobile no', 'mobileno', 'mob', 'mob no', 'mob number',
      'cell', 'cell no', 'cell number', 'cell phone', 'cellphone',
      'contact', 'contact no', 'contact number', 'contact num', 'contact phone',
      'telephone', 'tel', 'tel no', 'telephone no', 'whatsapp', 'whatsapp no', 'whatsapp number',
      'number', 'primary phone', 'lead phone', 'personal phone', 'phone 1', 'phone1',
      'your phone number', 'enter phone number', 'your mobile number',
    ],
  },
  {
    field: 'institutionState',
    exact: [
      'institution state', 'institute state', 'college state', 'school state',
      'university state', 'org state', 'organization state', 'company state',
      'campus state', 'institution region', 'institute region', 'institute location state',
    ],
  },
  {
    field: 'state',
    exact: [
      'state', 'lead state', 'person state', 'contact state', 'your state',
      'state province', 'province', 'state name', 'region', 'territory', 'home state',
      'location state', 'state ut',
    ],
  },
  {
    field: 'institute',
    exact: [
      'institute', 'institution', 'institution name', 'institute name', 'organization',
      'organisation', 'org', 'org name', 'organization name', 'organisation name',
      'college', 'college name', 'university', 'university name', 'school', 'school name',
      'company', 'company name', 'campus', 'campus name', 'academy', 'academy name',
      'department institute', 'affiliation', 'affiliated institute', 'your institution',
      'name of institution', 'name of institute', 'name of college', 'name of school',
      'your organization', 'your organisation', 'your college', 'your school', 'your company',
      'firm', 'firm name', 'enterprise', 'business name', 'employer', 'entity', 'client org',
    ],
  },
  {
    field: 'name',
    exact: [
      'name', 'full name', 'fullname', 'contact name', 'lead name', 'person name',
      'person', 'contact person', 'contact person name', 'first name', 'your name',
      'applicant name', 'participant name', 'attendee name', 'user name', 'customer name',
      'client name', 'prospect name', 'respondent name', 'faculty name', 'student name',
      'principal name', 'dean name', 'hod name', 'director name', 'registrant name',
      'enquirer name', 'inquirer name', 'lead full name', 'sender name', 'primary contact',
    ],
  },
  {
    field: 'designation',
    exact: [
      'designation', 'role', 'title', 'job title', 'position', 'post', 'occupation',
      'job role', 'your designation', 'your role', 'profile', 'department role', 'rank',
      'cadre', 'responsibility',
    ],
  },
  {
    field: 'city',
    exact: [
      'city', 'town', 'city town', 'location', 'your city', 'city name', 'district',
      'place', 'locality', 'metro', 'base location', 'city location', 'area',
    ],
  },
  {
    field: 'source',
    exact: [
      'source', 'lead source', 'enquiry source', 'inquiry source', 'channel', 'medium',
      'utm source', 'acquisition source', 'platform', 'origin', 'referral source',
      'how did you hear', 'lead origin', 'traffic source', 'marketing source', 'sub source',
    ],
  },
  {
    field: 'campaign',
    exact: [
      'campaign', 'campaign name', 'campaign id', 'campaign code', 'ad name', 'ad set',
      'adset', 'ad group', 'utm campaign', 'form name', 'form', 'event', 'event name',
      'webinar', 'webinar name', 'promo', 'promo code', 'marketing campaign',
    ],
  },
  {
    field: 'product',
    exact: [
      'product', 'product name', 'program', 'programme', 'course', 'course name',
      'solution', 'service', 'product of interest', 'product interest', 'interest',
      'interested in', 'interested product', 'offering', 'category', 'package',
      'module', 'track', 'specialization', 'subject', 'stream', 'branch',
    ],
  },
  {
    field: 'enquiryDate',
    exact: [
      'enquiry date', 'inquiry date', 'created time', 'created at', 'created date',
      'date', 'lead date', 'submission date', 'submitted at', 'submitted on',
      'timestamp', 'date of enquiry', 'date of inquiry', 'registration date',
      'registered on', 'signup date', 'entry date', 'received date', 'received on',
      'form date', 'added on', 'added date', 'contact date',
    ],
  },
  {
    field: 'value',
    exact: [
      'value', 'deal value', 'lead value', 'budget', 'estimated value', 'est value',
      'expected value', 'amount', 'revenue', 'order value', 'quote', 'quoted amount',
      'potential value', 'opportunity value', 'fee', 'price', 'package value',
    ],
  },
  {
    field: 'notes',
    exact: [
      'notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'message',
      'query', 'enquiry', 'inquiry', 'description', 'details', 'feedback', 'requirement',
      'requirements', 'summary', 'call notes', 'status remarks', 'follow up notes',
      'additional info', 'additional information', 'other details',
    ],
  },
];

const EXACT_HEADER_INDEX = new Map<string, ImportCrmFieldKey>();
for (const entry of HEADER_SYNONYMS) {
  for (const synonym of entry.exact) {
    if (!EXACT_HEADER_INDEX.has(synonym)) {
      EXACT_HEADER_INDEX.set(synonym, entry.field);
    }
  }
}

// Headers that should never be silently mapped as CRM lead fields (internal/meta/ambiguous IDs)
const EXPLICIT_IGNORE_PATTERNS = [
  /^(sr|s|sl)\s*(no|num|number)?$/,
  /^serial(\s*no|\s*number)?$/,
  /^row(\s*no|\s*number|\s*id)?$/,
  /^index$/,
  /^sno$/,
  /^id$/,
  /^external\s*id$/,
  /^record\s*id$/,
  /^lead\s*id$/,
  /^token$/,
  /^follow\s*up(\s*date)?$/,
  /^next\s*follow\s*up(\s*date)?$/,
  /^auto\s*follow\s*up$/,
  /^scheduled\s*date$/,
  /^reminder(\s*date)?$/,
];

const INDIAN_STATES_SET = new Set([
  'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa',
  'gujarat', 'haryana', 'himachal pradesh', 'jharkhand', 'karnataka', 'kerala',
  'madhya pradesh', 'maharashtra', 'manipur', 'meghalaya', 'mizoram', 'nagaland',
  'odisha', 'orissa', 'punjab', 'rajasthan', 'sikkim', 'tamil nadu', 'telangana',
  'tripura', 'uttar pradesh', 'uttarakhand', 'west bengal', 'delhi', 'new delhi',
  'jammu and kashmir', 'ladakh', 'puducherry', 'pondicherry', 'chandigarh',
  'andaman and nicobar', 'dadra and nagar haveli', 'daman and diu', 'lakshadweep',
]);

const DESIGNATION_HINT_RE = /\b(principal|director|dean|hod|head|professor|prof|teacher|faculty|lecturer|manager|executive|founder|ceo|cto|cfo|vp|president|coordinator|counselor|counsellor|advisor|officer|engineer|analyst|admin|owner|chairman|trustee|secretary|librarian)\b/i;
const INSTITUTE_HINT_RE = /\b(university|college|institute|institution|school|academy|polytechnic|vidyalaya|campus|foundation|trust|education|society|group of institutions|technologies|pvt|ltd|llp|inc|corp|hospital|clinic|labs?)\b/i;
const DATE_VALUE_RE = /^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+[a-z]{3,9}\s+\d{2,4})/i;
const CURRENCY_VALUE_RE = /^(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*[\d,]+(?:\.\d{1,2})?\s*(?:k|l|lac|lakh|lakhs|cr|crore|m)?$/i;

function looksLikeDateValue(v: string): boolean {
  const s = v.trim();
  if (!s || s.length < 6 || s.length > 32) return false;
  if (DATE_VALUE_RE.test(s)) return true;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return true;
  return false;
}

export function inferColumnDataType(samples: string[]): {
  dataType: ColumnDataType;
  stats: {
    total: number;
    emailRatio: number;
    phoneRatio: number;
    dateRatio: number;
    stateRatio: number;
    designationRatio: number;
    instituteRatio: number;
    currencyRatio: number;
    numberRatio: number;
    avgLen: number;
  };
} {
  const nonEmpty = samples.map((s) => String(s ?? '').trim()).filter(Boolean);
  const total = nonEmpty.length;
  if (total === 0) {
    return {
      dataType: 'empty',
      stats: {
        total: 0,
        emailRatio: 0,
        phoneRatio: 0,
        dateRatio: 0,
        stateRatio: 0,
        designationRatio: 0,
        instituteRatio: 0,
        currencyRatio: 0,
        numberRatio: 0,
        avgLen: 0,
      },
    };
  }

  let emails = 0;
  let phones = 0;
  let dates = 0;
  let states = 0;
  let designations = 0;
  let institutes = 0;
  let currencies = 0;
  let numbers = 0;
  let totalLen = 0;

  for (const v of nonEmpty) {
    totalLen += v.length;
    if (looksLikeEmail(v)) emails++;
    else if (looksLikeDateValue(v)) dates++;
    else if (looksLikePhone(v)) phones++;
    else if (/^\d+(?:\.\d+)?$/.test(v.replace(/,/g, ''))) numbers++;
    else if (CURRENCY_VALUE_RE.test(v) && /[₹$€£]|rs\.?|inr|usd|lakh|cr/i.test(v)) currencies++;

    const low = v.toLowerCase();
    if (INDIAN_STATES_SET.has(low)) states++;
    if (DESIGNATION_HINT_RE.test(v)) designations++;
    if (INSTITUTE_HINT_RE.test(v)) institutes++;
  }

  const emailRatio = emails / total;
  const phoneRatio = phones / total;
  const dateRatio = dates / total;
  const stateRatio = states / total;
  const designationRatio = designations / total;
  const instituteRatio = institutes / total;
  const currencyRatio = currencies / total;
  const numberRatio = numbers / total;
  const avgLen = totalLen / total;

  let dataType: ColumnDataType = 'text';
  if (emailRatio >= 0.7) dataType = 'email';
  else if (phoneRatio >= 0.7) dataType = 'phone';
  else if (dateRatio >= 0.7) dataType = 'date';
  else if (currencyRatio >= 0.6) dataType = 'currency';
  else if (numberRatio >= 0.8) dataType = 'number';
  else if ((emailRatio >= 0.2 && phoneRatio >= 0.2) || (dateRatio >= 0.3 && emailRatio >= 0.2)) dataType = 'mixed';

  return {
    dataType,
    stats: {
      total,
      emailRatio,
      phoneRatio,
      dateRatio,
      stateRatio,
      designationRatio,
      instituteRatio,
      currencyRatio,
      numberRatio,
      avgLen,
    },
  };
}

function deterministicHeaderMatch(
  header: string,
  norm: string,
): { field: ImportCrmFieldKey | null; score: number; reason: string; ignored?: boolean } {
  if (!norm) return { field: null, score: 0, reason: 'Empty header' };

  for (const pat of EXPLICIT_IGNORE_PATTERNS) {
    if (pat.test(norm)) {
      return {
        field: null,
        score: 0,
        ignored: true,
        reason: 'Meta/follow-up column preserved separately (not auto-mapped)',
      };
    }
  }

  const exact = EXACT_HEADER_INDEX.get(norm);
  if (exact) {
    return { field: exact, score: 96, reason: `Exact heading match "${header}"` };
  }

  // Fuzzy token checks for arbitrary column headers (strictly keeping distinct concepts separate)
  const hasInst = /\b(instit|college|school|univ|campus|org|company|firm)\b/.test(norm);
  const hasState = /\b(state|province|ut)\b/.test(norm);
  const hasEmail = /\b(email|e mail|mail)\b/.test(norm);
  const hasWork = /\b(work|official|office|business|corp|corporate|alt|alternate|secondary)\b/.test(norm);
  const hasPhone = /\b(phone|mobile|mob|tel|telephone|landline|helpline|whatsapp|cell|fax|board line|switchboard|contact no|contact num)\b/.test(norm);

  if (hasEmail && (hasWork || hasInst)) {
    return { field: 'workEmail', score: 86, reason: 'Heading indicates work/institutional email' };
  }
  if (hasEmail) {
    return { field: 'email', score: 84, reason: 'Heading indicates email address' };
  }
  if (hasPhone && (hasInst || /\b(office|landline|alt|alternate|secondary)\b/.test(norm))) {
    return { field: 'institutionPhone', score: 86, reason: 'Heading indicates institution/office phone' };
  }
  if (hasPhone) {
    return { field: 'phone', score: 84, reason: 'Heading indicates phone number' };
  }
  if (hasState && hasInst) {
    return { field: 'institutionState', score: 88, reason: 'Heading indicates institution state' };
  }
  if (hasState) {
    return { field: 'state', score: 82, reason: 'Heading indicates lead state' };
  }
  if (hasInst && /\b(name|dept|department|title)?\b/.test(norm) && !/\b(city|district|pin|zip|address|code|id|website|url|phone|mobile|landline|tel|fax|email|mail)\b/.test(norm)) {
    return { field: 'institute', score: 80, reason: 'Heading indicates institution name' };
  }
  if (/\b(product|program|programme|course|solution|service|interest)\b/.test(norm)) {
    return { field: 'product', score: 78, reason: 'Heading indicates product/program' };
  }
  if (/\b(campaign|adset|ad group|utm campaign|webinar|event)\b/.test(norm)) {
    return { field: 'campaign', score: 78, reason: 'Heading indicates campaign' };
  }
  if (/\b(source|utm source|channel|medium|origin|referral)\b/.test(norm)) {
    return { field: 'source', score: 76, reason: 'Heading indicates lead source' };
  }
  if (/\b(designation|job title|position|occupation)\b/.test(norm)) {
    return { field: 'designation', score: 78, reason: 'Heading indicates designation' };
  }
  if (/\b(city|town|district)\b/.test(norm)) {
    return { field: 'city', score: 76, reason: 'Heading indicates city' };
  }
  if (/\b(enquiry|inquiry|created|submitted|registered)\b/.test(norm) && /\b(date|time|at|on)\b/.test(norm)) {
    return { field: 'enquiryDate', score: 80, reason: 'Heading indicates enquiry/submission date' };
  }
  if (/\b(budget|deal value|lead value|opportunity value|expected value|est value|amount|revenue)\b/.test(norm)) {
    return { field: 'value', score: 78, reason: 'Heading indicates deal/lead value' };
  }
  if (/\b(note|remark|comment|message|requirement|feedback|query)\b/.test(norm)) {
    return { field: 'notes', score: 74, reason: 'Heading indicates notes/remarks' };
  }
  if (/\b(full name|contact person|person name|lead name|applicant|participant|attendee|student name|faculty name|principal name|customer name|client name)\b/.test(norm)) {
    return { field: 'name', score: 84, reason: 'Heading indicates contact person name' };
  }
  if (/\bname\b/.test(norm) && !hasInst && !/\b(city|state|campaign|product|source|file|sheet|user|owner|manager|form|event|country)\b/.test(norm)) {
    return { field: 'name', score: 66, reason: 'Ambiguous "name" heading — please verify contact vs institution' };
  }
  return { field: null, score: 0, reason: 'No confident heading match' };
}

function validateTypeCompatibility(
  field: ImportCrmFieldKey,
  dataType: ColumnDataType,
  stats: ReturnType<typeof inferColumnDataType>['stats'],
): { ok: boolean; warning?: string; penalty?: number } {
  if (stats.total === 0) return { ok: true };

  // Hard incompatibility guards — never put emails in Phone or phones in Email!
  if (field === 'phone' || field === 'institutionPhone') {
    if (stats.emailRatio >= 0.5) {
      return { ok: false, warning: 'Rejected mapping: column contains email addresses, not phone numbers.' };
    }
    if (stats.dateRatio >= 0.6) {
      return { ok: false, warning: 'Rejected mapping: column contains dates, not phone numbers.' };
    }
    if (stats.phoneRatio > 0 && stats.phoneRatio < 0.35) {
      return { ok: true, warning: 'Some values do not look like valid phone numbers.', penalty: 20 };
    }
  }
  if (field === 'email' || field === 'workEmail') {
    if (stats.phoneRatio >= 0.5) {
      return { ok: false, warning: 'Rejected mapping: column contains phone numbers, not email addresses.' };
    }
    if (stats.dateRatio >= 0.6) {
      return { ok: false, warning: 'Rejected mapping: column contains dates, not email addresses.' };
    }
    if (stats.emailRatio > 0 && stats.emailRatio < 0.35) {
      return { ok: true, warning: 'Some values do not look like valid email addresses.', penalty: 20 };
    }
  }
  if (field === 'enquiryDate') {
    if (stats.emailRatio >= 0.5 || stats.phoneRatio >= 0.5) {
      return { ok: false, warning: 'Rejected mapping: column contains contact details, not dates.' };
    }
    if (stats.dateRatio === 0 && stats.numberRatio === 0) {
      return { ok: true, warning: 'Sample values do not look like standard dates.', penalty: 25 };
    }
  }
  if (field === 'name' && stats.emailRatio >= 0.6) {
    return { ok: false, warning: 'Rejected mapping: column contains email addresses, not contact names.' };
  }
  if (field === 'name' && stats.phoneRatio >= 0.6) {
    return { ok: false, warning: 'Rejected mapping: column contains phone numbers, not contact names.' };
  }
  if ((field === 'name' || field === 'source' || field === 'product') && dataType === 'date') {
    return { ok: false, warning: `Rejected mapping: column contains dates, not ${field}.` };
  }
  if (field === 'name' && stats.instituteRatio >= 0.6) {
    return {
      ok: true,
      warning: 'Values resemble institution names rather than person names — please confirm.',
      penalty: 35,
    };
  }
  if (field === 'state' || field === 'institutionState') {
    if (stats.emailRatio >= 0.4 || stats.phoneRatio >= 0.4 || stats.dateRatio >= 0.4) {
      return { ok: false, warning: 'Rejected mapping: column does not appear to contain state names.' };
    }
  }
  return { ok: true };
}

function contentBasedSuggestion(
  stats: ReturnType<typeof inferColumnDataType>['stats'],
  usedFields: Set<string>,
  normHeader: string,
): { field: ImportCrmFieldKey | null; score: number; reason: string } {
  if (stats.total === 0) return { field: null, score: 0, reason: '' };
  if (stats.emailRatio >= 0.7) {
    const field: ImportCrmFieldKey = usedFields.has('email') && !usedFields.has('workEmail') ? 'workEmail' : 'email';
    return { field, score: 78, reason: `Detected ${Math.round(stats.emailRatio * 100)}% email values` };
  }
  const isNonPhoneHeader = /\b(date|time|timestamp|created|updated|modified|follow|remind|sched|dob|birth|score|value|amount|inr|price|revenue|fee|budget|id|code|pin|zip)\b/.test(normHeader);
  if (stats.phoneRatio >= 0.7 && stats.dateRatio < 0.25 && !isNonPhoneHeader) {
    const field: ImportCrmFieldKey =
      usedFields.has('phone') && !usedFields.has('institutionPhone') ? 'institutionPhone' : 'phone';
    return { field, score: 76, reason: `Detected ${Math.round(stats.phoneRatio * 100)}% phone values` };
  }
  if (stats.stateRatio >= 0.6) {
    const isInst = /\b(instit|college|school|univ|org|company)\b/.test(normHeader);
    const field: ImportCrmFieldKey = isInst ? 'institutionState' : 'state';
    return { field, score: 72, reason: `Values match Indian state names (${Math.round(stats.stateRatio * 100)}%)` };
  }
  if (stats.dateRatio >= 0.75 && !usedFields.has('enquiryDate') && !/follow|remind|sched|dob|birth/.test(normHeader)) {
    return { field: 'enquiryDate', score: 58, reason: `Detected ${Math.round(stats.dateRatio * 100)}% date values — confirm if enquiry date` };
  }
  if (stats.designationRatio >= 0.6 && !usedFields.has('designation')) {
    return { field: 'designation', score: 62, reason: 'Sample values resemble job titles/designations' };
  }
  if (stats.instituteRatio >= 0.65 && !usedFields.has('institute')) {
    return { field: 'institute', score: 65, reason: 'Sample values resemble institution/organization names' };
  }
  return { field: null, score: 0, reason: '' };
}

function confidenceLabel(score: number): 'high' | 'medium' | 'low' | 'none' {
  if (score >= 82) return 'high';
  if (score >= 55) return 'medium';
  if (score > 0) return 'low';
  return 'none';
}

interface AiColumnOutput {
  header: string;
  field: string | null;
  confidence: number;
  reason: string;
}

const AI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    mappings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          header: { type: 'string' },
          field: { type: ['string', 'null'] },
          confidence: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['header', 'field', 'confidence', 'reason'],
      },
    },
  },
  required: ['mappings'],
};

async function callGeminiColumnMapper(
  columns: Array<{ header: string; dataType: ColumnDataType; samples: string[] }>,
): Promise<{
  status: 'used' | 'unavailable' | 'fallback';
  message: string;
  suggestions: Map<string, { field: ImportCrmFieldKey | null; confidence: number; reason: string }>;
}> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return {
      status: 'unavailable',
      message: 'AI mapping is not configured in this environment. Using learned history and deterministic rules.',
      suggestions: new Map(),
    };
  }
  if (columns.length === 0) {
    return { status: 'unavailable', message: 'No columns to analyse.', suggestions: new Map() };
  }

  // Send ONLY headers, inferred basic data types, and up to 5 short sample values per column (never full datasets).
  const payload = columns.slice(0, 80).map((c) => ({
    header: c.header.slice(0, 80),
    detectedType: c.dataType,
    samples: c.samples.slice(0, 5).map((s) => String(s).slice(0, 80)),
  }));

  const prompt = [
    'You are an intelligent CRM spreadsheet column mapper for an education-lead CRM.',
    'Map each spreadsheet column ONLY to one of these exact CRM field keys, or null if it should remain unmapped/custom:',
    'name (contact person full name ONLY — NOT institution),',
    'phone (primary contact phone ONLY — NOT email),',
    'email (primary/personal email ONLY — NOT phone, NOT work email),',
    'workEmail (work/official/institutional/secondary email),',
    'institute (college/school/university/organization name ONLY — NOT person name),',
    'institutionPhone (college/office/landline/secondary phone),',
    'designation (job title/role),',
    'city (city/town/district),',
    'state (lead/person state ONLY),',
    'institutionState (institution/college/school state ONLY — keep strictly separate from lead state),',
    'source (lead source/channel/platform — NOT product),',
    'campaign (marketing campaign/ad set/webinar/form name),',
    'product (product/program/course of interest — NOT source),',
    'enquiryDate (enquiry/submission/created date — NEVER map follow-up dates here!),',
    'value (deal value/budget/revenue),',
    'notes (comments/remarks/enquiry text/requirements).',
    'Strict rules:',
    '- NEVER map follow-up / next follow-up / reminder / serial number / token / ID columns (return null).',
    '- NEVER map a column of emails to phone or a column of phones to email.',
    '- Keep state vs institutionState and phone vs institutionPhone strictly separate.',
    '- If uncertain or ambiguous, assign lower confidence (0-60) or return null.',
    '- Confidence is an integer from 0 to 100.',
    'Columns JSON:',
    JSON.stringify(payload),
  ].join('\n');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: AI_RESPONSE_SCHEMA,
        },
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('AI mapping request timed out')), { once: true });
      }),
    ]);

    const rawText = (interaction as unknown as { output_text?: string }).output_text ||
      (interaction as unknown as { outputs?: Array<{ text?: string }> }).outputs?.map((o) => o.text || '').join('') ||
      '';
    if (!rawText) {
      return {
        status: 'fallback',
        message: 'AI returned an empty response. Falling back to learned history and deterministic rules.',
        suggestions: new Map(),
      };
    }

    const parsed = JSON.parse(rawText) as { mappings?: AiColumnOutput[] };
    const map = new Map<string, { field: ImportCrmFieldKey | null; confidence: number; reason: string }>();
    for (const item of parsed.mappings || []) {
      const hdr = String(item.header || '');
      if (!hdr) continue;
      const fld = item.field && VALID_FIELD_SET.has(item.field) ? (item.field as ImportCrmFieldKey) : null;
      const conf = Math.max(0, Math.min(100, Math.round(Number(item.confidence) || 0)));
      map.set(hdr, {
        field: fld,
        confidence: conf,
        reason: String(item.reason || 'AI semantic column match').slice(0, 180),
      });
    }

    return {
      status: 'used',
      message: `AI analysed ${payload.length} column(s). Suggestions were validated against sample values and rules.`,
      suggestions: map,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI service error';
    return {
      status: 'fallback',
      message: `AI mapping unavailable (${msg.slice(0, 100)}). Falling back to learned history and deterministic rules.`,
      suggestions: new Map(),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function analyzeColumnsHybrid(input: {
  headers: string[];
  sampleRows: Array<Record<string, string>>;
  manualMapping?: Record<string, string | null>;
  templateMapping?: Record<string, string | null>;
  useAi?: boolean;
}): Promise<HybridMappingResult> {
  const { headers, sampleRows, manualMapping, templateMapping, useAi = true } = input;

  // Stage A.1: Load learned approved mappings from DB
  const normalizedList = headers.map((h) => normalizeHeader(h)).filter(Boolean);
  const learnedRows = normalizedList.length
    ? await prisma.learnedColumnMapping.findMany({
        where: { normalizedHeader: { in: normalizedList } },
      })
    : [];
  const learnedMap = new Map(learnedRows.map((r) => [r.normalizedHeader, r]));

  // Precompute sample arrays and basic data types for each column
  const colMeta = headers.map((header, index) => {
    const samples: string[] = [];
    for (const row of sampleRows) {
      const v = String(row[header] ?? '').trim();
      if (v && !samples.includes(v)) {
        samples.push(v);
        if (samples.length >= 12) break;
      }
    }
    const { dataType, stats } = inferColumnDataType(samples);
    return { header, normalized: normalizeHeader(header), index, samples, dataType, stats };
  });

  // Determine which columns should be sent to AI (skip if user already manually mapped all)
  const shouldCallAi =
    useAi &&
    !manualMapping &&
    colMeta.some((c) => {
      if (templateMapping && c.header in templateMapping) return false;
      const rule = deterministicHeaderMatch(c.header, c.normalized);
      if (rule.ignored) return false;
      return !rule.field || rule.score < 92;
    });

  const aiResult = shouldCallAi
    ? await callGeminiColumnMapper(
        colMeta.map((c) => ({ header: c.header, dataType: c.dataType, samples: c.samples.slice(0, 5) })),
      )
    : {
        status: (manualMapping ? 'skipped' : useAi ? 'skipped' : 'skipped') as 'skipped',
        message: manualMapping
          ? 'Manual mapping supplied by user.'
          : 'All columns matched high-confidence templates/rules; AI call skipped.',
        suggestions: new Map<string, { field: ImportCrmFieldKey | null; confidence: number; reason: string }>(),
      };

  // Stage B: Deterministic resolution & validation
  const detectedColumns: DetectedColumnAnalysis[] = [];
  const columnMapping: Record<string, ImportCrmFieldKey | null> = {};
  const unknownColumns: string[] = [];
  const usedFields = new Set<string>();
  const aiSuggestionsJson: Record<string, { field: string | null; confidence: number; reason: string }> = {};

  for (const [hdr, s] of aiResult.suggestions.entries()) {
    aiSuggestionsJson[hdr] = s;
  }

  for (const meta of colMeta) {
    const { header, normalized, index, samples, dataType, stats } = meta;

    let field: ImportCrmFieldKey | null = null;
    let score = 0;
    let source: ColumnMappingSource = 'unmapped';
    let reason = 'Unmapped — preserved as custom field';
    let warning: string | undefined;

    if (manualMapping && Object.prototype.hasOwnProperty.call(manualMapping, header)) {
      const mVal = manualMapping[header];
      field = mVal && VALID_FIELD_SET.has(mVal) ? (mVal as ImportCrmFieldKey) : null;
      score = field ? 100 : 0;
      source = field ? 'manual' : 'unmapped';
      reason = field ? 'User-confirmed mapping' : 'User left unmapped (preserved as custom field)';
    } else if (templateMapping && Object.prototype.hasOwnProperty.call(templateMapping, header)) {
      const tVal = templateMapping[header];
      if (tVal && VALID_FIELD_SET.has(tVal)) {
        field = tVal as ImportCrmFieldKey;
        score = 98;
        source = 'template';
        reason = 'Matched saved sheet template';
      }
    }

    if (!manualMapping && !field) {
      const ruleMatch = deterministicHeaderMatch(header, normalized);
      const learned = learnedMap.get(normalized);
      const aiSug = aiResult.suggestions.get(header);

      if (ruleMatch.ignored) {
        field = null;
        score = 0;
        source = 'unmapped';
        reason = ruleMatch.reason;
      } else if (learned && VALID_FIELD_SET.has(learned.targetField)) {
        field = learned.targetField as ImportCrmFieldKey;
        score = Math.min(97, 88 + Math.min(9, learned.hitCount));
        source = 'learned';
        reason = `Learned from ${learned.hitCount} previously confirmed import(s)`;
      } else if (ruleMatch.field && ruleMatch.score >= 82) {
        field = ruleMatch.field;
        score = ruleMatch.score;
        source = 'rule';
        reason = ruleMatch.reason;
      } else if (aiSug && aiSug.field && aiSug.confidence >= 45) {
        field = aiSug.field;
        score = aiSug.confidence;
        source = 'ai';
        reason = `AI: ${aiSug.reason}`;
      } else if (ruleMatch.field) {
        field = ruleMatch.field;
        score = ruleMatch.score;
        source = 'rule';
        reason = ruleMatch.reason;
      } else {
        const contentMatch = contentBasedSuggestion(stats, usedFields, normalized);
        if (contentMatch.field) {
          field = contentMatch.field;
          score = contentMatch.score;
          source = 'content';
          reason = contentMatch.reason;
        }
      }
    }

    // Validate chosen field against actual sample data types (unless user explicitly forced manual)
    if (field && source !== 'manual') {
      const validation = validateTypeCompatibility(field, dataType, stats);
      if (!validation.ok) {
        warning = validation.warning;
        field = null;
        score = 0;
        source = 'unmapped';
        reason = validation.warning || 'Rejected due to sample-data mismatch';
      } else if (validation.warning) {
        warning = validation.warning;
        if (validation.penalty) score = Math.max(25, score - validation.penalty);
      }
    } else if (field && source === 'manual') {
      const validation = validateTypeCompatibility(field, dataType, stats);
      if (validation.warning) warning = validation.warning;
    }

    if (field) usedFields.add(field);
    columnMapping[header] = field;
    if (!field) unknownColumns.push(header);

    const conf = confidenceLabel(score);
    let status: ColumnMappingStatus = 'unmapped';
    if (!field) status = 'unmapped';
    else if (source === 'manual') status = 'manual';
    else if (score >= 78 && !warning) status = 'auto_mapped';
    else status = 'needs_confirmation';

    detectedColumns.push({
      header,
      normalized,
      index,
      samples: samples.slice(0, 5),
      dataType,
      suggestedField: field,
      confidence: conf,
      confidenceScore: score,
      source,
      status,
      reason,
      ...(warning ? { warning } : {}),
    });
  }

  // Detect mapping conflicts: two or more distinct columns assigned to the same CRM field
  const byField = new Map<string, string[]>();
  for (const col of detectedColumns) {
    if (!col.suggestedField) continue;
    const list = byField.get(col.suggestedField) || [];
    list.push(col.header);
    byField.set(col.suggestedField, list);
  }
  const conflicts: Array<{ field: string; headers: string[] }> = [];
  for (const [f, hdrs] of byField.entries()) {
    if (hdrs.length > 1) {
      conflicts.push({ field: f, headers: hdrs });
      for (const col of detectedColumns) {
        if (col.suggestedField === f) {
          col.status = 'conflict';
          col.conflictWith = hdrs.filter((h) => h !== col.header);
          col.warning = col.warning
            ? `${col.warning} Conflict: also mapped from ${col.conflictWith.join(', ')}.`
            : `Conflict: multiple columns mapped to "${f}" (${col.conflictWith.join(', ')}). Keep only one.`;
        }
      }
    }
  }

  const hasUncertainMappings = detectedColumns.some(
    (c) => c.status === 'conflict' || c.status === 'needs_confirmation',
  );

  return {
    detectedColumns,
    columnMapping,
    unknownColumns,
    aiStatus: aiResult.status,
    aiMessage: aiResult.message,
    aiSuggestions: aiSuggestionsJson,
    hasUncertainMappings,
    conflicts,
  };
}

/**
 * Persists user-approved column mappings into LearnedColumnMapping so future imports
 * benefit from confirmed organizational patterns.
 */
export async function recordApprovedMappings(
  mapping: Record<string, string | null>,
  actorUserId?: string | null,
): Promise<number> {
  let saved = 0;
  const now = new Date();
  for (const [header, target] of Object.entries(mapping || {})) {
    if (!target || !VALID_FIELD_SET.has(target)) continue;
    const norm = normalizeHeader(header);
    if (!norm || norm.length < 2 || norm.length > 120) continue;
    try {
      await prisma.learnedColumnMapping.upsert({
        where: { normalizedHeader: norm },
        update: {
          originalHeader: header.slice(0, 120),
          targetField: target,
          hitCount: { increment: 1 },
          lastConfirmedById: actorUserId || null,
          lastConfirmedAt: now,
        },
        create: {
          normalizedHeader: norm,
          originalHeader: header.slice(0, 120),
          targetField: target,
          hitCount: 1,
          lastConfirmedById: actorUserId || null,
          lastConfirmedAt: now,
        },
      });
      saved++;
    } catch {
      // Ignore transient conflict errors in non-critical learning step
    }
  }
  return saved;
}
