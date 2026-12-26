import { describe, expect, it } from 'vitest';
import tool, { contrastRatio, luminance, parseColor } from '../../../src/tools/web/dev/color-contrast.js';
import { call } from '../../helpers.js';

interface Result {
  foreground: string;
  background: string;
  ratio: number;
  ratioText: string;
  aaNormal: boolean;
  aaLarge: boolean;
  aaaNormal: boolean;
  aaaLarge: boolean;
}

describe('color_contrast', () => {
  // Known answers from the issue and the WCAG definition of relative luminance.
  it('black on white is 21:1 and passes everything', async () => {
    const r = await call<Result>(tool, { foreground: '#000000', background: '#ffffff' });
    expect(r).toEqual({
      foreground: '#000000', background: '#ffffff', ratio: 21, ratioText: '21:1',
      aaNormal: true, aaLarge: true, aaaNormal: true, aaaLarge: true,
    });
  });

  it('#777777 on white is about 4.48:1: fails AA for normal text, passes AA for large text', async () => {
    const r = await call<Result>(tool, { foreground: '#777777', background: '#ffffff' });
    expect(r.ratio).toBe(4.48);
    expect(r.ratioText).toBe('4.48:1');
    expect([r.aaNormal, r.aaLarge, r.aaaNormal, r.aaaLarge]).toEqual([false, true, false, false]);
  });

  it('compares the unrounded ratio: #767676 on white passes AA for normal text', async () => {
    // #767676 is the lightest grey that passes AA on white, at about 4.54:1.
    const r = await call<Result>(tool, { foreground: '#767676', background: '#ffffff' });
    expect(r.ratio).toBe(4.54);
    expect([r.aaNormal, r.aaLarge, r.aaaNormal, r.aaaLarge]).toEqual([true, true, false, true]);
  });

  it('gives the same ratio whichever colour is the text', () => {
    const a = parseColor('#1a73e8');
    const b = parseColor('#fdf6e3');
    expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 12);
  });

  it('reads short hex, hex without # and rgb()', async () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('663399')).toEqual([102, 51, 153]);
    expect(parseColor('rgb(102, 51, 153)')).toEqual([102, 51, 153]);
    expect(parseColor('RGB(102 51 153)')).toEqual([102, 51, 153]);
    const r = await call<Result>(tool, { foreground: '#000', background: 'rgb(255, 255, 255)' });
    expect([r.foreground, r.background, r.ratio]).toEqual(['#000000', '#ffffff', 21]);
  });

  it('has the luminance of white and black at the ends', () => {
    expect(luminance([255, 255, 255])).toBeCloseTo(1, 12);
    expect(luminance([0, 0, 0])).toBe(0);
  });

  it('rejects a colour it cannot read', async () => {
    for (const bad of ['#12345', 'rgb(256, 0, 0)', 'red', 'rgba(0, 0, 0, 0.5)']) {
      await expect(call(tool, { foreground: bad, background: '#fff' })).rejects.toThrow(/not a colour/);
    }
  });
});
