import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck2, CalendarPlus, Check, Crown, Flame, Pointer, Sparkles, Users, X } from 'lucide-react';
import {
  computeContinuousRangeHeatmap,
  computeSingleDateHeatmap,
  enumerateDates,
} from '@shared/dateFinder';
import type { ContinuousRangeStat, SquadState } from '@shared/types';
import { useI18n } from '@/i18n';
import { downloadSquadIcs } from '@/utils/icsExport';
import { buildSquadInviteUrl } from '@/services/keyStore';

interface DatesTabProps {
  state: SquadState;
  currentMemberId: string | null;
  isHost: boolean;
  onSaveAvailability: (dates: string[]) => Promise<void>;
  onConfirmDate: (startDate: string, endDate: string) => Promise<void>;
  onSkipToActive: () => Promise<void>;
}

const INTENSITY_STYLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[#F3F6FA] border-[#E2E8F0] text-[#5C6B7F]',
  1: 'bg-[#E6F6F2] border-[#C1E9DF] text-[#1E5E52]',
  2: 'bg-[#B7E7DB] border-[#82D4C0] text-[#154A40]',
  3: 'bg-[#27796A] border-[#1F6357] text-white',
  4: 'bg-[#1F6357] border-[#1F6357] text-white shadow-sm',
};

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];

function getUtcWeekday(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function shortDayLabel(iso: string, locale: string): { day: string; month: string } {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const loc = locale === 'zh-TW' ? 'zh-HK' : 'en-US';
  return {
    day: String(d),
    month: dt.toLocaleDateString(loc, { month: 'short', timeZone: 'UTC' }),
  };
}

type DragAction = 'add' | 'remove';

const SWIPE_HINT_STORAGE_KEY = 'gaap3_seen_swipe_hint';

export function DatesTab({
  state,
  currentMemberId,
  isHost,
  onSaveAvailability,
  onConfirmDate,
  onSkipToActive,
}: DatesTabProps) {
  const { t, locale } = useI18n();
  const { config, members, availability } = state;

  const [viewMode, setViewMode] = useState<'mine' | 'heatmap'>(
    config.status === 'planning' ? 'mine' : 'heatmap',
  );
  const [saving, setSaving] = useState(false);
  const [selectedDayDetail, setSelectedDayDetail] = useState<string | null>(null);
  const [highlightedRange, setHighlightedRange] = useState<ContinuousRangeStat | null>(null);
  const calendarCardRef = useRef<HTMLDivElement | null>(null);
  const [minDaysFilter, setMinDaysFilter] = useState<number>(
    config.targetDurationDays > 0 ? config.targetDurationDays : 1,
  );
  const [showSwipeHint, setShowSwipeHint] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SWIPE_HINT_STORAGE_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const dismissSwipeHint = useCallback(() => {
    setShowSwipeHint(false);
    try {
      localStorage.setItem(SWIPE_HINT_STORAGE_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);

  // Drag-selection state refs for smooth pointermove across mouse & iOS touch
  const dragActionRef = useRef<DragAction | null>(null);
  const visitedInDragRef = useRef<Set<string>>(new Set());

  const candidateDates = useMemo(() => {
    if (!config.candidateStartDate || !config.candidateEndDate) return [];
    return enumerateDates(config.candidateStartDate, config.candidateEndDate);
  }, [config.candidateStartDate, config.candidateEndDate]);

  const leadingEmptyCount = candidateDates.length > 0 ? getUtcWeekday(candidateDates[0]) : 0;
  const weekdayLabels = locale === 'zh-TW' ? WEEKDAYS_ZH : WEEKDAYS_EN;
  const weekdayHeader = (
    <div className="grid grid-cols-7 gap-1.5 sm:gap-2 pb-1">
      {weekdayLabels.map((label, idx) => (
        <div
          key={label}
          className={`text-center text-[11px] font-extrabold ${
            idx === 0 || idx === 6 ? 'text-[#A83825]' : 'text-[#5C6B7F]'
          }`}
        >
          {label}
        </div>
      ))}
    </div>
  );

  const mySavedDates = useMemo(() => {
    if (!currentMemberId) return [];
    return availability.find((a) => a.memberId === currentMemberId)?.dates ?? [];
  }, [availability, currentMemberId]);

  const [draftDates, setDraftDates] = useState<Set<string>>(() => new Set(mySavedDates));

  useEffect(() => {
    setDraftDates(new Set(mySavedDates));
  }, [mySavedDates]);

  const activeMembers = useMemo(() => members.filter((m) => m.isActive), [members]);

  const singleResult = useMemo(
    () => computeSingleDateHeatmap(candidateDates, members, availability),
    [candidateDates, members, availability],
  );

  const rangeResult = useMemo(
    () =>
      computeContinuousRangeHeatmap(
        candidateDates,
        members,
        availability,
        config.targetDurationDays,
        minDaysFilter,
      ),
    [candidateDates, members, availability, config.targetDurationDays, minDaysFilter],
  );

  const applyDragAction = useCallback((date: string, action: DragAction) => {
    setDraftDates((prev) => {
      if (action === 'add') {
        if (prev.has(date)) return prev;
        const next = new Set(prev);
        next.add(date);
        return next;
      }
      if (!prev.has(date)) return prev;
      const next = new Set(prev);
      next.delete(date);
      return next;
    });
  }, []);

  useEffect(() => {
    const endDrag = () => {
      dragActionRef.current = null;
      visitedInDragRef.current.clear();
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  const handleTilePointerDown = (date: string, e: React.PointerEvent) => {
    e.preventDefault();
    const action: DragAction = draftDates.has(date) ? 'remove' : 'add';
    dragActionRef.current = action;
    visitedInDragRef.current = new Set([date]);
    applyDragAction(date, action);
  };

  const handleGridPointerMove = (e: React.PointerEvent) => {
    const action = dragActionRef.current;
    if (!action) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-date]');
    const date = el?.getAttribute('data-date');
    if (date && !visitedInDragRef.current.has(date)) {
      visitedInDragRef.current.add(date);
      applyDragAction(date, action);
      if (showSwipeHint && visitedInDragRef.current.size >= 2) {
        dismissSwipeHint();
      }
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveAvailability(Array.from(draftDates).sort());
      setViewMode('heatmap');
    } finally {
      setSaving(false);
    }
  };

  const handleExportIcs = () => {
    const url = buildSquadInviteUrl(config.squadCode);
    downloadSquadIcs(config, url);
  };

  const hasConfirmed = Boolean(config.confirmedStartDate);

  if (config.dateMode === 'confirmed' && candidateDates.length === 0) {
    return (
      <div className="space-y-4">
        <div className="rounded-3xl border border-[#C1E9DF] bg-[#EAF7F4] p-6 text-center space-y-3">
          <CalendarCheck2 className="mx-auto h-10 w-10 text-[#27796A]" />
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#1E5E52]">
            {t('confirmedDateBanner')}
          </div>
          <div className="text-xl font-extrabold text-[#232B38] tabular-nums">
            {config.confirmedEndDate && config.confirmedEndDate !== config.confirmedStartDate
              ? `${config.confirmedStartDate} → ${config.confirmedEndDate}`
              : config.confirmedStartDate}
          </div>
          {hasConfirmed && (
            <button
              type="button"
              onClick={handleExportIcs}
              className="tap-pop inline-flex items-center gap-1.5 rounded-2xl bg-[#27796A] px-4 py-2.5 text-xs font-extrabold text-white shadow-xs hover:bg-[#1F6357]"
            >
              <CalendarPlus className="h-4 w-4" />
              <span>{t('addToCalendar')}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const dayDetailStat = selectedDayDetail
    ? singleResult.days.find((d) => d.date === selectedDayDetail) ?? null
    : null;

  return (
    <div className="space-y-4">
      {hasConfirmed && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#C1E9DF] bg-[#EAF7F4] px-4 py-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <CalendarCheck2 className="h-5 w-5 text-[#27796A] shrink-0" />
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#1E5E52]">
                {t('confirmedDateBanner')}
              </div>
              <div className="text-sm font-extrabold text-[#232B38] tabular-nums">
                {config.confirmedEndDate && config.confirmedEndDate !== config.confirmedStartDate
                  ? `${config.confirmedStartDate} → ${config.confirmedEndDate}`
                  : config.confirmedStartDate}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleExportIcs}
            className="tap-pop inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#C1E9DF] px-3 py-1.5 text-xs font-extrabold text-[#1E5E52] hover:bg-[#D7F0E9]"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            <span>{t('addToCalendar')}</span>
          </button>
        </div>
      )}

      {/* Mode Switcher */}
      <div className="flex rounded-2xl bg-[#E8EEF5] p-1">
        <button
          type="button"
          onClick={() => setViewMode('mine')}
          className={`flex-1 rounded-xl py-2 text-xs font-extrabold transition ${
            viewMode === 'mine'
              ? 'bg-white text-[#C2412B] shadow-xs'
              : 'text-[#5C6B7F] hover:text-[#232B38]'
          }`}
        >
          {t('myAvailability')}
        </button>
        <button
          type="button"
          onClick={() => setViewMode('heatmap')}
          className={`flex-1 rounded-xl py-2 text-xs font-extrabold transition ${
            viewMode === 'heatmap'
              ? 'bg-white text-[#27796A] shadow-xs'
              : 'text-[#5C6B7F] hover:text-[#232B38]'
          }`}
        >
          {t('groupHeatmap')}
        </button>
      </div>

      {viewMode === 'mine' ? (
        <div className="summer-card rounded-3xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-semibold text-[#5C6B7F]">{t('tapDatesHint')}</p>
            <span className="rounded-full bg-[#FFF2EE] border border-[#FFD8CC] px-2.5 py-0.5 text-xs font-extrabold text-[#A83825] tabular-nums">
              {draftDates.size} / {candidateDates.length}
            </span>
          </div>

          {showSwipeHint && candidateDates.length >= 2 && (
            <div className="rounded-2xl border border-[#CFE4F2] bg-[#F1F8FD] px-3 py-2.5 flex items-center gap-3">
              <div aria-hidden="true" className="relative w-[74px] shrink-0 pb-2.5 pt-0.5">
                <div className="grid grid-cols-3 gap-1">
                  <div className="swipe-demo-tile-1 h-6 rounded-md border text-[10px] font-extrabold flex items-center justify-center tabular-nums">
                    12
                  </div>
                  <div className="swipe-demo-tile-2 h-6 rounded-md border text-[10px] font-extrabold flex items-center justify-center tabular-nums">
                    13
                  </div>
                  <div className="swipe-demo-tile-3 h-6 rounded-md border text-[10px] font-extrabold flex items-center justify-center tabular-nums">
                    14
                  </div>
                </div>
                <div className="swipe-demo-hand pointer-events-none absolute bottom-0 left-0 flex items-center justify-center rounded-full bg-white p-0.5 shadow-xs border border-[#CFE4F2] text-[#232B38]">
                  <Pointer className="h-3.5 w-3.5" />
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-[#1E4F70]">{t('swipeHintTitle')}</div>
                <div className="text-[11px] font-semibold text-[#4B6378] leading-snug">
                  {t('swipeHintDesc')}
                </div>
              </div>
              <button
                type="button"
                onClick={dismissSwipeHint}
                aria-label={t('gotIt')}
                title={t('gotIt')}
                className="tap-pop shrink-0 rounded-full p-1 text-[#5C6B7F] hover:bg-white/80 hover:text-[#232B38]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div>
            {weekdayHeader}
            <div
              onPointerMove={handleGridPointerMove}
              className="grid grid-cols-7 gap-1.5 sm:gap-2 touch-none select-none"
            >
              {Array.from({ length: leadingEmptyCount }).map((_, idx) => (
                <div key={`empty-mine-${idx}`} aria-hidden="true" />
              ))}
              {candidateDates.map((date) => {
                const isAvail = draftDates.has(date);
                const lbl = shortDayLabel(date, locale);
                return (
                  <button
                    key={date}
                    type="button"
                    data-date={date}
                    onPointerDown={(e) => handleTilePointerDown(date, e)}
                    className={`tap-pop relative flex flex-col items-center justify-center rounded-2xl border py-2 sm:py-2.5 px-0.5 ${
                      isAvail
                        ? 'border-[#A63521] bg-[#C2412B] text-white shadow-sm'
                        : 'border-[#E2E8F0] bg-[#F3F6FA] text-[#232B38] hover:border-[#C2412B]/45'
                    }`}
                  >
                    <span
                      className={`text-[9px] sm:text-[10px] font-bold ${
                        isAvail ? 'text-white/90' : 'text-[#5C6B7F]'
                      }`}
                    >
                      {lbl.month}
                    </span>
                    <span className="text-sm sm:text-base font-extrabold leading-tight tabular-nums">
                      {lbl.day}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={!currentMemberId || saving}
            onClick={handleSave}
            className="tap-pop w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#232B38] py-3.5 text-sm font-extrabold text-white hover:bg-[#333E50] disabled:opacity-40"
          >
            <Check className="h-4 w-4" />
            <span>{saving ? t('saving') : t('saveAvailability')}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Calendar Heatmap Grid */}
          <div ref={calendarCardRef} className="summer-card rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#232B38]">
                <Flame className="h-4 w-4 text-[#C2412B]" />
                <span>{t('groupHeatmap')}</span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[#5C6B7F] tabular-nums">
                <Users className="h-3.5 w-3.5" />
                {singleResult.respondingCount}/{activeMembers.length}
              </span>
            </div>

            {highlightedRange && (
              <div className="rounded-2xl border border-[#C5E2F5] bg-[#EBF5FB] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="rounded-full bg-[#2F7AA3] px-2.5 py-0.5 text-[10px] font-extrabold text-white">
                      {t('previewingRange')}
                    </span>
                    <span className="text-xs font-extrabold text-[#232B38] tabular-nums">
                      {highlightedRange.startDate === highlightedRange.endDate
                        ? highlightedRange.startDate
                        : `${highlightedRange.startDate} → ${highlightedRange.endDate}`}
                    </span>
                    <span className="text-[11px] font-bold text-[#235A78] tabular-nums">
                      ·{' '}
                      {highlightedRange.dayCount === 1
                        ? t('oneDay')
                        : t('consecutiveDays', { d: highlightedRange.dayCount })}{' '}
                      ·{' '}
                      {t('attendeesRatio', {
                        a: highlightedRange.attendeeCount,
                        t: activeMembers.length,
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHighlightedRange(null)}
                    className="tap-pop inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#235A78] border border-[#C5E2F5] hover:bg-[#F3F8FC] shrink-0"
                  >
                    <X className="h-3 w-3" />
                    <span>{t('clearPreview')}</span>
                  </button>
                </div>
                <div className="text-[11px] font-semibold text-[#235A78]">
                  {t('allDaysAvailable')}{' '}
                  {highlightedRange.attendeeIds
                    .map((id) => activeMembers.find((m) => m.memberId === id)?.displayName ?? id)
                    .join(', ')}
                </div>
              </div>
            )}

            <div>
              {weekdayHeader}
              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {Array.from({ length: leadingEmptyCount }).map((_, idx) => (
                  <div key={`empty-heat-${idx}`} aria-hidden="true" />
                ))}
                {(() => {
                  const rangeDates = highlightedRange
                    ? enumerateDates(highlightedRange.startDate, highlightedRange.endDate)
                    : [];
                  const rangeSeqMap = new Map(rangeDates.map((d, idx) => [d, idx + 1]));

                  return singleResult.days.map((stat) => {
                    const lbl = shortDayLabel(stat.date, locale);
                    const seqNum = rangeSeqMap.get(stat.date);
                    const inHighlightedRange = seqNum !== undefined;
                    const dimmed = Boolean(highlightedRange) && !inHighlightedRange;

                    return (
                      <button
                        key={stat.date}
                        type="button"
                        onClick={() => setSelectedDayDetail(stat.date)}
                        className={`tap-pop relative flex flex-col items-center justify-center rounded-2xl border py-2 px-0.5 transition ${
                          inHighlightedRange
                            ? 'bg-[#2F7AA3] border-[#26678A] text-white shadow-md scale-[1.03]'
                            : INTENSITY_STYLES[stat.intensity]
                        } ${dimmed ? 'opacity-35' : ''} ${
                          selectedDayDetail === stat.date && !inHighlightedRange
                            ? 'ring-2 ring-[#232B38]'
                            : ''
                        }`}
                      >
                        {inHighlightedRange && (
                          <span className="absolute -top-1.5 right-0.5 sm:right-1 rounded-full bg-[#FEF6E0] border border-[#F6DF9F] px-1.5 py-0.5 text-[9px] font-extrabold text-[#232B38] shadow-xs tabular-nums leading-none">
                            {seqNum}
                          </span>
                        )}
                        {!highlightedRange && stat.isBest && config.dateMode === 'single' && (
                          <Crown className="absolute -top-2 right-0.5 sm:right-1 h-4 w-4 text-[#D99B26] fill-[#F4C462] drop-shadow-xs" />
                        )}
                        <span className="text-[9px] sm:text-[10px] opacity-85 font-bold">{lbl.month}</span>
                        <span className="text-sm sm:text-base font-extrabold leading-tight tabular-nums">{lbl.day}</span>
                        <span className="text-[9px] sm:text-[10px] font-extrabold tabular-nums">
                          {stat.attendeeCount}/{activeMembers.length}
                        </span>
                      </button>
                    );
                  });
                })()}
              </div>
            </div>

            {dayDetailStat && (
              <div className="rounded-2xl bg-[#F3F6FA] border border-[#E2E8F0] p-3 text-xs space-y-2">
                <div className="flex items-center justify-between font-extrabold text-[#232B38] tabular-nums">
                  <span>{dayDetailStat.date}</span>
                  <span>
                    {dayDetailStat.attendeeCount}/{activeMembers.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeMembers.map((m) => {
                    const yes = dayDetailStat.attendeeIds.includes(m.memberId);
                    return (
                      <span
                        key={m.memberId}
                        className={`rounded-full px-2.5 py-0.5 font-bold ${
                          yes
                            ? 'bg-[#EAF7F4] text-[#1E5E52]'
                            : 'bg-[#E2E8F0] text-[#5C6B7F] line-through'
                        }`}
                      >
                        {m.displayName}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Ranked Best Dates / Continuous Ranges */}
          {config.dateMode === 'single' ? (
            <div className="summer-card rounded-3xl p-4 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
                {t('bestDatesTitle')}
              </h3>
              {singleResult.maxCount === 0 ? (
                <p className="text-xs text-[#5C6B7F]">{t('noResponsesYet')}</p>
              ) : (
                <div className="space-y-2">
                  {singleResult.bestDates.map((d) => (
                    <div
                      key={d}
                      className="flex items-center justify-between rounded-2xl border border-[#F6DF9F] bg-[#FEF6E0]/75 px-4 py-3 gap-2 flex-wrap"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <Crown className="h-4 w-4 text-[#B67A19] fill-[#F4C462]" />
                        <span className="font-extrabold text-[#232B38] tabular-nums">{d}</span>
                        <span className="text-xs font-bold text-[#1E5E52] tabular-nums">
                          {t('attendeesRatio', {
                            a: singleResult.maxCount,
                            t: activeMembers.length,
                          })}
                        </span>
                      </div>
                      {isHost && (
                        <button
                          type="button"
                          onClick={() => onConfirmDate(d, d)}
                          className="tap-pop rounded-xl bg-[#27796A] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-[#1F6357]"
                        >
                          {t('confirmThisDate')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="summer-card rounded-3xl p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5C6B7F]">
                  {t('bestRangesTitle')}
                </h3>
                {config.targetDurationDays === 0 && (
                  <div className="flex items-center gap-1 text-[11px] font-bold">
                    <span className="text-[#5C6B7F]">{t('minDaysFilter')}</span>
                    {[1, 2, 3, 4, 5].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setMinDaysFilter(d)}
                        className={`tap-pop rounded-lg px-2 py-0.5 tabular-nums ${
                          minDaysFilter === d
                            ? 'bg-[#2F7AA3] text-white'
                            : 'bg-[#F3F6FA] text-[#5C6B7F] hover:bg-[#E2E8F0]'
                        }`}
                      >
                        {d === 1 ? t('allDays') : `${d}+`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {rangeResult.ranges.length === 0 ? (
                <p className="text-xs text-[#5C6B7F]">{t('noResponsesYet')}</p>
              ) : (
                <div className="space-y-2">
                  {rangeResult.ranges.slice(0, 6).map((r, idx) => {
                    const isActivePreview =
                      highlightedRange?.startDate === r.startDate &&
                      highlightedRange?.endDate === r.endDate;
                    return (
                      <div
                        key={`${r.startDate}-${r.endDate}`}
                        onClick={() => {
                          if (isActivePreview) {
                            setHighlightedRange(null);
                          } else {
                            setHighlightedRange(r);
                            calendarCardRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'nearest',
                            });
                          }
                        }}
                        className={`cursor-pointer rounded-2xl border p-3.5 transition ${
                          isActivePreview
                            ? 'border-[#2F7AA3] bg-[#EBF5FB] shadow-sm'
                            : idx === 0
                              ? 'border-[#F6DF9F] bg-[#FEF6E0]/70 hover:border-[#2F7AA3]'
                              : 'border-[#E2E8F0] bg-[#F3F6FA]/75 hover:border-[#2F7AA3]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              {idx === 0 && (
                                <Sparkles className="h-4 w-4 text-[#B67A19] shrink-0" />
                              )}
                              <span className="font-extrabold text-sm text-[#232B38] tabular-nums">
                                {r.startDate === r.endDate
                                  ? r.startDate
                                  : `${r.startDate} → ${r.endDate}`}
                              </span>
                              {isActivePreview && (
                                <span className="rounded-full bg-[#2F7AA3] px-2 py-0.5 text-[10px] font-extrabold text-white">
                                  {t('previewingRange')}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-xs font-bold flex-wrap">
                              <span className="rounded-full bg-[#EAF7F4] px-2.5 py-0.5 text-[#1E5E52] tabular-nums">
                                {t('attendeesRatio', {
                                  a: r.attendeeCount,
                                  t: activeMembers.length,
                                })}
                              </span>
                              <span className="rounded-full bg-[#FFF2EE] px-2.5 py-0.5 text-[#A83825] tabular-nums">
                                {r.dayCount === 1
                                  ? t('oneDay')
                                  : t('consecutiveDays', { d: r.dayCount })}
                              </span>
                            </div>
                          </div>

                          {isHost && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onConfirmDate(r.startDate, r.endDate);
                              }}
                              className="tap-pop rounded-xl bg-[#27796A] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-[#1F6357] shrink-0"
                            >
                              {t('confirmThisRange')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {isHost && config.status === 'planning' && (
            <button
              type="button"
              onClick={onSkipToActive}
              className="tap-pop w-full rounded-2xl border border-[#FFD8CC] bg-[#FFF2EE] py-2.5 text-xs font-extrabold text-[#A83825] hover:bg-[#FFE6DE]"
            >
              {t('skipToActive')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
