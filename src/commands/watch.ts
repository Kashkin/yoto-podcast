// `watch`: a live view of every Yoto player.
import { styleText } from 'node:util';
import { getValidTokens } from './auth.js';
import { createYotoService } from '../services/yoto.js';
import { connectPlayer, getSnapshot, listPlayers, type PlayerLink } from '../services/players.js';
import {
  applyEvents,
  applyLegacyStatus,
  applyStatus,
  fromDevice,
  goOffline,
  nudgeVolume,
  playPause,
  positionNow,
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
const KEYS = '↑↓ player  -+ volume  space pause  s stop  q quit';
/** Narrowest frame that fits the keys in the bottom border. */
export const MIN_WIDTH = len(KEYS) + 6;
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

export function renderFrame(players: PlayerState[], opts: { now: number; width: number; selected: number }): Row[] {
  const { now, width, selected } = opts;
  const rows: Row[] = [boxRule('┌', '┐', width, 'yoto watch', timeOfDay(now))];
  if (players.length === 0) rows.push(boxLine([span('No players on this account.', 'dim')], width));
  players.forEach((p, i) => {
    if (i > 0) rows.push(boxRule('├', '┤', width));
    for (const r of playerRows(p, i === selected, now, width - 4)) rows.push(boxLine(r, width));
  });
  rows.push(boxRule('└', '┘', width, KEYS));
  return rows;
}

// ─── Live view ──────────────────────────────────────────────────────────────

const RESCAN_MS = 60_000;
/** How long --once waits for every online player to report. */
const ONCE_WAIT_MS = 6000;
const ESC = '\u001b';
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
  const titles = new Map<string, string | null>(); // null: looked up and not found

  const update = (id: string, fn: (p: PlayerState) => PlayerState) => {
    const p = players.get(id);
    if (!p) return;
    const next = fn(p);
    players.set(id, next);
    if (next.cardId && !next.cardTitle) lookUpTitle(next.cardId);
  };

  const lookUpTitle = (cardId: string) => {
    const known = titles.get(cardId);
    if (known) {
      for (const [id, p] of players) if (p.cardId === cardId) players.set(id, { ...p, cardTitle: known });
      return;
    }
    if (known === null || titles.has(cardId)) return;
    titles.set(cardId, null);
    // Only MYO cards resolve; others keep showing their card ID
    createYotoService(token)
      .getCard(cardId)
      .then((card) => {
        if (card.title) titles.set(cardId, card.title);
        lookUpTitle(cardId);
      })
      .catch(() => {});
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
  const width = () => Math.max(MIN_WIDTH, Math.min((process.stdout.columns ?? 80) - 2, 72));
  let selected = 0;
  const frame = () =>
    renderFrame([...players.values()], { now: Date.now(), width: width(), selected }).map(paintRow).join('\n');

  if (opts.once || !process.stdout.isTTY) {
    const started = Date.now();
    const settled = () =>
      [...players.values()].every(
        (p) => p.link === 'offline' || (p.playback !== undefined && (!p.cardId || p.cardTitle || titles.get(p.cardId) === null)),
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
  const control = (k: string) => {
    const p = [...players.values()][selected];
    const link = p && p.link === 'live' ? links.get(p.id) : undefined;
    if (!link) return;
    if (k === '+' || k === '=' || k === '-' || k === '_') {
      const next = nudgeVolume(p, k === '+' || k === '=' ? 1 : -1);
      // Shown straight away so quick presses keep counting from here; the next report corrects it
      if (next && link.setVolume(next.percent)) update(p.id, (q) => ({ ...q, volume: next.step }));
    }
    if (k === ' ') {
      const c = playPause(p);
      if (c) link.card(c);
    }
    if (k === 's' && p.cardId) link.card('stop');
  };

  process.stdin.on('data', (k: string) => {
    if (k === 'q' || k === '\u0003') quit(0);
    if (k === `${ESC}[A`) selected = Math.max(0, selected - 1);
    if (k === `${ESC}[B`) selected = Math.min(players.size - 1, selected + 1);
    control(k);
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
