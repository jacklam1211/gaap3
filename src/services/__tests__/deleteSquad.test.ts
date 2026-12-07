import { beforeEach, describe, expect, it } from 'vitest';
import {
  getRecentSquads,
  recordRecentSquad,
  removeRecentSquad,
} from '../apiClient';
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

describe('deleteSquad', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('removes an owned squad, clears its passcode and receipts, and returns 404 afterwards', () => {
    const host = createDemoHostSession();
    const { squadCode, state } = mockStore.createSquad(host, {
      title: 'Beach Picnic',
      dateMode: 'confirmed',
      confirmedStartDate: '2026-12-28',
      confirmedEndDate: '2026-12-28',
      baseCurrency: 'HKD',
      passcode: '1234',
    });

    const exp = mockStore.createExpense(squadCode, {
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
    expect(mockStore.getMySquads(host).some((p) => p.squadCode === squadCode)).toBe(true);

    mockStore.deleteSquad(squadCode.toLowerCase(), host);

    expect(mockStore.getMySquads(host).some((p) => p.squadCode === squadCode)).toBe(false);
    expect(mockStore.getSeedSquadSummaries().some((p) => p.squadCode === squadCode)).toBe(false);
    expect(mockStore.getReceiptDataUrl(exp.receiptId)).toBe('');
    expect(() => mockStore.getSquad(squadCode)).toThrowError('Squad not found');
  });

  it('rejects deletion by a non-host and preserves the squad', () => {
    const host = createDemoHostSession();
    const { squadCode } = mockStore.createSquad(host, {
      title: 'Host Only Squad',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });

    const otherUser = { ...host, sub: 'other_google_sub', name: 'Other' };
    expect(() => mockStore.deleteSquad(squadCode, otherUser)).toThrowError(
      'Only the squad Host can delete this squad',
    );
    expect(mockStore.getSquad(squadCode).config.title).toBe('Host Only Squad');
  });

  it('throws 404 when deleting a squad that does not exist', () => {
    const host = createDemoHostSession();
    try {
      mockStore.deleteSquad('MISSING99', host);
      expect.unreachable('Expected deleteSquad to throw');
    } catch (err) {
      expect((err as Error & { status?: number }).status).toBe(404);
    }
  });

  it('removeRecentSquad removes the target squad case-insensitively', () => {
    recordRecentSquad({
      squadCode: 'TOKYO26',
      title: 'Tokyo',
      hostName: 'Alex',
      visitedAt: '2026-12-01T00:00:00.000Z',
    });
    recordRecentSquad({
      squadCode: 'BBQ999',
      title: 'BBQ',
      hostName: 'Alex',
      visitedAt: '2026-12-02T00:00:00.000Z',
    });

    removeRecentSquad('tokyo26');

    const remaining = getRecentSquads();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.squadCode).toBe('BBQ999');
  });

  it('redacts hostSub for guests while preserving it for the host', () => {
    const host = createDemoHostSession();
    const created = mockStore.createSquad(host, {
      title: 'Private Squad',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });

    const hostView = mockStore.getSquad(created.squadCode, undefined, `google:${host.sub}`);
    expect(hostView.isHost).toBe(true);
    expect(hostView.config.hostSub).toBe(host.sub);

    const guestView = mockStore.getSquad(created.squadCode, undefined, 'guest:guest_token_abc');
    expect(guestView.isHost).toBe(false);
    expect(guestView.config.hostSub).toBe('');
  });
});
