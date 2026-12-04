import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { StoredTokens } from '../types.js';
import { loadConfig, loadTokens, saveTokens } from '../config.js';

const AUTH_DOMAIN = 'https://login.yotoplay.com';
const AUDIENCE = 'https://api.yotoplay.com';
// The API checks each scope by name, so the ones a manage scope includes are requested too
const SCOPE =
  'user:content:manage user:content:view user:icons:manage family:library:manage family:library:view family:devices:control family:devices:manage family:devices:view family:view offline_access';
const CALLBACK_PORT = 8787;
// Must match a callback URL registered for the app in Yoto's developer dashboard
const REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}/callback`;

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function buildAuthUrl(clientId: string, challenge: string, state: string): string {
  const url = new URL(`${AUTH_DOMAIN}/authorize`);
  url.search = new URLSearchParams({
    audience: AUDIENCE,
    scope: SCOPE,
    response_type: 'code',
    client_id: clientId,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    redirect_uri: REDIRECT_URI,
    state,
  }).toString();
  return url.toString();
}

// Serves the loopback callback until Yoto redirects back for this state, or gives up after timeoutMs.
export function waitForCode(state: string, port = CALLBACK_PORT, timeoutMs = 5 * 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const reply = (status: number, message: string) =>
        res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close' }).end(message);
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404, { Connection: 'close' }).end();
        return;
      }
      const params = url.searchParams;
      // A redirect from an older sign-in link: turn it away and keep waiting for this one
      if (params.get('state') !== state) {
        reply(400, 'This sign-in link is out of date. Use the newest link yoto auth printed.');
        return;
      }
      clearTimeout(timer);
      server.close();
      const error = params.get('error');
      const code = params.get('code');
      if (error || !code) {
        const description = params.get('error_description');
        reply(400, 'Sign-in failed. Check your terminal.');
        reject(new Error(`Auth failed: ${error ?? 'no code'}${description ? ` — ${description}` : ''}`));
      } else {
        reply(200, 'Signed in to Yoto. You can close this tab.');
        resolve(code);
      }
    });
    const timer = setTimeout(() => {
      server.close();
      server.closeAllConnections();
      reject(new Error('Sign-in timed out. Run yoto auth again.'));
    }, timeoutMs);
    server.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(err.code === 'EADDRINUSE' ? new Error(`Port ${port} is in use. Is another yoto auth still running?`) : err);
    });
    server.listen(port, '127.0.0.1');
  });
}

export async function exchangeCode(code: string, verifier: string, clientId: string): Promise<StoredTokens> {
  const res = await fetch(`${AUTH_DOMAIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code_verifier: verifier,
      code,
      redirect_uri: REDIRECT_URI,
    }).toString(),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token exchange failed: ${res.status} — ${body}`);
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

export async function refreshAccessToken(
  refreshToken: string,
  clientId: string
): Promise<StoredTokens> {
  const res = await fetch(`${AUTH_DOMAIN}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token refresh failed: ${res.status} — ${body}`);
  }
  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  return {
    accessToken: data.access_token,
    // Only sent when the server rotates refresh tokens; otherwise the old one stays valid
    refreshToken: data.refresh_token ?? refreshToken,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

// Holds a lock directory beside path while fn runs, so separate runs take turns.
async function withLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const held = statSync(lock, { throwIfNoEntry: false });
      if (!held) continue; // released since mkdir failed
      // A lock this old was left by a run that crashed mid-refresh
      if (Date.now() - held.mtimeMs > 60_000) {
        rmSync(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() - started > 30_000) throw new Error(`Timed out waiting for ${lock}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

const isFresh = (tokens: StoredTokens) => tokens.expiresAt >= Date.now() + 60000;

// Stored tokens, refreshed and saved if they expire within a minute.
// Null when there are none; throws if the refresh fails.
export async function getValidTokens(configPath: string, tokensPath: string): Promise<StoredTokens | null> {
  const tokens = loadTokens(tokensPath);
  if (!tokens || isFresh(tokens)) return tokens;
  // Yoto rotates refresh tokens, so only one run may refresh at a time
  return withLock(tokensPath, async () => {
    // Another run may have refreshed while this one waited for the lock
    const current = loadTokens(tokensPath);
    if (!current || isFresh(current)) return current;
    console.error('Refreshing Yoto token...');
    const refreshed = await refreshAccessToken(current.refreshToken, loadConfig(configPath).yoto.clientId);
    saveTokens(refreshed, tokensPath);
    return refreshed;
  });
}

export async function runAuth(
  configPath: string,
  tokensPath: string
): Promise<void> {
  const config = loadConfig(configPath);
  const { clientId } = config.yoto;

  const { verifier, challenge } = createPkce();
  const state = randomBytes(16).toString('base64url');
  const code = waitForCode(state);
  const authUrl = buildAuthUrl(clientId, challenge, state);

  console.log('Sign in to Yoto in your browser. If it does not open, go to:');
  console.log(`\n${authUrl}\n`);
  execFile('open', [authUrl], () => {});
  console.log('Waiting for sign-in...');

  const tokens = await exchangeCode(await code, verifier, clientId);
  saveTokens(tokens, tokensPath);
  console.log('Authenticated successfully. Tokens saved.');
}
