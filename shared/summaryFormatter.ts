import { formatMinor } from './currencies';
import { computePairwiseTransfers, computeSimplifiedTransfers } from './settlement';
import type { Locale, SquadState, SettlementMode, SettlementStatus } from './types';

function statusBadge(status: SettlementStatus, locale: Locale): string {
  if (locale === 'zh-TW') {
    if (status === 'confirmed') return '已確認 ✅';
    if (status === 'paid') return '已付款 ✅';
    return '未付款';
  }
  if (status === 'confirmed') return 'Confirmed ✅';
  if (status === 'paid') return 'Paid ✅';
  return 'Pending';
}

export function formatWhatsAppSummary(
  state: SquadState,
  mode: SettlementMode,
  locale: Locale,
  squadUrl: string,
): string {
  const { config, members, expenses, settlements, poolDeposits = [] } = state;
  const memberName = (id: string) =>
    members.find((m) => m.memberId === id)?.displayName ?? id;

  const activeExpenses = expenses.filter((e) => !e.isDeleted);
  const totalMinor = activeExpenses.reduce((sum, e) => sum + e.baseAmountMinor, 0);
  const activeMembersCount = members.filter((m) => m.isActive).length;

  const hasConfirmedDate = Boolean(config.confirmedStartDate);
  const dateLabel = hasConfirmedDate
    ? config.confirmedEndDate && config.confirmedEndDate !== config.confirmedStartDate
      ? `${config.confirmedStartDate} – ${config.confirmedEndDate}`
      : config.confirmedStartDate
    : locale === 'zh-TW'
      ? '待定'
      : 'TBD';

  const usePersisted =
    settlements.length > 0 && settlements[0].mode === mode && (config.status === 'settling' || config.status === 'settled');

  const lines: string[] = [];

  if (locale === 'zh-TW') {
    lines.push(`✓ gaap3 — ${config.title}`);
    lines.push(`📅 日期：${dateLabel}`);
    lines.push(
      `💰 總開支：${formatMinor(totalMinor, config.baseCurrency)}（${activeMembersCount} 人）`,
    );
    lines.push('');
    lines.push(
      mode === 'simplified' ? '💸 結算方案（簡化轉帳）：' : '💸 結算方案（逐筆對帳）：',
    );
  } else {
    lines.push(`✓ gaap3 — ${config.title}`);
    lines.push(`📅 Dates: ${dateLabel}`);
    lines.push(
      `💰 Total Spent: ${formatMinor(totalMinor, config.baseCurrency)} (${activeMembersCount} people)`,
    );
    lines.push('');
    lines.push(
      mode === 'simplified'
        ? '💸 Settlement Plan (Simplified):'
        : '💸 Settlement Plan (Pairwise Breakdown):',
    );
  }

  if (usePersisted) {
    for (const s of settlements) {
      lines.push(
        `• ${memberName(s.fromMemberId)} → ${memberName(s.toMemberId)}: ${formatMinor(s.amountMinor, config.baseCurrency)} [${statusBadge(s.status, locale)}]`,
      );
    }
  } else {
    const computed =
      mode === 'simplified'
        ? computeSimplifiedTransfers(members, expenses, poolDeposits)
        : computePairwiseTransfers(members, expenses, poolDeposits);
    if (computed.length === 0) {
      lines.push(locale === 'zh-TW' ? '• 無需轉帳 🎉' : '• All settled, no transfers needed 🎉');
    } else {
      for (const t of computed) {
        lines.push(
          `• ${memberName(t.fromMemberId)} → ${memberName(t.toMemberId)}: ${formatMinor(t.amountMinor, config.baseCurrency)}`,
        );
      }
    }
  }

  lines.push('');
  lines.push(
    locale === 'zh-TW'
      ? `🔗 查看收據及明細：${squadUrl}`
      : `🔗 View receipts & details: ${squadUrl}`,
  );

  return lines.join('\n');
}
