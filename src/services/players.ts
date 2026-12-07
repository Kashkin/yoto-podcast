// Yoto players over REST (list, last-known snapshot) and MQTT (live reports).
import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';
import type { ConfigSnapshot, DeviceSummary } from './player-state.js';

const API = 'https://api.yotoplay.com';
const BROKER = 'wss://aqrphjqbp3u2z-ats.iot.eu-west-2.amazonaws.com/mqtt';
/** Asking for reports this often also keeps Yoto from closing the connection, which it does after ~5 idle minutes. */
const REPORT_EVERY_MS = 60_000;

async function getJson(path: string, token: string): Promise<unknown> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

export async function listPlayers(token: string): Promise<DeviceSummary[]> {
  const { devices } = (await getJson('/device-v2/devices/mine', token)) as { devices: DeviceSummary[] };
  return devices;
}

/** The player's last report as Yoto's servers hold it. Can lag the player by minutes. */
export async function getSnapshot(token: string, deviceId: string): Promise<ConfigSnapshot | undefined> {
  const body = (await getJson(`/device-v2/${deviceId}/config`, token)) as { device?: { status?: ConfigSnapshot } };
  return body.device?.status;
}

export interface PlayerHandlers {
  status(msg: { status?: Record<string, unknown> }): void;
  events(msg: Record<string, unknown>): void;
  legacyStatus(msg: { status?: Record<string, unknown> }): void;
}

export interface PlayerLink {
  /** 0–100. Each command returns false, and sends nothing, while the connection is down. */
  setVolume(percent: number): boolean;
  card(command: 'pause' | 'resume' | 'stop'): boolean;
  /** 0 turns the sleep timer off. */
  setSleepTimer(seconds: number): boolean;
  /** Plays the card from the start of this chapter and track. */
  playChapter(cardId: string, chapterKey: string, trackKey: string): boolean;
  close(): void;
}

/**
 * Listens to one player and asks it for status and events reports now and every minute.
 * Only the commands on PlayerLink change what the player is doing.
 */
export function connectPlayer(deviceId: string, token: () => string, on: PlayerHandlers): PlayerLink {
  const topic = (t: string) => `device/${deviceId}/${t}`;
  const client = mqtt.connect(BROKER, {
    keepalive: 300,
    username: `${deviceId}?x-amz-customauthorizer-name=PublicJWTAuthorizer`,
    password: token(),
    // Yoto requires the DASH<deviceId> prefix; the suffix must be letters and digits, and unique,
    // or this connection and the Yoto app's would keep kicking each other off
    clientId: `DASH${deviceId}${randomBytes(6).toString('hex')}`,
    ALPNProtocols: ['x-amzn-mqtt-ca'],
    reconnectPeriod: 5000,
    // A refused reconnect is usually an expired token; the next try picks up a fresh one
    reconnectOnConnackError: true,
    transformWsUrl: (url, options) => {
      options.password = token();
      return url;
    },
  });

  const requestReports = () => {
    client.publish(topic('command/status/request'), '');
    client.publish(topic('command/events/request'), '{}');
  };
  const timer = setInterval(requestReports, REPORT_EVERY_MS);

  client.on('connect', () => {
    client.subscribe([topic('data/status'), topic('data/events'), topic('status')], (err) => {
      if (!err) requestReports();
    });
  });
  client.on('message', (t, payload) => {
    let msg: unknown;
    try {
      msg = JSON.parse(payload.toString());
    } catch {
      return; // not a report
    }
    if (t === topic('data/status')) on.status(msg as { status?: Record<string, unknown> });
    else if (t === topic('data/events')) on.events(msg as Record<string, unknown>);
    else if (t === topic('status')) on.legacyStatus(msg as { status?: Record<string, unknown> });
  });
  // Without a listener MQTT.js still reconnects; the view shows the player as stale instead of crashing
  client.on('error', () => {});

  // Not queued while offline, so a press can't land minutes later
  const command = (t: string, payload: string) => {
    if (!client.connected) return false;
    client.publish(topic(`command/${t}`), payload);
    client.publish(topic('command/events/request'), '{}');
    return true;
  };

  return {
    setVolume: (percent) => command('volume/set', JSON.stringify({ volume: percent })),
    card: (c) => command(`card/${c}`, ''),
    setSleepTimer: (seconds) => command('sleep-timer/set', JSON.stringify({ seconds: Math.round(seconds) })),
    playChapter: (cardId, chapterKey, trackKey) =>
      command('card/start', JSON.stringify({ uri: `https://yoto.io/${cardId}`, chapterKey, trackKey, secondsIn: 0 })),
    close() {
      clearInterval(timer);
      client.end(true);
    },
  };
}
