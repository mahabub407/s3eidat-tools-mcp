import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import tool, { buildIcs, escapeText, foldLine } from '../../../src/tools/web/everyday/calendar-event.js';
import { call, tempCtx } from '../../helpers.js';

const NOW = Date.UTC(2026, 11, 26, 18, 0, 0);
const lines = (ics: string) => ics.split('\r\n').slice(0, -1);
/** Undoes folding (RFC 5545 §3.1): a CRLF followed by one space joins two lines. */
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

describe('calendar_event (RFC 5545)', () => {
  it('has the calendar and event properties every app needs', () => {
    const { ics } = buildIcs({ title: 'Conference', start: '2027-03-01', timezone: 'UTC', uid: 'a1@example.com' }, NOW);
    expect(lines(ics)).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//S3eidat//S3eidat Tools MCP//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:a1@example.com',
      'DTSTAMP:20261226T180000Z',
      'DTSTART;VALUE=DATE:20270301',
      'DTEND;VALUE=DATE:20270302',
      'SUMMARY:Conference',
      'END:VEVENT',
      'END:VCALENDAR',
    ]);
  });

  it('ends every line with CRLF and has no bare LF', () => {
    const { ics } = buildIcs({ title: 'A', description: 'line one\nline two', start: '2027-03-01', timezone: 'UTC' }, NOW);
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(ics).toContain('DESCRIPTION:line one\\nline two\r\n');
  });

  it('an all-day event on 1 March 2027 ends on 2 March, because DTEND is not included', () => {
    const r = buildIcs({ title: 'Day off', start: '2027-03-01', timezone: 'UTC' }, NOW);
    expect(r.ics).toContain('DTSTART;VALUE=DATE:20270301\r\n');
    expect(r.ics).toContain('DTEND;VALUE=DATE:20270302\r\n');
    expect([r.allDay, r.start, r.end]).toEqual([true, '20270301', '20270302']);
  });

  it('an all-day event over several days ends the day after its last day, across a month and a year', () => {
    expect(buildIcs({ title: 'Trip', start: '2027-02-27', end: '2027-02-28', timezone: 'UTC' }, NOW).end).toBe('20270301');
    expect(buildIcs({ title: 'Leap', start: '2028-02-28', end: '2028-02-29', timezone: 'UTC' }, NOW).end).toBe('20280301');
    expect(buildIcs({ title: 'New year', start: '2027-12-31', timezone: 'UTC' }, NOW).end).toBe('20280101');
  });

  it('folds lines over 75 octets, and unfolding gives the line back', () => {
    const title = 'A very long event title that goes on and on, well past the limit of seventy-five octets per line';
    const { ics } = buildIcs({ title, start: '2027-03-01', timezone: 'UTC' }, NOW);
    for (const line of lines(ics)) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    expect(lines(unfold(ics))).toContain('SUMMARY:' + escapeText(title));
  });

  it('never folds inside a UTF-8 character', () => {
    const arabic = 'اجتماع الفريق الأسبوعي لمراجعة الخطة والميزانية';
    const folded = foldLine('SUMMARY:' + arabic);
    for (const part of folded.split('\r\n')) {
      expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
      expect(Buffer.from(part, 'utf8').toString('utf8')).toBe(part);
    }
    expect(unfold(folded)).toBe('SUMMARY:' + arabic);
  });

  it('escapes commas, semicolons and backslashes in text', () => {
    expect(escapeText('Lunch; then coffee, maybe \\ dessert')).toBe('Lunch\\; then coffee\\, maybe \\\\ dessert');
  });

  it('writes a timed event in UTC, from a zone or an offset', () => {
    // Amman is UTC+3 all year; New York is UTC-5 in January and UTC-4 in July.
    expect(buildIcs({ title: 'A', start: '2027-03-01T09:30', timezone: 'Asia/Amman' }, NOW).start).toBe('20270301T063000Z');
    expect(buildIcs({ title: 'A', start: '2027-01-15T09:00', timezone: 'America/New_York' }, NOW).start).toBe('20270115T140000Z');
    expect(buildIcs({ title: 'A', start: '2027-07-15T09:00', timezone: 'America/New_York' }, NOW).start).toBe('20270715T130000Z');
    expect(buildIcs({ title: 'A', start: '2027-03-01T09:30+03:00', timezone: 'UTC' }, NOW).start).toBe('20270301T063000Z');
    const r = buildIcs({ title: 'A', start: '2027-03-01T09:30Z', timezone: 'Asia/Amman' }, NOW);
    expect([r.start, r.end, r.allDay]).toEqual(['20270301T093000Z', '20270301T103000Z', false]);
    expect(r.ics).toContain('DTSTART:20270301T093000Z\r\nDTEND:20270301T103000Z\r\n');
  });

  it('adds location, description and a reminder', () => {
    const { ics } = buildIcs({
      title: 'Dentist', start: '2027-03-01T09:30', end: '2027-03-01T10:15', timezone: 'UTC',
      location: 'Clinic, 12 Main Street', description: 'Bring the card', reminderMinutes: 60,
    }, NOW);
    expect(lines(ics)).toEqual(expect.arrayContaining([
      'LOCATION:Clinic\\, 12 Main Street', 'DESCRIPTION:Bring the card',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Dentist', 'TRIGGER:-PT60M', 'END:VALARM',
    ]));
    expect(ics.indexOf('BEGIN:VALARM')).toBeGreaterThan(ics.indexOf('BEGIN:VEVENT'));
    expect(ics.indexOf('END:VALARM')).toBeLessThan(ics.indexOf('END:VEVENT'));
  });

  it('gives each event its own UID', () => {
    const uid = (ics: string) => lines(ics).find((l) => l.startsWith('UID:'));
    const a = buildIcs({ title: 'A', start: '2027-03-01', timezone: 'UTC' }, NOW).ics;
    const b = buildIcs({ title: 'A', start: '2027-03-01', timezone: 'UTC' }, NOW).ics;
    expect(uid(a)).toMatch(/^UID:[0-9a-f-]{36}@s3eidat-tools-mcp$/);
    expect(uid(a)).not.toBe(uid(b));
  });

  it('rejects dates it cannot read, an end before the start and an unknown zone', () => {
    const bad = [
      { start: '2027-02-30' }, { start: '1 March 2027' }, { start: '2027-03-01T25:00' },
      { start: '2027-03-02', end: '2027-03-01' }, { start: '2027-03-01T10:00', end: '2027-03-01T09:00' },
      { start: '2027-03-01', end: '2027-03-01T10:00' }, { start: '2027-03-01T10:00', end: '2027-03-02' },
      { start: '2027-03-01T10:00', timezone: 'Mars/Olympus' },
    ];
    for (const b of bad) expect(() => buildIcs({ title: 'A', timezone: 'UTC', ...b }, NOW), JSON.stringify(b)).toThrow();
  });

  it('writes the .ics file as a tool', async () => {
    const ctx = tempCtx();
    const r = await call<{ path: string; bytes: number; mimeType: string; allDay: boolean; ics: string }>(
      tool, { title: 'Team lunch', start: '2027-03-01' }, ctx,
    );
    expect(r.path.endsWith('Team lunch.ics')).toBe(true);
    expect(r.mimeType).toBe('text/calendar');
    expect(readFileSync(r.path, 'utf8')).toBe(r.ics);
    expect(r.bytes).toBe(Buffer.byteLength(r.ics, 'utf8'));
    expect(r.allDay).toBe(true);
  });
});
