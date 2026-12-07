import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarRange, Lock, Plus, RotateCcw, ShieldCheck, Trash2, Users } from 'lucide-react';
import { extractSquadCodeAndKey } from '@shared/e2ee';
import type { SquadStatus, SquadSummary } from '@shared/types';
import { PrivacyE2eeModal } from '@/components/common/PrivacyE2eeModal';
import { DeleteSquadConfirmModal } from '@/components/squad/DeleteSquadConfirmModal';
import { useI18n } from '@/i18n';
import {
  apiClient,
  getRecentSquads,
  IS_MOCK_MODE,
  type RecentSquadItem,
} from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';
import { saveSquadKey } from '@/services/keyStore';
import { mockStore, resetMockDb } from '@/services/mockStore';

interface HomePageProps {
  hostSession: HostAuthSession | null;
  onEnsureHostSignIn: () => Promise<HostAuthSession>;
  onNotify: (msg: string) => void;
}

export function HomePage({ hostSession, onEnsureHostSignIn, onNotify }: HomePageProps) {
  const { t } = useI18n();
  const navigate = useNavigate();

  const [joinCode, setJoinCode] = useState('');
  const [recent, setRecent] = useState<RecentSquadItem[]>(() => getRecentSquads());
  const [hosted, setHosted] = useState<SquadSummary[]>([]);
  const [loadingHosted, setLoadingHosted] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<SquadSummary | null>(null);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [demoSquads, setDemoSquads] = useState<SquadSummary[]>(() =>
    IS_MOCK_MODE ? mockStore.getSeedSquadSummaries() : [],
  );

  useEffect(() => {
    if (!hostSession) {
      setHosted([]);
      return;
    }
    setLoadingHosted(true);
    apiClient
      .getMySquads(hostSession)
      .then((list) => setHosted(list))
      .catch(() => setHosted([]))
      .finally(() => setLoadingHosted(false));
  }, [hostSession]);

  const statusBadge = (status: SquadStatus) => {
    const map: Record<SquadStatus, { label: string; cls: string }> = {
      planning: {
        label: t('statusPlanning'),
        cls: 'bg-[#FEF6E0] text-[#8A5A10] border border-[#F6DF9F]',
      },
      active: {
        label: t('statusActive'),
        cls: 'bg-[#EAF7F4] text-[#1E5E52] border border-[#C1E9DF]',
      },
      settling: {
        label: t('statusSettling'),
        cls: 'bg-[#EBF5FB] text-[#235A78] border border-[#C5E2F5]',
      },
      settled: {
        label: t('statusSettled'),
        cls: 'bg-[#F3F6FA] text-[#5C6B7F] border border-[#E2E8F0]',
      },
    };
    const item = map[status] ?? map.planning;
    return (
      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${item.cls}`}>
        {item.label}
      </span>
    );
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const { squadCode, key } = extractSquadCodeAndKey(joinCode);
    if (!squadCode) return;
    if (key) {
      saveSquadKey(squadCode, key);
    }
    navigate(`/s/${squadCode}`);
  };

  const handleResetDemo = () => {
    resetMockDb();
    setDemoSquads(mockStore.getSeedSquadSummaries());
    setRecent(getRecentSquads());
    if (hostSession) {
      setHosted(mockStore.getMySquads(hostSession));
    }
    onNotify(t('resetDemoData'));
  };

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-6 space-y-6">
      {/* Dreamy Sunlit Postcard Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-white bg-gradient-to-br from-[#DDF1FC] via-[#FFF4E8] to-[#FDE2D4] p-6 sm:p-8 shadow-md shadow-sky-900/5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-8 h-40 w-40 rounded-full bg-white/45 blur-2xl"
        />

        <div className="relative z-10 space-y-4">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-snug max-w-xl text-[#232B38]">
            {t('tagline')}
          </h1>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
            <Link
              to="/create"
              className="tap-pop inline-flex items-center justify-center gap-2 rounded-2xl bg-[#C2412B] px-5 py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521]"
            >
              <Plus className="h-4 w-4 stroke-[2.75]" />
              <span>{t('createSquadCta')}</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Join by Code */}
      <section className="summer-card rounded-3xl p-5">
        <label className="block text-xs font-bold uppercase tracking-wider text-[#5C6B7F] mb-2">
          {t('joinByCodeLabel')}
        </label>
        <form onSubmit={handleJoinSubmit} className="flex gap-2">
          <input
            type="text"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            placeholder={t('joinByCodePlaceholder')}
            className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm font-bold tracking-wider text-[#232B38] placeholder:tracking-normal placeholder:font-normal placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            className="tap-pop inline-flex items-center gap-1.5 rounded-2xl bg-[#232B38] px-5 py-3 text-sm font-bold text-white hover:bg-[#333E50]"
          >
            <span>{t('joinBtn')}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </section>

      {/* Hosted Squads */}
      {hostSession && (
        <section className="space-y-3 pt-1">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F] px-1">
            {t('myHostedSquads')}
          </h2>
          {loadingHosted ? (
            <div className="summer-card rounded-2xl p-5 text-sm font-semibold text-[#5C6B7F]">
              {t('loading')}
            </div>
          ) : hosted.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white/70 p-5 text-sm text-[#5C6B7F]">
              {t('noRecentSquads')}
            </div>
          ) : (
            <div className="grid gap-3">
              {hosted.map((p) => (
                <div
                  key={p.squadCode}
                  className="summer-card flex items-center gap-2 rounded-2xl p-2 pl-4 hover:ring-[#C2412B]/30"
                >
                  <Link
                    to={`/s/${p.squadCode}`}
                    className="tap-pop flex flex-1 items-center justify-between min-w-0 py-2 pr-2"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-[#232B38] truncate">
                          {p.isLockedKey
                            ? t('encryptedSquadLockedTitle', { code: p.squadCode })
                            : p.title}
                        </span>
                        {statusBadge(p.status)}
                        {p.hasPasscode && <Lock className="h-3.5 w-3.5 text-[#5C6B7F]" />}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-[#5C6B7F] font-semibold">
                        <span className="font-bold text-[#A83825]">{p.squadCode}</span>
                        {p.baseCurrency && <span>{p.baseCurrency}</span>}
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="h-3.5 w-3.5" />
                          {t('membersCount', { n: p.memberCount })}
                        </span>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-[#8A99AD] shrink-0" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDeletingTarget(p)}
                    className="tap-pop rounded-xl p-2.5 text-[#8A99AD] hover:bg-[#FFF2EE] hover:text-[#C2412B] shrink-0"
                    title={t('deleteSquadBtn')}
                    aria-label={`${t('deleteSquadBtn')}: ${p.title}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Demo / Recent Squads */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('recentSquads')}
          </h2>
          {IS_MOCK_MODE && (
            <button
              type="button"
              onClick={handleResetDemo}
              className="tap-pop inline-flex items-center gap-1 text-xs font-bold text-[#C2412B] hover:underline"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('resetDemoData')}</span>
            </button>
          )}
        </div>

        <div className="grid gap-3">
          {IS_MOCK_MODE &&
            demoSquads.map((p) => (
              <Link
                key={p.squadCode}
                to={`/s/${p.squadCode}`}
                className="summer-card tap-pop flex items-center justify-between rounded-2xl p-4 hover:ring-[#C2412B]/30"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#FFF2EE] text-[#C2412B] shrink-0">
                      <CalendarRange className="h-4 w-4" />
                    </span>
                    <span className="font-extrabold text-[#232B38] truncate">{p.title}</span>
                    {statusBadge(p.status)}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-[#5C6B7F] font-semibold pl-9">
                    <span className="font-bold text-[#A83825]">{p.squadCode}</span>
                    <span>{p.baseCurrency}</span>
                    <span className="tabular-nums">{t('membersCount', { n: p.memberCount })}</span>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#8A99AD] shrink-0" />
              </Link>
            ))}

          {!IS_MOCK_MODE && recent.length === 0 && (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white/70 p-5 text-sm text-[#5C6B7F]">
              {t('noRecentSquads')}
            </div>
          )}

          {recent
            .filter((r) => !IS_MOCK_MODE || !demoSquads.some((d) => d.squadCode === r.squadCode))
            .map((r) => (
              <Link
                key={r.squadCode}
                to={`/s/${r.squadCode}`}
                className="summer-card tap-pop flex items-center justify-between rounded-2xl p-4 hover:ring-[#C2412B]/30"
              >
                <div>
                  <div className="font-extrabold text-[#232B38]">{r.title}</div>
                  <div className="text-xs text-[#A83825] font-bold">{r.squadCode}</div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#8A99AD] shrink-0" />
              </Link>
            ))}
        </div>
      </section>

      {deletingTarget && (
        <DeleteSquadConfirmModal
          squadCode={deletingTarget.squadCode}
          title={deletingTarget.title}
          onConfirm={async () => {
            const host = await onEnsureHostSignIn();
            const deletedCode = deletingTarget.squadCode;
            await apiClient.deleteSquad(deletedCode, host);
            setHosted((prev) => prev.filter((item) => item.squadCode !== deletedCode));
            setRecent(getRecentSquads());
            if (IS_MOCK_MODE) {
              setDemoSquads(mockStore.getSeedSquadSummaries());
            }
            setDeletingTarget(null);
            onNotify(t('squadDeleted'));
          }}
          onClose={() => setDeletingTarget(null)}
        />
      )}

      <footer className="pt-2 text-center">
        <button
          type="button"
          onClick={() => setShowPrivacyModal(true)}
          className="tap-pop inline-flex items-center gap-1.5 text-xs font-bold text-[#5C6B7F] hover:text-[#232B38] underline underline-offset-4 decoration-[#CBD5E1] hover:decoration-[#5C6B7F]"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-[#27796A] shrink-0" />
          <span>{t('privacyFooterLink')}</span>
        </button>
      </footer>

      {showPrivacyModal && (
        <PrivacyE2eeModal onClose={() => setShowPrivacyModal(false)} />
      )}
    </main>
  );
}
