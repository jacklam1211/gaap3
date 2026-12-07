import type {
  AuthMode,
  AvailabilityRecord,
  BringItemStatus,
  DateMode,
  EncryptedAvailabilityWire,
  EncryptedBringItemWire,
  EncryptedExpenseWire,
  EncryptedMemberWire,
  EncryptedSquadEnvelope,
  EncryptedSquadSummaryRow,
  EncryptedPoolDepositWire,
  EncryptedSettlementWire,
  Expense,
  Member,
  SquadConfig,
  SquadState,
  SquadStatus,
  SquadSummary,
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

export type SquadConfigPayload = SquadConfig & {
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

export interface SquadDbRow {
  squad_code: string;
  host_sub: string;
  status: SquadStatus;
  passcode_hash: string;
  passcode_salt: string;
  wrapped_squad_key: string;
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
  squad_code: string;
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
  squad_code: string;
  member_id: string;
  dates_payload: string;
  dates_iv: string;
  updated_at: string;
}

export interface ExpenseDbRow {
  squad_code: string;
  expense_id: string;
  receipt_id: string;
  expense_payload: string;
  expense_iv: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

export interface ReceiptDbRow {
  squad_code: string;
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
  squad_code: string;
  settlement_id: string;
  sort_order: number;
  status: SettlementStatus;
  settlement_payload: string;
  settlement_iv: string;
  updated_at: string;
}

export interface BringItemDbRow {
  squad_code: string;
  item_id: string;
  status: BringItemStatus;
  item_payload: string;
  item_iv: string;
  created_at: string;
  updated_at: string;
}

export interface PoolDepositDbRow {
  squad_code: string;
  deposit_id: string;
  deposit_payload: string;
  deposit_iv: string;
  is_deleted: number;
  created_at: string;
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

export function normalizeSquadCode(squadCode: string): string {
  return squadCode.trim().toUpperCase();
}

export function parseConfigPayload(row: SquadDbRow): SquadConfigPayload {
  const parsed = safeJsonParse<Partial<SquadConfigPayload>>(row.config_payload, {});
  const dateMode: DateMode =
    parsed.dateMode === 'range' || parsed.dateMode === 'confirmed' ? parsed.dateMode : 'single';
  const settlementMode: SettlementMode =
    parsed.settlementMode === 'pairwise' ? 'pairwise' : 'simplified';

  return {
    squadCode: parsed.squadCode || row.squad_code,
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

export async function getSquadByCode(env: Env, squadCode: string): Promise<SquadDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  if (!code) return null;
  return env.DB.prepare(
    'SELECT * FROM squads WHERE squad_code = ? AND is_deleted = 0 LIMIT 1',
  )
    .bind(code)
    .first<SquadDbRow>();
}

export async function squadCodeExists(env: Env, squadCode: string): Promise<boolean> {
  const code = normalizeSquadCode(squadCode);
  if (!code) return false;
  const row = await env.DB.prepare('SELECT 1 AS found FROM squads WHERE squad_code = ? LIMIT 1')
    .bind(code)
    .first<{ found: number }>();
  return Boolean(row);
}

export async function requireSquadAccess(
  request: Request,
  env: Env,
  squadCode: string,
): Promise<{ squad: SquadDbRow } | { challenge: Response }> {
  const squad = await getSquadByCode(env, squadCode);
  if (!squad) {
    return {
      challenge: new Response(JSON.stringify({ error: 'Squad not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }

  if (squad.passcode_hash) {
    const provided = request.headers.get('X-Squad-Passcode') ?? '';
    const ok = await verifyPasscode(provided, squad.passcode_hash);
    if (!ok) {
      if (squad.encryption_version === 1) {
        return {
          challenge: new Response(
            JSON.stringify({
              requiresPasscode: true,
              title: '',
              hostName: '',
              squadCode: squad.squad_code,
              encryptionVersion: 1,
              passcodeSalt: squad.passcode_salt,
            }),
            {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        };
      }
      const cfg = parseConfigPayload(squad);
      return {
        challenge: new Response(
          JSON.stringify({
            requiresPasscode: true,
            title: cfg.title,
            hostName: cfg.hostName,
            squadCode: squad.squad_code,
          }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      };
    }
  }

  return { squad };
}

export async function listHostSquads(env: Env, hostSub: string): Promise<SquadSummary[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM squads WHERE host_sub = ? AND is_deleted = 0 ORDER BY updated_at DESC',
  )
    .bind(hostSub)
    .all<SquadDbRow>();

  return (res.results ?? []).map((row) => {
    const cfg = parseConfigPayload(row);
    return {
      squadCode: row.squad_code,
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

export async function createSquadInDb(
  env: Env,
  params: {
    squadCode: string;
    hostSub: string;
    status: SquadStatus;
    passcodeHash: string;
    configPayload: SquadConfigPayload;
    hostMember: Member;
    now: string;
  },
): Promise<SquadDbRow> {
  const code = normalizeSquadCode(params.squadCode);
  const configJson = JSON.stringify(params.configPayload);
  const profileJson = JSON.stringify({
    displayName: params.hostMember.displayName,
    avatarColor: params.hostMember.avatarColor,
  } satisfies MemberProfilePayload);
  const authKey = `google:${params.hostSub}`;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO squads (
        squad_code, host_sub, status, passcode_hash, passcode_salt, wrapped_squad_key,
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
        squad_code, member_id, is_host, is_active, auth_mode, auth_key,
        profile_payload, profile_iv, joined_at
      ) VALUES (?, ?, 1, 1, 'google', ?, ?, '', ?)`,
    ).bind(code, params.hostMember.memberId, authKey, profileJson, params.hostMember.joinedAt),
  ]);

  return {
    squad_code: code,
    host_sub: params.hostSub,
    status: params.status,
    passcode_hash: params.passcodeHash,
    passcode_salt: '',
    wrapped_squad_key: '',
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

export async function loadSquadState(
  env: Env,
  squadRow: SquadDbRow,
  callerAuthKey?: string | null,
): Promise<SquadState> {
  const code = squadRow.squad_code;
  const [membersRes, availRes, expensesRes, settlementsRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE squad_code = ? ORDER BY joined_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM availability WHERE squad_code = ?').bind(code),
    env.DB.prepare('SELECT * FROM expenses WHERE squad_code = ? ORDER BY created_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM settlements WHERE squad_code = ? ORDER BY sort_order ASC').bind(
      code,
    ),
  ]);

  const fullCfg = parseConfigPayload(squadRow);
  const hostName = fullCfg.hostName;
  const config: SquadConfig = {
    squadCode: fullCfg.squadCode,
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
    hasPasscode: Boolean(squadRow.passcode_hash),
    hostName,
    currentMemberId,
    config,
    members,
    availability,
    expenses,
    settlements,
  };
}

export function sanitizeSquadStateForClient(
  state: SquadState,
  callerAuthKey?: string | null,
): SquadState {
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

export async function updateSquadInDb(
  env: Env,
  squadCode: string,
  updates: {
    status: SquadStatus;
    passcodeHash: string;
    configPayload: SquadConfigPayload;
    updatedAt: string;
  },
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.prepare(
    `UPDATE squads
     SET status = ?, passcode_hash = ?, config_payload = ?, config_iv = '', updated_at = ?
     WHERE squad_code = ? AND is_deleted = 0`,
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

export async function deleteSquadInDb(env: Env, squadCode: string): Promise<boolean> {
  const code = normalizeSquadCode(squadCode);
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM receipts WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM settlements WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM pool_deposits WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM bring_items WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM expenses WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM availability WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM members WHERE squad_code = ?').bind(code),
    env.DB.prepare('DELETE FROM squads WHERE squad_code = ?').bind(code),
  ]);
  const squadDeleteRes = results[results.length - 1];
  return (squadDeleteRes?.meta?.changes ?? 0) > 0;
}

export async function listSquadMembers(env: Env, squadCode: string): Promise<MemberDbRow[]> {
  const code = normalizeSquadCode(squadCode);
  const res = await env.DB.prepare(
    'SELECT * FROM members WHERE squad_code = ? ORDER BY joined_at ASC',
  )
    .bind(code)
    .all<MemberDbRow>();
  return res.results ?? [];
}

export async function addMemberInDb(
  env: Env,
  squadCode: string,
  member: Member,
  authMode: AuthMode,
  authKey: string,
  nextActiveCount: number,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  const profileJson = JSON.stringify({
    displayName: member.displayName,
    avatarColor: member.avatarColor,
  } satisfies MemberProfilePayload);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (
        squad_code, member_id, is_host, is_active, auth_mode, auth_key,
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
      'UPDATE squads SET member_count = ?, updated_at = ? WHERE squad_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function deactivateMemberInDb(
  env: Env,
  squadCode: string,
  memberId: string,
  nextActiveCount: number,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE members SET is_active = 0 WHERE squad_code = ? AND member_id = ?',
    ).bind(code, memberId),
    env.DB.prepare(
      'UPDATE squads SET member_count = ?, updated_at = ? WHERE squad_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function upsertAvailabilityInDb(
  env: Env,
  squadCode: string,
  memberId: string,
  dates: string[],
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.prepare(
    `INSERT INTO availability (squad_code, member_id, dates_payload, dates_iv, updated_at)
     VALUES (?, ?, ?, '', ?)
     ON CONFLICT(squad_code, member_id)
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
  squadCode: string,
  expense: Expense,
  receipt?: ReceiptChunkPayload,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  const statements: D1PreparedStatement[] = [];

  if (receipt && expense.receiptId) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO receipts (
          squad_code, receipt_id, expense_id, mime_type, byte_size, data_base64,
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
        squad_code, expense_id, receipt_id, expense_payload, expense_iv,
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
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(
      expense.updatedAt,
      code,
    ),
  );

  await env.DB.batch(statements);
}

export async function getExpenseInDb(
  env: Env,
  squadCode: string,
  expenseId: string,
): Promise<ExpenseDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  return env.DB.prepare(
    'SELECT * FROM expenses WHERE squad_code = ? AND expense_id = ? LIMIT 1',
  )
    .bind(code, expenseId)
    .first<ExpenseDbRow>();
}

export async function updateExpenseInDb(
  env: Env,
  squadCode: string,
  expense: Expense,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE expenses
       SET expense_payload = ?, expense_iv = '', updated_at = ?
       WHERE squad_code = ? AND expense_id = ?`,
    ).bind(serializeExpensePayload(expense), expense.updatedAt, code, expense.expenseId),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(
      expense.updatedAt,
      code,
    ),
  ]);
}

export async function softDeleteExpenseInDb(
  env: Env,
  squadCode: string,
  expenseId: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE expenses SET is_deleted = 1, updated_at = ? WHERE squad_code = ? AND expense_id = ?',
    ).bind(now, code, expenseId),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(now, code),
  ]);
}

export async function getReceiptById(
  env: Env,
  squadCode: string,
  receiptId: string,
): Promise<ReceiptDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  return env.DB.prepare(
    'SELECT * FROM receipts WHERE squad_code = ? AND receipt_id = ? LIMIT 1',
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
  squadCode: string,
  records: SettlementRecord[],
  nextStatus: SquadStatus,
  configPayload: SquadConfigPayload,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM settlements WHERE squad_code = ?').bind(code),
  ];

  records.forEach((r, idx) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO settlements (
          squad_code, settlement_id, sort_order, status, settlement_payload, settlement_iv, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', ?)`,
      ).bind(code, r.settlementId, idx, r.status, serializeSettlementPayload(r), now),
    );
  });

  statements.push(
    env.DB.prepare(
      `UPDATE squads
       SET status = ?, config_payload = ?, config_iv = '', updated_at = ?
       WHERE squad_code = ? AND is_deleted = 0`,
    ).bind(nextStatus, JSON.stringify(configPayload), now, code),
  );

  await env.DB.batch(statements);
}

export async function getSettlementInDb(
  env: Env,
  squadCode: string,
  settlementId: string,
): Promise<SettlementDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  return env.DB.prepare(
    'SELECT * FROM settlements WHERE squad_code = ? AND settlement_id = ? LIMIT 1',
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
  squadRow: SquadDbRow,
  settlement: SettlementRecord,
  now: string,
): Promise<SquadDbRow> {
  const code = squadRow.squad_code;
  await env.DB.prepare(
    `UPDATE settlements
     SET status = ?, settlement_payload = ?, settlement_iv = '', updated_at = ?
     WHERE squad_code = ? AND settlement_id = ?`,
  )
    .bind(settlement.status, serializeSettlementPayload(settlement), now, code, settlement.settlementId)
    .run();

  const statusesRes = await env.DB.prepare(
    'SELECT status FROM settlements WHERE squad_code = ?',
  )
    .bind(code)
    .all<{ status: SettlementStatus }>();
  const rows = statusesRes.results ?? [];
  const allConfirmed = rows.length > 0 && rows.every((r) => r.status === 'confirmed');
  const desiredSquadStatus: SquadStatus =
    squadRow.status === 'settling' || squadRow.status === 'settled'
      ? allConfirmed
        ? 'settled'
        : 'settling'
      : squadRow.status;

  const cfg = parseConfigPayload(squadRow);
  const nextConfigPayload: SquadConfigPayload = {
    ...cfg,
    status: desiredSquadStatus,
    updatedAt: now,
  };
  const nextConfigJson = JSON.stringify(nextConfigPayload);

  await env.DB.prepare(
    'UPDATE squads SET status = ?, config_payload = ?, updated_at = ? WHERE squad_code = ?',
  )
    .bind(desiredSquadStatus, nextConfigJson, now, code)
    .run();

  return {
    ...squadRow,
    status: desiredSquadStatus,
    config_payload: nextConfigJson,
    updated_at: now,
  };
}

// ---------- Zero-Knowledge E2EE Helpers (encryption_version = 1) ----------

export async function listHostSquadsMixed(
  env: Env,
  hostSub: string,
): Promise<(EncryptedSquadSummaryRow | SquadSummary)[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM squads WHERE host_sub = ? AND is_deleted = 0 ORDER BY updated_at DESC',
  )
    .bind(hostSub)
    .all<SquadDbRow>();

  return (res.results ?? []).map((row) => {
    if (row.encryption_version === 1) {
      return {
        encryptionVersion: 1,
        squadCode: row.squad_code,
        hostSub: row.host_sub,
        status: row.status,
        hasPasscode: Boolean(row.passcode_hash),
        memberCount: row.member_count,
        configPayload: row.config_payload,
        configIv: row.config_iv,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      } satisfies EncryptedSquadSummaryRow;
    }
    const cfg = parseConfigPayload(row);
    return {
      squadCode: row.squad_code,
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
    } satisfies SquadSummary;
  });
}

export async function createEncryptedSquadInDb(
  env: Env,
  params: {
    squadCode: string;
    hostSub: string;
    hostMemberId: string;
    status: SquadStatus;
    passcodeHash: string;
    passcodeSalt: string;
    wrappedSquadKey: string;
    configPayload: string;
    configIv: string;
    hostProfilePayload: string;
    hostProfileIv: string;
    now: string;
  },
): Promise<SquadDbRow> {
  const code = normalizeSquadCode(params.squadCode);
  const authKey = `google:${params.hostSub}`;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO squads (
        squad_code, host_sub, status, passcode_hash, passcode_salt, wrapped_squad_key,
        encryption_version, member_count, config_payload, config_iv, created_at, updated_at, expires_at, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, '', 0)`,
    ).bind(
      code,
      params.hostSub,
      params.status,
      params.passcodeHash,
      params.passcodeSalt,
      params.wrappedSquadKey,
      params.configPayload,
      params.configIv,
      params.now,
      params.now,
    ),
    env.DB.prepare(
      `INSERT INTO members (
        squad_code, member_id, is_host, is_active, auth_mode, auth_key,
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
    squad_code: code,
    host_sub: params.hostSub,
    status: params.status,
    passcode_hash: params.passcodeHash,
    passcode_salt: params.passcodeSalt,
    wrapped_squad_key: params.wrappedSquadKey,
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

export async function loadEncryptedSquadEnvelope(
  env: Env,
  squadRow: SquadDbRow,
  callerAuthKey?: string | null,
): Promise<EncryptedSquadEnvelope> {
  const code = squadRow.squad_code;
  const [membersRes, availRes, expensesRes, settlementsRes, bringRes, poolRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE squad_code = ? ORDER BY joined_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM availability WHERE squad_code = ?').bind(code),
    env.DB.prepare('SELECT * FROM expenses WHERE squad_code = ? ORDER BY created_at ASC').bind(code),
    env.DB.prepare('SELECT * FROM settlements WHERE squad_code = ? ORDER BY sort_order ASC').bind(
      code,
    ),
    env.DB.prepare('SELECT * FROM bring_items WHERE squad_code = ? ORDER BY created_at ASC').bind(
      code,
    ),
    env.DB.prepare('SELECT * FROM pool_deposits WHERE squad_code = ? ORDER BY created_at ASC').bind(
      code,
    ),
  ]);

  const memberRows = (membersRes?.results ?? []) as unknown as MemberDbRow[];
  const isHost = Boolean(callerAuthKey && callerAuthKey === `google:${squadRow.host_sub}`);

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

  const bringRows = (bringRes?.results ?? []) as unknown as BringItemDbRow[];
  const bringItems: EncryptedBringItemWire[] = bringRows.map((r) => ({
    itemId: r.item_id,
    status: r.status || 'unclaimed',
    itemPayload: r.item_payload,
    itemIv: r.item_iv,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const poolRows = (poolRes?.results ?? []) as unknown as PoolDepositDbRow[];
  const poolDeposits: EncryptedPoolDepositWire[] = poolRows.map((r) => ({
    depositId: r.deposit_id,
    depositPayload: r.deposit_payload,
    depositIv: r.deposit_iv,
    isDeleted: Boolean(r.is_deleted),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  return {
    encryptionVersion: 1,
    squadCode: squadRow.squad_code,
    isHost,
    hasPasscode: Boolean(squadRow.passcode_hash),
    passcodeSalt: squadRow.passcode_salt,
    wrappedSquadKey: squadRow.wrapped_squad_key,
    status: squadRow.status,
    currentMemberId,
    configPayload: squadRow.config_payload,
    configIv: squadRow.config_iv,
    createdAt: squadRow.created_at,
    updatedAt: squadRow.updated_at,
    members,
    availability,
    expenses,
    settlements,
    bringItems,
    poolDeposits,
  };
}

export async function updateEncryptedSquadInDb(
  env: Env,
  squadCode: string,
  updates: {
    status: SquadStatus;
    configPayload: string;
    configIv: string;
    updatedAt: string;
    passcodeUpdate?: {
      passcodeHash: string;
      passcodeSalt: string;
      wrappedSquadKey: string;
    };
  },
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  if (updates.passcodeUpdate) {
    await env.DB.prepare(
      `UPDATE squads
       SET status = ?, passcode_hash = ?, passcode_salt = ?, wrapped_squad_key = ?,
           config_payload = ?, config_iv = ?, updated_at = ?
       WHERE squad_code = ? AND is_deleted = 0`,
    )
      .bind(
        updates.status,
        updates.passcodeUpdate.passcodeHash,
        updates.passcodeUpdate.passcodeSalt,
        updates.passcodeUpdate.wrappedSquadKey,
        updates.configPayload,
        updates.configIv,
        updates.updatedAt,
        code,
      )
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE squads
       SET status = ?, config_payload = ?, config_iv = ?, updated_at = ?
       WHERE squad_code = ? AND is_deleted = 0`,
    )
      .bind(updates.status, updates.configPayload, updates.configIv, updates.updatedAt, code)
      .run();
  }
}

export async function addEncryptedMemberInDb(
  env: Env,
  squadCode: string,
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
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (
        squad_code, member_id, is_host, is_active, auth_mode, auth_key,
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
      'UPDATE squads SET member_count = ?, updated_at = ? WHERE squad_code = ?',
    ).bind(nextActiveCount, now, code),
  ]);
}

export async function upsertEncryptedAvailabilityInDb(
  env: Env,
  squadCode: string,
  memberId: string,
  datesPayload: string,
  datesIv: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.prepare(
    `INSERT INTO availability (squad_code, member_id, dates_payload, dates_iv, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(squad_code, member_id)
     DO UPDATE SET dates_payload = excluded.dates_payload, dates_iv = excluded.dates_iv, updated_at = excluded.updated_at`,
  )
    .bind(code, memberId, datesPayload, datesIv, now)
    .run();
}

export async function createEncryptedExpenseInDb(
  env: Env,
  squadCode: string,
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
  const code = normalizeSquadCode(squadCode);
  const statements: D1PreparedStatement[] = [];

  if (receipt && params.receiptId) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO receipts (
          squad_code, receipt_id, expense_id, mime_type, byte_size, data_base64,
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
        squad_code, expense_id, receipt_id, expense_payload, expense_iv,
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
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(
      params.now,
      code,
    ),
  );

  await env.DB.batch(statements);
}

export async function updateEncryptedExpenseInDb(
  env: Env,
  squadCode: string,
  expenseId: string,
  expensePayload: string,
  expenseIv: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE expenses
       SET expense_payload = ?, expense_iv = ?, updated_at = ?
       WHERE squad_code = ? AND expense_id = ?`,
    ).bind(expensePayload, expenseIv, now, code, expenseId),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(now, code),
  ]);
}

export async function replaceEncryptedSettlementsAndLockInDb(
  env: Env,
  squadCode: string,
  records: {
    settlementId: string;
    status: SettlementStatus;
    settlementPayload: string;
    settlementIv: string;
  }[],
  nextStatus: SquadStatus,
  configPayload: string,
  configIv: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM settlements WHERE squad_code = ?').bind(code),
  ];

  records.forEach((r, idx) => {
    statements.push(
      env.DB.prepare(
        `INSERT INTO settlements (
          squad_code, settlement_id, sort_order, status, settlement_payload, settlement_iv, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(code, r.settlementId, idx, r.status, r.settlementPayload, r.settlementIv, now),
    );
  });

  statements.push(
    env.DB.prepare(
      `UPDATE squads
       SET status = ?, config_payload = ?, config_iv = ?, updated_at = ?
       WHERE squad_code = ? AND is_deleted = 0`,
    ).bind(nextStatus, configPayload, configIv, now, code),
  );

  await env.DB.batch(statements);
}

export async function updateEncryptedSettlementInDb(
  env: Env,
  squadRow: SquadDbRow,
  update: {
    settlementId: string;
    status: SettlementStatus;
    settlementPayload: string;
    settlementIv: string;
  },
  now: string,
): Promise<SquadDbRow> {
  const code = squadRow.squad_code;
  await env.DB.prepare(
    `UPDATE settlements
     SET status = ?, settlement_payload = ?, settlement_iv = ?, updated_at = ?
     WHERE squad_code = ? AND settlement_id = ?`,
  )
    .bind(update.status, update.settlementPayload, update.settlementIv, now, code, update.settlementId)
    .run();

  const statusesRes = await env.DB.prepare(
    'SELECT status FROM settlements WHERE squad_code = ?',
  )
    .bind(code)
    .all<{ status: SettlementStatus }>();
  const rows = statusesRes.results ?? [];
  const allConfirmed = rows.length > 0 && rows.every((r) => r.status === 'confirmed');
  const desiredSquadStatus: SquadStatus =
    squadRow.status === 'settling' || squadRow.status === 'settled'
      ? allConfirmed
        ? 'settled'
        : 'settling'
      : squadRow.status;

  await env.DB.prepare(
    'UPDATE squads SET status = ?, updated_at = ? WHERE squad_code = ?',
  )
    .bind(desiredSquadStatus, now, code)
    .run();

  return {
    ...squadRow,
    status: desiredSquadStatus,
    updated_at: now,
  };
}

export async function createEncryptedBringItemInDb(
  env: Env,
  squadCode: string,
  params: {
    itemId: string;
    status: BringItemStatus;
    itemPayload: string;
    itemIv: string;
    now: string;
  },
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO bring_items (
        squad_code, item_id, status, item_payload, item_iv, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(code, params.itemId, params.status, params.itemPayload, params.itemIv, params.now, params.now),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(params.now, code),
  ]);
}

export async function getBringItemInDb(
  env: Env,
  squadCode: string,
  itemId: string,
): Promise<BringItemDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  return env.DB.prepare(
    'SELECT * FROM bring_items WHERE squad_code = ? AND item_id = ? LIMIT 1',
  )
    .bind(code, itemId)
    .first<BringItemDbRow>();
}

export async function updateEncryptedBringItemInDb(
  env: Env,
  squadCode: string,
  params: {
    itemId: string;
    status: BringItemStatus;
    itemPayload: string;
    itemIv: string;
    now: string;
  },
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE bring_items
       SET status = ?, item_payload = ?, item_iv = ?, updated_at = ?
       WHERE squad_code = ? AND item_id = ?`,
    ).bind(params.status, params.itemPayload, params.itemIv, params.now, code, params.itemId),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(params.now, code),
  ]);
}

export async function deleteBringItemInDb(
  env: Env,
  squadCode: string,
  itemId: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM bring_items WHERE squad_code = ? AND item_id = ?').bind(
      code,
      itemId,
    ),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(now, code),
  ]);
}

export async function createEncryptedPoolDepositInDb(
  env: Env,
  squadCode: string,
  params: {
    depositId: string;
    depositPayload: string;
    depositIv: string;
    now: string;
  },
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pool_deposits (
        squad_code, deposit_id, deposit_payload, deposit_iv, is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, ?, ?)`,
    ).bind(code, params.depositId, params.depositPayload, params.depositIv, params.now, params.now),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(params.now, code),
  ]);
}

export async function getPoolDepositInDb(
  env: Env,
  squadCode: string,
  depositId: string,
): Promise<PoolDepositDbRow | null> {
  const code = normalizeSquadCode(squadCode);
  return env.DB.prepare(
    'SELECT * FROM pool_deposits WHERE squad_code = ? AND deposit_id = ? LIMIT 1',
  )
    .bind(code, depositId)
    .first<PoolDepositDbRow>();
}

export async function softDeletePoolDepositInDb(
  env: Env,
  squadCode: string,
  depositId: string,
  now: string,
): Promise<void> {
  const code = normalizeSquadCode(squadCode);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE pool_deposits SET is_deleted = 1, updated_at = ? WHERE squad_code = ? AND deposit_id = ?',
    ).bind(now, code, depositId),
    env.DB.prepare('UPDATE squads SET updated_at = ? WHERE squad_code = ?').bind(now, code),
  ]);
}
