import { describe, it, expect } from 'vitest';
import { bar, clock, MIN_WIDTH, plainRow, renderFrame, speed } from '../src/commands/watch.js';
import type { PlayerState } from '../src/services/player-state.js';

const NOW = Date.parse('2026-12-04T06:00:00Z');
const blue: PlayerState = {
  id: 'd1', name: 'Blue Yoto', online: true, link: 'live', lastSeen: NOW,
  battery: 64, charging: false, volume: 8, volumeMax: 11,
  cardId: 'abc12', cardTitle: 'Adventure Mice: Mice on the Moon', chapterTitle: 'Lift off',
  position: 192, positionAt: NOW, trackLength: 465, playback: 'playing',
  sleepSeconds: 1200, downloading: true, bytesPerSecond: 245_760,
};
const green: PlayerState = {
  id: 'd2', name: 'Green Yoto', online: false, link: 'offline',
  lastSeen: Date.parse('2026-12-03T07:55:31Z'), battery: 100,
};

const frame = (players: PlayerState[], width = 64, selected = 0) =>
  renderFrame(players, { now: NOW, width, selected }).map(plainRow);

describe('renderFrame', () => {
  it('draws every row to the same width', () => {
    for (const row of frame([blue, green])) expect([...row].length).toBe(64);
  });

  it('shows what a live player is doing', () => {
    const text = frame([blue]).join('\n');
    expect(text).toContain('▸ Blue Yoto');
    expect(text).toContain('● online');
    expect(text).toContain('64%');
    expect(text).toContain('▶ Adventure Mice: Mice on the Moon');
    expect(text).toContain('Lift off');
    expect(text).toContain('3:12 / 7:45');
    expect(text).toContain('8/11');
    expect(text).toContain('↓ 240 KB/s');
    expect(text).toContain('sleep 20m');
  });

  it('fills the progress bar as far as the time says', () => {
    const row = frame([blue]).find((r) => r.includes('3:12 / 7:45'))!;
    const filled = [...row].filter((c) => c === '▓').length;
    const total = filled + [...row].filter((c) => c === '░').length;
    expect(filled / total).toBeCloseTo(192 / 465, 1);
  });

  it('shows an offline player as last seen', () => {
    const text = frame([green]).join('\n');
    expect(text).toContain('○ offline');
    expect(text).toContain('last seen');
    expect(text).not.toContain('nothing playing');
    expect(text).not.toContain('▶');
  });

  it("puts an offline player's battery on its top row, lined up with an online player's", () => {
    const rows = frame([blue, green]);
    const online = rows.find((r) => r.includes('Blue Yoto'))!;
    const offline = rows.find((r) => r.includes('Green Yoto'))!;
    expect(offline).toContain('▮▮▮▮▮ 100%');
    expect(offline.indexOf('▮')).toBe(online.indexOf('▮'));
    // Last seen sits where "nothing playing" would
    const seen = rows.find((r) => r.includes('last seen'))!;
    expect(seen.indexOf('last seen')).toBe(frame([{ ...blue, cardId: undefined }]).find((r) => r.includes('nothing playing'))!.indexOf('nothing playing'));
  });

  it('shows whether a player is in day or night mode', () => {
    const top = (p: PlayerState) => frame([p]).find((r) => r.includes('Blue Yoto'))!;
    expect(top({ ...blue, mode: 'day' })).toContain('☀');
    expect(top({ ...blue, mode: 'night' })).toContain('☾');
    expect(top(blue)).not.toMatch(/[☀☾]/);
  });

  it('says so when a player is up but nothing is playing', () => {
    const idle: PlayerState = { ...blue, cardId: undefined, cardTitle: undefined, chapterTitle: undefined,
      position: undefined, trackLength: undefined, playback: 'stopped', downloading: false };
    const text = frame([idle]).join('\n');
    expect(text).toContain('nothing playing');
    expect(text).not.toContain('KB/s');
    expect(text).toContain('8/11');
  });

  it('falls back to the card ID until the title is known', () => {
    expect(frame([{ ...blue, cardTitle: undefined }]).join('\n')).toContain('▶ abc12');
  });

  it('shows a paused player', () => {
    expect(frame([{ ...blue, playback: 'paused' }]).join('\n')).toContain('‖ Adventure Mice');
  });

  it('waits for the first report from a player that has just come online', () => {
    const text = frame([{ id: 'd3', name: 'New', online: true, link: 'connecting' }]).join('\n');
    expect(text).toContain('connecting…');
  });

  it('cuts a long title to fit', () => {
    const rows = frame([{ ...blue, cardTitle: 'A'.repeat(200) }], MIN_WIDTH);
    expect(rows.some((r) => r.includes('A…'))).toBe(true);
    for (const row of rows) expect([...row].length).toBe(MIN_WIDTH);
  });

  it('fits the keys in the bottom border at the narrowest width', () => {
    const rows = frame([blue, green], MIN_WIDTH);
    for (const row of rows) expect([...row].length).toBe(MIN_WIDTH);
    expect(rows.at(-1)).toContain('-+ volume  space pause  s stop  q quit');
  });

  it('marks the selected player', () => {
    const text = frame([blue, green], 64, 1).join('\n');
    expect(text).toContain('▸ Green Yoto');
    expect(text).toContain('  Blue Yoto');
  });
});

describe('helpers', () => {
  it('formats track times', () => {
    expect(clock(192)).toBe('3:12');
    expect(clock(3725)).toBe('1:02:05');
  });

  it('formats download speed', () => {
    expect(speed(245_760)).toBe('240 KB/s');
    expect(speed(3 * 1024 * 1024)).toBe('3.0 MB/s');
  });

  it('draws a bar of the right width', () => {
    expect(bar(0.5, 10)).toBe('▓▓▓▓▓░░░░░');
    expect(bar(2, 4)).toBe('▓▓▓▓');
  });
});
