import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { extractKeyFromUrlHash } from '@shared/e2ee';
import { useI18n } from '@/i18n';

interface MissingKeyGateProps {
  partyCode: string;
  onSubmitKey: (keyBase64Url: string) => void;
}

export function MissingKeyGate({ partyCode, onSubmitKey }: MissingKeyGateProps) {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = extractKeyFromUrlHash(input);
    if (!key) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSubmitKey(key);
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="summer-card rounded-3xl p-6 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF2EE] text-[#C2412B]">
          <KeyRound className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <div className="inline-flex rounded-full bg-[#F3F6FA] border border-[#E2E8F0] px-2.5 py-0.5 text-xs font-extrabold text-[#5C6B7F]">
            {partyCode}
          </div>
          <h1 className="text-xl font-extrabold text-[#232B38]">{t('missingKeyTitle')}</h1>
        </div>
        <p className="text-sm text-[#5C6B7F]">{t('missingKeyDesc')}</p>

        <form onSubmit={handleSubmit} className="space-y-3 pt-2">
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (invalid) setInvalid(false);
            }}
            placeholder={t('missingKeyPlaceholder')}
            className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-center text-sm font-bold text-[#232B38] placeholder:font-normal placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
          />
          {invalid && <p className="text-xs font-bold text-[#C2412B]">{t('missingKeyInvalid')}</p>}
          <button
            type="submit"
            className="tap-pop w-full rounded-2xl bg-[#C2412B] py-3 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521]"
          >
            {t('unlockBtn')}
          </button>
        </form>

        <Link
          to="/"
          className="inline-block text-xs font-bold text-[#5C6B7F] hover:text-[#232B38]"
        >
          {t('backHome')}
        </Link>
      </div>
    </div>
  );
}
