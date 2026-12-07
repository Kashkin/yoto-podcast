import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planBuild, buildIconSet, cardIdFor, chapterIcons, writeStatus, cropTile } from '../src/commands/iconset.js';
import { fileHash, loadUploads } from '../src/services/iconset-uploads.js';
import { readSprite, writePng, type Rgba } from '../src/services/iconset-pixels.js';
import { DEFAULT_ICON } from '../src/services/yoto.js';
import type { YotoCard } from '../src/types.js';

const ROOT = join(import.meta.dirname, '.test-iconset-command');
const podcastDir = join(ROOT, 'Pod');
const iconDir = join(podcastDir, 'Icons');
const configPath = join(ROOT, 'config.json');

const square = (c: number[]): Rgba => {
  const px = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < px.length; i += 4) px.set(c, i);
  return px;
};

const MANIFEST = {
  sprites: { rex: 'bases/rex.png', raptor: 'bases/raptor.png', big: 'bases/big.png' },
  competitors: {
    Rex: { sprite: 'rex', tier: 1 },
    Raptor: { sprite: 'raptor', tier: 1 },
    Bigfoot: { sprite: 'big' },
  },
};

const configWith = (directory: string, cardId: string) => {
  writeFileSync(configPath, JSON.stringify({ podcasts: [{ name: 'Pod', feedUrl: 'x', directory, cardId }], yoto: { clientId: 'x' } }));
  return configPath;
};

const card = (chapters: [string, string][]): YotoCard =>
  ({ cardId: 'abc12', title: 'Pod', content: { chapters: chapters.map(([title, icon]) => ({ key: title, title, tracks: [], display: { icon16x16: icon } })) } }) as unknown as YotoCard;

function fakeYoto(c: YotoCard) {
  return {
    getCard: async () => c,
    uploadIcon: async () => {
      throw new Error('no uploads in this test');
    },
    saveIfUnchanged: async () => {
      throw new Error('no saves in this test');
    },
  };
}

beforeEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(iconDir, 'bases'), { recursive: true });
  for (const f of ['01 - Rex vs Raptor.mp3', '02 - Rex vs Duck.mp3']) writeFileSync(join(podcastDir, f), '');
  writeFileSync(join(iconDir, 'icons.json'), JSON.stringify(MANIFEST));
  writePng(join(iconDir, 'bases', 'rex.png'), square([255, 0, 0, 255]));
  execFileSync('magick', ['-size', '32x32', 'xc:blue', join(iconDir, 'bases', 'big.png')]);
  configWith(podcastDir, 'abc12');
});
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('planBuild', () => {
  it('plans stills only for competitors whose sprite exists', () => expect(planBuild(iconDir).stills.map((s) => s.name)).toEqual(['Rex']));
  it('writes stills under stills/<slug>.png', () => expect(planBuild(iconDir).stills[0].out).toBe(join(iconDir, 'stills', 'rex.png')));
  it('plans no GIF until both sides are ready', () => expect(planBuild(iconDir).gifs).toHaveLength(0));
  it('reports a missing sprite file once, naming its competitors', () => expect(planBuild(iconDir).problems).toContain('bases/raptor.png is missing (used by Raptor)'));
  it('reports a sprite that is the wrong size', () => expect(planBuild(iconDir).problems.join('\n')).toMatch(/big\.png is 32×32, not 16×16 \(used by Bigfoot\)/));
  it('plans a GIF once both sides are ready', () => {
    writePng(join(iconDir, 'bases', 'raptor.png'), square([0, 0, 255, 255]));
    expect(planBuild(iconDir).gifs.map((g) => g.out)).toEqual([join(iconDir, 'gifs', '01-rex-vs-raptor.gif')]);
  });
});

describe('cardIdFor', () => {
  it('finds the card from config', () => expect(cardIdFor(configWith(podcastDir, 'abc12'), iconDir)).toBe('abc12'));
  it('copes with a trailing slash', () => expect(cardIdFor(configWith(`${podcastDir}/`, 'abc12'), `${iconDir}/`)).toBe('abc12'));
  it('names the folder when no podcast uses it', () => expect(() => cardIdFor(configWith('/elsewhere', 'abc12'), iconDir)).toThrow(`No podcast in config uses ${podcastDir}`));
});

describe('chapterIcons', () => {
  it('maps episode numbers to chapter icons', () =>
    expect(chapterIcons(card([['01 - Rex vs Raptor', 'yoto:#a'], ['Bonus', 'yoto:#b']]))).toEqual(new Map([[1, 'yoto:#a']])));
});

describe('buildIconSet and writeStatus', () => {
  it('writes stills, GIFs and progress.md', async () => {
    writePng(join(iconDir, 'bases', 'raptor.png'), square([0, 0, 255, 255]));
    await buildIconSet({ configPath, tokensPath: 'unused' }, iconDir, false, fakeYoto(card([['01 - Rex vs Raptor', DEFAULT_ICON]])));
    expect(readSprite(join(iconDir, 'stills', 'rex.png'))).toEqual(square([255, 0, 0, 255]));
    expect(existsSync(join(iconDir, 'gifs', '01-rex-vs-raptor.gif'))).toBe(true);
    expect(readFileSync(join(iconDir, 'progress.md'), 'utf-8')).toContain('| 01 | Rex vs Raptor | ✅ | ✅ | ✅ | ⬜ |');
  });

  it('writes nothing in a dry run', async () => {
    await buildIconSet({ configPath, tokensPath: 'unused' }, iconDir, true, fakeYoto(card([])));
    expect(existsSync(join(iconDir, 'stills', 'rex.png'))).toBe(false);
    expect(existsSync(join(iconDir, 'progress.md'))).toBe(false);
  });

  it('marks a chapter on the card when its icon is the upload for the current GIF', async () => {
    writePng(join(iconDir, 'bases', 'raptor.png'), square([0, 0, 255, 255]));
    await buildIconSet({ configPath, tokensPath: 'unused' }, iconDir, false, fakeYoto(card([])));
    const hash = fileHash(join(iconDir, 'gifs', '01-rex-vs-raptor.gif'));
    writeFileSync(join(iconDir, 'uploads.json'), JSON.stringify({ [hash]: 'yoto:#gif1' }));
    await writeStatus({ configPath, tokensPath: 'unused' }, iconDir, fakeYoto(card([['01 - Rex vs Raptor', 'yoto:#gif1']])));
    expect(readFileSync(join(iconDir, 'progress.md'), 'utf-8')).toContain('| 01 | Rex vs Raptor | ✅ | ✅ | ✅ | ✅ |');
  });
});

describe('loadUploads', () => {
  it('is empty without uploads.json', () => expect(loadUploads(iconDir)).toEqual({}));
});

describe('cropTile', () => {
  // 256×256 sheet of 32 px tiles where every pixel differs, so it shows which pixels halving keeps
  const sheet32 = () => {
    const px = Buffer.alloc(256 * 256 * 4);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) px.set([x, y, 77, 255], (y * 256 + x) * 4);
    const path = join(ROOT, 'sheet32.png');
    execFileSync('magick', ['-size', '256x256', '-depth', '8', 'rgba:-', `PNG32:${path}`], { input: px });
    return path;
  };

  it('halves a 32 px tile by keeping the odd pixels, as episode 3 was picked', () => {
    const out = join(ROOT, 'tile.png');
    cropTile(sheet32(), 1, 2, out);
    const expected = Buffer.alloc(16 * 16 * 4);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) expected.set([32 + 2 * x + 1, 2 * y + 1, 77, 255], (y * 16 + x) * 4);
    expect(readSprite(out)).toEqual(expected);
  });

  it('copies a 16 px tile as it is', () => {
    const sheet = join(ROOT, 'sheet16.png');
    execFileSync('magick', ['-size', '128x128', 'xc:#336699', `PNG32:${sheet}`]);
    const out = join(ROOT, 'tile16.png');
    cropTile(sheet, 8, 8, out);
    expect(readSprite(out)).toEqual(square([0x33, 0x66, 0x99, 255]));
  });

  it('refuses other tile sizes', () => {
    const sheet = join(ROOT, 'sheet20.png');
    execFileSync('magick', ['-size', '160x160', 'xc:red', sheet]);
    expect(() => cropTile(sheet, 1, 1, join(ROOT, 'x.png'))).toThrow('20 px');
  });
});
