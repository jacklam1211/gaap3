import { useEffect, useState } from 'react';
import { Camera, RefreshCw, Trash2, X } from 'lucide-react';
import {
  CURRENCY_META,
  SUPPORTED_CURRENCIES,
  convertToBaseMinor,
  formatMinor,
} from '@shared/currencies';
import { POOL_PAYER_ID, type Expense, type Member, type ReceiptChunkPayload } from '@shared/types';
import { useI18n } from '@/i18n';
import { apiClient } from '@/services/apiClient';
import { compressReceiptImage } from '@/services/receiptCompressor';

interface ExpenseFormModalProps {
  baseCurrency: string;
  members: Member[];
  currentMemberId: string;
  hasActivePool?: boolean;
  initialExpense: Expense | null;
  onSave: (payload: {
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
  onClose: () => void;
}

export function ExpenseFormModal({
  baseCurrency,
  members,
  currentMemberId,
  hasActivePool = false,
  initialExpense,
  onSave,
  onClose,
}: ExpenseFormModalProps) {
  const { t, locale } = useI18n();
  const activeMembers = members.filter((m) => m.isActive);

  const [item, setItem] = useState(initialExpense?.item ?? '');
  const [paidByMemberId, setPaidByMemberId] = useState(
    initialExpense?.paidByMemberId ?? currentMemberId,
  );
  const [originalAmount, setOriginalAmount] = useState(initialExpense?.originalAmount ?? '');
  const [currency, setCurrency] = useState(initialExpense?.currency ?? baseCurrency);
  const [fxRate, setFxRate] = useState(initialExpense?.fxRate ?? '1');
  const [loadingFx, setLoadingFx] = useState(false);

  const [splitIds, setSplitIds] = useState<Set<string>>(
    () =>
      new Set(
        initialExpense?.splitMemberIds ?? activeMembers.map((m) => m.memberId),
      ),
  );
  const [note, setNote] = useState(initialExpense?.note ?? '');

  const [compressing, setCompressing] = useState(false);
  const [receiptPayload, setReceiptPayload] = useState<ReceiptChunkPayload | undefined>(undefined);
  const [receiptPreview, setReceiptPreview] = useState('');
  const [receiptKb, setReceiptKb] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fetchFx = async (fromCur: string) => {
    if (fromCur === baseCurrency) {
      setFxRate('1');
      return;
    }
    setLoadingFx(true);
    try {
      const res = await apiClient.getFx(fromCur, baseCurrency);
      setFxRate(res.rate);
    } catch {
      // Allow manual entry if FX API fails
    } finally {
      setLoadingFx(false);
    }
  };

  useEffect(() => {
    if (!initialExpense && currency !== baseCurrency) {
      fetchFx(currency);
    }
  }, [currency]);

  const parsedOriginal = Number.parseFloat(originalAmount) || 0;
  const parsedFx = Number.parseFloat(fxRate) || 0;
  const baseAmountMinor = convertToBaseMinor(parsedOriginal, parsedFx, baseCurrency);

  const toggleSplitMember = (id: string) => {
    setSplitIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      setReceiptPayload(compressed.payload);
      setReceiptPreview(compressed.previewDataUrl);
      setReceiptKb(compressed.kb);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress image');
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item.trim() || baseAmountMinor <= 0 || splitIds.size === 0) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        item: item.trim(),
        paidByMemberId,
        originalAmount: originalAmount.trim(),
        currency,
        fxRate: fxRate.trim() || '1',
        baseAmountMinor,
        splitMemberIds: Array.from(splitIds),
        note: note.trim(),
        receipt: receiptPayload,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-[#232B38]">
            {initialExpense ? t('editExpense') : t('addExpense')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#232B38]">{t('itemLabel')} *</label>
            <input
              type="text"
              required
              value={item}
              onChange={(e) => setItem(e.target.value)}
              placeholder={t('itemPlaceholder')}
              className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#232B38]">{t('paidByLabel')}</label>
              <select
                value={paidByMemberId}
                onChange={(e) => setPaidByMemberId(e.target.value)}
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38]"
              >
                {(hasActivePool || initialExpense?.paidByMemberId === POOL_PAYER_ID) && (
                  <option value={POOL_PAYER_ID}>{t('poolPayerName')}</option>
                )}
                {activeMembers.map((m) => (
                  <option key={m.memberId} value={m.memberId}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#232B38]">{t('currencyLabel')}</label>
              <select
                value={currency}
                onChange={(e) => {
                  const next = e.target.value;
                  setCurrency(next);
                  if (next === baseCurrency) setFxRate('1');
                }}
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38]"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c} ({locale === 'zh-TW' ? CURRENCY_META[c].nameZh : CURRENCY_META[c].symbol})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#232B38]">{t('amountLabel')} *</label>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={originalAmount}
                onChange={(e) => setOriginalAmount(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-2.5 text-sm font-extrabold text-[#232B38] tabular-nums"
              />
            </div>

            {currency !== baseCurrency && (
              <div className="space-y-1">
                <label className="block text-xs font-bold text-[#232B38]">
                  {t('fxRateLabel', { from: currency, to: baseCurrency })}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={fxRate}
                    onChange={(e) => setFxRate(e.target.value)}
                    className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={loadingFx}
                    onClick={() => fetchFx(currency)}
                    className="tap-pop rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] px-2.5 text-xs font-bold text-[#A83825]"
                    title={t('fetchFxBtn')}
                  >
                    <RefreshCw className={`h-4 w-4 ${loadingFx ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {currency !== baseCurrency && baseAmountMinor > 0 && (
            <div className="rounded-xl bg-[#EBF5FB] border border-[#C5E2F5] px-3 py-2 text-xs font-extrabold text-[#235A78] tabular-nums">
              {t('convertedPreview', { amount: formatMinor(baseAmountMinor, baseCurrency) })}
            </div>
          )}

          {/* Split participants */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#232B38]">
                {t('splitAmongLabel', { n: splitIds.size })}
              </label>
              <div className="flex gap-2 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setSplitIds(new Set(activeMembers.map((m) => m.memberId)))}
                  className="text-[#C2412B] hover:underline"
                >
                  {t('selectAll')}
                </button>
                <button
                  type="button"
                  onClick={() => setSplitIds(new Set())}
                  className="text-[#5C6B7F] hover:underline"
                >
                  {t('selectNone')}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeMembers.map((m) => {
                const selected = splitIds.has(m.memberId);
                return (
                  <button
                    key={m.memberId}
                    type="button"
                    onClick={() => toggleSplitMember(m.memberId)}
                    className={`tap-pop rounded-full px-3 py-1.5 text-xs font-extrabold border ${
                      selected
                        ? 'border-[#C2412B] bg-[#FFF2EE] text-[#A83825]'
                        : 'border-[#E2E8F0] bg-white text-[#5C6B7F]'
                    }`}
                  >
                    {m.displayName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Note */}
          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#232B38]">
              {t('noteLabel')} ({t('optional')})
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('notePlaceholder')}
              className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-2 text-sm text-[#232B38] placeholder:text-[#7D8B9E]"
            />
          </div>

          {/* Receipt upload */}
          {!initialExpense && (
            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#232B38]">
                {t('receiptLabel')} ({t('optional')})
              </label>

              {receiptPreview ? (
                <div className="flex items-center gap-3 rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] p-3">
                  <img
                    src={receiptPreview}
                    alt="Receipt preview"
                    className="h-14 w-14 rounded-xl object-cover border border-white shadow-xs"
                  />
                  <div className="flex-1 text-xs font-extrabold text-[#1E5E52]">
                    {t('receiptReady', { kb: receiptKb })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptPayload(undefined);
                      setReceiptPreview('');
                    }}
                    className="rounded-xl p-2 text-[#C2412B] hover:bg-[#FFF2EE]"
                    title={t('removeReceipt')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <label className="tap-pop flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F3F6FA] py-3 text-xs font-extrabold text-[#232B38] hover:border-[#C2412B] hover:bg-[#FFF2EE]">
                  <Camera className="h-4 w-4 text-[#C2412B]" />
                  <span>{compressing ? t('compressingReceipt') : t('attachReceipt')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleReceiptChange}
                  />
                </label>
              )}
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-[#FFF2EE] border border-[#FFD8CC] p-2.5 text-xs font-semibold text-[#C2412B]">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="tap-pop flex-1 rounded-2xl border border-[#E2E8F0] py-3 text-sm font-bold text-[#5C6B7F]"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || compressing || !item.trim() || baseAmountMinor <= 0 || splitIds.size === 0}
              className="tap-pop flex-1 rounded-2xl bg-[#C2412B] py-3 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521] disabled:opacity-40"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
