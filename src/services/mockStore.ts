import { computePairwiseTransfers, computeSimplifiedTransfers } from '@shared/settlement';
import type {
  AuthMode,
  AvailabilityRecord,
  DateMode,
  Expense,
  FxRateResponse,
  Member,
  PartyState,
  PartyStatus,
  PartySummary,
  PublicConfig,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementStatus,
} from '@shared/types';
import { SUPPORTED_CURRENCIES } from '@shared/currencies';
import { extractSpreadsheetId } from '@shared/spreadsheetId';
import type { DriveSpreadsheetFile, HostAuthSession } from './googleDrive';

const MOCK_DB_KEY = 'lets_party_mock_db_v2';

interface MockDb {
  parties: Record<string, PartyState>;
  passcodes: Record<string, string>;
  receipts: Record<string, { mimeType: string; dataUrl: string }>;
  authKeys: Record<string, Record<string, string>>; // partyCode -> memberId -> authKey
  archivedParties?: Record<string, PartyState>; // spreadsheetId -> PartyState
  archivedReceipts?: Record<string, Record<string, { mimeType: string; dataUrl: string }>>; // spreadsheetId -> receiptId -> data
  archivedAuthKeys?: Record<string, Record<string, string>>; // spreadsheetId -> memberId -> authKey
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
  const tokyo: PartyState = {
    spreadsheetId: 'mock_sheet_tokyo26',
    hasPasscode: false,
    hostName: 'Alex',
    config: {
      partyCode: 'TOKYO26',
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
  };

  // Seed 2: Classic A=$30, B=$9, C=$0 party for testing Simplified vs. Pairwise settlement
  const bbq: PartyState = {
    spreadsheetId: 'mock_sheet_bbq999',
    hasPasscode: false,
    hostName: 'A',
    config: {
      partyCode: 'BBQ999',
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
  };

  // Seed 3: Historical deleted/archived spreadsheet in Host's Drive for testing import
  const osaka: PartyState = {
    spreadsheetId: 'mock_sheet_osaka25',
    hasPasscode: false,
    hostName: 'Alex (Demo Host)',
    config: {
      partyCode: 'OSAKA25',
      title: 'Osaka Food Tour',
      description: 'Dotonbori takoyaki & Kuromon Market brunch',
      hostSub: 'demo_host_sub',
      hostMemberId: 'mem_osaka_alex',
      status: 'settled',
      dateMode: 'confirmed',
      candidateStartDate: '',
      candidateEndDate: '',
      targetDurationDays: 0,
      confirmedStartDate: '2026-10-10',
      confirmedEndDate: '2026-10-13',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: '2026-10-01T10:00:00.000Z',
      updatedAt: '2026-10-15T12:00:00.000Z',
    },
    members: [
      { memberId: 'mem_osaka_alex', displayName: 'Alex (Demo Host)', isHost: true, avatarColor: '#C2412B', joinedAt: '2026-10-01T10:00:00.000Z', isActive: true, authMode: 'google' },
      { memberId: 'mem_osaka_eva', displayName: 'Eva', isHost: false, avatarColor: '#27796A', joinedAt: '2026-10-01T10:05:00.000Z', isActive: true, authMode: 'guest' },
    ],
    availability: [],
    expenses: [
      {
        expenseId: 'exp_osaka1',
        item: 'Kuromon Seafood Lunch',
        paidByMemberId: 'mem_osaka_alex',
        originalAmount: '9600',
        currency: 'JPY',
        fxRate: '0.051',
        baseAmountMinor: 48960,
        splitMemberIds: ['mem_osaka_alex', 'mem_osaka_eva'],
        receiptId: '',
        note: 'Shared sashimi platter',
        createdByMemberId: 'mem_osaka_alex',
        createdAt: '2026-10-11T05:00:00.000Z',
        updatedAt: '2026-10-11T05:00:00.000Z',
        isDeleted: false,
      },
    ],
    settlements: [
      {
        settlementId: 'stl_osaka1',
        fromMemberId: 'mem_osaka_eva',
        toMemberId: 'mem_osaka_alex',
        amountMinor: 24480,
        mode: 'simplified',
        status: 'confirmed',
        markedByMemberId: 'mem_osaka_alex',
        markedAt: '2026-10-14T08:00:00.000Z',
        note: '',
      },
    ],
  };

  return {
    parties: {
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
    archivedParties: {
      mock_sheet_osaka25: osaka,
    },
    archivedReceipts: {},
    archivedAuthKeys: {
      mock_sheet_osaka25: {
        mem_osaka_alex: 'google:demo_host_sub',
        mem_osaka_eva: 'guest:seed_osaka_eva',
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
    return JSON.parse(raw) as MockDb;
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

function sanitizeMockPartyState(
  party: PartyState,
  callerAuthKey?: string | null,
  currentMemberId?: string | null,
): PartyState {
  const isHost = Boolean(
    callerAuthKey &&
      party.config.hostSub &&
      callerAuthKey === `google:${party.config.hostSub}`,
  );
  return {
    ...party,
    isHost,
    spreadsheetId: isHost ? party.spreadsheetId : '',
    ...(currentMemberId !== undefined ? { currentMemberId } : {}),
    config: {
      ...party.config,
      hostSub: isHost ? party.config.hostSub : '',
    },
  };
}

export const mockStore = {
  getConfig(): PublicConfig {
    return {
      googleClientId: '',
      serviceAccountEmail: 'mock-sa@lets-party.local',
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

  getMyParties(host: HostAuthSession): PartySummary[] {
    const db = loadDb();
    return Object.values(db.parties)
      .filter((p) => p.config.hostSub === host.sub)
      .map((p) => ({
        partyCode: p.config.partyCode,
        spreadsheetId: p.spreadsheetId,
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

  getSeedPartySummaries(): PartySummary[] {
    const db = loadDb();
    return Object.values(db.parties).map((p) => ({
      partyCode: p.config.partyCode,
      spreadsheetId: p.spreadsheetId,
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

  createParty(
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
  ): { partyCode: string; state: PartyState } {
    const db = loadDb();
    const partyCode = Math.random().toString(36).slice(2, 8).toUpperCase();
    const now = new Date().toISOString();
    const hostMemberId = uid('mem');
    const status: PartyStatus = input.dateMode === 'confirmed' ? 'active' : 'planning';

    const state: PartyState = {
      spreadsheetId: `mock_sheet_${partyCode}`,
      hasPasscode: Boolean(input.passcode?.trim()),
      hostName: host.name,
      config: {
        partyCode,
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
    };

    db.parties[partyCode] = state;
    db.authKeys[partyCode] = { [hostMemberId]: `google:${host.sub}` };
    if (input.passcode?.trim()) {
      db.passcodes[partyCode] = input.passcode.trim();
    }
    saveDb(db);
    return {
      partyCode,
      state: sanitizeMockPartyState(state, `google:${host.sub}`, hostMemberId),
    };
  },

  getParty(code: string, passcode?: string, callerAuthKey?: string): PartyState {
    const db = loadDb();
    const key = code.toUpperCase();
    const party = db.parties[key];
    if (!party) {
      throw Object.assign(new Error('Party not found'), { status: 404 });
    }
    if (party.hasPasscode && db.passcodes[key] && db.passcodes[key] !== (passcode ?? '').trim()) {
      throw Object.assign(new Error('Passcode required'), {
        status: 401,
        challenge: {
          requiresPasscode: true,
          title: party.config.title,
          hostName: party.hostName,
          partyCode: party.config.partyCode,
        },
      });
    }
    const partyAuthMap = db.authKeys?.[key] ?? {};
    let currentMemberId: string | null = null;
    if (callerAuthKey) {
      const matched = party.members.find(
        (m) => m.isActive && partyAuthMap[m.memberId] === callerAuthKey,
      );
      if (matched) currentMemberId = matched.memberId;
    }
    return sanitizeMockPartyState(party, callerAuthKey, currentMemberId);
  },

  patchParty(
    code: string,
    patch: {
      title?: string;
      description?: string;
      status?: PartyStatus;
      confirmedStartDate?: string;
      confirmedEndDate?: string;
      settlementMode?: SettlementMode;
      passcode?: string | null;
    },
  ): PartyState {
    const db = loadDb();
    const key = code.toUpperCase();
    const party = db.parties[key];
    if (!party) throw new Error('Party not found');

    const now = new Date().toISOString();
    party.config = {
      ...party.config,
      title: patch.title !== undefined ? patch.title.trim() || party.config.title : party.config.title,
      description: patch.description !== undefined ? patch.description.trim() : party.config.description,
      status: patch.status ?? party.config.status,
      confirmedStartDate: patch.confirmedStartDate ?? party.config.confirmedStartDate,
      confirmedEndDate: patch.confirmedEndDate ?? party.config.confirmedEndDate,
      settlementMode: patch.settlementMode ?? party.config.settlementMode,
      updatedAt: now,
    };

    if (patch.passcode === null || patch.passcode === '') {
      delete db.passcodes[key];
      party.hasPasscode = false;
    } else if (typeof patch.passcode === 'string' && patch.passcode.trim()) {
      db.passcodes[key] = patch.passcode.trim();
      party.hasPasscode = true;
    }

    saveDb(db);
    return sanitizeMockPartyState(party, `google:${party.config.hostSub}`);
  },

  deleteParty(code: string, host: HostAuthSession): void {
    const db = loadDb();
    const key = code.toUpperCase();
    const party = db.parties[key];
    if (!party) {
      throw Object.assign(new Error('Party not found'), { status: 404 });
    }
    if (party.config.hostSub !== host.sub) {
      throw Object.assign(new Error('Only the party Host can delete this party'), { status: 403 });
    }

    db.archivedParties = db.archivedParties ?? {};
    db.archivedReceipts = db.archivedReceipts ?? {};
    db.archivedAuthKeys = db.archivedAuthKeys ?? {};

    const snapshotReceipts: Record<string, { mimeType: string; dataUrl: string }> = {};
    for (const exp of party.expenses) {
      if (exp.receiptId) {
        if (db.receipts[exp.receiptId]) {
          snapshotReceipts[exp.receiptId] = db.receipts[exp.receiptId];
        }
        delete db.receipts[exp.receiptId];
      }
    }

    db.archivedParties[party.spreadsheetId] = {
      ...party,
      hasPasscode: false,
      config: { ...party.config },
    };
    db.archivedReceipts[party.spreadsheetId] = snapshotReceipts;
    if (db.authKeys?.[key]) {
      db.archivedAuthKeys[party.spreadsheetId] = { ...db.authKeys[key] };
    }

    delete db.parties[key];
    delete db.passcodes[key];
    if (db.authKeys) {
      delete db.authKeys[key];
    }
    saveDb(db);
  },

  listHostDriveSpreadsheets(host: HostAuthSession): DriveSpreadsheetFile[] {
    const db = loadDb();
    const byId = new Map<string, PartyState>();
    for (const p of Object.values(db.archivedParties ?? {})) {
      if (p.config.hostSub === host.sub) byId.set(p.spreadsheetId, p);
    }
    for (const p of Object.values(db.parties)) {
      if (p.config.hostSub === host.sub) byId.set(p.spreadsheetId, p);
    }
    return Array.from(byId.values())
      .map((p) => ({
        id: p.spreadsheetId,
        name: `gaap3 — ${p.config.title}`,
        createdTime: p.config.createdAt,
        modifiedTime: p.config.updatedAt,
      }))
      .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''));
  },

  importParty(
    host: HostAuthSession,
    spreadsheetIdOrUrl: string,
    passcode?: string,
  ): { partyCode: string; state: PartyState; codeChanged: boolean } {
    const db = loadDb();
    const spreadsheetId = extractSpreadsheetId(spreadsheetIdOrUrl);
    if (!spreadsheetId) {
      throw Object.assign(new Error('Invalid Google Spreadsheet URL or ID'), { status: 400 });
    }

    const activeDup = Object.values(db.parties).find((p) => p.spreadsheetId === spreadsheetId);
    if (activeDup) {
      if (activeDup.config.hostSub === host.sub) {
        throw Object.assign(new Error('This spreadsheet is already imported'), {
          status: 409,
          partyCode: activeDup.config.partyCode,
        });
      }
      throw Object.assign(new Error('Only the original party Host can import this spreadsheet'), {
        status: 403,
      });
    }

    const archived = db.archivedParties?.[spreadsheetId];
    if (!archived) {
      throw Object.assign(new Error('Spreadsheet not found in Google Drive'), { status: 404 });
    }
    if (archived.config.hostSub !== host.sub) {
      throw Object.assign(new Error('Only the original party Host can import this spreadsheet'), {
        status: 403,
      });
    }

    const rawCode = archived.config.partyCode.trim().toUpperCase();
    let partyCode = rawCode;
    let codeChanged = false;
    if (!/^[A-Z0-9]{4,16}$/.test(rawCode) || db.parties[rawCode]) {
      do {
        partyCode = Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, 'X').slice(0, 8);
      } while (db.parties[partyCode]);
      codeChanged = true;
    }

    const now = new Date().toISOString();
    const trimmedPasscode = passcode?.trim() ?? '';
    const restored: PartyState = {
      ...archived,
      hasPasscode: Boolean(trimmedPasscode),
      config: {
        ...archived.config,
        partyCode,
        updatedAt: now,
      },
    };

    db.parties[partyCode] = restored;
    db.authKeys = db.authKeys ?? {};
    db.authKeys[partyCode] = { ...(db.archivedAuthKeys?.[spreadsheetId] ?? {}) };
    for (const [rid, rval] of Object.entries(db.archivedReceipts?.[spreadsheetId] ?? {})) {
      db.receipts[rid] = rval;
    }
    if (trimmedPasscode) {
      db.passcodes[partyCode] = trimmedPasscode;
    } else {
      delete db.passcodes[partyCode];
    }

    if (db.archivedParties) delete db.archivedParties[spreadsheetId];
    if (db.archivedReceipts) delete db.archivedReceipts[spreadsheetId];
    if (db.archivedAuthKeys) delete db.archivedAuthKeys[spreadsheetId];

    saveDb(db);
    return {
      partyCode,
      state: sanitizeMockPartyState(
        restored,
        `google:${host.sub}`,
        restored.config.hostMemberId,
      ),
      codeChanged,
    };
  },

  addMember(code: string, displayName: string, authMode: AuthMode, authKey: string): Member {
    const db = loadDb();
    const key = code.toUpperCase();
    const party = db.parties[key];
    if (!party) throw new Error('Party not found');
    db.authKeys = db.authKeys ?? {};
    db.authKeys[key] = db.authKeys[key] ?? {};

    const existing = party.members.find(
      (m) => m.isActive && db.authKeys[key][m.memberId] === authKey,
    );
    if (existing) return existing;

    const baseName = displayName.trim();
    const taken = new Set(
      party.members.filter((m) => m.isActive).map((m) => m.displayName.trim().toLowerCase()),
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
      avatarColor: AVATARS[party.members.length % AVATARS.length],
      joinedAt: now,
      isActive: true,
      authMode,
    };
    party.members.push(member);
    db.authKeys[key][member.memberId] = authKey;
    party.config.updatedAt = now;
    saveDb(db);
    return member;
  },

  removeMember(code: string, memberId: string): void {
    const db = loadDb();
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    party.members = party.members.map((m) =>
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
    const party = db.parties[key];
    if (!party) throw new Error('Party not found');
    const ownerKey = db.authKeys?.[key]?.[memberId];
    if (ownerKey && callerAuthKey && ownerKey !== callerAuthKey && callerAuthKey !== `google:${party.config.hostSub}`) {
      throw new Error('You can only edit your own availability');
    }
    const cleanDates = Array.from(new Set(dates)).sort();
    const now = new Date().toISOString();
    const rec: AvailabilityRecord = {
      memberId,
      dates: cleanDates,
      updatedAt: now,
    };
    const idx = party.availability.findIndex((a) => a.memberId === memberId);
    if (idx >= 0) party.availability[idx] = rec;
    else party.availability.push(rec);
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
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    if (party.config.status === 'settling' || party.config.status === 'settled') {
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
    party.expenses.push(exp);
    saveDb(db);
    return exp;
  },

  updateExpense(code: string, expenseId: string, patch: Partial<Expense>): Expense {
    const db = loadDb();
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    const idx = party.expenses.findIndex((e) => e.expenseId === expenseId);
    if (idx < 0) throw new Error('Expense not found');
    party.expenses[idx] = {
      ...party.expenses[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    saveDb(db);
    return party.expenses[idx];
  },

  deleteExpense(code: string, expenseId: string): void {
    const db = loadDb();
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    party.expenses = party.expenses.map((e) =>
      e.expenseId === expenseId ? { ...e, isDeleted: true, updatedAt: new Date().toISOString() } : e,
    );
    saveDb(db);
  },

  getReceiptDataUrl(receiptId: string): string {
    const db = loadDb();
    return db.receipts[receiptId]?.dataUrl ?? '';
  },

  finalizeSettlements(code: string, mode: SettlementMode): PartyState {
    const db = loadDb();
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    const transfers =
      mode === 'pairwise'
        ? computePairwiseTransfers(party.members, party.expenses)
        : computeSimplifiedTransfers(party.members, party.expenses);
    party.settlements = transfers.map((t) => ({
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
    party.config.settlementMode = mode;
    party.config.status = party.settlements.length === 0 ? 'settled' : 'settling';
    party.config.updatedAt = new Date().toISOString();
    saveDb(db);
    return sanitizeMockPartyState(party, `google:${party.config.hostSub}`);
  },

  updateSettlementStatus(
    code: string,
    settlementId: string,
    status: SettlementStatus,
    markedByMemberId: string,
    callerAuthKey?: string,
  ): PartyState {
    const db = loadDb();
    const party = db.parties[code.toUpperCase()];
    if (!party) throw new Error('Party not found');
    const now = new Date().toISOString();
    party.settlements = party.settlements.map((s) =>
      s.settlementId === settlementId ? { ...s, status, markedByMemberId, markedAt: now } : s,
    );
    const allConfirmed =
      party.settlements.length > 0 && party.settlements.every((s) => s.status === 'confirmed');
    party.config.status = allConfirmed ? 'settled' : 'settling';
    party.config.updatedAt = now;
    saveDb(db);
    return sanitizeMockPartyState(party, callerAuthKey);
  },
};
