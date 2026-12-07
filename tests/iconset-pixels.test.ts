import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSprite, writePng, flip, recolour, hueRamp, darkShare, type Rgba } from '../src/services/iconset-pixels.js';

type Px = [number, number, number, number];

const blank = (): Rgba => Buffer.alloc(16 * 16 * 4);
const pixel = (px: Rgba, x: number, y: number): Px => [...px.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)] as Px;
const withPixels = (pixels: [number, number, Px][]): Rgba => {
  const px = blank();
  for (const [x, y, c] of pixels) px.set(c, (y * 16 + x) * 4);
  return px;
};
const withPixel = (x: number, y: number, c: Px) => withPixels([[x, y, c]]);
const twoTone = (dark: [number, number, number], light: [number, number, number]) =>
  withPixels([
    [0, 0, [...dark, 255]],
    [1, 0, [...light, 255]],
  ]);

const PAL = { hue: 175, sat: 0.45 };

// Hue, saturation and lightness of an RGB colour, for checking ramps.
const hsl = ([r, g, b]: number[]) => {
  const [R, G, B] = [r, g, b].map((v) => v / 255);
  const M = Math.max(R, G, B), m = Math.min(R, G, B), d = M - m, l = (M + m) / 2;
  if (!d) return [0, 0, l];
  const h = M === R ? ((G - B) / d) % 6 : M === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
};

describe('flip', () => {
  it('flips left to right', () => expect(pixel(flip(withPixel(0, 0, [255, 0, 0, 255])), 15, 0)).toEqual([255, 0, 0, 255]));
});

describe('hueRamp', () => {
  const ramp = hueRamp(5, { hue: 120 });
  it('turns the dark end toward blue', () => expect(hsl(ramp[0])[0]).toBeCloseTo(180, -1));
  it('turns the light end toward yellow', () => expect(hsl(ramp[4])[0]).toBeCloseTo(60, -1));
  it('runs lightness from 0.22 to 0.8', () => expect([hsl(ramp[0])[2], hsl(ramp[4])[2]].map((l) => +l.toFixed(2))).toEqual([0.22, 0.8]));
  it('is most saturated in the middle, at the asked saturation', () => expect(hsl(ramp[2])[1]).toBeCloseTo(0.5, 1));
  it('gives one colour the middle step', () => expect(hsl(hueRamp(1, { hue: 120 })[0])[2]).toBeCloseTo(0.51, 2));
});

describe('recolour', () => {
  it('keeps transparent pixels transparent', () => expect(pixel(recolour(blank(), PAL), 3, 3)[3]).toBe(0));

  it('makes half-transparent pixels fully transparent', () => expect(pixel(recolour(withPixel(2, 2, [200, 200, 200, 100]), PAL), 2, 2)).toEqual([0, 0, 0, 0]));

  it('keeps near-black outline pixels as they are', () =>
    expect(pixel(recolour(withPixel(1, 1, [10, 10, 10, 255]), PAL), 1, 1)).toEqual([10, 10, 10, 255]));

  it('gives each body colour the ramp step of its brightness rank', () => {
    const out = recolour(withPixels([[0, 0, [200, 200, 200, 255]], [1, 0, [60, 60, 60, 255]], [2, 0, [120, 120, 120, 255]], [3, 0, [120, 120, 120, 255]]]), PAL);
    const ramp = hueRamp(3, PAL);
    expect([pixel(out, 1, 0), pixel(out, 2, 0), pixel(out, 0, 0)]).toEqual(ramp.map((c) => [...c, 255]));
    expect(pixel(out, 3, 0)).toEqual(pixel(out, 2, 0));
  });

  it('gives a flat sprite the middle step', () =>
    expect(pixel(recolour(withPixels([[0, 0, [120, 120, 120, 255]], [5, 5, [120, 120, 120, 255]]]), PAL), 5, 5)).toEqual([...hueRamp(1, PAL)[0], 255]));

  it('gives two colours of the same brightness the same step', () => {
    const out = recolour(withPixels([[0, 0, [255, 0, 0, 255]], [1, 0, [0, 76, 0, 255]], [2, 0, [200, 200, 200, 255]]]), PAL); // red and green both have brightness 54
    expect(pixel(out, 0, 0)).toEqual(pixel(out, 1, 0));
    expect(pixel(out, 0, 0)).toEqual([...hueRamp(2, PAL)[0], 255]);
  });
});

describe('darkShare', () => {
  it('measures the share of visible pixels that are outline-dark', () =>
    expect(
      darkShare(
        withPixels([
          [0, 0, [5, 5, 5, 255]],
          [1, 0, [200, 200, 200, 255]],
        ])
      )
    ).toBeCloseTo(0.5));

  it('is 0 for an empty sprite', () => expect(darkShare(blank())).toBe(0));
});

describe('readSprite and writePng', () => {
  const DIR = join(import.meta.dirname, '.test-iconset-pixels');
  const sample = withPixels([
    [0, 0, [255, 0, 0, 255]],
    [15, 15, [10, 200, 30, 255]],
    [7, 3, [255, 225, 77, 255]],
  ]);

  beforeAll(() => {
    mkdirSync(DIR, { recursive: true });
    execFileSync('magick', ['-size', '32x32', 'xc:red', join(DIR, 'big.png')]);
  });
  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it('round-trips through PNG', () => {
    writePng(join(DIR, 'sample.png'), sample);
    expect(readSprite(join(DIR, 'sample.png'))).toEqual(sample);
  });

  it('writes no timestamps, so the same pixels give the same bytes', () => {
    writePng(join(DIR, 'sample.png'), sample);
    expect(readFileSync(join(DIR, 'sample.png')).includes('date:')).toBe(false);
  });

  it('names a wrong-size file', () => expect(() => readSprite(join(DIR, 'big.png'))).toThrow('32×32, not 16×16'));

  it('names a missing file', () => expect(() => readSprite(join(DIR, 'nope.png'))).toThrow('nope.png not found'));
});
