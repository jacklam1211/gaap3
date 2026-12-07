import { POOL_PAYER_ID, type ComputedTransfer, type Expense, type Member, type MemberBalance, type PoolDeposit } from './types';

export interface PoolSummary {
  totalCollectedMinor: number;
  totalSpentMinor: number;
  remainingMinor: number;
  treasurerBalancesMinor: Record<string, number>;
  primaryTreasurerMemberId: string | null;
}

function resolvePrimaryTreasurerId(
  members: Member[],
  expenses: Expense[],
  poolDeposits: PoolDeposit[],
): string | null {
  const activeDeposits = poolDeposits.filter(
    (d) => !d.isDeleted && d.perPersonBaseMinor > 0 && d.contributorMemberIds.length > 0,
  );
  if (activeDeposits.length > 0) {
    return activeDeposits[activeDeposits.length - 1].treasurerMemberId;
  }
  const poolExpense = expenses.find(
    (e) => !e.isDeleted && e.baseAmountMinor > 0 && e.paidByMemberId === POOL_PAYER_ID,
  );
  if (poolExpense?.createdByMemberId) {
    return poolExpense.createdByMemberId;
  }
  return members.find((m) => m.isActive)?.memberId ?? members[0]?.memberId ?? null;
}

export function computePoolSummary(
  poolDeposits: PoolDeposit[] = [],
  expenses: Expense[] = [],
  members: Member[] = [],
): PoolSummary {
  const treasurerBalancesMinor: Record<string, number> = {};
  let totalCollectedMinor = 0;
  let totalSpentMinor = 0;

  for (const d of poolDeposits) {
    if (d.isDeleted || d.perPersonBaseMinor <= 0) continue;
    const uniqueContributors = Array.from(new Set(d.contributorMemberIds.filter(Boolean)));
    if (uniqueContributors.length === 0) continue;
    const collected = d.perPersonBaseMinor * uniqueContributors.length;
    totalCollectedMinor += collected;
    treasurerBalancesMinor[d.treasurerMemberId] =
      (treasurerBalancesMinor[d.treasurerMemberId] ?? 0) + collected;
  }

  const primaryTreasurerMemberId = resolvePrimaryTreasurerId(members, expenses, poolDeposits);

  for (const exp of expenses) {
    if (exp.isDeleted || exp.baseAmountMinor <= 0) continue;
    if (exp.paidByMemberId !== POOL_PAYER_ID) continue;
    totalSpentMinor += exp.baseAmountMinor;
    if (primaryTreasurerMemberId) {
      treasurerBalancesMinor[primaryTreasurerMemberId] =
        (treasurerBalancesMinor[primaryTreasurerMemberId] ?? 0) - exp.baseAmountMinor;
    }
  }

  return {
    totalCollectedMinor,
    totalSpentMinor,
    remainingMinor: totalCollectedMinor - totalSpentMinor,
    treasurerBalancesMinor,
    primaryTreasurerMemberId,
  };
}

/**
 * Splits `baseAmountMinor` across `splitMemberIds` in integer minor units.
 * Remainder pennies are distributed deterministically (putting `paidByMemberId` last
 * so the payer doesn't gain an extra penny unless everyone else already got one).
 * Invariant: sum of returned shares === baseAmountMinor.
 */
export function splitExpenseMinor(
  baseAmountMinor: number,
  splitMemberIds: string[],
  paidByMemberId: string,
): Record<string, number> {
  const uniqueIds = Array.from(new Set(splitMemberIds));
  if (uniqueIds.length === 0 || baseAmountMinor <= 0) {
    return {};
  }

  const ordered = [...uniqueIds].sort((a, b) => {
    if (a === paidByMemberId && b !== paidByMemberId) return 1;
    if (b === paidByMemberId && a !== paidByMemberId) return -1;
    return a.localeCompare(b);
  });

  const count = ordered.length;
  const baseShare = Math.floor(baseAmountMinor / count);
  const remainder = baseAmountMinor % count;

  const result: Record<string, number> = {};
  for (let i = 0; i < count; i++) {
    result[ordered[i]] = baseShare + (i < remainder ? 1 : 0);
  }
  return result;
}

/**
 * Computes total paid, total fair share, pool held, and net balance per member.
 * Includes any member referenced in active members, non-deleted expenses, or pool deposits.
 * Never emits POOL_PAYER_ID as a member row.
 */
export function computeMemberBalances(
  members: Member[],
  expenses: Expense[],
  poolDeposits: PoolDeposit[] = [],
): MemberBalance[] {
  const balanceMap = new Map<string, { paid: number; share: number; poolHeld: number }>();

  const ensure = (memberId: string) => {
    let entry = balanceMap.get(memberId);
    if (!entry) {
      entry = { paid: 0, share: 0, poolHeld: 0 };
      balanceMap.set(memberId, entry);
    }
    return entry;
  };

  for (const m of members) {
    if (m.isActive) {
      ensure(m.memberId);
    }
  }

  for (const d of poolDeposits) {
    if (d.isDeleted || d.perPersonBaseMinor <= 0) continue;
    const uniqueContributors = Array.from(new Set(d.contributorMemberIds.filter(Boolean)));
    if (uniqueContributors.length === 0) continue;

    for (const contributorId of uniqueContributors) {
      ensure(contributorId).paid += d.perPersonBaseMinor;
    }
    ensure(d.treasurerMemberId).poolHeld += d.perPersonBaseMinor * uniqueContributors.length;
  }

  const primaryTreasurerId = resolvePrimaryTreasurerId(members, expenses, poolDeposits);

  for (const exp of expenses) {
    if (exp.isDeleted || exp.baseAmountMinor <= 0) continue;
    const validSplitIds = exp.splitMemberIds.filter((id) => Boolean(id) && id !== POOL_PAYER_ID);
    if (validSplitIds.length === 0) continue;

    if (exp.paidByMemberId === POOL_PAYER_ID) {
      if (!primaryTreasurerId) continue;
      ensure(primaryTreasurerId).poolHeld -= exp.baseAmountMinor;
      const shares = splitExpenseMinor(exp.baseAmountMinor, validSplitIds, primaryTreasurerId);
      for (const [memberId, shareMinor] of Object.entries(shares)) {
        ensure(memberId).share += shareMinor;
      }
    } else {
      ensure(exp.paidByMemberId).paid += exp.baseAmountMinor;
      const shares = splitExpenseMinor(exp.baseAmountMinor, validSplitIds, exp.paidByMemberId);
      for (const [memberId, shareMinor] of Object.entries(shares)) {
        ensure(memberId).share += shareMinor;
      }
    }
  }

  return Array.from(balanceMap.entries()).map(([memberId, { paid, share, poolHeld }]) => ({
    memberId,
    totalPaidMinor: paid,
    totalShareMinor: share,
    ...(poolHeld !== 0 ? { poolHeldMinor: poolHeld } : {}),
    netMinor: paid - share - poolHeld,
  }));
}

/**
 * Default Mode: Simplified Debt (Minimum Transfers).
 * Uses an exact-match pass first, then greedy largest-creditor/largest-debtor matching.
 */
export function computeSimplifiedTransfers(
  members: Member[],
  expenses: Expense[],
  poolDeposits: PoolDeposit[] = [],
): ComputedTransfer[] {
  const balances = computeMemberBalances(members, expenses, poolDeposits);

  interface Bucket {
    memberId: string;
    amount: number;
  }

  let creditors: Bucket[] = balances
    .filter((b) => b.netMinor > 0)
    .map((b) => ({ memberId: b.memberId, amount: b.netMinor }));
  let debtors: Bucket[] = balances
    .filter((b) => b.netMinor < 0)
    .map((b) => ({ memberId: b.memberId, amount: -b.netMinor }));

  const transfers: ComputedTransfer[] = [];

  // Exact-match optimization pass
  creditors.sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));
  debtors.sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));

  for (const debtor of debtors) {
    if (debtor.amount === 0) continue;
    const exactCreditor = creditors.find((c) => c.amount === debtor.amount);
    if (exactCreditor) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: exactCreditor.memberId,
        amountMinor: debtor.amount,
      });
      debtor.amount = 0;
      exactCreditor.amount = 0;
    }
  }

  creditors = creditors
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));
  debtors = debtors
    .filter((d) => d.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.memberId.localeCompare(b.memberId));

  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transfer = Math.min(debtor.amount, creditor.amount);
    if (transfer > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amountMinor: transfer,
      });
    }
    debtor.amount -= transfer;
    creditor.amount -= transfer;
    if (debtor.amount === 0) i++;
    if (creditor.amount === 0) j++;
  }

  return transfers.sort((a, b) => b.amountMinor - a.amountMinor);
}

/**
 * Alternative Toggle View: Direct Pairwise Breakdown.
 * Nets direct obligations between each pair (A, B) directly from individual expenses.
 */
export function computePairwiseTransfers(
  members: Member[],
  expenses: Expense[],
  poolDeposits: PoolDeposit[] = [],
): ComputedTransfer[] {
  const activeIds = members.map((m) => m.memberId);
  const direct = new Map<string, number>(); // key: `${from}::${to}`

  const addObligation = (fromId: string, toId: string, amount: number) => {
    if (fromId === toId || amount <= 0) return;
    const key = `${fromId}::${toId}`;
    direct.set(key, (direct.get(key) ?? 0) + amount);
  };

  const activeDeposits = poolDeposits.filter((d) => !d.isDeleted && d.perPersonBaseMinor > 0);
  for (const d of activeDeposits) {
    const uniqueContributors = Array.from(new Set(d.contributorMemberIds.filter(Boolean)));
    for (const contributorId of uniqueContributors) {
      if (contributorId !== d.treasurerMemberId) {
        addObligation(d.treasurerMemberId, contributorId, d.perPersonBaseMinor);
      }
    }
  }

  const primaryTreasurerId = resolvePrimaryTreasurerId(members, expenses, poolDeposits);

  for (const exp of expenses) {
    if (exp.isDeleted || exp.baseAmountMinor <= 0) continue;
    const validSplitIds = exp.splitMemberIds.filter((id) => Boolean(id) && id !== POOL_PAYER_ID);
    if (validSplitIds.length === 0) continue;

    if (exp.paidByMemberId === POOL_PAYER_ID) {
      if (!primaryTreasurerId) continue;
      const shares = splitExpenseMinor(exp.baseAmountMinor, validSplitIds, primaryTreasurerId);
      for (const [memberId, shareMinor] of Object.entries(shares)) {
        if (memberId !== primaryTreasurerId) {
          addObligation(memberId, primaryTreasurerId, shareMinor);
        }
      }
    } else {
      const shares = splitExpenseMinor(exp.baseAmountMinor, validSplitIds, exp.paidByMemberId);
      for (const [memberId, shareMinor] of Object.entries(shares)) {
        if (memberId !== exp.paidByMemberId) {
          addObligation(memberId, exp.paidByMemberId, shareMinor);
        }
      }
    }
  }

  const allMemberIds = Array.from(
    new Set([
      ...activeIds,
      ...expenses
        .filter((e) => !e.isDeleted)
        .flatMap((e) => [
          ...(e.paidByMemberId !== POOL_PAYER_ID ? [e.paidByMemberId] : []),
          ...e.splitMemberIds.filter((id) => id !== POOL_PAYER_ID),
        ]),
      ...activeDeposits.flatMap((d) => [d.treasurerMemberId, ...d.contributorMemberIds]),
    ]),
  )
    .filter((id) => Boolean(id) && id !== POOL_PAYER_ID)
    .sort();

  const transfers: ComputedTransfer[] = [];
  for (let i = 0; i < allMemberIds.length; i++) {
    for (let j = i + 1; j < allMemberIds.length; j++) {
      const a = allMemberIds[i];
      const b = allMemberIds[j];
      const aOwesB = direct.get(`${a}::${b}`) ?? 0;
      const bOwesA = direct.get(`${b}::${a}`) ?? 0;
      const diff = aOwesB - bOwesA;
      if (diff > 0) {
        transfers.push({ fromMemberId: a, toMemberId: b, amountMinor: diff });
      } else if (diff < 0) {
        transfers.push({ fromMemberId: b, toMemberId: a, amountMinor: -diff });
      }
    }
  }

  return transfers.sort((a, b) => b.amountMinor - a.amountMinor);
}
