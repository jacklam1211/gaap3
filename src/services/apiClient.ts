import {
  base64ToBytes,
  buildAad,
  decryptBytes,
  decryptJson,
  derivePasscodeKeys,
  encryptBytes,
  encryptJson,
  generateClientId,
  generateClientPartyCode,
  generatePartyKey,
  generatePasscodeSalt,
  importPartyKey,
  unwrapPartyKey,
  wrapPartyKey,
} from '@shared/e2ee';
import { computePairwiseTransfers, computeSimplifiedTransfers } from '@shared/settlement';
import type {
  AvailabilityRecord,
  DateMode,
  EncryptedExpenseWire,
  EncryptedMemberWire,
  EncryptedPartyEnvelope,
  EncryptedPartySummaryRow,
  EncryptedReceiptResponse,
  Expense,
  FxRateResponse,
  Member,
  PartyConfig,
  PartyState,
  PartyStatus,
  PartySummary,
  PublicConfig,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementRecord,
  SettlementStatus,
} from '@shared/types';
import type { HostAuthSession } from './googleDrive';
import {
  clearPartySecrets,
  getSavedPartyKey,
  getSavedPasscodeVerifier,
  savePartyKey,
  savePasscodeVerifier,
} from './keyStore';
import { createDemoHostSession, mockStore } from './mockStore';

export const IS_MOCK_MODE = import.meta.env.VITE_MOCK_MODE === 'true';

const HOST_SESSION_KEY = 'gaap3_host_session';
const RECENT_PARTIES_KEY = 'gaap3_recent_parties';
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

export interface RecentPartyItem {
  partyCode: string;
  title: string;
  hostName: string;
  visitedAt: string;
}

export class MissingKeyError extends Error {
  code = 'MISSING_E2EE_KEY';
  constructor(message = 'Missing party encryption key') {
    super(message);
  }
}

type DecryptedConfigPayload = PartyConfig & {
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

const decryptedStateCache = new Map<string, PartyState>();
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

export function getRecentParties(): RecentPartyItem[] {
  const raw = localStorage.getItem(RECENT_PARTIES_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as RecentPartyItem[];
  } catch {
    return [];
  }
}

export function recordRecentParty(item: RecentPartyItem): void {
  const existing = getRecentParties().filter((p) => p.partyCode !== item.partyCode);
  const next = [item, ...existing].slice(0, 10);
  localStorage.setItem(RECENT_PARTIES_KEY, JSON.stringify(next));
}

export function removeRecentParty(partyCode: string): void {
  const normalized = partyCode.trim().toUpperCase();
  const next = getRecentParties().filter((p) => p.partyCode.toUpperCase() !== normalized);
  localStorage.setItem(RECENT_PARTIES_KEY, JSON.stringify(next));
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
  if (passcodeHeader) headers['X-Party-Passcode'] = passcodeHeader;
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

export function getSavedPasscode(partyCode: string): string {
  return localStorage.getItem(`gaap3_passcode_${partyCode.toUpperCase()}`) ?? '';
}

export function savePasscode(partyCode: string, passcode: string): void {
  const key = `gaap3_passcode_${partyCode.toUpperCase()}`;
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
  partyCode: string,
  partyKey: CryptoKey,
  m: EncryptedMemberWire,
): Promise<Member> {
  const profile = await decryptJson<DecryptedMemberProfile>(
    partyKey,
    { payload: m.profilePayload, iv: m.profileIv },
    buildAad(partyCode, 'member', m.memberId),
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
  partyCode: string,
  partyKey: CryptoKey,
  e: EncryptedExpenseWire,
  fallbackCurrency: string,
): Promise<Expense> {
  const payload = await decryptJson<DecryptedExpensePayload>(
    partyKey,
    { payload: e.expensePayload, iv: e.expenseIv },
    buildAad(partyCode, 'expense', e.expenseId),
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
  envelope: EncryptedPartyEnvelope,
  partyKey: CryptoKey,
): Promise<PartyState> {
  const code = envelope.partyCode.toUpperCase();
  const rawCfg = await decryptJson<DecryptedConfigPayload>(
    partyKey,
    { payload: envelope.configPayload, iv: envelope.configIv },
    buildAad(code, 'config'),
  );

  const config: PartyConfig = {
    partyCode: code,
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

  const [members, availability, expenses, settlements] = await Promise.all([
    Promise.all(envelope.members.map((m) => decryptMemberWire(code, partyKey, m))),
    Promise.all(
      envelope.availability.map(async (a): Promise<AvailabilityRecord> => {
        const dates = await decryptJson<string[]>(
          partyKey,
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
      envelope.expenses.map((e) => decryptExpenseWire(code, partyKey, e, config.baseCurrency)),
    ),
    Promise.all(
      envelope.settlements.map(async (s): Promise<SettlementRecord> => {
        const payload = await decryptJson<DecryptedSettlementPayload>(
          partyKey,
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
  ]);

  const state: PartyState = {
    isHost: envelope.isHost,
    hasPasscode: envelope.hasPasscode,
    hostName: rawCfg.hostName ?? '',
    currentMemberId: envelope.currentMemberId,
    config,
    members,
    availability,
    expenses,
    settlements,
  };

  decryptedStateCache.set(code, state);
  if (rawCfg.hostEmail) {
    decryptedHostEmailCache.set(code, rawCfg.hostEmail);
  }
  return state;
}

async function requirePartyCryptoKey(code: string): Promise<CryptoKey> {
  const raw = getSavedPartyKey(code);
  if (!raw) {
    throw new MissingKeyError();
  }
  return importPartyKey(raw);
}

async function ensureCachedPartyState(
  code: string,
  passcode?: string,
  authSession?: HostAuthSession | null,
): Promise<PartyState> {
  const normalized = code.trim().toUpperCase();
  const cached = decryptedStateCache.get(normalized);
  if (cached) return cached;
  return apiClient.getParty(normalized, passcode, authSession);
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

  async getMyParties(host: HostAuthSession): Promise<PartySummary[]> {
    if (IS_MOCK_MODE) return mockStore.getMyParties(host);
    const data = await apiFetch<{ parties: (EncryptedPartySummaryRow | PartySummary)[] }>(
      '/api/my-parties',
      {
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );

    return Promise.all(
      data.parties.map(async (item): Promise<PartySummary> => {
        if (!('encryptionVersion' in item)) {
          return item;
        }
        const rawKey = getSavedPartyKey(item.partyCode);
        if (rawKey) {
          try {
            const key = await importPartyKey(rawKey);
            const cfg = await decryptJson<DecryptedConfigPayload>(
              key,
              { payload: item.configPayload, iv: item.configIv },
              buildAad(item.partyCode, 'config'),
            );
            return {
              partyCode: item.partyCode,
              title: cfg.title || item.partyCode,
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
          partyCode: item.partyCode,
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

  async createParty(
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
  ): Promise<{ partyCode: string; state: PartyState }> {
    if (IS_MOCK_MODE) {
      return mockStore.createParty(host, input);
    }

    const { rawBase64Url: partyKeyRaw, key: partyKey } = await generatePartyKey();
    const hostMemberId = generateClientId('mem');
    const now = new Date().toISOString();
    const status: PartyStatus = input.dateMode === 'confirmed' ? 'active' : 'planning';
    const trimmedPasscode = input.passcode?.trim() ?? '';

    for (let attempt = 0; attempt < 3; attempt++) {
      const partyCode = generateClientPartyCode(8);
      const configPayloadObj: DecryptedConfigPayload = {
        partyCode,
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
        encryptJson(partyKey, configPayloadObj, buildAad(partyCode, 'config')),
        encryptJson(partyKey, hostProfileObj, buildAad(partyCode, 'member', hostMemberId)),
      ]);

      let passcodeVerifier = '';
      let passcodeSalt = '';
      let wrappedPartyKey = '';
      if (trimmedPasscode) {
        passcodeSalt = generatePasscodeSalt();
        const derived = await derivePasscodeKeys(trimmedPasscode, passcodeSalt, partyCode);
        passcodeVerifier = derived.authVerifier;
        wrappedPartyKey = await wrapPartyKey(partyKeyRaw, derived.wrapKey, partyCode);
      }

      try {
        const res = await apiFetch<{
          partyCode: string;
          encrypted: EncryptedPartyEnvelope;
        }>('/api/parties', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${host.idToken}`,
          },
          body: JSON.stringify({
            encryptionVersion: 1,
            partyCode,
            hostMemberId,
            status,
            configPayload: encConfig.payload,
            configIv: encConfig.iv,
            hostProfilePayload: encHostProfile.payload,
            hostProfileIv: encHostProfile.iv,
            ...(passcodeVerifier
              ? { passcodeVerifier, passcodeSalt, wrappedPartyKey }
              : {}),
          }),
        });

        savePartyKey(partyCode, partyKeyRaw);
        if (passcodeVerifier) {
          savePasscodeVerifier(partyCode, passcodeVerifier);
        }
        const state = await decryptEnvelope(res.encrypted, partyKey);
        return { partyCode: res.partyCode, state };
      } catch (err) {
        const e = err as Error & { status?: number; code?: string };
        if (e.status === 409 && e.code === 'PARTY_CODE_TAKEN' && attempt < 2) {
          continue;
        }
        throw err;
      }
    }

    throw new Error('Failed to allocate unique party code');
  },

  async getParty(
    code: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
    options?: { passcodeSalt?: string },
  ): Promise<PartyState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      return mockStore.getParty(normalized, passcode, resolveClientAuthKey(authSession));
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
      state?: PartyState;
      encrypted?: EncryptedPartyEnvelope;
    }>(`/api/parties/${encodeURIComponent(normalized)}`, {
      headers,
    });

    if (data.encrypted) {
      let partyKeyRaw = getSavedPartyKey(normalized);
      if (!partyKeyRaw && derivedWrapKey && data.encrypted.wrappedPartyKey) {
        partyKeyRaw = await unwrapPartyKey(
          data.encrypted.wrappedPartyKey,
          derivedWrapKey,
          normalized,
        );
        savePartyKey(normalized, partyKeyRaw);
      }
      if (!partyKeyRaw) {
        if (derivedAuthVerifier) {
          savePasscodeVerifier(normalized, derivedAuthVerifier);
        }
        throw new MissingKeyError();
      }
      if (derivedAuthVerifier) {
        savePasscodeVerifier(normalized, derivedAuthVerifier);
      }
      const partyKey = await importPartyKey(partyKeyRaw);
      return decryptEnvelope(data.encrypted, partyKey);
    }

    if (!data.state) {
      throw new Error('Invalid party response');
    }
    return data.state;
  },

  async patchParty(
    code: string,
    host: HostAuthSession,
    patch: {
      title?: string;
      description?: string;
      status?: PartyStatus;
      confirmedStartDate?: string;
      confirmedEndDate?: string;
      settlementMode?: SettlementMode;
      passcode?: string | null;
    },
  ): Promise<PartyState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.patchParty(normalized, patch);

    const partyKeyRaw = getSavedPartyKey(normalized);
    if (!partyKeyRaw) throw new MissingKeyError();
    const partyKey = await importPartyKey(partyKeyRaw);
    const current = await ensureCachedPartyState(normalized, undefined, host);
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

    const encConfig = await encryptJson(partyKey, nextConfig, buildAad(normalized, 'config'));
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
      const wrapped = await wrapPartyKey(partyKeyRaw, derived.wrapKey, normalized);
      bodyPayload.passcodeVerifier = derived.authVerifier;
      bodyPayload.passcodeSalt = salt;
      bodyPayload.wrappedPartyKey = wrapped;
      newVerifierToSave = derived.authVerifier;
    }

    const data = await apiFetch<{
      state?: PartyState;
      encrypted?: EncryptedPartyEnvelope;
    }>(`/api/parties/${encodeURIComponent(normalized)}`, {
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
      return decryptEnvelope(data.encrypted, partyKey);
    }
    return data.state!;
  },

  async deleteParty(code: string, host: HostAuthSession): Promise<void> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deleteParty(normalized, host);
      removeRecentParty(normalized);
      savePasscode(normalized, '');
      return;
    }

    await apiFetch<{ deleted: boolean; partyCode: string }>(
      `/api/parties/${encodeURIComponent(normalized)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );

    decryptedStateCache.delete(normalized);
    decryptedHostEmailCache.delete(normalized);
    removeRecentParty(normalized);
    clearPartySecrets(normalized);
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

    const partyKey = await requirePartyCryptoKey(normalized);
    const current = await ensureCachedPartyState(normalized, passcode, authSession);
    const activeNames = current.members.filter((m) => m.isActive).map((m) => m.displayName);
    const finalName = disambiguateName(displayName.trim(), activeNames);
    const avatarColor = AVATAR_PALETTE[current.members.length % AVATAR_PALETTE.length];
    const memberId = generateClientId('mem');

    const encProfile = await encryptJson(
      partyKey,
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
    }>(`/api/parties/${encodeURIComponent(normalized)}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        memberId,
        profilePayload: encProfile.payload,
        profileIv: encProfile.iv,
      }),
    });

    if (data.encryptedMember) {
      return decryptMemberWire(normalized, partyKey, data.encryptedMember);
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
      `/api/parties/${encodeURIComponent(normalized)}/members/${encodeURIComponent(memberId)}`,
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

    const partyKey = await requirePartyCryptoKey(normalized);
    const current = await ensureCachedPartyState(normalized, passcode, authSession);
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
      partyKey,
      cleanDates,
      buildAad(normalized, 'availability', memberId),
    );
    const headers = buildIdentityHeaders(
      authSession,
      resolvePasscodeHeader(normalized, passcode),
      true,
    );
    const data = await apiFetch<{ availability?: AvailabilityRecord; updatedAt?: string }>(
      `/api/parties/${encodeURIComponent(normalized)}/availability/${encodeURIComponent(memberId)}`,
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

    const partyKey = await requirePartyCryptoKey(normalized);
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
      partyKey,
      expensePayloadObj,
      buildAad(normalized, 'expense', expenseId),
    );

    let encryptedReceipt:
      | { mimeType: 'image/webp' | 'image/jpeg'; byteSize: number; dataBase64: string; dataIv: string }
      | undefined;

    if (body.receipt && receiptId) {
      const plainBytes = base64ToBytes(body.receipt.chunks.join(''));
      const encBytes = await encryptBytes(
        partyKey,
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
    if (pc) headers['X-Party-Passcode'] = pc;

    const data = await apiFetch<{
      expense?: Expense;
      encryptedExpense?: EncryptedExpenseWire;
    }>(`/api/parties/${encodeURIComponent(normalized)}/expenses`, {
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
        partyKey,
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

    const partyKey = await requirePartyCryptoKey(normalized);
    const current = await ensureCachedPartyState(normalized, passcode);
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
      partyKey,
      payloadObj,
      buildAad(normalized, 'expense', expenseId),
    );

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Party-Passcode'] = pc;

    const data = await apiFetch<{ expense?: Expense; updatedAt?: string }>(
      `/api/parties/${encodeURIComponent(normalized)}/expenses/${encodeURIComponent(expenseId)}`,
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
    if (pc) headers['X-Party-Passcode'] = pc;
    await apiFetch(
      `/api/parties/${encodeURIComponent(normalized)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'DELETE', headers },
    );
  },

  async fetchReceiptUrl(code: string, receiptId: string, passcode?: string): Promise<string> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.getReceiptDataUrl(receiptId);

    const headers: Record<string, string> = {};
    const pc = resolvePasscodeHeader(normalized, passcode);
    if (pc) headers['X-Party-Passcode'] = pc;

    const res = await fetch(
      `/api/parties/${encodeURIComponent(normalized)}/receipts/${encodeURIComponent(receiptId)}`,
      { headers },
    );
    if (!res.ok) throw new Error('Failed to load receipt image');

    const contentType = res.headers.get('Content-Type') ?? '';
    if (contentType.includes('application/json')) {
      const partyKey = await requirePartyCryptoKey(normalized);
      const encrypted = (await res.json()) as EncryptedReceiptResponse;
      const plainBytes = await decryptBytes(
        partyKey,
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
  ): Promise<PartyState> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) return mockStore.finalizeSettlements(normalized, mode);

    const partyKey = await requirePartyCryptoKey(normalized);
    const current = await ensureCachedPartyState(normalized, undefined, host);
    const transfers =
      mode === 'pairwise'
        ? computePairwiseTransfers(current.members, current.expenses)
        : computeSimplifiedTransfers(current.members, current.expenses);

    const now = new Date().toISOString();
    const nextStatus: PartyStatus = transfers.length === 0 ? 'settled' : 'settling';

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
      encryptJson(partyKey, nextConfig, buildAad(normalized, 'config')),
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
            partyKey,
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
      state?: PartyState;
      encrypted?: EncryptedPartyEnvelope;
    }>(`/api/parties/${encodeURIComponent(normalized)}/settlements`, {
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
      return decryptEnvelope(data.encrypted, partyKey);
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
  ): Promise<PartyState> {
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

    const partyKey = await requirePartyCryptoKey(normalized);
    const current = await ensureCachedPartyState(normalized, passcode, authSession);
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
      partyKey,
      payloadObj,
      buildAad(normalized, 'settlement', settlementId),
    );
    const headers = buildIdentityHeaders(
      authSession,
      resolvePasscodeHeader(normalized, passcode),
      true,
    );

    const data = await apiFetch<{
      state?: PartyState;
      encrypted?: EncryptedPartyEnvelope;
    }>(
      `/api/parties/${encodeURIComponent(normalized)}/settlements/${encodeURIComponent(settlementId)}`,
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
      return decryptEnvelope(data.encrypted, partyKey);
    }
    return data.state!;
  },

  demoSignIn(): HostAuthSession {
    const s = createDemoHostSession();
    saveHostSession(s);
    return s;
  },
};
