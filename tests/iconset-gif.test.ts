import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { vsFrame, writeVersusGif, readGifFrames } from '../src/services/iconset-gif.js';
import { flip, type Rgba } from '../src/services/iconset-pixels.js';

const DIR = join(import.meta.dirname, '.test-iconset-gif');
const fill = (c: number[], where: (x: number, y: number) => boolean): Rgba => {
  const px = Buffer.alloc(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (where(x, y)) px.set(c, (y * 16 + x) * 4);
  return px;
};
const red = fill([255, 0, 0, 255], () => true);
// Only on the left half, so flipping it is visible
const blue = fill([0, 0, 255, 255], (x) => x < 8);
const count = (px: Rgba, c: number[]) => {
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (c.every((v, k) => px[i + k] === v)) n++;
  return n;
};

beforeAll(() => mkdirSync(DIR, { recursive: true }));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe('vsFrame', () => {
  it('draws VS in 25 yellow pixels', () => expect(count(vsFrame(), [0xff, 0xe1, 0x4d, 255])).toBe(25));
  it('leaves the rest transparent', () => expect(count(vsFrame(), [0, 0, 0, 0])).toBe(256 - 25));
});

describe('writeVersusGif', () => {
  const out = join(DIR, 'out.gif');
  beforeAll(() => writeVersusGif(red, blue, out));

  it('writes four 16×16 frames with the right delays', () => {
    const { frames, delays } = readGifFrames(out);
    expect(delays).toEqual([120, 60, 120, 60]);
    expect(frames[0]).toEqual(red);
    expect(frames[1]).toEqual(vsFrame());
    expect(frames[2]).toEqual(flip(blue));
    expect(frames[3]).toEqual(vsFrame());
  });

  it('clears between frames so nothing ghosts', () => expect([...readGifFrames(out).frames[1].subarray(15 * 16 * 4, 15 * 16 * 4 + 4)]).toEqual([0, 0, 0, 0]));

  it('writes the same bytes twice', () => {
    writeVersusGif(red, blue, join(DIR, 'a.gif'));
    writeVersusGif(red, blue, join(DIR, 'b.gif'));
    expect(readFileSync(join(DIR, 'a.gif'))).toEqual(readFileSync(join(DIR, 'b.gif')));
  });
});
