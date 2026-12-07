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
    Patagotitan: { sprite: 'sauropod', palette: ['#1f4fa8', '#4f8fef', '#cfe3ff'], tier: 2 },
  },
  teams: {
    palette: ['#7a4a00', '#e0a800', '#fff2a8'],
    sprites: { Sauropod: 'sauropod' },
  },
});

const withPalette = (palette: string[]) =>
  JSON.stringify({ sprites: { s: 'bases/s.png' }, competitors: { Rex: { sprite: 's', palette } } });

const withTeam = (team: string, sprite: string) =>
  JSON.stringify({ sprites: { s: 'bases/s.png' }, competitors: {}, teams: { palette: ['#000000', '#ffffff'], sprites: { [team]: sprite } } });

describe('parseManifest', () => {
  it('reads the design example', () => expect(parseManifest(EXAMPLE).competitors.Patagotitan.palette).toHaveLength(3));

  it('rejects a competitor whose sprite is not in sprites', () =>
    expect(() => parseManifest(JSON.stringify({ sprites: {}, competitors: { Rex: { sprite: 'tyrannosaurus' } } }))).toThrow(
      'Rex uses sprite "tyrannosaurus", which isn\'t in "sprites"'
    ));

  it('rejects a bad colour', () => expect(() => parseManifest(withPalette(['#12345', '#ffffff']))).toThrow('#12345'));

  it('rejects a one-colour palette', () => expect(() => parseManifest(withPalette(['#ffffff']))).toThrow('at least 2 colours'));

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
