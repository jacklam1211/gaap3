import { useMemo, useState } from 'react';
import { Coins, Edit3, Lock, Plus, Receipt, Trash2 } from 'lucide-react';
import { formatMinor, formatOriginal } from '@shared/currencies';
import { computePoolSummary } from '@shared/settlement';
import {
  POOL_PAYER_ID,
  type Expense,
  type SquadState,
  type ReceiptChunkPayload,
} from '@shared/types';
import { useI18n } from '@/i18n';
import { CashPoolModal } from './CashPoolModal';
import { ExpenseFormModal } from './ExpenseFormModal';
import { ReceiptLightbox } from './ReceiptLightbox';

interface ExpensesTabProps {
  state: SquadState;
  currentMemberId: string | null;
  passcode?: string;
  onCreateExpense: (payload: {
    item: string;
    paidByMemberId: string;
    originalAmount: string;
    currency: string;
    fxRate: string;
    baseAmountMinor: number;
    splitMemberIds: string[];
    note: string;
    receipt?: ReceiptChunkPayload;
  }) => Promise<void>;
  onUpdateExpense: (expenseId: string, patch: Partial<Expense>) => Promise<void>;
  onDeleteExpense: (expenseId: string) => Promise<void>;
  onCreatePoolDeposit: (payload: {
    treasurerMemberId: string;
    perPersonBaseMinor: number;
    contributorMemberIds: string[];
    note: string;
  }) => Promise<void>;
  onDeletePoolDeposit: (depositId: string) => Promise<void>;
}

export function ExpensesTab({
  state,
  currentMemberId,
  passcode,
  onCreateExpense,
  onUpdateExpense,
  onDeleteExpense,
  onCreatePoolDeposit,
  onDeletePoolDeposit,
}: ExpensesTabProps) {
  const { t } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [poolModalOpen, setPoolModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [viewingReceiptId, setViewingReceiptId] = useState<string | null>(null);

  const isLocked = state.config.status === 'settling' || state.config.status === 'settled';
  const activeExpenses = state.expenses.filter((e) => !e.isDeleted);
  const activePoolDeposits = useMemo(
    () => (state.poolDeposits ?? []).filter((d) => !d.isDeleted),
    [state.poolDeposits],
  );
  const poolSummary = useMemo(
    () => computePoolSummary(activePoolDeposits, activeExpenses, state.members),
    [activePoolDeposits, activeExpenses, state.members],
  );
  const totalMinor = activeExpenses.reduce((sum, e) => sum + e.baseAmountMinor, 0);

  const memberName = (id: string) =>
    id === POOL_PAYER_ID
      ? t('poolPayerName')
      : state.members.find((m) => m.memberId === id)?.displayName ?? id;
  const treasurerName = poolSummary.primaryTreasurerMemberId
    ? memberName(poolSummary.primaryTreasurerMemberId)
    : '—';
  const hasPoolActivity = activePoolDeposits.length > 0 || poolSummary.totalSpentMinor > 0;

  return (
    <div className="space-y-4">
      {/* Airy Morning Total Spent Card */}
      <div className="flex items-center justify-between rounded-3xl border border-white bg-gradient-to-r from-[#EAF7F4] via-[#F4F9FC] to-[#FFF2EE] p-5 shadow-sm ring-1 ring-[#1E293B]/[0.06]">
        <div>
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('totalSpent')}
          </div>
          <div className="mt-1 text-2xl sm:text-3xl font-extrabold text-[#232B38] tabular-nums">
            {formatMinor(totalMinor, state.config.baseCurrency)}
          </div>
        </div>
        {!isLocked && (
          <button
            type="button"
            disabled={!currentMemberId}
            onClick={() => {
              setEditingExpense(null);
              setModalOpen(true);
            }}
            className="tap-pop inline-flex items-center gap-1.5 rounded-2xl bg-[#C2412B] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#A63521] disabled:opacity-40"
          >
            <Plus className="h-4 w-4 stroke-[2.75]" />
            <span>{t('addExpense')}</span>
          </button>
        )}
      </div>

      {/* Shared Cash Pool (夾公數) Strip */}
      {(hasPoolActivity || !isLocked) && (
        <div className="summer-card rounded-3xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#EAF7F4] text-[#27796A]">
              <Coins className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-[#232B38]">{t('poolCardTitle')}</span>
                {hasPoolActivity && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ${
                      poolSummary.remainingMinor < 0
                        ? 'bg-[#FFF2EE] text-[#A83825] border border-[#FFD8CC]'
                        : 'bg-[#EAF7F4] text-[#1E5E52] border border-[#BCE5DC]'
                    }`}
                  >
                    {poolSummary.remainingMinor < 0
                      ? t('poolOverspent', {
                          amount: formatMinor(
                            -poolSummary.remainingMinor,
                            state.config.baseCurrency,
                          ),
                        })
                      : `${t('poolRemaining')}: ${formatMinor(
                          poolSummary.remainingMinor,
                          state.config.baseCurrency,
                        )}`}
                  </span>
                )}
              </div>
              {hasPoolActivity ? (
                <div className="text-xs font-semibold text-[#5C6B7F] tabular-nums mt-0.5">
                  {t('poolHeldBy', { name: treasurerName })} · {t('poolCollected')}{' '}
                  {formatMinor(poolSummary.totalCollectedMinor, state.config.baseCurrency)} ·{' '}
                  {t('poolSpent')}{' '}
                  {formatMinor(poolSummary.totalSpentMinor, state.config.baseCurrency)}
                </div>
              ) : (
                <div className="text-xs font-semibold text-[#5C6B7F] mt-0.5">
                  {t('poolModalSub')}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={!currentMemberId}
            onClick={() => setPoolModalOpen(true)}
            className={`tap-pop shrink-0 rounded-2xl px-3.5 py-2 text-xs font-extrabold disabled:opacity-40 ${
              hasPoolActivity
                ? 'border border-[#BCE5DC] bg-[#EAF7F4] text-[#1E5E52] hover:bg-[#D8F0EA]'
                : 'bg-[#27796A] text-white hover:bg-[#1E5E52]'
            }`}
          >
            {hasPoolActivity
              ? isLocked
                ? t('poolManageBtn', { n: activePoolDeposits.length })
                : t('poolTopUpBtn')
              : t('poolSetupBtn')}
          </button>
        </div>
      )}

      {isLocked && (
        <div className="flex items-center gap-2 rounded-2xl border border-[#F6DF9F] bg-[#FEF6E0] px-4 py-3 text-xs font-bold text-[#8A5A10]">
          <Lock className="h-4 w-4 shrink-0" />
          <span>{t('expensesLockedNotice')}</span>
        </div>
      )}

      {activeExpenses.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#CBD5E1] bg-white/75 p-8 text-center text-sm font-semibold text-[#5C6B7F]">
          {t('noExpensesYet')}
        </div>
      ) : (
        <div className="space-y-2.5">
          {activeExpenses
            .slice()
            .reverse()
            .map((exp) => (
              <div
                key={exp.expenseId}
                className="summer-card rounded-2xl p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-extrabold text-[#232B38] truncate">{exp.item}</div>
                    <div className="text-xs font-semibold text-[#5C6B7F] mt-0.5 flex flex-wrap items-center gap-1.5">
                      {exp.paidByMemberId === POOL_PAYER_ID ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF7F4] border border-[#BCE5DC] px-2 py-0.5 text-[11px] font-extrabold text-[#1E5E52]">
                          <Coins className="h-3 w-3" />
                          <span>{t('poolPaidByText', { treasurer: treasurerName })}</span>
                        </span>
                      ) : (
                        <span>{t('paidByText', { name: memberName(exp.paidByMemberId) })}</span>
                      )}
                      <span>· {t('splitCountText', { n: exp.splitMemberIds.length })}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-extrabold text-[#232B38]">
                      {formatMinor(exp.baseAmountMinor, state.config.baseCurrency)}
                    </div>
                    {exp.currency !== state.config.baseCurrency && (
                      <div className="text-[11px] font-bold text-[#2F7AA3]">
                        {formatOriginal(exp.originalAmount, exp.currency)} ({exp.currency})
                      </div>
                    )}
                  </div>
                </div>

                {exp.note && <p className="text-xs text-[#5C6B7F]">{exp.note}</p>}

                <div className="flex items-center justify-between pt-1.5 border-t border-[#E2E8F0]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {exp.receiptId && (
                      <button
                        type="button"
                        onClick={() => setViewingReceiptId(exp.receiptId)}
                        className="tap-pop inline-flex items-center gap-1 rounded-xl bg-[#FFF2EE] border border-[#FFD8CC] px-2.5 py-1 text-xs font-extrabold text-[#A83825] hover:bg-[#FFE6DE]"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>{t('viewReceipt')}</span>
                      </button>
                    )}
                  </div>

                  {!isLocked && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingExpense(exp);
                          setModalOpen(true);
                        }}
                        className="tap-pop rounded-xl p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA] hover:text-[#232B38]"
                        title={t('edit')}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(t('deleteExpenseConfirm'))) {
                            onDeleteExpense(exp.expenseId);
                          }
                        }}
                        className="tap-pop rounded-xl p-1.5 text-[#5C6B7F] hover:bg-[#FFF2EE] hover:text-[#C2412B]"
                        title={t('delete')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}

      {modalOpen && currentMemberId && (
        <ExpenseFormModal
          baseCurrency={state.config.baseCurrency}
          members={state.members}
          currentMemberId={currentMemberId}
          hasActivePool={activePoolDeposits.length > 0}
          initialExpense={editingExpense}
          onSave={async (payload) => {
            if (editingExpense) {
              await onUpdateExpense(editingExpense.expenseId, payload);
            } else {
              await onCreateExpense(payload);
            }
          }}
          onClose={() => setModalOpen(false)}
        />
      )}

      {poolModalOpen && currentMemberId && (
        <CashPoolModal
          baseCurrency={state.config.baseCurrency}
          members={state.members}
          currentMemberId={currentMemberId}
          poolDeposits={state.poolDeposits ?? []}
          defaultTreasurerId={poolSummary.primaryTreasurerMemberId}
          isLocked={isLocked}
          onCreateDeposit={onCreatePoolDeposit}
          onDeleteDeposit={onDeletePoolDeposit}
          onClose={() => setPoolModalOpen(false)}
        />
      )}

      {viewingReceiptId && (
        <ReceiptLightbox
          squadCode={state.config.squadCode}
          receiptId={viewingReceiptId}
          passcode={passcode}
          onClose={() => setViewingReceiptId(null)}
        />
      )}
    </div>
  );
}
