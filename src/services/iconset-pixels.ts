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

// A hue (0–360) and a saturation (0–1, default 0.5) that a ramp is built from.
export type Palette = { hue: number; sat?: number };

function hslToRgb(h: number, s: number, l: number): number[] {
  h = (((h % 360) + 360) % 360) / 60;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

// n colours, dark to light. The hue turns up to 60° toward blue at the dark end and toward yellow at the light end,
// and saturation drops by up to 35% at both ends (codixel's hueRamp). Lightness starts at 0.22 so it shows on black.
export function hueRamp(n: number, p: Palette): number[][] {
  const sat = p.sat ?? 0.5;
  const toward = (h: number, target: number, amount: number) => {
    const d = ((target - h + 540) % 360) - 180;
    return h + Math.sign(d) * Math.min(Math.abs(d), amount);
  };
  return Array.from({ length: n }, (_, i) => {
    const t = n > 1 ? i / (n - 1) : 0.5;
    const e = Math.abs(2 * t - 1);
    return hslToRgb(toward(p.hue, t < 0.5 ? 240 : 60, 60 * e), sat * (1 - 0.35 * e), 0.22 + 0.58 * t);
  });
}

// Gives each body colour the ramp step of its brightness rank, so the drawing stays as drawn.
// Colours of the same whole-number brightness share a step; outline and transparent pixels are left alone.
export function recolour(px: Rgba, palette: Palette): Rgba {
  const out = Buffer.alloc(px.length);
  const level = (i: number) => Math.round(luma(px[i], px[i + 1], px[i + 2]));
  const body = (i: number) => px[i + 3] >= 128 && luma(px[i], px[i + 1], px[i + 2]) >= OUTLINE_LUMA;
  const levels: number[] = [];
  for (let i = 0; i < px.length; i += 4) if (body(i)) levels.push(level(i));
  const ranks = [...new Set(levels)].sort((a, b) => a - b);
  const ramp = hueRamp(ranks.length, palette);
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue; // stays (0,0,0,0)
    if (!body(i)) px.copy(out, i, i, i + 4);
    else out.set([...ramp[ranks.indexOf(level(i))], 255], i);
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
