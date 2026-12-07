import {
  base64ToBytes,
  buildAad,
  decryptBytes,
  decryptJson,
  derivePasscodeKeys,
  encryptBytes,
  encryptJson,
  generateClientId,
  generateClientSquadCode,
  generateSquadKey,
  generatePasscodeSalt,
  importSquadKey,
  unwrapSquadKey,
  wrapSquadKey,
} from '@shared/e2ee';
import { computePairwiseTransfers, computeSimplifiedTransfers } from '@shared/settlement';
import type {
  AvailabilityRecord,
  BringItem,
  BringItemStatus,
  DateMode,
  EncryptedBringItemWire,
  EncryptedExpenseWire,
  EncryptedMemberWire,
  EncryptedSquadEnvelope,
  EncryptedSquadSummaryRow,
  EncryptedPoolDepositWire,
  EncryptedReceiptResponse,
  Expense,
  FxRateResponse,
  Member,
  SquadConfig,
  SquadState,
  SquadStatus,
  SquadSummary,
  PoolDeposit,
  PublicConfig,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementRecord,
  SettlementStatus,
} from '@shared/types';
import type { HostAuthSession } from './googleDrive';
import {
  clearSquadSecrets,
  getSavedSquadKey,
  getSavedPasscodeVerifier,
  saveSquadKey,
  savePasscodeVerifier,
} from './keyStore';
import { createDemoHostSession, mockStore } from './mockStore';

export const IS_MOCK_MODE = import.meta.env.VITE_MOCK_MODE === 'true';

const HOST_SESSION_KEY = 'gaap3_host_session';
const RECENT_SQUADS_KEY = 'gaap3_recent_squads';
const GUEST_TOKEN_KEY = 'gaap3_guest_token';

const AVATAR_PALETTE = [
  '#FF6B4A',
  '#F59E0B',
  '#10B981',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#14B8A6',
  '#EF4444',
];

export interface RecentSquadItem {
  squadCode: string;
  title: string;
  hostName: string;
  visitedAt: string;
}

export class MissingKeyError extends Error {
  code = 'MISSING_E2EE_KEY';
  constructor(message = 'Missing squad encryption key') {
    super(message);
  }
}

type DecryptedConfigPayload = SquadConfig & {
  hostName?: string;
  hostEmail?: string;
};

interface DecryptedMemberProfile {
  displayName: string;
  avatarColor: string;
}

interface DecryptedExpensePayload {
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

interface DecryptedSettlementPayload {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  mode: SettlementMode;
  markedByMemberId: string;
  markedAt: string;
  note: string;
}

interface DecryptedBringItemPayload {
  name: string;
  quantity: string;
  note: string;
  claimedByMemberId: string | null;
  createdByMemberId: string;
}

interface DecryptedPoolDepositPayload {
  treasurerMemberId: string;
  perPersonBaseMinor: number;
  contributorMemberIds: string[];
  note: string;
  createdByMemberId: string;
}

const decryptedStateCache = new Map<string, SquadState>();
const decryptedHostEmailCache = new Map<string, string>();

export function getSavedHostSession(): HostAuthSession | null {
  const raw = localStorage.getItem(HOST_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as HostAuthSession;
    if (parsed.expiresAtMs && parsed.expiresAtMs < Date.now()) {
      localStorage.removeItem(HOST_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveHostSession(session: HostAuthSession | null): void {
  if (!session) localStorage.removeItem(HOST_SESSION_KEY);
  else localStorage.setItem(HOST_SESSION_KEY, JSON.stringify(session));
}

export function getRecentSquads(): RecentSquadItem[] {
  const raw = localStorage.getItem(RECENT_SQUADS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentSquadItem =>
        Boolean(item) && typeof item === 'object' && typeof item.squadCode === 'string',
    );
  } catch {
    return [];
  }
}

export function recordRecentSquad(item: RecentSquadItem): void {
  const existing = getRecentSquads().filter((p) => p.squadCode !== item.squadCode);
  const next = [item, ...existing].slice(0, 10);
  localStorage.setItem(RECENT_SQUADS_KEY, JSON.stringify(next));
}

export function removeRecentSquad(squadCode: string): void {
  const normalized = squadCode.trim().toUpperCase();
  const next = getRecentSquads().filter((p) => p.squadCode.toUpperCase() !== normalized);
  localStorage.setItem(RECENT_SQUADS_KEY, JSON.stringify(next));
}

export function getOrCreateGuestToken(): string {
  const existing = localStorage.getItem(GUEST_TOKEN_KEY);
  if (existing && existing.length >= 12) return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  localStorage.setItem(GUEST_TOKEN_KEY, token);
  return token;
}

function buildIdentityHeaders(
  authSession?: HostAuthSession | null,
  passcodeHeader?: string,
  withJson = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (withJson) headers['Content-Type'] = 'application/json';
  if (passcodeHeader) headers['X-Squad-Passcode'] = passcodeHeader;
  if (authSession?.idToken) {
    headers.Authorization = `Bearer ${authSession.idToken}`;
  } else {
    headers['X-Guest-Token'] = getOrCreateGuestToken();
  }
  return headers;
}

function resolveClientAuthKey(authSession?: HostAuthSession | null): string {
  if (authSession?.sub) return `google:${authSession.sub}`;
  return `guest:${getOrCreateGuestToken()}`;
}

export function getSavedPasscode(squadCode: string): string {
  return localStorage.getItem(`gaap3_passcode_${squadCode.toUpperCase()}`) ?? '';
}

export function savePasscode(squadCode: string, passcode: string): void {
  const key = `gaap3_passcode_${squadCode.toUpperCase()}`;
  if (!passcode) localStorage.removeItem(key);
  else localStorage.setItem(key, passcode);
}

function resolvePasscodeHeader(code: string, fallbackPasscode?: string): string {
  return getSavedPasscodeVerifier(code) || fallbackPasscode || '';
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(String(data.error ?? `Request failed (${res.status})`)) as Error & {
      status?: number;
      code?: string;
      challenge?: unknown;
    };
    err.status = res.status;
    if (typeof data.code === 'string') err.code = data.code;
    if (data.requiresPasscode) err.challenge = data;
    throw err;
  }
  return data as T;
}

async function decryptMemberWire(
  squadCode: string,
  squadKey: CryptoKey,
  m: EncryptedMemberWire,
): Promise<Member> {
  const profile = await decryptJson<DecryptedMemberProfile>(
    squadKey,
    { payload: m.profilePayload, iv: m.profileIv },
    buildAad(squadCode, 'member', m.memberId),
  );
  return {
    memberId: m.memberId,
    displayName: profile.displayName ?? '',
    isHost: m.isHost,
    avatarColor: profile.avatarColor || '#C2412B',
    joinedAt: m.joinedAt,
    isActive: m.isActive,
    authMode: m.authMode,
  };
}

async function decryptExpenseWire(
  squadCode: string,
  squadKey: CryptoKey,
  e: EncryptedExpenseWire,
  fallbackCurrency: string,
): Promise<Expense> {
  const payload = await decryptJson<DecryptedExpensePayload>(
    squadKey,
    { payload: e.expensePayload, iv: e.expenseIv },
    buildAad(squadCode, 'expense', e.expenseId),
  );
  return {
    expenseId: e.expenseId,
    item: payload.item ?? '',
    paidByMemberId: payload.paidByMemberId ?? '',
    originalAmount: payload.originalAmount ?? '0',
    currency: payload.currency || fallbackCurrency,
    fxRate: payload.fxRate || '1',
    baseAmountMinor: Number(payload.baseAmountMinor ?? 0) || 0,
    splitMemberIds: Array.isArray(payload.splitMemberIds) ? payload.splitMemberIds : [],
    receiptId: e.receiptId,
    note: payload.note ?? '',
    createdByMemberId: payload.createdByMemberId ?? '',
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    isDeleted: e.isDeleted,
  };
}

async function decryptEnvelope(
  envelope: EncryptedSquadEnvelope,
  squadKey: CryptoKey,
): Promise<SquadState> {
  const code = envelope.squadCode.toUpperCase();
  const rawCfg = await decryptJson<DecryptedConfigPayload>(
    squadKey,
    { payload: envelope.configPayload, iv: envelope.configIv },
    buildAad(code, 'config'),
  );

  const config: SquadConfig = {
    squadCode: code,
    title: rawCfg.title ?? '',
    description: rawCfg.description ?? '',
    hostSub: envelope.isHost ? rawCfg.hostSub ?? '' : '',
    hostMemberId: rawCfg.hostMemberId ?? '',
    status: envelope.status,
    dateMode: rawCfg.dateMode ?? 'single',
    candidateStartDate: rawCfg.candidateStartDate ?? '',
    candidateEndDate: rawCfg.candidateEndDate ?? '',
    targetDurationDays: Number(rawCfg.targetDurationDays ?? 0) || 0,
    confirmedStartDate: rawCfg.confirmedStartDate ?? '',
    confirmedEndDate: rawCfg.confirmedEndDate ?? '',
    baseCurrency: rawCfg.baseCurrency || 'HKD',
    settlementMode: rawCfg.settlementMode ?? 'simplified',
    createdAt: rawCfg.createdAt || envelope.createdAt,
    updatedAt: envelope.updatedAt || rawCfg.updatedAt || envelope.createdAt,
  };

  const [members, availability, expenses, settlements, bringItems, poolDeposits] = await Promise.all([
    Promise.all(envelope.members.map((m) => decryptMemberWire(code, squadKey, m))),
    Promise.all(
      envelope.availability.map(async (a): Promise<AvailabilityRecord> => {
        const dates = await decryptJson<string[]>(
          squadKey,
          { payload: a.datesPayload, iv: a.datesIv },
          buildAad(code, 'availability', a.memberId),
        );
        return {
          memberId: a.memberId,
          dates: Array.isArray(dates) ? dates : [],
          updatedAt: a.updatedAt,
        };
      }),
    ),
    Promise.all(
      envelope.expenses.map((e) => decryptExpenseWire(code, squadKey, e, config.baseCurrency)),
    ),
    Promise.all(
      envelope.settlements.map(async (s): Promise<SettlementRecord> => {
        const payload = await decryptJson<DecryptedSettlementPayload>(
          squadKey,
          { payload: s.settlementPayload, iv: s.settlementIv },
          buildAad(code, 'settlement', s.settlementId),
        );
        return {
          settlementId: s.settlementId,
          fromMemberId: payload.fromMemberId ?? '',
          toMemberId: payload.toMemberId ?? '',
          amountMinor: Number(payload.amountMinor ?? 0) || 0,
          mode: payload.mode === 'pairwise' ? 'pairwise' : 'simplified',
          status: s.status,
          markedByMemberId: payload.markedByMemberId ?? '',
          markedAt: payload.markedAt ?? '',
          note: payload.note ?? '',
        };
      }),
    ),
    Promise.all(
      (envelope.bringItems ?? []).map(async (b): Promise<BringItem> => {
        const payload = await decryptJson<DecryptedBringItemPayload>(
          squadKey,
          { payload: b.itemPayload, iv: b.itemIv },
          buildAad(code, 'bring', b.itemId),
        );
        return {
          itemId: b.itemId,
          name: payload.name ?? '',
          quantity: payload.quantity ?? '',
          note: payload.note ?? '',
          status: b.status ?? 'unclaimed',
          claimedByMemberId: payload.claimedByMemberId ?? null,
          createdByMemberId: payload.createdByMemberId ?? '',
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
        };
      }),
    ),
    Promise.all(
      (envelope.poolDeposits ?? []).map(async (d): Promise<PoolDeposit> => {
        const payload = await decryptJson<DecryptedPoolDepositPayload>(
          squadKey,
          { payload: d.depositPayload, iv: d.depositIv },
          buildAad(code, 'pool', d.depositId),
        );
        return {
          depositId: d.depositId,
          treasurerMemberId: payload.treasurerMemberId ?? '',
          perPersonBaseMinor: Number(payload.perPersonBaseMinor ?? 0) || 0,
          contributorMemberIds: Array.isArray(payload.contributorMemberIds)
            ? payload.contributorMemberIds
            : [],
          note: payload.note ?? '',
          createdByMemberId: payload.createdByMemberId ?? '',
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          isDeleted: d.isDeleted,
        };
      }),
    ),
  ]);

  const state: SquadState = {
    isHost: envelope.isHost,
    hasPasscode: envelope.hasPasscode,
    hostName: rawCfg.hostName ?? '',
    currentMemberId: envelope.currentMemberId,
    config,
    members,
    availability,
    expenses,
    settlements,
    bringItems,
    poolDeposits,
  };

  decryptedStateCache.set(code, state);
  if (rawCfg.hostEmail) {
    decryptedHostEmailCache.set(code, rawCfg.hostEmail);
  }
  return state;
}

async function requireSquadCryptoKey(code: string): Promise<CryptoKey> {
  const raw = getSavedSquadKey(code);
  if (!raw) {
    throw new MissingKeyError();
  }
  return importSquadKey(raw);
}

async function ensureCachedSquadState(
  code: string,
  passcode?: string,
  authSession?: HostAuthSession | null,
): Promise<SquadState> {
  const normalized = code.trim().toUpperCase();
  const cached = decryptedStateCache.get(normalized);
  if (cached) return cached;
  return apiClient.getSquad(normalized, passcode, authSession);
}

function disambiguateName(baseName: string, existingActiveNames: string[]): string {
  const taken = new Set(existingActiveNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(baseName.toLowerCase())) return baseName;
  let suffix = 2;
  while (taken.has(`${baseName} (${suffix})`.toLowerCase())) {
    suffix++;
  }
  return `${baseName} (${suffix})`;
}

export const apiClient = {
  async getConfig(): Promise<PublicConfig> {
    if (IS_MOCK_MODE) return mockStore.getConfig();
    return apiFetch<PublicConfig>('/api/config');
  },

  async getFx(from: string, to: string): Promise<FxRateResponse> {
    if (IS_MOCK_MODE) return mockStore.getFx(from, to);
    return apiFetch<FxRateResponse>(
      `/api/fx?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
  },

  async getMySquads(host: HostAuthSession): Promise<SquadSummary[]> {
    if (IS_MOCK_MODE) return mockStore.getMySquads(host);
    const data = await apiFetch<{ squads: (EncryptedSquadSummaryRow | SquadSummary)[] }>(
      '/api/my-squads',
      {
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );

    return Promise.all(
      data.squads.map(async (item): Promise<SquadSummary> => {
        if (!('encryptionVersion' in item)) {
          return item;
        }
        const rawKey = getSavedSquadKey(item.squadCode);
        if (rawKey) {
          try {
            const key = await importSquadKey(rawKey);
            const cfg = await decryptJson<DecryptedConfigPayload>(
              key,
              { payload: item.configPayload, iv: item.configIv },
              buildAad(item.squadCode, 'config'),
            );
            return {
              squadCode: item.squadCode,
              title: cfg.title || item.squadCode,
              hostSub: item.hostSub,
              hostName: cfg.hostName ?? host.name,
              hostEmail: cfg.hostEmail ?? host.email,
              status: item.status,
              dateMode: cfg.dateMode ?? 'single',
              baseCurrency: cfg.baseCurrency || 'HKD',
              hasPasscode: item.hasPasscode,
              memberCount: item.memberCount,
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              isLockedKey: false,
            };
          } catch {
            // Fall through to locked placeholder when local key does not match
          }
        }
        return {
          squadCode: item.squadCode,
          title: '',
          hostSub: item.hostSub,
          hostName: '',
          hostEmail: '',
          status: item.status,
          dateMode: 'single',
          baseCurrency: '',
          hasPasscode: item.hasPasscode,
          memberCount: item.memberCount,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          isLockedKey: true,
        };
      }),
    );
  },

  async createSquad(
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
  ): Promise<{ squadCode: string; state: SquadState }> {
    if (IS_MOCK_MODE) {
      return mockStore.createSquad(host, input);
    }

    const { rawBase64Url: squadKeyRaw, key: squadKey } = await generateSquadKey();
    const hostMemberId = generateClientId('mem');
    const now = new Date().toISOString();
    const status: SquadStatus = input.dateMode === 'confirmed' ? 'active' : 'planning';
    const trimmedPasscode = input.passcode?.trim() ?? '';

    for (let attempt = 0; attempt < 3; attempt++) {
      const squadCode = generateClientSquadCode(8);
      const configPayloadObj: DecryptedConfigPayload = {
        squadCode,
        title: input.title.trim(),
        description: (input.description ?? '').trim(),
        hostSub: host.sub,
        hostMemberId,
        status,
        dateMode: input.dateMode,
        candidateStartDate: input.dateMode === 'confirmed' ? '' : (input.candidateStartDate ?? ''),
        candidateEndDate: input.dateMode === 'confirmed' ? '' : (input.candidateEndDate ?? ''),
        targetDurationDays:
          input.dateMode === 'range' ? Number(input.targetDurationDays ?? 0) || 0 : 0,
        confirmedStartDate: input.dateMode === 'confirmed' ? (input.confirmedStartDate ?? '') : '',
        confirmedEndDate:
          input.dateMode === 'confirmed'
            ? input.confirmedEndDate || input.confirmedStartDate || ''
            : '',
        baseCurrency: input.baseCurrency.toUpperCase(),
        settlementMode: 'simplified',
        createdAt: now,
        updatedAt: now,
        hostName: host.name || 'Host',
        hostEmail: host.email,
      };

      const hostProfileObj: DecryptedMemberProfile = {
        displayName: host.name || 'Host',
        avatarColor: AVATAR_PALETTE[0],
      };

      const [encConfig, encHostProfile] = await Promise.all([
        encryptJson(squadKey, configPayloadObj, buildAad(squadCode, 'config')),
        encryptJson(squadKey, hostProfileObj, buildAad(squadCode, 'member', hostMemberId)),
      ]);

      let passcodeVerifier = '';
      let passcodeSalt = '';
      let wrappedSquadKey = '';
      if (trimmedPasscode) {
        passcodeSalt = generatePasscodeSalt();
        const derived = await derivePasscodeKeys(trimmedPasscode, passcodeSalt, squadCode);
        passcodeVerifier = derived.authVerifier;
        wrappedSquadKey = await wrapSquadKey(squadKeyRaw, derived.wrapKey, squadCode);
      }

      try {
        const res = await apiFetch<{
          squadCode: string;
          encrypted: EncryptedSquadEnvelope;
        }>('/api/squads', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${host.idToken}`,
          },
          body: JSON.stringify({
            encryptionVersion: 1,
            squadCode,
            hostMemberId,
            status,
            configPayload: encConfig.payload,
            configIv: encConfig.iv,
            hostProfilePayload: encHostProfile.payload,
            hostProfileIv: encHostProfile.iv,
            ...(passcodeVerifier
              ? { passcodeVerifier, passcodeSalt, wrappedSquadKey }
              : {}),
          }),
        });

        saveSquadKey(squadCode, squadKeyRaw);
        if (passcodeVerifier) {
          savePasscodeVerifier(squadCode, passcodeVerifier);
        }
        const state = await decryptEnvelope(res.encrypted, squadKey);
        return { squadCode: res.squadCode, state };
      } catch (err) {
        const e = err as Error & { status?: number; code?: string };
        if (e.status === 409 && e.code === 'SQUAD_CODE_TAKEN' && attempt < 2) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('Failed to allocate unique squad code');
  },

  async getSquad(
    code: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
    options?: { passcodeSalt?: string },
  ): Promise<SquadState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      return mockStore.getSquad(normalized, passcode, resolveClientAuthKey(authSession));
    }

    let derivedAuthVerifier = '';
    let derivedWrapKey: CryptoKey | null = null;
    const trimmedPasscode = passcode?.trim() ?? '';

    if (trimmedPasscode && options?.passcodeSalt) {
      const derived = await derivePasscodeKeys(trimmedPasscode, options.passcodeSalt, normalized);
      derivedAuthVerifier = derived.authVerifier;
      derivedWrapKey = derived.wrapKey;
    }

    const passcodeHeader =
      derivedAuthVerifier || resolvePasscodeHeader(normalized, trimmedPasscode);
    const headers = buildIdentityHeaders(authSession, passcodeHeader);

    const data = await apiFetch<{
      state?: SquadState;
      encrypted?: EncryptedSquadEnvelope;
    }>(`/api/squads/${encodeURIComponent(normalized)}`, {
      headers,
    });

    if (data.encrypted) {
      let squadKeyRaw = getSavedSquadKey(normalized);
      if (!squadKeyRaw && derivedWrapKey && data.encrypted.wrappedSquadKey) {
        squadKeyRaw = await unwrapSquadKey(
          data.encrypted.wrappedSquadKey,
          derivedWrapKey,
          normalized,
        );
        saveSquadKey(normalized, squadKeyRaw);
      }
      if (!squadKeyRaw) {
        if (derivedAuthVerifier) {
          savePasscodeVerifier(normalized, derivedAuthVerifier);
        }
        throw new MissingKeyError();
      }
      if (derivedAuthVerifier) {
        savePasscodeVerifier(normalized, derivedAuthVerifier);
      }
      const squadKey = await importSquadKey(squadKeyRaw);
      return decryptEnvelope(data.encrypted, squadKey);
    }

    if (!data.state) {
      throw new Error('Invalid squad response');
    }
    return data.state;
  },

  async patchSquad(
    code: string,
    host: HostAuthSession,
    patch: {
      title?: string;
      description?: string;
      status?: SquadStatus;
      confirmedStartDate?: string;
      confirmedEndDate?: string;
      settlementMode?: SettlementMode;
      passcode?: string | null;
    },
  ): Promise<SquadState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.patchSquad(normalized, patch);

    const squadKeyRaw = getSavedSquadKey(normalized);
    if (!squadKeyRaw) throw new MissingKeyError();
    const squadKey = await importSquadKey(squadKeyRaw);
    const current = await ensureCachedSquadState(normalized, undefined, host);
    const now = new Date().toISOString();

    const nextConfig: DecryptedConfigPayload = {
      ...current.config,
      hostSub: host.sub,
      title: patch.title !== undefined ? patch.title.trim() || current.config.title : current.config.title,
      description:
        patch.description !== undefined ? patch.description.trim() : current.config.description,
      status: patch.status ?? current.config.status,
      confirmedStartDate: patch.confirmedStartDate ?? current.config.confirmedStartDate,
      confirmedEndDate: patch.confirmedEndDate ?? current.config.confirmedEndDate,
      settlementMode: patch.settlementMode ?? current.config.settlementMode,
      updatedAt: now,
      hostName: current.hostName || host.name,
      hostEmail: decryptedHostEmailCache.get(normalized) ?? host.email,
    };

    const encConfig = await encryptJson(squadKey, nextConfig, buildAad(normalized, 'config'));
    const bodyPayload: Record<string, unknown> = {
      status: nextConfig.status,
      configPayload: encConfig.payload,
      configIv: encConfig.iv,
    };

    let newVerifierToSave: string | null = null;
    let shouldClearVerifier = false;
    if (patch.passcode === null || patch.passcode === '') {
      bodyPayload.clearPasscode = true;
      shouldClearVerifier = true;
    } else if (typeof patch.passcode === 'string' && patch.passcode.trim()) {
      const salt = generatePasscodeSalt();
      const derived = await derivePasscodeKeys(patch.passcode.trim(), salt, normalized);
      const wrapped = await wrapSquadKey(squadKeyRaw, derived.wrapKey, normalized);
      bodyPayload.passcodeVerifier = derived.authVerifier;
      bodyPayload.passcodeSalt = salt;
      bodyPayload.wrappedSquadKey = wrapped;
      newVerifierToSave = derived.authVerifier;
    }

    const data = await apiFetch<{
      state?: SquadState;
      encrypted?: EncryptedSquadEnvelope;
    }>(`/api/squads/${encodeURIComponent(normalized)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.idToken}`,
      },
      body: JSON.stringify(bodyPayload),
    });

    if (shouldClearVerifier) {
      savePasscodeVerifier(normalized, '');
      savePasscode(normalized, '');
    } else if (newVerifierToSave) {
      savePasscodeVerifier(normalized, newVerifierToSave);
    }

    if (data.encrypted) {
      return decryptEnvelope(data.encrypted, squadKey);
    }
    return data.state!;
  },

  async deleteSquad(code: string, host: HostAuthSession): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deleteSquad(normalized, host);
      removeRecentSquad(normalized);
      savePasscode(normalized, '');
      return;
    }

    await apiFetch<{ deleted: boolean; squadCode: string }>(
      `/api/squads/${encodeURIComponent(normalized)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );

    decryptedStateCache.delete(normalized);
    decryptedHostEmailCache.delete(normalized);
    removeRecentSquad(normalized);
    clearSquadSecrets(normalized);
  },

  async addMember(
    code: string,
    displayName: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<Member> {
    const normalized = code.trim().toUpperCase();
    const authMode = authSession?.sub ? 'google' : 'guest';
    const authKey = resolveClientAuthKey(authSession);
    if (IS_MOCK_MODE) {
      return mockStore.addMember(normalized, displayName, authMode, authKey);
    }

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(normalized, passcode, authSession);
    const activeNames = current.members.filter((m) => m.isActive).map((m) => m.displayName);
    const finalName = disambiguateName(displayName.trim(), activeNames);
    const avatarColor = AVATAR_PALETTE[current.members.length % AVATAR_PALETTE.length];
    const memberId = generateClientId('mem');

    const encProfile = await encryptJson(
      squadKey,
      { displayName: finalName, avatarColor } satisfies DecryptedMemberProfile,
      buildAad(normalized, 'member', memberId),
    );

    const headers = buildIdentityHeaders(
      authSession,
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{
      member?: Member;
      encryptedMember?: EncryptedMemberWire;
    }>(`/api/squads/${encodeURIComponent(normalized)}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        memberId,
        profilePayload: encProfile.payload,
        profileIv: encProfile.iv,
      }),
    });

    if (data.encryptedMember) {
      return decryptMemberWire(normalized, squadKey, data.encryptedMember);
    }
    return data.member!;
  },

  async removeMember(code: string, memberId: string, host: HostAuthSession): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.removeMember(normalized, memberId);
      return;
    }
    await apiFetch(
      `/api/squads/${encodeURIComponent(normalized)}/members/${encodeURIComponent(memberId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );
  },

  async saveAvailability(
    code: string,
    memberId: string,
    dates: string[],
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<AvailabilityRecord> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      return mockStore.saveAvailability(
        normalized,
        memberId,
        dates,
        resolveClientAuthKey(authSession),
      );
    }

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(normalized, passcode, authSession);
    const { candidateStartDate, candidateEndDate } = current.config;
    const hasWindow = Boolean(candidateStartDate && candidateEndDate);
    const cleanDates = Array.from(
      new Set(
        hasWindow
          ? dates.filter((d) => d >= candidateStartDate && d <= candidateEndDate)
          : dates,
      ),
    ).sort();

    const encDates = await encryptJson(
      squadKey,
      cleanDates,
      buildAad(normalized, 'availability', memberId),
    );
    const headers = buildIdentityHeaders(
      authSession,
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{ availability?: AvailabilityRecord; updatedAt?: string }>(
      `/api/squads/${encodeURIComponent(normalized)}/availability/${encodeURIComponent(memberId)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          datesPayload: encDates.payload,
          datesIv: encDates.iv,
        }),
      },
    );

    if (data.availability) return data.availability;
    return {
      memberId,
      dates: cleanDates,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
    };
  },

  async createExpense(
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
    passcode?: string,
  ): Promise<Expense> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.createExpense(normalized, body);

    const squadKey = await requireSquadCryptoKey(normalized);
    const expenseId = generateClientId('exp');
    const receiptId = body.receipt ? generateClientId('rcp') : '';

    const expensePayloadObj: DecryptedExpensePayload = {
      item: body.item.trim(),
      paidByMemberId: body.paidByMemberId,
      originalAmount: body.originalAmount,
      currency: body.currency.toUpperCase(),
      fxRate: body.fxRate,
      baseAmountMinor: body.baseAmountMinor,
      splitMemberIds: Array.from(new Set(body.splitMemberIds)),
      note: (body.note ?? '').trim(),
      createdByMemberId: body.createdByMemberId,
    };

    const encExpense = await encryptJson(
      squadKey,
      expensePayloadObj,
      buildAad(normalized, 'expense', expenseId),
    );

    let encryptedReceipt:
      | { mimeType: 'image/webp' | 'image/jpeg'; byteSize: number; dataBase64: string; dataIv: string }
      | undefined;

    if (body.receipt && receiptId) {
      const plainBytes = base64ToBytes(body.receipt.chunks.join(''));
      const encBytes = await encryptBytes(
        squadKey,
        plainBytes,
        buildAad(normalized, 'receipt', receiptId),
      );
      encryptedReceipt = {
        mimeType: body.receipt.mimeType,
        byteSize: body.receipt.byteSize,
        dataBase64: encBytes.dataBase64,
        dataIv: encBytes.dataIv,
      };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Squad-Passcode'] = pc;

    const data = await apiFetch<{
      expense?: Expense;
      encryptedExpense?: EncryptedExpenseWire;
    }>(`/api/squads/${encodeURIComponent(normalized)}/expenses`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        expenseId,
        receiptId,
        expensePayload: encExpense.payload,
        expenseIv: encExpense.iv,
        ...(encryptedReceipt ? { receipt: encryptedReceipt } : {}),
      }),
    });

    if (data.encryptedExpense) {
      return decryptExpenseWire(
        normalized,
        squadKey,
        data.encryptedExpense,
        expensePayloadObj.currency,
      );
    }
    return data.expense!;
  },

  async updateExpense(
    code: string,
    expenseId: string,
    patch: Partial<Expense>,
    passcode?: string,
  ): Promise<Expense> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.updateExpense(normalized, expenseId, patch);

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(normalized, passcode);
    const existing = current.expenses.find((e) => e.expenseId === expenseId);
    if (!existing) {
      throw new Error('Expense not found');
    }

    const merged: Expense = {
      ...existing,
      ...patch,
      item: patch.item !== undefined ? patch.item.trim() : existing.item,
      note: patch.note !== undefined ? patch.note.trim() : existing.note,
      updatedAt: new Date().toISOString(),
    };

    const payloadObj: DecryptedExpensePayload = {
      item: merged.item,
      paidByMemberId: merged.paidByMemberId,
      originalAmount: merged.originalAmount,
      currency: merged.currency,
      fxRate: merged.fxRate,
      baseAmountMinor: merged.baseAmountMinor,
      splitMemberIds: merged.splitMemberIds,
      note: merged.note,
      createdByMemberId: merged.createdByMemberId,
    };

    const encExpense = await encryptJson(
      squadKey,
      payloadObj,
      buildAad(normalized, 'expense', expenseId),
    );

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Squad-Passcode'] = pc;

    const data = await apiFetch<{ expense?: Expense; updatedAt?: string }>(
      `/api/squads/${encodeURIComponent(normalized)}/expenses/${encodeURIComponent(expenseId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          expensePayload: encExpense.payload,
          expenseIv: encExpense.iv,
        }),
      },
    );

    if (data.expense) return data.expense;
    return {
      ...merged,
      updatedAt: data.updatedAt ?? merged.updatedAt,
    };
  },

  async deleteExpense(code: string, expenseId: string, passcode?: string): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deleteExpense(normalized, expenseId);
      return;
    }
    const headers: Record<string, string> = {};
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Squad-Passcode'] = pc;
    await apiFetch(
      `/api/squads/${encodeURIComponent(normalized)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'DELETE', headers },
    );
  },

  async fetchReceiptUrl(code: string, receiptId: string, passcode?: string): Promise<string> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.getReceiptDataUrl(receiptId);

    const headers: Record<string, string> = {};
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Squad-Passcode'] = pc;

    const res = await fetch(
      `/api/squads/${encodeURIComponent(normalized)}/receipts/${encodeURIComponent(receiptId)}`,
      { headers },
    );
    if (!res.ok) throw new Error('Failed to load receipt image');

    const contentType = res.headers.get('Content-Type') ?? '';
    if (contentType.includes('application/json')) {
      const squadKey = await requireSquadCryptoKey(normalized);
      const encrypted = (await res.json()) as EncryptedReceiptResponse;
      const plainBytes = await decryptBytes(
        squadKey,
        encrypted.dataBase64,
        encrypted.dataIv,
        buildAad(normalized, 'receipt', receiptId),
      );
      const blob = new Blob([plainBytes], { type: encrypted.mimeType });
      return URL.createObjectURL(blob);
    }

    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async finalizeSettlements(
    code: string,
    host: HostAuthSession,
    mode: SettlementMode,
  ): Promise<SquadState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.finalizeSettlements(normalized, mode);

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(normalized, undefined, host);
    const transfers =
      mode === 'pairwise'
        ? computePairwiseTransfers(current.members, current.expenses, current.poolDeposits ?? [])
        : computeSimplifiedTransfers(current.members, current.expenses, current.poolDeposits ?? []);

    const now = new Date().toISOString();
    const nextStatus: SquadStatus = transfers.length === 0 ? 'settled' : 'settling';

    const nextConfig: DecryptedConfigPayload = {
      ...current.config,
      hostSub: host.sub,
      status: nextStatus,
      settlementMode: mode,
      updatedAt: now,
      hostName: current.hostName || host.name,
      hostEmail: decryptedHostEmailCache.get(normalized) ?? host.email,
    };

    const [encConfig, encSettlements] = await Promise.all([
      encryptJson(squadKey, nextConfig, buildAad(normalized, 'config')),
      Promise.all(
        transfers.map(async (t) => {
          const settlementId = generateClientId('stl');
          const payloadObj: DecryptedSettlementPayload = {
            fromMemberId: t.fromMemberId,
            toMemberId: t.toMemberId,
            amountMinor: t.amountMinor,
            mode,
            markedByMemberId: '',
            markedAt: '',
            note: '',
          };
          const enc = await encryptJson(
            squadKey,
            payloadObj,
            buildAad(normalized, 'settlement', settlementId),
          );
          return {
            settlementId,
            status: 'pending' as SettlementStatus,
            settlementPayload: enc.payload,
            settlementIv: enc.iv,
          };
        }),
      ),
    ]);

    const data = await apiFetch<{
      state?: SquadState;
      encrypted?: EncryptedSquadEnvelope;
    }>(`/api/squads/${encodeURIComponent(normalized)}/settlements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.idToken}`,
      },
      body: JSON.stringify({
        mode,
        configPayload: encConfig.payload,
        configIv: encConfig.iv,
        settlements: encSettlements,
      }),
    });

    if (data.encrypted) {
      return decryptEnvelope(data.encrypted, squadKey);
    }
    return data.state!;
  },

  async updateSettlementStatus(
    code: string,
    settlementId: string,
    status: SettlementStatus,
    markedByMemberId: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<SquadState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      return mockStore.updateSettlementStatus(
        normalized,
        settlementId,
        status,
        markedByMemberId,
        resolveClientAuthKey(authSession),
      );
    }

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(normalized, passcode, authSession);
    const existing = current.settlements.find((s) => s.settlementId === settlementId);
    if (!existing) {
      throw new Error('Settlement transfer not found');
    }

    const now = new Date().toISOString();
    const payloadObj: DecryptedSettlementPayload = {
      fromMemberId: existing.fromMemberId,
      toMemberId: existing.toMemberId,
      amountMinor: existing.amountMinor,
      mode: existing.mode,
      markedByMemberId,
      markedAt: now,
      note: existing.note,
    };

    const enc = await encryptJson(
      squadKey,
      payloadObj,
      buildAad(normalized, 'settlement', settlementId),
    );
    const headers = buildIdentityHeaders(
      authSession,
      resolvePasscodeHeader(normalized, passcode),
      true,
    );

    const data = await apiFetch<{
      state?: SquadState;
      encrypted?: EncryptedSquadEnvelope;
    }>(
      `/api/squads/${encodeURIComponent(normalized)}/settlements/${encodeURIComponent(settlementId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status,
          settlementPayload: enc.payload,
          settlementIv: enc.iv,
        }),
      },
    );

    if (data.encrypted) {
      return decryptEnvelope(data.encrypted, squadKey);
    }
    return data.state!;
  },

  async createBringItem(
    code: string,
    body: {
      name: string;
      quantity?: string;
      note?: string;
      status?: BringItemStatus;
      claimedByMemberId?: string | null;
      createdByMemberId: string;
    },
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<BringItem> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.createBringItem(normalized, body);

    const squadKey = await requireSquadCryptoKey(normalized);
    const itemId = generateClientId('brg');
    const status: BringItemStatus = body.status ?? (body.claimedByMemberId ? 'claimed' : 'unclaimed');
    const payloadObj: DecryptedBringItemPayload = {
      name: body.name.trim(),
      quantity: (body.quantity ?? '').trim(),
      note: (body.note ?? '').trim(),
      claimedByMemberId: body.claimedByMemberId ?? null,
      createdByMemberId: body.createdByMemberId,
    };
    const enc = await encryptJson(squadKey, payloadObj, buildAad(normalized, 'bring', itemId));
    const headers = buildIdentityHeaders(
      authSession ?? getSavedHostSession(),
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{ encryptedBringItem: EncryptedBringItemWire }>(
      `/api/squads/${encodeURIComponent(normalized)}/bring`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          itemId,
          status,
          itemPayload: enc.payload,
          itemIv: enc.iv,
        }),
      },
    );
    const wire = data.encryptedBringItem;
    return {
      itemId: wire.itemId,
      name: payloadObj.name,
      quantity: payloadObj.quantity,
      note: payloadObj.note,
      status: wire.status,
      claimedByMemberId: payloadObj.claimedByMemberId,
      createdByMemberId: payloadObj.createdByMemberId,
      createdAt: wire.createdAt,
      updatedAt: wire.updatedAt,
    };
  },

  async updateBringItem(
    code: string,
    itemId: string,
    patch: {
      name?: string;
      quantity?: string;
      note?: string;
      status?: BringItemStatus;
      claimedByMemberId?: string | null;
    },
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<BringItem> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.updateBringItem(normalized, itemId, patch);

    const squadKey = await requireSquadCryptoKey(normalized);
    const current = await ensureCachedSquadState(
      normalized,
      passcode,
      authSession ?? getSavedHostSession(),
    );
    const existing = (current.bringItems ?? []).find((b) => b.itemId === itemId);
    if (!existing) {
      throw new Error('Bring item not found');
    }

    const nextStatus = patch.status ?? existing.status;
    const nextClaimedBy =
      patch.claimedByMemberId !== undefined
        ? patch.claimedByMemberId
        : nextStatus === 'unclaimed'
          ? null
          : existing.claimedByMemberId;

    const payloadObj: DecryptedBringItemPayload = {
      name: (patch.name ?? existing.name).trim(),
      quantity: (patch.quantity ?? existing.quantity).trim(),
      note: (patch.note ?? existing.note).trim(),
      claimedByMemberId: nextClaimedBy,
      createdByMemberId: existing.createdByMemberId,
    };

    const enc = await encryptJson(squadKey, payloadObj, buildAad(normalized, 'bring', itemId));
    const headers = buildIdentityHeaders(
      authSession ?? getSavedHostSession(),
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{ updatedAt?: string }>(
      `/api/squads/${encodeURIComponent(normalized)}/bring/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status: nextStatus,
          itemPayload: enc.payload,
          itemIv: enc.iv,
        }),
      },
    );

    return {
      ...existing,
      ...payloadObj,
      status: nextStatus,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
    };
  },

  async deleteBringItem(
    code: string,
    itemId: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deleteBringItem(normalized, itemId);
      return;
    }

    const headers = buildIdentityHeaders(
      authSession ?? getSavedHostSession(),
      resolvePasscodeHeader(normalized, passcode),
      false,
    );
    await apiFetch(
      `/api/squads/${encodeURIComponent(normalized)}/bring/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
        headers,
      },
    );
  },

  async createPoolDeposit(
    code: string,
    body: {
      treasurerMemberId: string;
      perPersonBaseMinor: number;
      contributorMemberIds: string[];
      note?: string;
      createdByMemberId: string;
    },
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<PoolDeposit> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.createPoolDeposit(normalized, body);

    const squadKey = await requireSquadCryptoKey(normalized);
    const depositId = generateClientId('pol');
    const payloadObj: DecryptedPoolDepositPayload = {
      treasurerMemberId: body.treasurerMemberId,
      perPersonBaseMinor: body.perPersonBaseMinor,
      contributorMemberIds: Array.from(new Set(body.contributorMemberIds.filter(Boolean))),
      note: (body.note ?? '').trim(),
      createdByMemberId: body.createdByMemberId,
    };

    const enc = await encryptJson(squadKey, payloadObj, buildAad(normalized, 'pool', depositId));
    const headers = buildIdentityHeaders(
      authSession ?? getSavedHostSession(),
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{ encryptedPoolDeposit: EncryptedPoolDepositWire }>(
      `/api/squads/${encodeURIComponent(normalized)}/pool`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          depositId,
          depositPayload: enc.payload,
          depositIv: enc.iv,
        }),
      },
    );
    const wire = data.encryptedPoolDeposit;
    return {
      depositId: wire.depositId,
      ...payloadObj,
      createdAt: wire.createdAt,
      updatedAt: wire.updatedAt,
      isDeleted: wire.isDeleted,
    };
  },

  async deletePoolDeposit(
    code: string,
    depositId: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deletePoolDeposit(normalized, depositId);
      return;
    }

    const headers = buildIdentityHeaders(
      authSession ?? getSavedHostSession(),
      resolvePasscodeHeader(normalized, passcode),
      false,
    );
    await apiFetch(
      `/api/squads/${encodeURIComponent(normalized)}/pool/${encodeURIComponent(depositId)}`,
      {
        method: 'DELETE',
        headers,
      },
    );
  },

  demoSignIn(): HostAuthSession {
    const s = createDemoHostSession();
    saveHostSession(s);
    return s;
  },
};
