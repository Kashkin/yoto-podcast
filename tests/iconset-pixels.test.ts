import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSprite, writePng, flip, recolour, darkShare, type Rgba } from '../src/services/iconset-pixels.js';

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

const PAL = ['#102030', '#a0b0c0', '#f0f0f0'];

describe('flip', () => {
  it('flips left to right', () => expect(pixel(flip(withPixel(0, 0, [255, 0, 0, 255])), 15, 0)).toEqual([255, 0, 0, 255]));
});

describe('recolour', () => {
  it('keeps transparent pixels transparent', () => expect(pixel(recolour(blank(), PAL), 3, 3)[3]).toBe(0));

  it('makes half-transparent pixels fully transparent', () => expect(pixel(recolour(withPixel(2, 2, [200, 200, 200, 100]), PAL), 2, 2)).toEqual([0, 0, 0, 0]));

  it('keeps near-black outline pixels as they are', () =>
    expect(pixel(recolour(withPixel(1, 1, [10, 10, 10, 255]), PAL), 1, 1)).toEqual([10, 10, 10, 255]));

  it('maps the darkest body pixel to the first colour and the lightest to the last', () => {
    const out = recolour(twoTone([80, 80, 80], [220, 220, 220]), PAL);
    expect(pixel(out, 0, 0)).toEqual([0x10, 0x20, 0x30, 255]);
    expect(pixel(out, 1, 0)).toEqual([0xf0, 0xf0, 0xf0, 255]);
  });

  it('gives a flat sprite the middle colour', () => {
    const flat = withPixels([
      [0, 0, [120, 120, 120, 255]],
      [5, 5, [120, 120, 120, 255]],
    ]);
    expect(pixel(recolour(flat, PAL), 5, 5)).toEqual([0xa0, 0xb0, 0xc0, 255]);
    expect(pixel(recolour(flat, ['#000000', '#ffffff']), 0, 0)).toEqual([128, 128, 128, 255]);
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
