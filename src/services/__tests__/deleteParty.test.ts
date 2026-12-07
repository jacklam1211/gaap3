import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getRecentParties,
  recordRecentParty,
  removeRecentParty,
} from '../apiClient';
import { revokeServiceAccountAccessFromSpreadsheet } from '../googleDrive';
import { createDemoHostSession, mockStore } from '../mockStore';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('deleteParty', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('removes an owned party, clears its passcode and receipts, and returns 404 afterwards', () => {
    const host = createDemoHostSession();
    const { partyCode, state } = mockStore.createParty(host, {
      title: 'Beach Picnic',
      dateMode: 'confirmed',
      confirmedStartDate: '2026-12-28',
      confirmedEndDate: '2026-12-28',
      baseCurrency: 'HKD',
      passcode: '1234',
    });

    const exp = mockStore.createExpense(partyCode, {
      item: 'Drinks',
      paidByMemberId: state.config.hostMemberId,
      originalAmount: '50',
      currency: 'HKD',
      fxRate: '1',
      baseAmountMinor: 5000,
      splitMemberIds: [state.config.hostMemberId],
      createdByMemberId: state.config.hostMemberId,
      receipt: { mimeType: 'image/webp', byteSize: 4, chunks: ['AAAA'] },
    });

    expect(mockStore.getReceiptDataUrl(exp.receiptId)).toContain('data:image/webp;base64,AAAA');
    expect(mockStore.getMyParties(host).some((p) => p.partyCode === partyCode)).toBe(true);

    mockStore.deleteParty(partyCode.toLowerCase(), host);

    expect(mockStore.getMyParties(host).some((p) => p.partyCode === partyCode)).toBe(false);
    expect(mockStore.getSeedPartySummaries().some((p) => p.partyCode === partyCode)).toBe(false);
    expect(mockStore.getReceiptDataUrl(exp.receiptId)).toBe('');
    expect(() => mockStore.getParty(partyCode)).toThrowError('Party not found');
  });

  it('rejects deletion by a non-host and preserves the party', () => {
    const host = createDemoHostSession();
    const { partyCode } = mockStore.createParty(host, {
      title: 'Host Only Party',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });

    const otherUser = { ...host, sub: 'other_google_sub', name: 'Other' };
    expect(() => mockStore.deleteParty(partyCode, otherUser)).toThrowError(
      'Only the party Host can delete this party',
    );
    expect(mockStore.getParty(partyCode).config.title).toBe('Host Only Party');
  });

  it('throws 404 when deleting a party that does not exist', () => {
    const host = createDemoHostSession();
    try {
      mockStore.deleteParty('MISSING99', host);
      expect.unreachable('Expected deleteParty to throw');
    } catch (err) {
      expect((err as Error & { status?: number }).status).toBe(404);
    }
  });

  it('removeRecentParty removes the target party case-insensitively', () => {
    recordRecentParty({
      partyCode: 'TOKYO26',
      title: 'Tokyo',
      hostName: 'Alex',
      visitedAt: '2026-12-01T00:00:00.000Z',
    });
    recordRecentParty({
      partyCode: 'BBQ999',
      title: 'BBQ',
      hostName: 'Alex',
      visitedAt: '2026-12-02T00:00:00.000Z',
    });

    removeRecentParty('tokyo26');

    const remaining = getRecentParties();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.partyCode).toBe('BBQ999');
  });
});

describe('importParty', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('keeps deleted party spreadsheet in host Drive list and lets original host re-import it', () => {
    const host = createDemoHostSession();
    const { partyCode, state } = mockStore.createParty(host, {
      title: 'Kyoto Retreat',
      dateMode: 'confirmed',
      confirmedStartDate: '2026-11-10',
      confirmedEndDate: '2026-11-12',
      baseCurrency: 'HKD',
    });
    const exp = mockStore.createExpense(partyCode, {
      item: 'Matcha Parfait',
      paidByMemberId: state.config.hostMemberId,
      originalAmount: '120',
      currency: 'HKD',
      fxRate: '1',
      baseAmountMinor: 12000,
      splitMemberIds: [state.config.hostMemberId],
      createdByMemberId: state.config.hostMemberId,
      receipt: { mimeType: 'image/webp', byteSize: 4, chunks: ['BBBB'] },
    });

    mockStore.deleteParty(partyCode, host);

    expect(() => mockStore.getParty(partyCode)).toThrowError('Party not found');
    const driveFiles = mockStore.listHostDriveSpreadsheets(host);
    expect(driveFiles.some((f) => f.id === state.spreadsheetId)).toBe(true);

    const imported = mockStore.importParty(host, state.spreadsheetId);
    expect(imported.partyCode).toBe(partyCode);
    expect(imported.codeChanged).toBe(false);
    expect(imported.state.config.title).toBe('Kyoto Retreat');
    expect(imported.state.expenses).toHaveLength(1);
    expect(mockStore.getReceiptDataUrl(exp.receiptId)).toContain('data:image/webp;base64,BBBB');
    expect(mockStore.getMyParties(host).some((p) => p.partyCode === partyCode)).toBe(true);
  });

  it('supports importing via a full Google Sheets URL', () => {
    const host = createDemoHostSession();
    const imported = mockStore.importParty(
      host,
      'https://docs.google.com/spreadsheets/d/mock_sheet_osaka25/edit#gid=0',
    );
    expect(imported.partyCode).toBe('OSAKA25');
    expect(imported.state.config.title).toBe('Osaka Food Tour');
  });

  it('rejects importing another host spreadsheet with 403', () => {
    const host = createDemoHostSession();
    const otherUser = { ...host, sub: 'other_google_sub', name: 'Other' };
    try {
      mockStore.importParty(otherUser, 'mock_sheet_osaka25');
      expect.unreachable('Expected importParty to throw 403');
    } catch (err) {
      const e = err as Error & { status?: number };
      expect(e.status).toBe(403);
      expect(e.message).toBe('Only the original party Host can import this spreadsheet');
    }
  });

  it('rejects importing an already-active spreadsheet with 409', () => {
    const host = createDemoHostSession();
    try {
      mockStore.importParty(host, 'mock_sheet_tokyo26');
      expect.unreachable('Expected importParty to throw 409');
    } catch (err) {
      const e = err as Error & { status?: number };
      expect(e.status).toBe(409);
      expect(e.message).toBe('This spreadsheet is already imported');
    }
  });

  it('generates a new party code when original partyCode collides with an active party', () => {
    const host = createDemoHostSession();
    // Create a party and record its spreadsheetId, then delete it
    const first = mockStore.createParty(host, {
      title: 'Old Party',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });
    mockStore.deleteParty(first.partyCode, host);

    // Force-insert a collision at the same partyCode in localStorage mock DB
    const raw = JSON.parse(globalThis.localStorage.getItem('lets_party_mock_db_v2') ?? '{}');
    raw.parties[first.partyCode] = {
      ...raw.parties.TOKYO26,
      spreadsheetId: 'mock_sheet_collision',
      config: { ...raw.parties.TOKYO26.config, partyCode: first.partyCode },
    };
    globalThis.localStorage.setItem('lets_party_mock_db_v2', JSON.stringify(raw));

    const imported = mockStore.importParty(host, first.state.spreadsheetId);
    expect(imported.codeChanged).toBe(true);
    expect(imported.partyCode).not.toBe(first.partyCode);
    expect(imported.state.config.partyCode).toBe(imported.partyCode);
  });

  it('applies optional passcode when importing a historical spreadsheet', () => {
    const host = createDemoHostSession();
    const imported = mockStore.importParty(host, 'mock_sheet_osaka25', '9988');
    expect(imported.state.hasPasscode).toBe(true);
    expect(() => mockStore.getParty(imported.partyCode)).toThrowError('Passcode required');
    expect(mockStore.getParty(imported.partyCode, '9988').config.title).toBe('Osaka Food Tour');
  });

  it('redacts spreadsheetId and hostSub for guests while preserving them for the host', () => {
    const host = createDemoHostSession();
    const created = mockStore.createParty(host, {
      title: 'Private Sheet Party',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });

    const hostView = mockStore.getParty(created.partyCode, undefined, `google:${host.sub}`);
    expect(hostView.isHost).toBe(true);
    expect(hostView.spreadsheetId).toBe(`mock_sheet_${created.partyCode}`);
    expect(hostView.config.hostSub).toBe(host.sub);

    const guestView = mockStore.getParty(created.partyCode, undefined, 'guest:guest_token_abc');
    expect(guestView.isHost).toBe(false);
    expect(guestView.spreadsheetId).toBe('');
    expect(guestView.config.hostSub).toBe('');
  });

  it('revokes Service Account writer permission from Host Drive spreadsheet on delete (SEC-09)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            permissions: [
              { id: 'perm_owner', type: 'user', emailAddress: 'host@example.com', role: 'owner' },
              {
                id: 'perm_sa',
                type: 'user',
                emailAddress: 'bot@example.iam.gserviceaccount.com',
                role: 'writer',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    vi.stubGlobal('fetch', fetchMock);
    try {
      const revoked = await revokeServiceAccountAccessFromSpreadsheet(
        'drive_token_123',
        'sheet_abc_123',
        'bot@example.iam.gserviceaccount.com',
      );
      expect(revoked).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://www.googleapis.com/drive/v3/files/sheet_abc_123/permissions?fields=permissions(id,emailAddress,role,type)',
      );
      expect(fetchMock.mock.calls[1]?.[0]).toBe(
        'https://www.googleapis.com/drive/v3/files/sheet_abc_123/permissions/perm_sa',
      );
      expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'DELETE' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
