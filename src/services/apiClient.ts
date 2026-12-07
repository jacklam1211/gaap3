import { extractSpreadsheetId } from '@shared/spreadsheetId';
import type {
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
import {
  createPartySpreadsheetInHostDrive,
  listHostDriveSpreadsheets,
  revokeServiceAccountAccessFromSpreadsheet,
  shareSpreadsheetWithServiceAccount,
  tryRequestDriveFileAccessToken,
  type DriveSpreadsheetFile,
  type HostAuthSession,
} from './googleDrive';
import { createDemoHostSession, mockStore } from './mockStore';

export const IS_MOCK_MODE = import.meta.env.VITE_MOCK_MODE === 'true';

const HOST_SESSION_KEY = 'lets_party_host_session';
const RECENT_PARTIES_KEY = 'lets_party_recent_parties';
const GUEST_TOKEN_KEY = 'lets_party_guest_token';

export interface RecentPartyItem {
  partyCode: string;
  title: string;
  hostName: string;
  visitedAt: string;
}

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
  passcode?: string,
  withJson = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (withJson) headers['Content-Type'] = 'application/json';
  if (passcode) headers['X-Party-Passcode'] = passcode;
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
  return localStorage.getItem(`lets_party_passcode_${partyCode.toUpperCase()}`) ?? '';
}

export function savePasscode(partyCode: string, passcode: string): void {
  const key = `lets_party_passcode_${partyCode.toUpperCase()}`;
  if (!passcode) localStorage.removeItem(key);
  else localStorage.setItem(key, passcode);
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
    const data = await apiFetch<{ parties: PartySummary[] }>('/api/my-parties', {
      headers: { Authorization: `Bearer ${host.idToken}` },
    });
    return data.parties;
  },

  async createParty(
    host: HostAuthSession,
    config: PublicConfig,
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

    const { spreadsheetId, driveAccessToken } = await createPartySpreadsheetInHostDrive(
      config.googleClientId,
      config.serviceAccountEmail,
      input.title,
      host.email,
    );

    return apiFetch<{ partyCode: string; state: PartyState }>('/api/parties', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.idToken}`,
      },
      body: JSON.stringify({ ...input, spreadsheetId, driveAccessToken }),
    });
  },

  async getParty(
    code: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<PartyState> {
    if (IS_MOCK_MODE) {
      return mockStore.getParty(code, passcode, resolveClientAuthKey(authSession));
    }
    const headers = buildIdentityHeaders(authSession, passcode);
    const data = await apiFetch<{ state: PartyState }>(`/api/parties/${encodeURIComponent(code)}`, {
      headers,
    });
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
    if (IS_MOCK_MODE) return mockStore.patchParty(code, patch);
    const data = await apiFetch<{ state: PartyState }>(`/api/parties/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${host.idToken}`,
      },
      body: JSON.stringify(patch),
    });
    return data.state;
  },

  async deleteParty(
    code: string,
    host: HostAuthSession,
    spreadsheetId?: string,
  ): Promise<{ driveAccessRevoked: boolean }> {
    const normalized = code.trim().toUpperCase();
    if (IS_MOCK_MODE) {
      mockStore.deleteParty(normalized, host);
      removeRecentParty(normalized);
      savePasscode(normalized, '');
      return { driveAccessRevoked: true };
    }

    let cfg: PublicConfig | null = null;
    try {
      cfg = await this.getConfig();
    } catch {
      cfg = null;
    }
    const driveAccessToken = cfg
      ? await tryRequestDriveFileAccessToken(cfg.googleClientId, host.email)
      : null;

    const deletedRes = await apiFetch<{ deleted: boolean; partyCode: string; spreadsheetId?: string }>(
      `/api/parties/${encodeURIComponent(normalized)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${host.idToken}` },
      },
    );

    let driveAccessRevoked = false;
    const targetSheetId = spreadsheetId || deletedRes.spreadsheetId;
    if (driveAccessToken && targetSheetId && cfg?.serviceAccountEmail) {
      try {
        driveAccessRevoked = await revokeServiceAccountAccessFromSpreadsheet(
          driveAccessToken,
          targetSheetId,
          cfg.serviceAccountEmail,
        );
      } catch {
        driveAccessRevoked = false;
      }
    }

    removeRecentParty(normalized);
    savePasscode(normalized, '');
    return { driveAccessRevoked };
  },

  async listHostDriveSpreadsheets(
    host: HostAuthSession,
  ): Promise<{ files: DriveSpreadsheetFile[]; accessToken?: string }> {
    if (IS_MOCK_MODE) {
      return { files: mockStore.listHostDriveSpreadsheets(host) };
    }
    const cfg = await this.getConfig();
    return listHostDriveSpreadsheets(cfg.googleClientId, host.email);
  },

  async importParty(
    host: HostAuthSession,
    spreadsheetIdOrUrl: string,
    options?: { passcode?: string; driveAccessToken?: string },
  ): Promise<{ partyCode: string; state: PartyState; codeChanged: boolean }> {
    const trimmedPasscode = options?.passcode?.trim() || undefined;
    if (IS_MOCK_MODE) {
      const res = mockStore.importParty(host, spreadsheetIdOrUrl, trimmedPasscode);
      if (trimmedPasscode) {
        savePasscode(res.partyCode, trimmedPasscode);
      }
      return res;
    }

    const doRequest = () =>
      apiFetch<{ partyCode: string; state: PartyState; codeChanged: boolean }>(
        '/api/parties/import',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${host.idToken}`,
          },
          body: JSON.stringify({
            spreadsheetId: spreadsheetIdOrUrl,
            passcode: trimmedPasscode,
          }),
        },
      );

    let res: { partyCode: string; state: PartyState; codeChanged: boolean };
    try {
      res = await doRequest();
    } catch (err) {
      const e = err as Error & { status?: number; code?: string };
      if (e.status === 403 && e.code === 'SHEET_ACCESS_DENIED' && options?.driveAccessToken) {
        const extractedId = extractSpreadsheetId(spreadsheetIdOrUrl);
        if (extractedId) {
          const cfg = await this.getConfig();
          await shareSpreadsheetWithServiceAccount(
            options.driveAccessToken,
            extractedId,
            cfg.serviceAccountEmail,
          );
          res = await doRequest();
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (trimmedPasscode) {
      savePasscode(res.partyCode, trimmedPasscode);
    }
    return res;
  },

  async addMember(
    code: string,
    displayName: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<Member> {
    const authMode = authSession?.sub ? 'google' : 'guest';
    const authKey = resolveClientAuthKey(authSession);
    if (IS_MOCK_MODE) {
      return mockStore.addMember(code, displayName, authMode, authKey);
    }
    const headers = buildIdentityHeaders(authSession, passcode, true);
    const data = await apiFetch<{ member: Member }>(
      `/api/parties/${encodeURIComponent(code)}/members`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ displayName }),
      },
    );
    return data.member;
  },

  async removeMember(code: string, memberId: string, host: HostAuthSession): Promise<void> {
    if (IS_MOCK_MODE) {
      mockStore.removeMember(code, memberId);
      return;
    }
    await apiFetch(`/api/parties/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${host.idToken}` },
    });
  },

  async saveAvailability(
    code: string,
    memberId: string,
    dates: string[],
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<AvailabilityRecord> {
    if (IS_MOCK_MODE) {
      return mockStore.saveAvailability(
        code,
        memberId,
        dates,
        resolveClientAuthKey(authSession),
      );
    }
    const headers = buildIdentityHeaders(authSession, passcode, true);
    const data = await apiFetch<{ availability: AvailabilityRecord }>(
      `/api/parties/${encodeURIComponent(code)}/availability/${encodeURIComponent(memberId)}`,
      {
        method: 'PUT',
        headers,
        body: JSON.stringify({ dates }),
      },
    );
    return data.availability;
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
    if (IS_MOCK_MODE) return mockStore.createExpense(code, body);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (passcode) headers['X-Party-Passcode'] = passcode;
    const data = await apiFetch<{ expense: Expense }>(
      `/api/parties/${encodeURIComponent(code)}/expenses`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      },
    );
    return data.expense;
  },

  async updateExpense(
    code: string,
    expenseId: string,
    patch: Partial<Expense>,
    passcode?: string,
  ): Promise<Expense> {
    if (IS_MOCK_MODE) return mockStore.updateExpense(code, expenseId, patch);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (passcode) headers['X-Party-Passcode'] = passcode;
    const data = await apiFetch<{ expense: Expense }>(
      `/api/parties/${encodeURIComponent(code)}/expenses/${encodeURIComponent(expenseId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patch),
      },
    );
    return data.expense;
  },

  async deleteExpense(code: string, expenseId: string, passcode?: string): Promise<void> {
    if (IS_MOCK_MODE) {
      mockStore.deleteExpense(code, expenseId);
      return;
    }
    const headers: Record<string, string> = {};
    if (passcode) headers['X-Party-Passcode'] = passcode;
    await apiFetch(
      `/api/parties/${encodeURIComponent(code)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'DELETE', headers },
    );
  },

  async fetchReceiptUrl(code: string, receiptId: string, passcode?: string): Promise<string> {
    if (IS_MOCK_MODE) return mockStore.getReceiptDataUrl(receiptId);
    const headers: Record<string, string> = {};
    if (passcode) headers['X-Party-Passcode'] = passcode;
    const res = await fetch(
      `/api/parties/${encodeURIComponent(code)}/receipts/${encodeURIComponent(receiptId)}`,
      { headers },
    );
    if (!res.ok) throw new Error('Failed to load receipt image');
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async finalizeSettlements(
    code: string,
    host: HostAuthSession,
    mode: SettlementMode,
  ): Promise<PartyState> {
    if (IS_MOCK_MODE) return mockStore.finalizeSettlements(code, mode);
    const data = await apiFetch<{ state: PartyState }>(
      `/api/parties/${encodeURIComponent(code)}/settlements`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${host.idToken}`,
        },
        body: JSON.stringify({ mode }),
      },
    );
    return data.state;
  },

  async updateSettlementStatus(
    code: string,
    settlementId: string,
    status: SettlementStatus,
    markedByMemberId: string,
    passcode?: string,
    authSession?: HostAuthSession | null,
  ): Promise<PartyState> {
    if (IS_MOCK_MODE) {
      return mockStore.updateSettlementStatus(
        code,
        settlementId,
        status,
        markedByMemberId,
        resolveClientAuthKey(authSession),
      );
    }
    const headers = buildIdentityHeaders(authSession, passcode, true);
    const data = await apiFetch<{ state: PartyState }>(
      `/api/parties/${encodeURIComponent(code)}/settlements/${encodeURIComponent(settlementId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status, markedByMemberId }),
      },
    );
    return data.state;
  },

  demoSignIn(): HostAuthSession {
    const s = createDemoHostSession();
    saveHostSession(s);
    return s;
  },
};
