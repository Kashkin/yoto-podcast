// `watch`: a live view of every Yoto player.
import { styleText } from 'node:util';
import { getValidTokens } from './auth.js';
import { createYotoService } from '../services/yoto.js';
import { connectPlayer, getSnapshot, listPlayers, type PlayerLink } from '../services/players.js';
import {
  applyEvents,
  applyLegacyStatus,
  applyStatus,
  endOfChapterSeconds,
  fromDevice,
  goOffline,
  nudgeVolume,
  playPause,
  positionNow,
  type ChapterInfo,
  type PlayerState,
} from '../services/player-state.js';
import type { Paths } from './myo.js';

// ─── Frame ──────────────────────────────────────────────────────────────────

type Style = 'dim' | 'bold' | 'green' | 'yellow' | 'cyan';
// A row is a list of spans so colour and visible width stay separable
interface Span {
  text: string;
  style?: Style;
}
type Row = Span[];

const span = (text: string, style?: Style): Span => ({ text, style });
const len = (text: string) => [...text].length;
const rowWidth = (row: Row) => row.reduce((n, s) => n + len(s.text), 0);
export const plainRow = (row: Row) => row.map((s) => s.text).join('');
const paintRow = (row: Row) => row.map((s) => (s.style ? styleText(s.style, s.text) : s.text)).join('');

function fitSpans(spans: Row, width: number): Row {
  if (rowWidth(spans) <= width) return spans;
  const out: Row = [];
  let room = width - 1;
  for (const s of spans) {
    if (room <= 0) break;
    out.push(span([...s.text].slice(0, room).join(''), s.style));
    room -= len(s.text);
  }
  return [...out, span('…')];
}

// │ content │, padded to exactly `width`
function boxLine(spans: Row, width: number): Row {
  const inner = width - 4;
  const fitted = fitSpans(spans, inner);
  return [span('│ ', 'dim'), ...fitted, span(' '.repeat(Math.max(0, inner - rowWidth(fitted)))), span(' │', 'dim')];
}

// ├─ label ──────── right ─┤
function boxRule(left: string, right: string, width: number, label = '', rightLabel = ''): Row {
  const l = label ? `─ ${label} ` : '─';
  const r = rightLabel ? ` ${rightLabel} ─` : '─';
  const fill = '─'.repeat(Math.max(0, width - 2 - len(l) - len(r)));
  return [span(left + l + fill + r + right, 'dim')];
}

export const bar = (fraction: number, width: number) => {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return '▓'.repeat(filled) + '░'.repeat(width - filled);
};

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mmss = `${Math.floor((s % 3600) / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (s < 3600) return mmss;
  return `${Math.floor(s / 3600)}:${mmss.padStart(5, '0')}`;
}

export const speed = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB/s` : `${(bytes / 1024 / 1024).toFixed(1)} MB/s`;

const timeOfDay = (at: number) => new Date(at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

function stamp(at: number, now: number): string {
  const d = new Date(at);
  const time = timeOfDay(at);
  if (d.toDateString() === new Date(now).toDateString()) return time;
  return `${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} ${time}`;
}

const NAME_WIDTH = 13;
export const KEYS = {
  list: '↑↓ player  ↵ chapters  -+ vol  space pause  s stop  t sleep  q quit',
  zoom: '↑↓ chapter  ↵ play  esc back  -+ vol  space pause  s stop  t sleep',
  sleep: 'sleep: e end of chapter  1–6 tens of minutes  0 off  esc cancel',
};
/** Narrowest frame that fits the keys in the bottom border. */
export const MIN_WIDTH = Math.max(...Object.values(KEYS).map(len)) + 6;
/** Fewest chapter rows the zoom view shows, however short the terminal. */
const MIN_CHAPTER_ROWS = 5;
const PLAYBACK_ICON = { playing: '▶', paused: '‖', stopped: '■' } as const;

function playerRows(p: PlayerState, selected: boolean, now: number, inner: number): Row[] {
  const head: Row = [
    span(selected ? '▸ ' : '  ', 'cyan'),
    span(p.name.padEnd(NAME_WIDTH), 'bold'),
  ];

  // Padded so the battery lines up whether a player is online or offline
  const battery = (style?: Style) => {
    if (p.battery === undefined) return [];
    const cells = Math.round(p.battery / 20);
    return [span(`  ${'▮'.repeat(cells)}${'▯'.repeat(5 - cells)} ${p.battery}%`, style)];
  };

  if (p.link === 'offline') {
    // The battery here is as it was when last seen, so it's dimmed
    const rows = [[...head, span('○ offline', 'dim'), ...battery('dim')]];
    if (p.lastSeen) rows.push([span(`  last seen ${stamp(p.lastSeen, now)}`, 'dim')]);
    return rows;
  }
  if (p.link === 'connecting') return [[...head, span('◌ connecting…', 'dim')]];

  head.push(span('● online ', 'green'), ...battery());
  if (p.charging) head.push(span(' charging', 'dim'));
  if (p.mode) head.push(span(p.mode === 'day' ? '  ☀' : '  ☾', 'yellow'));
  const rows: Row[] = [head];

  if (!p.cardId) rows.push([span('  nothing playing', 'dim')]);
  else {
    rows.push([span(`  ${PLAYBACK_ICON[p.playback ?? 'stopped']} `, p.playback === 'playing' ? 'green' : undefined), span(p.cardTitle ?? p.cardId, 'bold')]);
    const chapter = [p.chapterTitle, p.trackTitle !== p.chapterTitle ? p.trackTitle : undefined].filter(Boolean).join(' · ');
    if (chapter) rows.push([span(`    ${chapter}`)]);
    const at = positionNow(p, now);
    if (at !== undefined && p.trackLength) {
      const time = `${clock(at)} / ${clock(p.trackLength)}`;
      const width = Math.max(4, Math.min(30, inner - 4 - 2 - len(time)));
      const filled = bar(at / p.trackLength, width);
      const n = filled.indexOf('░') === -1 ? width : filled.indexOf('░');
      rows.push([span('    '), span(filled.slice(0, n), 'green'), span(filled.slice(n), 'dim'), span(`  ${time}`)]);
    }
  }

  const extras: Row = [span('    ')];
  if (p.volume !== undefined && p.volumeMax !== undefined) {
    const v = Math.min(p.volume, p.volumeMax);
    extras.push(span('vol '), span('▮'.repeat(v), 'cyan'), span('▯'.repeat(p.volumeMax - v), 'dim'), span(` ${p.volume}/${p.volumeMax}`, 'dim'));
  } else if (p.volumePercent !== undefined) extras.push(span(`vol ${p.volumePercent}%`));
  if (p.downloading && p.bytesPerSecond !== undefined) extras.push(span(`   ↓ ${speed(p.bytesPerSecond)}`, 'yellow'));
  else if (p.downloading) extras.push(span('   ↓ downloading', 'yellow'));
  if (p.sleepSeconds) extras.push(span(`   sleep ${Math.ceil(p.sleepSeconds / 60)}m`, 'dim'));
  if (extras.length > 1) rows.push(extras);
  return rows;
}

const chapterLength = (c: ChapterInfo) => c.duration ?? c.tracks.reduce((n, t) => n + (t.duration ?? 0), 0);

/** The chapter the zoom view's cursor is on: where it was moved to, else the one playing. */
export function chapterCursor(p: PlayerState, cursor: number | undefined): number {
  const count = p.chapters?.length ?? 0;
  const at = cursor ?? Math.max(0, p.chapters?.findIndex((c) => c.key === p.chapterKey) ?? 0);
  return Math.max(0, Math.min(count - 1, at));
}

// The card's chapters, cut to `room` rows around the cursor
function chapterRows(p: PlayerState, inner: number, room: number, cursor: number | undefined): Row[] {
  if (!p.chapters) return [[span('  loading chapters…', 'dim')]];
  if (p.chapters.length === 0) return [[span('  no chapter list for this card', 'dim')]];
  const all = p.chapters;
  const current = all.findIndex((c) => c.key === p.chapterKey);
  const at = chapterCursor(p, cursor);
  const numWidth = String(all.length).length;
  let start = 0;
  let end = all.length;
  if (all.length > room) {
    start = Math.max(0, Math.min(at - Math.floor(room / 2), all.length - room));
    end = start + room;
  }
  const rows = all.slice(start, end).map((c, j): Row => {
    const here = start + j === current;
    const chosen = start + j === at;
    const length = chapterLength(c);
    const time = length ? `  ${clock(length)}` : '';
    const num = `${String(start + j + 1).padStart(numWidth)}  `;
    const titleRoom = Math.max(1, inner - 4 - len(num) - len(time));
    const title = len(c.title) > titleRoom ? `${[...c.title].slice(0, titleRoom - 1).join('')}…` : c.title.padEnd(titleRoom);
    return [
      span(chosen ? '▸ ' : '  ', 'cyan'),
      span(here ? '▶ ' : '  ', 'green'),
      span(num, chosen || here ? undefined : 'dim'),
      span(title, chosen ? 'bold' : undefined),
      span(time, 'dim'),
    ];
  });
  if (start > 0) rows[0] = [span(`  … ${start + 1} earlier`, 'dim')];
  if (end < all.length) rows[rows.length - 1] = [span(`  … ${all.length - end + 1} more`, 'dim')];
  return rows;
}

export interface FrameOptions {
  now: number;
  width: number;
  selected: number;
  /** Show only the selected player, with its card's chapters. */
  zoom?: boolean;
  /** The chapter picked in the zoom view; defaults to the one playing. */
  cursor?: number;
  /** Terminal rows, so the zoom view's chapter list fits. */
  height?: number;
  /** Replaces the keys in the bottom border, for a prompt. */
  footer?: string;
}

export function renderFrame(players: PlayerState[], opts: FrameOptions): Row[] {
  const { now, width, selected } = opts;
  const rows: Row[] = [boxRule('┌', '┐', width, 'yoto watch', timeOfDay(now))];
  const zoomed = opts.zoom ? players[selected] : undefined;
  if (players.length === 0) rows.push(boxLine([span('No players on this account.', 'dim')], width));
  else if (zoomed) {
    for (const r of playerRows(zoomed, false, now, width - 4)) rows.push(boxLine(r, width));
    if (zoomed.cardId && zoomed.link === 'live') {
      rows.push(boxRule('├', '┤', width, 'chapters'));
      // One row for the bottom border and one spare, so the newline after the frame doesn't scroll it
      const room = Math.max(MIN_CHAPTER_ROWS, (opts.height ?? Infinity) - rows.length - 2);
      for (const r of chapterRows(zoomed, width - 4, room, opts.cursor)) rows.push(boxLine(r, width));
    }
  } else {
    players.forEach((p, i) => {
      if (i > 0) rows.push(boxRule('├', '┤', width));
      for (const r of playerRows(p, i === selected, now, width - 4)) rows.push(boxLine(r, width));
    });
  }
  rows.push(boxRule('└', '┘', width, opts.footer ?? (zoomed ? KEYS.zoom : KEYS.list)));
  return rows;
}

// ─── Live view ──────────────────────────────────────────────────────────────

const RESCAN_MS = 60_000;
/** How long --once waits for every online player to report. */
const ONCE_WAIT_MS = 6000;
const ESC = '\u001b';
/** How long a second s has to arrive to stop the card. */
const STOP_CONFIRM_MS = 3000;
const ALT_ON = `${ESC}[?1049h${ESC}[?25l`;
const ALT_OFF = `${ESC}[?25h${ESC}[?1049l`;

export async function runWatch({ configPath, tokensPath }: Paths, opts: { once?: boolean } = {}): Promise<void> {
  const freshToken = async () => {
    const tokens = await getValidTokens(configPath, tokensPath);
    if (!tokens) throw new Error('No Yoto tokens found. Run `yoto-podcast auth` first.');
    return tokens.accessToken;
  };
  let token = await freshToken();

  const players = new Map<string, PlayerState>();
  const links = new Map<string, PlayerLink>();
  // null: looked up and not found
  const cards = new Map<string, { title?: string; chapters: ChapterInfo[] } | null | 'pending'>();

  const update = (id: string, fn: (p: PlayerState) => PlayerState) => {
    const p = players.get(id);
    if (!p) return;
    const next = fn(p);
    players.set(id, next);
    if (next.cardId && next.chapters === undefined) lookUpCard(next.cardId);
  };

  // Only MYO cards resolve; others keep showing their card ID and no chapter list
  const lookUpCard = (cardId: string) => {
    const known = cards.get(cardId);
    if (known === 'pending') return;
    if (known !== undefined) {
      for (const [id, p] of players) {
        if (p.cardId === cardId) players.set(id, { ...p, cardTitle: known?.title, chapters: known?.chapters ?? [] });
      }
      return;
    }
    cards.set(cardId, 'pending');
    createYotoService(token)
      .getCard(cardId)
      .then((card) => {
        const chapters = (card.content?.chapters ?? []).map((c) => ({
          key: c.key,
          title: c.title,
          duration: c.duration,
          tracks: c.tracks.map((t) => ({ key: t.key, duration: t.duration })),
        }));
        cards.set(cardId, { title: card.title || undefined, chapters });
      })
      .catch(() => cards.set(cardId, null))
      .finally(() => lookUpCard(cardId));
  };

  const connect = (id: string) => {
    links.set(id, connectPlayer(id, () => token, {
      status: (msg) => update(id, (p) => applyStatus(p, msg, Date.now())),
      events: (msg) => update(id, (p) => applyEvents(p, msg, Date.now())),
      legacyStatus: (msg) => update(id, (p) => applyLegacyStatus(p, msg)),
    }));
  };

  const scan = async () => {
    const devices = await listPlayers(token);
    for (const d of devices) {
      const known = players.get(d.deviceId);
      if (!known) {
        const snapshot = d.online ? undefined : await getSnapshot(token, d.deviceId).catch(() => undefined);
        players.set(d.deviceId, fromDevice(d, snapshot));
      } else if (known.online !== d.online) {
        players.set(d.deviceId, d.online ? fromDevice(d) : goOffline(known, Date.now()));
      }
      if (d.online && !links.has(d.deviceId)) connect(d.deviceId);
      if (!d.online && links.has(d.deviceId)) {
        links.get(d.deviceId)!.close();
        links.delete(d.deviceId);
      }
    }
  };

  const closeAll = () => {
    for (const link of links.values()) link.close();
  };

  await scan();
  const width = () => Math.max(MIN_WIDTH, Math.min((process.stdout.columns ?? 80) - 2, 78));
  let selected = 0;
  let zoom = false;
  let cursor: number | undefined;
  // A key that waits for a second one: the sleep timer's choice, or s again to stop
  let prompt: { kind: 'sleep' } | { kind: 'stop'; id: string; until: number } | undefined;
  const footer = () => {
    if (prompt?.kind === 'stop' && Date.now() > prompt.until) prompt = undefined;
    if (prompt?.kind === 'sleep') return KEYS.sleep;
    if (prompt?.kind === 'stop') return `s again to stop ${players.get(prompt.id)?.name ?? ''}`;
    return undefined;
  };
  const frame = () =>
    renderFrame([...players.values()], {
      now: Date.now(), width: width(), selected, zoom, cursor, height: process.stdout.rows, footer: footer(),
    }).map(paintRow).join('\n');

  if (opts.once || !process.stdout.isTTY) {
    const started = Date.now();
    const settled = () =>
      [...players.values()].every(
        (p) => p.link === 'offline' || (p.playback !== undefined && (!p.cardId || p.chapters !== undefined)),
      );
    while (!settled() && Date.now() - started < ONCE_WAIT_MS) await new Promise((r) => setTimeout(r, 200));
    console.log(frame());
    closeAll();
    return;
  }

  const draw = () => process.stdout.write(`${ESC}[H${frame()}\n${ESC}[0J`);
  const quit = (code: number) => {
    closeAll();
    process.stdout.write(ALT_OFF);
    process.exit(code);
  };

  process.stdout.write(ALT_ON);
  process.stdout.on('resize', draw);
  process.on('SIGINT', () => quit(130));
  process.on('SIGTERM', () => quit(143));
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  // Commands go only to the selected player, and only while it's reporting
  const control = (k: string, waiting: typeof prompt) => {
    const p = [...players.values()][selected];
    const link = p && p.link === 'live' ? links.get(p.id) : undefined;
    if (!link) return;
    if (waiting?.kind === 'sleep') {
      const seconds = k === 'e' ? endOfChapterSeconds(p, Date.now()) : /^[0-6]$/.test(k) ? Number(k) * 600 : undefined;
      // At the very end of a chapter there's nothing left to time, and 0 would turn the timer off
      if (seconds === undefined || (k === 'e' && seconds < 1)) return;
      if (link.setSleepTimer(seconds)) update(p.id, (q) => ({ ...q, sleepSeconds: seconds || undefined }));
      return;
    }
    if (k === 's' && waiting?.kind === 'stop' && waiting.id === p.id && Date.now() <= waiting.until) {
      link.card('stop');
      return;
    }
    if (k === 's' && p.cardId) prompt = { kind: 'stop', id: p.id, until: Date.now() + STOP_CONFIRM_MS };
    if (k === 't') prompt = { kind: 'sleep' };
    if (k === '+' || k === '=' || k === '-' || k === '_') {
      const next = nudgeVolume(p, k === '+' || k === '=' ? 1 : -1);
      // Shown straight away so quick presses keep counting from here; the next report corrects it
      if (next && link.setVolume(next.percent)) update(p.id, (q) => ({ ...q, volume: next.step }));
    }
    if (k === ' ') {
      const c = playPause(p);
      if (c) link.card(c);
    }
  };

  process.stdin.on('data', (k: string) => {
    if (k === 'q' || k === '\u0003') quit(0);
    // Any key answers or cancels a prompt
    const waiting = prompt;
    prompt = undefined;
    if (!waiting && zoom) {
      // ↑↓ pick a chapter, Enter plays it, Esc goes back to the players
      const p = [...players.values()][selected];
      const count = p?.chapters?.length ?? 0;
      if (p && count && (k === `${ESC}[A` || k === `${ESC}[B`)) {
        cursor = Math.max(0, Math.min(count - 1, chapterCursor(p, cursor) + (k === `${ESC}[A` ? -1 : 1)));
      }
      if (p && count && k === '\r') {
        const c = p.chapters![chapterCursor(p, cursor)];
        const link = p.link === 'live' ? links.get(p.id) : undefined;
        if (p.cardId && c.tracks[0]) link?.playChapter(p.cardId, c.key, c.tracks[0].key);
      }
      if (k === ESC) zoom = false;
    } else if (!waiting) {
      if (k === `${ESC}[A`) selected = Math.max(0, selected - 1);
      if (k === `${ESC}[B`) selected = Math.min(players.size - 1, selected + 1);
      if (k === '\r') {
        zoom = true;
        cursor = undefined;
      }
    }
    control(k, waiting);
    draw();
  });

  draw();
  setInterval(draw, 1000);
  setInterval(async () => {
    try {
      token = await freshToken();
      await scan();
    } catch {
      // A failed rescan leaves the view as it was; the next one tries again
    }
  }, RESCAN_MS);
}
