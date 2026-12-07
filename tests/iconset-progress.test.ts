import { describe, it, expect } from 'vitest';
import { parseEpisode, type Episode } from '../src/services/iconset-episodes.js';
import { stillReady, nextUp, renderProgress, type IconSetState } from '../src/services/iconset-progress.js';
import type { IconSetManifest } from '../src/services/iconset-manifest.js';

const episodes = [
  '01 - T-Rex vs Velociraptor',
  '03 - Muttaburrasaurus vs Iguanodon',
  '11 - Introducing... Imagine This!',
  '69 - Team Theropod v Team Ornithopod',
].map((t) => parseEpisode(t) as Episode);

const manifest = (): IconSetManifest => ({
  sprites: {
    tyrannosaurus: 'bases/tyrannosaurus.png',
    raptor: 'bases/raptor.png',
    muttaburrasaurus: 'bases/muttaburrasaurus.png',
    iguanodon: 'bases/iguanodon.png',
    ornithopod: 'bases/ornithopod.png',
  },
  competitors: {
    'T-Rex': { sprite: 'tyrannosaurus', tier: 1 },
    Velociraptor: { sprite: 'raptor', tier: 1 },
    Muttaburrasaurus: { sprite: 'muttaburrasaurus', tier: 2 },
    Iguanodon: { sprite: 'iguanodon', tier: 2 },
    // More competitors than the tyrannosaurus sprite, but a lower tier
    Hypsilophodon: { sprite: 'ornithopod', palette: ['#204020', '#80c080'], tier: 2 },
    Leaellynasaura: { sprite: 'ornithopod', palette: ['#402020', '#c08080'], tier: 2 },
  },
  teams: { palette: ['#7a4a00', '#fff2a8'], sprites: { Theropod: 'tyrannosaurus', Ornithopod: 'ornithopod' } },
});

const stateWith = (m: IconSetManifest): IconSetState => ({
  episodes,
  manifest: m,
  spritesPresent: new Set(['raptor', 'muttaburrasaurus', 'iguanodon']),
  gifsPresent: new Set(['03-muttaburrasaurus-vs-iguanodon.gif']),
  onCard: new Set([3]),
});
const state = stateWith(manifest());
const stateWithout = (name: string) => {
  const m = manifest();
  delete m.competitors[name];
  return stateWith(m);
};

describe('stillReady', () => {
  it('is true when the sprite is present', () => expect(stillReady('Velociraptor', state)).toBe(true));
  it('is false when the sprite is missing', () => expect(stillReady('T-Rex', state)).toBe(false));
  it('is false for a competitor not in icons.json', () => expect(stillReady('Ceoptera', state)).toBe(false));
});

describe('nextUp', () => {
  it('puts the lower tier first', () => expect(nextUp(state)[0]).toMatch(/^tyrannosaurus sprite/));
  it('counts episodes a sprite completes', () => expect(nextUp(state)[0]).toContain('(tier 1, completes 1 episode)'));
  it('lists who waits on a sprite, teams included', () => expect(nextUp(state)[1]).toBe('ornithopod sprite: Hypsilophodon, Leaellynasaura +1 more (tier 2, completes 0 episodes)'));
  it('lists an unplanned competitor without crashing', () => expect(nextUp(stateWithout('Velociraptor'))).toContain('not planned: Velociraptor (1 episode)'));
});

describe('renderProgress', () => {
  const md = renderProgress(state, '2026-12-07');

  it('marks episode 3 done and on the card', () => expect(md).toContain('| 03 | Muttaburrasaurus vs Iguanodon | ✅ | ✅ | ✅ | ✅ |'));
  it('leaves "on card" empty without a GIF', () => expect(md).toContain('| 01 | T-Rex vs Velociraptor | ⬜ | ✅ | ⬜ |  |'));
  it('counts GIFs over match-ups and team episodes', () => expect(md).toContain('1 of 3 match-ups and team episodes have a GIF; 1 are on the card'));
  it('says it is generated', () => expect(md).toContain('iconset status'));
  it('shows competitor colours', () => expect(md).toContain('| Hypsilophodon | ornithopod | #204020 #80c080 | ⬜ |  |'));
  it('shows teams', () => expect(md).toContain('| Theropod | tyrannosaurus | ⬜ | 69 |'));
  it('marks an unplanned competitor', () => expect(renderProgress(stateWithout('Velociraptor'), '2026-12-07')).toContain('| Velociraptor | not planned |  | ⬜ | 01 |'));
  it('puts intros under Not covered', () => expect(md).toMatch(/## Not covered[\s\S]*Introducing/));
  it('orders the sections', () => {
    const at = (h: string) => md.indexOf(h);
    expect([at('## Next up'), at('## Episodes'), at('## Competitors'), at('## Teams'), at('## Not covered')]).toEqual(
      [...[at('## Next up'), at('## Episodes'), at('## Competitors'), at('## Teams'), at('## Not covered')]].sort((a, b) => a - b)
    );
    expect(at('## Next up')).toBeGreaterThan(0);
  });
});
