import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type Episode = {
  number: number;
  title: string;
  kind: 'match' | 'team' | 'other';
  left?: string;
  right?: string;
};

const TEAM = /^(\d+) - Team (.+?) v Team (.+)$/;
const MATCH = /^(\d+) - (.+?) vs (.+)$/;
const NUMBERED = /^(\d+) - /;

// Reads an episode title ("03 - A vs B", "69 - Team X v Team Y"); null when it has no leading number.
export function parseEpisode(title: string): Episode | null {
  const team = title.match(TEAM);
  if (team) return { number: Number(team[1]), title, kind: 'team', left: team[2], right: team[3] };
  const match = title.match(MATCH);
  if (match) return { number: Number(match[1]), title, kind: 'match', left: match[2], right: match[3] };
  const numbered = title.match(NUMBERED);
  return numbered ? { number: Number(numbered[1]), title, kind: 'other' } : null;
}

// Episodes from the podcast folder's own .mp3 files, oldest first.
export function listEpisodes(podcastDir: string): Episode[] {
  return readdirSync(podcastDir)
    .filter((f) => f.toLowerCase().endsWith('.mp3') && !f.startsWith('.') && statSync(join(podcastDir, f)).isFile())
    .map((f) => parseEpisode(f.slice(0, -'.mp3'.length)))
    .filter((e): e is Episode => e !== null)
    .sort((a, b) => a.number - b.number);
}

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function gifName(ep: Episode): string {
  const side = (name = '') => (ep.kind === 'team' ? `team-${slug(name)}` : slug(name));
  return `${String(ep.number).padStart(2, '0')}-${side(ep.left)}-vs-${side(ep.right)}.gif`;
}
