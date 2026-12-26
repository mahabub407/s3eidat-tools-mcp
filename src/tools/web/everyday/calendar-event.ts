import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defineTool, ToolError } from '../../../registry.js';
import { outputPath, returnBase64, safeName, writeOutput } from '../../../util/files.js';
import { checkZone, offsetMin } from './_time.js';

// iCalendar, RFC 5545: https://www.rfc-editor.org/rfc/rfc5545
// Times with a clock are written in UTC ("Z"), which every calendar app reads without a VTIMEZONE block.

/** Escapes a TEXT value (RFC 5545 §3.3.11): backslash, semicolon, comma and line breaks. */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** Folds a content line at 75 octets (RFC 5545 §3.1), never inside a UTF-8 character. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    // continuation lines start with a space, which counts toward their 75 octets
    const limit = out.length === 0 ? 75 : 74;
    if (curBytes + n > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += ch;
    curBytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 20270301 */
export function icsDate(y: number, m: number, d: number): string {
  return `${pad(y, 4)}${pad(m)}${pad(d)}`;
}

/** 20270301T073000Z */
export function icsUtc(ms: number): string {
  const t = new Date(ms);
  return `${icsDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}Z`;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?$/i;

type When = { allDay: true; y: number; m: number; d: number } | { allDay: false; ms: number };

/** Reads "2027-03-01" (a day) or "2027-03-01T09:30" with an optional Z or ±hh:mm; a time without one is in `tz`. */
export function parseWhen(value: string, tz: string, label: string): When {
  const s = value.trim();
  let m = DATE_RE.exec(s);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw new ToolError(`${label} "${value}" is not a real date.`);
    return { allDay: true, y, m: mo, d };
  }
  m = DATETIME_RE.exec(s);
  if (m) {
    const [y, mo, d, h, mi, sec] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec);
    const t = new Date(wall);
    if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) {
      throw new ToolError(`${label} "${value}" is not a real date and time.`);
    }
    const zone = m[7];
    if (zone) {
      if (/^z$/i.test(zone)) return { allDay: false, ms: wall };
      const sign = zone[0] === '-' ? -1 : 1;
      const digits = zone.slice(1).replace(':', '');
      return { allDay: false, ms: wall - sign * (+digits.slice(0, 2) * 60 + +digits.slice(2)) * 60000 };
    }
    // two passes settle the offset at a daylight-saving change
    let ms = wall - offsetMin(tz, new Date(wall)) * 60000;
    ms = wall - offsetMin(tz, new Date(ms)) * 60000;
    return { allDay: false, ms };
  }
  throw new ToolError(`${label} "${value}" is not a date this tool reads. Use "2027-03-01" for an all-day event or "2027-03-01T09:30".`);
}

export interface EventInput {
  title: string;
  start: string;
  end?: string;
  timezone: string;
  location?: string;
  description?: string;
  reminderMinutes?: number;
  uid?: string;
}

/** The .ics text for one event, lines ending in CRLF. `now` is the DTSTAMP. */
export function buildIcs(e: EventInput, now: number): { ics: string; allDay: boolean; start: string; end: string } {
  checkZone(e.timezone);
  const start = parseWhen(e.start, e.timezone, 'start');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//S3eidat//S3eidat Tools MCP//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT'];
  lines.push(`UID:${e.uid ?? `${randomUUID()}@s3eidat-tools-mcp`}`, `DTSTAMP:${icsUtc(now)}`);
  let startText: string, endText: string;
  if (start.allDay) {
    // An all-day event ends on the day after its last day: DTEND is not included (RFC 5545 §3.6.1).
    const last = e.end === undefined ? start : parseWhen(e.end, e.timezone, 'end');
    if (!last.allDay) throw new ToolError('An all-day event needs a date without a time for "end" too, e.g. "2027-03-03".');
    const first = Date.UTC(start.y, start.m - 1, start.d);
    const lastMs = Date.UTC(last.y, last.m - 1, last.d);
    if (lastMs < first) throw new ToolError('"end" is before "start".');
    const after = new Date(lastMs + 86400000);
    startText = icsDate(start.y, start.m, start.d);
    endText = icsDate(after.getUTCFullYear(), after.getUTCMonth() + 1, after.getUTCDate());
    lines.push(`DTSTART;VALUE=DATE:${startText}`, `DTEND;VALUE=DATE:${endText}`);
  } else {
    const end = e.end === undefined ? { allDay: false as const, ms: start.ms + 3600000 } : parseWhen(e.end, e.timezone, 'end');
    if (end.allDay) throw new ToolError('A timed event needs a time for "end" too, e.g. "2027-03-01T10:30".');
    if (end.ms <= start.ms) throw new ToolError('"end" must be after "start".');
    startText = icsUtc(start.ms);
    endText = icsUtc(end.ms);
    lines.push(`DTSTART:${startText}`, `DTEND:${endText}`);
  }
  lines.push(`SUMMARY:${escapeText(e.title)}`);
  if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
  if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
  if (e.reminderMinutes !== undefined) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.title)}`, `TRIGGER:-PT${e.reminderMinutes}M`, 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return { ics: lines.map(foldLine).join('\r\n') + '\r\n', allDay: start.allDay, start: startText, end: endText };
}

export default defineTool({
  name: 'calendar_event',
  title: 'Calendar event (.ics)',
  description:
    'Make an .ics file for one event that Google Calendar, Apple Calendar and Outlook can open: title, start, end or all-day, ' +
    'location, description and an optional reminder. A start like "2027-03-01" makes an all-day event ("end" is its last day, ' +
    'included); a start like "2027-03-01T09:30" is a time in "timezone" unless it ends in Z or an offset such as +03:00, and ' +
    'lasts one hour unless "end" is given. Times are written in UTC; the calendar app shows them in the reader\'s own zone.',
  inputSchema: z.object({
    title: z.string().min(1).describe('Event title, e.g. "Team lunch".'),
    start: z.string().min(1).describe('"2027-03-01" for an all-day event, or "2027-03-01T09:30" (optionally with Z or +03:00).'),
    end: z.string().optional().describe('All-day: the last day, included ("2027-03-03"). Timed: the end time. Default: one day / one hour.'),
    timezone: z.string().optional().default('UTC').describe('IANA zone for times without Z or an offset, e.g. "Europe/London". Default UTC.'),
    location: z.string().optional().describe('Where, e.g. an address or a video call link.'),
    description: z.string().optional().describe('Notes. Line breaks are kept.'),
    reminderMinutes: z.number().int().min(0).max(40320).optional().describe('Show a reminder this many minutes before the start (up to 4 weeks).'),
    output: outputPath(),
    returnBase64: returnBase64(),
  }),
  outputSchema: z.object({
    path: z.string().describe('Absolute path of the written .ics file.'),
    bytes: z.number().describe('Size of the file in bytes.'),
    mimeType: z.string().optional(),
    base64: z.string().optional(),
    allDay: z.boolean().describe('Whether the event is all-day.'),
    start: z.string().describe('DTSTART as written: 20270301, or 20270301T073000Z in UTC.'),
    end: z.string().describe('DTEND as written. For an all-day event this is the day after the last day.'),
    ics: z.string().describe('The file contents.'),
  }),
  annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
  examples: [
    {
      input: { title: 'Conference', start: '2027-03-01' },
      note: 'all-day: DTEND is the day after',
      output: { allDay: true, start: '20270301', end: '20270302' },
    },
    {
      input: {
        title: 'Dentist', start: '2027-03-01T09:30', end: '2027-03-01T10:15', timezone: 'Asia/Amman',
        location: 'Clinic, 12 Main Street', reminderMinutes: 60,
      },
      note: 'Amman is UTC+3, so the times are written as 06:30 and 07:15 UTC',
      output: { allDay: false, start: '20270301T063000Z', end: '20270301T071500Z' },
    },
  ],
  async run(input, ctx) {
    const { ics, allDay, start, end } = buildIcs(input, Date.now());
    const f = await writeOutput(ics, {
      output: input.output, defaultName: safeName(input.title, 'event') + '.ics', mimeType: 'text/calendar', base64: input.returnBase64,
    }, ctx);
    return { ...f, allDay, start, end, ics };
  },
});
