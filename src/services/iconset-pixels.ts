import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// 16×16 RGBA, 4 bytes a pixel, rows top to bottom.
export type Rgba = Buffer;

const SIZE = 16;
// Pixels darker than this are outline: recolouring leaves them alone, and they barely show on the player.
export const OUTLINE_LUMA = 40;

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function readSprite(path: string): Rgba {
  if (!existsSync(path)) throw new Error(`${path} not found`);
  const [w, h] = execFileSync('magick', ['identify', '-format', '%w %h', `${path}[0]`], { encoding: 'utf-8' }).trim().split(' ').map(Number);
  if (w !== SIZE || h !== SIZE) throw new Error(`${path} is ${w}×${h}, not 16×16`);
  return execFileSync('magick', [`${path}[0]`, '-alpha', 'on', '-depth', '8', 'rgba:-']);
}

export function writePng(path: string, px: Rgba): void {
  execFileSync('magick', ['-size', `${SIZE}x${SIZE}`, '-depth', '8', 'rgba:-', '-define', 'png:exclude-chunks=date,time', `PNG32:${path}`], { input: px });
}

export function flip(px: Rgba): Rgba {
  const out = Buffer.alloc(px.length);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) px.copy(out, (y * SIZE + (SIZE - 1 - x)) * 4, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4);
  }
  return out;
}

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

// Colour at t (0–1) along evenly spaced palette stops.
function along(stops: number[][], t: number): number[] {
  const pos = t * (stops.length - 1);
  const i = Math.min(Math.floor(pos), stops.length - 2);
  const f = pos - i;
  return stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f));
}

// Moves the sprite's body onto the palette by brightness, keeping its shading and outline.
export function recolour(px: Rgba, palette: string[]): Rgba {
  const stops = palette.map(hex);
  const out = Buffer.alloc(px.length);
  const lumas: number[] = [];
  for (let i = 0; i < px.length; i += 4) {
    const l = luma(px[i], px[i + 1], px[i + 2]);
    if (px[i + 3] >= 128 && l >= OUTLINE_LUMA) lumas.push(l);
  }
  const lo = Math.min(...lumas);
  const hi = Math.max(...lumas);
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue; // stays (0,0,0,0)
    const l = luma(px[i], px[i + 1], px[i + 2]);
    if (l < OUTLINE_LUMA) {
      px.copy(out, i, i, i + 4);
      continue;
    }
    out.set([...along(stops, hi === lo ? 0.5 : (l - lo) / (hi - lo)), 255], i);
  }
  return out;
}

export function darkShare(px: Rgba): number {
  let visible = 0;
  let dark = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    visible++;
    if (luma(px[i], px[i + 1], px[i + 2]) < OUTLINE_LUMA) dark++;
  }
  return visible ? dark / visible : 0;
}
