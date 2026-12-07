import { useState, type FormEvent } from 'react';
import { Coins, Trash2, Users, X } from 'lucide-react';
import { convertToBaseMinor, formatMinor } from '@shared/currencies';
import type { Member, PoolDeposit } from '@shared/types';
import { useI18n } from '@/i18n';

interface CashPoolModalProps {
  baseCurrency: string;
  members: Member[];
  currentMemberId: string;
  poolDeposits: PoolDeposit[];
  defaultTreasurerId: string | null;
  isLocked: boolean;
  onCreateDeposit: (payload: {
    treasurerMemberId: string;
    perPersonBaseMinor: number;
    contributorMemberIds: string[];
    note: string;
  }) => Promise<void>;
  onDeleteDeposit: (depositId: string) => Promise<void>;
  onClose: () => void;
}

export function CashPoolModal({
  baseCurrency,
  members,
  currentMemberId,
  poolDeposits,
  defaultTreasurerId,
  isLocked,
  onCreateDeposit,
  onDeleteDeposit,
  onClose,
}: CashPoolModalProps) {
  const { t } = useI18n();
  const activeMembers = members.filter((m) => m.isActive);
  const activeDeposits = poolDeposits.filter((d) => !d.isDeleted);

  const [treasurerMemberId, setTreasurerMemberId] = useState(
    defaultTreasurerId || currentMemberId || activeMembers[0]?.memberId || '',
  );
  const [perPersonAmount, setPerPersonAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const perPersonNum = Number(perPersonAmount);
  const perPersonMinor =
    Number.isFinite(perPersonNum) && perPersonNum > 0
      ? convertToBaseMinor(perPersonNum, 1, baseCurrency)
      : 0;
  const totalMinor = perPersonMinor * activeMembers.length;

  const memberName = (id: string) =>
    members.find((m) => m.memberId === id)?.displayName ?? id;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isLocked || saving || perPersonMinor <= 0 || !treasurerMemberId || activeMembers.length === 0) {
      return;
    }
    setSaving(true);
    try {
      await onCreateDeposit({
        treasurerMemberId,
        perPersonBaseMinor: perPersonMinor,
        contributorMemberIds: activeMembers.map((m) => m.memberId),
        note: note.trim(),
      });
      setPerPersonAmount('');
      setNote('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#EAF7F4] text-[#27796A]">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#232B38]">{t('poolModalTitle')}</h2>
              <p className="text-xs font-semibold text-[#5C6B7F]">{t('poolModalSub')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
            aria-label={t('close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isLocked && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#232B38]">
                  {t('poolTreasurerLabel')}
                </label>
                <select
                  value={treasurerMemberId}
                  onChange={(e) => setTreasurerMemberId(e.target.value)}
                  className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38]"
                >
                  {activeMembers.map((m) => (
                    <option key={m.memberId} value={m.memberId}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#232B38]">
                  {t('poolPerPersonLabel', { currency: baseCurrency })} *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={perPersonAmount}
                  onChange={(e) => setPerPersonAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm font-extrabold text-[#232B38] tabular-nums focus:border-[#27796A] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-2xl border border-[#BCE5DC] bg-[#EAF7F4] px-4 py-3 space-y-1">
              <div className="flex items-center justify-between text-xs font-extrabold text-[#1E5E52]">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  <span>{t('poolContributorsLabel', { n: activeMembers.length })}</span>
                </span>
                <span className="tabular-nums">
                  {t('poolTotalPreview', {
                    amount: formatMinor(totalMinor, baseCurrency),
                  })}
                </span>
              </div>
              <p className="text-[11px] font-semibold text-[#1E5E52]/80">
                {t('poolContributorsHint')}
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#232B38]">
                {t('poolNoteLabel')}
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={200}
                placeholder={t('poolNotePlaceholder')}
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#27796A] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={saving || perPersonMinor <= 0 || !treasurerMemberId || activeMembers.length === 0}
              className="tap-pop w-full rounded-2xl bg-[#27796A] py-3 text-sm font-extrabold text-white shadow-sm hover:bg-[#1E5E52] disabled:opacity-40"
            >
              {saving ? t('saving') : t('poolSaveBtn')}
            </button>
          </form>
        )}

        {activeDeposits.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
            <h3 className="text-xs font-extrabold text-[#232B38]">{t('poolHistoryTitle')}</h3>
            <div className="divide-y divide-[#E2E8F0]">
              {activeDeposits.map((d) => {
                const count = d.contributorMemberIds.length;
                const total = d.perPersonBaseMinor * count;
                return (
                  <div key={d.depositId} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-[#232B38] tabular-nums">
                        {t('poolRoundSummary', {
                          perPerson: formatMinor(d.perPersonBaseMinor, baseCurrency),
                          count,
                          total: formatMinor(total, baseCurrency),
                        })}
                      </div>
                      <div className="text-xs font-semibold text-[#5C6B7F]">
                        {t('poolHeldBy', { name: memberName(d.treasurerMemberId) })}
                        {d.note ? ` · ${d.note}` : ''}
                      </div>
                    </div>
                    {!isLocked && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          if (!window.confirm(t('poolDeleteDepositConfirm'))) return;
                          setSaving(true);
                          try {
                            await onDeleteDeposit(d.depositId);
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="tap-pop rounded-xl p-1.5 text-[#5C6B7F] hover:bg-[#FFF2EE] hover:text-[#C2412B] disabled:opacity-40"
                        title={t('delete')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
