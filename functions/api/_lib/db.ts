import type {
  AuthMode,
  AvailabilityRecord,
  DateMode,
  EncryptedAvailabilityWire,
  EncryptedExpenseWire,
  EncryptedMemberWire,
  EncryptedPartyEnvelope,
  EncryptedPartySummaryRow,
  EncryptedSettlementWire,
  Expense,
  Member,
  PartyConfig,
  PartyState,
  PartyStatus,
  PartySummary,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementRecord,
  SettlementStatus,
} from '../../../shared/types';
import { sha256Hex, verifyPasscode } from './crypto';
import { verifyHostIdToken, type VerifiedHostUser } from './googleAuth';
import type { Env } from './types';

export interface CallerIdentity {
  authMode: AuthMode;
  authKey: string;
  googleUser?: VerifiedHostUser;
}

export type PartyConfigPayload = PartyConfig & {
  hostName: string;
  hostEmail: string;
};

export interface MemberProfilePayload {
  displayName: string;
  avatarColor: string;
}

export interface ExpensePayload {
  item: string;
  paidByMemberId: string;
  originalAmount: string;
  currency: string;
  fxRate: string;
  baseAmountMinor: number;
  splitMemberIds: string[];
  note: string;
  createdByMemberId: string;
}

export interface SettlementPayload {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  mode: SettlementMode;
  markedByMemberId: string;
  markedAt: string;
  note: string;
}

export interface PartyDbRow {
  party_code: string;
  host_sub: string;
  status: PartyStatus;
  passcode_hash: string;
  passcode_salt: string;
  wrapped_party_key: string;
  encryption_version: number;
  member_count: number;
  config_payload: string;
  config_iv: string;
  created_at: string;
  updated_at: string;
  expires_at: string;
  is_deleted: number;
}

export interface MemberDbRow {
  party_code: string;
  member_id: string;
  is_host: number;
  is_active: number;
  auth_mode: AuthMode;
  auth_key: string;
  profile_payload: string;
  profile_iv: string;
  joined_at: string;
}

export interface AvailabilityDbRow {
  party_code: string;
  member_id: string;
  dates_payload: string;
  dates_iv: string;
  updated_at: string;
}

export interface ExpenseDbRow {
  party_code: string;
  expense_id: string;
  receipt_id: string;
  expense_payload: string;
  expense_iv: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

export interface ReceiptDbRow {
  party_code: string;
  receipt_id: string;
  expense_id: string;
  mime_type: 'image/webp' | 'image/jpeg';
  byte_size: number;
  data_base64: string;
  data_iv: string;
  uploaded_by_member_id: string;
  created_at: string;
}

export interface SettlementDbRow {
  party_code: string;
  settlement_id: string;
  sort_order: number;
  status: SettlementStatus;
  settlement_payload: string;
  settlement_iv: string;
  updated_at: string;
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

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizePartyCode(partyCode: string): string {
  return partyCode.trim().toUpperCase();
}

export function parseConfigPayload(row: PartyDbRow): PartyConfigPayload {
  const parsed = safeJsonParse<Partial<PartyConfigPayload>>(row.config_payload, {});
  const dateMode: DateMode =
    parsed.dateMode === 'range' || parsed.dateMode === 'confirmed' ? parsed.dateMode : 'single';
  const settlementMode: SettlementMode =
    parsed.settlementMode === 'pairwise' ? 'pairwise' : 'simplified';

  return {
    partyCode: parsed.partyCode || row.party_code,
    title: parsed.title ?? '',
    description: parsed.description ?? '',
    hostSub: parsed.hostSub || row.host_sub,
    hostMemberId: parsed.hostMemberId ?? '',
    status: row.status || parsed.status || 'planning',
    dateMode,
    candidateStartDate: parsed.candidateStartDate ?? '',
    candidateEndDate: parsed.candidateEndDate ?? '',
    targetDurationDays: Number(parsed.targetDurationDays ?? 0) || 0,
    confirmedStartDate: parsed.confirmedStartDate ?? '',
    confirmedEndDate: parsed.confirmedEndDate ?? '',
    baseCurrency: parsed.baseCurrency || 'HKD',
    settlementMode,
    createdAt: parsed.createdAt || row.created_at,
    updatedAt: row.updated_at || parsed.updatedAt || row.created_at,
    hostName: parsed.hostName ?? '',
    hostEmail: parsed.hostEmail ?? '',
  };
}

export async function getPartyByCode(env: Env, partyCode: string): Promise<PartyDbRow | null> {
  const code = normalizePartyCode(partyCode);
  if (!code) return null;
  return env.DB.prepare(
    'SELECT * FROM parties WHERE party_code = ? AND is_deleted = 0 LIMIT 1',
  )
    .bind(code)
    .first<PartyDbRow>();
}

export async function partyCodeExists(env: Env, partyCode: string): Promise<boolean> {
  const code = normalizePartyCode(partyCode);
  if (!code) return false;
  const row = await env.DB.prepare('SELECT 1 AS found FROM parties WHERE party_code = ? LIMIT 1')
    .bind(code)
    .first<{ found: number }>();
  return Boolean(row);
}

export async function requirePartyAccess(
  request: Request,
  env: Env,
  partyCode: string,
): Promise<{ party: PartyDbRow } | { challenge: Response }> {
  const party = await getPartyByCode(env, partyCode);
  if (!party) {
    return {
      challenge: new Response(JSON.stringify({ error: 'Party not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }

  if (party.passcode_hash) {
    const provided = request.headers.get('X-Party-Passcode') ?? '';
    const ok = await verifyPasscode(provided, party.passcode_hash);
    if (!ok) {
      if (party.encryption_version === 1) {
        return {
          challenge: new Response(
            JSON.stringify({
              requiresPasscode: true,
              title: '',
              hostName: '',
              partyCode: party.party_code,
              encryptionVersion: 1,
              passcodeSalt: party.passcode_salt,
            }),
            {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        };
      }
      const cfg = parseConfigPayload(party);
      return {
        challenge: new Response(
          JSON.stringify({
            requiresPasscode: true,
            title: cfg.title,
            hostName: cfg.hostName,
            partyCode: party.party_code,
          }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      };
    }
  }

  return { party };
}

export async function listHostParties(env: Env, hostSub: string): Promise<PartySummary[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM parties WHERE host_sub = ? AND is_deleted = 0 ORDER BY updated_at DESC',
  )
    .bind(hostSub)
    .all<PartyDbRow>();

  return (res.results ?? []).map((row) => {
    const cfg = parseConfigPayload(row);
    return {
      partyCode: row.party_code,
      title: cfg.title,
      hostSub: row.host_sub,
      hostName: cfg.hostName,
      hostEmail: cfg.hostEmail,
      status: row.status,
      dateMode: cfg.dateMode,
      baseCurrency: cfg.baseCurrency,
      hasPasscode: Boolean(row.passcode_hash),
      memberCount: row.member_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export async function createPartyInDb(
  env: Env,
  params: {
    partyCode: string;
    hostSub: string;
    status: PartyStatus;
    passcodeHash: string;
    configPayload: PartyConfigPayload;
    hostMember: Member;
    now: string;
  },
): Promise<PartyDbRow> {
  const code = normalizePartyCode(params.partyCode);
  const configJson = JSON.stringify(params.configPayload);
  const profileJson = JSON.stringify({
    displayName: params.hostMember.displayName,
    avatarColor: params.hostMember.avatarColor,
  } satisfies MemberProfilePayload);
  const authKey = `google:${params.hostSub}`;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO parties (
        party_code, host_sub, status, passcode_hash, passcode_salt, wrapped_party_key,
        encryption_version, member_count, config_payload, config_iv, created_at, updated_at, expires_at, is_deleted
      ) VALUES (?, ?, ?, ?, '', '', 0, 1, ?, '', ?, ?, '', 0)`,
    ).bind(
      code,
      params.hostSub,
      params.status,
      params.passcodeHash,
      configJson,
      params.now,
      params.now,
    ),
    env.DB.prepare(
      `INSERT INTO members (
        party_code, member_id, is_host, is_active, auth_mode, auth_key,
        profile_payload, profile_iv, joined_at
      ) VALUES (?, ?, 1, 1, 'google', ?, ?, '', ?)`,
    ).bind(code, params.hostMember.memberId, authKey, profileJson, params.hostMember.joinedAt),
  ]);

  return {
    party_code: code,
    host_sub: params.hostSub,
    status: params.status,
    passcode_hash: params.passcodeHash,
    passcode_salt: '',
    wrapped_party_key: '',
    encryption_version: 0,
    member_count: 1,
    config_payload: configJson,
    config_iv: '',
    created_at: params.now,
    updated_at: params.now,
    expires_at: '',
    is_deleted: 0,
  };
}

export async function loadPartyState(
  env: Env,
  partyRow: PartyDbRow,
  callerAuthKey?: string | null,
): Promise<PartyState> {
  const code = partyRow.party_code;
  const [membersRes, availRes, expensesRes, settlementsRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE party_code = ? ORDER BY joined_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM availability WHERE party_code = ?').bind(code),
    env.DB.prepare('SELECT * FROM expenses WHERE party_code = ? ORDER BY created_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM settlements WHERE party_code = ? ORDER BY sort_order ASC').bind(
      code,
    ),
  ]);

  const fullCfg = parseConfigPayload(partyRow);
  const hostName = fullCfg.hostName;
  const config: PartyConfig = {
    partyCode: fullCfg.partyCode,
    title: fullCfg.title,
    description: fullCfg.description,
    hostSub: fullCfg.hostSub,
    hostMemberId: fullCfg.hostMemberId,
    status: fullCfg.status,
    dateMode: fullCfg.dateMode,
    candidateStartDate: fullCfg.candidateStartDate,
    candidateEndDate: fullCfg.candidateEndDate,
    targetDurationDays: fullCfg.targetDurationDays,
    confirmedStartDate: fullCfg.confirmedStartDate,
    confirmedEndDate: fullCfg.confirmedEndDate,
    baseCurrency: fullCfg.baseCurrency,
    settlementMode: fullCfg.settlementMode,
    createdAt: fullCfg.createdAt,
    updatedAt: fullCfg.updatedAt,
  };

  const memberRows = (membersRes?.results ?? []) as unknown as MemberDbRow[];
  const members: Member[] = memberRows.map((r) => {
    const profile = safeJsonParse<Partial<MemberProfilePayload>>(r.profile_payload, {});
    return {
      memberId: r.member_id,
      displayName: profile.displayName ?? '',
      isHost: Boolean(r.is_host),
      avatarColor: profile.avatarColor || '#C2412B',
      joinedAt: r.joined_at,
      isActive: Boolean(r.is_active),
      authMode: r.auth_mode === 'google' ? 'google' : 'guest',
    };
  });

  let currentMemberId: string | null = null;
  if (callerAuthKey) {
    const matched = memberRows.find((r) => Boolean(r.is_active) && r.auth_key === callerAuthKey);
    if (matched) {
      currentMemberId = matched.member_id;
    } else if (callerAuthKey === `google:${config.hostSub}` && config.hostMemberId) {
      const hostActive = members.some(
        (m) => m.memberId === config.hostMemberId && m.isActive,
      );
      if (hostActive) currentMemberId = config.hostMemberId;
    }
  }

  const availRows = (availRes?.results ?? []) as unknown as AvailabilityDbRow[];
  const availability: AvailabilityRecord[] = availRows.map((r) => {
    const parsed = safeJsonParse<unknown>(r.dates_payload, []);
    return {
      memberId: r.member_id,
      dates: Array.isArray(parsed) ? parsed.map(String) : [],
      updatedAt: r.updated_at,
    };
  });

  const expenseRows = (expensesRes?.results ?? []) as unknown as ExpenseDbRow[];
  const expenses: Expense[] = expenseRows.map((r) => {
    const payload = safeJsonParse<Partial<ExpensePayload>>(r.expense_payload, {});
    return {
      expenseId: r.expense_id,
      item: payload.item ?? '',
      paidByMemberId: payload.paidByMemberId ?? '',
      originalAmount: payload.originalAmount ?? '0',
      currency: payload.currency || config.baseCurrency,
      fxRate: payload.fxRate || '1',
      baseAmountMinor: Number(payload.baseAmountMinor ?? 0) || 0,
      splitMemberIds: Array.isArray(payload.splitMemberIds)
        ? payload.splitMemberIds.map(String)
        : [],
      receiptId: r.receipt_id ?? '',
      note: payload.note ?? '',
      createdByMemberId: payload.createdByMemberId ?? '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      isDeleted: Boolean(r.is_deleted),
    };
  });

  const settlementRows = (settlementsRes?.results ?? []) as unknown as SettlementDbRow[];
  const settlements: SettlementRecord[] = settlementRows.map((r) => {
    const payload = safeJsonParse<Partial<SettlementPayload>>(r.settlement_payload, {});
    return {
      settlementId: r.settlement_id,
      fromMemberId: payload.fromMemberId ?? '',
      toMemberId: payload.toMemberId ?? '',
      amountMinor: Number(payload.amountMinor ?? 0) || 0,
      mode: payload.mode === 'pairwise' ? 'pairwise' : 'simplified',
      status: r.status || 'pending',
      markedByMemberId: payload.markedByMemberId ?? '',
      markedAt: payload.markedAt ?? '',
      note: payload.note ?? '',
    };
  });

  return {
    hasPasscode: Boolean(partyRow.passcode_hash),
    hostName,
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
    config: {
      ...state.config,
      hostSub: isHost ? state.config.hostSub : '',
    },
  };
}

export async function updatePartyInDb(
  env: Env,
  partyCode: string,
  updates: {
    status: PartyStatus;
    passcodeHash: string;
    configPayload: PartyConfigPayload;
    updatedAt: string;
  },
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.prepare(
    `UPDATE parties
     SET status = ?, passcode_hash = ?, config_payload = ?, config_iv = '', updated_at = ?
     WHERE party_code = ? AND is_deleted = 0`,
  )
    .bind(
      updates.status,
      updates.passcodeHash,
      JSON.stringify(updates.configPayload),
      updates.updatedAt,
      code,
    )
    .run();
}

export async function deletePartyInDb(env: Env, partyCode: string): Promise<boolean> {
  const code = normalizePartyCode(partyCode);
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM receipts WHERE party_code = ?').bind(code),
    env.DB.prepare('DELETE FROM settlements WHERE party_code = ?').bind(code),
    env.DB.prepare('DELETE FROM expenses WHERE party_code = ?').bind(code),
    env.DB.prepare('DELETE FROM availability WHERE party_code = ?').bind(code),
    env.DB.prepare('DELETE FROM members WHERE party_code = ?').bind(code),
    env.DB.prepare('DELETE FROM parties WHERE party_code = ?').bind(code),
  ]);
  const partyDeleteRes = results[results.length - 1];
  return (partyDeleteRes?.meta?.changes ?? 0) > 0;
}

export async function listPartyMembers(env: Env, partyCode: string): Promise<MemberDbRow[]> {
  const code = normalizePartyCode(partyCode);
  const res = await env.DB.prepare(
    'SELECT * FROM members WHERE party_code = ? ORDER BY joined_at ASC',
  )
    .bind(code)
    .all<MemberDbRow>();
  return res.results ?? [];
}

export async function addMemberInDb(
  env: Env,
  partyCode: string,
  member: Member,
  authMode: AuthMode,
  authKey: string,
  nextActiveCount: number,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  const profileJson = JSON.stringify({
    displayName: member.displayName,
    avatarColor: member.avatarColor,
  } satisfies MemberProfilePayload);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (
        party_code, member_id, is_host, is_active, auth_mode, auth_key,
        profile_payload, profile_iv, joined_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`,
    ).bind(
      code,
      member.memberId,
      member.isHost ? 1 : 0,
      member.isActive ? 1 : 0,
      authMode,
      authKey,
      profileJson,
      member.joinedAt,
    ),
    env.DB.prepare(
      'UPDATE parties SET member_count = ?, updated_at = ? WHERE party_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function deactivateMemberInDb(
  env: Env,
  partyCode: string,
  memberId: string,
  nextActiveCount: number,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE members SET is_active = 0 WHERE party_code = ? AND member_id = ?',
    ).bind(code, memberId),
    env.DB.prepare(
      'UPDATE parties SET member_count = ?, updated_at = ? WHERE party_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function upsertAvailabilityInDb(
  env: Env,
  partyCode: string,
  memberId: string,
  dates: string[],
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.prepare(
    `INSERT INTO availability (party_code, member_id, dates_payload, dates_iv, updated_at)
     VALUES (?, ?, ?, '', ?)
     ON CONFLICT(party_code, member_id)
     DO UPDATE SET dates_payload = excluded.dates_payload, dates_iv = '', updated_at = excluded.updated_at`,
  )
    .bind(code, memberId, JSON.stringify(dates), now)
    .run();
}

function serializeExpensePayload(e: Expense): string {
  const payload: ExpensePayload = {
    item: e.item,
    paidByMemberId: e.paidByMemberId,
    originalAmount: e.originalAmount,
    currency: e.currency,
    fxRate: e.fxRate,
    baseAmountMinor: e.baseAmountMinor,
    splitMemberIds: e.splitMemberIds,
    note: e.note,
    createdByMemberId: e.createdByMemberId,
  };
  return JSON.stringify(payload);
}

export function hydrateExpenseRow(row: ExpenseDbRow, fallbackCurrency = 'HKD'): Expense {
  const payload = safeJsonParse<Partial<ExpensePayload>>(row.expense_payload, {});
  return {
    expenseId: row.expense_id,
    item: payload.item ?? '',
    paidByMemberId: payload.paidByMemberId ?? '',
    originalAmount: payload.originalAmount ?? '0',
    currency: payload.currency || fallbackCurrency,
    fxRate: payload.fxRate || '1',
    baseAmountMinor: Number(payload.baseAmountMinor ?? 0) || 0,
    splitMemberIds: Array.isArray(payload.splitMemberIds)
      ? payload.splitMemberIds.map(String)
      : [],
    receiptId: row.receipt_id ?? '',
    note: payload.note ?? '',
    createdByMemberId: payload.createdByMemberId ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isDeleted: Boolean(row.is_deleted),
  };
}

export async function createExpenseInDb(
  env: Env,
  partyCode: string,
  expense: Expense,
  receipt?: ReceiptChunkPayload,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  const statements: D1PreparedStatement[] = [];

  if (receipt && expense.receiptId) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO receipts (
          party_code, receipt_id, expense_id, mime_type, byte_size, data_base64,
          data_iv, uploaded_by_member_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`,
      ).bind(
        code,
        expense.receiptId,
        expense.expenseId,
        receipt.mimeType,
        receipt.byteSize,
        receipt.chunks.join(''),
        expense.createdByMemberId,
        expense.createdAt,
      ),
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO expenses (
        party_code, expense_id, receipt_id, expense_payload, expense_iv,
        is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '', ?, ?, ?)`,
    ).bind(
      code,
      expense.expenseId,
      expense.receiptId,
      serializeExpensePayload(expense),
      expense.isDeleted ? 1 : 0,
      expense.createdAt,
      expense.updatedAt,
    ),
    env.DB.prepare('UPDATE parties SET updated_at = ? WHERE party_code = ?').bind(
      expense.updatedAt,
      code,
    ),
  );

  await env.DB.batch(statements);
}

export async function getExpenseInDb(
  env: Env,
  partyCode: string,
  expenseId: string,
): Promise<ExpenseDbRow | null> {
  const code = normalizePartyCode(partyCode);
  return env.DB.prepare(
    'SELECT * FROM expenses WHERE party_code = ? AND expense_id = ? LIMIT 1',
  )
    .bind(code, expenseId)
    .first<ExpenseDbRow>();
}

export async function updateExpenseInDb(
  env: Env,
  partyCode: string,
  expense: Expense,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE expenses
       SET expense_payload = ?, expense_iv = '', updated_at = ?
       WHERE party_code = ? AND expense_id = ?`,
    ).bind(serializeExpensePayload(expense), expense.updatedAt, code, expense.expenseId),
    env.DB.prepare('UPDATE parties SET updated_at = ? WHERE party_code = ?').bind(
      expense.updatedAt,
      code,
    ),
  ]);
}

export async function softDeleteExpenseInDb(
  env: Env,
  partyCode: string,
  expenseId: string,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE expenses SET is_deleted = 1, updated_at = ? WHERE party_code = ? AND expense_id = ?',
    ).bind(now, code, expenseId),
    env.DB.prepare('UPDATE parties SET updated_at = ? WHERE party_code = ?').bind(now, code),
  ]);
}

export async function getReceiptById(
  env: Env,
  partyCode: string,
  receiptId: string,
): Promise<ReceiptDbRow | null> {
  const code = normalizePartyCode(partyCode);
  return env.DB.prepare(
    'SELECT * FROM receipts WHERE party_code = ? AND receipt_id = ? LIMIT 1',
  )
    .bind(code, receiptId)
    .first<ReceiptDbRow>();
}

function serializeSettlementPayload(s: SettlementRecord): string {
  const payload: SettlementPayload = {
    fromMemberId: s.fromMemberId,
    toMemberId: s.toMemberId,
    amountMinor: s.amountMinor,
    mode: s.mode,
    markedByMemberId: s.markedByMemberId,
    markedAt: s.markedAt,
    note: s.note,
  };
  return JSON.stringify(payload);
}

export async function replaceSettlementsAndLockInDb(
  env: Env,
  partyCode: string,
  records: SettlementRecord[],
  nextStatus: PartyStatus,
  configPayload: PartyConfigPayload,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM settlements WHERE party_code = ?').bind(code),
  ];

  records.forEach((r, idx) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO settlements (
          party_code, settlement_id, sort_order, status, settlement_payload, settlement_iv, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', ?)`,
      ).bind(code, r.settlementId, idx, r.status, serializeSettlementPayload(r), now),
    );
  });

  statements.push(
    env.DB.prepare(
      `UPDATE parties
       SET status = ?, config_payload = ?, config_iv = '', updated_at = ?
       WHERE party_code = ? AND is_deleted = 0`,
    ).bind(nextStatus, JSON.stringify(configPayload), now, code),
  );

  await env.DB.batch(statements);
}

export async function getSettlementInDb(
  env: Env,
  partyCode: string,
  settlementId: string,
): Promise<SettlementDbRow | null> {
  const code = normalizePartyCode(partyCode);
  return env.DB.prepare(
    'SELECT * FROM settlements WHERE party_code = ? AND settlement_id = ? LIMIT 1',
  )
    .bind(code, settlementId)
    .first<SettlementDbRow>();
}

export function hydrateSettlementRow(row: SettlementDbRow): SettlementRecord {
  const payload = safeJsonParse<Partial<SettlementPayload>>(row.settlement_payload, {});
  return {
    settlementId: row.settlement_id,
    fromMemberId: payload.fromMemberId ?? '',
    toMemberId: payload.toMemberId ?? '',
    amountMinor: Number(payload.amountMinor ?? 0) || 0,
    mode: payload.mode === 'pairwise' ? 'pairwise' : 'simplified',
    status: row.status || 'pending',
    markedByMemberId: payload.markedByMemberId ?? '',
    markedAt: payload.markedAt ?? '',
    note: payload.note ?? '',
  };
}

export async function updateSettlementInDb(
  env: Env,
  partyRow: PartyDbRow,
  settlement: SettlementRecord,
  now: string,
): Promise<PartyDbRow> {
  const code = partyRow.party_code;
  await env.DB.prepare(
    `UPDATE settlements
     SET status = ?, settlement_payload = ?, settlement_iv = '', updated_at = ?
     WHERE party_code = ? AND settlement_id = ?`,
  )
    .bind(settlement.status, serializeSettlementPayload(settlement), now, code, settlement.settlementId)
    .run();

  const statusesRes = await env.DB.prepare(
    'SELECT status FROM settlements WHERE party_code = ?',
  )
    .bind(code)
    .all<{ status: SettlementStatus }>();
  const rows = statusesRes.results ?? [];
  const allConfirmed = rows.length > 0 && rows.every((r) => r.status === 'confirmed');
  const desiredPartyStatus: PartyStatus =
    partyRow.status === 'settling' || partyRow.status === 'settled'
      ? allConfirmed
        ? 'settled'
        : 'settling'
      : partyRow.status;

  const cfg = parseConfigPayload(partyRow);
  const nextConfigPayload: PartyConfigPayload = {
    ...cfg,
    status: desiredPartyStatus,
    updatedAt: now,
  };
  const nextConfigJson = JSON.stringify(nextConfigPayload);

  await env.DB.prepare(
    'UPDATE parties SET status = ?, config_payload = ?, updated_at = ? WHERE party_code = ?',
  )
    .bind(desiredPartyStatus, nextConfigJson, now, code)
    .run();

  return {
    ...partyRow,
    status: desiredPartyStatus,
    config_payload: nextConfigJson,
    updated_at: now,
  };
}

// ---------- Zero-Knowledge E2EE Helpers (encryption_version = 1) ----------

export async function listHostPartiesMixed(
  env: Env,
  hostSub: string,
): Promise<(EncryptedPartySummaryRow | PartySummary)[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM parties WHERE host_sub = ? AND is_deleted = 0 ORDER BY updated_at DESC',
  )
    .bind(hostSub)
    .all<PartyDbRow>();

  return (res.results ?? []).map((row) => {
    if (row.encryption_version === 1) {
      return {
        encryptionVersion: 1,
        partyCode: row.party_code,
        hostSub: row.host_sub,
        status: row.status,
        hasPasscode: Boolean(row.passcode_hash),
        memberCount: row.member_count,
        configPayload: row.config_payload,
        configIv: row.config_iv,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      } satisfies EncryptedPartySummaryRow;
    }
    const cfg = parseConfigPayload(row);
    return {
      partyCode: row.party_code,
      title: cfg.title,
      hostSub: row.host_sub,
      hostName: cfg.hostName,
      hostEmail: cfg.hostEmail,
      status: row.status,
      dateMode: cfg.dateMode,
      baseCurrency: cfg.baseCurrency,
      hasPasscode: Boolean(row.passcode_hash),
      memberCount: row.member_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    } satisfies PartySummary;
  });
}

export async function createEncryptedPartyInDb(
  env: Env,
  params: {
    partyCode: string;
    hostSub: string;
    hostMemberId: string;
    status: PartyStatus;
    passcodeHash: string;
    passcodeSalt: string;
    wrappedPartyKey: string;
    configPayload: string;
    configIv: string;
    hostProfilePayload: string;
    hostProfileIv: string;
    now: string;
  },
): Promise<PartyDbRow> {
  const code = normalizePartyCode(params.partyCode);
  const authKey = `google:${params.hostSub}`;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO parties (
        party_code, host_sub, status, passcode_hash, passcode_salt, wrapped_party_key,
        encryption_version, member_count, config_payload, config_iv, created_at, updated_at, expires_at, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, '', 0)`,
    ).bind(
      code,
      params.hostSub,
      params.status,
      params.passcodeHash,
      params.passcodeSalt,
      params.wrappedPartyKey,
      params.configPayload,
      params.configIv,
      params.now,
      params.now,
    ),
    env.DB.prepare(
      `INSERT INTO members (
        party_code, member_id, is_host, is_active, auth_mode, auth_key,
        profile_payload, profile_iv, joined_at
      ) VALUES (?, ?, 1, 1, 'google', ?, ?, ?, ?)`,
    ).bind(
      code,
      params.hostMemberId,
      authKey,
      params.hostProfilePayload,
      params.hostProfileIv,
      params.now,
    ),
  ]);

  return {
    party_code: code,
    host_sub: params.hostSub,
    status: params.status,
    passcode_hash: params.passcodeHash,
    passcode_salt: params.passcodeSalt,
    wrapped_party_key: params.wrappedPartyKey,
    encryption_version: 1,
    member_count: 1,
    config_payload: params.configPayload,
    config_iv: params.configIv,
    created_at: params.now,
    updated_at: params.now,
    expires_at: '',
    is_deleted: 0,
  };
}

export async function loadEncryptedPartyEnvelope(
  env: Env,
  partyRow: PartyDbRow,
  callerAuthKey?: string | null,
): Promise<EncryptedPartyEnvelope> {
  const code = partyRow.party_code;
  const [membersRes, availRes, expensesRes, settlementsRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE party_code = ? ORDER BY joined_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM availability WHERE party_code = ?').bind(code),
    env.DB.prepare('SELECT * FROM expenses WHERE party_code = ? ORDER BY created_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM settlements WHERE party_code = ? ORDER BY sort_order ASC').bind(
      code,
    ),
  ]);

  const memberRows = (membersRes?.results ?? []) as unknown as MemberDbRow[];
  const isHost = Boolean(callerAuthKey && callerAuthKey === `google:${partyRow.host_sub}`);

  let currentMemberId: string | null = null;
  if (callerAuthKey) {
    const matched = memberRows.find((r) => Boolean(r.is_active) && r.auth_key === callerAuthKey);
    if (matched) {
      currentMemberId = matched.member_id;
    } else if (isHost) {
      const hostMember = memberRows.find((r) => Boolean(r.is_host) && Boolean(r.is_active));
      if (hostMember) currentMemberId = hostMember.member_id;
    }
  }

  const members: EncryptedMemberWire[] = memberRows.map((r) => ({
    memberId: r.member_id,
    isHost: Boolean(r.is_host),
    isActive: Boolean(r.is_active),
    authMode: r.auth_mode === 'google' ? 'google' : 'guest',
    profilePayload: r.profile_payload,
    profileIv: r.profile_iv,
    joinedAt: r.joined_at,
  }));

  const availRows = (availRes?.results ?? []) as unknown as AvailabilityDbRow[];
  const availability: EncryptedAvailabilityWire[] = availRows.map((r) => ({
    memberId: r.member_id,
    datesPayload: r.dates_payload,
    datesIv: r.dates_iv,
    updatedAt: r.updated_at,
  }));

  const expenseRows = (expensesRes?.results ?? []) as unknown as ExpenseDbRow[];
  const expenses: EncryptedExpenseWire[] = expenseRows.map((r) => ({
    expenseId: r.expense_id,
    receiptId: r.receipt_id ?? '',
    expensePayload: r.expense_payload,
    expenseIv: r.expense_iv,
    isDeleted: Boolean(r.is_deleted),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const settlementRows = (settlementsRes?.results ?? []) as unknown as SettlementDbRow[];
  const settlements: EncryptedSettlementWire[] = settlementRows.map((r) => ({
    settlementId: r.settlement_id,
    status: r.status || 'pending',
    settlementPayload: r.settlement_payload,
    settlementIv: r.settlement_iv,
    updatedAt: r.updated_at,
  }));

  return {
    encryptionVersion: 1,
    partyCode: partyRow.party_code,
    isHost,
    hasPasscode: Boolean(partyRow.passcode_hash),
    passcodeSalt: partyRow.passcode_salt,
    wrappedPartyKey: partyRow.wrapped_party_key,
    status: partyRow.status,
    currentMemberId,
    configPayload: partyRow.config_payload,
    configIv: partyRow.config_iv,
    createdAt: partyRow.created_at,
    updatedAt: partyRow.updated_at,
    members,
    availability,
    expenses,
    settlements,
  };
}

export async function updateEncryptedPartyInDb(
  env: Env,
  partyCode: string,
  updates: {
    status: PartyStatus;
    configPayload: string;
    configIv: string;
    updatedAt: string;
    passcodeUpdate?: {
      passcodeHash: string;
      passcodeSalt: string;
      wrappedPartyKey: string;
    };
  },
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  if (updates.passcodeUpdate) {
    await env.DB.prepare(
      `UPDATE parties
       SET status = ?, passcode_hash = ?, passcode_salt = ?, wrapped_party_key = ?,
           config_payload = ?, config_iv = ?, updated_at = ?
       WHERE party_code = ? AND is_deleted = 0`,
    )
      .bind(
        updates.status,
        updates.passcodeUpdate.passcodeHash,
        updates.passcodeUpdate.passcodeSalt,
        updates.passcodeUpdate.wrappedPartyKey,
        updates.configPayload,
        updates.configIv,
        updates.updatedAt,
        code,
      )
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE parties
       SET status = ?, config_payload = ?, config_iv = ?, updated_at = ?
       WHERE party_code = ? AND is_deleted = 0`,
    )
      .bind(updates.status, updates.configPayload, updates.configIv, updates.updatedAt, code)
      .run();
  }
}

export async function addEncryptedMemberInDb(
  env: Env,
  partyCode: string,
  params: {
    memberId: string;
    authMode: AuthMode;
    authKey: string;
    profilePayload: string;
    profileIv: string;
    joinedAt: string;
  },
  nextActiveCount: number,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (
        party_code, member_id, is_host, is_active, auth_mode, auth_key,
        profile_payload, profile_iv, joined_at
      ) VALUES (?, ?, 0, 1, ?, ?, ?, ?, ?)`,
    ).bind(
      code,
      params.memberId,
      params.authMode,
      params.authKey,
      params.profilePayload,
      params.profileIv,
      params.joinedAt,
    ),
    env.DB.prepare(
      'UPDATE parties SET member_count = ?, updated_at = ? WHERE party_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function upsertEncryptedAvailabilityInDb(
  env: Env,
  partyCode: string,
  memberId: string,
  datesPayload: string,
  datesIv: string,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.prepare(
    `INSERT INTO availability (party_code, member_id, dates_payload, dates_iv, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(party_code, member_id)
     DO UPDATE SET dates_payload = excluded.dates_payload, dates_iv = excluded.dates_iv, updated_at = excluded.updated_at`,
  )
    .bind(code, memberId, datesPayload, datesIv, now)
    .run();
}

export async function createEncryptedExpenseInDb(
  env: Env,
  partyCode: string,
  params: {
    expenseId: string;
    receiptId: string;
    expensePayload: string;
    expenseIv: string;
    now: string;
  },
  receipt?: {
    mimeType: 'image/webp' | 'image/jpeg';
    byteSize: number;
    dataBase64: string;
    dataIv: string;
  },
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  const statements: D1PreparedStatement[] = [];

  if (receipt && params.receiptId) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO receipts (
          party_code, receipt_id, expense_id, mime_type, byte_size, data_base64,
          data_iv, uploaded_by_member_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`,
      ).bind(
        code,
        params.receiptId,
        params.expenseId,
        receipt.mimeType,
        receipt.byteSize,
        receipt.dataBase64,
        receipt.dataIv,
        params.now,
      ),
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO expenses (
        party_code, expense_id, receipt_id, expense_payload, expense_iv,
        is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).bind(
      code,
      params.expenseId,
      params.receiptId,
      params.expensePayload,
      params.expenseIv,
      params.now,
      params.now,
    ),
    env.DB.prepare('UPDATE parties SET updated_at = ? WHERE party_code = ?').bind(
      params.now,
      code,
    ),
  );

  await env.DB.batch(statements);
}

export async function updateEncryptedExpenseInDb(
  env: Env,
  partyCode: string,
  expenseId: string,
  expensePayload: string,
  expenseIv: string,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE expenses
       SET expense_payload = ?, expense_iv = ?, updated_at = ?
       WHERE party_code = ? AND expense_id = ?`,
    ).bind(expensePayload, expenseIv, now, code, expenseId),
    env.DB.prepare('UPDATE parties SET updated_at = ? WHERE party_code = ?').bind(now, code),
  ]);
}

export async function replaceEncryptedSettlementsAndLockInDb(
  env: Env,
  partyCode: string,
  records: {
    settlementId: string;
    status: SettlementStatus;
    settlementPayload: string;
    settlementIv: string;
  }[],
  nextStatus: PartyStatus,
  configPayload: string,
  configIv: string,
  now: string,
): Promise<void> {
  const code = normalizePartyCode(partyCode);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM settlements WHERE party_code = ?').bind(code),
  ];

  records.forEach((r, idx) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO settlements (
          party_code, settlement_id, sort_order, status, settlement_payload, settlement_iv, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(code, r.settlementId, idx, r.status, r.settlementPayload, r.settlementIv, now),
    );
  });

  statements.push(
    env.DB.prepare(
      `UPDATE parties
       SET status = ?, config_payload = ?, config_iv = ?, updated_at = ?
       WHERE party_code = ? AND is_deleted = 0`,
    ).bind(nextStatus, configPayload, configIv, now, code),
  );

  await env.DB.batch(statements);
}

export async function updateEncryptedSettlementInDb(
  env: Env,
  partyRow: PartyDbRow,
  update: {
    settlementId: string;
    status: SettlementStatus;
    settlementPayload: string;
    settlementIv: string;
  },
  now: string,
): Promise<PartyDbRow> {
  const code = partyRow.party_code;
  await env.DB.prepare(
    `UPDATE settlements
     SET status = ?, settlement_payload = ?, settlement_iv = ?, updated_at = ?
     WHERE party_code = ? AND settlement_id = ?`,
  )
    .bind(update.status, update.settlementPayload, update.settlementIv, now, code, update.settlementId)
    .run();

  const statusesRes = await env.DB.prepare(
    'SELECT status FROM settlements WHERE party_code = ?',
  )
    .bind(code)
    .all<{ status: SettlementStatus }>();
  const rows = statusesRes.results ?? [];
  const allConfirmed = rows.length > 0 && rows.every((r) => r.status === 'confirmed');
  const desiredPartyStatus: PartyStatus =
    partyRow.status === 'settling' || partyRow.status === 'settled'
      ? allConfirmed
        ? 'settled'
        : 'settling'
      : partyRow.status;

  await env.DB.prepare(
    'UPDATE parties SET status = ?, updated_at = ? WHERE party_code = ?',
  )
    .bind(desiredPartyStatus, now, code)
    .run();

  return {
    ...partyRow,
    status: desiredPartyStatus,
    updated_at: now,
  };
}
