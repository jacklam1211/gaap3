import { describe, expect, it } from 'vitest';
import type { PartyConfig } from '../../shared/types';
import { buildPartyIcs } from '../../src/utils/icsExport';

describe('buildPartyIcs', () => {
  it('builds a valid RFC 5545 all-day VEVENT with exclusive DTEND across month boundary', () => {
    const config: PartyConfig = {
      partyCode: 'TOKYO26',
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

    const ics = buildPartyIcs(config, 'https://lets-party.pages.dev/p/TOKYO26');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261230');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain('SUMMARY:Tokyo\\, BBQ\\; Night');
    expect(ics).toContain('DESCRIPTION:Line 1\\nLine 2\\nLet\'s Party: https://lets-party.pages.dev/p/TOKYO26');
    expect(ics).toContain('END:VCALENDAR');
  });
});
