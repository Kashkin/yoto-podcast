import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEpisode, listEpisodes, slug, gifName } from '../src/services/iconset-episodes.js';

describe('parseEpisode', () => {
  it('reads a match-up', () =>
    expect(parseEpisode('03 - Muttaburrasaurus vs Iguanodon')).toEqual({
      number: 3,
      title: '03 - Muttaburrasaurus vs Iguanodon',
      kind: 'match',
      left: 'Muttaburrasaurus',
      right: 'Iguanodon',
    }));

  it('keeps name quirks as they are', () => {
    expect(parseEpisode('01 - T-Rex vs Velociraptor')?.left).toBe('T-Rex');
    expect(parseEpisode('08 - Argentinosaurus vs Australotitan Cooperensis')?.right).toBe('Australotitan Cooperensis');
    expect(parseEpisode('33 - Pterodactylus vs Ramphorhynchus')?.right).toBe('Ramphorhynchus');
  });

  it('reads a team episode with "v"', () =>
    expect(parseEpisode('69 - Team Ceratopsian v Team Pterosaur')).toMatchObject({
      kind: 'team',
      left: 'Ceratopsian',
      right: 'Pterosaur',
    }));

  it('marks intros and the winner reveal as other', () => {
    expect(parseEpisode('11 - Introducing... Imagine This!')).toMatchObject({ number: 11, kind: 'other' });
    expect(parseEpisode('76 - Dream Dino Dome competition winner revealed')?.kind).toBe('other');
  });

  it('returns null without a number', () => expect(parseEpisode('Bonus episode')).toBeNull());
});

describe('slug', () => {
  it('lowercases and joins words with dashes', () => {
    expect(slug('T-Rex')).toBe('t-rex');
    expect(slug('Anzu wyliei')).toBe('anzu-wyliei');
    expect(slug('  Sabre Tooth Tiger! ')).toBe('sabre-tooth-tiger');
  });
});

describe('gifName', () => {
  it('names GIFs', () => {
    expect(gifName(parseEpisode('03 - Muttaburrasaurus vs Iguanodon')!)).toBe('03-muttaburrasaurus-vs-iguanodon.gif');
    expect(gifName(parseEpisode('69 - Team Ceratopsian v Team Pterosaur')!)).toBe('69-team-ceratopsian-vs-team-pterosaur.gif');
  });

  it('pads to at least two digits and keeps longer numbers', () => {
    expect(gifName(parseEpisode('7 - A vs B')!)).toBe('07-a-vs-b.gif');
    expect(gifName(parseEpisode('104 - A vs B')!)).toBe('104-a-vs-b.gif');
  });
});

describe('listEpisodes', () => {
  const DIR = join(import.meta.dirname, '.test-iconset-episodes');

  beforeAll(() => {
    mkdirSync(join(DIR, 'Icons'), { recursive: true });
    for (const f of ['10 - A vs B.mp3', '2 - C vs D.mp3', '.hidden.mp3', 'notes.txt']) writeFileSync(join(DIR, f), '');
    writeFileSync(join(DIR, 'Icons', '5 - E vs F.mp3'), '');
  });

  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it('lists only top-level mp3s, sorted by number', () => expect(listEpisodes(DIR).map((e) => e.number)).toEqual([2, 10]));
});
