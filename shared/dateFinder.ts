import type {
  AvailabilityRecord,
  ContinuousRangeHeatmapResult,
  ContinuousRangeStat,
  Member,
  SingleDateHeatmapResult,
  SingleDateStat,
} from './types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseUtcDateMs(dateStr: string): number | null {
  if (!ISO_DATE_RE.test(dateStr)) return null;
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const ms = Date.UTC(y, m - 1, d);
  const verify = new Date(ms);
  if (
    verify.getUTCFullYear() !== y ||
    verify.getUTCMonth() !== m - 1 ||
    verify.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

function formatUtcDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Enumerates inclusive YYYY-MM-DD dates using pure UTC arithmetic so DST shifts
 * never drop or duplicate calendar days. Caps at 180 days for safety.
 */
export function enumerateDates(startDate: string, endDate: string, maxDays = 180): string[] {
  const startMs = parseUtcDateMs(startDate);
  const endMs = parseUtcDateMs(endDate);
  if (startMs === null || endMs === null || endMs < startMs) {
    return [];
  }
  const dayMs = 86_400_000;
  const totalDays = Math.floor((endMs - startMs) / dayMs) + 1;
  const limit = Math.min(totalDays, maxDays);
  const out: string[] = [];
  for (let i = 0; i < limit; i++) {
    out.push(formatUtcDate(startMs + i * dayMs));
  }
  return out;
}

function buildActiveAvailabilityMap(
  members: Member[],
  availability: AvailabilityRecord[],
): { activeMembers: Member[]; memberDates: Map<string, Set<string>>; respondingCount: number } {
  const activeMembers = members.filter((m) => m.isActive);
  const activeSet = new Set(activeMembers.map((m) => m.memberId));
  const memberDates = new Map<string, Set<string>>();
  let respondingCount = 0;

  for (const rec of availability) {
    if (!activeSet.has(rec.memberId)) continue;
    const valid = new Set(rec.dates.filter((d) => ISO_DATE_RE.test(d)));
    memberDates.set(rec.memberId, valid);
    if (valid.size > 0) {
      respondingCount++;
    }
  }

  return { activeMembers, memberDates, respondingCount };
}

function computeIntensity(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || maxCount <= 0) return 0;
  if (count === maxCount) return 4;
  const ratio = count / maxCount;
  if (ratio >= 0.75) return 3;
  if (ratio >= 0.45) return 2;
  return 1;
}

/**
 * Part 1 (Single Date): Computes daily counts, 5-level heatmap intensities, and tied best dates.
 */
export function computeSingleDateHeatmap(
  dates: string[],
  members: Member[],
  availability: AvailabilityRecord[],
): SingleDateHeatmapResult {
  const { activeMembers, memberDates, respondingCount } = buildActiveAvailabilityMap(
    members,
    availability,
  );

  const rawCounts: { date: string; attendeeIds: string[] }[] = dates.map((date) => {
    const attendeeIds: string[] = [];
    for (const member of activeMembers) {
      if (memberDates.get(member.memberId)?.has(date)) {
        attendeeIds.push(member.memberId);
      }
    }
    return { date, attendeeIds };
  });

  let maxCount = 0;
  for (const entry of rawCounts) {
    if (entry.attendeeIds.length > maxCount) {
      maxCount = entry.attendeeIds.length;
    }
  }

  const bestDates: string[] = [];
  const days: SingleDateStat[] = rawCounts.map((entry) => {
    const attendeeCount = entry.attendeeIds.length;
    const isBest = maxCount > 0 && attendeeCount === maxCount;
    if (isBest) bestDates.push(entry.date);
    return {
      date: entry.date,
      attendeeIds: entry.attendeeIds,
      attendeeCount,
      intensity: computeIntensity(attendeeCount, maxCount),
      isBest,
    };
  });

  return {
    days,
    maxCount,
    bestDates,
    respondingCount,
  };
}

function decodeMaskToMemberIds(mask: bigint, activeMembers: Member[]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < activeMembers.length; i++) {
    if ((mask & (1n << BigInt(i))) !== 0n) {
      ids.push(activeMembers[i].memberId);
    }
  }
  return ids;
}

/**
 * Part 1 (Continuous Date Range):
 * Uses BigInt bitmask rolling intersections across contiguous intervals [L, R].
 * - If `targetDurationDays > 0`, ranks all fixed-length K-day windows.
 * - Otherwise, filters to non-dominated continuous ranges and ranks by
 *   (attendeeCount DESC, dayCount DESC, startDate ASC).
 */
export function computeContinuousRangeHeatmap(
  dates: string[],
  members: Member[],
  availability: AvailabilityRecord[],
  targetDurationDays = 0,
  minDays = 1,
): ContinuousRangeHeatmapResult {
  const single = computeSingleDateHeatmap(dates, members, availability);
  const dayIntensity: Record<string, SingleDateStat> = {};
  for (const stat of single.days) {
    dayIntensity[stat.date] = stat;
  }

  const { activeMembers, memberDates, respondingCount } = buildActiveAvailabilityMap(
    members,
    availability,
  );

  const n = dates.length;
  if (n === 0 || activeMembers.length === 0) {
    return {
      ranges: [],
      dayIntensity,
      maxAttendeeCount: 0,
      respondingCount,
    };
  }

  const dayMasks: bigint[] = dates.map((date) => {
    let mask = 0n;
    for (let i = 0; i < activeMembers.length; i++) {
      if (memberDates.get(activeMembers[i].memberId)?.has(date)) {
        mask |= 1n << BigInt(i);
      }
    }
    return mask;
  });

  interface RawInterval {
    L: number;
    R: number;
    dayCount: number;
    mask: bigint;
    attendeeCount: number;
  }

  const intervals: RawInterval[] = [];

  if (targetDurationDays > 0) {
    const k = Math.min(targetDurationDays, n);
    for (let L = 0; L <= n - k; L++) {
      const R = L + k - 1;
      let mask = dayMasks[L];
      for (let i = L + 1; i <= R; i++) {
        mask &= dayMasks[i];
        if (mask === 0n) break;
      }
      if (mask !== 0n) {
        const attendeeIds = decodeMaskToMemberIds(mask, activeMembers);
        intervals.push({
          L,
          R,
          dayCount: k,
          mask,
          attendeeCount: attendeeIds.length,
        });
      }
    }
  } else {
    const effectiveMinDays = Math.max(1, minDays);
    const allIntervals: RawInterval[] = [];

    for (let L = 0; L < n; L++) {
      let mask = dayMasks[L];
      if (mask === 0n) continue;
      for (let R = L; R < n; R++) {
        if (R > L) {
          mask &= dayMasks[R];
          if (mask === 0n) break;
        }
        const dayCount = R - L + 1;
        if (dayCount >= effectiveMinDays) {
          const attendeeIds = decodeMaskToMemberIds(mask, activeMembers);
          allIntervals.push({
            L,
            R,
            dayCount,
            mask,
            attendeeCount: attendeeIds.length,
          });
        }
      }
    }

    // Keep only non-dominated intervals:
    // Drop [L, R] if a strictly enclosing interval [L', R'] has >= attendeeCount.
    for (const candidate of allIntervals) {
      let dominated = false;
      for (const other of allIntervals) {
        if (other === candidate) continue;
        if (
          other.L <= candidate.L &&
          other.R >= candidate.R &&
          other.dayCount > candidate.dayCount &&
          other.attendeeCount >= candidate.attendeeCount
        ) {
          dominated = true;
          break;
        }
      }
      if (!dominated) {
        intervals.push(candidate);
      }
    }
  }

  intervals.sort((a, b) => {
    if (b.attendeeCount !== a.attendeeCount) return b.attendeeCount - a.attendeeCount;
    if (b.dayCount !== a.dayCount) return b.dayCount - a.dayCount;
    return a.L - b.L;
  });

  const ranges: ContinuousRangeStat[] = intervals.map((item) => {
    const attendeeIds = decodeMaskToMemberIds(item.mask, activeMembers);
    return {
      startDate: dates[item.L],
      endDate: dates[item.R],
      dayCount: item.dayCount,
      attendeeIds,
      attendeeCount: attendeeIds.length,
      totalResponding: respondingCount,
    };
  });

  const maxAttendeeCount = ranges.length > 0 ? ranges[0].attendeeCount : 0;

  return {
    ranges,
    dayIntensity,
    maxAttendeeCount,
    respondingCount,
  };
}
