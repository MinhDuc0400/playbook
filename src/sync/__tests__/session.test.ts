import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '@/api/contract';
import { getDb, resetDb } from '@/db/schema';
import { ApiHttpError, OfflineError, type ApiClient } from '../apiClient';
import { getSession, refreshSession } from '../session';
import { createFakeApi } from './fakeApi';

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

  it('non-offline errors propagate', async () => {
    await expect(
      refreshSession(
        stub(async () => {
          throw new ApiHttpError(500, 'bad-request');
        }),
      ),
    ).rejects.toBeInstanceOf(ApiHttpError);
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

  it('more than 200 changes → 413', async () => {
    const api = createFakeApi({ user: USER });
    const changes = Array.from({ length: 201 }, (_, i) => put(`p${i}`, null).changes[0]!);
    await expect(api.push({ schemaVersion: 1, changes })).rejects.toMatchObject({ status: 413 });
  });
});
