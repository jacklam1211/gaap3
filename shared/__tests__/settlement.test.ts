import { describe, expect, it } from 'vitest';
import { convertToBaseMinor, formatMinor } from '../currencies';
import {
  computeMemberBalances,
  computePairwiseTransfers,
  computeSimplifiedTransfers,
  splitExpenseMinor,
} from '../settlement';
import { formatWhatsAppSummary } from '../summaryFormatter';
import type { Expense, Member, PartyState } from '../types';

function makeABC(): Member[] {
  return [
    { memberId: 'A', displayName: 'Alice', isHost: true, avatarColor: '#FF6B4A', joinedAt: '', isActive: true },
    { memberId: 'B', displayName: 'Bob', isHost: false, avatarColor: '#3B82F6', joinedAt: '', isActive: true },
    { memberId: 'C', displayName: 'Carol', isHost: false, avatarColor: '#10B981', joinedAt: '', isActive: true },
  ];
}

function makeExpensesABC(): Expense[] {
  return [
    {
      expenseId: 'e1',
      item: 'BBQ Meat',
      paidByMemberId: 'A',
      originalAmount: '30',
      currency: 'HKD',
      fxRate: '1',
      baseAmountMinor: 3000,
      splitMemberIds: ['A', 'B', 'C'],
      receiptId: '',
      note: '',
      createdByMemberId: 'A',
      createdAt: '',
      updatedAt: '',
      isDeleted: false,
    },
    {
      expenseId: 'e2',
      item: 'Drinks',
      paidByMemberId: 'B',
      originalAmount: '9',
      currency: 'HKD',
      fxRate: '1',
      baseAmountMinor: 900,
      splitMemberIds: ['A', 'B', 'C'],
      receiptId: '',
      note: '',
      createdByMemberId: 'B',
      createdAt: '',
      updatedAt: '',
      isDeleted: false,
    },
  ];
}

describe('settlement math (A=$30, B=$9, C=$0)', () => {
  it('computes net balances accurately', () => {
    const balances = computeMemberBalances(makeABC(), makeExpensesABC());
    const byId = Object.fromEntries(balances.map((b) => [b.memberId, b]));
    expect(byId.A.netMinor).toBe(1700);
    expect(byId.B.netMinor).toBe(-400);
    expect(byId.C.netMinor).toBe(-1300);
  });

  it('computes simplified transfers (2 transfers: C->A $13, B->A $4)', () => {
    const transfers = computeSimplifiedTransfers(makeABC(), makeExpensesABC());
    expect(transfers).toEqual([
      { fromMemberId: 'C', toMemberId: 'A', amountMinor: 1300 },
      { fromMemberId: 'B', toMemberId: 'A', amountMinor: 400 },
    ]);
  });

  it('computes pairwise breakdown (3 transfers: C->A $10, B->A $7, C->B $3)', () => {
    const transfers = computePairwiseTransfers(makeABC(), makeExpensesABC());
    expect(transfers).toEqual([
      { fromMemberId: 'C', toMemberId: 'A', amountMinor: 1000 },
      { fromMemberId: 'B', toMemberId: 'A', amountMinor: 700 },
      { fromMemberId: 'C', toMemberId: 'B', amountMinor: 300 },
    ]);
  });
});

describe('penny-exact splitting & multi-currency conversion', () => {
  it('splits odd cents deterministically with zero drift', () => {
    const shares = splitExpenseMinor(1000, ['A', 'B', 'C'], 'A');
    const sum = Object.values(shares).reduce((a, b) => a + b, 0);
    expect(sum).toBe(1000);
    // Payer A is placed last, so B receives the extra penny
    expect(shares).toEqual({ B: 334, C: 333, A: 333 });
  });

  it('converts JPY to HKD minor units and formats properly', () => {
    const minor = convertToBaseMinor(4500, 0.052, 'HKD');
    expect(minor).toBe(23400);
    expect(formatMinor(minor, 'HKD')).toBe('HK$234.00');
    expect(formatMinor(4500, 'JPY')).toBe('¥4,500');
  });

  it('ignores soft-deleted expenses and respects subset splits', () => {
    const members = makeABC();
    const expenses: Expense[] = [
      ...makeExpensesABC(),
      {
        expenseId: 'e3',
        item: 'Deleted item',
        paidByMemberId: 'C',
        originalAmount: '50',
        currency: 'HKD',
        fxRate: '1',
        baseAmountMinor: 5000,
        splitMemberIds: ['A', 'B', 'C'],
        receiptId: '',
        note: '',
        createdByMemberId: 'C',
        createdAt: '',
        updatedAt: '',
        isDeleted: true,
      },
    ];
    expect(computeSimplifiedTransfers(members, expenses)).toEqual([
      { fromMemberId: 'C', toMemberId: 'A', amountMinor: 1300 },
      { fromMemberId: 'B', toMemberId: 'A', amountMinor: 400 },
    ]);
  });
});

describe('formatWhatsAppSummary', () => {
  it('formats English and Traditional Chinese summaries cleanly', () => {
    const state: PartyState = {
      spreadsheetId: 'sheet1',
      hasPasscode: false,
      hostName: 'Alice',
      config: {
        partyCode: 'BBQ999',
        title: 'Rooftop BBQ',
        description: '',
        hostSub: 'sub1',
        hostMemberId: 'A',
        status: 'settling',
        dateMode: 'confirmed',
        candidateStartDate: '',
        candidateEndDate: '',
        targetDurationDays: 0,
        confirmedStartDate: '2026-12-20',
        confirmedEndDate: '2026-12-20',
        baseCurrency: 'HKD',
        settlementMode: 'simplified',
        createdAt: '',
        updatedAt: '',
      },
      members: makeABC(),
      availability: [],
      expenses: makeExpensesABC(),
      settlements: [
        {
          settlementId: 's1',
          fromMemberId: 'C',
          toMemberId: 'A',
          amountMinor: 1300,
          mode: 'simplified',
          status: 'paid',
          markedByMemberId: 'C',
          markedAt: '',
          note: '',
        },
        {
          settlementId: 's2',
          fromMemberId: 'B',
          toMemberId: 'A',
          amountMinor: 400,
          mode: 'simplified',
          status: 'pending',
          markedByMemberId: '',
          markedAt: '',
          note: '',
        },
      ],
    };

    const en = formatWhatsAppSummary(state, 'simplified', 'en', 'https://letsparty.pages.dev/p/BBQ999');
    expect(en).toContain('Rooftop BBQ');
    expect(en).toContain('Carol → Alice: HK$13.00 [Paid ✅]');
    expect(en).toContain('Bob → Alice: HK$4.00 [Pending]');

    const zh = formatWhatsAppSummary(state, 'simplified', 'zh-TW', 'https://letsparty.pages.dev/p/BBQ999');
    expect(zh).toContain('結算方案（簡化轉帳）');
    expect(zh).toContain('Carol → Alice: HK$13.00 [已付款 ✅]');
  });
});
