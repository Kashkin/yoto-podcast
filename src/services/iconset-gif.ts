import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flip, writePng, type Rgba } from './iconset-pixels.js';

// Hundredths of a second: still, VS, still, VS
const DELAYS = [120, 60, 120, 60];
const YELLOW = [0xff, 0xe1, 0x4d, 255];

// Rows 4–10 of the 16×16 VS frame; X is yellow, everything else transparent.
const VS_ROWS = [
  '...X...X..XXX...',
  '...X...X.X......',
  '...X...X.X......',
  '...X...X..XX....',
  '....X.X.....X...',
  '....X.X.....X...',
  '.....X...XXX....',
];

export function vsFrame(): Rgba {
  const px = Buffer.alloc(16 * 16 * 4);
  VS_ROWS.forEach((row, r) => [...row].forEach((ch, x) => ch === 'X' && px.set(YELLOW, ((r + 4) * 16 + x) * 4)));
  return px;
}

// Left still, VS, right still turned to face left, VS; loops forever, each frame cleared before the next.
export function writeVersusGif(left: Rgba, right: Rgba, out: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'iconset-gif-'));
  try {
    const files = [left, vsFrame(), flip(right), vsFrame()].map((px, i) => {
      const file = join(dir, `${i}.png`);
      writePng(file, px);
      return file;
    });
    const frames = files.flatMap((f, i) => ['-delay', String(DELAYS[i]), f]);
    execFileSync('magick', ['-dispose', 'background', ...frames, '-loop', '0', out]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Each frame as Yoto would show it, with transparent pixels zeroed so frames compare cleanly.
export function readGifFrames(path: string): { frames: Rgba[]; delays: number[] } {
  const delays = execFileSync('magick', ['identify', '-format', '%T,', path], { encoding: 'utf-8' })
    .split(',')
    .filter(Boolean)
    .map(Number);
  const all = execFileSync('magick', [path, '-coalesce', '-alpha', 'on', '-depth', '8', 'rgba:-']);
  const size = 16 * 16 * 4;
  const frames = delays.map((_, i) => {
    const px = Buffer.from(all.subarray(i * size, (i + 1) * size));
    for (let p = 0; p < px.length; p += 4) if (px[p + 3] === 0) px.fill(0, p, p + 3);
    return px;
  });
  return { frames, delays };
}
