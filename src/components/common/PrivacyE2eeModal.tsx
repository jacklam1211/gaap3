import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, KeyRound, Layers, Lock, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useI18n } from '@/i18n';

interface PrivacyE2eeModalProps {
  onClose: () => void;
}

export function PrivacyE2eeModal({ onClose }: PrivacyE2eeModalProps) {
  const { t } = useI18n();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const howItems = [
    {
      icon: Lock,
      title: t('e2eePoint1Title'),
      desc: t('e2eePoint1Desc'),
    },
    {
      icon: KeyRound,
      title: t('e2eePoint2Title'),
      desc: t('e2eePoint2Desc'),
    },
    {
      icon: RefreshCw,
      title: t('e2eePoint3Title'),
      desc: t('e2eePoint3Desc'),
    },
  ];

  const industryExamples = [
    { name: t('e2eeExample1Name'), desc: t('e2eeExample1Desc') },
    { name: t('e2eeExample2Name'), desc: t('e2eeExample2Desc') },
    { name: t('e2eeExample3Name'), desc: t('e2eeExample3Desc') },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#232B38]/45 p-0 sm:p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="e2ee-modal-title"
        className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-6 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="e2ee-modal-title" className="text-lg font-extrabold text-[#232B38]">
            {t('e2eeModalTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('cancel')}
            className="rounded-full p-1.5 text-[#5C6B7F] hover:bg-[#F3F6FA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Core Promise Banner */}
        <div className="rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] p-4 space-y-1.5 text-[#1E5E52]">
          <div className="flex items-center gap-2 text-sm font-extrabold">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#27796A]" />
            <span>{t('e2eePromiseTitle')}</span>
          </div>
          <p className="text-xs leading-relaxed font-semibold text-[#1E5E52]/90">
            {t('e2eePromiseDesc')}
          </p>
        </div>

        {/* How E2EE Works */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('e2eeHowTitle')}
          </h3>
          <div className="space-y-2">
            {howItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="flex items-start gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] p-3.5"
                >
                  <span className="mt-0.5 rounded-xl bg-white p-2 text-[#C2412B] border border-[#E2E8F0] shrink-0">
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="space-y-0.5">
                    <div className="text-sm font-extrabold text-[#232B38]">{item.title}</div>
                    <p className="text-xs leading-relaxed text-[#5C6B7F]">{item.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Industry Examples */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('e2eeExamplesTitle')}
          </h3>
          <div className="divide-y divide-[#E2E8F0] rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA]/70">
            {industryExamples.map((ex) => (
              <div key={ex.name} className="p-3.5 space-y-0.5">
                <div className="text-xs font-extrabold text-[#232B38]">{ex.name}</div>
                <p className="text-xs leading-relaxed text-[#5C6B7F]">{ex.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Key Recovery Tip */}
        <div className="rounded-2xl border border-[#F6DF9F] bg-[#FEF6E0] p-3.5 text-xs font-semibold leading-relaxed text-[#8A5A10]">
          {t('e2eeKeyTip')}
        </div>

        {/* Architecture & Diagram Reference Link */}
        <Link
          to="/security"
          onClick={onClose}
          className="tap-pop flex items-center justify-between gap-3 rounded-2xl border border-[#C5E2F5] bg-[#EBF5FB] p-3.5 text-[#235A78] hover:bg-[#DDEEF8]"
        >
          <div className="flex items-start gap-2.5">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#2F7AA3]" />
            <div className="space-y-0.5">
              <div className="text-xs font-extrabold">{t('viewArchitectureRef')}</div>
              <div className="text-[11px] font-semibold text-[#235A78]/85">
                {t('viewArchitectureRefSub')}
              </div>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[#2F7AA3]" />
        </Link>

        <button
          type="button"
          onClick={onClose}
          className="tap-pop w-full rounded-2xl bg-[#232B38] py-3 text-sm font-extrabold text-white hover:bg-[#333E50]"
        >
          {t('gotItBtn')}
        </button>
      </div>
    </div>
  );
}
