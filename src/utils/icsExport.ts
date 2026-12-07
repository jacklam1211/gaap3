import type { SquadConfig } from '@shared/types';

function toIcsDate(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function addOneUtcDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatUtcStamp(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Generates an RFC 5545 all-day `.ics` calendar file for a confirmed squad.
 * Per spec, DTEND is exclusive (+1 day after confirmedEndDate).
 */
export function buildSquadIcs(config: SquadConfig, squadUrl: string): string {
  const startIso = config.confirmedStartDate;
  if (!startIso) return '';
  const endIso = config.confirmedEndDate || startIso;
  const exclusiveEndIso = addOneUtcDay(endIso);

  const descriptionParts = [config.description?.trim(), `gaap3: ${squadUrl}`].filter(
    Boolean,
  );

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//gaap3//Gathering Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${config.squadCode}@gaap3.app`,
    `DTSTAMP:${formatUtcStamp()}`,
    `DTSTART;VALUE=DATE:${toIcsDate(startIso)}`,
    `DTEND;VALUE=DATE:${toIcsDate(exclusiveEndIso)}`,
    `SUMMARY:${escapeIcsText(config.title)}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join('\n'))}`,
    `URL:${squadUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.join('\r\n');
}

export function downloadSquadIcs(config: SquadConfig, squadUrl: string): void {
  const content = buildSquadIcs(config, squadUrl);
  if (!content) return;

  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${config.squadCode.toLowerCase()}-squad.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
