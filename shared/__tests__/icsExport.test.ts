import { describe, expect, it } from 'vitest';
import type { SquadConfig } from '../../shared/types';
import { buildSquadIcs } from '../../src/utils/icsExport';

describe('buildSquadIcs', () => {
  it('builds a valid RFC 5545 all-day VEVENT with exclusive DTEND across month boundary', () => {
    const config: SquadConfig = {
      squadCode: 'TOKYO26',
      title: 'Tokyo, BBQ; Night',
      description: 'Line 1\nLine 2',
      hostSub: 'sub',
      hostMemberId: 'm1',
      status: 'active',
      dateMode: 'confirmed',
      candidateStartDate: '',
      candidateEndDate: '',
      targetDurationDays: 0,
      confirmedStartDate: '2026-12-30',
      confirmedEndDate: '2026-12-31',
      baseCurrency: 'HKD',
      settlementMode: 'simplified',
      createdAt: '',
      updatedAt: '',
    };

    const ics = buildSquadIcs(config, 'https://gaap3.pages.dev/s/TOKYO26');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261230');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain('SUMMARY:Tokyo\\, BBQ\\; Night');
    expect(ics).toContain('DESCRIPTION:Line 1\\nLine 2\\ngaap3: https://gaap3.pages.dev/s/TOKYO26');
    expect(ics).toContain('END:VCALENDAR');
  });
});
