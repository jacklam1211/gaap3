import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CalendarDays,
  CheckCircle2,
  PackageCheck,
  QrCode,
  Receipt,
  RefreshCw,
  Settings,
  Share2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  BringItemStatus,
  Expense,
  PasscodeChallenge,
  SquadState,
  SquadStatus,
  ReceiptChunkPayload,
  SettlementMode,
  SettlementStatus,
} from '@shared/types';
import { BringTab } from '@/components/bring/BringTab';
import { ConfettiBurst } from '@/components/common/ConfettiBurst';
import { DatesTab } from '@/components/dates/DatesTab';
import { ExpensesTab } from '@/components/expenses/ExpensesTab';
import { HostControlsModal } from '@/components/squad/HostControlsModal';
import { InviteQrModal } from '@/components/squad/InviteQrModal';
import { MissingKeyGate } from '@/components/squad/MissingKeyGate';
import { PasscodeGate } from '@/components/squad/PasscodeGate';
import { WhoAreYouModal } from '@/components/squad/WhoAreYouModal';
import { SettleTab } from '@/components/settlement/SettleTab';
import { useI18n } from '@/i18n';
import {
  apiClient,
  getSavedPasscode,
  recordRecentSquad,
  removeRecentSquad,
  savePasscode,
} from '@/services/apiClient';
import type { HostAuthSession } from '@/services/googleDrive';
import {
  buildSquadInviteUrl,
  captureKeyFromLocationHash,
  saveSquadKey,
} from '@/services/keyStore';
import { copyToClipboard } from '@/utils/clipboard';

interface SquadPageProps {
  hostSession: HostAuthSession | null;
  onEnsureHostSignIn: () => Promise<HostAuthSession>;
  onNotify: (msg: string) => void;
}

type TabKey = 'dates' | 'bring' | 'expenses' | 'settle';

export function SquadPage({ hostSession, onEnsureHostSignIn, onNotify }: SquadPageProps) {
  const { code = '' } = useParams<{ code: string }>();
  const squadCode = code.toUpperCase();
  const navigate = useNavigate();
  const { t } = useI18n();

  const [state, setState] = useState<SquadState | null>(null);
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

  const loadSquad = useCallback(
    async (
      passcodeOverride?: string,
      authOverride?: HostAuthSession | null,
      passcodeSaltOverride?: string,
    ) => {
      setLoading(true);
      setError('');
      setMissingKey(false);
      const passcode = passcodeOverride ?? getSavedPasscode(squadCode);
      const activeAuth = authOverride !== undefined ? authOverride : hostSession;
      try {
        const loaded = await apiClient.getSquad(squadCode, passcode, activeAuth, {
          passcodeSalt: passcodeSaltOverride,
        });
        lastFetchAtRef.current = Date.now();
        setState(loaded);
        setChallenge(null);
        setPasscodeError(false);
        setMissingKey(false);

        if (passcodeOverride) {
          savePasscode(squadCode, passcodeOverride);
        }

        recordRecentSquad({
          squadCode: loaded.config.squadCode,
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
            removeRecentSquad(squadCode);
          }
          setError(e.message || 'Failed to load squad');
        }
      } finally {
        setLoading(false);
      }
    },
    [squadCode, hostSession],
  );

  useEffect(() => {
    captureKeyFromLocationHash(squadCode);
    loadSquad();
  }, [squadCode, hostSession?.sub, loadSquad]);

  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastFetchAtRef.current > 15_000 && !challenge && !missingKey) {
        loadSquad();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadSquad, challenge, missingKey]);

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
        onUnlock={(pw) => loadSquad(pw, undefined, challenge.passcodeSalt)}
      />
    );
  }

  if (missingKey) {
    return (
      <MissingKeyGate
        squadCode={squadCode}
        onSubmitKey={(key) => {
          saveSquadKey(squadCode, key);
          setMissingKey(false);
          loadSquad();
        }}
      />
    );
  }

  if (error || !state) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <div className="rounded-3xl border border-[#FFD8CC] bg-[#FFF2EE] p-6 text-sm font-bold text-[#C2412B]">
          {error || 'Squad not found'}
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

  const passcode = getSavedPasscode(squadCode);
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
    const check = await apiClient.getSquad(squadCode, passcode, session);
    if (!check.currentMemberId) {
      await apiClient.addMember(squadCode, session.name, passcode, session);
    }
    await loadSquad(undefined, session);
  };

  const statusMeta: Record<SquadStatus, { label: string; cls: string }> = {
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

      {/* Squad Header Card */}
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
              onClick={() => loadSquad()}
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
                const inviteUrl = buildSquadInviteUrl(state.config.squadCode);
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
              {state.config.squadCode}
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
              squadCode,
              currentMemberId,
              dates,
              passcode,
              hostSession,
            );
            await loadSquad();
            onNotify(t('availabilitySaved'));
          }}
          onConfirmDate={async (startDate, endDate) => {
            const host = await ensureHost();
            const updated = await apiClient.patchSquad(squadCode, host, {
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
            const updated = await apiClient.patchSquad(squadCode, host, { status: 'active' });
            setState({ ...updated, currentMemberId });
            setActiveTab('expenses');
          }}
        />
      )}

      {activeTab === 'bring' && (
        <BringTab
          state={state}
          currentMemberId={currentMemberId}
          isHost={isHost}
          onCreateItem={async (payload: {
            name: string;
            quantity?: string;
            status?: BringItemStatus;
            claimedByMemberId?: string | null;
          }) => {
            if (!currentMemberId) return;
            await apiClient.createBringItem(
              squadCode,
              { ...payload, createdByMemberId: currentMemberId },
              passcode,
              hostSession,
            );
            await loadSquad();
          }}
          onUpdateItem={async (
            itemId: string,
            patch: { status?: BringItemStatus; claimedByMemberId?: string | null },
          ) => {
            await apiClient.updateBringItem(squadCode, itemId, patch, passcode, hostSession);
            await loadSquad();
          }}
          onDeleteItem={async (itemId: string) => {
            await apiClient.deleteBringItem(squadCode, itemId, passcode, hostSession);
            await loadSquad();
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
              squadCode,
              { ...payload, createdByMemberId: currentMemberId },
              passcode,
            );
            await loadSquad();
          }}
          onUpdateExpense={async (expenseId: string, patch: Partial<Expense>) => {
            await apiClient.updateExpense(squadCode, expenseId, patch, passcode);
            await loadSquad();
          }}
          onDeleteExpense={async (expenseId: string) => {
            await apiClient.deleteExpense(squadCode, expenseId, passcode);
            await loadSquad();
          }}
          onCreatePoolDeposit={async (payload: {
            treasurerMemberId: string;
            perPersonBaseMinor: number;
            contributorMemberIds: string[];
            note: string;
          }) => {
            if (!currentMemberId) return;
            await apiClient.createPoolDeposit(
              squadCode,
              { ...payload, createdByMemberId: currentMemberId },
              passcode,
              hostSession,
            );
            await loadSquad();
          }}
          onDeletePoolDeposit={async (depositId: string) => {
            await apiClient.deletePoolDeposit(squadCode, depositId, passcode, hostSession);
            await loadSquad();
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
            const updated = await apiClient.finalizeSettlements(squadCode, host, mode);
            setState({ ...updated, currentMemberId });
            if (updated.config.status === 'settled') {
              triggerCelebration();
            }
          }}
          onReopenSquad={async () => {
            const host = await ensureHost();
            const updated = await apiClient.patchSquad(squadCode, host, { status: 'active' });
            setState({ ...updated, currentMemberId });
          }}
          onUpdateSettlementStatus={async (settlementId: string, status: SettlementStatus) => {
            if (!currentMemberId) return;
            const prevStatus = state.config.status;
            const updated = await apiClient.updateSettlementStatus(
              squadCode,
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
            { id: 'dates' as TabKey, label: t('tabDates'), icon: CalendarDays, badge: 0 },
            {
              id: 'bring' as TabKey,
              label: t('tabBring'),
              icon: PackageCheck,
              badge: (state.bringItems ?? []).filter((b) => b.status === 'unclaimed').length,
            },
            { id: 'expenses' as TabKey, label: t('tabExpenses'), icon: Receipt, badge: 0 },
            { id: 'settle' as TabKey, label: t('tabSettle'), icon: Wallet, badge: 0 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`tap-pop relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl py-2 text-[11px] font-extrabold transition ${
                  active
                    ? 'bg-[#FFF2EE] text-[#C2412B]'
                    : 'text-[#5C6B7F] hover:bg-[#F3F6FA] hover:text-[#232B38]'
                }`}
              >
                <div className="relative">
                  <Icon className={`h-5 w-5 ${active ? 'stroke-[2.5]' : ''}`} />
                  {tab.badge > 0 && (
                    <span className="absolute -right-2.5 -top-1 rounded-full bg-[#C2412B] px-1.5 py-px text-[9px] font-extrabold leading-tight text-white tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </div>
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
            await apiClient.addMember(squadCode, displayName, passcode, null);
            setShowIdentityModal(false);
            await loadSquad(undefined, null);
          }}
          onClose={() => setShowIdentityModal(false)}
        />
      )}

      {showHostModal && (
        <HostControlsModal
          state={state}
          onUpdateSettings={async (patch) => {
            const host = await ensureHost();
            const updated = await apiClient.patchSquad(squadCode, host, patch);
            setState({ ...updated, currentMemberId });
            if (patch.passcode === null) savePasscode(squadCode, '');
            else if (patch.passcode) savePasscode(squadCode, patch.passcode);
          }}
          onRemoveMember={async (memberId) => {
            const host = await ensureHost();
            await apiClient.removeMember(squadCode, memberId, host);
            await loadSquad();
          }}
          onDeleteSquad={async () => {
            const host = await ensureHost();
            await apiClient.deleteSquad(squadCode, host);
            setShowHostModal(false);
            onNotify(t('squadDeleted'));
            navigate('/', { replace: true });
          }}
          onClose={() => setShowHostModal(false)}
        />
      )}

      {showQrModal && (
        <InviteQrModal
          title={state.config.title}
          squadCode={state.config.squadCode}
          inviteUrl={buildSquadInviteUrl(state.config.squadCode)}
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
