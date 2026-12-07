import { useState } from 'react';
import { Lock } from 'lucide-react';
import type { PasscodeChallenge } from '@shared/types';
import { useI18n } from '@/i18n';

interface PasscodeGateProps {
  challenge: PasscodeChallenge;
  error: boolean;
  onUnlock: (passcode: string) => void;
}

export function PasscodeGate({ challenge, error, onUnlock }: PasscodeGateProps) {
  const { t } = useI18n();
  const [code, setCode] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    onUnlock(code.trim());
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="summer-card rounded-3xl p-6 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF2EE] text-[#C2412B]">
          <Lock className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <div className="inline-flex rounded-full bg-[#F3F6FA] border border-[#E2E8F0] px-2.5 py-0.5 text-xs font-extrabold text-[#5C6B7F]">
            {challenge.partyCode}
          </div>
          <h1 className="text-xl font-extrabold text-[#232B38]">
            {challenge.title || t('passcodeGateTitle')}
          </h1>
        </div>
        <p className="text-sm text-[#5C6B7F]">
          {challenge.hostName
            ? t('passcodeGateDesc', { host: challenge.hostName })
            : t('passcodeGateDescE2ee', { code: challenge.partyCode })}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3 pt-2">
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t('passcodeInputPlaceholder')}
            className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-center text-sm font-bold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
          />
          {error && <p className="text-xs font-bold text-[#C2412B]">{t('wrongPasscode')}</p>}
          <button
            type="submit"
            className="tap-pop w-full rounded-2xl bg-[#C2412B] py-3 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521]"
          >
            {t('unlockBtn')}
          </button>
        </form>
      </div>
    </div>
  );
}
