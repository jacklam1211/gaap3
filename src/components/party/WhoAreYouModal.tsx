import { useState } from 'react';
import { LogIn, ShieldCheck, UserPlus, X } from 'lucide-react';
import { useI18n } from '@/i18n';

interface WhoAreYouModalProps {
  canDismiss: boolean;
  onContinueWithGoogle: () => Promise<void>;
  onJoinAsGuest: (displayName: string) => Promise<void>;
  onClose: () => void;
}

export function WhoAreYouModal({
  canDismiss,
  onContinueWithGoogle,
  onJoinAsGuest,
  onClose,
}: WhoAreYouModalProps) {
  const { t } = useI18n();
  const [guestName, setGuestName] = useState('');
  const [submittingMode, setSubmittingMode] = useState<'google' | 'guest' | null>(null);
  const [error, setError] = useState('');

  const handleGoogle = async () => {
    if (submittingMode) return;
    setError('');
    setSubmittingMode('google');
    try {
      await onContinueWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleGuestJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestName.trim() || submittingMode) return;
    setError('');
    setSubmittingMode('guest');
    try {
      await onJoinAsGuest(guestName.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join as guest');
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-[#232B38]">{t('joinModalTitle')}</h2>
            <p className="text-xs text-[#5C6B7F] mt-0.5">{t('joinModalDesc')}</p>
          </div>
          {canDismiss && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Mode 1: Google Auth */}
        <button
          type="button"
          disabled={Boolean(submittingMode)}
          onClick={handleGoogle}
          className="tap-pop w-full flex items-center gap-3 rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] p-4 text-left hover:bg-[#D7F0E9] disabled:opacity-50"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#27796A] text-white shrink-0">
            <LogIn className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold text-[#1E5E52]">
              {submittingMode === 'google' ? t('loading') : t('continueWithGoogle')}
            </div>
            <div className="text-[11px] font-semibold text-[#27796A] mt-0.5">
              {t('continueWithGoogleDesc')}
            </div>
          </div>
        </button>

        {/* Divider */}
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-[#E2E8F0]" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#5C6B7F]">
            {t('orContinueAsGuest')}
          </span>
          <div className="h-px flex-1 bg-[#E2E8F0]" />
        </div>

        {/* Mode 2: Isolated LocalStorage Guest */}
        <form onSubmit={handleGuestJoin} className="space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder={t('guestNamePlaceholder')}
              className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!guestName.trim() || Boolean(submittingMode)}
              className="tap-pop inline-flex items-center gap-1.5 rounded-2xl bg-[#C2412B] px-4 py-2.5 text-sm font-extrabold text-white hover:bg-[#A63521] disabled:opacity-40"
            >
              <UserPlus className="h-4 w-4" />
              <span>{t('joinAsGuestBtn')}</span>
            </button>
          </div>

          <div className="flex items-start gap-2 rounded-xl bg-[#F3F6FA] border border-[#E2E8F0] px-3 py-2 text-[11px] font-semibold text-[#5C6B7F]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#27796A] shrink-0 mt-0.5" />
            <span>{t('guestLocalNote')}</span>
          </div>
        </form>

        {error && (
          <div className="rounded-xl bg-[#FFF2EE] border border-[#FFD8CC] p-2.5 text-xs font-semibold text-[#C2412B]">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
