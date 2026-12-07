import { useMemo, useState } from 'react';
import { ArrowRight, Check, CheckCircle2, Copy, Lock, PartyPopper, RotateCcw } from 'lucide-react';
import { formatMinor } from '@shared/currencies';
import {
  computeMemberBalances,
  computePairwiseTransfers,
  computePoolSummary,
  computeSimplifiedTransfers,
} from '@shared/settlement';
import { formatWhatsAppSummary } from '@shared/summaryFormatter';
import type { SquadState, SettlementMode, SettlementStatus } from '@shared/types';
import { useI18n } from '@/i18n';
import { copyToClipboard } from '@/utils/clipboard';
import { buildSquadInviteUrl } from '@/services/keyStore';

interface SettleTabProps {
  state: SquadState;
  currentMemberId: string | null;
  isHost: boolean;
  onFinalizeSettlements: (mode: SettlementMode) => Promise<void>;
  onReopenSquad: () => Promise<void>;
  onUpdateSettlementStatus: (settlementId: string, status: SettlementStatus) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function SettleTab({
  state,
  currentMemberId,
  isHost,
  onFinalizeSettlements,
  onReopenSquad,
  onUpdateSettlementStatus,
  onNotify,
}: SettleTabProps) {
  const { t, locale } = useI18n();
  const isLocked = state.config.status === 'settling' || state.config.status === 'settled';
  const [viewMode, setViewMode] = useState<SettlementMode>(state.config.settlementMode || 'simplified');
  const [busy, setBusy] = useState(false);

  const activeExpenses = useMemo(
    () => state.expenses.filter((e) => !e.isDeleted),
    [state.expenses],
  );
  const activePoolDeposits = useMemo(
    () => (state.poolDeposits ?? []).filter((d) => !d.isDeleted),
    [state.poolDeposits],
  );
  const poolSummary = useMemo(
    () => computePoolSummary(activePoolDeposits, activeExpenses, state.members),
    [activePoolDeposits, activeExpenses, state.members],
  );
  const balances = useMemo(
    () => computeMemberBalances(state.members, activeExpenses, activePoolDeposits),
    [state.members, activeExpenses, activePoolDeposits],
  );
  const simplifiedTransfers = useMemo(
    () => computeSimplifiedTransfers(state.members, activeExpenses, activePoolDeposits),
    [state.members, activeExpenses, activePoolDeposits],
  );
  const pairwiseTransfers = useMemo(
    () => computePairwiseTransfers(state.members, activeExpenses, activePoolDeposits),
    [state.members, activeExpenses, activePoolDeposits],
  );

  const memberName = (id: string) =>
    state.members.find((m) => m.memberId === id)?.displayName ?? id;

  const activePersistedChecklist =
    isLocked && state.settlements.length > 0 && viewMode === state.config.settlementMode;

  const displayTransfers = viewMode === 'simplified' ? simplifiedTransfers : pairwiseTransfers;

  const handleCopySummary = async () => {
    const url = buildSquadInviteUrl(state.config.squadCode);
    const text = formatWhatsAppSummary(state, viewMode, locale, url);
    const ok = await copyToClipboard(text);
    if (ok) onNotify(t('copied'));
    else window.prompt(t('copyManualPrompt'), text);
  };

  const handleFinalize = async () => {
    setBusy(true);
    try {
      await onFinalizeSettlements(viewMode);
    } finally {
      setBusy(false);
    }
  };

  const handleReopen = async () => {
    setBusy(true);
    try {
      await onReopenSquad();
    } finally {
      setBusy(false);
    }
  };

  const statusPill = (status: SettlementStatus) => {
    if (status === 'confirmed') {
      return (
        <span className="rounded-full border border-[#C1E9DF] bg-[#EAF7F4] px-2.5 py-0.5 text-[11px] font-bold text-[#1E5E52]">
          {t('statusConfirmed')}
        </span>
      );
    }
    if (status === 'paid') {
      return (
        <span className="rounded-full border border-[#C5E2F5] bg-[#EBF5FB] px-2.5 py-0.5 text-[11px] font-bold text-[#235A78]">
          {t('statusPaid')}
        </span>
      );
    }
    return (
      <span className="rounded-full border border-[#F6DF9F] bg-[#FEF6E0] px-2.5 py-0.5 text-[11px] font-bold text-[#8A5A10]">
        {t('statusPending')}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {state.config.status === 'settled' && (
        <div className="flex items-center gap-3 rounded-3xl border border-[#C1E9DF] bg-gradient-to-r from-[#EAF7F4] to-[#FEF6E0] p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#27796A] text-white shrink-0">
            <PartyPopper className="h-5 w-5" />
          </span>
          <div className="text-sm font-extrabold text-[#1E5E52]">{t('statusSettled')}</div>
        </div>
      )}

      {/* Member Balances */}
      <div className="summer-card rounded-3xl p-4 space-y-3">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
          {t('memberBalancesTitle')}
        </h3>
        {(poolSummary.totalCollectedMinor > 0 || poolSummary.totalSpentMinor > 0) &&
          poolSummary.primaryTreasurerMemberId && (
            <p className="rounded-xl bg-[#EAF7F4] border border-[#BCE5DC] px-3 py-2 text-xs font-semibold text-[#1E5E52]">
              {t('poolSettledNote', {
                name: memberName(poolSummary.primaryTreasurerMemberId),
              })}
            </p>
          )}
        <div className="divide-y divide-[#E2E8F0]">
          {balances.map((b) => (
            <div key={b.memberId} className="flex items-center justify-between py-2.5 text-sm">
              <div>
                <div className="font-extrabold text-[#232B38]">{memberName(b.memberId)}</div>
                <div className="text-[11px] text-[#5C6B7F] font-semibold tabular-nums">
                  {t('paidCol')}: {formatMinor(b.totalPaidMinor, state.config.baseCurrency)} ·{' '}
                  {t('shareCol')}: {formatMinor(b.totalShareMinor, state.config.baseCurrency)}
                  {b.poolHeldMinor ? (
                    <>
                      {' '}
                      · {t('poolHeldCol')}:{' '}
                      {formatMinor(b.poolHeldMinor, state.config.baseCurrency)}
                    </>
                  ) : null}
                </div>
              </div>
              <div className="text-right tabular-nums">
                {b.netMinor > 0 ? (
                  <span className="font-extrabold text-[#27796A]">
                    +{formatMinor(b.netMinor, state.config.baseCurrency)}
                  </span>
                ) : b.netMinor < 0 ? (
                  <span className="font-extrabold text-[#C2412B]">
                    {formatMinor(b.netMinor, state.config.baseCurrency)}
                  </span>
                ) : (
                  <span className="text-xs font-bold text-[#5C6B7F]">{t('settledLabel')}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Mode Toggle + Transfers */}
      <div className="summer-card rounded-3xl p-4 space-y-3">
        <div className="flex rounded-2xl bg-[#E8EEF5] p-1">
          <button
            type="button"
            onClick={() => setViewMode('simplified')}
            className={`flex-1 rounded-xl py-2 text-xs font-extrabold transition ${
              viewMode === 'simplified'
                ? 'bg-white text-[#C2412B] shadow-xs'
                : 'text-[#5C6B7F] hover:text-[#232B38]'
            }`}
          >
            {t('simplifiedMode')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('pairwise')}
            className={`flex-1 rounded-xl py-2 text-xs font-extrabold transition ${
              viewMode === 'pairwise'
                ? 'bg-white text-[#C2412B] shadow-xs'
                : 'text-[#5C6B7F] hover:text-[#232B38]'
            }`}
          >
            {t('pairwiseMode')}
          </button>
        </div>

        {!isLocked && (
          <p className="rounded-xl bg-[#FEF6E0] border border-[#F6DF9F] px-3 py-2 text-xs font-semibold text-[#8A5A10]">
            {t('readOnlyPreviewHint')}
          </p>
        )}

        {isLocked && viewMode !== state.config.settlementMode && (
          <p className="rounded-xl bg-[#F3F6FA] border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#5C6B7F]">
            {t('readOnlyBreakdownHint', {
              mode:
                state.config.settlementMode === 'simplified'
                  ? t('simplifiedMode')
                  : t('pairwiseMode'),
            })}
          </p>
        )}

        {activePersistedChecklist ? (
          <div className="space-y-2.5">
            {state.settlements.map((s) => (
              <div
                key={s.settlementId}
                className="rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-[#232B38]">
                    <span>{memberName(s.fromMemberId)}</span>
                    <ArrowRight className="h-4 w-4 text-[#C2412B]" />
                    <span>{memberName(s.toMemberId)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-[#232B38] tabular-nums">
                      {formatMinor(s.amountMinor, state.config.baseCurrency)}
                    </span>
                    {statusPill(s.status)}
                  </div>
                </div>

                {currentMemberId && (
                  <div className="flex gap-2">
                    {s.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettlementStatus(s.settlementId, 'paid')}
                        className="tap-pop flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#2F7AA3] py-1.5 text-xs font-bold text-white hover:bg-[#26678A]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{t('markPaid')}</span>
                      </button>
                    )}
                    {s.status === 'paid' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onUpdateSettlementStatus(s.settlementId, 'confirmed')}
                          className="tap-pop flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#27796A] py-1.5 text-xs font-bold text-white hover:bg-[#1F6357]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{t('confirmReceived')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateSettlementStatus(s.settlementId, 'pending')}
                          className="tap-pop rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-bold text-[#5C6B7F]"
                        >
                          {t('resetPending')}
                        </button>
                      </>
                    )}
                    {s.status === 'confirmed' && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettlementStatus(s.settlementId, 'pending')}
                        className="tap-pop rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-bold text-[#5C6B7F]"
                      >
                        {t('resetPending')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : displayTransfers.length === 0 ? (
          <div className="py-6 text-center text-sm font-extrabold text-[#27796A]">
            {t('noTransfersNeeded')}
          </div>
        ) : (
          <div className="space-y-2">
            {displayTransfers.map((tr, idx) => (
              <div
                key={`${tr.fromMemberId}-${tr.toMemberId}-${idx}`}
                className="flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3"
              >
                <div className="flex items-center gap-2 font-extrabold text-sm text-[#232B38]">
                  <span>{memberName(tr.fromMemberId)}</span>
                  <ArrowRight className="h-4 w-4 text-[#C2412B]" />
                  <span>{memberName(tr.toMemberId)}</span>
                </div>
                <span className="font-extrabold text-[#232B38] tabular-nums">
                  {formatMinor(tr.amountMinor, state.config.baseCurrency)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Host Lock/Reopen + Copy Summary */}
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={handleCopySummary}
          className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] py-3.5 text-sm font-extrabold text-[#1E5E52] hover:bg-[#D7F0E9]"
        >
          <Copy className="h-4 w-4" />
          <span>{t('copySummaryBtn')}</span>
        </button>

        {isHost && !isLocked && (
          <button
            type="button"
            disabled={busy}
            onClick={handleFinalize}
            className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#C2412B] py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521] disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            <span>{t('endSquadLockBtn')}</span>
          </button>
        )}

        {isHost && isLocked && (
          <button
            type="button"
            disabled={busy}
            onClick={handleReopen}
            className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white py-3 text-xs font-extrabold text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('reopenSquadBtn')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
