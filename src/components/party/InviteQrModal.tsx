import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { copyToClipboard } from '@/utils/clipboard';

interface InviteQrModalProps {
  title: string;
  partyCode: string;
  inviteUrl: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export function InviteQrModal({
  title,
  partyCode,
  inviteUrl,
  onNotify,
  onClose,
}: InviteQrModalProps) {
  const { t } = useI18n();
  const [qrDataUrl, setQrDataUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(inviteUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#232B38', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [inviteUrl]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#232B38]/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold text-[#232B38] truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mx-auto flex h-60 w-60 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white p-2 shadow-xs">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt={`QR Code for ${partyCode}`} className="h-full w-full" />
          ) : (
            <span className="text-xs font-bold text-[#5C6B7F]">{t('loading')}</span>
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs font-bold text-[#5C6B7F]">{t('scanToJoin')}</p>
          <div className="text-lg font-extrabold tracking-widest text-[#C2412B]">{partyCode}</div>
          <div className="text-[11px] text-[#5C6B7F] break-all">{inviteUrl}</div>
        </div>

        <button
          type="button"
          onClick={async () => {
            const ok = await copyToClipboard(inviteUrl);
            if (ok) onNotify(t('copied'));
            else window.prompt(t('copyManualPrompt'), inviteUrl);
          }}
          className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] py-3 text-sm font-extrabold text-[#A83825] hover:bg-[#FFE6DE]"
        >
          <Copy className="h-4 w-4" />
          <span>{t('copyInviteLink')}</span>
        </button>
      </div>
    </div>
  );
}
