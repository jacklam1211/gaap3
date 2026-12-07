import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { apiClient } from '@/services/apiClient';

interface ReceiptLightboxProps {
  squadCode: string;
  receiptId: string;
  passcode?: string;
  onClose: () => void;
}

export function ReceiptLightbox({ squadCode, receiptId, passcode, onClose }: ReceiptLightboxProps) {
  const { t } = useI18n();
  const [imgUrl, setImgUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let revokedUrl = '';
    apiClient
      .fetchReceiptUrl(squadCode, receiptId, passcode)
      .then((url) => {
        revokedUrl = url;
        setImgUrl(url);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load receipt'));

    return () => {
      if (revokedUrl.startsWith('blob:')) {
        URL.revokeObjectURL(revokedUrl);
      }
    };
  }, [squadCode, receiptId, passcode]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#232B38]/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="relative max-w-lg w-full rounded-3xl bg-white p-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 z-10 rounded-full bg-[#232B38]/80 p-2 text-white hover:bg-[#232B38]"
        >
          <X className="h-5 w-5" />
        </button>

        {error ? (
          <div className="p-8 text-center text-sm font-bold text-[#C2412B]">{error}</div>
        ) : !imgUrl ? (
          <div className="p-12 text-center text-sm font-bold text-[#5C6B7F]">{t('loading')}</div>
        ) : (
          <img
            src={imgUrl}
            alt="Receipt"
            className="max-h-[80vh] w-full rounded-2xl object-contain bg-[#F3F6FA]"
          />
        )}
      </div>
    </div>
  );
}
