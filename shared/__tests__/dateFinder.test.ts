import { describe, expect, it } from 'vitest';
import {
  computeContinuousRangeHeatmap,
  computeSingleDateHeatmap,
  enumerateDates,
} from '../dateFinder';
import type { AvailabilityRecord, Member } from '../types';

function makeMembers(): Member[] {
  return [
    { memberId: 'm1', displayName: 'Alice', isHost: true, avatarColor: '#FF6B4A', joinedAt: '', isActive: true },
    { memberId: 'm2', displayName: 'Bob', isHost: false, avatarColor: '#3B82F6', joinedAt: '', isActive: true },
    { memberId: 'm3', displayName: 'Carol', isHost: false, avatarColor: '#10B981', joinedAt: '', isActive: true },
    { memberId: 'm4', displayName: 'Inactive', isHost: false, avatarColor: '#94A3B8', joinedAt: '', isActive: false },
  ];
}

describe('enumerateDates', () => {
  it('enumerates dates accurately across month, leap-year, and DST boundaries', () => {
    expect(enumerateDates('2024-02-28', '2024-03-02')).toEqual([
      '2024-02-28',
      '2024-02-29',
      '2024-03-01',
      '2024-03-02',
    ]);
    expect(enumerateDates('2026-10-31', '2026-11-02')).toEqual([
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(enumerateDates('2026-12-05', '2026-12-01')).toEqual([]);
  });
});

describe('computeSingleDateHeatmap', () => {
  it('highlights tied best dates and ignores inactive members', () => {
    const members = makeMembers();
    const dates = enumerateDates('2026-12-20', '2026-12-23');
    const availability: AvailabilityRecord[] = [
      { memberId: 'm1', dates: ['2026-12-20', '2026-12-22'], updatedAt: '' },
      { memberId: 'm2', dates: ['2026-12-20', '2026-12-21', '2026-12-22'], updatedAt: '' },
      { memberId: 'm3', dates: ['2026-12-21'], updatedAt: '' },
      { memberId: 'm4', dates: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], updatedAt: '' },
    ];

    const res = computeSingleDateHeatmap(dates, members, availability);
    expect(res.maxCount).toBe(2);
    expect(res.respondingCount).toBe(3);
    expect(res.bestDates).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
    expect(res.days[3].attendeeCount).toBe(0);
    expect(res.days[3].intensity).toBe(0);
  });
});

describe('computeContinuousRangeHeatmap', () => {
  it('ranks non-dominated continuous ranges by attendeeCount then consecutive dayCount', () => {
    const members = makeMembers().slice(0, 3);
    const dates = enumerateDates('2026-12-20', '2026-12-26');
    const availability: AvailabilityRecord[] = [
      {
        memberId: 'm1',
        dates: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
        updatedAt: '',
      },
      {
        memberId: 'm2',
        dates: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'],
        updatedAt: '',
      },
      {
        memberId: 'm3',
        dates: ['2026-12-21', '2026-12-22', '2026-12-23'],
        updatedAt: '',
      },
    ];

    const res = computeContinuousRangeHeatmap(dates, members, availability);
    expect(res.maxAttendeeCount).toBe(3);
    // Top range: all 3 people for 3 consecutive days (Dec 21 - Dec 23)
    expect(res.ranges[0]).toMatchObject({
      startDate: '2026-12-21',
      endDate: '2026-12-23',
      dayCount: 3,
      attendeeCount: 3,
    });
    // Next non-dominated range: 2 people (m1+m2) for 4 consecutive days (Dec 21 - Dec 24)
    expect(res.ranges[1]).toMatchObject({
      startDate: '2026-12-21',
      endDate: '2026-12-24',
      dayCount: 4,
      attendeeCount: 2,
    });
  });

  it('supports fixed targetDurationDays = K', () => {
    const members = makeMembers().slice(0, 3);
    const dates = enumerateDates('2026-12-20', '2026-12-24');
    const availability: AvailabilityRecord[] = [
      { memberId: 'm1', dates: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], updatedAt: '' },
      { memberId: 'm2', dates: ['2026-12-21', '2026-12-22', '2026-12-23'], updatedAt: '' },
      { memberId: 'm3', dates: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'], updatedAt: '' },
    ];

    const res = computeContinuousRangeHeatmap(dates, members, availability, 3);
    expect(res.ranges[0]).toMatchObject({
      startDate: '2026-12-21',
      endDate: '2026-12-23',
      dayCount: 3,
      attendeeCount: 3,
    });
    expect(res.ranges.every((r) => r.dayCount === 3)).toBe(true);
  });
});
