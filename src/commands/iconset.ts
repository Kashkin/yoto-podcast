import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expandHome, loadConfig } from '../config.js';
import { connect, type Paths } from './myo.js';
import { gifName, listEpisodes, slug, type Episode } from '../services/iconset-episodes.js';
import { loadManifest, type IconSetManifest } from '../services/iconset-manifest.js';
import { darkShare, readSprite, recolour, writePng, type Palette } from '../services/iconset-pixels.js';
import { writeVersusGif } from '../services/iconset-gif.js';
import { renderProgress } from '../services/iconset-progress.js';
import { fileHash, loadUploads, recordUpload } from '../services/iconset-uploads.js';
import { DEFAULT_ICON, type createYotoService } from '../services/yoto.js';
import * as edit from '../services/card-edit.js';
import type { YotoCard } from '../types.js';

type YotoService = ReturnType<typeof createYotoService>;
export type IconSetYoto = Pick<YotoService, 'getCard' | 'uploadIcon' | 'saveIfUnchanged'>;

type StillPlan = { name: string; out: string; sprite: string; palette?: Palette };
type BuildPlan = { stills: StillPlan[]; gifs: { episode: Episode; out: string }[]; problems: string[] };

const stillFile = (iconDir: string, name: string, team: boolean) => join(iconDir, 'stills', `${team ? 'team-' : ''}${slug(name)}.png`);

// Sprites whose file exists and is 16×16, and a problem line for each one that isn't.
function checkSprites(iconDir: string, m: IconSetManifest): { present: Set<string>; problems: string[] } {
  const present = new Set<string>();
  const problems: string[] = [];
  for (const [key, rel] of Object.entries(m.sprites)) {
    const users = [
      ...Object.entries(m.competitors).filter(([, c]) => c.sprite === key).map(([n]) => n),
      ...Object.entries(m.teams?.sprites ?? {}).filter(([, s]) => s === key).map(([t]) => `Team ${t}`),
    ];
    if (users.length === 0) continue;
    const path = join(iconDir, rel);
    if (!existsSync(path)) {
      problems.push(`${rel} is missing (used by ${users.join(', ')})`);
      continue;
    }
    try {
      readSprite(path);
      present.add(key);
    } catch (err) {
      problems.push(`${(err as Error).message.replace(path, rel)} (used by ${users.join(', ')})`);
    }
  }
  return { present, problems };
}

export function planBuild(iconDir: string): BuildPlan {
  const m = loadManifest(iconDir);
  const { present, problems } = checkSprites(iconDir, m);
  const stills: StillPlan[] = [];
  for (const [name, c] of Object.entries(m.competitors)) {
    if (present.has(c.sprite)) stills.push({ name, out: stillFile(iconDir, name, false), sprite: c.sprite, palette: c.palette });
  }
  for (const [team, sprite] of Object.entries(m.teams?.sprites ?? {})) {
    if (present.has(sprite)) stills.push({ name: `Team ${team}`, out: stillFile(iconDir, team, true), sprite, palette: m.teams!.palette });
  }
  const ready = new Set(stills.map((s) => s.out));
  const gifs = listEpisodes(dirname(resolve(iconDir)))
    .filter((e) => e.kind === 'match' || e.kind === 'team')
    .filter((e) => [e.left!, e.right!].every((n) => ready.has(stillFile(iconDir, n, e.kind === 'team'))))
    .map((episode) => ({ episode, out: join(iconDir, 'gifs', gifName(episode)) }));
  return { stills, gifs, problems };
}

export async function buildIconSet(paths: Paths, iconDir: string, dryRun: boolean, yoto?: IconSetYoto): Promise<void> {
  const m = loadManifest(iconDir);
  const plan = planBuild(iconDir);
  for (const p of plan.problems) console.log(`Problem: ${p}`);
  console.log(`${dryRun ? 'Would write' : 'Writing'} ${plan.stills.length} still(s) and ${plan.gifs.length} GIF(s).`);
  for (const s of plan.stills) console.log(`  still ${s.name}`);
  for (const g of plan.gifs) console.log(`  GIF ${g.episode.title}`);

  const warned = new Set<string>();
  for (const s of plan.stills) {
    const px = readSprite(join(iconDir, m.sprites[s.sprite]));
    if (darkShare(px) > 0.5 && !warned.has(s.sprite)) {
      warned.add(s.sprite);
      console.log(`Warning: ${m.sprites[s.sprite]} is mostly dark, so it'll barely show on the player.`);
    }
    if (dryRun) continue;
    mkdirSync(dirname(s.out), { recursive: true });
    writePng(s.out, s.palette ? recolour(px, s.palette) : px);
  }
  if (dryRun) return;
  for (const g of plan.gifs) {
    const team = g.episode.kind === 'team';
    mkdirSync(dirname(g.out), { recursive: true });
    writeVersusGif(readSprite(stillFile(iconDir, g.episode.left!, team)), readSprite(stillFile(iconDir, g.episode.right!, team)), g.out);
  }
  await writeStatus(paths, iconDir, yoto);
}

export function cardIdFor(configPath: string, iconDir: string): string {
  const podcastDir = dirname(resolve(iconDir));
  const podcast = loadConfig(configPath).podcasts.find((p) => resolve(expandHome(p.directory)) === podcastDir);
  if (!podcast) throw new Error(`No podcast in config uses ${podcastDir}`);
  return podcast.cardId;
}

export function chapterIcons(card: YotoCard): Map<number, string> {
  const icons = new Map<number, string>();
  for (const ch of card.content.chapters) {
    const n = ch.title.match(/^(\d+) - /)?.[1];
    if (n && ch.display?.icon16x16) icons.set(Number(n), ch.display.icon16x16);
  }
  return icons;
}

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export async function writeStatus(paths: Paths, iconDir: string, yoto?: IconSetYoto): Promise<void> {
  const m = loadManifest(iconDir);
  const episodes = listEpisodes(dirname(resolve(iconDir)));
  const card = await (yoto ?? (await connect(paths))).getCard(cardIdFor(paths.configPath, iconDir));
  const icons = chapterIcons(card);
  const uploads = loadUploads(iconDir);
  const gifsPresent = new Set<string>();
  const onCard = new Set<number>();
  for (const e of episodes) {
    const path = join(iconDir, 'gifs', gifName(e));
    if ((e.kind !== 'match' && e.kind !== 'team') || !existsSync(path)) continue;
    gifsPresent.add(gifName(e));
    const ref = uploads[fileHash(path)];
    if (ref && icons.get(e.number) === ref) onCard.add(e.number);
  }
  const { present } = checkSprites(iconDir, m);
  writeFileSync(join(iconDir, 'progress.md'), renderProgress({ episodes, manifest: m, spritesPresent: present, gifsPresent, onCard }, today()));
  console.log(`Wrote ${join(iconDir, 'progress.md')}`);
}

type GifFile = { episode: Episode; path: string; hash: string };
type ApplyPlan = { set: { n: number; episode: Episode; hash: string; ref?: string }[]; skipped: string[] };

// Which chapters get their episode's GIF. Only the default icon or an earlier GIF of ours is replaced.
export function planApply(card: YotoCard, gifs: GifFile[], uploads: Record<string, string>): ApplyPlan {
  const ours = new Set(Object.values(uploads));
  const plan: ApplyPlan = { set: [], skipped: [] };
  for (const g of gifs) {
    const label = String(g.episode.number).padStart(2, '0');
    const i = card.content.chapters.findIndex((ch) => Number(ch.title.match(/^(\d+) - /)?.[1]) === g.episode.number);
    if (i === -1) {
      plan.skipped.push(`${label} isn't on the card`);
      continue;
    }
    const current = card.content.chapters[i].display?.icon16x16;
    const ref = uploads[g.hash];
    if (current !== undefined && current === ref) continue;
    if (current !== DEFAULT_ICON && !(current !== undefined && ours.has(current))) {
      plan.skipped.push(`${label} has a hand-picked icon, left alone`);
      continue;
    }
    plan.set.push({ n: i + 1, episode: g.episode, hash: g.hash, ref });
  }
  return plan;
}

export async function applyIconSet(paths: Paths, iconDir: string, opts: { dryRun: boolean; episode?: number }, yoto?: IconSetYoto): Promise<void> {
  const api = yoto ?? (await connect(paths));
  const gifs: GifFile[] = listEpisodes(dirname(resolve(iconDir)))
    .filter((e) => (e.kind === 'match' || e.kind === 'team') && (opts.episode === undefined || e.number === opts.episode))
    .map((episode) => ({ episode, path: join(iconDir, 'gifs', gifName(episode)) }))
    .filter((g) => existsSync(g.path))
    .map((g) => ({ ...g, hash: fileHash(g.path) }));
  const before = await api.getCard(cardIdFor(paths.configPath, iconDir));
  const plan = planApply(before, gifs, loadUploads(iconDir));
  for (const s of plan.skipped) console.log(`Skipped: ${s}`);

  let after = before;
  for (const s of plan.set) {
    let ref = s.ref;
    if (!ref) {
      const file = join(iconDir, 'gifs', gifName(s.episode));
      if (opts.dryRun) ref = `(upload ${gifName(s.episode)})`;
      else {
        ref = await api.uploadIcon(readFileSync(file), 'image/gif');
        recordUpload(iconDir, s.hash, ref);
      }
    }
    after = edit.setChapterIcon(after, s.n, ref);
  }

  const diff = edit.diffCards(before, after);
  if (diff.length === 0) console.log('No change.');
  else {
    console.log(`${opts.dryRun ? 'Would change' : 'Changing'} "${before.title}" (${before.cardId}):`);
    for (const line of diff) console.log(`  ${line}`);
    if (!opts.dryRun) {
      await api.saveIfUnchanged(before, after);
      console.log('Saved.');
    }
  }
  if (!opts.dryRun) await writeStatus(paths, iconDir, api);
}

// Cuts tile (row, col) from an 8×8 PixelLab sheet into a 16×16 sprite. A 32 px tile keeps its odd pixels, as episode 3's did.
export function cropTile(sheet: string, row: number, col: number, out: string): void {
  const width = Number(execFileSync('magick', ['identify', '-format', '%w', `${sheet}[0]`], { encoding: 'utf-8' }));
  const tile = width / 8;
  if (tile !== 16 && tile !== 32) throw new Error(`${sheet} has ${tile} px tiles; crop handles 16 or 32 px tiles in an 8×8 sheet`);
  const crop = ['-crop', `${tile}x${tile}+${(col - 1) * tile}+${(row - 1) * tile}`, '+repage'];
  execFileSync('magick', [`${sheet}[0]`, ...crop, ...(tile === 32 ? ['-define', 'sample:offset=75', '-sample', '50%'] : []), `PNG32:${out}`]);
  if (tile === 32) console.log('Halved a 32 px tile by keeping every second pixel (the odd ones): check it before using it.');
}
