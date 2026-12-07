import { extractSpreadsheetId } from '../../../shared/spreadsheetId';
import type {
  AuthMode,
  AvailabilityRecord,
  DateMode,
  Expense,
  Member,
  PartyConfig,
  PartyState,
  PartyStatus,
  PartySummary,
  SettlementMode,
  SettlementRecord,
  SettlementStatus,
} from '../../../shared/types';
import { sha256Hex, verifyPasscode } from './crypto';
import {
  getServiceAccountToken,
  verifyHostIdToken,
  type VerifiedHostUser,
} from './googleAuth';
import type { Env } from './types';
import { sanitizeSpreadsheetText } from './validation';

export interface CallerIdentity {
  authMode: AuthMode;
  authKey: string;
  googleUser?: VerifiedHostUser;
}

/**
 * Resolves the caller's isolated identity from either a verified Google ID Token
 * (`google:<sub>`) or a client-generated localStorage guest token (`guest:<sha256>`).
 */
export async function resolveCallerIdentity(
  request: Request,
  env: Env,
): Promise<CallerIdentity | null> {
  const authHeader = request.headers.get('Authorization');
  if (authHeader) {
    const googleUser = await verifyHostIdToken(authHeader, env);
    if (googleUser) {
      return {
        authMode: 'google',
        authKey: `google:${googleUser.sub}`,
        googleUser,
      };
    }
  }

  const guestToken = (request.headers.get('X-Guest-Token') ?? '').trim();
  if (guestToken.length >= 12) {
    const hashed = await sha256Hex(guestToken);
    return {
      authMode: 'guest',
      authKey: `guest:${hashed}`,
    };
  }

  return null;
}

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export function assertValidSpreadsheetId(spreadsheetId: string): string {
  const trimmed = (spreadsheetId ?? '').trim();
  const extracted = extractSpreadsheetId(trimmed);
  if (!extracted || extracted !== trimmed) {
    const err = new Error('Invalid spreadsheetId format') as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  return encodeURIComponent(extracted);
}

export interface MasterPartyRow {
  rowIndex: number; // 1-based sheet row
  partyCode: string;
  spreadsheetId: string;
  title: string;
  hostSub: string;
  hostName: string;
  hostEmail: string;
  status: PartyStatus;
  dateMode: DateMode;
  baseCurrency: string;
  passcodeHash: string;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
  isDeleted?: boolean;
}

export interface ReceiptRow {
  rowIndex: number;
  receiptId: string;
  expenseId: string;
  mimeType: 'image/webp' | 'image/jpeg';
  byteSize: number;
  chunkCount: number;
  chunks: string[];
  uploadedByMemberId: string;
  createdAt: string;
}

async function sheetsFetch<T>(
  env: Env,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const token = await getServiceAccountToken(env);
  const res = await fetch(`${SHEETS_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(`Google Sheets API ${res.status}: ${text}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export async function getValues(
  env: Env,
  spreadsheetId: string,
  range: string,
): Promise<string[][]> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  const encoded = encodeURIComponent(range);
  const data = await sheetsFetch<{ values?: string[][] }>(
    env,
    `/${id}/values/${encoded}`,
  );
  return data.values ?? [];
}

export async function batchGetValues(
  env: Env,
  spreadsheetId: string,
  ranges: string[],
): Promise<Record<string, string[][]>> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  const params = new URLSearchParams();
  for (const r of ranges) params.append('ranges', r);
  const data = await sheetsFetch<{
    valueRanges?: { range: string; values?: string[][] }[];
  }>(env, `/${id}/values:batchGet?${params.toString()}`);

  const out: Record<string, string[][]> = {};
  (data.valueRanges ?? []).forEach((vr, idx) => {
    out[ranges[idx]] = vr.values ?? [];
  });
  return out;
}

export async function appendRow(
  env: Env,
  spreadsheetId: string,
  range: string,
  row: (string | number | boolean)[],
): Promise<void> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  const encoded = encodeURIComponent(range);
  await sheetsFetch(
    env,
    `/${id}/values/${encoded}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({ values: [row.map((v) => String(v))] }),
    },
  );
}

export async function updateRange(
  env: Env,
  spreadsheetId: string,
  range: string,
  values: (string | number | boolean)[][],
): Promise<void> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  const encoded = encodeURIComponent(range);
  await sheetsFetch(
    env,
    `/${id}/values/${encoded}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: values.map((row) => row.map((v) => String(v))),
      }),
    },
  );
}

export async function batchUpdateValues(
  env: Env,
  spreadsheetId: string,
  updates: { range: string; values: (string | number | boolean)[][] }[],
): Promise<void> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  await sheetsFetch(env, `/${id}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: updates.map((u) => ({
        range: u.range,
        values: u.values.map((row) => row.map((v) => String(v))),
      })),
    }),
  });
}

const REQUIRED_TABS = ['Config', 'Members', 'Availability', 'Expenses', 'Receipts', 'Settlements'];

export async function initializePartySpreadsheet(
  env: Env,
  spreadsheetId: string,
  config: PartyConfig,
  hostMember: Member,
): Promise<void> {
  const id = assertValidSpreadsheetId(spreadsheetId);
  const meta = await sheetsFetch<{
    sheets: { properties: { sheetId: number; title: string } }[];
  }>(env, `/${id}?fields=sheets.properties`);

  const existingTitles = new Set(meta.sheets.map((s) => s.properties.title));
  if (REQUIRED_TABS.some((tab) => existingTitles.has(tab))) {
    const err = new Error('Spreadsheet is already initialized') as Error & { status?: number };
    err.status = 409;
    throw err;
  }

  const requests: Record<string, unknown>[] = [];

  for (const tab of REQUIRED_TABS) {
    if (!existingTitles.has(tab)) {
      requests.push({ addSheet: { properties: { title: tab } } });
    }
  }

  if (requests.length > 0) {
    await sheetsFetch(env, `/${id}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
  }

  const configRows: [string, string][] = [
    ['key', 'value'],
    ['partyCode', config.partyCode],
    ['title', sanitizeSpreadsheetText(config.title)],
    ['description', sanitizeSpreadsheetText(config.description)],
    ['hostSub', config.hostSub],
    ['hostMemberId', config.hostMemberId],
    ['status', config.status],
    ['dateMode', config.dateMode],
    ['candidateStartDate', config.candidateStartDate],
    ['candidateEndDate', config.candidateEndDate],
    ['targetDurationDays', String(config.targetDurationDays)],
    ['confirmedStartDate', config.confirmedStartDate],
    ['confirmedEndDate', config.confirmedEndDate],
    ['baseCurrency', config.baseCurrency],
    ['settlementMode', config.settlementMode],
    ['createdAt', config.createdAt],
    ['updatedAt', config.updatedAt],
  ];

  await batchUpdateValues(env, spreadsheetId, [
    { range: 'Config!A1:B17', values: configRows },
    {
      range: 'Members!A1:H2',
      values: [
        ['memberId', 'displayName', 'isHost', 'avatarColor', 'joinedAt', 'isActive', 'authMode', 'authKey'],
        [
          hostMember.memberId,
          sanitizeSpreadsheetText(hostMember.displayName),
          String(hostMember.isHost),
          hostMember.avatarColor,
          hostMember.joinedAt,
          String(hostMember.isActive),
          'google',
          `google:${config.hostSub}`,
        ],
      ],
    },
    { range: 'Availability!A1:C1', values: [['memberId', 'datesJson', 'updatedAt']] },
    {
      range: 'Expenses!A1:N1',
      values: [
        [
          'expenseId',
          'item',
          'paidByMemberId',
          'originalAmount',
          'currency',
          'fxRate',
          'baseAmountMinor',
          'splitMemberIdsJson',
          'receiptId',
          'note',
          'createdByMemberId',
          'createdAt',
          'updatedAt',
          'isDeleted',
        ],
      ],
    },
    {
      range: 'Receipts!A1:K1',
      values: [
        [
          'receiptId',
          'expenseId',
          'mimeType',
          'byteSize',
          'chunkCount',
          'chunk1',
          'chunk2',
          'chunk3',
          'chunk4',
          'uploadedByMemberId',
          'createdAt',
        ],
      ],
    },
    {
      range: 'Settlements!A1:I1',
      values: [
        [
          'settlementId',
          'fromMemberId',
          'toMemberId',
          'amountMinor',
          'mode',
          'status',
          'markedByMemberId',
          'markedAt',
          'note',
        ],
      ],
    },
  ]);
}

// ---------- Master Sheet Helpers ----------

export function parseMasterRow(row: string[], rowIndex: number): MasterPartyRow {
  return {
    rowIndex,
    partyCode: row[0] ?? '',
    spreadsheetId: row[1] ?? '',
    title: row[2] ?? '',
    hostSub: row[3] ?? '',
    hostName: row[4] ?? '',
    hostEmail: row[5] ?? '',
    status: (row[6] as PartyStatus) || 'planning',
    dateMode: (row[7] as DateMode) || 'single',
    baseCurrency: row[8] || 'HKD',
    passcodeHash: row[9] ?? '',
    memberCount: Number(row[10] ?? 1) || 1,
    createdAt: row[11] ?? '',
    updatedAt: row[12] ?? '',
    isDeleted: row[13] === 'true',
  };
}

export function findActiveMasterPartyRowIndexFromRows(
  rows: string[][],
  partyCode: string,
): number | null {
  const normalized = partyCode.trim().toUpperCase();
  if (!normalized) return null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row?.[13] === 'true') continue;
    if ((row?.[0] ?? '').trim().toUpperCase() === normalized) {
      return i + 2;
    }
  }
  return null;
}

export function toPartySummary(m: MasterPartyRow): PartySummary {
  return {
    partyCode: m.partyCode,
    spreadsheetId: m.spreadsheetId,
    title: m.title,
    hostSub: m.hostSub,
    hostName: m.hostName,
    hostEmail: m.hostEmail,
    status: m.status,
    dateMode: m.dateMode,
    baseCurrency: m.baseCurrency,
    hasPasscode: Boolean(m.passcodeHash),
    memberCount: m.memberCount,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export async function listMasterParties(env: Env): Promise<MasterPartyRow[]> {
  const rows = await getValues(env, env.MASTER_SPREADSHEET_ID, 'Parties!A2:N');
  return rows
    .map((r, idx) => parseMasterRow(r, idx + 2))
    .filter((r) => Boolean(r.partyCode) && !r.isDeleted);
}

function masterCacheUrl(partyCode: string): string {
  return `https://cache.lets-party.internal/master/${encodeURIComponent(partyCode.toUpperCase())}`;
}

export async function lookupMasterParty(
  env: Env,
  partyCode: string,
  bypassCache = false,
): Promise<MasterPartyRow | null> {
  const normalized = partyCode.trim().toUpperCase();
  const cache = caches.default;
  const cacheKey = new Request(masterCacheUrl(normalized));

  if (!bypassCache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return (await cached.json()) as MasterPartyRow;
    }
  }

  const all = await listMasterParties(env);
  const found = all.find((p) => p.partyCode.toUpperCase() === normalized) ?? null;
  if (found) {
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(found), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
        },
      }),
    );
  }
  return found;
}

export async function invalidateMasterPartyCache(partyCode: string): Promise<void> {
  const normalized = partyCode.trim().toUpperCase();
  await caches.default.delete(new Request(masterCacheUrl(normalized)));
}

export async function appendMasterParty(env: Env, row: Omit<MasterPartyRow, 'rowIndex'>): Promise<void> {
  await appendRow(env, env.MASTER_SPREADSHEET_ID, 'Parties!A:N', [
    row.partyCode,
    row.spreadsheetId,
    sanitizeSpreadsheetText(row.title),
    row.hostSub,
    sanitizeSpreadsheetText(row.hostName),
    row.hostEmail,
    row.status,
    row.dateMode,
    row.baseCurrency,
    row.passcodeHash,
    row.memberCount,
    row.createdAt,
    row.updatedAt,
    String(Boolean(row.isDeleted)),
  ]);
  await invalidateMasterPartyCache(row.partyCode);
}

export async function findMasterPartyRowIndex(
  env: Env,
  partyCode: string,
): Promise<number | null> {
  const normalized = partyCode.trim().toUpperCase();
  if (!normalized) return null;
  const rows = await getValues(env, env.MASTER_SPREADSHEET_ID, 'Parties!A2:N');
  return findActiveMasterPartyRowIndexFromRows(rows, normalized);
}

export async function updateMasterParty(env: Env, updated: MasterPartyRow): Promise<void> {
  const freshRowIndex = await findMasterPartyRowIndex(env, updated.partyCode);
  if (!freshRowIndex) {
    throw new Error('Party not found');
  }
  await updateRange(env, env.MASTER_SPREADSHEET_ID, `Parties!A${freshRowIndex}:N${freshRowIndex}`, [
    [
      updated.partyCode,
      updated.spreadsheetId,
      sanitizeSpreadsheetText(updated.title),
      updated.hostSub,
      sanitizeSpreadsheetText(updated.hostName),
      updated.hostEmail,
      updated.status,
      updated.dateMode,
      updated.baseCurrency,
      updated.passcodeHash,
      updated.memberCount,
      updated.createdAt,
      updated.updatedAt,
      String(Boolean(updated.isDeleted)),
    ],
  ]);
  await invalidateMasterPartyCache(updated.partyCode);
}

export async function deleteMasterParty(env: Env, partyCode: string): Promise<boolean> {
  const rowIndex = await findMasterPartyRowIndex(env, partyCode);
  if (!rowIndex || rowIndex < 2) {
    await invalidateMasterPartyCache(partyCode);
    return false;
  }

  await updateRange(
    env,
    env.MASTER_SPREADSHEET_ID,
    `Parties!M${rowIndex}:N${rowIndex}`,
    [[new Date().toISOString(), 'true']],
  );
  await invalidateMasterPartyCache(partyCode);
  return true;
}

export async function requirePartyAccess(
  request: Request,
  env: Env,
  partyCode: string,
): Promise<{ master: MasterPartyRow } | { challenge: Response }> {
  const master = await lookupMasterParty(env, partyCode);
  if (!master) {
    return {
      challenge: new Response(JSON.stringify({ error: 'Party not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }
  if (master.passcodeHash) {
    const provided = request.headers.get('X-Party-Passcode') ?? '';
    const ok = await verifyPasscode(provided, master.passcodeHash);
    if (!ok) {
      return {
        challenge: new Response(
          JSON.stringify({
            requiresPasscode: true,
            title: master.title,
            hostName: master.hostName,
            partyCode: master.partyCode,
          }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      };
    }
  }
  return { master };
}

// ---------- Party Hydration & Serialization ----------

function safeJsonArray(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export async function loadPartyState(
  env: Env,
  master: MasterPartyRow,
  callerAuthKey?: string | null,
): Promise<PartyState> {
  const ranges = [
    'Config!A2:B',
    'Members!A2:H',
    'Availability!A2:C',
    'Expenses!A2:N',
    'Settlements!A2:I',
  ];
  const data = await batchGetValues(env, master.spreadsheetId, ranges);

  const cfgMap = new Map<string, string>();
  for (const row of data['Config!A2:B'] ?? []) {
    if (row[0]) cfgMap.set(row[0], row[1] ?? '');
  }

  const config: PartyConfig = {
    partyCode: cfgMap.get('partyCode') || master.partyCode,
    title: cfgMap.get('title') || master.title,
    description: cfgMap.get('description') ?? '',
    hostSub: cfgMap.get('hostSub') || master.hostSub,
    hostMemberId: cfgMap.get('hostMemberId') ?? '',
    status: (cfgMap.get('status') as PartyStatus) || master.status,
    dateMode: (cfgMap.get('dateMode') as DateMode) || master.dateMode,
    candidateStartDate: cfgMap.get('candidateStartDate') ?? '',
    candidateEndDate: cfgMap.get('candidateEndDate') ?? '',
    targetDurationDays: Number(cfgMap.get('targetDurationDays') ?? 0) || 0,
    confirmedStartDate: cfgMap.get('confirmedStartDate') ?? '',
    confirmedEndDate: cfgMap.get('confirmedEndDate') ?? '',
    baseCurrency: cfgMap.get('baseCurrency') || master.baseCurrency,
    settlementMode: (cfgMap.get('settlementMode') as SettlementMode) || 'simplified',
    createdAt: cfgMap.get('createdAt') || master.createdAt,
    updatedAt: cfgMap.get('updatedAt') || master.updatedAt,
  };

  const rawMembers = (data['Members!A2:H'] ?? []).filter((r) => Boolean(r[0]));
  const members: Member[] = rawMembers.map((r) => ({
    memberId: r[0],
    displayName: r[1] ?? '',
    isHost: r[2] === 'true',
    avatarColor: r[3] || '#C2412B',
    joinedAt: r[4] ?? '',
    isActive: r[5] !== 'false',
    authMode: r[6] === 'guest' ? 'guest' : r[6] === 'google' || r[2] === 'true' ? 'google' : undefined,
  }));

  let currentMemberId: string | null = null;
  if (callerAuthKey) {
    const matched = rawMembers.find((r) => r[5] !== 'false' && r[7] === callerAuthKey);
    if (matched) {
      currentMemberId = matched[0];
    } else if (callerAuthKey === `google:${config.hostSub}` && config.hostMemberId) {
      const hostActive = members.some(
        (m) => m.memberId === config.hostMemberId && m.isActive,
      );
      if (hostActive) currentMemberId = config.hostMemberId;
    }
  }

  const availability: AvailabilityRecord[] = (data['Availability!A2:C'] ?? [])
    .filter((r) => Boolean(r[0]))
    .map((r) => ({
      memberId: r[0],
      dates: safeJsonArray(r[1]),
      updatedAt: r[2] ?? '',
    }));

  const expenses: Expense[] = (data['Expenses!A2:N'] ?? [])
    .filter((r) => Boolean(r[0]))
    .map((r) => ({
      expenseId: r[0],
      item: r[1] ?? '',
      paidByMemberId: r[2] ?? '',
      originalAmount: r[3] ?? '0',
      currency: r[4] || config.baseCurrency,
      fxRate: r[5] || '1',
      baseAmountMinor: Number(r[6] ?? 0) || 0,
      splitMemberIds: safeJsonArray(r[7]),
      receiptId: r[8] ?? '',
      note: r[9] ?? '',
      createdByMemberId: r[10] ?? '',
      createdAt: r[11] ?? '',
      updatedAt: r[12] ?? '',
      isDeleted: r[13] === 'true',
    }));

  const settlements: SettlementRecord[] = (data['Settlements!A2:I'] ?? [])
    .filter((r) => Boolean(r[0]))
    .map((r) => ({
      settlementId: r[0],
      fromMemberId: r[1] ?? '',
      toMemberId: r[2] ?? '',
      amountMinor: Number(r[3] ?? 0) || 0,
      mode: (r[4] as SettlementMode) || 'simplified',
      status: (r[5] as SettlementStatus) || 'pending',
      markedByMemberId: r[6] ?? '',
      markedAt: r[7] ?? '',
      note: r[8] ?? '',
    }));

  return {
    spreadsheetId: master.spreadsheetId,
    hasPasscode: Boolean(master.passcodeHash),
    hostName: master.hostName,
    currentMemberId,
    config,
    members,
    availability,
    expenses,
    settlements,
  };
}

export function sanitizePartyStateForClient(
  state: PartyState,
  callerAuthKey?: string | null,
): PartyState {
  const isHost = Boolean(
    callerAuthKey &&
      state.config.hostSub &&
      callerAuthKey === `google:${state.config.hostSub}`,
  );
  return {
    ...state,
    isHost,
    spreadsheetId: isHost ? state.spreadsheetId : '',
    config: {
      ...state.config,
      hostSub: isHost ? state.config.hostSub : '',
    },
  };
}

export async function writeConfigObject(
  env: Env,
  spreadsheetId: string,
  config: PartyConfig,
): Promise<void> {
  const rows: [string, string][] = [
    ['partyCode', config.partyCode],
    ['title', sanitizeSpreadsheetText(config.title)],
    ['description', sanitizeSpreadsheetText(config.description)],
    ['hostSub', config.hostSub],
    ['hostMemberId', config.hostMemberId],
    ['status', config.status],
    ['dateMode', config.dateMode],
    ['candidateStartDate', config.candidateStartDate],
    ['candidateEndDate', config.candidateEndDate],
    ['targetDurationDays', String(config.targetDurationDays)],
    ['confirmedStartDate', config.confirmedStartDate],
    ['confirmedEndDate', config.confirmedEndDate],
    ['baseCurrency', config.baseCurrency],
    ['settlementMode', config.settlementMode],
    ['createdAt', config.createdAt],
    ['updatedAt', config.updatedAt],
  ];
  await updateRange(env, spreadsheetId, 'Config!A2:B17', rows);
}

export async function findRowIndexById(
  env: Env,
  spreadsheetId: string,
  tabName: string,
  id: string,
): Promise<number | null> {
  const colValues = await getValues(env, spreadsheetId, `${tabName}!A2:A`);
  for (let i = 0; i < colValues.length; i++) {
    if (colValues[i]?.[0] === id) {
      return i + 2;
    }
  }
  return null;
}

export async function getReceiptById(
  env: Env,
  spreadsheetId: string,
  receiptId: string,
): Promise<ReceiptRow | null> {
  const rows = await getValues(env, spreadsheetId, 'Receipts!A2:K');
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r[0] === receiptId) {
      const chunkCount = Math.min(4, Math.max(1, Number(r[4] ?? 1) || 1));
      const chunks = [r[5] ?? '', r[6] ?? '', r[7] ?? '', r[8] ?? ''].slice(0, chunkCount);
      return {
        rowIndex: i + 2,
        receiptId: r[0],
        expenseId: r[1] ?? '',
        mimeType: r[2] === 'image/jpeg' ? 'image/jpeg' : 'image/webp',
        byteSize: Number(r[3] ?? 0) || 0,
        chunkCount,
        chunks,
        uploadedByMemberId: r[9] ?? '',
        createdAt: r[10] ?? '',
      };
    }
  }
  return null;
}

export function serializeExpenseRow(e: Expense): string[] {
  return [
    e.expenseId,
    sanitizeSpreadsheetText(e.item),
    e.paidByMemberId,
    e.originalAmount,
    e.currency,
    e.fxRate,
    String(e.baseAmountMinor),
    JSON.stringify(e.splitMemberIds),
    e.receiptId,
    sanitizeSpreadsheetText(e.note),
    e.createdByMemberId,
    e.createdAt,
    e.updatedAt,
    String(e.isDeleted),
  ];
}
