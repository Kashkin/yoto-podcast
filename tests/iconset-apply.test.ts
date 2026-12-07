import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyIconSet, planApply } from '../src/commands/iconset.js';
import { recordUpload, loadUploads, fileHash } from '../src/services/iconset-uploads.js';
import { parseEpisode, type Episode } from '../src/services/iconset-episodes.js';
import { DEFAULT_ICON } from '../src/services/yoto.js';
import type { YotoCard } from '../src/types.js';

const ROOT = join(import.meta.dirname, '.test-iconset-apply');
const podcastDir = join(ROOT, 'Pod');
const iconDir = join(podcastDir, 'Icons');
const configPath = join(ROOT, 'config.json');
const paths = { configPath, tokensPath: 'unused' };

const titles = ['03 - A vs B', '04 - C vs D', '05 - E vs F'];
const ep = (n: number) => parseEpisode(`${String(n).padStart(2, '0')} - X vs Y`) as Episode;
const gif = (n: number, hash = `hash${n}`) => ({ episode: ep(n), path: `/gifs/${n}.gif`, hash });

const makeCard = (icons: string[]): YotoCard =>
  ({
    cardId: 'abc12',
    title: 'Pod',
    content: {
      chapters: titles.map((title, i) => ({
        key: String(i),
        title,
        display: { icon16x16: icons[i] },
        tracks: [{ key: `t${i}`, title, trackUrl: 'yoto:#t', format: 'mp3', type: 'audio', display: { icon16x16: icons[i] } }],
      })),
    },
  }) as unknown as YotoCard;

function fakeYoto(start: YotoCard) {
  const fake = {
    card: start,
    uploads: 0,
    saves: 0,
    getCard: async () => structuredClone(fake.card),
    uploadIcon: async () => `yoto:#new${++fake.uploads}`,
    saveIfUnchanged: async (_before: YotoCard, after: YotoCard) => {
      fake.saves++;
      fake.card = after;
      return after;
    },
  };
  return fake;
}

beforeEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(iconDir, 'gifs'), { recursive: true });
  for (const t of titles) writeFileSync(join(podcastDir, `${t}.mp3`), '');
  writeFileSync(join(iconDir, 'icons.json'), JSON.stringify({ sprites: {}, competitors: {} }));
  writeFileSync(configPath, JSON.stringify({ podcasts: [{ name: 'Pod', feedUrl: 'x', directory: podcastDir, cardId: 'abc12' }], yoto: { clientId: 'x' } }));
});
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe('planApply', () => {
  const card = makeCard([DEFAULT_ICON, 'yoto:#hand', 'yoto:#old']);
  const plan = planApply(card, [gif(3), gif(4), gif(5)], { otherhash: 'yoto:#old' });

  it('sets a default icon', () => expect(plan.set.map((s) => s.episode.number)).toContain(3));
  it('replaces an earlier upload', () => expect(plan.set.map((s) => s.episode.number)).toContain(5));
  it('gives chapter positions counting from 1', () => expect(plan.set.find((s) => s.episode.number === 5)?.n).toBe(3));
  it('leaves a hand-picked icon alone', () => expect(plan.skipped).toContain('04 has a hand-picked icon, left alone'));
  it('skips an episode not on the card', () => expect(planApply(card, [gif(9)], {}).skipped).toContain("09 isn't on the card"));
  it('carries the known ref of a GIF already uploaded', () => expect(planApply(card, [gif(3)], { hash3: 'yoto:#g3' }).set[0].ref).toBe('yoto:#g3'));
  it('leaves a chapter that already shows this GIF', () => {
    const p = planApply(makeCard(['yoto:#g3', '', '']), [gif(3)], { hash3: 'yoto:#g3' });
    expect([p.set, p.skipped]).toEqual([[], []]);
  });
});

describe('recordUpload', () => {
  it('adds to uploads.json straight away', () => {
    recordUpload(iconDir, 'h1', 'yoto:#a');
    recordUpload(iconDir, 'h2', 'yoto:#b');
    expect(loadUploads(iconDir)).toEqual({ h1: 'yoto:#a', h2: 'yoto:#b' });
  });
});

describe('applyIconSet', () => {
  it('does nothing the second time', async () => {
    writeFileSync(join(iconDir, 'gifs', '03-a-vs-b.gif'), 'gif three');
    const fake = fakeYoto(makeCard([DEFAULT_ICON, DEFAULT_ICON, DEFAULT_ICON]));
    await applyIconSet(paths, iconDir, { dryRun: false }, fake);
    await applyIconSet(paths, iconDir, { dryRun: false }, fake);
    expect(fake.uploads).toBe(1);
    expect(fake.saves).toBe(1);
    expect(fake.card.content.chapters[0].display?.icon16x16).toBe('yoto:#new1');
    expect(fake.card.content.chapters[0].tracks[0].display?.icon16x16).toBe('yoto:#new1');
    expect(loadUploads(iconDir)).toEqual({ [fileHash(join(iconDir, 'gifs', '03-a-vs-b.gif'))]: 'yoto:#new1' });
  });

  it('uploads and saves nothing in a dry run', async () => {
    writeFileSync(join(iconDir, 'gifs', '03-a-vs-b.gif'), 'gif three');
    const fake = fakeYoto(makeCard([DEFAULT_ICON, DEFAULT_ICON, DEFAULT_ICON]));
    await applyIconSet(paths, iconDir, { dryRun: true }, fake);
    expect([fake.uploads, fake.saves]).toEqual([0, 0]);
    expect(() => readFileSync(join(iconDir, 'progress.md'))).toThrow();
  });

  it('only touches the episode asked for', async () => {
    writeFileSync(join(iconDir, 'gifs', '03-a-vs-b.gif'), 'gif three');
    writeFileSync(join(iconDir, 'gifs', '05-e-vs-f.gif'), 'gif five');
    const fake = fakeYoto(makeCard([DEFAULT_ICON, DEFAULT_ICON, DEFAULT_ICON]));
    await applyIconSet(paths, iconDir, { dryRun: false, episode: 5 }, fake);
    expect(fake.card.content.chapters.map((c) => c.display?.icon16x16)).toEqual([DEFAULT_ICON, DEFAULT_ICON, 'yoto:#new1']);
  });

  it('writes progress.md after applying', async () => {
    writeFileSync(join(iconDir, 'gifs', '03-a-vs-b.gif'), 'gif three');
    await applyIconSet(paths, iconDir, { dryRun: false }, fakeYoto(makeCard([DEFAULT_ICON, DEFAULT_ICON, DEFAULT_ICON])));
    expect(readFileSync(join(iconDir, 'progress.md'), 'utf-8')).toContain('| 03 | A vs B | ⬜ | ⬜ | ✅ | ✅ |');
  });
});
