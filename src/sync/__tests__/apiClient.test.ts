import { describe, expect, it, vi } from 'vitest';
import { API } from '@/api/routes';
import { installShare, offensePlay, playsShare } from '@/features/share/__tests__/fixtures';
import {
  ApiHttpError,
  ApiParseError,
  OfflineError,
  createApiClient,
  createPublicShareClient,
} from '../apiClient';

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

describe('createApiClient: teams and invites (FR-TEAM-01, FR-TEAM-02)', () => {
  const calls = (f: ReturnType<typeof vi.fn>) =>
    f.mock.calls.map(([url, init]) => {
      const i = init as RequestInit | undefined;
      return {
        route: `${i?.method} ${String(url)}`,
        type: new Headers(i?.headers).get('content-type'),
        body: i?.body,
      };
    });

  it('fills route params and sends a JSON body with every non-GET call (CSRF guard)', async () => {
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) => new Response(null, { status: 204 }));
    const api = createApiClient(f as unknown as typeof fetch);
    await api.renameTeam('t 1', 'Ravens');
    await api.deleteTeam('t1');
    await api.removeMember('t1', 'u/2');
    await api.leave('t1');
    await api.revokeInvite('t1', 'i1');
    f.mockResolvedValueOnce(json({ id: 't1', kind: 'team', name: 'R', role: 'member', ownerId: 'o' }));
    expect(await api.acceptInvite('tok')).toMatchObject({ id: 't1', role: 'member' });
    expect(calls(f)).toEqual([
      { route: 'PATCH /api/teams/t%201', type: 'application/json', body: '{"name":"Ravens"}' },
      { route: 'DELETE /api/teams/t1', type: 'application/json', body: '{}' },
      { route: 'DELETE /api/teams/t1/members/u%2F2', type: 'application/json', body: '{}' },
      { route: 'POST /api/teams/t1/leave', type: 'application/json', body: '{}' },
      { route: 'DELETE /api/teams/t1/invites/i1', type: 'application/json', body: '{}' },
      { route: 'POST /api/invites/tok/accept', type: 'application/json', body: '{}' },
    ]);
  });

  it('GET calls carry no body; responses are parsed with the contract schemas', async () => {
    const member = { userId: 'u', name: 'N', role: 'owner', joinedAt: '2026-12-01' };
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/members')) return json([member]);
      if (url.endsWith('/invites')) return json([{ id: 'i', expiresAt: 'x', uses: 2, url: '' }]);
      return json({ teamName: 'R', spaceId: 's', alreadyMember: false });
    });
    const api = createApiClient(f as unknown as typeof fetch);
    expect(await api.members('t1')).toEqual([member]);
    // the server lists url '' : the client drops it, so the UI cannot show or copy it
    expect(await api.listInvites('t1')).toEqual([{ id: 'i', expiresAt: 'x', uses: 2 }]);
    expect(await api.previewInvite('tok')).toEqual({ teamName: 'R', spaceId: 's', alreadyMember: false });
    for (const c of calls(f)) {
      expect(c.route.startsWith('GET ')).toBe(true);
      expect(c.body).toBeUndefined();
    }
  });

  it('createTeam posts the name and returns the new space; a malformed body is ApiParseError', async () => {
    const space = { id: 't1', kind: 'team', name: 'Ravens', role: 'owner', ownerId: 'u' };
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) => json(space, 201));
    const api = createApiClient(f as unknown as typeof fetch);
    expect(await api.createTeam('Ravens')).toEqual(space);
    expect(calls(f)[0]).toEqual({
      route: API.createTeam,
      type: 'application/json',
      body: '{"name":"Ravens"}',
    });
    const bad = createApiClient(async () => json({ id: 1 }, 201));
    await expect(bad.createTeam('x')).rejects.toBeInstanceOf(ApiParseError);
    await expect(bad.createInvite('t1')).rejects.toBeInstanceOf(ApiParseError);
    await expect(bad.acceptInvite('tok')).rejects.toBeInstanceOf(ApiParseError);
  });

  it('shares (FR-SHR-01): create posts JSON, list is a GET, revoke is a DELETE with a JSON body', async () => {
    const share = {
      id: 's1',
      spaceId: 'sp',
      title: 'T',
      kind: 'plays',
      recordIds: ['p1'],
      createdBy: 'u1',
      createdAt: '2026-12-11T00:00:00.000Z',
      url: 'https://x.test/s/s1',
    };
    const f = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return init?.method === 'POST' ? json(share, 201) : json([share]);
    });
    const api = createApiClient(f as unknown as typeof fetch);
    const body = { spaceId: 'sp', kind: 'plays' as const, recordIds: ['p1'], title: 'T' };
    expect(await api.createShare(body)).toEqual(share);
    expect(await api.myShares()).toEqual([share]);
    await api.revokeShare('s/1');
    expect(calls(f)).toEqual([
      { route: 'POST /api/shares', type: 'application/json', body: JSON.stringify(body) },
      { route: 'GET /api/shares', type: null, body: undefined },
      { route: 'DELETE /api/shares/s%2F1', type: 'application/json', body: '{}' },
    ]);
    const bad = createApiClient(async () => json([{ id: 1 }]));
    await expect(bad.myShares()).rejects.toBeInstanceOf(ApiParseError);
    await expect(bad.createShare(body)).rejects.toBeInstanceOf(ApiParseError);
  });

  it('a 410 is ApiHttpError gone; offline is OfflineError', async () => {
    const gone = createApiClient(async () => json({ error: 'gone' }, 410));
    await expect(gone.acceptInvite('tok')).rejects.toMatchObject({ status: 410, code: 'gone' });
    const off = createApiClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(off.previewInvite('tok')).rejects.toBeInstanceOf(OfflineError);
  });
});

describe('createPublicShareClient (FR-SHR-02, FR-SHR-04)', () => {
  it('GETs /api/shares/:id with no body and no cookies, and returns the parsed share', async () => {
    const body = playsShare([offensePlay('Mesh', 'Read the flat')]);
    const f = vi.fn(async (..._a: Parameters<typeof fetch>) => json(body));
    const share = await createPublicShareClient(f as unknown as typeof fetch).publicShare('a b');
    const [url, init] = f.mock.calls[0]!;
    expect(`${init?.method} ${url}`).toBe(API.publicShare.replace(':id', 'a%20b'));
    expect(init?.body).toBeUndefined();
    expect(init?.credentials).toBe('omit');
    expect(share.title).toBe('Red zone');
    expect(share.plays.map((p) => [p.name, p.notes])).toEqual([['Mesh', 'Read the flat']]);
    expect(share.field.fields['5v5'].width).toBeGreaterThan(0);
  });

  it('parses an install share; matchups come back with no overrides and no lineup ids', async () => {
    const { body } = installShare();
    const matchups = (body.matchups as Record<string, unknown>[]).map((m) => ({
      ...m,
      offenseLineupId: 'L1',
      overrides: [{ side: 'offense', label: 'QB', preset: 'good' }],
    }));
    const share = await createPublicShareClient(async () => json({ ...body, matchups })).publicShare('s');
    expect(share.install?.items).toHaveLength(2);
    expect(share.matchups).toHaveLength(2);
    for (const m of share.matchups) {
      expect(m.overrides).toEqual([]);
      expect('offenseLineupId' in m).toBe(false);
    }
  });

  it('drops keys a record schema does not know (allow-list on the client too)', async () => {
    const play = { ...offensePlay('Mesh'), stats: { speed: 1 }, athleteName: 'Nam' };
    const share = await createPublicShareClient(async () => json(playsShare([play as never]))).publicShare(
      's',
    );
    expect(JSON.stringify(share)).not.toContain('Nam');
    expect('stats' in share.plays[0]!).toBe(false);
  });

  it('a malformed payload is ApiParseError (never rendered)', async () => {
    const bad: unknown[] = [
      { ...playsShare([]), plays: [{ id: 'x', name: 'Evil' }] },
      { ...installShare().body, install: { id: 'i' } },
      { ...playsShare([]), field: { fields: {}, defaultFormat: '5v5' } },
      { ...playsShare([]), kind: 'nope' },
    ];
    // over the 500-record cap (FR-SHR-01): plays, matchups or install items
    const play = offensePlay('Mesh');
    const { body: inst } = installShare();
    const install = inst.install as { items: { id: string; matchupId: string; order: number }[] };
    const m0 = (inst.matchups as Record<string, unknown>[])[0]!;
    bad.push(
      playsShare(Array.from({ length: 501 }, (_, i) => ({ ...play, id: `p${i}` }))),
      { ...inst, matchups: Array.from({ length: 501 }, (_, i) => ({ ...m0, id: `m${i}` })) },
      {
        ...inst,
        install: {
          ...install,
          items: Array.from({ length: 501 }, (_, i) => ({ id: `i${i}`, matchupId: String(m0.id), order: i })),
        },
      },
    );
    // exactly at the cap is fine
    await expect(
      createPublicShareClient(async () =>
        json(playsShare(Array.from({ length: 500 }, (_, i) => ({ ...play, id: `p${i}` })))),
      ).publicShare('s'),
    ).resolves.toMatchObject({ kind: 'plays' });
    for (const body of bad) {
      await expect(createPublicShareClient(async () => json(body)).publicShare('s')).rejects.toBeInstanceOf(
        ApiParseError,
      );
    }
  });

  it('404 is ApiHttpError not-found; a rejected fetch is OfflineError', async () => {
    const gone = createPublicShareClient(async () => json({ error: 'not-found' }, 404));
    await expect(gone.publicShare('s')).rejects.toMatchObject({ status: 404, code: 'not-found' });
    const off = createPublicShareClient(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(off.publicShare('s')).rejects.toBeInstanceOf(OfflineError);
  });
});
