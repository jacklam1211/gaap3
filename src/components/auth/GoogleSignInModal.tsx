import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { renderGoogleSignInButton, type HostAuthSession } from '@/services/googleDrive';

interface GoogleSignInModalProps {
  googleClientId: string;
  onSuccess: (session: HostAuthSession) => void;
  onCancel: () => void;
}

export function GoogleSignInModal({
  googleClientId,
  onSuccess,
  onCancel,
}: GoogleSignInModalProps) {
  const { t } = useI18n();
  const btnRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    renderGoogleSignInButton(
      el,
      googleClientId,
      (session) => onSuccess(session),
      (err) => setError(err.message),
    );
  }, [googleClientId, onSuccess]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#232B38]/45 p-4 backdrop-blur-xs"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between text-left">
          <div>
            <h2 className="text-lg font-extrabold text-[#232B38]">
              {t('googleSignInModalTitle')}
            </h2>
            <p className="text-xs text-[#5C6B7F] mt-0.5">{t('googleSignInModalDesc')}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex justify-center py-2">
          <div ref={btnRef} />
        </div>

        {error && (
          <div className="rounded-xl bg-[#FFF2EE] border border-[#FFD8CC] p-2.5 text-xs font-semibold text-[#C2412B]">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="tap-pop w-full rounded-2xl border border-[#E2E8F0] py-2.5 text-xs font-bold text-[#5C6B7F] hover:bg-[#F3F6FA]"
        >
          {t('cancel')}
        </button>
      </div>
    </div>
  );
}
