import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Hex colours from dark to light.
export type Palette = string[];
export type Competitor = { sprite: string; palette?: Palette; tier?: 1 | 2 | 3 };
// Sprite paths are relative to the icon folder.
export type IconSetManifest = {
  sprites: Record<string, string>;
  competitors: Record<string, Competitor>;
  teams?: { palette: Palette; sprites: Record<string, string> };
};

const COLOUR = /^#[0-9a-f]{6}$/i;

function checkPalette(palette: unknown, who: string): void {
  if (!Array.isArray(palette) || palette.length < 2) throw new Error(`${who}: a palette needs at least 2 colours`);
  for (const c of palette) if (typeof c !== 'string' || !COLOUR.test(c)) throw new Error(`${who}: "${c}" isn't a colour like #1f4fa8`);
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
