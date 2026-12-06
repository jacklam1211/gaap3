import { Link } from 'react-router-dom';
import { Languages, LogIn, LogOut, PartyPopper, Sparkles } from 'lucide-react';
import { useI18n } from '@/i18n';
import { IS_MOCK_MODE } from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';

interface AppHeaderProps {
  hostSession: HostAuthSession | null;
  onHostSignIn: () => void;
  onHostSignOut: () => void;
}

export function AppHeader({ hostSession, onHostSignIn, onHostSignOut }: AppHeaderProps) {
  const { locale, toggleLocale, t } = useI18n();

  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E8F0]/75 bg-white/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
        <Link to="/" className="flex items-center gap-2.5 group tap-pop">
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-[#FDE2D4] via-[#FED7C3] to-[#C2412B] text-white shadow-xs transition-transform group-hover:scale-105">
            <PartyPopper className="h-5 w-5 text-[#A63521]" />
          </span>
          <div className="flex flex-col">
            <span className="text-base font-extrabold tracking-tight text-[#232B38] leading-none">
              {t('appName')}
            </span>
            {IS_MOCK_MODE && (
              <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-[#A83825]">
                <Sparkles className="h-2.5 w-2.5" />
                {t('demoBadge')}
              </span>
            )}
          </div>
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLocale}
            className="tap-pop inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-1.5 text-xs font-bold text-[#232B38] hover:bg-white"
            aria-label="Switch language"
          >
            <Languages className="h-3.5 w-3.5 text-[#C2412B]" />
            <span>{locale === 'en' ? '繁中' : 'EN'}</span>
          </button>

          {hostSession ? (
            <button
              type="button"
              onClick={onHostSignOut}
              className="tap-pop inline-flex items-center gap-1.5 rounded-full border border-[#C1E9DF] bg-[#EAF7F4] px-3 py-1.5 text-xs font-bold text-[#1E5E52] hover:bg-[#D7F0E9]"
              title={hostSession.email}
            >
              <span className="max-w-[84px] truncate">{hostSession.name.split(' ')[0]}</span>
              <LogOut className="h-3.5 w-3.5 opacity-80" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onHostSignIn}
              className="tap-pop inline-flex items-center gap-1.5 rounded-full bg-[#FFF2EE] border border-[#FFD8CC] px-3 py-1.5 text-xs font-extrabold text-[#A83825] hover:bg-[#FFE6DE]"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>{IS_MOCK_MODE ? t('demoHostSignIn') : t('hostSignIn')}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
