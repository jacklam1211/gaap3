import { computePairwiseTransfers, computeSimplifiedTransfers } from '@shared/settlement';
import type {
  AuthMode,
  AvailabilityRecord,
  BringItem,
  BringItemStatus,
  DateMode,
  Expense,
  FxRateResponse,
  Member,
  SquadState,
  SquadStatus,
  SquadSummary,
  PoolDeposit,
  PublicConfig,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementStatus,
} from '@shared/types';
import { SUPPORTED_CURRENCIES } from '@shared/currencies';
import type { HostAuthSession } from './googleDrive';

const MOCK_DB_KEY = 'gaap3_mock_db_v3';

interface MockDb {
  squads: Record<string, SquadState>;
  passcodes: Record<string, string>;
  receipts: Record<string, { mimeType: string; dataUrl: string }>;
  authKeys: Record<string, Record<string, string>>; // squadCode -> memberId -> authKey
}

const AVATARS = ['#C2412B', '#27796A', '#2F7AA3', '#D4943A', '#7E6BA8', '#C95D78'];

const MOCK_FX_TO_USD: Record<string, number> = {
  USD: 1,
  HKD: 7.78,
  TWD: 32.1,
  JPY: 151.5,
  KRW: 1380,
  EUR: 0.92,
  GBP: 0.79,
  SGD: 1.34,
  THB: 34.5,
  AUD: 1.53,
  CAD: 1.39,
  CNY: 7.22,
  MYR: 4.42,
};

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildSeedDb(): MockDb {
  const now = new Date().toISOString();

  // Seed 1: Continuous date-range trip with multi-currency expenses
  const tokyo: SquadState = {
    hasPasscode: false,
    hostName: 'Alex',
    config: {
      squadCode: 'TOKYO26',
      title: 'Tokyo Year-End Trip',
      description: 'Shinjuku izakaya, Shibuya shopping & Mt. Fuji day trip!',
      hostSub: 'demo_host_sub',
      hostMemberId: 'mem_alex',
      status: 'planning',
      dateMode: 'range',
      candidateStartDate: '2026-12-18',
      candidateEndDate: '2026-12-29',
      targetDurationDays: 0,
      confirmedStartDate: '',
      confirmedEndDate: '',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: now,
      updatedAt: now,
    },
    members: [
      { memberId: 'mem_alex', displayName: 'Alex', isHost: true, avatarColor: '#C2412B', joinedAt: now, isActive: true, authMode: 'google' },
      { memberId: 'mem_bella', displayName: 'Bella', isHost: false, avatarColor: '#2F7AA3', joinedAt: now, isActive: true, authMode: 'guest' },
      { memberId: 'mem_chris', displayName: 'Chris', isHost: false, avatarColor: '#27796A', joinedAt: now, isActive: true, authMode: 'guest' },
      { memberId: 'mem_diana', displayName: 'Diana', isHost: false, avatarColor: '#7E6BA8', joinedAt: now, isActive: true, authMode: 'guest' },
    ],
    availability: [
      {
        memberId: 'mem_alex',
        dates: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'],
        updatedAt: now,
      },
      {
        memberId: 'mem_bella',
        dates: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'],
        updatedAt: now,
      },
      {
        memberId: 'mem_chris',
        dates: ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'],
        updatedAt: now,
      },
      {
        memberId: 'mem_diana',
        dates: ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'],
        updatedAt: now,
      },
    ],
    expenses: [
      {
        expenseId: 'exp_deposit1',
        item: 'Shinjuku Hotel Deposit',
        paidByMemberId: 'mem_alex',
        originalAmount: '32000',
        currency: 'JPY',
        fxRate: '0.05135',
        baseAmountMinor: 164320,
        splitMemberIds: ['mem_alex', 'mem_bella', 'mem_chris', 'mem_diana'],
        receiptId: '',
        note: 'Early booking deposit',
        createdByMemberId: 'mem_alex',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
    ],
    settlements: [],
    bringItems: [
      {
        itemId: 'brg_wifi1',
        name: 'Pocket Wi-Fi / eSIM',
        quantity: '1',
        note: '',
        status: 'claimed',
        claimedByMemberId: 'mem_bella',
        createdByMemberId: 'mem_alex',
        createdAt: now,
        updatedAt: now,
      },
      {
        itemId: 'brg_power1',
        name: 'Power bank & cable',
        quantity: '2',
        note: '',
        status: 'unclaimed',
        claimedByMemberId: null,
        createdByMemberId: 'mem_alex',
        createdAt: now,
        updatedAt: now,
      },
    ],
    poolDeposits: [],
  };

  // Seed 2: Classic A=$30, B=$9, C=$0 squad for testing Simplified vs. Pairwise settlement
  const bbq: SquadState = {
    hasPasscode: false,
    hostName: 'A',
    config: {
      squadCode: 'BBQ999',
      title: 'Rooftop BBQ Night',
      description: 'Confirmed date & sample A=$30, B=$9, C=$0 split',
      hostSub: 'demo_host_sub',
      hostMemberId: 'mem_a',
      status: 'active',
      dateMode: 'confirmed',
      candidateStartDate: '',
      candidateEndDate: '',
      targetDurationDays: 0,
      confirmedStartDate: '2026-12-20',
      confirmedEndDate: '2026-12-20',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: now,
      updatedAt: now,
    },
    members: [
      { memberId: 'mem_a', displayName: 'Person A', isHost: true, avatarColor: '#C2412B', joinedAt: now, isActive: true, authMode: 'google' },
      { memberId: 'mem_b', displayName: 'Person B', isHost: false, avatarColor: '#2F7AA3', joinedAt: now, isActive: true, authMode: 'guest' },
      { memberId: 'mem_c', displayName: 'Person C', isHost: false, avatarColor: '#27796A', joinedAt: now, isActive: true, authMode: 'guest' },
    ],
    availability: [],
    expenses: [
      {
        expenseId: 'exp_bbq1',
        item: 'BBQ Food & Grill',
        paidByMemberId: 'mem_a',
        originalAmount: '30',
        currency: 'HKD',
        fxRate: '1',
        baseAmountMinor: 3000,
        splitMemberIds: ['mem_a', 'mem_b', 'mem_c'],
        receiptId: '',
        note: '',
        createdByMemberId: 'mem_a',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
      {
        expenseId: 'exp_bbq2',
        item: 'Drinks & Ice',
        paidByMemberId: 'mem_b',
        originalAmount: '9',
        currency: 'HKD',
        fxRate: '1',
        baseAmountMinor: 900,
        splitMemberIds: ['mem_a', 'mem_b', 'mem_c'],
        receiptId: '',
        note: '',
        createdByMemberId: 'mem_b',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
    ],
    settlements: [],
    bringItems: [
      {
        itemId: 'brg_charcoal1',
        name: 'Charcoal & Firestarter',
        quantity: '2 bags',
        note: '',
        status: 'claimed',
        claimedByMemberId: 'mem_a',
        createdByMemberId: 'mem_a',
        createdAt: now,
        updatedAt: now,
      },
      {
        itemId: 'brg_cups1',
        name: 'Cups, plates & tongs',
        quantity: '1 set',
        note: '',
        status: 'unclaimed',
        claimedByMemberId: null,
        createdByMemberId: 'mem_a',
        createdAt: now,
        updatedAt: now,
      },
    ],
    poolDeposits: [],
  };

  return {
    squads: {
      TOKYO26: tokyo,
      BBQ999: bbq,
    },
    passcodes: {},
    receipts: {},
    authKeys: {
      TOKYO26: {
        mem_alex: 'google:demo_host_sub',
        mem_bella: 'guest:seed_bella',
        mem_chris: 'guest:seed_chris',
        mem_diana: 'guest:seed_diana',
      },
      BBQ999: {
        mem_a: 'google:demo_host_sub',
        mem_b: 'guest:seed_b',
        mem_c: 'guest:seed_c',
      },
    },
  };
}

function loadDb(): MockDb {
  const raw = localStorage.getItem(MOCK_DB_KEY);
  if (!raw) {
    const seed = buildSeedDb();
    localStorage.setItem(MOCK_DB_KEY, JSON.stringify(seed));
    return seed;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<MockDb> | null;
    if (!parsed || typeof parsed !== 'object' || !parsed.squads || typeof parsed.squads !== 'object') {
      const seed = buildSeedDb();
      localStorage.setItem(MOCK_DB_KEY, JSON.stringify(seed));
      return seed;
    }
    return {
      squads: parsed.squads,
      passcodes: parsed.passcodes ?? {},
      receipts: parsed.receipts ?? {},
      authKeys: parsed.authKeys ?? {},
    };
  } catch {
    const seed = buildSeedDb();
    localStorage.setItem(MOCK_DB_KEY, JSON.stringify(seed));
    return seed;
  }
}

function saveDb(db: MockDb): void {
  localStorage.setItem(MOCK_DB_KEY, JSON.stringify(db));
}

export function resetMockDb(): void {
  localStorage.removeItem(MOCK_DB_KEY);
  loadDb();
}

export function createDemoHostSession(): HostAuthSession {
  return {
    idToken: 'mock_host_id_token',
    sub: 'demo_host_sub',
    name: 'Alex (Demo Host)',
    email: 'alex@demo.local',
    expiresAtMs: Date.now() + 86_400_000,
  };
}

function sanitizeMockSquadState(
  squad: SquadState,
  callerAuthKey?: string | null,
  currentMemberId?: string | null,
): SquadState {
  const isHost = Boolean(
    callerAuthKey &&
      squad.config.hostSub &&
      callerAuthKey === `google:${squad.config.hostSub}`,
  );
  return {
    ...squad,
    isHost,
    ...(currentMemberId !== undefined ? { currentMemberId } : {}),
    bringItems: squad.bringItems ?? [],
    poolDeposits: squad.poolDeposits ?? [],
    config: {
      ...squad.config,
      hostSub: isHost ? squad.config.hostSub : '',
    },
  };
}

export const mockStore = {
  getConfig(): PublicConfig {
    return {
      googleClientId: '',
      supportedCurrencies: SUPPORTED_CURRENCIES,
    };
  },

  getFx(from: string, to: string): FxRateResponse {
    const f = from.toUpperCase();
    const t = to.toUpperCase();
    const fromUsd = MOCK_FX_TO_USD[f] ?? 1;
    const toUsd = MOCK_FX_TO_USD[t] ?? 1;
    const rate = f === t ? 1 : toUsd / fromUsd;
    return {
      from: f,
      to: t,
      rate: String(Number(rate.toFixed(6))),
      source: 'mock-fx',
      fetchedAt: new Date().toISOString(),
    };
  },

  getMySquads(host: HostAuthSession): SquadSummary[] {
    const db = loadDb();
    return Object.values(db.squads)
      .filter((p) => p.config.hostSub === host.sub)
      .map((p) => ({
        squadCode: p.config.squadCode,
        title: p.config.title,
        hostSub: p.config.hostSub,
        hostName: p.hostName,
        hostEmail: host.email,
        status: p.config.status,
        dateMode: p.config.dateMode,
        baseCurrency: p.config.baseCurrency,
        hasPasscode: p.hasPasscode,
        memberCount: p.members.filter((m) => m.isActive).length,
        createdAt: p.config.createdAt,
        updatedAt: p.config.updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  getSeedSquadSummaries(): SquadSummary[] {
    const db = loadDb();
    return Object.values(db.squads).map((p) => ({
      squadCode: p.config.squadCode,
      title: p.config.title,
      hostSub: p.config.hostSub,
      hostName: p.hostName,
      hostEmail: '',
      status: p.config.status,
      dateMode: p.config.dateMode,
      baseCurrency: p.config.baseCurrency,
      hasPasscode: p.hasPasscode,
      memberCount: p.members.filter((m) => m.isActive).length,
      createdAt: p.config.createdAt,
      updatedAt: p.config.updatedAt,
    }));
  },

  createSquad(
    host: HostAuthSession,
    input: {
      title: string;
      description?: string;
      dateMode: DateMode;
      candidateStartDate?: string;
      candidateEndDate?: string;
      targetDurationDays?: number;
      confirmedStartDate?: string;
      confirmedEndDate?: string;
      baseCurrency: string;
      passcode?: string;
    },
  ): { squadCode: string; state: SquadState } {
    const db = loadDb();
    const squadCode = Math.random().toString(36).slice(2, 8).toUpperCase();
    const now = new Date().toISOString();
    const hostMemberId = uid('mem');
    const status: SquadStatus = input.dateMode === 'confirmed' ? 'active' : 'planning';

    const state: SquadState = {
      hasPasscode: Boolean(input.passcode?.trim()),
      hostName: host.name,
      config: {
        squadCode,
        title: input.title.trim(),
        description: (input.description ?? '').trim(),
        hostSub: host.sub,
        hostMemberId,
        status,
        dateMode: input.dateMode,
        candidateStartDate: input.dateMode === 'confirmed' ? '' : (input.candidateStartDate ?? ''),
        candidateEndDate: input.dateMode === 'confirmed' ? '' : (input.candidateEndDate ?? ''),
        targetDurationDays: input.dateMode === 'range' ? Number(input.targetDurationDays ?? 0) || 0 : 0,
        confirmedStartDate: input.dateMode === 'confirmed' ? (input.confirmedStartDate ?? '') : '',
        confirmedEndDate:
          input.dateMode === 'confirmed'
            ? input.confirmedEndDate || input.confirmedStartDate || ''
            : '',
        baseCurrency: input.baseCurrency.toUpperCase(),
        settlementMode: 'simplified',
        createdAt: now,
        updatedAt: now,
      },
      members: [
        {
          memberId: hostMemberId,
          displayName: host.name,
          isHost: true,
          avatarColor: AVATARS[0],
          joinedAt: now,
          isActive: true,
          authMode: 'google',
        },
      ],
      availability: [],
      expenses: [],
      settlements: [],
      bringItems: [],
      poolDeposits: [],
    };

    db.squads[squadCode] = state;
    db.authKeys[squadCode] = { [hostMemberId]: `google:${host.sub}` };
    if (input.passcode?.trim()) {
      db.passcodes[squadCode] = input.passcode.trim();
    }
    saveDb(db);
    return {
      squadCode,
      state: sanitizeMockSquadState(state, `google:${host.sub}`, hostMemberId),
    };
  },

  getSquad(code: string, passcode?: string, callerAuthKey?: string): SquadState {
    const db = loadDb();
    const key = code.toUpperCase();
    const squad = db.squads[key];
    if (!squad) {
      throw Object.assign(new Error('Squad not found'), { status: 404 });
    }
    if (squad.hasPasscode && db.passcodes[key] && db.passcodes[key] !== (passcode ?? '').trim()) {
      throw Object.assign(new Error('Passcode required'), {
        status: 401,
        challenge: {
          requiresPasscode: true,
          title: squad.config.title,
          hostName: squad.hostName,
          squadCode: squad.config.squadCode,
        },
      });
    }
    const squadAuthMap = db.authKeys?.[key] ?? {};
    let currentMemberId: string | null = null;
    if (callerAuthKey) {
      const matched = squad.members.find(
        (m) => m.isActive && squadAuthMap[m.memberId] === callerAuthKey,
      );
      if (matched) currentMemberId = matched.memberId;
    }
    return sanitizeMockSquadState(squad, callerAuthKey, currentMemberId);
  },

  patchSquad(
    code: string,
    patch: {
      title?: string;
      description?: string;
      status?: SquadStatus;
      confirmedStartDate?: string;
      confirmedEndDate?: string;
      settlementMode?: SettlementMode;
      passcode?: string | null;
    },
  ): SquadState {
    const db = loadDb();
    const key = code.toUpperCase();
    const squad = db.squads[key];
    if (!squad) throw new Error('Squad not found');

    const now = new Date().toISOString();
    squad.config = {
      ...squad.config,
      title: patch.title !== undefined ? patch.title.trim() || squad.config.title : squad.config.title,
      description: patch.description !== undefined ? patch.description.trim() : squad.config.description,
      status: patch.status ?? squad.config.status,
      confirmedStartDate: patch.confirmedStartDate ?? squad.config.confirmedStartDate,
      confirmedEndDate: patch.confirmedEndDate ?? squad.config.confirmedEndDate,
      settlementMode: patch.settlementMode ?? squad.config.settlementMode,
      updatedAt: now,
    };

    if (patch.passcode === null || patch.passcode === '') {
      delete db.passcodes[key];
      squad.hasPasscode = false;
    } else if (typeof patch.passcode === 'string' && patch.passcode.trim()) {
      db.passcodes[key] = patch.passcode.trim();
      squad.hasPasscode = true;
    }

    saveDb(db);
    return sanitizeMockSquadState(squad, `google:${squad.config.hostSub}`);
  },

  deleteSquad(code: string, host: HostAuthSession): void {
    const db = loadDb();
    const key = code.toUpperCase();
    const squad = db.squads[key];
    if (!squad) {
      throw Object.assign(new Error('Squad not found'), { status: 404 });
    }
    if (squad.config.hostSub !== host.sub) {
      throw Object.assign(new Error('Only the squad Host can delete this squad'), { status: 403 });
    }

    for (const exp of squad.expenses) {
      if (exp.receiptId) {
        delete db.receipts[exp.receiptId];
      }
    }

    delete db.squads[key];
    delete db.passcodes[key];
    if (db.authKeys) {
      delete db.authKeys[key];
    }
    saveDb(db);
  },

  addMember(code: string, displayName: string, authMode: AuthMode, authKey: string): Member {
    const db = loadDb();
    const key = code.toUpperCase();
    const squad = db.squads[key];
    if (!squad) throw new Error('Squad not found');
    db.authKeys = db.authKeys ?? {};
    db.authKeys[key] = db.authKeys[key] ?? {};

    const existing = squad.members.find(
      (m) => m.isActive && db.authKeys[key][m.memberId] === authKey,
    );
    if (existing) return existing;

    const baseName = displayName.trim();
    const taken = new Set(
      squad.members.filter((m) => m.isActive).map((m) => m.displayName.trim().toLowerCase()),
    );
    let finalName = baseName;
    if (taken.has(finalName.toLowerCase())) {
      let suffix = 2;
      while (taken.has(`${baseName} (${suffix})`.toLowerCase())) suffix++;
      finalName = `${baseName} (${suffix})`;
    }

    const now = new Date().toISOString();
    const member: Member = {
      memberId: uid('mem'),
      displayName: finalName,
      isHost: false,
      avatarColor: AVATARS[squad.members.length % AVATARS.length],
      joinedAt: now,
      isActive: true,
      authMode,
    };
    squad.members.push(member);
    db.authKeys[key][member.memberId] = authKey;
    squad.config.updatedAt = now;
    saveDb(db);
    return member;
  },

  removeMember(code: string, memberId: string): void {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    squad.members = squad.members.map((m) =>
      m.memberId === memberId ? { ...m, isActive: false } : m,
    );
    saveDb(db);
  },

  saveAvailability(
    code: string,
    memberId: string,
    dates: string[],
    callerAuthKey?: string,
  ): AvailabilityRecord {
    const db = loadDb();
    const key = code.toUpperCase();
    const squad = db.squads[key];
    if (!squad) throw new Error('Squad not found');
    const ownerKey = db.authKeys?.[key]?.[memberId];
    if (ownerKey && callerAuthKey && ownerKey !== callerAuthKey && callerAuthKey !== `google:${squad.config.hostSub}`) {
      throw new Error('You can only edit your own availability');
    }
    const cleanDates = Array.from(new Set(dates)).sort();
    const now = new Date().toISOString();
    const rec: AvailabilityRecord = {
      memberId,
      dates: cleanDates,
      updatedAt: now,
    };
    const idx = squad.availability.findIndex((a) => a.memberId === memberId);
    if (idx >= 0) squad.availability[idx] = rec;
    else squad.availability.push(rec);
    saveDb(db);
    return rec;
  },

  createExpense(
    code: string,
    body: {
      item: string;
      paidByMemberId: string;
      originalAmount: string;
      currency: string;
      fxRate: string;
      baseAmountMinor: number;
      splitMemberIds: string[];
      note?: string;
      createdByMemberId: string;
      receipt?: ReceiptChunkPayload;
    },
  ): Expense {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    if (squad.config.status === 'settling' || squad.config.status === 'settled') {
      throw new Error('Expenses are locked during settlement');
    }
    const now = new Date().toISOString();
    let receiptId = '';
    if (body.receipt && body.receipt.chunks.length > 0) {
      receiptId = uid('rcp');
      db.receipts[receiptId] = {
        mimeType: body.receipt.mimeType,
        dataUrl: `data:${body.receipt.mimeType};base64,${body.receipt.chunks.join('')}`,
      };
    }

    const exp: Expense = {
      expenseId: uid('exp'),
      item: body.item.trim(),
      paidByMemberId: body.paidByMemberId,
      originalAmount: body.originalAmount,
      currency: body.currency.toUpperCase(),
      fxRate: body.fxRate,
      baseAmountMinor: body.baseAmountMinor,
      splitMemberIds: body.splitMemberIds,
      receiptId,
      note: (body.note ?? '').trim(),
      createdByMemberId: body.createdByMemberId,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };
    squad.expenses.push(exp);
    saveDb(db);
    return exp;
  },

  updateExpense(code: string, expenseId: string, patch: Partial<Expense>): Expense {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const idx = squad.expenses.findIndex((e) => e.expenseId === expenseId);
    if (idx < 0) throw new Error('Expense not found');
    squad.expenses[idx] = {
      ...squad.expenses[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    saveDb(db);
    return squad.expenses[idx];
  },

  deleteExpense(code: string, expenseId: string): void {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    squad.expenses = squad.expenses.map((e) =>
      e.expenseId === expenseId ? { ...e, isDeleted: true, updatedAt: new Date().toISOString() } : e,
    );
    saveDb(db);
  },

  getReceiptDataUrl(receiptId: string): string {
    const db = loadDb();
    return db.receipts[receiptId]?.dataUrl ?? '';
  },

  finalizeSettlements(code: string, mode: SettlementMode): SquadState {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const transfers =
      mode === 'pairwise'
        ? computePairwiseTransfers(squad.members, squad.expenses, squad.poolDeposits ?? [])
        : computeSimplifiedTransfers(squad.members, squad.expenses, squad.poolDeposits ?? []);
    squad.settlements = transfers.map((t) => ({
      settlementId: uid('stl'),
      fromMemberId: t.fromMemberId,
      toMemberId: t.toMemberId,
      amountMinor: t.amountMinor,
      mode,
      status: 'pending',
      markedByMemberId: '',
      markedAt: '',
      note: '',
    }));
    squad.config.settlementMode = mode;
    squad.config.status = squad.settlements.length === 0 ? 'settled' : 'settling';
    squad.config.updatedAt = new Date().toISOString();
    saveDb(db);
    return sanitizeMockSquadState(squad, `google:${squad.config.hostSub}`);
  },

  updateSettlementStatus(
    code: string,
    settlementId: string,
    status: SettlementStatus,
    markedByMemberId: string,
    callerAuthKey?: string,
  ): SquadState {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const now = new Date().toISOString();
    squad.settlements = squad.settlements.map((s) =>
      s.settlementId === settlementId ? { ...s, status, markedByMemberId, markedAt: now } : s,
    );
    const allConfirmed =
      squad.settlements.length > 0 && squad.settlements.every((s) => s.status === 'confirmed');
    squad.config.status = allConfirmed ? 'settled' : 'settling';
    squad.config.updatedAt = now;
    saveDb(db);
    return sanitizeMockSquadState(squad, callerAuthKey);
  },

  createBringItem(
    code: string,
    body: {
      name: string;
      quantity?: string;
      note?: string;
      status?: BringItemStatus;
      claimedByMemberId?: string | null;
      createdByMemberId: string;
    },
  ): BringItem {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const now = new Date().toISOString();
    const status: BringItemStatus = body.status ?? (body.claimedByMemberId ? 'claimed' : 'unclaimed');
    const item: BringItem = {
      itemId: uid('brg'),
      name: body.name.trim(),
      quantity: (body.quantity ?? '').trim(),
      note: (body.note ?? '').trim(),
      status,
      claimedByMemberId: body.claimedByMemberId ?? null,
      createdByMemberId: body.createdByMemberId,
      createdAt: now,
      updatedAt: now,
    };
    squad.bringItems = [...(squad.bringItems ?? []), item];
    squad.config.updatedAt = now;
    saveDb(db);
    return item;
  },

  updateBringItem(
    code: string,
    itemId: string,
    patch: {
      name?: string;
      quantity?: string;
      note?: string;
      status?: BringItemStatus;
      claimedByMemberId?: string | null;
    },
  ): BringItem {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const items = squad.bringItems ?? [];
    const idx = items.findIndex((b) => b.itemId === itemId);
    if (idx < 0) throw new Error('Bring item not found');
    const existing = items[idx];
    const nextStatus = patch.status ?? existing.status;
    const nextClaimedBy =
      patch.claimedByMemberId !== undefined
        ? patch.claimedByMemberId
        : nextStatus === 'unclaimed'
          ? null
          : existing.claimedByMemberId;
    const updated: BringItem = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.quantity !== undefined ? { quantity: patch.quantity.trim() } : {}),
      ...(patch.note !== undefined ? { note: patch.note.trim() } : {}),
      status: nextStatus,
      claimedByMemberId: nextClaimedBy,
      updatedAt: new Date().toISOString(),
    };
    items[idx] = updated;
    squad.bringItems = items;
    squad.config.updatedAt = updated.updatedAt;
    saveDb(db);
    return updated;
  },

  deleteBringItem(code: string, itemId: string): void {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    squad.bringItems = (squad.bringItems ?? []).filter((b) => b.itemId !== itemId);
    squad.config.updatedAt = new Date().toISOString();
    saveDb(db);
  },

  createPoolDeposit(
    code: string,
    body: {
      treasurerMemberId: string;
      perPersonBaseMinor: number;
      contributorMemberIds: string[];
      note?: string;
      createdByMemberId: string;
    },
  ): PoolDeposit {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const now = new Date().toISOString();
    const deposit: PoolDeposit = {
      depositId: uid('pol'),
      treasurerMemberId: body.treasurerMemberId,
      perPersonBaseMinor: body.perPersonBaseMinor,
      contributorMemberIds: Array.from(new Set(body.contributorMemberIds.filter(Boolean))),
      note: (body.note ?? '').trim(),
      createdByMemberId: body.createdByMemberId,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };
    squad.poolDeposits = [...(squad.poolDeposits ?? []), deposit];
    squad.config.updatedAt = now;
    saveDb(db);
    return deposit;
  },

  deletePoolDeposit(code: string, depositId: string): void {
    const db = loadDb();
    const squad = db.squads[code.toUpperCase()];
    if (!squad) throw new Error('Squad not found');
    const now = new Date().toISOString();
    squad.poolDeposits = (squad.poolDeposits ?? []).map((d) =>
      d.depositId === depositId ? { ...d, isDeleted: true, updatedAt: now } : d,
    );
    squad.config.updatedAt = now;
    saveDb(db);
  },
};
