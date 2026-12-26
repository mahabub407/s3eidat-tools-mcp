import { z } from 'zod';
import { defineTool, ToolError } from '../../../registry.js';

// WCAG 2.2, "contrast ratio" and "relative luminance": https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
// The thresholds are success criteria 1.4.3 (AA) and 1.4.6 (AAA). The ratio is compared unrounded, as WCAG says.
export const THRESHOLDS = { aaNormal: 4.5, aaLarge: 3, aaaNormal: 7, aaaLarge: 4.5 } as const;

export type Rgb = [number, number, number];

/** Reads #rgb, #rrggbb, rgb(r, g, b) or rgb(r g b), with channels 0–255. Throws on anything else. */
export function parseColor(input: string): Rgb {
  const s = input.trim().toLowerCase();
  let m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
  }
  m = /^rgb\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)$/.exec(s);
  if (m) {
    const rgb = [m[1], m[2], m[3]].map(Number) as Rgb;
    if (rgb.every((c) => c <= 255)) return rgb;
  }
  throw new ToolError(`"${input}" is not a colour this tool reads. Use #rgb, #rrggbb or rgb(r, g, b) with values 0–255.`);
}

/** Relative luminance of an sRGB colour, from 0 (black) to 1 (white). */
export function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Contrast ratio between two colours, from 1 to 21. The order does not matter. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const hex = ([r, g, b]: Rgb) => '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');

export default defineTool({
  name: 'color_contrast',
  title: 'Colour contrast checker (WCAG)',
  description:
    'Check the WCAG 2 contrast ratio between a text colour and a background colour, and whether it passes AA and AAA ' +
    'for normal and large text (AA needs 4.5:1 for normal text and 3:1 for large text; AAA needs 7:1 and 4.5:1). ' +
    'Large text is at least 18pt, or 14pt bold. Colours are #rgb, #rrggbb or rgb(r, g, b); transparency is not supported.',
  inputSchema: z.object({
    foreground: z.string().describe('Text colour, e.g. "#777777", "#777" or "rgb(119, 119, 119)".'),
    background: z.string().describe('Background colour, e.g. "#ffffff".'),
  }),
  outputSchema: z.object({
    foreground: z.string().describe('The text colour as #rrggbb.'),
    background: z.string().describe('The background colour as #rrggbb.'),
    ratio: z.number().describe('Contrast ratio from 1 to 21, rounded to 2 decimals.'),
    ratioText: z.string().describe('The ratio written as "4.48:1".'),
    aaNormal: z.boolean().describe('Passes AA for normal text (4.5:1).'),
    aaLarge: z.boolean().describe('Passes AA for large text (3:1).'),
    aaaNormal: z.boolean().describe('Passes AAA for normal text (7:1).'),
    aaaLarge: z.boolean().describe('Passes AAA for large text (4.5:1).'),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  examples: [
    { input: { foreground: '#000000', background: '#ffffff' }, output: { ratio: 21, ratioText: '21:1', aaNormal: true, aaLarge: true, aaaNormal: true, aaaLarge: true } },
    { input: { foreground: '#777777', background: '#ffffff' }, note: '4.48:1: fails AA for normal text, passes AA for large text' },
  ],
  run(input) {
    const fg = parseColor(input.foreground);
    const bg = parseColor(input.background);
    const ratio = contrastRatio(fg, bg);
    const rounded = Math.round(ratio * 100) / 100;
    return {
      foreground: hex(fg),
      background: hex(bg),
      ratio: rounded,
      ratioText: `${rounded}:1`,
      aaNormal: ratio >= THRESHOLDS.aaNormal,
      aaLarge: ratio >= THRESHOLDS.aaLarge,
      aaaNormal: ratio >= THRESHOLDS.aaaNormal,
      aaaLarge: ratio >= THRESHOLDS.aaaLarge,
    };
  },
});
