import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { ArrowLeft, Calendar, CalendarCheck2, CalendarRange, Check, Copy, Sparkles } from 'lucide-react';
import { CURRENCY_META, SUPPORTED_CURRENCIES } from '@shared/currencies';
import type { DateMode, PublicConfig } from '@shared/types';
import { ConfettiBurst } from '@/components/common/ConfettiBurst';
import { useI18n } from '@/i18n';
import { apiClient, IS_MOCK_MODE, savePasscode } from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';
import { copyToClipboard } from '@/utils/clipboard';

interface CreatePartyPageProps {
  hostSession: HostAuthSession | null;
  onEnsureHostSignIn: () => Promise<HostAuthSession>;
  onNotify: (msg: string) => void;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function CreatePartyPage({
  hostSession,
  onEnsureHostSignIn,
  onNotify,
}: CreatePartyPageProps) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('HKD');
  const [passcode, setPasscode] = useState('');

  const [dateMode, setDateMode] = useState<DateMode>('single');
  const [candidateStartDate, setCandidateStartDate] = useState(() => addDaysIso(3));
  const [candidateEndDate, setCandidateEndDate] = useState(() => addDaysIso(17));
  const [targetDurationDays, setTargetDurationDays] = useState(0);
  const [confirmedStartDate, setConfirmedStartDate] = useState(() => addDaysIso(7));
  const [confirmedEndDate, setConfirmedEndDate] = useState(() => addDaysIso(7));

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdCode, setCreatedCode] = useState('');
  const [createdQrUrl, setCreatedQrUrl] = useState('');

  useEffect(() => {
    apiClient.getConfig().then(setPublicConfig).catch(() => {});
  }, []);

  useEffect(() => {
    if (!createdCode) return;
    const inviteUrl = `${window.location.origin}/p/${createdCode}`;
    QRCode.toDataURL(inviteUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#232B38', light: '#FFFFFF' },
    })
      .then(setCreatedQrUrl)
      .catch(() => {});
  }, [createdCode]);

  const handleCreate = async () => {
    setError('');
    setSubmitting(true);
    try {
      const host = hostSession ?? (await onEnsureHostSignIn());
      const cfg = publicConfig ?? (await apiClient.getConfig());
      const result = await apiClient.createParty(host, cfg, {
        title,
        description,
        dateMode,
        candidateStartDate,
        candidateEndDate,
        targetDurationDays,
        confirmedStartDate,
        confirmedEndDate,
        baseCurrency,
        passcode,
      });

      if (passcode.trim()) {
        savePasscode(result.partyCode, passcode.trim());
      }
      setCreatedCode(result.partyCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create party');
    } finally {
      setSubmitting(false);
    }
  };

  if (createdCode) {
    const inviteUrl = `${window.location.origin}/p/${createdCode}`;
    return (
      <main className="mx-auto max-w-xl px-4 py-8">
        <div className="summer-card relative overflow-hidden rounded-3xl p-6 text-center space-y-5">
          <ConfettiBurst active={true} />
          <div className="relative z-10 space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF7F4] text-[#27796A]">
              <Check className="h-8 w-8 stroke-[3]" />
            </div>
            <h1 className="text-xl font-extrabold text-[#232B38]">{t('partyCreatedTitle')}</h1>
            <div className="rounded-2xl bg-gradient-to-br from-[#DDF1FC]/70 via-[#FFF4E8]/80 to-[#FDE2D4]/70 p-4 border border-white space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-[#5C6B7F]">Code</div>
              <div className="text-2xl font-extrabold tracking-widest text-[#C2412B] tabular-nums">
                {createdCode}
              </div>
              {createdQrUrl && (
                <div className="mx-auto my-2 h-40 w-40 rounded-2xl border border-[#E2E8F0] bg-white p-1.5 shadow-xs">
                  <img src={createdQrUrl} alt={`QR Code for ${createdCode}`} className="h-full w-full" />
                </div>
              )}
              <div className="text-xs text-[#5C6B7F] break-all">{inviteUrl}</div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(inviteUrl);
                  if (ok) onNotify(t('copied'));
                  else window.prompt(t('copyManualPrompt'), inviteUrl);
                }}
                className="tap-pop flex-1 inline-flex items-center justify-center gap-2 rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] px-4 py-3 text-sm font-extrabold text-[#A83825] hover:bg-[#FFE6DE]"
              >
                <Copy className="h-4 w-4" />
                <span>{t('copyInviteLink')}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate(`/p/${createdCode}`)}
                className="tap-pop flex-1 rounded-2xl bg-[#C2412B] px-4 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521]"
              >
                {t('openPartyBtn')}
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-6 pb-20 space-y-5">
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-[#5C6B7F] hover:text-[#232B38]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t('backHome')}</span>
        </Link>
        <div className="flex gap-1.5">
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={`h-2 w-7 rounded-full transition-colors ${
                step >= n ? 'bg-[#C2412B]' : 'bg-[#E2E8F0]'
              }`}
            />
          ))}
        </div>
      </div>

      <h1 className="text-2xl font-extrabold text-[#232B38]">{t('createTitle')}</h1>

      <div className="summer-card rounded-3xl p-5 space-y-5">
        {step === 1 && (
          <>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#A83825]">
              {t('step1Title')}
            </h2>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#232B38]">
                {t('partyNameLabel')} *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('partyNamePlaceholder')}
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-[#232B38]">
                {t('partyDescLabel')} ({t('optional')})
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('partyDescPlaceholder')}
                className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#232B38]">
                  {t('baseCurrencyLabel')}
                </label>
                <select
                  value={baseCurrency}
                  onChange={(e) => setBaseCurrency(e.target.value)}
                  className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm font-bold text-[#232B38] focus:border-[#C2412B] focus:bg-white focus:outline-none"
                >
                  {SUPPORTED_CURRENCIES.map((code) => {
                    const meta = CURRENCY_META[code];
                    return (
                      <option key={code} value={code}>
                        {code} — {locale === 'zh-TW' ? meta.nameZh : meta.nameEn}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#232B38]">
                  {t('passcodeLabel')} ({t('optional')})
                </label>
                <input
                  type="text"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={t('passcodePlaceholder')}
                  className="w-full rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={!title.trim()}
              onClick={() => setStep(2)}
              className="tap-pop w-full rounded-2xl bg-[#232B38] py-3.5 text-sm font-extrabold text-white disabled:opacity-40 hover:bg-[#333E50]"
            >
              {t('nextStep')}
            </button>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#A83825]">
              {t('step2Title')}
            </h2>

            <div className="grid gap-3">
              {[
                {
                  id: 'single' as DateMode,
                  icon: Calendar,
                  title: t('dateModeSingle'),
                  desc: t('dateModeSingleDesc'),
                },
                {
                  id: 'range' as DateMode,
                  icon: CalendarRange,
                  title: t('dateModeRange'),
                  desc: t('dateModeRangeDesc'),
                },
                {
                  id: 'confirmed' as DateMode,
                  icon: CalendarCheck2,
                  title: t('dateModeConfirmed'),
                  desc: t('dateModeConfirmedDesc'),
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = dateMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDateMode(opt.id)}
                    className={`tap-pop flex items-start gap-3 rounded-2xl border p-4 text-left ${
                      active
                        ? 'border-[#C2412B] bg-[#FFF2EE] ring-2 ring-[#FFD8CC]'
                        : 'border-[#E2E8F0] bg-[#F3F6FA]/70 hover:border-[#CBD5E1]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 rounded-xl p-2 ${
                        active ? 'bg-[#C2412B] text-white' : 'bg-[#FEF6E0] text-[#8A5A10]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-sm font-extrabold text-[#232B38]">{opt.title}</div>
                      <div className="text-xs text-[#5C6B7F] mt-0.5">{opt.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {dateMode === 'confirmed' ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-[#232B38]">
                    {t('confirmedStartLabel')}
                  </label>
                  <input
                    type="date"
                    value={confirmedStartDate}
                    onChange={(e) => {
                      setConfirmedStartDate(e.target.value);
                      if (confirmedEndDate < e.target.value) setConfirmedEndDate(e.target.value);
                    }}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-[#232B38]">
                    {t('confirmedEndLabel')}
                  </label>
                  <input
                    type="date"
                    value={confirmedEndDate}
                    min={confirmedStartDate}
                    onChange={(e) => setConfirmedEndDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[#232B38]">
                      {t('candidateStartLabel')}
                    </label>
                    <input
                      type="date"
                      value={candidateStartDate}
                      onChange={(e) => {
                        setCandidateStartDate(e.target.value);
                        if (candidateEndDate < e.target.value) setCandidateEndDate(e.target.value);
                      }}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[#232B38]">
                      {t('candidateEndLabel')}
                    </label>
                    <input
                      type="date"
                      value={candidateEndDate}
                      min={candidateStartDate}
                      onChange={(e) => setCandidateEndDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                    />
                  </div>
                </div>

                {dateMode === 'range' && (
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-[#232B38]">
                      {t('targetDurationLabel')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={targetDurationDays}
                      onChange={(e) => setTargetDurationDays(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-bold text-[#232B38] tabular-nums"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="tap-pop flex-1 rounded-2xl border border-[#E2E8F0] py-3.5 text-sm font-bold text-[#5C6B7F] hover:bg-[#F3F6FA]"
              >
                {t('prevStep')}
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="tap-pop flex-1 rounded-2xl bg-[#232B38] py-3.5 text-sm font-extrabold text-white hover:bg-[#333E50]"
              >
                {t('nextStep')}
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#A83825]">
              {t('step3Title')}
            </h2>

            <div className="rounded-2xl bg-gradient-to-br from-[#DDF1FC]/60 via-[#FFF4E8]/80 to-[#FDE2D4]/60 border border-white p-4 space-y-2 text-sm">
              <div className="font-extrabold text-[#232B38]">{title}</div>
              {description && <div className="text-xs text-[#5C6B7F]">{description}</div>}
              <div className="flex flex-wrap gap-2 pt-1 text-xs font-bold text-[#232B38]">
                <span className="rounded-full bg-white/85 px-2.5 py-1 border border-[#E2E8F0]">
                  {baseCurrency}
                </span>
                <span className="rounded-full bg-white/85 px-2.5 py-1 border border-[#E2E8F0] tabular-nums">
                  {dateMode === 'confirmed'
                    ? `${confirmedStartDate} → ${confirmedEndDate}`
                    : `${candidateStartDate} → ${candidateEndDate}`}
                </span>
              </div>
            </div>

            {error && (
              <div className="rounded-2xl bg-[#FFF2EE] border border-[#FFD8CC] p-3 text-xs font-semibold text-[#C2412B]">
                {error}
              </div>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(2)}
                className="tap-pop rounded-2xl border border-[#E2E8F0] px-5 py-3.5 text-sm font-bold text-[#5C6B7F] hover:bg-[#F3F6FA]"
              >
                {t('prevStep')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreate}
                className="tap-pop flex-1 inline-flex items-center justify-center gap-2 rounded-2xl bg-[#C2412B] py-3.5 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                <span>
                  {submitting
                    ? t('creatingSheet')
                    : IS_MOCK_MODE
                      ? t('createInMockBtn')
                      : t('createInDriveBtn')}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
