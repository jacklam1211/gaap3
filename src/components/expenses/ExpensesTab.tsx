import { useState } from 'react';
import { Edit3, Lock, Plus, Receipt, Trash2 } from 'lucide-react';
import { formatMinor, formatOriginal } from '@shared/currencies';
import type { Expense, PartyState, ReceiptChunkPayload } from '@shared/types';
import { useI18n } from '@/i18n';
import { ExpenseFormModal } from './ExpenseFormModal';
import { ReceiptLightbox } from './ReceiptLightbox';

interface ExpensesTabProps {
  state: PartyState;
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
}

export function ExpensesTab({
  state,
  currentMemberId,
  passcode,
  onCreateExpense,
  onUpdateExpense,
  onDeleteExpense,
}: ExpensesTabProps) {
  const { t } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [viewingReceiptId, setViewingReceiptId] = useState<string | null>(null);

  const isLocked = state.config.status === 'settling' || state.config.status === 'settled';
  const activeExpenses = state.expenses.filter((e) => !e.isDeleted);
  const totalMinor = activeExpenses.reduce((sum, e) => sum + e.baseAmountMinor, 0);

  const memberName = (id: string) =>
    state.members.find((m) => m.memberId === id)?.displayName ?? id;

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
                    <div className="text-xs font-semibold text-[#5C6B7F] mt-0.5">
                      {t('paidByText', { name: memberName(exp.paidByMemberId) })} ·{' '}
                      {t('splitCountText', { n: exp.splitMemberIds.length })}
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

      {viewingReceiptId && (
        <ReceiptLightbox
          partyCode={state.config.partyCode}
          receiptId={viewingReceiptId}
          passcode={passcode}
          onClose={() => setViewingReceiptId(null)}
        />
      )}
    </div>
  );
}
