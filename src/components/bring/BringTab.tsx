import { useMemo, useState, type FormEvent } from 'react';
import {
  Flame,
  Luggage,
  PackageOpen,
  Plus,
  Trash2,
} from 'lucide-react';
import type { BringItem, BringItemStatus, SquadState } from '@shared/types';
import { useI18n } from '@/i18n';

interface BringTabProps {
  state: SquadState;
  currentMemberId: string | null;
  isHost: boolean;
  onCreateItem: (payload: {
    name: string;
    quantity?: string;
    status?: BringItemStatus;
    claimedByMemberId?: string | null;
  }) => Promise<void>;
  onUpdateItem: (
    itemId: string,
    patch: {
      status?: BringItemStatus;
      claimedByMemberId?: string | null;
    },
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
}

const STATUS_ORDER: Record<BringItemStatus, number> = {
  unclaimed: 0,
  claimed: 1,
  packed: 2,
};

export function BringTab({
  state,
  currentMemberId,
  isHost,
  onCreateItem,
  onUpdateItem,
  onDeleteItem,
}: BringTabProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);

  const items = state.bringItems ?? [];
  const activeMembers = useMemo(
    () => state.members.filter((m) => m.isActive),
    [state.members],
  );

  const memberName = (id: string | null) =>
    (id && state.members.find((m) => m.memberId === id)?.displayName) || '';

  const counts = useMemo(() => {
    let unclaimed = 0;
    let claimed = 0;
    let packed = 0;
    for (const item of items) {
      if (item.status === 'packed') packed++;
      else if (item.status === 'claimed') claimed++;
      else unclaimed++;
    }
    return { unclaimed, claimed, packed };
  }, [items]);

  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.createdAt.localeCompare(b.createdAt),
      ),
    [items],
  );

  const handleQuickAdd = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !currentMemberId || busy) return;
    setBusy(true);
    try {
      await onCreateItem({
        name: trimmed,
        quantity: quantity.trim(),
        status: 'unclaimed',
        claimedByMemberId: null,
      });
      setName('');
      setQuantity('');
    } finally {
      setBusy(false);
    }
  };

  const handleStarterPack = async (rawList: string) => {
    if (!currentMemberId || busy) return;
    const starterNames = rawList
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (starterNames.length === 0) return;
    setBusy(true);
    try {
      for (const itemName of starterNames) {
        await onCreateItem({
          name: itemName,
          quantity: '',
          status: 'unclaimed',
          claimedByMemberId: null,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async (item: BringItem) => {
    if (!currentMemberId || busy) return;
    setBusy(true);
    try {
      await onUpdateItem(item.itemId, {
        status: 'claimed',
        claimedByMemberId: currentMemberId,
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePack = async (item: BringItem) => {
    if (!currentMemberId || busy) return;
    setBusy(true);
    try {
      await onUpdateItem(item.itemId, {
        status: 'packed',
        claimedByMemberId: item.claimedByMemberId ?? currentMemberId,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUnclaim = async (item: BringItem) => {
    if (!currentMemberId || busy) return;
    setBusy(true);
    try {
      await onUpdateItem(item.itemId, {
        status: 'unclaimed',
        claimedByMemberId: null,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReopenPacked = async (item: BringItem) => {
    if (!currentMemberId || busy) return;
    setBusy(true);
    try {
      await onUpdateItem(item.itemId, {
        status: item.claimedByMemberId ? 'claimed' : 'unclaimed',
        claimedByMemberId: item.claimedByMemberId,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (item: BringItem) => {
    if (busy || !window.confirm(t('bringDeleteConfirm'))) return;
    setBusy(true);
    try {
      await onDeleteItem(item.itemId);
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (item: BringItem, nextMemberId: string) => {
    if (!isHost || busy) return;
    setBusy(true);
    try {
      if (!nextMemberId) {
        await onUpdateItem(item.itemId, {
          status: 'unclaimed',
          claimedByMemberId: null,
        });
      } else {
        await onUpdateItem(item.itemId, {
          status: item.status === 'packed' ? 'packed' : 'claimed',
          claimedByMemberId: nextMemberId,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Inline Quick-Add */}
      <div className="summer-card rounded-3xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-[#232B38]">{t('bringTitle')}</h2>
            <p className="text-xs font-semibold text-[#5C6B7F]">{t('bringSub')}</p>
          </div>
          {items.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold tabular-nums">
              <span className="rounded-full bg-[#FFF2EE] border border-[#FFD8CC] px-2.5 py-0.5 text-[#A83825]">
                {t('bringUnclaimedSummary', { n: counts.unclaimed })}
              </span>
              <span className="rounded-full bg-[#EBF5FB] border border-[#C6E2F3] px-2.5 py-0.5 text-[#235A78]">
                {t('bringClaimedSummary', { n: counts.claimed })}
              </span>
              <span className="rounded-full bg-[#EAF7F4] border border-[#BCE5DC] px-2.5 py-0.5 text-[#1E5E52]">
                {t('bringPackedSummary', { n: counts.packed })}
              </span>
            </div>
          )}
        </div>

        <form onSubmit={handleQuickAdd} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('bringItemPlaceholder')}
            maxLength={120}
            disabled={!currentMemberId || busy}
            className="min-w-0 flex-1 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3.5 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] focus:border-[#C2412B] focus:bg-white focus:outline-none disabled:opacity-50"
          />
          <input
            type="text"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder={t('bringQtyPlaceholder')}
            maxLength={24}
            disabled={!currentMemberId || busy}
            className="w-20 shrink-0 rounded-2xl border border-[#E2E8F0] bg-[#F3F6FA] px-3 py-2.5 text-sm font-semibold text-[#232B38] placeholder:text-[#7D8B9E] tabular-nums focus:border-[#C2412B] focus:bg-white focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!currentMemberId || !name.trim() || busy}
            className="tap-pop inline-flex shrink-0 items-center gap-1.5 rounded-2xl bg-[#C2412B] px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-[#A63521] disabled:opacity-40"
          >
            <Plus className="h-4 w-4 stroke-[2.75]" />
            <span>{t('bringAddBtn')}</span>
          </button>
        </form>
      </div>

      {/* Empty State with Starter Packs */}
      {items.length === 0 ? (
        <div className="summer-card rounded-3xl p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EBF5FB] text-[#2F7AA3]">
            <PackageOpen className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-[#232B38]">{t('bringEmptyTitle')}</h3>
            <p className="text-xs font-semibold text-[#5C6B7F] max-w-sm mx-auto">
              {t('bringEmptyHint')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={!currentMemberId || busy}
              onClick={() => handleStarterPack(t('bringStarterBbqItems'))}
              className="tap-pop inline-flex items-center gap-1.5 rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] px-4 py-2 text-xs font-extrabold text-[#A83825] hover:bg-[#FFE6DE] disabled:opacity-40"
            >
              <Flame className="h-4 w-4" />
              <span>{t('bringStarterBbq')}</span>
            </button>
            <button
              type="button"
              disabled={!currentMemberId || busy}
              onClick={() => handleStarterPack(t('bringStarterTripItems'))}
              className="tap-pop inline-flex items-center gap-1.5 rounded-2xl border border-[#C6E2F3] bg-[#EBF5FB] px-4 py-2 text-xs font-extrabold text-[#235A78] hover:bg-[#DCEEF9] disabled:opacity-40"
            >
              <Luggage className="h-4 w-4" />
              <span>{t('bringStarterTrip')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="summer-card rounded-3xl divide-y divide-[#E2E8F0]/80 overflow-hidden">
          {sortedItems.map((item) => {
            const ownerName = memberName(item.claimedByMemberId);
            const isPacked = item.status === 'packed';
            const isClaimed = item.status === 'claimed';

            return (
              <div
                key={item.itemId}
                className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[#F8FAFC]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-sm font-extrabold break-words ${
                        isPacked ? 'line-through text-[#5C6B7F]' : 'text-[#232B38]'
                      }`}
                    >
                      {item.name}
                    </span>
                    {item.quantity && (
                      <span className="rounded-lg bg-[#F3F6FA] border border-[#E2E8F0] px-2 py-0.5 text-[11px] font-bold text-[#5C6B7F] tabular-nums">
                        {item.quantity}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs font-bold">
                    {isPacked ? (
                      <span className="text-[#1E5E52]">
                        {t('bringPackedBy', { name: ownerName || '—' })}
                      </span>
                    ) : isClaimed ? (
                      <span className="text-[#235A78]">
                        {t('bringClaimedBy', { name: ownerName || '—' })}
                      </span>
                    ) : (
                      <span className="text-[#A83825]">{t('bringStatusUnclaimed')}</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                  {isHost && (
                    <select
                      value={item.claimedByMemberId ?? ''}
                      onChange={(e) => handleAssign(item, e.target.value)}
                      disabled={busy}
                      aria-label={t('bringAssignAriaLabel')}
                      className="max-w-[120px] truncate rounded-xl border border-[#E2E8F0] bg-[#F3F6FA] px-2.5 py-1.5 text-xs font-bold text-[#232B38] focus:border-[#2F7AA3] focus:bg-white focus:outline-none disabled:opacity-40"
                    >
                      <option value="">
                        {item.status === 'unclaimed'
                          ? t('bringAssignPlaceholder')
                          : t('bringUnassignedOption')}
                      </option>
                      {activeMembers.map((m) => (
                        <option key={m.memberId} value={m.memberId}>
                          {m.displayName}
                        </option>
                      ))}
                      {item.claimedByMemberId &&
                        !activeMembers.some((m) => m.memberId === item.claimedByMemberId) && (
                          <option value={item.claimedByMemberId}>
                            {ownerName || item.claimedByMemberId}
                          </option>
                        )}
                    </select>
                  )}

                  {item.status === 'unclaimed' && (
                    <button
                      type="button"
                      disabled={!currentMemberId || busy}
                      onClick={() => handleClaim(item)}
                      className="tap-pop rounded-xl border border-[#FFD8CC] bg-[#FFF2EE] px-2.5 py-1.5 text-xs font-extrabold text-[#A83825] hover:bg-[#FFE6DE] disabled:opacity-40"
                    >
                      {t('bringClaimBtn')}
                    </button>
                  )}

                  {isClaimed && (
                    <>
                      <button
                        type="button"
                        disabled={!currentMemberId || busy}
                        onClick={() => handlePack(item)}
                        className="tap-pop rounded-xl border border-[#BCE5DC] bg-[#EAF7F4] px-2.5 py-1.5 text-xs font-extrabold text-[#1E5E52] hover:bg-[#D8F0EA] disabled:opacity-40"
                      >
                        {t('bringPackBtn')}
                      </button>
                      <button
                        type="button"
                        disabled={!currentMemberId || busy}
                        onClick={() => handleUnclaim(item)}
                        className="tap-pop rounded-xl px-2 py-1.5 text-xs font-bold text-[#5C6B7F] hover:bg-[#F3F6FA] hover:text-[#232B38] disabled:opacity-40"
                      >
                        {t('bringUnclaimBtn')}
                      </button>
                    </>
                  )}

                  {isPacked && (
                    <button
                      type="button"
                      disabled={!currentMemberId || busy}
                      onClick={() => handleReopenPacked(item)}
                      className="tap-pop rounded-xl px-2.5 py-1.5 text-xs font-bold text-[#5C6B7F] hover:bg-[#F3F6FA] hover:text-[#232B38] disabled:opacity-40"
                    >
                      {t('bringReopenBtn')}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!currentMemberId || busy}
                    onClick={() => handleDelete(item)}
                    className="tap-pop rounded-xl p-1.5 text-[#5C6B7F] hover:bg-[#FFF2EE] hover:text-[#C2412B] disabled:opacity-40"
                    title={t('delete')}
                    aria-label={t('delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
