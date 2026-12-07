import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarRange, FileSpreadsheet, Lock, Plus, RotateCcw, Sun, Trash2, Users } from 'lucide-react';
import type { PartyStatus, PartySummary } from '@shared/types';
import { DeletePartyConfirmModal } from '@/components/party/DeletePartyConfirmModal';
import { ImportPartyModal } from '@/components/party/ImportPartyModal';
import { useI18n } from '@/i18n';
import {
  apiClient,
  getRecentParties,
  IS_MOCK_MODE,
  type RecentPartyItem,
} from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';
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
  const [recent, setRecent] = useState<RecentPartyItem[]>(() => getRecentParties());
  const [hosted, setHosted] = useState<PartySummary[]>([]);
  const [loadingHosted, setLoadingHosted] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<PartySummary | null>(null);
  const [importSession, setImportSession] = useState<HostAuthSession | null>(null);
  const [demoParties, setDemoParties] = useState<PartySummary[]>(() =>
    IS_MOCK_MODE ? mockStore.getSeedPartySummaries() : [],
  );

  useEffect(() => {
    if (!hostSession) {
      setHosted([]);
      return;
    }
    setLoadingHosted(true);
    apiClient
      .getMyParties(hostSession)
      .then((list) => setHosted(list))
      .catch(() => setHosted([]))
      .finally(() => setLoadingHosted(false));
  }, [hostSession]);

  const statusBadge = (status: PartyStatus) => {
    const map: Record<PartyStatus, { label: string; cls: string }> = {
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
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    navigate(`/p/${cleaned}`);
  };

  const handleResetDemo = () => {
    resetMockDb();
    setDemoParties(mockStore.getSeedPartySummaries());
    setRecent(getRecentParties());
    if (hostSession) {
      setHosted(mockStore.getMyParties(hostSession));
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
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/75 border border-white px-3 py-1 text-xs font-bold text-[#5C6B7F] backdrop-blur-xs">
            <Sun className="h-3.5 w-3.5 text-[#C2412B]" />
            <span>$0 Serverless · Google Drive</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-snug max-w-xl text-[#232B38]">
            {t('tagline')}
          </h1>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
            <Link
              to="/create"
              className="tap-pop inline-flex items-center justify-center gap-2 rounded-2xl bg-[#C2412B] px-5 py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#A63521]"
            >
              <Plus className="h-4 w-4 stroke-[2.75]" />
              <span>{t('createPartyCta')}</span>
            </Link>
            <button
              type="button"
              onClick={async () => {
                try {
                  const session = await onEnsureHostSignIn();
                  setImportSession(session);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Google Sign-In cancelled');
                }
              }}
              className="tap-pop inline-flex items-center justify-center gap-2 rounded-2xl border border-white bg-white/80 px-4 py-3.5 text-sm font-extrabold text-[#232B38] shadow-xs backdrop-blur-xs hover:bg-white"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#1E5E52]" />
              <span>{t('importPartyCta')}</span>
            </button>
          </div>
          <div className="text-xs text-[#5C6B7F] font-semibold px-1">
            {t('createPartySub')}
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
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder={t('joinByCodePlaceholder')}
            className="flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-4 py-3 text-sm font-bold uppercase tracking-wider text-[#232B38] placeholder:normal-case placeholder:tracking-normal placeholder:font-normal placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none"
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

      {/* Hosted Parties */}
      {hostSession && (
        <section className="space-y-3 pt-1">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F] px-1">
            {t('myHostedParties')}
          </h2>
          {loadingHosted ? (
            <div className="summer-card rounded-2xl p-5 text-sm font-semibold text-[#5C6B7F]">
              {t('loading')}
            </div>
          ) : hosted.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white/70 p-5 text-sm text-[#5C6B7F]">
              {t('noRecentParties')}
            </div>
          ) : (
            <div className="grid gap-3">
              {hosted.map((p) => (
                <div
                  key={p.partyCode}
                  className="summer-card flex items-center gap-2 rounded-2xl p-2 pl-4 hover:ring-[#C2412B]/30"
                >
                  <Link
                    to={`/p/${p.partyCode}`}
                    className="tap-pop flex flex-1 items-center justify-between min-w-0 py-2 pr-2"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-[#232B38] truncate">{p.title}</span>
                        {statusBadge(p.status)}
                        {p.hasPasscode && <Lock className="h-3.5 w-3.5 text-[#5C6B7F]" />}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-[#5C6B7F] font-semibold">
                        <span className="font-bold text-[#A83825]">{p.partyCode}</span>
                        <span>{p.baseCurrency}</span>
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
                    title={t('deletePartyBtn')}
                    aria-label={`${t('deletePartyBtn')}: ${p.title}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Demo / Recent Parties */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
            {t('recentParties')}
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
            demoParties.map((p) => (
              <Link
                key={p.partyCode}
                to={`/p/${p.partyCode}`}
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
                    <span className="font-bold text-[#A83825]">{p.partyCode}</span>
                    <span>{p.baseCurrency}</span>
                    <span className="tabular-nums">{t('membersCount', { n: p.memberCount })}</span>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#8A99AD] shrink-0" />
              </Link>
            ))}

          {!IS_MOCK_MODE && recent.length === 0 && (
            <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white/70 p-5 text-sm text-[#5C6B7F]">
              {t('noRecentParties')}
            </div>
          )}

          {recent
            .filter((r) => !IS_MOCK_MODE || !demoParties.some((d) => d.partyCode === r.partyCode))
            .map((r) => (
              <Link
                key={r.partyCode}
                to={`/p/${r.partyCode}`}
                className="summer-card tap-pop flex items-center justify-between rounded-2xl p-4 hover:ring-[#C2412B]/30"
              >
                <div>
                  <div className="font-extrabold text-[#232B38]">{r.title}</div>
                  <div className="text-xs text-[#A83825] font-bold">{r.partyCode}</div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#8A99AD] shrink-0" />
              </Link>
            ))}
        </div>
      </section>

      {deletingTarget && (
        <DeletePartyConfirmModal
          partyCode={deletingTarget.partyCode}
          title={deletingTarget.title}
          onConfirm={async () => {
            const host = await onEnsureHostSignIn();
            const deletedCode = deletingTarget.partyCode;
            await apiClient.deleteParty(deletedCode, host, deletingTarget.spreadsheetId);
            setHosted((prev) => prev.filter((item) => item.partyCode !== deletedCode));
            setRecent(getRecentParties());
            if (IS_MOCK_MODE) {
              setDemoParties(mockStore.getSeedPartySummaries());
            }
            setDeletingTarget(null);
            onNotify(t('partyDeleted'));
          }}
          onClose={() => setDeletingTarget(null)}
        />
      )}

      {importSession && (
        <ImportPartyModal
          hostSession={importSession}
          activeSpreadsheetIds={hosted.map((p) => p.spreadsheetId)}
          onImported={async ({ partyCode, codeChanged }) => {
            try {
              const refreshed = await apiClient.getMyParties(importSession);
              setHosted(refreshed);
            } catch {
              // ignore refresh failure; navigation below still opens the imported party
            }
            if (IS_MOCK_MODE) {
              setDemoParties(mockStore.getSeedPartySummaries());
            }
            setImportSession(null);
            onNotify(
              t(codeChanged ? 'partyImportedNewCode' : 'partyImported', { code: partyCode }),
            );
            navigate(`/p/${partyCode}`);
          }}
          onClose={() => setImportSession(null)}
        />
      )}
    </main>
  );
}
