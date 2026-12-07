import { describe, it, expect } from 'vitest';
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
  type PlayerState,
} from '../src/services/player-state.js';

// Payloads as Blue Yoto sent them on 2026-12-04, IDs removed
const DEVICE = { deviceId: 'd1', name: 'Blue Yoto', online: true };
const STATUS = {
  status: {
    statusVersion: 1, fwVersion: 'v2.23.5', productType: 'minie', batteryLevel: 100, als: 0,
    freeDisk: 14736656, charging: 0, activeCard: 'none', cardInserted: 0, playingStatus: 0,
    headphones: 0, bluetoothHp: 0, volume: 55, userVolume: 50, timeFormat: '12', day: 1,
  },
};
const EVENTS = {
  repeatAll: false, volume: 8, volumeMax: 11, cardId: 'none', playbackStatus: 'stopped',
  streaming: false, playbackWait: false, sleepTimerActive: false, eventUtc: 1796363713,
};
const PLAYING = {
  cardId: 'abc12', chapterKey: '04', chapterTitle: 'Lift off', trackKey: '04', trackTitle: 'Lift off',
  position: 192, trackLength: 465, playbackStatus: 'playing', volume: 8, volumeMax: 11,
  sleepTimerActive: true, sleepTimerSeconds: 1200,
};

const T = 1_000_000;
const live = (): PlayerState => fromDevice(DEVICE);

describe('fromDevice', () => {
  it('starts an online player as connecting', () => {
    expect(live()).toMatchObject({ id: 'd1', name: 'Blue Yoto', online: true, link: 'connecting' });
  });

  it('keeps the REST snapshot of an offline player as last seen', () => {
    const p = fromDevice({ ...DEVICE, online: false }, {
      updatedAt: '2026-12-03T07:55:31.700Z', batteryLevel: 100, charging: 0, bgDownload: 1, bytesPS: 9000,
    });
    expect(p).toMatchObject({ online: false, link: 'offline', battery: 100, charging: false });
    expect(p.lastSeen).toBe(Date.parse('2026-12-03T07:55:31.700Z'));
    // A stale snapshot says nothing about downloads now
    expect(p.downloading).toBeUndefined();
  });
});

describe('applyStatus', () => {
  it('takes battery, charging and volume, and marks the player live', () => {
    const p = applyStatus(live(), STATUS, T);
    expect(p).toMatchObject({ link: 'live', battery: 100, charging: false, volumePercent: 50 });
    expect(p.lastSeen).toBe(T);
  });
});

describe('day and night', () => {
  const withDay = (day: number) => applyStatus(live(), { status: { ...STATUS.status, day } }, T);

  it('takes the mode from the status report', () => {
    expect(withDay(1).mode).toBe('day');
    expect(withDay(0).mode).toBe('night');
  });

  it("leaves it unknown until the player knows", () => {
    expect(withDay(-1).mode).toBeUndefined();
  });

  it('forgets it when the player goes offline', () => {
    expect(goOffline(withDay(1), T).mode).toBeUndefined();
  });
});

describe('applyEvents', () => {
  it('clears the card when nothing is in the player', () => {
    const p = applyEvents(applyEvents(live(), PLAYING, T), EVENTS, T + 1000);
    expect(p.cardId).toBeUndefined();
    expect(p.chapterTitle).toBeUndefined();
    expect(p).toMatchObject({ playback: 'stopped', volume: 8, volumeMax: 11 });
  });

  it('takes what is playing and where', () => {
    const p = applyEvents(live(), PLAYING, T);
    expect(p).toMatchObject({
      cardId: 'abc12', chapterTitle: 'Lift off', position: 192, trackLength: 465,
      playback: 'playing', sleepSeconds: 1200, positionAt: T,
    });
  });

  it('merges a partial event into what it already knows', () => {
    const p = applyEvents(applyEvents(live(), PLAYING, T), { playbackStatus: 'paused', position: 200 }, T + 8000);
    expect(p).toMatchObject({ cardId: 'abc12', chapterTitle: 'Lift off', playback: 'paused', position: 200 });
  });

  it('takes the chapter and track keys, and forgets them with the card', () => {
    const p = applyEvents(live(), { ...PLAYING, chapterKey: '03', trackKey: '01' }, T);
    expect(p).toMatchObject({ chapterKey: '03', trackKey: '01' });
    const changed = applyEvents({ ...p, chapters: [] }, { cardId: 'xyz' }, T);
    expect(changed.chapterKey).toBeUndefined();
    expect(changed.chapters).toBeUndefined();
  });

  it('forgets the card title when the card changes', () => {
    const p = applyEvents({ ...applyEvents(live(), PLAYING, T), cardTitle: 'Mice on the Moon' }, { ...PLAYING, cardId: 'xyz' }, T);
    expect(p.cardTitle).toBeUndefined();
  });

  it('drops the sleep timer when it stops', () => {
    const p = applyEvents(applyEvents(live(), PLAYING, T), { sleepTimerActive: false }, T);
    expect(p.sleepSeconds).toBeUndefined();
  });
});

describe('applyLegacyStatus', () => {
  it('takes download state and speed', () => {
    expect(applyLegacyStatus(live(), { status: { bgDownload: 1, bytesPS: 245_760 } })).toMatchObject({
      downloading: true, bytesPerSecond: 245_760,
    });
    expect(applyLegacyStatus(live(), { status: { bgDownload: 0, bytesPS: 0 } }).downloading).toBe(false);
  });
});

describe('positionNow', () => {
  const playing = applyEvents(live(), PLAYING, T);

  it('moves on with the clock while playing', () => {
    expect(positionNow(playing, T + 10_400)).toBe(202);
  });

  it('stops at the end of the track', () => {
    expect(positionNow(playing, T + 3_600_000)).toBe(465);
  });

  it('stands still while paused', () => {
    expect(positionNow({ ...playing, playback: 'paused' }, T + 10_000)).toBe(192);
  });
});

describe('goOffline', () => {
  it('keeps what it knew and stops claiming anything is playing', () => {
    const p = goOffline(applyLegacyStatus(applyEvents(live(), PLAYING, T), { status: { bgDownload: 1 } }), T + 5000);
    expect(p).toMatchObject({ online: false, link: 'offline', lastSeen: T + 5000, cardId: 'abc12' });
    expect(p.playback).toBeUndefined();
    expect(p.downloading).toBeUndefined();
  });
});

describe('nudgeVolume', () => {
  const at = (volume: number) => ({ ...live(), link: 'live' as const, volume, volumeMax: 11 });

  it('moves one step and gives the percentage the player maps back to that step', () => {
    expect(nudgeVolume(at(8), 1)).toEqual({ step: 9, percent: 57 });
    expect(nudgeVolume(at(8), -1)).toEqual({ step: 7, percent: 44 });
    // The player's 0–16 scale, whether it rounds or floors the percentage
    for (let step = 0; step <= 16; step++) {
      const from = { ...at(step === 0 ? 1 : step - 1), volumeMax: 16 };
      const { percent } = nudgeVolume(from, step === 0 ? -1 : 1) ?? { percent: NaN };
      expect(Math.round((percent * 16) / 100)).toBe(step);
      expect(Math.floor((percent * 16) / 100)).toBe(step);
    }
  });

  it("stops at zero and at the player's limit", () => {
    expect(nudgeVolume(at(0), -1)).toBeUndefined();
    expect(nudgeVolume(at(11), 1)).toBeUndefined();
    expect(nudgeVolume({ ...at(12), volumeMax: 8 }, 1)).toBeUndefined();
  });

  it('does nothing until the player has said where it is', () => {
    expect(nudgeVolume(live(), 1)).toBeUndefined();
  });
});

describe('playPause', () => {
  const playing = { ...applyEvents(live(), PLAYING, T) };

  it('pauses what is playing and resumes what is paused', () => {
    expect(playPause(playing)).toBe('pause');
    expect(playPause({ ...playing, playback: 'paused' })).toBe('resume');
  });

  it('does nothing with no card or a stopped one', () => {
    expect(playPause(applyEvents(live(), EVENTS, T))).toBeUndefined();
    expect(playPause({ ...playing, playback: 'stopped' })).toBeUndefined();
  });
});

describe('endOfChapterSeconds', () => {
  // As Green Yoto sent it on 2026-12-07, when the Yoto app set "end of chapter" to 1032 s
  const playing = applyEvents(live(), { ...PLAYING, position: 15, trackLength: 1047, chapterKey: '00', trackKey: '01' }, T);

  it('is the rest of the track when the chapter has one track', () => {
    expect(endOfChapterSeconds(playing, T)).toBe(1032);
    expect(endOfChapterSeconds(playing, T + 10_000)).toBe(1022);
  });

  it("adds the chapter's later tracks when the card says what they are", () => {
    const chapters = [{ key: '00', title: 'One', tracks: [{ key: '01', duration: 1047 }, { key: '02', duration: 300 }] }];
    expect(endOfChapterSeconds({ ...playing, chapters }, T)).toBe(1332);
  });

  it('is unknown until the player has said where it is', () => {
    expect(endOfChapterSeconds(live(), T)).toBeUndefined();
  });
});
