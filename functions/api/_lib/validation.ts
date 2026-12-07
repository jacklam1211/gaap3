import { SUPPORTED_CURRENCIES } from '../../../shared/currencies';
import type { PartyStatus, SettlementMode } from '../../../shared/types';

export const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCIES);
export const VALID_PARTY_STATUSES = new Set<PartyStatus>(['planning', 'active', 'settling', 'settled']);
export const VALID_SETTLEMENT_MODES = new Set<SettlementMode>(['simplified', 'pairwise']);
export const VALID_RECEIPT_MIME_TYPES = new Set(['image/webp', 'image/jpeg']);

export const MAX_TITLE_LEN = 120;
export const MAX_DESCRIPTION_LEN = 500;
export const MAX_DISPLAY_NAME_LEN = 60;
export const MAX_ITEM_LEN = 120;
export const MAX_NOTE_LEN = 500;
export const MAX_PASSCODE_LEN = 64;
export const MAX_DATES_COUNT = 366;
export const MAX_SPLIT_MEMBERS = 200;
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;
export const MAX_RECEIPT_CHUNK_CHARS = 45_000;
export const MAX_RECEIPT_CHUNKS = 4;
export const MAX_RECEIPT_BYTES = 250_000;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const FORMULA_PREFIX_RE = /^[\s]*[=+\-@]|^[\t\r]/;

/**
 * Neutralizes leading characters that desktop spreadsheet apps (Excel/Numbers/Calc)
 * can evaluate as formulas if a Google Sheet is exported to CSV (OWASP CSV Injection).
 * Idempotent: values already prefixed with `'` are returned unchanged.
 */
export function sanitizeSpreadsheetText(value: string): string {
  if (!value) return value;
  return FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
}

export function isValidCalendarDate(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !ISO_DATE_RE.test(raw)) {
    return false;
  }
  const [yStr, mStr, dStr] = raw.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (y < 1970 || y > 2100) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateCurrencyCode(raw: unknown, requireSupported = false): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  if (!CURRENCY_CODE_RE.test(code)) return null;
  if (requireSupported && !SUPPORTED_CURRENCY_SET.has(code)) return null;
  return code;
}

export function validateBaseAmountMinor(raw: unknown): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean' || typeof raw === 'object') {
    return null;
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    return null;
  }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT_MINOR) {
    return null;
  }
  return Math.round(n);
}

export function validateNumericString(raw: unknown, allowZero: boolean): string | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || (allowZero ? raw < 0 : raw <= 0)) return null;
    const str = String(raw);
    return str.length <= 32 ? str : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 32) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0)) return null;
  return trimmed;
}

export function validateReceiptPayload(
  raw: unknown,
):
  | { ok: true; mimeType: 'image/webp' | 'image/jpeg'; byteSize: number; chunks: string[] }
  | { ok: false; status: number; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, status: 400, error: 'Invalid receipt payload' };
  }
  const obj = raw as Record<string, unknown>;
  const mimeType = obj.mimeType;
  if (mimeType !== 'image/webp' && mimeType !== 'image/jpeg') {
    return { ok: false, status: 400, error: 'Unsupported receipt image type' };
  }

  const rawChunks = obj.chunks;
  if (!Array.isArray(rawChunks) || rawChunks.length < 1) {
    return { ok: false, status: 400, error: 'Receipt chunks must be a non-empty array' };
  }
  if (rawChunks.length > MAX_RECEIPT_CHUNKS) {
    return { ok: false, status: 413, error: 'Receipt exceeds maximum 4x45,000-char chunk size' };
  }

  const chunks: string[] = [];
  for (const chunk of rawChunks) {
    if (typeof chunk !== 'string') {
      return { ok: false, status: 400, error: 'Receipt chunks must be strings' };
    }
    if (chunk.length > MAX_RECEIPT_CHUNK_CHARS) {
      return { ok: false, status: 413, error: 'Receipt exceeds maximum 4x45,000-char chunk size' };
    }
    if (!BASE64_RE.test(chunk)) {
      return { ok: false, status: 400, error: 'Receipt chunks must be valid Base64' };
    }
    chunks.push(chunk);
  }

  const approxBytes = Math.floor((chunks.join('').length * 3) / 4);
  let byteSize = approxBytes;
  if (obj.byteSize !== undefined) {
    if (
      typeof obj.byteSize !== 'number' ||
      !Number.isFinite(obj.byteSize) ||
      obj.byteSize < 0
    ) {
      return { ok: false, status: 400, error: 'Invalid receipt byteSize' };
    }
    if (obj.byteSize > MAX_RECEIPT_BYTES) {
      return { ok: false, status: 413, error: 'Receipt exceeds maximum allowed byte size' };
    }
    byteSize = Math.round(obj.byteSize);
  } else if (approxBytes > MAX_RECEIPT_BYTES) {
    return { ok: false, status: 413, error: 'Receipt exceeds maximum allowed byte size' };
  }

  return { ok: true, mimeType, byteSize, chunks };
}

export function validateAvailabilityDates(
  rawDates: unknown,
  candidateStartDate?: string,
  candidateEndDate?: string,
): { ok: true; dates: string[] } | { ok: false; error: string } {
  if (!Array.isArray(rawDates)) {
    return { ok: false, error: 'dates must be an array' };
  }
  if (rawDates.length > MAX_DATES_COUNT) {
    return { ok: false, error: `Cannot select more than ${MAX_DATES_COUNT} dates` };
  }

  for (const item of rawDates) {
    if (!isValidCalendarDate(item)) {
      return { ok: false, error: 'Invalid date in availability list' };
    }
  }

  const hasWindow =
    isValidCalendarDate(candidateStartDate) && isValidCalendarDate(candidateEndDate);
  const filtered = hasWindow
    ? rawDates.filter((d) => d >= candidateStartDate && d <= candidateEndDate)
    : rawDates;

  return {
    ok: true,
    dates: Array.from(new Set(filtered)).sort(),
  };
}
