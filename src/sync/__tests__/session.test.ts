import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import type { RecordKind, SessionUser } from '@/api/contract';
import { getDb, resetDb } from '@/db/schema';
import { ApiHttpError, OfflineError, createApiClient, type ApiClient } from '../apiClient';
import { endSession, getSession, refreshSession } from '../session';
import { createFakeApi } from './fakeApi';

const signOutMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: signOutMock, signIn: { social: vi.fn() } }),
}));

const USER: SessionUser = { id: 'u1', name: 'Coach', email: 'c@x.io' };

function stub(me: ApiClient['me']): ApiClient {
  const never = (): never => {
    throw new Error('unused');
  };
  return { me, push: never, pull: never };
}

beforeEach(async () => {
  await resetDb();
});

describe('session', () => {
  it('T-ACC-10 401 → signed-out', async () => {
    const s = await refreshSession(stub(async () => null));
    expect(s).toEqual({ status: 'signed-out' });
    expect(getSession()).toEqual({ status: 'signed-out' });
  });

  it('T-ACC-11 me → signed-in and snapshot saved', async () => {
    const api = createFakeApi({ user: USER });
    const s = await refreshSession(api);
    expect(s.status).toBe('signed-in');
    if (s.status !== 'signed-in') return;
    expect(s.user).toEqual(USER);
    expect(s.offline).toBe(false);
    expect(s.spaces.length).toBeGreaterThan(0);
    const row = await getDb().syncMeta.get('session');
    expect(row?.value).toEqual({ user: s.user, spaces: s.spaces });
    expect(await getDb().spaces.count()).toBe(s.spaces.length);
  });

  it('upserts spaces rows and never deletes one the server stopped listing (the sync engine removes spaces)', async () => {
    const db = getDb();
    const gone = {
      id: 'old-team',
      kind: 'team' as const,
      name: 'Old',
      role: 'member' as const,
      ownerId: 'x',
    };
    await db.spaces.put(gone);
    await refreshSession(createFakeApi({ user: USER }));
    expect(await db.spaces.get('old-team')).toEqual(gone);
    expect(await db.spaces.get('sp-u1')).toBeDefined();
  });

  it('T-ACC-12 offline at start with a snapshot → signed-in offline, no data deleted', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    const db = getDb();
    await db.outbox.add({ id: 'p1', kind: 'play', spaceId: 'local', op: 'put', queuedAt: 1 } as never);
    const spacesBefore = await db.spaces.toArray();
    const outboxBefore = await db.outbox.count();

    const s = await refreshSession(
      stub(async () => {
        throw new OfflineError('offline');
      }),
    );
    expect(s.status).toBe('signed-in');
    if (s.status !== 'signed-in') return;
    expect(s.offline).toBe(true);
    expect(s.user).toEqual(USER);
    expect(await db.spaces.toArray()).toEqual(spacesBefore);
    expect(await db.outbox.count()).toBe(outboxBefore);
    expect((await db.syncMeta.get('session'))?.value).toBeDefined();
  });

  it('offline with no snapshot → signed-out', async () => {
    const s = await refreshSession(
      stub(async () => {
        throw new OfflineError('offline');
      }),
    );
    expect(s).toEqual({ status: 'signed-out' });
  });

  it('a 503 falls back to the snapshot as offline', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    const s = await refreshSession(
      stub(async () => {
        throw new ApiHttpError(503, 'bad-request');
      }),
    );
    expect(s).toMatchObject({ status: 'signed-in', offline: true, user: USER });
  });

  it('T-ACC-15 a 500 from /api/me (server or database down) keeps the snapshot: no sign-out', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    setActiveSpaceId('sp-u1');
    const down = createApiClient(
      async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }),
    );
    const s = await refreshSession(down);
    expect(s).toMatchObject({ status: 'signed-in', offline: true, user: USER });
    expect((await getDb().syncMeta.get('session'))?.value).toMatchObject({ user: USER });
    expect(getActiveSpaceId()).toBe('sp-u1');
  });

  it('a 503 with no snapshot → signed-out', async () => {
    const s = await refreshSession(
      stub(async () => {
        throw new ApiHttpError(503, 'bad-request');
      }),
    );
    expect(s).toEqual({ status: 'signed-out' });
  });

  it('a malformed 200 body falls back to the snapshot, other 4xx warns and keeps it', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    const html = createApiClient(async () => new Response('<html>portal</html>', { status: 200 }));
    expect(await refreshSession(html)).toMatchObject({ status: 'signed-in', offline: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = await refreshSession(
      stub(async () => {
        throw new ApiHttpError(403, 'forbidden');
      }),
    );
    expect(s).toMatchObject({ status: 'signed-in', offline: true });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('401 also resets the active space to local', async () => {
    setActiveSpaceId('sp-u1');
    await refreshSession(stub(async () => null));
    expect(getActiveSpaceId()).toBe('local');
  });

  it('T-ACC-17 401 forgets that this user migrated `local`, so the next sign-in offers the merge again', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    const db = getDb();
    await db.syncMeta.bulkPut([
      { key: 'migrated:u1', value: { at: 1, result: 'moved' } },
      { key: 'migrated:other', value: { at: 1, result: 'moved' } },
    ]);
    await refreshSession(stub(async () => null));
    expect(await db.syncMeta.get('migrated:u1')).toBeUndefined();
    expect(await db.syncMeta.get('migrated:other')).toBeDefined();
    expect(await db.syncMeta.get('session')).toBeUndefined();
  });

  it('a refresh in flight when endSession runs cannot undo it', async () => {
    const api = createFakeApi({ user: USER });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow = stub(async () => {
      await gate;
      return api.me();
    });
    const pending = refreshSession(slow);
    await endSession();
    release();
    await pending;
    expect(getSession()).toEqual({ status: 'signed-out' });
    expect(await getDb().syncMeta.get('session')).toBeUndefined();
    expect(await getDb().spaces.count()).toBe(0);
  });

  it('endSession clears state and snapshot, sets space local, survives a failing server call', async () => {
    await refreshSession(createFakeApi({ user: USER }));
    setActiveSpaceId('sp-u1');
    signOutMock.mockRejectedValueOnce(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await endSession();
    warn.mockRestore();
    expect(signOutMock).toHaveBeenCalled();
    expect(getSession()).toEqual({ status: 'signed-out' });
    expect(await getDb().syncMeta.get('session')).toBeUndefined();
    expect(getActiveSpaceId()).toBe('local');
  });
});

describe('fake api', () => {
  function put(id: string, baseVersion: number | null, data: unknown = { name: 'x' }) {
    return {
      schemaVersion: 1,
      changes: [{ id, kind: 'play' as const, spaceId: 'sp-u1', op: 'put' as const, baseVersion, data }],
    };
  }

  it('T-ACC-14 fake API rejects a stale baseVersion', async () => {
    const api = createFakeApi({ user: USER });
    const first = await api.push(put('p1', null));
    expect(first.accepted).toHaveLength(1);
    const v = first.accepted[0]!.version;
    const second = await api.push(put('p1', v));
    expect(second.accepted[0]!.version).toBeGreaterThan(v);
    const stale = await api.push(put('p1', v));
    expect(stale.accepted).toHaveLength(0);
    expect(stale.rejected[0]).toMatchObject({ id: 'p1', reason: 'stale' });
    expect(stale.rejected[0]!.current?.version).toBe(second.accepted[0]!.version);
  });

  it('rejects put on a tombstone as deleted, and a non-member space', async () => {
    const api = createFakeApi({ user: USER });
    const a = await api.push(put('p1', null));
    await api.push({
      schemaVersion: 1,
      changes: [
        { id: 'p1', kind: 'play', spaceId: 'sp-u1', op: 'delete', baseVersion: a.accepted[0]!.version },
      ],
    });
    const r = await api.push(put('p1', a.accepted[0]!.version));
    expect(r.rejected[0]?.reason).toBe('deleted');
    const other = await api.push({
      schemaVersion: 1,
      changes: [{ id: 'z', kind: 'play', spaceId: 'nope', op: 'put', baseVersion: null, data: {} }],
    });
    expect(other.rejected[0]?.reason).toBe('not-member');
  });

  it('pull pages by version with hasMore and a cursor', async () => {
    const api = createFakeApi({ user: USER, pageSize: 2 });
    for (const id of ['a', 'b', 'c']) await api.push(put(id, null));
    const p1 = await api.pull({ schemaVersion: 1, cursors: { 'sp-u1': 0 } });
    expect(p1.records.map((r) => r.id)).toEqual(['a', 'b']);
    expect(p1.hasMore).toBe(true);
    const p2 = await api.pull({ schemaVersion: 1, cursors: p1.cursors });
    expect(p2.records.map((r) => r.id)).toEqual(['c']);
    expect(p2.hasMore).toBe(false);
  });

  const TEAM = { id: 'team1', kind: 'team' as const, name: 'T', role: 'member' as const, ownerId: 'other' };
  const chg = (id: string, kind: RecordKind, data: unknown, spaceId = 'sp-u1') => ({
    id,
    kind,
    spaceId,
    op: 'put' as const,
    baseVersion: null,
    data,
  });

  it('missing-ref covers install, lineup, lineup refs in a matchup, and wrong kinds', async () => {
    const api = createFakeApi({ user: USER });
    const run = async (c: ReturnType<typeof chg>) =>
      (await api.push({ schemaVersion: 1, changes: [c] })).rejected[0]?.reason;
    expect(await run(chg('i1', 'install', { items: [{ matchupId: 'nope' }] }))).toBe('missing-ref');
    expect(await run(chg('l1', 'lineup', { slots: [{ athleteId: 'nope' }] }))).toBe('missing-ref');
    expect(await run(chg('m1', 'matchup', { offensePlayId: 'a', defensePlayId: 'b' }))).toBe('missing-ref');
    await api.push({
      schemaVersion: 1,
      changes: [chg('a', 'play', {}), chg('b', 'play', {}), chg('ath', 'athlete', {})],
    });
    expect(
      await run(chg('m2', 'matchup', { offensePlayId: 'a', defensePlayId: 'b', offenseLineupId: 'nope' })),
    ).toBe('missing-ref');
    // wrong kind: an athlete where a play is expected
    expect(await run(chg('m3', 'matchup', { offensePlayId: 'ath', defensePlayId: 'b' }))).toBe('missing-ref');
    expect(await run(chg('l2', 'lineup', { slots: [{ athleteId: 'a' }] }))).toBe('missing-ref');
    // valid chain, with refs created earlier in the same request
    const ok = await api.push({
      schemaVersion: 1,
      changes: [
        chg('m4', 'matchup', { offensePlayId: 'a', defensePlayId: 'b' }),
        chg('i2', 'install', { items: [{ matchupId: 'm4' }] }),
        chg('l3', 'lineup', { slots: [{ athleteId: 'ath' }, {}] }),
        chg('s1', 'settings', {}),
      ],
    });
    expect(ok.rejected).toEqual([]);
    expect(ok.accepted).toHaveLength(4);
  });

  it('forbidden: a member cannot overwrite an owner record; id-taken across spaces', async () => {
    const api = createFakeApi({ user: USER });
    api.state.spaces.push(TEAM);
    api.state.records.set('t1', {
      id: 't1',
      kind: 'play',
      spaceId: 'team1',
      data: {},
      schemaVersion: 1,
      originId: null,
      createdBy: 'other',
      version: 99,
      deleted: false,
    });
    const f = await api.push({
      schemaVersion: 1,
      changes: [{ ...chg('t1', 'play', {}, 'team1'), baseVersion: 99 }],
    });
    expect(f.rejected[0]?.reason).toBe('forbidden');
    const taken = await api.push({ schemaVersion: 1, changes: [chg('t1', 'play', {})] });
    expect(taken.rejected[0]?.reason).toBe('id-taken');
  });

  it('delete of an unknown record: null base is accepted with version 0, non-null base is stale without current', async () => {
    const api = createFakeApi({ user: USER });
    const del = (baseVersion: number | null) => ({
      schemaVersion: 1,
      changes: [{ id: 'ghost', kind: 'play' as const, spaceId: 'sp-u1', op: 'delete' as const, baseVersion }],
    });
    const noop = await api.push(del(null));
    expect(noop).toEqual({ accepted: [{ id: 'ghost', version: 0 }], rejected: [] });
    expect(api.state.counter).toBe(0);
    const stale = await api.push(del(5));
    expect(stale.rejected).toEqual([{ id: 'ghost', reason: 'stale' }]);
  });

  it('more than 200 changes → 413', async () => {
    const api = createFakeApi({ user: USER });
    const changes = Array.from({ length: 201 }, (_, i) => put(`p${i}`, null).changes[0]!);
    await expect(api.push({ schemaVersion: 1, changes })).rejects.toMatchObject({ status: 413 });
  });
});
