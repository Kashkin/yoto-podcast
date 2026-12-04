import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPkce, buildAuthUrl, waitForCode, exchangeCode, getValidTokens } from '../src/commands/auth.js';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

describe('createPkce', () => {
  it('makes a challenge that is the base64url SHA-256 of the verifier', () => {
    const { verifier, challenge } = createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('makes a new verifier each time', () => {
    expect(createPkce().verifier).not.toBe(createPkce().verifier);
  });
});

describe('buildAuthUrl', () => {
  it('asks Yoto for a code with PKCE, our scopes and the loopback callback', () => {
    const url = new URL(buildAuthUrl('client', 'the-challenge', 'the-state'));
    expect(url.origin + url.pathname).toBe('https://login.yotoplay.com/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      audience: 'https://api.yotoplay.com',
      scope:
        'user:content:manage user:content:view user:icons:manage family:library:manage family:library:view family:devices:control family:devices:manage family:devices:view family:view offline_access',
      response_type: 'code',
      client_id: 'client',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      redirect_uri: 'http://127.0.0.1:8787/callback',
      state: 'the-state',
    });
  });
});

describe('waitForCode', () => {
  const port = 18787;
  const callback = (query: string) => fetch(`http://127.0.0.1:${port}/callback?${query}`);

  it('returns the code Yoto sends back', async () => {
    const code = waitForCode('s1', port);
    const res = await callback('code=abc&state=s1');
    expect(res.status).toBe(200);
    expect(await code).toBe('abc');
  });

  it('turns away a callback from an old link and keeps waiting for the right one', async () => {
    const code = waitForCode('s1', port);
    expect((await callback('code=old&state=other')).status).toBe(400);
    await callback('code=abc&state=s1');
    expect(await code).toBe('abc');
  });

  it('gives up and frees the port when nobody signs in', async () => {
    await expect(waitForCode('s1', port, 50)).rejects.toThrow(/timed out/);
    const code = waitForCode('s2', port);
    await callback('code=abc&state=s2');
    expect(await code).toBe('abc');
  });

  it('says another auth is running when the port is taken', async () => {
    const first = waitForCode('s1', port);
    await expect(waitForCode('s2', port)).rejects.toThrow(/Port 18787 is in use/);
    await callback('code=abc&state=s1');
    await first;
  });

  it('rejects when Yoto sends an error', async () => {
    const code = waitForCode('s1', port);
    const failed = expect(code).rejects.toThrow(/access_denied — User said no/);
    await callback('error=access_denied&error_description=User%20said%20no&state=s1');
    await failed;
  });
});

describe('exchangeCode', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('swaps the code and verifier for tokens', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }), { status: 200 })
    );
    const before = Date.now();
    const tokens = await exchangeCode('the-code', 'the-verifier', 'client');
    expect(tokens.accessToken).toBe('a');
    expect(tokens.refreshToken).toBe('r');
    expect(tokens.expiresAt).toBeGreaterThanOrEqual(before + 3600_000);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://login.yotoplay.com/oauth/token');
    expect(Object.fromEntries(new URLSearchParams(init!.body as string))).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client',
      code_verifier: 'the-verifier',
      code: 'the-code',
      redirect_uri: 'http://127.0.0.1:8787/callback',
    });
  });

  it('throws with the response body when the exchange fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{"error":"invalid_grant"}', { status: 403 }));
    await expect(exchangeCode('c', 'v', 'client')).rejects.toThrow(/Token exchange failed: 403 — {"error":"invalid_grant"}/);
  });
});

describe('getValidTokens', () => {
  const dir = join(import.meta.dirname, '.test-auth');
  const configPath = join(dir, 'config.json');
  const tokensPath = join(dir, 'tokens.json');
  const write = (expiresAt: number) =>
    writeFileSync(tokensPath, JSON.stringify({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt }));

  beforeEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(configPath, JSON.stringify({ yoto: { clientId: 'client' }, podcasts: [] }));
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('returns null when there are no stored tokens', async () => {
    expect(await getValidTokens(configPath, tokensPath)).toBeNull();
  });

  it('returns stored tokens that are still valid without refreshing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    write(Date.now() + 3600_000);
    expect((await getValidTokens(configPath, tokensPath))?.accessToken).toBe('old-access');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refreshes and saves tokens that expire within a minute', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }), { status: 200 })
    );
    write(Date.now() + 30_000);
    expect((await getValidTokens(configPath, tokensPath))?.accessToken).toBe('new-access');
    expect(JSON.parse(readFileSync(tokensPath, 'utf8')).refreshToken).toBe('new-refresh');
  });

  it('keeps the old refresh token when the refresh response has none', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 })
    );
    write(Date.now() + 30_000);
    await getValidTokens(configPath, tokensPath);
    expect(JSON.parse(readFileSync(tokensPath, 'utf8')).refreshToken).toBe('old-refresh');
  });

  it('refreshes once when two runs find an expiring token at the same time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return new Response(JSON.stringify({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }), { status: 200 });
    });
    write(Date.now() + 30_000);
    const [a, b] = await Promise.all([getValidTokens(configPath, tokensPath), getValidTokens(configPath, tokensPath)]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(a?.accessToken).toBe('new-access');
    expect(b?.accessToken).toBe('new-access');
  });

  it('takes over a lock left behind by a run that crashed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 })
    );
    mkdirSync(`${tokensPath}.lock`);
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(`${tokensPath}.lock`, old, old);
    write(Date.now() + 30_000);
    expect((await getValidTokens(configPath, tokensPath))?.accessToken).toBe('new-access');
  });

  it('throws when the refresh fails', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('denied', { status: 403 }));
    write(Date.now() - 1);
    await expect(getValidTokens(configPath, tokensPath)).rejects.toThrow(/Token refresh failed: 403/);
  });
});
