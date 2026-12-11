import { describe, expect, it, vi } from 'vitest';
import { API } from '@/api/routes';
import { ApiHttpError, OfflineError, createApiClient } from '../apiClient';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('createApiClient', () => {
  it('maps a rejected fetch to OfflineError', async () => {
    const api = createApiClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.me()).rejects.toBeInstanceOf(OfflineError);
    await expect(api.push({ schemaVersion: 1, changes: [] })).rejects.toBeInstanceOf(OfflineError);
  });

  it('me() returns null on 401 and the body on 200', async () => {
    expect(await createApiClient(async () => json({ error: 'unauthorized' }, 401)).me()).toBeNull();
    const me = { user: { id: 'u', name: 'n', email: 'e' }, spaces: [] };
    expect(await createApiClient(async () => json(me)).me()).toEqual(me);
  });

  it('parses the error code from the body', async () => {
    const api = createApiClient(async () => json({ error: 'update-required', message: 'm' }, 426));
    await expect(api.pull({ schemaVersion: 1, cursors: {} })).rejects.toMatchObject({
      name: 'ApiHttpError',
      status: 426,
      code: 'update-required',
    });
  });

  it('falls back to a status-derived code when the body is unknown or missing', async () => {
    const bad = createApiClient(async () => new Response('nope', { status: 413 }));
    await expect(bad.push({ schemaVersion: 1, changes: [] })).rejects.toMatchObject({
      status: 413,
      code: 'too-large',
    });
    const odd = createApiClient(async () => json({ error: 'weird' }, 403));
    const e = await odd.pull({ schemaVersion: 1, cursors: {} }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiHttpError);
    expect(e).toMatchObject({ status: 403, code: 'forbidden' });
  });

  it('sends credentials include, JSON, and URLs/methods from API', async () => {
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) => json({ accepted: [], rejected: [] }));
    const api = createApiClient(f as unknown as typeof fetch);
    await api.push({ schemaVersion: 1, changes: [] });
    const [url, init] = f.mock.calls[0]!;
    expect(`${init?.method} ${url}`).toBe(API.push);
    expect(init?.credentials).toBe('include');
    expect(init?.body).toBe(JSON.stringify({ schemaVersion: 1, changes: [] }));
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    f.mockResolvedValueOnce(json({ user: { id: 'u', name: 'n', email: 'e' }, spaces: [] }));
    await api.me();
    const [u2, i2] = f.mock.calls[1]!;
    expect(`${i2?.method} ${u2}`).toBe(API.me);
    expect(i2?.credentials).toBe('include');
  });

  it('a request that never resolves times out as OfflineError', async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn(() => new Promise<Response>(() => undefined));
      const api = createApiClient(f as unknown as typeof fetch);
      const p = api.pull({ cursors: {} } as never);
      const assertion = expect(p).rejects.toBeInstanceOf(OfflineError);
      await vi.advanceTimersByTimeAsync(30_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
