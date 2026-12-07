import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CalendarDays,
  CheckCircle2,
  QrCode,
  Receipt,
  RefreshCw,
  Settings,
  Share2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  Expense,
  PasscodeChallenge,
  PartyState,
  PartyStatus,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementStatus,
} from '@shared/types';
import { ConfettiBurst } from '@/components/common/ConfettiBurst';
import { DatesTab } from '@/components/dates/DatesTab';
import { ExpensesTab } from '@/components/expenses/ExpensesTab';
import { HostControlsModal } from '@/components/party/HostControlsModal';
import { InviteQrModal } from '@/components/party/InviteQrModal';
import { MissingKeyGate } from '@/components/party/MissingKeyGate';
import { PasscodeGate } from '@/components/party/PasscodeGate';
import { WhoAreYouModal } from '@/components/party/WhoAreYouModal';
import { SettleTab } from '@/components/settlement/SettleTab';
import { useI18n } from '@/i18n';
import {
  apiClient,
  getSavedPasscode,
  recordRecentParty,
  removeRecentParty,
  savePasscode,
} from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';
import {
  buildPartyInviteUrl,
  captureKeyFromLocationHash,
  savePartyKey,
} from '@/services/keyStore';
import { copyToClipboard } from '@/utils/clipboard';

interface PartyPageProps {
  hostSession: HostAuthSession | null;
  onEnsureHostSignIn: () => Promise<HostAuthSession>;
  onNotify: (msg: string) => void;
}

type TabKey = 'dates' | 'expenses' | 'settle';

export function PartyPage({ hostSession, onEnsureHostSignIn, onNotify }: PartyPageProps) {
  const { code = '' } = useParams<{ code: string }>();
  const partyCode = code.toUpperCase();
  const navigate = useNavigate();
  const { t } = useI18n();

  const [state, setState] = useState<PartyState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<PasscodeChallenge | null>(null);
  const [passcodeError, setPasscodeError] = useState(false);
  const [missingKey, setMissingKey] = useState(false);

  const [currentMemberId, setCurrentMemberId] = useState<string | null>(null);
  const [showIdentityModal, setShowIdentityModal] = useState(false);
  const [showHostModal, setShowHostModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('dates');
  const [celebrate, setCelebrate] = useState(false);

  const lastFetchAtRef = useRef(0);

  const triggerCelebration = useCallback(() => {
    setCelebrate(false);
    window.setTimeout(() => setCelebrate(true), 10);
    window.setTimeout(() => setCelebrate(false), 1200);
  }, []);

  const loadParty = useCallback(
    async (
      passcodeOverride?: string,
      authOverride?: HostAuthSession | null,
      passcodeSaltOverride?: string,
    ) => {
      setLoading(true);
      setError('');
      setMissingKey(false);
      const passcode = passcodeOverride ?? getSavedPasscode(partyCode);
      const activeAuth = authOverride !== undefined ? authOverride : hostSession;
      try {
        const loaded = await apiClient.getParty(partyCode, passcode, activeAuth, {
          passcodeSalt: passcodeSaltOverride,
        });
        lastFetchAtRef.current = Date.now();
        setState(loaded);
        setChallenge(null);
        setPasscodeError(false);
        setMissingKey(false);

        if (passcodeOverride) {
          savePasscode(partyCode, passcodeOverride);
        }

        recordRecentParty({
          partyCode: loaded.config.partyCode,
          title: loaded.config.title,
          hostName: loaded.hostName,
          visitedAt: new Date().toISOString(),
        });

        if (loaded.config.status === 'active') {
          setActiveTab((prev) =>
            prev === 'dates' && loaded.config.dateMode === 'confirmed' ? 'expenses' : prev,
          );
        } else if (loaded.config.status === 'settling' || loaded.config.status === 'settled') {
          setActiveTab((prev) => (prev === 'dates' ? 'settle' : prev));
        }

        const resolvedId = loaded.currentMemberId ?? null;
        if (resolvedId && loaded.members.some((m) => m.memberId === resolvedId && m.isActive)) {
          setCurrentMemberId(resolvedId);
          setShowIdentityModal(false);
        } else {
          setCurrentMemberId(null);
          setShowIdentityModal(true);
        }
      } catch (err) {
        const e = err as Error & { status?: number; code?: string; challenge?: PasscodeChallenge };
        if (e.status === 401 && e.challenge) {
          setChallenge(e.challenge);
          if (passcodeOverride) setPasscodeError(true);
        } else if (e.code === 'MISSING_E2EE_KEY') {
          setChallenge(null);
          setMissingKey(true);
        } else {
          if (e.status === 404) {
            removeRecentParty(partyCode);
          }
          setError(e.message || 'Failed to load party');
        }
      } finally {
        setLoading(false);
      }
    },
    [partyCode, hostSession],
  );

  useEffect(() => {
    captureKeyFromLocationHash(partyCode);
    loadParty();
  }, [partyCode, hostSession?.sub, loadParty]);

  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastFetchAtRef.current > 15_000 && !challenge && !missingKey) {
        loadParty();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadParty, challenge, missingKey]);

  if (loading && !state && !challenge && !missingKey) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center text-sm font-bold text-[#5C6B7F]">
        {t('loading')}
      </div>
    );
  }

  if (challenge) {
    return (
      <PasscodeGate
        challenge={challenge}
        error={passcodeError}
        onUnlock={(pw) => loadParty(pw, undefined, challenge.passcodeSalt)}
      />
    );
  }

  if (missingKey) {
    return (
      <MissingKeyGate
        partyCode={partyCode}
        onSubmitKey={(key) => {
          savePartyKey(partyCode, key);
          setMissingKey(false);
          loadParty();
        }}
      />
    );
  }

  if (error || !state) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <div className="rounded-3xl border border-[#FFD8CC] bg-[#FFF2EE] p-6 text-sm font-bold text-[#C2412B]">
          {error || 'Party not found'}
        </div>
        <Link
          to="/"
          className="tap-pop inline-flex items-center justify-center rounded-2xl bg-[#232B38] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#333E50]"
        >
          {t('backHome')}
        </Link>
      </div>
    );
  }

  const passcode = getSavedPasscode(partyCode);
  const currentMember =
    state.members.find((m) => m.memberId === currentMemberId && m.isActive) ?? null;
  const isHost = Boolean(
    state.isHost ?? (hostSession && state.config.hostSub && hostSession.sub === state.config.hostSub),
  );

  const ensureHost = async () => {
    if (hostSession && isHost) return hostSession;
    return onEnsureHostSignIn();
  };

  const handleJoinWithGoogle = async () => {
    const session = await onEnsureHostSignIn();
    const check = await apiClient.getParty(partyCode, passcode, session);
    if (!check.currentMemberId) {
      await apiClient.addMember(partyCode, session.name, passcode, session);
    }
    await loadParty(undefined, session);
  };

  const statusMeta: Record<PartyStatus, { label: string; cls: string }> = {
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

  const badge = statusMeta[state.config.status];

  return (
    <div className="relative mx-auto max-w-3xl px-4 pt-4 pb-28 space-y-4">
      <ConfettiBurst active={celebrate} />

      {/* Party Header Card */}
      <div className="summer-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-extrabold text-[#232B38] truncate">{state.config.title}</h1>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
                {badge.label}
              </span>
            </div>
            {state.config.description && (
              <p className="text-xs text-[#5C6B7F] mt-1">{state.config.description}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => loadParty()}
              className="tap-pop rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] p-2 text-[#5C6B7F] hover:bg-white"
              title={t('refresh')}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="tap-pop rounded-xl border border-[#C1E9DF] bg-[#EAF7F4] p-2 text-[#1E5E52] hover:bg-[#D7F0E9]"
              title={t('showQrCode')}
            >
              <QrCode className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={async () => {
                const inviteUrl = buildPartyInviteUrl(state.config.partyCode);
                const ok = await copyToClipboard(inviteUrl);
                if (ok) onNotify(t('copied'));
                else window.prompt(t('copyManualPrompt'), inviteUrl);
              }}
              className="tap-pop rounded-xl border border-[#FFD8CC] bg-[#FFF2EE] p-2 text-[#A83825] hover:bg-[#FFE6DE]"
              title={t('copyInviteLink')}
            >
              <Share2 className="h-4 w-4" />
            </button>
            {isHost && (
              <button
                type="button"
                onClick={() => setShowHostModal(true)}
                className="tap-pop rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] p-2 text-[#232B38] hover:bg-white"
                title={t('hostControlsTitle')}
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Active Identity Strip (2-Mode: Google or Local Guest, zero user-switching) */}
        <div className="flex items-center justify-between pt-2.5 border-t border-[#E2E8F0] text-xs">
          <div className="flex items-center gap-2">
            <UserCheck className="h-3.5 w-3.5 text-[#27796A]" />
            {currentMember ? (
              <>
                <span className="font-extrabold text-[#232B38]">{currentMember.displayName}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    hostSession
                      ? 'bg-[#EAF7F4] text-[#1E5E52] border border-[#C1E9DF]'
                      : 'bg-[#FEF6E0] text-[#8A5A10] border border-[#F6DF9F]'
                  }`}
                >
                  {hostSession ? t('authModeGoogle') : t('authModeGuest')}
                </span>
              </>
            ) : (
              <span className="text-[#7D8B9E]">—</span>
            )}
            <span className="rounded-full bg-[#F3F6FA] border border-[#E2E8F0] px-2 py-0.5 text-[11px] font-bold text-[#5C6B7F]">
              {state.config.partyCode}
            </span>
          </div>

          {!hostSession && (
            <button
              type="button"
              onClick={() => {
                handleJoinWithGoogle().catch((err) =>
                  onNotify(err instanceof Error ? err.message : 'Google Sign-In cancelled'),
                );
              }}
              className="font-extrabold text-[#C2412B] hover:underline"
            >
              {t('signInGoogleLink')}
            </button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'dates' && (
        <DatesTab
          state={state}
          currentMemberId={currentMemberId}
          isHost={isHost}
          onSaveAvailability={async (dates) => {
            if (!currentMemberId) return;
            await apiClient.saveAvailability(
              partyCode,
              currentMemberId,
              dates,
              passcode,
              hostSession,
            );
            await loadParty();
            onNotify(t('availabilitySaved'));
          }}
          onConfirmDate={async (startDate, endDate) => {
            const host = await ensureHost();
            const updated = await apiClient.patchParty(partyCode, host, {
              confirmedStartDate: startDate,
              confirmedEndDate: endDate,
              status: 'active',
            });
            setState({ ...updated, currentMemberId });
            triggerCelebration();
            onNotify(t('confirmedDateBanner'));
          }}
          onSkipToActive={async () => {
            const host = await ensureHost();
            const updated = await apiClient.patchParty(partyCode, host, { status: 'active' });
            setState({ ...updated, currentMemberId });
            setActiveTab('expenses');
          }}
        />
      )}

      {activeTab === 'expenses' && (
        <ExpensesTab
          state={state}
          currentMemberId={currentMemberId}
          passcode={passcode}
          onCreateExpense={async (payload: {
            item: string;
            paidByMemberId: string;
            originalAmount: string;
            currency: string;
            fxRate: string;
            baseAmountMinor: number;
            splitMemberIds: string[];
            note: string;
            receipt?: ReceiptChunkPayload;
          }) => {
            if (!currentMemberId) return;
            await apiClient.createExpense(
              partyCode,
              { ...payload, createdByMemberId: currentMemberId },
              passcode,
            );
            await loadParty();
          }}
          onUpdateExpense={async (expenseId: string, patch: Partial<Expense>) => {
            await apiClient.updateExpense(partyCode, expenseId, patch, passcode);
            await loadParty();
          }}
          onDeleteExpense={async (expenseId: string) => {
            await apiClient.deleteExpense(partyCode, expenseId, passcode);
            await loadParty();
          }}
        />
      )}

      {activeTab === 'settle' && (
        <SettleTab
          state={state}
          currentMemberId={currentMemberId}
          isHost={isHost}
          onFinalizeSettlements={async (mode: SettlementMode) => {
            const host = await ensureHost();
            const updated = await apiClient.finalizeSettlements(partyCode, host, mode);
            setState({ ...updated, currentMemberId });
            if (updated.config.status === 'settled') {
              triggerCelebration();
            }
          }}
          onReopenParty={async () => {
            const host = await ensureHost();
            const updated = await apiClient.patchParty(partyCode, host, { status: 'active' });
            setState({ ...updated, currentMemberId });
          }}
          onUpdateSettlementStatus={async (settlementId: string, status: SettlementStatus) => {
            if (!currentMemberId) return;
            const prevStatus = state.config.status;
            const updated = await apiClient.updateSettlementStatus(
              partyCode,
              settlementId,
              status,
              currentMemberId,
              passcode,
              hostSession,
            );
            setState({ ...updated, currentMemberId });
            if (prevStatus !== 'settled' && updated.config.status === 'settled') {
              triggerCelebration();
            }
          }}
          onNotify={onNotify}
        />
      )}

      {/* Airy Frosted Glass Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E2E8F0]/80 bg-white/88 backdrop-blur-xl safe-pb">
        <div className="mx-auto flex max-w-3xl px-2 pt-1.5 pb-1 gap-1.5">
          {[
            { id: 'dates' as TabKey, label: t('tabDates'), icon: CalendarDays },
            { id: 'expenses' as TabKey, label: t('tabExpenses'), icon: Receipt },
            { id: 'settle' as TabKey, label: t('tabSettle'), icon: Wallet },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`tap-pop flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl py-2 text-[11px] font-extrabold transition ${
                  active
                    ? 'bg-[#FFF2EE] text-[#C2412B]'
                    : 'text-[#5C6B7F] hover:bg-[#F3F6FA] hover:text-[#232B38]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.5]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {showIdentityModal && (
        <WhoAreYouModal
          canDismiss={Boolean(currentMember)}
          onContinueWithGoogle={handleJoinWithGoogle}
          onJoinAsGuest={async (displayName) => {
            await apiClient.addMember(partyCode, displayName, passcode, null);
            setShowIdentityModal(false);
            await loadParty(undefined, null);
          }}
          onClose={() => setShowIdentityModal(false)}
        />
      )}

      {showHostModal && (
        <HostControlsModal
          state={state}
          onUpdateSettings={async (patch) => {
            const host = await ensureHost();
            const updated = await apiClient.patchParty(partyCode, host, patch);
            setState({ ...updated, currentMemberId });
            if (patch.passcode === null) savePasscode(partyCode, '');
            else if (patch.passcode) savePasscode(partyCode, patch.passcode);
          }}
          onRemoveMember={async (memberId) => {
            const host = await ensureHost();
            await apiClient.removeMember(partyCode, memberId, host);
            await loadParty();
          }}
          onDeleteParty={async () => {
            const host = await ensureHost();
            await apiClient.deleteParty(partyCode, host);
            setShowHostModal(false);
            onNotify(t('partyDeleted'));
            navigate('/', { replace: true });
          }}
          onClose={() => setShowHostModal(false)}
        />
      )}

      {showQrModal && (
        <InviteQrModal
          title={state.config.title}
          partyCode={state.config.partyCode}
          inviteUrl={buildPartyInviteUrl(state.config.partyCode)}
          onNotify={onNotify}
          onClose={() => setShowQrModal(false)}
        />
      )}

      {state.config.status === 'settled' && activeTab === 'settle' && (
        <div className="flex items-center justify-center gap-1.5 text-xs font-extrabold text-[#27796A] pt-1">
          <CheckCircle2 className="h-4 w-4" />
          <span>{t('statusSettled')}</span>
        </div>
      )}
    </div>
  );
}
