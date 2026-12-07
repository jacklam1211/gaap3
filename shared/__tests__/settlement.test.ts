import { describe, expect, it } from 'vitest';
import { convertToBaseMinor, formatMinor } from '../currencies';
import {
  computeMemberBalances,
  computePairwiseTransfers,
  computePoolSummary,
  computeSimplifiedTransfers,
  splitExpenseMinor,
} from '../settlement';
import { formatWhatsAppSummary } from '../summaryFormatter';
import { POOL_PAYER_ID, type Expense, type Member, type SquadState, type PoolDeposit } from '../types';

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
    const state: SquadState = {
      hasPasscode: false,
      hostName: 'Alice',
      config: {
        squadCode: 'BBQ999',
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

    const en = formatWhatsAppSummary(state, 'simplified', 'en', 'https://gaap3.pages.dev/s/BBQ999');
    expect(en).toContain('Rooftop BBQ');
    expect(en).toContain('Carol → Alice: HK$13.00 [Paid ✅]');
    expect(en).toContain('Bob → Alice: HK$4.00 [Pending]');

    const zh = formatWhatsAppSummary(state, 'simplified', 'zh-TW', 'https://gaap3.pages.dev/s/BBQ999');
    expect(zh).toContain('結算方案（簡化轉帳）');
    expect(zh).toContain('Carol → Alice: HK$13.00 [已付款 ✅]');
  });
});

describe('shared cash pool (夾公數) settlement', () => {
  const makeDeposit = (
    depositId: string,
    perPersonBaseMinor: number,
    overrides: Partial<PoolDeposit> = {},
  ): PoolDeposit => ({
    depositId,
    treasurerMemberId: 'A',
    perPersonBaseMinor,
    contributorMemberIds: ['A', 'B', 'C'],
    note: 'Pool deposit',
    createdByMemberId: 'A',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    isDeleted: false,
    ...overrides,
  });

  const makePoolExpense = (
    expenseId: string,
    baseAmountMinor: number,
    overrides: Partial<Expense> = {},
  ): Expense => ({
    expenseId,
    item: 'Shared pool item',
    paidByMemberId: POOL_PAYER_ID,
    originalAmount: String(baseAmountMinor / 100),
    currency: 'HKD',
    fxRate: '1',
    baseAmountMinor,
    splitMemberIds: ['A', 'B', 'C'],
    receiptId: '',
    note: '',
    createdByMemberId: 'A',
    createdAt: '2026-12-01T11:00:00.000Z',
    updatedAt: '2026-12-01T11:00:00.000Z',
    isDeleted: false,
    ...overrides,
  });

  it('refunds surplus equally when pool spends less than collected', () => {
    const members = makeABC();
    const deposits = [makeDeposit('pol_1', 1000)]; // total 3000 held by A
    const expenses = [makePoolExpense('e_pool1', 2100)]; // 700 each

    const summary = computePoolSummary(deposits, expenses, members);
    expect(summary.totalCollectedMinor).toBe(3000);
    expect(summary.totalSpentMinor).toBe(2100);
    expect(summary.remainingMinor).toBe(900);
    expect(summary.primaryTreasurerMemberId).toBe('A');

    const balances = computeMemberBalances(members, expenses, deposits);
    expect(balances.map((b) => b.memberId)).toEqual(['A', 'B', 'C']);
    expect(balances.reduce((s, b) => s + b.netMinor, 0)).toBe(0);
    expect(balances.find((b) => b.memberId === 'A')).toMatchObject({
      totalPaidMinor: 1000,
      totalShareMinor: 700,
      poolHeldMinor: 900,
      netMinor: -600,
    });
    expect(balances.find((b) => b.memberId === 'B')?.netMinor).toBe(300);
    expect(balances.find((b) => b.memberId === 'C')?.netMinor).toBe(300);

    const expected = [
      { fromMemberId: 'A', toMemberId: 'B', amountMinor: 300 },
      { fromMemberId: 'A', toMemberId: 'C', amountMinor: 300 },
    ];
    expect(computeSimplifiedTransfers(members, expenses, deposits)).toEqual(expected);
    expect(computePairwiseTransfers(members, expenses, deposits)).toEqual(expected);
  });

  it('produces zero transfers when pool remaining is exact zero', () => {
    const members = makeABC();
    const deposits = [makeDeposit('pol_1', 1000)];
    const expenses = [makePoolExpense('e_pool1', 3000)];

    const summary = computePoolSummary(deposits, expenses, members);
    expect(summary.remainingMinor).toBe(0);
    const balances = computeMemberBalances(members, expenses, deposits);
    expect(balances.every((b) => b.netMinor === 0)).toBe(true);
    expect(computeSimplifiedTransfers(members, expenses, deposits)).toEqual([]);
    expect(computePairwiseTransfers(members, expenses, deposits)).toEqual([]);
  });

  it('reimburses treasurer when pool overspends', () => {
    const members = makeABC();
    const deposits = [makeDeposit('pol_1', 1000)]; // 3000 collected
    const expenses = [makePoolExpense('e_pool1', 3600)]; // 1200 each -> A overspent 600

    const summary = computePoolSummary(deposits, expenses, members);
    expect(summary.remainingMinor).toBe(-600);

    const balances = computeMemberBalances(members, expenses, deposits);
    expect(balances.reduce((s, b) => s + b.netMinor, 0)).toBe(0);
    expect(balances.find((b) => b.memberId === 'A')).toMatchObject({
      poolHeldMinor: -600,
      netMinor: 400,
    });
    expect(balances.find((b) => b.memberId === 'B')?.netMinor).toBe(-200);
    expect(balances.find((b) => b.memberId === 'C')?.netMinor).toBe(-200);

    const expected = [
      { fromMemberId: 'B', toMemberId: 'A', amountMinor: 200 },
      { fromMemberId: 'C', toMemberId: 'A', amountMinor: 200 },
    ];
    expect(computeSimplifiedTransfers(members, expenses, deposits)).toEqual(expected);
    expect(computePairwiseTransfers(members, expenses, deposits)).toEqual(expected);
  });

  it('handles multi-round deposits, soft-deleted deposits, personal expenses, and summary formatter', () => {
    const members = makeABC();
    const deposits: PoolDeposit[] = [
      makeDeposit('pol_1', 1000),
      makeDeposit('pol_2', 500, { createdAt: '2026-12-01T12:00:00.000Z' }),
      makeDeposit('pol_del', 9999, { isDeleted: true }),
    ]; // active collected = 4500 (1500 each)
    const expenses: Expense[] = [
      makePoolExpense('e_pool', 3000), // 1000 each from pool; remaining pool = 1500 held by A
      {
        ...makePoolExpense('e_personal', 900),
        paidByMemberId: 'B', // B paid 900 personally -> 300 each
      },
    ];

    const balances = computeMemberBalances(members, expenses, deposits);
    expect(balances.reduce((s, b) => s + b.netMinor, 0)).toBe(0);
    // A: paid 1500, share 1300, poolHeld 1500 => net = -1300
    // B: paid 1500 + 900 = 2400, share 1300 => net = +1100
    // C: paid 1500, share 1300 => net = +200
    expect(balances.find((b) => b.memberId === 'A')?.netMinor).toBe(-1300);
    expect(balances.find((b) => b.memberId === 'B')?.netMinor).toBe(1100);
    expect(balances.find((b) => b.memberId === 'C')?.netMinor).toBe(200);

    const transfers = computeSimplifiedTransfers(members, expenses, deposits);
    expect(transfers).toEqual([
      { fromMemberId: 'A', toMemberId: 'B', amountMinor: 1100 },
      { fromMemberId: 'A', toMemberId: 'C', amountMinor: 200 },
    ]);

    const state: SquadState = {
      hasPasscode: false,
      hostName: 'Alice',
      config: {
        squadCode: 'POOL01',
        title: 'Pool Squad',
        description: '',
        hostSub: 'sub1',
        hostMemberId: 'A',
        status: 'active',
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
      members,
      availability: [],
      expenses,
      settlements: [],
      poolDeposits: deposits,
    };

    const summaryText = formatWhatsAppSummary(state, 'simplified', 'en', 'https://gaap3.pages.dev/s/POOL01');
    expect(summaryText).toContain('Alice → Bob: HK$11.00');
    expect(summaryText).toContain('Alice → Carol: HK$2.00');
    expect(summaryText).not.toContain(POOL_PAYER_ID);
  });
});
