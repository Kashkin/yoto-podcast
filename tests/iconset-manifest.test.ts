import { describe, it, expect, afterAll } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseManifest, loadManifest } from '../src/services/iconset-manifest.js';

const EXAMPLE = JSON.stringify({
  sprites: {
    sauropod: 'bases/sauropod.png',
    muttaburrasaurus: 'bases/muttaburrasaurus.png',
    iguanodon: 'bases/iguanodon.png',
  },
  competitors: {
    Muttaburrasaurus: { sprite: 'muttaburrasaurus', tier: 2 },
    Iguanodon: { sprite: 'iguanodon', tier: 2 },
    Patagotitan: { sprite: 'sauropod', palette: { hue: 220, sat: 0.45 }, tier: 2 },
  },
  teams: {
    palette: { hue: 45, sat: 0.75 },
    sprites: { Sauropod: 'sauropod' },
  },
});

const withPalette = (palette: unknown) =>
  JSON.stringify({ sprites: { s: 'bases/s.png' }, competitors: { Rex: { sprite: 's', palette } } });

const withTeam = (team: string, sprite: string) =>
  JSON.stringify({ sprites: { s: 'bases/s.png' }, competitors: {}, teams: { palette: { hue: 45 }, sprites: { [team]: sprite } } });

describe('parseManifest', () => {
  it('reads the design example', () => expect(parseManifest(EXAMPLE).competitors.Patagotitan.palette).toEqual({ hue: 220, sat: 0.45 }));

  it('accepts a palette without a saturation', () => expect(parseManifest(withPalette({ hue: 10 })).competitors.Rex.palette).toEqual({ hue: 10 }));

  it('rejects a competitor whose sprite is not in sprites', () =>
    expect(() => parseManifest(JSON.stringify({ sprites: {}, competitors: { Rex: { sprite: 'tyrannosaurus' } } }))).toThrow(
      'Rex uses sprite "tyrannosaurus", which isn\'t in "sprites"'
    ));

  it('refuses an old colour list and says what to write instead', () =>
    expect(() => parseManifest(withPalette(['#102030', '#ffffff']))).toThrow('Rex: palette is now { "hue": 0–360, "sat": 0–1 }'));

  it('refuses a hue outside 0 to 360', () => expect(() => parseManifest(withPalette({ hue: 400 }))).toThrow('Rex: hue'));

  it('refuses a saturation outside 0 to 1', () => expect(() => parseManifest(withPalette({ hue: 10, sat: 2 }))).toThrow('Rex: sat'));

  it('rejects a team sprite that is not in sprites', () => expect(() => parseManifest(withTeam('Theropod', 'nope'))).toThrow('Team Theropod'));

  it('rejects a tier outside 1 to 3', () =>
    expect(() => parseManifest(JSON.stringify({ sprites: { s: 'x.png' }, competitors: { Rex: { sprite: 's', tier: 4 } } }))).toThrow('tier'));

  it('rejects JSON without sprites or competitors', () => expect(() => parseManifest('{}')).toThrow('"sprites"'));
});

describe('loadManifest', () => {
  const DIR = join(import.meta.dirname, '.test-iconset-manifest');
  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it('reads icons.json from the icon folder', () => {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(join(DIR, 'icons.json'), EXAMPLE);
    expect(Object.keys(loadManifest(DIR).competitors)).toEqual(['Muttaburrasaurus', 'Iguanodon', 'Patagotitan']);
  });

  it('names the missing file', () => expect(() => loadManifest(join(DIR, 'nowhere'))).toThrow('icons.json'));
});
