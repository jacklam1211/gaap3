import { describe, expect, it } from 'vitest';
import {
  buildAad,
  decryptJson,
  derivePasscodeKeys,
  encryptJson,
  generateSquadKey,
  generatePasscodeSalt,
  wrapSquadKey,
} from '../../../../shared/e2ee';
import type { Expense, Member, SquadConfig, SettlementRecord } from '../../../../shared/types';
import { hashPasscode } from '../crypto';
import {
  addEncryptedMemberInDb,
  addMemberInDb,
  createEncryptedBringItemInDb,
  createEncryptedExpenseInDb,
  createEncryptedSquadInDb,
  createEncryptedPoolDepositInDb,
  createExpenseInDb,
  createSquadInDb,
  deactivateMemberInDb,
  deleteBringItemInDb,
  deleteSquadInDb,
  getBringItemInDb,
  getExpenseInDb,
  getSquadByCode,
  getPoolDepositInDb,
  getReceiptById,
  getSettlementInDb,
  hydrateExpenseRow,
  hydrateSettlementRow,
  listHostSquads,
  loadEncryptedSquadEnvelope,
  loadSquadState,
  squadCodeExists,
  replaceEncryptedSettlementsAndLockInDb,
  replaceSettlementsAndLockInDb,
  requireSquadAccess,
  softDeleteExpenseInDb,
  softDeletePoolDepositInDb,
  updateEncryptedBringItemInDb,
  updateEncryptedSettlementInDb,
  updateSettlementInDb,
  upsertEncryptedAvailabilityInDb,
  upsertAvailabilityInDb,
  type AvailabilityDbRow,
  type BringItemDbRow,
  type ExpenseDbRow,
  type MemberDbRow,
  type SquadDbRow,
  type PoolDepositDbRow,
  type ReceiptDbRow,
  type SettlementDbRow,
} from '../db';
import type { Env } from '../types';

function createMockD1Database(): D1Database {
  const squads = new Map<string, SquadDbRow>();
  const members: MemberDbRow[] = [];
  const availability: AvailabilityDbRow[] = [];
  const expenses: ExpenseDbRow[] = [];
  const receipts: ReceiptDbRow[] = [];
  const settlements: SettlementDbRow[] = [];
  const bringItems: BringItemDbRow[] = [];
  const poolDeposits: PoolDepositDbRow[] = [];

  const execute = (sqlRaw: string, args: unknown[]): { results: unknown[]; changes: number } => {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('SELECT * FROM squads WHERE squad_code = ? AND is_deleted = 0')) {
      const row = squads.get(String(args[0]));
      return { results: row && row.is_deleted === 0 ? [row] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT 1 AS found FROM squads WHERE squad_code = ?')) {
      return { results: squads.has(String(args[0])) ? [{ found: 1 }] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT * FROM squads WHERE host_sub = ? AND is_deleted = 0')) {
      const hostSub = String(args[0]);
      const matched = Array.from(squads.values())
        .filter((p) => p.host_sub === hostSub && p.is_deleted === 0)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { results: matched, changes: 0 };
    }
    if (sql.startsWith('INSERT INTO squads')) {
      const isEncrypted = args.length >= 10;
      const row: SquadDbRow = isEncrypted
        ? {
            squad_code: String(args[0]),
            host_sub: String(args[1]),
            status: args[2] as SquadDbRow['status'],
            passcode_hash: String(args[3]),
            passcode_salt: String(args[4]),
            wrapped_squad_key: String(args[5]),
            encryption_version: 1,
            member_count: 1,
            config_payload: String(args[6]),
            config_iv: String(args[7]),
            created_at: String(args[8]),
            updated_at: String(args[9]),
            expires_at: '',
            is_deleted: 0,
          }
        : {
            squad_code: String(args[0]),
            host_sub: String(args[1]),
            status: args[2] as SquadDbRow['status'],
            passcode_hash: String(args[3]),
            passcode_salt: '',
            wrapped_squad_key: '',
            encryption_version: 0,
            member_count: 1,
            config_payload: String(args[4]),
            config_iv: '',
            created_at: String(args[5]),
            updated_at: String(args[6]),
            expires_at: '',
            is_deleted: 0,
          };
      squads.set(row.squad_code, row);
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('UPDATE squads SET member_count = ?, updated_at = ?')) {
      const row = squads.get(String(args[2]));
      if (row) {
        row.member_count = Number(args[0]);
        row.updated_at = String(args[1]);
      }
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE squads SET status = ?, config_payload = ?, config_iv = ?,')) {
      const row = squads.get(String(args[4]));
      if (row) {
        row.status = args[0] as SquadDbRow['status'];
        row.config_payload = String(args[1]);
        row.config_iv = String(args[2]);
        row.updated_at = String(args[3]);
      }
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE squads SET status = ?, config_payload = ?, config_iv =')) {
      const row = squads.get(String(args[3]));
      if (row) {
        row.status = args[0] as SquadDbRow['status'];
        row.config_payload = String(args[1]);
        row.updated_at = String(args[2]);
      }
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE squads SET status = ?, config_payload = ?, updated_at = ?')) {
      const row = squads.get(String(args[3]));
      if (row) {
        row.status = args[0] as SquadDbRow['status'];
        row.config_payload = String(args[1]);
        row.updated_at = String(args[2]);
      }
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE squads SET status = ?, updated_at = ?')) {
      const row = squads.get(String(args[2]));
      if (row) {
        row.status = args[0] as SquadDbRow['status'];
        row.updated_at = String(args[1]);
      }
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE squads SET updated_at = ?')) {
      const row = squads.get(String(args[1]));
      if (row) row.updated_at = String(args[0]);
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM squads WHERE squad_code = ?')) {
      const existed = squads.delete(String(args[0]));
      return { results: [], changes: existed ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO members') && sql.includes("'google'")) {
      const isEncrypted = args.length >= 6;
      members.push({
        squad_code: String(args[0]),
        member_id: String(args[1]),
        is_host: 1,
        is_active: 1,
        auth_mode: 'google',
        auth_key: String(args[2]),
        profile_payload: String(args[3]),
        profile_iv: isEncrypted ? String(args[4]) : '',
        joined_at: String(isEncrypted ? args[5] : args[4]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('INSERT INTO members') && sql.includes('VALUES (?, ?, 0, 1,')) {
      members.push({
        squad_code: String(args[0]),
        member_id: String(args[1]),
        is_host: 0,
        is_active: 1,
        auth_mode: args[2] as MemberDbRow['auth_mode'],
        auth_key: String(args[3]),
        profile_payload: String(args[4]),
        profile_iv: String(args[5]),
        joined_at: String(args[6]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('INSERT INTO members')) {
      members.push({
        squad_code: String(args[0]),
        member_id: String(args[1]),
        is_host: Number(args[2]),
        is_active: Number(args[3]),
        auth_mode: args[4] as MemberDbRow['auth_mode'],
        auth_key: String(args[5]),
        profile_payload: String(args[6]),
        profile_iv: '',
        joined_at: String(args[7]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM members WHERE squad_code = ?')) {
      const code = String(args[0]);
      return {
        results: members
          .filter((m) => m.squad_code === code)
          .sort((a, b) => a.joined_at.localeCompare(b.joined_at)),
        changes: 0,
      };
    }
    if (sql.startsWith('UPDATE members SET is_active = 0')) {
      const row = members.find(
        (m) => m.squad_code === String(args[0]) && m.member_id === String(args[1]),
      );
      if (row) row.is_active = 0;
      return { results: [], changes: row ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM members WHERE squad_code = ?')) {
      const code = String(args[0]);
      let removed = 0;
      for (let i = members.length - 1; i >= 0; i--) {
        if (members[i].squad_code === code) {
          members.splice(i, 1);
          removed++;
        }
      }
      return { results: [], changes: removed };
    }

    if (sql.startsWith('INSERT INTO availability')) {
      const code = String(args[0]);
      const memberId = String(args[1]);
      const isEncrypted = args.length >= 5;
      const datesPayload = String(args[2]);
      const datesIv = isEncrypted ? String(args[3]) : '';
      const updatedAt = String(isEncrypted ? args[4] : args[3]);
      const existing = availability.find((a) => a.squad_code === code && a.member_id === memberId);
      if (existing) {
        existing.dates_payload = datesPayload;
        existing.dates_iv = datesIv;
        existing.updated_at = updatedAt;
      } else {
        availability.push({
          squad_code: code,
          member_id: memberId,
          dates_payload: datesPayload,
          dates_iv: datesIv,
          updated_at: updatedAt,
        });
      }
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM availability WHERE squad_code = ?')) {
      return { results: availability.filter((a) => a.squad_code === String(args[0])), changes: 0 };
    }
    if (sql.startsWith('DELETE FROM availability WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = availability.length - 1; i >= 0; i--) {
        if (availability[i].squad_code === code) availability.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }

    if (sql.startsWith('INSERT INTO receipts')) {
      const isEncrypted = sql.includes("?, '', ?)");
      receipts.push({
        squad_code: String(args[0]),
        receipt_id: String(args[1]),
        expense_id: String(args[2]),
        mime_type: args[3] as ReceiptDbRow['mime_type'],
        byte_size: Number(args[4]),
        data_base64: String(args[5]),
        data_iv: isEncrypted ? String(args[6]) : '',
        uploaded_by_member_id: isEncrypted ? '' : String(args[6]),
        created_at: String(args[7]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM receipts WHERE squad_code = ? AND receipt_id = ?')) {
      const found = receipts.find(
        (r) => r.squad_code === String(args[0]) && r.receipt_id === String(args[1]),
      );
      return { results: found ? [found] : [], changes: 0 };
    }
    if (sql.startsWith('DELETE FROM receipts WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = receipts.length - 1; i >= 0; i--) {
        if (receipts[i].squad_code === code) receipts.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }

    if (sql.startsWith('INSERT INTO expenses')) {
      const isEncrypted = args.length >= 8;
      expenses.push({
        squad_code: String(args[0]),
        expense_id: String(args[1]),
        receipt_id: String(args[2]),
        expense_payload: String(args[3]),
        expense_iv: isEncrypted ? String(args[4]) : '',
        is_deleted: Number(isEncrypted ? args[5] : args[4]),
        created_at: String(isEncrypted ? args[6] : args[5]),
        updated_at: String(isEncrypted ? args[7] : args[6]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM expenses WHERE squad_code = ? AND expense_id = ?')) {
      const found = expenses.find(
        (e) => e.squad_code === String(args[0]) && e.expense_id === String(args[1]),
      );
      return { results: found ? [found] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT * FROM expenses WHERE squad_code = ?')) {
      return {
        results: expenses
          .filter((e) => e.squad_code === String(args[0]))
          .sort((a, b) => a.created_at.localeCompare(b.created_at)),
        changes: 0,
      };
    }
    if (sql.startsWith('UPDATE expenses SET is_deleted = 1')) {
      const found = expenses.find(
        (e) => e.squad_code === String(args[1]) && e.expense_id === String(args[2]),
      );
      if (found) {
        found.is_deleted = 1;
        found.updated_at = String(args[0]);
      }
      return { results: [], changes: found ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM expenses WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = expenses.length - 1; i >= 0; i--) {
        if (expenses[i].squad_code === code) expenses.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }

    if (sql.startsWith('DELETE FROM settlements WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = settlements.length - 1; i >= 0; i--) {
        if (settlements[i].squad_code === code) settlements.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }
    if (sql.startsWith('INSERT INTO settlements')) {
      const isEncrypted = args.length >= 7;
      settlements.push({
        squad_code: String(args[0]),
        settlement_id: String(args[1]),
        sort_order: Number(args[2]),
        status: args[3] as SettlementDbRow['status'],
        settlement_payload: String(args[4]),
        settlement_iv: isEncrypted ? String(args[5]) : '',
        updated_at: String(isEncrypted ? args[6] : args[5]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM settlements WHERE squad_code = ? AND settlement_id = ?')) {
      const found = settlements.find(
        (s) => s.squad_code === String(args[0]) && s.settlement_id === String(args[1]),
      );
      return { results: found ? [found] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT * FROM settlements WHERE squad_code = ?')) {
      return {
        results: settlements
          .filter((s) => s.squad_code === String(args[0]))
          .sort((a, b) => a.sort_order - b.sort_order),
        changes: 0,
      };
    }
    if (sql.startsWith('SELECT status FROM settlements WHERE squad_code = ?')) {
      return {
        results: settlements
          .filter((s) => s.squad_code === String(args[0]))
          .map((s) => ({ status: s.status })),
        changes: 0,
      };
    }
    if (sql.startsWith('UPDATE settlements SET status = ?')) {
      const isEncrypted = args.length >= 6;
      const squadCodeArg = String(isEncrypted ? args[4] : args[3]);
      const settlementIdArg = String(isEncrypted ? args[5] : args[4]);
      const found = settlements.find(
        (s) => s.squad_code === squadCodeArg && s.settlement_id === settlementIdArg,
      );
      if (found) {
        found.status = args[0] as SettlementDbRow['status'];
        found.settlement_payload = String(args[1]);
        if (isEncrypted) {
          found.settlement_iv = String(args[2]);
          found.updated_at = String(args[3]);
        } else {
          found.updated_at = String(args[2]);
        }
      }
      return { results: [], changes: found ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO bring_items')) {
      bringItems.push({
        squad_code: String(args[0]),
        item_id: String(args[1]),
        status: args[2] as BringItemDbRow['status'],
        item_payload: String(args[3]),
        item_iv: String(args[4]),
        created_at: String(args[5]),
        updated_at: String(args[6]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM bring_items WHERE squad_code = ? AND item_id = ?')) {
      const found = bringItems.find(
        (b) => b.squad_code === String(args[0]) && b.item_id === String(args[1]),
      );
      return { results: found ? [found] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT * FROM bring_items WHERE squad_code = ?')) {
      return {
        results: bringItems
          .filter((b) => b.squad_code === String(args[0]))
          .sort((a, b) => a.created_at.localeCompare(b.created_at)),
        changes: 0,
      };
    }
    if (sql.startsWith('UPDATE bring_items SET status = ?')) {
      const found = bringItems.find(
        (b) => b.squad_code === String(args[4]) && b.item_id === String(args[5]),
      );
      if (found) {
        found.status = args[0] as BringItemDbRow['status'];
        found.item_payload = String(args[1]);
        found.item_iv = String(args[2]);
        found.updated_at = String(args[3]);
      }
      return { results: [], changes: found ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM bring_items WHERE squad_code = ? AND item_id = ?')) {
      let removed = 0;
      for (let i = bringItems.length - 1; i >= 0; i--) {
        if (bringItems[i].squad_code === String(args[0]) && bringItems[i].item_id === String(args[1])) {
          bringItems.splice(i, 1);
          removed++;
        }
      }
      return { results: [], changes: removed };
    }
    if (sql.startsWith('DELETE FROM bring_items WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = bringItems.length - 1; i >= 0; i--) {
        if (bringItems[i].squad_code === code) bringItems.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }

    if (sql.startsWith('INSERT INTO pool_deposits')) {
      poolDeposits.push({
        squad_code: String(args[0]),
        deposit_id: String(args[1]),
        deposit_payload: String(args[2]),
        deposit_iv: String(args[3]),
        is_deleted: 0,
        created_at: String(args[4]),
        updated_at: String(args[5]),
      });
      return { results: [], changes: 1 };
    }
    if (sql.startsWith('SELECT * FROM pool_deposits WHERE squad_code = ? AND deposit_id = ?')) {
      const found = poolDeposits.find(
        (d) => d.squad_code === String(args[0]) && d.deposit_id === String(args[1]),
      );
      return { results: found ? [found] : [], changes: 0 };
    }
    if (sql.startsWith('SELECT * FROM pool_deposits WHERE squad_code = ?')) {
      return {
        results: poolDeposits
          .filter((d) => d.squad_code === String(args[0]))
          .sort((a, b) => a.created_at.localeCompare(b.created_at)),
        changes: 0,
      };
    }
    if (sql.startsWith('UPDATE pool_deposits SET is_deleted = 1')) {
      const found = poolDeposits.find(
        (d) => d.squad_code === String(args[1]) && d.deposit_id === String(args[2]),
      );
      if (found) {
        found.is_deleted = 1;
        found.updated_at = String(args[0]);
      }
      return { results: [], changes: found ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM pool_deposits WHERE squad_code = ?')) {
      const code = String(args[0]);
      for (let i = poolDeposits.length - 1; i >= 0; i--) {
        if (poolDeposits[i].squad_code === code) poolDeposits.splice(i, 1);
      }
      return { results: [], changes: 0 };
    }

    throw new Error(`Unhandled SQL in mock D1: ${sql}`);
  };

  type InternalStmt = D1PreparedStatement & { _sql: string; _args: unknown[] };

  const makeStatement = (sql: string, args: unknown[] = []): InternalStmt => ({
    _sql: sql,
    _args: args,
    bind(...values: unknown[]) {
      return makeStatement(sql, values);
    },
    async first<T = Record<string, unknown>>() {
      const { results } = execute(sql, args);
      return (results[0] as T | undefined) ?? null;
    },
    async all<T = Record<string, unknown>>() {
      const { results, changes } = execute(sql, args);
      return { results: results as T[], success: true, meta: { changes } };
    },
    async run<T = Record<string, unknown>>() {
      const { results, changes } = execute(sql, args);
      return { results: results as T[], success: true, meta: { changes } };
    },
    async raw<T = unknown[]>() {
      return [] as T[];
    },
  });

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]) {
      const out: D1Result<T>[] = [];
      for (const stmt of statements) {
        const s = stmt as InternalStmt;
        const { results, changes } = execute(s._sql, s._args);
        out.push({ results: results as T[], success: true, meta: { changes } });
      }
      return out;
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
  };
}

function makeEnv(): Env {
  return {
    DB: createMockD1Database(),
    GOOGLE_CLIENT_ID: 'test-client-id',
  };
}

describe('D1 db helpers', () => {
  it('creates a squad, checks existence, lists host squads, and enforces passcode gate', async () => {
    const env = makeEnv();
    const now = '2026-12-01T10:00:00.000Z';
    const passcodeHash = await hashPasscode('secret88');

    const config: SquadConfig = {
      squadCode: 'TOKYO26',
      title: 'Tokyo Trip',
      description: 'Year-end izakaya',
      hostSub: 'host_sub_1',
      hostMemberId: 'mem_host',
      status: 'planning',
      dateMode: 'single',
      candidateStartDate: '2026-12-20',
      candidateEndDate: '2026-12-25',
      targetDurationDays: 0,
      confirmedStartDate: '',
      confirmedEndDate: '',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: now,
      updatedAt: now,
    };
    const hostMember: Member = {
      memberId: 'mem_host',
      displayName: 'Alex',
      isHost: true,
      avatarColor: '#C2412B',
      joinedAt: now,
      isActive: true,
      authMode: 'google',
    };

    await createSquadInDb(env, {
      squadCode: 'TOKYO26',
      hostSub: 'host_sub_1',
      status: 'planning',
      passcodeHash,
      configPayload: { ...config, hostName: 'Alex', hostEmail: 'alex@example.com' },
      hostMember,
      now,
    });

    expect(await squadCodeExists(env, 'tokyo26')).toBe(true);
    expect(await squadCodeExists(env, 'NOPE999')).toBe(false);

    const fetched = await getSquadByCode(env, 'tokyo26');
    expect(fetched?.squad_code).toBe('TOKYO26');

    const mine = await listHostSquads(env, 'host_sub_1');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      squadCode: 'TOKYO26',
      title: 'Tokyo Trip',
      hasPasscode: true,
      memberCount: 1,
    });

    const denied = await requireSquadAccess(new Request('https://example.com/api/squads/TOKYO26'), env, 'TOKYO26');
    expect('challenge' in denied).toBe(true);
    if ('challenge' in denied) {
      expect(denied.challenge.status).toBe(401);
      const body = (await denied.challenge.json()) as { requiresPasscode: boolean; title: string };
      expect(body.requiresPasscode).toBe(true);
      expect(body.title).toBe('Tokyo Trip');
    }

    const granted = await requireSquadAccess(
      new Request('https://example.com/api/squads/TOKYO26', {
        headers: { 'X-Squad-Passcode': 'secret88' },
      }),
      env,
      'TOKYO26',
    );
    expect('squad' in granted).toBe(true);
  });

  it('handles members, availability upsert, expenses with receipts, settlements auto-settle, and cascading delete', async () => {
    const env = makeEnv();
    const now = '2026-12-01T10:00:00.000Z';

    const config: SquadConfig = {
      squadCode: 'BBQ999',
      title: 'Rooftop BBQ',
      description: '',
      hostSub: 'host_sub_1',
      hostMemberId: 'mem_a',
      status: 'planning',
      dateMode: 'single',
      candidateStartDate: '2026-12-20',
      candidateEndDate: '2026-12-22',
      targetDurationDays: 0,
      confirmedStartDate: '',
      confirmedEndDate: '',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: now,
      updatedAt: now,
    };
    const hostMember: Member = {
      memberId: 'mem_a',
      displayName: 'Alice',
      isHost: true,
      avatarColor: '#C2412B',
      joinedAt: now,
      isActive: true,
      authMode: 'google',
    };

    const squadRow = await createSquadInDb(env, {
      squadCode: 'BBQ999',
      hostSub: 'host_sub_1',
      status: 'planning',
      passcodeHash: '',
      configPayload: { ...config, hostName: 'Alice', hostEmail: 'alice@example.com' },
      hostMember,
      now,
    });

    const guestMember: Member = {
      memberId: 'mem_b',
      displayName: 'Bob',
      isHost: false,
      avatarColor: '#2F7AA3',
      joinedAt: '2026-12-01T10:05:00.000Z',
      isActive: true,
      authMode: 'guest',
    };
    await addMemberInDb(env, 'BBQ999', guestMember, 'guest', 'guest:bob_hash', 2, '2026-12-01T10:05:00.000Z');
    expect((await getSquadByCode(env, 'BBQ999'))?.member_count).toBe(2);

    await upsertAvailabilityInDb(env, 'BBQ999', 'mem_b', ['2026-12-20'], '2026-12-01T10:06:00.000Z');
    await upsertAvailabilityInDb(env, 'BBQ999', 'mem_b', ['2026-12-20', '2026-12-21'], '2026-12-01T10:07:00.000Z');

    const exp: Expense = {
      expenseId: 'exp_1',
      item: 'Skewers',
      paidByMemberId: 'mem_a',
      originalAmount: '100',
      currency: 'HKD',
      fxRate: '1',
      baseAmountMinor: 10000,
      splitMemberIds: ['mem_a', 'mem_b'],
      receiptId: 'rcp_1',
      note: 'Charcoal included',
      createdByMemberId: 'mem_a',
      createdAt: '2026-12-01T10:10:00.000Z',
      updatedAt: '2026-12-01T10:10:00.000Z',
      isDeleted: false,
    };
    await createExpenseInDb(env, 'BBQ999', exp, {
      mimeType: 'image/webp',
      byteSize: 4,
      chunks: ['AA', 'AA'],
    });

    const receipt = await getReceiptById(env, 'BBQ999', 'rcp_1');
    expect(receipt?.data_base64).toBe('AAAA');
    expect(receipt?.mime_type).toBe('image/webp');

    const expRow = await getExpenseInDb(env, 'BBQ999', 'exp_1');
    expect(expRow).not.toBeNull();
    expect(hydrateExpenseRow(expRow!).item).toBe('Skewers');

    const state = await loadSquadState(env, squadRow, 'guest:bob_hash');
    expect(state.currentMemberId).toBe('mem_b');
    expect(state.availability).toEqual([
      { memberId: 'mem_b', dates: ['2026-12-20', '2026-12-21'], updatedAt: '2026-12-01T10:07:00.000Z' },
    ]);
    expect(state.expenses).toHaveLength(1);

    const settlements: SettlementRecord[] = [
      {
        settlementId: 'stl_1',
        fromMemberId: 'mem_b',
        toMemberId: 'mem_a',
        amountMinor: 5000,
        mode: 'simplified',
        status: 'pending',
        markedByMemberId: '',
        markedAt: '',
        note: '',
      },
    ];
    await replaceSettlementsAndLockInDb(
      env,
      'BBQ999',
      settlements,
      'settling',
      { ...config, hostName: 'Alice', hostEmail: 'alice@example.com', status: 'settling', updatedAt: '2026-12-01T11:00:00.000Z' },
      '2026-12-01T11:00:00.000Z',
    );

    const settlingSquad = (await getSquadByCode(env, 'BBQ999'))!;
    expect(settlingSquad.status).toBe('settling');

    const stlRow = await getSettlementInDb(env, 'BBQ999', 'stl_1');
    expect(stlRow).not.toBeNull();
    const updatedSquad = await updateSettlementInDb(
      env,
      settlingSquad,
      { ...hydrateSettlementRow(stlRow!), status: 'confirmed', markedByMemberId: 'mem_a', markedAt: '2026-12-01T12:00:00.000Z' },
      '2026-12-01T12:00:00.000Z',
    );
    expect(updatedSquad.status).toBe('settled');

    await softDeleteExpenseInDb(env, 'BBQ999', 'exp_1', '2026-12-01T12:05:00.000Z');
    expect((await getExpenseInDb(env, 'BBQ999', 'exp_1'))?.is_deleted).toBe(1);

    await deactivateMemberInDb(env, 'BBQ999', 'mem_b', 1, '2026-12-01T12:10:00.000Z');
    expect((await getSquadByCode(env, 'BBQ999'))?.member_count).toBe(1);

    const deleted = await deleteSquadInDb(env, 'BBQ999');
    expect(deleted).toBe(true);
    expect(await getSquadByCode(env, 'BBQ999')).toBeNull();
    expect(await getReceiptById(env, 'BBQ999', 'rcp_1')).toBeNull();
    expect(await getExpenseInDb(env, 'BBQ999', 'exp_1')).toBeNull();
    expect(await getSettlementInDb(env, 'BBQ999', 'stl_1')).toBeNull();
  });

  it('supports zero-knowledge E2EE (encryption_version = 1) end-to-end without leaking plaintext', async () => {
    const env = makeEnv();
    const squadCode = 'E2EE88';
    const now = '2026-12-05T10:00:00.000Z';

    const { rawBase64Url: squadKeyRaw, key: squadKey } = await generateSquadKey();
    const salt = generatePasscodeSalt();
    const { authVerifier, wrapKey } = await derivePasscodeKeys('squad-secret', salt, squadCode, 10_000);
    const wrappedSquadKey = await wrapSquadKey(squadKeyRaw, wrapKey, squadCode);
    const passcodeHash = await hashPasscode(authVerifier);

    const encConfig = await encryptJson(
      squadKey,
      {
        squadCode,
        title: 'Secret Hokkaido Trip',
        description: 'Otaru sushi',
        hostSub: 'host_e2ee_sub',
        hostMemberId: 'mem_host_1',
        status: 'planning',
        dateMode: 'single',
        candidateStartDate: '2026-12-20',
        candidateEndDate: '2026-12-25',
        targetDurationDays: 0,
        confirmedStartDate: '',
        confirmedEndDate: '',
        baseCurrency: 'HKD',
        settlementMode: 'simplified',
        createdAt: now,
        updatedAt: now,
        hostName: 'Alex',
        hostEmail: 'alex@example.com',
      },
      buildAad(squadCode, 'config'),
    );
    const encHostProfile = await encryptJson(
      squadKey,
      { displayName: 'Alex', avatarColor: '#FF6B4A' },
      buildAad(squadCode, 'member', 'mem_host_1'),
    );

    const squadRow = await createEncryptedSquadInDb(env, {
      squadCode,
      hostSub: 'host_e2ee_sub',
      hostMemberId: 'mem_host_1',
      status: 'planning',
      passcodeHash,
      passcodeSalt: salt,
      wrappedSquadKey,
      configPayload: encConfig.payload,
      configIv: encConfig.iv,
      hostProfilePayload: encHostProfile.payload,
      hostProfileIv: encHostProfile.iv,
      now,
    });

    expect(squadRow.encryption_version).toBe(1);
    expect(squadRow.config_payload).not.toContain('Hokkaido');

    // Challenge returns 401 with passcodeSalt & encryptionVersion=1 and zero plaintext title/hostName
    const denied = await requireSquadAccess(
      new Request('https://example.com/api/squads/E2EE88'),
      env,
      squadCode,
    );
    expect('challenge' in denied).toBe(true);
    if ('challenge' in denied) {
      expect(denied.challenge.status).toBe(401);
      const body = (await denied.challenge.json()) as {
        requiresPasscode: boolean;
        title: string;
        hostName: string;
        encryptionVersion: number;
        passcodeSalt: string;
      };
      expect(body).toEqual({
        requiresPasscode: true,
        title: '',
        hostName: '',
        squadCode,
        encryptionVersion: 1,
        passcodeSalt: salt,
      });
    }

    const granted = await requireSquadAccess(
      new Request('https://example.com/api/squads/E2EE88', {
        headers: { 'X-Squad-Passcode': authVerifier },
      }),
      env,
      squadCode,
    );
    expect('squad' in granted).toBe(true);

    const encGuestProfile = await encryptJson(
      squadKey,
      { displayName: 'Bella', avatarColor: '#3B82F6' },
      buildAad(squadCode, 'member', 'mem_guest_1'),
    );
    await addEncryptedMemberInDb(
      env,
      squadCode,
      {
        memberId: 'mem_guest_1',
        authMode: 'guest',
        authKey: 'guest:bella_hash',
        profilePayload: encGuestProfile.payload,
        profileIv: encGuestProfile.iv,
        joinedAt: '2026-12-05T10:05:00.000Z',
      },
      2,
      '2026-12-05T10:05:00.000Z',
    );

    const encDates = await encryptJson(
      squadKey,
      ['2026-12-21', '2026-12-22'],
      buildAad(squadCode, 'availability', 'mem_guest_1'),
    );
    await upsertEncryptedAvailabilityInDb(
      env,
      squadCode,
      'mem_guest_1',
      encDates.payload,
      encDates.iv,
      '2026-12-05T10:06:00.000Z',
    );

    const encExp = await encryptJson(
      squadKey,
      {
        item: 'Uni Don',
        paidByMemberId: 'mem_host_1',
        originalAmount: '6000',
        currency: 'JPY',
        fxRate: '0.05',
        baseAmountMinor: 30000,
        splitMemberIds: ['mem_host_1', 'mem_guest_1'],
        note: '',
        createdByMemberId: 'mem_host_1',
      },
      buildAad(squadCode, 'expense', 'exp_e2ee_1'),
    );
    await createEncryptedExpenseInDb(
      env,
      squadCode,
      {
        expenseId: 'exp_e2ee_1',
        receiptId: 'rcp_e2ee_1',
        expensePayload: encExp.payload,
        expenseIv: encExp.iv,
        now: '2026-12-05T10:10:00.000Z',
      },
      {
        mimeType: 'image/webp',
        byteSize: 12,
        dataBase64: 'QUJDRA==',
        dataIv: 'iv_receipt_1',
      },
    );

    const receiptRow = await getReceiptById(env, squadCode, 'rcp_e2ee_1');
    expect(receiptRow?.data_iv).toBe('iv_receipt_1');
    expect(receiptRow?.data_base64).toBe('QUJDRA==');

    const envelope = await loadEncryptedSquadEnvelope(env, squadRow, 'guest:bella_hash');
    expect(envelope.currentMemberId).toBe('mem_guest_1');
    expect(envelope.isHost).toBe(false);
    expect(envelope.wrappedSquadKey).toBe(wrappedSquadKey);
    expect(envelope.members).toHaveLength(2);
    expect(envelope.availability).toHaveLength(1);
    expect(envelope.expenses).toHaveLength(1);

    // Finalize settlements, then confirm and verify config_payload / config_iv stay untouched
    const encSettlingCfg = await encryptJson(
      squadKey,
      { title: 'Secret Hokkaido Trip', status: 'settling' },
      buildAad(squadCode, 'config'),
    );
    const encStl = await encryptJson(
      squadKey,
      {
        fromMemberId: 'mem_guest_1',
        toMemberId: 'mem_host_1',
        amountMinor: 15000,
        mode: 'simplified',
        markedByMemberId: '',
        markedAt: '',
        note: '',
      },
      buildAad(squadCode, 'settlement', 'stl_e2ee_1'),
    );
    await replaceEncryptedSettlementsAndLockInDb(
      env,
      squadCode,
      [
        {
          settlementId: 'stl_e2ee_1',
          status: 'pending',
          settlementPayload: encStl.payload,
          settlementIv: encStl.iv,
        },
      ],
      'settling',
      encSettlingCfg.payload,
      encSettlingCfg.iv,
      '2026-12-05T11:00:00.000Z',
    );

    const settlingRow = (await getSquadByCode(env, squadCode))!;
    const encStlConfirmed = await encryptJson(
      squadKey,
      {
        fromMemberId: 'mem_guest_1',
        toMemberId: 'mem_host_1',
        amountMinor: 15000,
        mode: 'simplified',
        markedByMemberId: 'mem_host_1',
        markedAt: '2026-12-05T12:00:00.000Z',
        note: '',
      },
      buildAad(squadCode, 'settlement', 'stl_e2ee_1'),
    );
    const updatedRow = await updateEncryptedSettlementInDb(
      env,
      settlingRow,
      {
        settlementId: 'stl_e2ee_1',
        status: 'confirmed',
        settlementPayload: encStlConfirmed.payload,
        settlementIv: encStlConfirmed.iv,
      },
      '2026-12-05T12:00:00.000Z',
    );

    expect(updatedRow.status).toBe('settled');
    expect(updatedRow.config_payload).toBe(encSettlingCfg.payload);
    expect(updatedRow.config_iv).toBe(encSettlingCfg.iv);

    const decryptedCfg = await decryptJson<{ title: string }>(
      squadKey,
      { payload: updatedRow.config_payload, iv: updatedRow.config_iv },
      buildAad(squadCode, 'config'),
    );
    expect(decryptedCfg.title).toBe('Secret Hokkaido Trip');
  });

  it('stores, updates, decrypts, and cascade-deletes encrypted bring items and cash pool deposits', async () => {
    const env = makeEnv();
    const { key: squadKey } = await generateSquadKey();
    const squadCode = 'BRGPOL01';
    const now = '2026-12-06T09:00:00.000Z';

    const encConfig = await encryptJson(
      squadKey,
      {
        squadCode,
        title: 'Island Camping',
        hostSub: 'host_camp',
        hostMemberId: 'mem_host_c',
        baseCurrency: 'HKD',
        hostName: 'Alex',
      },
      buildAad(squadCode, 'config'),
    );
    const encHost = await encryptJson(
      squadKey,
      { displayName: 'Alex', avatarColor: '#C2412B' },
      buildAad(squadCode, 'member', 'mem_host_c'),
    );

    await createEncryptedSquadInDb(env, {
      squadCode,
      hostSub: 'host_camp',
      hostMemberId: 'mem_host_c',
      status: 'active',
      passcodeHash: '',
      passcodeSalt: '',
      wrappedSquadKey: '',
      configPayload: encConfig.payload,
      configIv: encConfig.iv,
      hostProfilePayload: encHost.payload,
      hostProfileIv: encHost.iv,
      now,
    });

    // 1. Create encrypted bring item -> update to packed -> load & decrypt
    const encBring1 = await encryptJson(
      squadKey,
      {
        name: 'Camping Stove',
        quantity: '1',
        note: '',
        claimedByMemberId: null,
        createdByMemberId: 'mem_host_c',
      },
      buildAad(squadCode, 'bring', 'brg_stove001'),
    );
    await createEncryptedBringItemInDb(env, squadCode, {
      itemId: 'brg_stove001',
      status: 'unclaimed',
      itemPayload: encBring1.payload,
      itemIv: encBring1.iv,
      now,
    });

    const encBring2 = await encryptJson(
      squadKey,
      {
        name: 'Camping Stove',
        quantity: '1',
        note: 'Fuel packed too',
        claimedByMemberId: 'mem_host_c',
        createdByMemberId: 'mem_host_c',
      },
      buildAad(squadCode, 'bring', 'brg_stove001'),
    );
    await updateEncryptedBringItemInDb(env, squadCode, {
      itemId: 'brg_stove001',
      status: 'packed',
      itemPayload: encBring2.payload,
      itemIv: encBring2.iv,
      now: '2026-12-06T09:10:00.000Z',
    });

    // 2. Create encrypted pool deposit + second deposit to soft-delete
    const encPool1 = await encryptJson(
      squadKey,
      {
        treasurerMemberId: 'mem_host_c',
        perPersonBaseMinor: 20000,
        contributorMemberIds: ['mem_host_c'],
        note: 'Round 1 cash pool',
        createdByMemberId: 'mem_host_c',
      },
      buildAad(squadCode, 'pool', 'pol_round001'),
    );
    await createEncryptedPoolDepositInDb(env, squadCode, {
      depositId: 'pol_round001',
      depositPayload: encPool1.payload,
      depositIv: encPool1.iv,
      now,
    });

    const encPool2 = await encryptJson(
      squadKey,
      {
        treasurerMemberId: 'mem_host_c',
        perPersonBaseMinor: 5000,
        contributorMemberIds: ['mem_host_c'],
        note: 'Accidental round',
        createdByMemberId: 'mem_host_c',
      },
      buildAad(squadCode, 'pool', 'pol_round002'),
    );
    await createEncryptedPoolDepositInDb(env, squadCode, {
      depositId: 'pol_round002',
      depositPayload: encPool2.payload,
      depositIv: encPool2.iv,
      now: '2026-12-06T09:15:00.000Z',
    });
    await softDeletePoolDepositInDb(env, squadCode, 'pol_round002', '2026-12-06T09:20:00.000Z');

    const row = (await getSquadByCode(env, squadCode))!;
    const envelope = await loadEncryptedSquadEnvelope(env, row, 'google:host_camp');
    expect(envelope.bringItems).toHaveLength(1);
    expect(envelope.bringItems![0].status).toBe('packed');

    const decryptedBring = await decryptJson<{ name: string; claimedByMemberId: string | null }>(
      squadKey,
      { payload: envelope.bringItems![0].itemPayload, iv: envelope.bringItems![0].itemIv },
      buildAad(squadCode, 'bring', 'brg_stove001'),
    );
    expect(decryptedBring).toMatchObject({
      name: 'Camping Stove',
      claimedByMemberId: 'mem_host_c',
    });

    expect(envelope.poolDeposits).toHaveLength(2);
    expect(envelope.poolDeposits![0].isDeleted).toBe(false);
    expect(envelope.poolDeposits![1].isDeleted).toBe(true);

    const decryptedPool = await decryptJson<{ perPersonBaseMinor: number; note: string }>(
      squadKey,
      {
        payload: envelope.poolDeposits![0].depositPayload,
        iv: envelope.poolDeposits![0].depositIv,
      },
      buildAad(squadCode, 'pool', 'pol_round001'),
    );
    expect(decryptedPool).toMatchObject({
      perPersonBaseMinor: 20000,
      note: 'Round 1 cash pool',
    });

    // Test single bring delete and cascade squad delete
    await deleteBringItemInDb(env, squadCode, 'brg_stove001', '2026-12-06T09:25:00.000Z');
    expect(await getBringItemInDb(env, squadCode, 'brg_stove001')).toBeNull();

    await createEncryptedBringItemInDb(env, squadCode, {
      itemId: 'brg_lantern1',
      status: 'unclaimed',
      itemPayload: encBring1.payload,
      itemIv: encBring1.iv,
      now: '2026-12-06T09:30:00.000Z',
    });
    expect(await deleteSquadInDb(env, squadCode)).toBe(true);
    expect(await getBringItemInDb(env, squadCode, 'brg_lantern1')).toBeNull();
    expect(await getPoolDepositInDb(env, squadCode, 'pol_round001')).toBeNull();
  });
});
