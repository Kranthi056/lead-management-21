// Canonical phone normalization shared across lead creation, updates, imports, and duplicate checks.

const KNOWN_PHONE_PREFIX_RE = /^(?:p|ph|phone|tel|telephone|mob|mobile|cell|whatsapp|wa|f|fax|contact(?:\s*no\.?|\s*number)?|no)\s*:\s*/i;

export function stripPhonePrefixes(raw: string | null | undefined): { value: string; strippedPrefix: string | null } {
  let s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return { value: '', strippedPrefix: null };

  let matched: string | null = null;
  for (let i = 0; i < 3; i++) {
    const m = s.match(KNOWN_PHONE_PREFIX_RE);
    if (!m) break;
    const rest = s.slice(m[0].length).trim();
    if (!rest) return { value: s, strippedPrefix: null };
    if (!matched) matched = m[0].trim();
    s = rest;
  }
  return { value: s, strippedPrefix: matched };
}

/**
 * Produces a canonical comparison key for exact duplicate phone matching.
 * - Strips known labels like `p:`, `tel:`, `mob:` without touching digits.
 * - Rejects values containing meaningful letters/emails (e.g. `p:john@example.com`).
 * - Normalizes Indian +91 / 91 / leading-0 10-digit numbers to their 10-digit core.
 * - Preserves international country codes (e.g. +14155550199 -> 14155550199).
 */
export function normalizePhoneKey(raw: string | null | undefined): string {
  const { value } = stripPhonePrefixes(raw);
  if (!value) return '';
  // Reject values with letters or @ after stripping known phone prefixes
  if (/[a-z@]/i.test(value)) return '';
  let digits = value.replace(/\D/g, '');
  if (!digits) return '';

  // Handle explicit international 00 prefix (e.g. 00919876543210 -> 919876543210)
  if (digits.startsWith('00') && digits.length > 10) {
    digits = digits.slice(2);
  }
  // Normalize Indian country code +91 / 91 when 12 digits total
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  // Normalize Indian leading trunk 0 when 11 digits total
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

/**
 * Formats a phone number for consistent display while preserving non-Indian international numbers.
 */
export function formatPhoneDisplay(raw: string | null | undefined): string {
  const { value } = stripPhonePrefixes(raw);
  if (!value) return '';
  const key = normalizePhoneKey(value);
  if (!key) return value;
  if (key.length === 10 && !value.startsWith('+')) {
    return `+91 ${key}`;
  }
  if (key.length === 10 && /^(\+?91[\s-]?)?\d{10}$/.test(value.replace(/[\s()-]/g, ''))) {
    return `+91 ${key}`;
  }
  if (value.startsWith('+')) {
    return `+${key}`;
  }
  return key.length === 10 ? `+91 ${key}` : `+${key}`;
}

const DATE_LIKE_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?$|^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/;

export function looksLikePhone(raw: string | null | undefined): boolean {
  const s = String(raw ?? '').trim();
  if (!s || DATE_LIKE_RE.test(s)) return false;
  const key = normalizePhoneKey(s);
  return key.length >= 8 && key.length <= 15;
}

export function normalizeEmailValue(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function looksLikeEmail(raw: string | null | undefined): boolean {
  const s = normalizeEmailValue(raw);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}
