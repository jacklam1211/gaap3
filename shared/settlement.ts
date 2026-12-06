import type { ComputedTransfer, Expense, Member, MemberBalance } from './types';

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
 * Computes total paid, total fair share, and net balance per member.
 * Includes any member referenced in active members OR non-deleted expenses.
 */
export function computeMemberBalances(members: Member[], expenses: Expense[]): MemberBalance[] {
  const balanceMap = new Map<string, { paid: number; share: number }>();

  const ensure = (memberId: string) => {
    let entry = balanceMap.get(memberId);
    if (!entry) {
      entry = { paid: 0, share: 0 };
      balanceMap.set(memberId, entry);
    }
    return entry;
  };

  for (const m of members) {
    if (m.isActive) {
      ensure(m.memberId);
    }
  }

  for (const exp of expenses) {
    if (exp.isDeleted || exp.baseAmountMinor <= 0) continue;
    const validSplitIds = exp.splitMemberIds.filter(Boolean);
    if (validSplitIds.length === 0) continue;

    ensure(exp.paidByMemberId).paid += exp.baseAmountMinor;
    const shares = splitExpenseMinor(exp.baseAmountMinor, validSplitIds, exp.paidByMemberId);
    for (const [memberId, shareMinor] of Object.entries(shares)) {
      ensure(memberId).share += shareMinor;
    }
  }

  return Array.from(balanceMap.entries()).map(([memberId, { paid, share }]) => ({
    memberId,
    totalPaidMinor: paid,
    totalShareMinor: share,
    netMinor: paid - share,
  }));
}

/**
 * Default Mode: Simplified Debt (Minimum Transfers).
 * Uses an exact-match pass first, then greedy largest-creditor/largest-debtor matching.
 */
export function computeSimplifiedTransfers(
  members: Member[],
  expenses: Expense[],
): ComputedTransfer[] {
  const balances = computeMemberBalances(members, expenses);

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
): ComputedTransfer[] {
  const activeIds = members.map((m) => m.memberId);
  const direct = new Map<string, number>(); // key: `${from}::${to}`

  const addObligation = (fromId: string, toId: string, amount: number) => {
    if (fromId === toId || amount <= 0) return;
    const key = `${fromId}::${toId}`;
    direct.set(key, (direct.get(key) ?? 0) + amount);
  };

  for (const exp of expenses) {
    if (exp.isDeleted || exp.baseAmountMinor <= 0) continue;
    const shares = splitExpenseMinor(exp.baseAmountMinor, exp.splitMemberIds, exp.paidByMemberId);
    for (const [memberId, shareMinor] of Object.entries(shares)) {
      if (memberId !== exp.paidByMemberId) {
        addObligation(memberId, exp.paidByMemberId, shareMinor);
      }
    }
  }

  const allMemberIds = Array.from(
    new Set([
      ...activeIds,
      ...expenses
        .filter((e) => !e.isDeleted)
        .flatMap((e) => [e.paidByMemberId, ...e.splitMemberIds]),
    ]),
  ).sort();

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
