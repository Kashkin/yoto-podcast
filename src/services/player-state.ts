// What the watch view knows about one Yoto player, and how each MQTT report changes it.

export type Playback = 'playing' | 'paused' | 'stopped';

/** A chapter as the card lists it; only MYO cards give us these. */
export interface ChapterInfo {
  key: string;
  title: string;
  /** Seconds. */
  duration?: number;
  tracks: { key: string; duration?: number }[];
}

export interface PlayerState {
  id: string;
  name: string;
  online: boolean;
  /** connecting: online but no report yet. live: reports arriving. */
  link: 'connecting' | 'live' | 'offline';
  /** Epoch ms of the last report, or of the REST snapshot for an offline player. */
  lastSeen?: number;
  battery?: number;
  charging?: boolean;
  /** From the player's own report; the REST snapshot's is unreliable. */
  mode?: 'day' | 'night';
  /** Steps on the player's 0–16 scale, from events. */
  volume?: number;
  volumeMax?: number;
  /** 0–100, from status; shown only until events give the steps. */
  volumePercent?: number;
  cardId?: string;
  cardTitle?: string;
  chapters?: ChapterInfo[];
  chapterKey?: string;
  trackKey?: string;
  chapterTitle?: string;
  trackTitle?: string;
  /** Seconds into the track when positionAt (epoch ms) was received. */
  position?: number;
  positionAt?: number;
  trackLength?: number;
  playback?: Playback;
  sleepSeconds?: number;
  downloading?: boolean;
  bytesPerSecond?: number;
}

export interface DeviceSummary {
  deviceId: string;
  name: string;
  online: boolean;
}

/** The `status` block inside GET /device-v2/{id}/config. Refreshed only every few minutes. */
export interface ConfigSnapshot {
  updatedAt?: string;
  batteryLevel?: number;
  charging?: number;
  [key: string]: unknown;
}

const flag = (v: unknown) => (v === undefined || v === null ? undefined : Boolean(v));
const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

export function fromDevice(device: DeviceSummary, snapshot?: ConfigSnapshot): PlayerState {
  const state: PlayerState = {
    id: device.deviceId,
    name: device.name,
    online: device.online,
    link: device.online ? 'connecting' : 'offline',
  };
  // Live reports replace the snapshot quickly, so only an offline player shows it
  if (device.online || !snapshot) return state;
  const seen = snapshot.updatedAt ? Date.parse(snapshot.updatedAt) : NaN;
  return {
    ...state,
    ...defined({
      lastSeen: Number.isNaN(seen) ? undefined : seen,
      battery: snapshot.batteryLevel,
      charging: flag(snapshot.charging),
    }),
  };
}

export function applyStatus(state: PlayerState, msg: { status?: Record<string, unknown> }, now: number): PlayerState {
  const s = msg.status ?? {};
  return {
    ...state,
    link: 'live',
    lastSeen: now,
    ...defined({
      battery: s.batteryLevel as number | undefined,
      charging: flag(s.charging),
      volumePercent: s.userVolume as number | undefined,
      // -1 means the player doesn't know yet
      mode: s.day === 1 ? 'day' : s.day === 0 ? 'night' : undefined,
    }),
  };
}

export function applyEvents(state: PlayerState, e: Record<string, unknown>, now: number): PlayerState {
  let next: PlayerState = { ...state, link: 'live', lastSeen: now };

  if (e.cardId === 'none') {
    next = { ...next, cardId: undefined, cardTitle: undefined, chapters: undefined, chapterKey: undefined, trackKey: undefined,
      chapterTitle: undefined, trackTitle: undefined, position: undefined, positionAt: undefined, trackLength: undefined };
  } else if (typeof e.cardId === 'string' && e.cardId !== state.cardId) {
    next = { ...next, cardId: e.cardId, cardTitle: undefined, chapters: undefined, chapterKey: undefined, trackKey: undefined,
      chapterTitle: undefined, trackTitle: undefined };
  }

  next = {
    ...next,
    ...defined({
      chapterKey: e.chapterKey as string | undefined,
      trackKey: e.trackKey as string | undefined,
      chapterTitle: e.chapterTitle as string | undefined,
      trackTitle: e.trackTitle as string | undefined,
      trackLength: e.trackLength as number | undefined,
      playback: e.playbackStatus as Playback | undefined,
      volume: e.volume as number | undefined,
      volumeMax: e.volumeMax as number | undefined,
    }),
  };
  // Re-anchor the clock whenever a position or a play/pause arrives, so positionNow counts from here
  if (typeof e.position === 'number') next = { ...next, position: e.position, positionAt: now };
  else if (e.playbackStatus !== undefined && state.position !== undefined) {
    next = { ...next, position: positionNow(state, now), positionAt: now };
  }

  if (e.sleepTimerActive === false) next = { ...next, sleepSeconds: undefined };
  else if (typeof e.sleepTimerSeconds === 'number') next = { ...next, sleepSeconds: e.sleepTimerSeconds };
  return next;
}

/** The undocumented device/{id}/status topic: the only live source of download state. */
export function applyLegacyStatus(state: PlayerState, msg: { status?: Record<string, unknown> }): PlayerState {
  const s = msg.status ?? {};
  return {
    ...state,
    ...defined({
      downloading: flag(s.bgDownload),
      bytesPerSecond: s.bytesPS as number | undefined,
    }),
  };
}

export function goOffline(state: PlayerState, now: number): PlayerState {
  return { ...state, online: false, link: 'offline', lastSeen: now, mode: undefined, playback: undefined, downloading: undefined, bytesPerSecond: undefined };
}

/** Seconds into the track at `now`, moving on between events while playing. */
export function positionNow(state: PlayerState, now: number): number | undefined {
  if (state.position === undefined) return undefined;
  if (state.playback !== 'playing' || state.positionAt === undefined) return state.position;
  const moved = state.position + Math.floor((now - state.positionAt) / 1000);
  return state.trackLength === undefined ? moved : Math.min(moved, state.trackLength);
}

/**
 * One step up or down the player's 0–16 volume scale, within its current limit.
 * volume/set takes 0–100; rounding up lands on the step whether the player rounds or floors it.
 */
export function nudgeVolume(state: PlayerState, delta: 1 | -1): { step: number; percent: number } | undefined {
  if (state.volume === undefined || state.volumeMax === undefined) return undefined;
  // Above a lowered limit (night mode), up does nothing rather than pull the volume down
  if (delta > 0 && state.volume >= state.volumeMax) return undefined;
  const step = Math.min(state.volumeMax, Math.max(0, state.volume + delta));
  if (step === state.volume) return undefined;
  return { step, percent: Math.ceil((step * 100) / 16) };
}

/** What the play/pause key should send, if anything. */
export function playPause(state: PlayerState): 'pause' | 'resume' | undefined {
  if (!state.cardId) return undefined;
  if (state.playback === 'playing') return 'pause';
  if (state.playback === 'paused') return 'resume';
  return undefined;
}

/**
 * Seconds until the current chapter ends: the rest of this track, plus the chapter's later tracks
 * when the card's chapter list is known. The Yoto app sets "end of chapter" the same way.
 */
export function endOfChapterSeconds(state: PlayerState, now: number): number | undefined {
  const at = positionNow(state, now);
  if (at === undefined || state.trackLength === undefined) return undefined;
  let left = Math.max(0, state.trackLength - at);
  const tracks = state.chapters?.find((c) => c.key === state.chapterKey)?.tracks ?? [];
  const i = tracks.findIndex((t) => t.key === state.trackKey);
  if (i !== -1) for (const t of tracks.slice(i + 1)) left += t.duration ?? 0;
  return left;
}
