import { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useI18n } from '@/i18n';

interface DeletePartyConfirmModalProps {
  partyCode: string;
  title: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function DeletePartyConfirmModal({
  partyCode,
  title,
  onConfirm,
  onClose,
}: DeletePartyConfirmModalProps) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const handleConfirm = async () => {
    setDeleting(true);
    setError('');
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete party');
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FFF2EE] border border-[#FFD8CC] text-[#C2412B] shrink-0">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold text-[#232B38]">
                {t('deletePartyConfirmTitle')}
              </h2>
              <span className="inline-block rounded-full bg-[#F3F6FA] border border-[#E2E8F0] px-2 py-0.5 text-[11px] font-bold text-[#A83825]">
                {partyCode}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA] disabled:opacity-40"
            aria-label={t('close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-[#232B38] leading-relaxed">
          {t('deletePartyConfirmDesc', { title, code: partyCode })}
        </p>

        <div className="rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] p-3.5 text-xs text-[#5C6B7F] leading-relaxed">
          {t('deletePartyDriveKeptNote')}
        </div>

        {error && (
          <div className="rounded-xl border border-[#FFD8CC] bg-[#FFF2EE] px-3 py-2 text-xs font-bold text-[#C2412B]">
            {error}
          </div>
        )}

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="tap-pop flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] py-2.5 text-sm font-extrabold text-[#232B38] hover:bg-[#E8EEF5] disabled:opacity-50"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirm}
            className="tap-pop flex-1 inline-flex items-center justify-center gap-1.5 rounded-2xl bg-[#C2412B] py-2.5 text-sm font-extrabold text-white hover:bg-[#A63521] disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            <span>{deleting ? t('deleting') : t('deletePartyBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
