import { beforeEach, describe, expect, it } from 'vitest';
import {
  getRecentParties,
  recordRecentParty,
  removeRecentParty,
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

  it('redacts hostSub for guests while preserving it for the host', () => {
    const host = createDemoHostSession();
    const created = mockStore.createParty(host, {
      title: 'Private Party',
      dateMode: 'single',
      baseCurrency: 'HKD',
    });

    const hostView = mockStore.getParty(created.partyCode, undefined, `google:${host.sub}`);
    expect(hostView.isHost).toBe(true);
    expect(hostView.config.hostSub).toBe(host.sub);

    const guestView = mockStore.getParty(created.partyCode, undefined, 'guest:guest_token_abc');
    expect(guestView.isHost).toBe(false);
    expect(guestView.config.hostSub).toBe('');
  });
});
