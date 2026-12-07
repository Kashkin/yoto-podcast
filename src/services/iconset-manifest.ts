import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Palette } from './iconset-pixels.js';

export type { Palette };
export type Competitor = { sprite: string; palette?: Palette; tier?: 1 | 2 | 3 };
// Sprite paths are relative to the icon folder.
export type IconSetManifest = {
  sprites: Record<string, string>;
  competitors: Record<string, Competitor>;
  teams?: { palette: Palette; sprites: Record<string, string> };
};

function checkPalette(palette: unknown, who: string): void {
  const p = palette as Palette;
  if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.hue !== 'number') {
    throw new Error(`${who}: palette is now { "hue": 0–360, "sat": 0–1 }, for example { "hue": 175, "sat": 0.45 }`);
  }
  if (p.hue < 0 || p.hue > 360) throw new Error(`${who}: hue must be from 0 to 360`);
  if (p.sat !== undefined && (typeof p.sat !== 'number' || p.sat < 0 || p.sat > 1)) throw new Error(`${who}: sat must be from 0 to 1`);
}

export function parseManifest(json: string): IconSetManifest {
  const m = JSON.parse(json) as IconSetManifest;
  if (!m || typeof m.sprites !== 'object' || typeof m.competitors !== 'object') {
    throw new Error('icons.json needs "sprites" and "competitors"');
  }
  for (const [name, c] of Object.entries(m.competitors)) {
    if (!(c.sprite in m.sprites)) throw new Error(`${name} uses sprite "${c.sprite}", which isn't in "sprites"`);
    if (c.palette !== undefined) checkPalette(c.palette, name);
    if (c.tier !== undefined && ![1, 2, 3].includes(c.tier)) throw new Error(`${name}: tier must be 1, 2 or 3`);
  }
  if (m.teams) {
    checkPalette(m.teams.palette, 'teams');
    for (const [team, sprite] of Object.entries(m.teams.sprites ?? {})) {
      if (!(sprite in m.sprites)) throw new Error(`Team ${team} uses sprite "${sprite}", which isn't in "sprites"`);
    }
  }
  return m;
}

export function loadManifest(iconDir: string): IconSetManifest {
  const path = join(iconDir, 'icons.json');
  if (!existsSync(path)) throw new Error(`${path} not found`);
  return parseManifest(readFileSync(path, 'utf-8'));
}
