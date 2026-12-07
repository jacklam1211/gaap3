import { describe, expect, it, vi } from 'vitest';
import type { PartyState } from '../../../../shared/types';
import { sanitizePartyStateForClient } from '../db';
import { serverErrorResponse } from '../types';
import {
  isValidCalendarDate,
  sanitizeSpreadsheetText,
  validateAvailabilityDates,
  validateBaseAmountMinor,
  validateCurrencyCode,
  validateNumericString,
  validateReceiptPayload,
} from '../validation';
import { buildReceiptHeaders } from '../../parties/[code]/receipts/[receiptId]';

function makeSamplePartyState(): PartyState {
  return {
    hasPasscode: true,
    hostName: 'Alex',
    currentMemberId: 'mem_host',
    config: {
      partyCode: 'ABCD1234',
      title: 'Weekend Trip',
      description: '',
      hostSub: 'google_sub_123456',
      hostMemberId: 'mem_host',
      status: 'active',
      dateMode: 'single',
      candidateStartDate: '2026-12-20',
      candidateEndDate: '2026-12-22',
      targetDurationDays: 0,
      confirmedStartDate: '2026-12-21',
      confirmedEndDate: '2026-12-21',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    members: [],
    availability: [],
    expenses: [],
    settlements: [],
  };
}

describe('sanitizePartyStateForClient (SEC-01)', () => {
  it('preserves config.hostSub with isHost=true for the verified host', () => {
    const raw = makeSamplePartyState();
    const sanitized = sanitizePartyStateForClient(raw, 'google:google_sub_123456');

    expect(sanitized.isHost).toBe(true);
    expect(sanitized.config.hostSub).toBe(raw.config.hostSub);
  });

  it('redacts config.hostSub with isHost=false for guests, other users, and null callers', () => {
    const raw = makeSamplePartyState();
    for (const caller of ['guest:abcdef123456', 'google:other_sub_999', null, undefined]) {
      const sanitized = sanitizePartyStateForClient(raw, caller);
      expect(sanitized.isHost).toBe(false);
      expect(sanitized.config.hostSub).toBe('');
    }
    // Original object must remain unmutated
    expect(raw.config.hostSub).toBe('google_sub_123456');
  });
});

describe('buildReceiptHeaders (SEC-03)', () => {
  it('sets private no-store + Vary: X-Party-Passcode + nosniff for passcode-protected parties', () => {
    const headers = buildReceiptHeaders('image/webp', true);
    expect(headers['Content-Type']).toBe('image/webp');
    expect(headers['Cache-Control']).toBe('private, no-store');
    expect(headers.Vary).toBe('X-Party-Passcode');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('sets private cache (never public) + nosniff for parties without a passcode', () => {
    const headers = buildReceiptHeaders('image/jpeg', false);
    expect(headers['Content-Type']).toBe('image/jpeg');
    expect(headers['Cache-Control']).toBe('private, max-age=3600');
    expect(headers['Cache-Control']).not.toContain('public');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers.Vary).toBeUndefined();
  });
});

describe('serverErrorResponse (SEC-08)', () => {
  it('logs raw internal error server-side and returns only a sanitized 500 JSON message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const secretId = 'internal-db-secret-token';
      const internalErr = new Error(`D1 query failed on ${secretId}`);
      const res = serverErrorResponse('GET /api/test', internalErr, 'Failed to load party');

      expect(res.status).toBe(500);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const body = (await res.json()) as { error: string };
      expect(body).toEqual({ error: 'Failed to load party' });
      expect(JSON.stringify(body)).not.toContain(secretId);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Input validation helpers (SEC-11)', () => {
  it('validates real YYYY-MM-DD calendar dates and rejects impossible dates', () => {
    expect(isValidCalendarDate('2026-12-25')).toBe(true);
    expect(isValidCalendarDate('2024-02-29')).toBe(true); // leap year
    expect(isValidCalendarDate('2026-02-29')).toBe(false); // non-leap year
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('9999-99-99')).toBe(false);
    expect(isValidCalendarDate('not-a-date')).toBe(false);
  });

  it('validates 3-letter currency codes and optional supported allowlist', () => {
    expect(validateCurrencyCode('hkd', true)).toBe('HKD');
    expect(validateCurrencyCode('JPY', true)).toBe('JPY');
    expect(validateCurrencyCode('XYZ', true)).toBeNull();
    expect(validateCurrencyCode('XYZ', false)).toBe('XYZ');
    expect(validateCurrencyCode('US', false)).toBeNull();
    expect(validateCurrencyCode('USD1', false)).toBeNull();
    expect(validateCurrencyCode(null, false)).toBeNull();
  });

  it('validates baseAmountMinor and numeric strings against NaN, Infinity, and negatives', () => {
    expect(validateBaseAmountMinor(0)).toBe(0);
    expect(validateBaseAmountMinor(1250)).toBe(1250);
    expect(validateBaseAmountMinor('500')).toBe(500);
    expect(validateBaseAmountMinor(Number.NaN)).toBeNull();
    expect(validateBaseAmountMinor(Number.POSITIVE_INFINITY)).toBeNull();
    expect(validateBaseAmountMinor(-100)).toBeNull();
    expect(validateBaseAmountMinor('')).toBeNull();
    expect(validateBaseAmountMinor(null)).toBeNull();
    expect(validateBaseAmountMinor(1e15)).toBeNull();

    expect(validateNumericString('120.50', true)).toBe('120.50');
    expect(validateNumericString('0', false)).toBeNull();
    expect(validateNumericString('-5', true)).toBeNull();
    expect(validateNumericString('Infinity', true)).toBeNull();
  });

  it('validates receipt MIME type, Base64 format, and chunk limits', () => {
    const ok = validateReceiptPayload({
      mimeType: 'image/webp',
      byteSize: 3,
      chunks: ['AAAA'],
    });
    expect(ok.ok).toBe(true);

    const badMime = validateReceiptPayload({
      mimeType: 'image/svg+xml',
      byteSize: 10,
      chunks: ['AAAA'],
    });
    expect(badMime).toEqual({ ok: false, status: 400, error: 'Unsupported receipt image type' });

    const badB64 = validateReceiptPayload({
      mimeType: 'image/jpeg',
      byteSize: 10,
      chunks: ['<script>alert(1)</script>'],
    });
    expect(badB64).toEqual({ ok: false, status: 400, error: 'Receipt chunks must be valid Base64' });

    const tooMany = validateReceiptPayload({
      mimeType: 'image/webp',
      byteSize: 10,
      chunks: ['AA==', 'AA==', 'AA==', 'AA==', 'AA=='],
    });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.status).toBe(413);
  });

  it('validates availability dates, rejects invalid calendar dates, and clips to candidate window', () => {
    const valid = validateAvailabilityDates(
      ['2026-12-22', '2026-12-19', '2026-12-20', '2026-12-22'],
      '2026-12-20',
      '2026-12-23',
    );
    expect(valid).toEqual({ ok: true, dates: ['2026-12-20', '2026-12-22'] });

    const invalidDate = validateAvailabilityDates(['9999-99-99']);
    expect(invalidDate).toEqual({ ok: false, error: 'Invalid date in availability list' });

    const tooLong = validateAvailabilityDates(Array.from({ length: 400 }, () => '2026-12-20'));
    expect(tooLong.ok).toBe(false);
  });
});

describe('sanitizeSpreadsheetText & CSV formula defense (SEC-L4)', () => {
  it('prefixes formula-triggering characters with a single quote and leaves normal text unchanged', () => {
    expect(sanitizeSpreadsheetText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeSpreadsheetText('+cmd|calc!A0')).toBe("'+cmd|calc!A0");
    expect(sanitizeSpreadsheetText('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetText('@IMPORTXML()')).toBe("'@IMPORTXML()");
    expect(sanitizeSpreadsheetText('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeSpreadsheetText('\r=1+1')).toBe("'\r=1+1");
    expect(sanitizeSpreadsheetText('  =1+1')).toBe("'  =1+1");

    expect(sanitizeSpreadsheetText('Tokyo BBQ')).toBe('Tokyo BBQ');
    expect(sanitizeSpreadsheetText('Dinner - Shibuya')).toBe('Dinner - Shibuya');
    expect(sanitizeSpreadsheetText('')).toBe('');
  });

  it('is idempotent when applied multiple times', () => {
    const once = sanitizeSpreadsheetText('=IMPORTXML("https://evil.com","//a")');
    const twice = sanitizeSpreadsheetText(once);
    expect(once).toBe('\'=IMPORTXML("https://evil.com","//a")');
    expect(twice).toBe(once);
  });
});
