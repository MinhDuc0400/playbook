import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PushResponseSchema, ServerRecordSchema } from '@/api/contract';
import type { PushChange, PushResponse, SessionUser } from '@/api/contract';
import { cornerRules } from '@/domain/areaRules';
import { createDefaultSettings } from '@/domain/defaults';
import { SCHEMA_VERSION } from '@/domain/types';
import type { Db } from '../../db/client';
import { memberships, records, recordVersionCounter, spaces, user } from '../../db/schema';
import { ensurePersonalSpace } from '../../spaces/personal';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';
import { pushChanges } from '../push';
import { refsOf, validateRecord } from '../validate';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const carol: SessionUser = { id: 'u-carol', name: 'Carol', email: 'carol@example.com' };
const TEAM = 'team-1';

let t: TestApp;
let db: Db;
let alicePersonal: string;
let bobPersonal: string;

async function addUser(u: SessionUser): Promise<void> {
  await db.insert(user).values({ id: u.id, name: u.name, email: u.email });
}

beforeEach(async () => {
  t = await createTestApp();
  db = t.db;
  for (const u of [alice, bob, carol]) await addUser(u);
  alicePersonal = (await ensurePersonalSpace(db, alice)).id;
  bobPersonal = (await ensurePersonalSpace(db, bob)).id;
  await db.insert(spaces).values({ id: TEAM, kind: 'team', name: 'Team', ownerId: alice.id });
  await db.insert(memberships).values([
    { spaceId: TEAM, userId: alice.id, role: 'owner' },
    { spaceId: TEAM, userId: bob.id, role: 'member' },
  ]);
});

function play(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `Play ${id}`,
    side: 'offense',
    format: '5v5',
    formation: 'custom',
    strength: 'balanced',
    players: [],
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function matchup(id: string, offensePlayId: string, defensePlayId: string): Record<string, unknown> {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    offensePlayId,
    offenseFlipped: false,
    defensePlayId,
    defenseFlip: 'auto',
    overrides: [],
    anticipation: 0,
    ballSpot: { x: 0, yardLine: 20 },
    seed: 1,
    noise: false,
    createdAt: 1,
    updatedAt: 1,
  };
}

function put(
  spaceId: string,
  id: string,
  data: unknown,
  baseVersion: number | null = null,
  kind: PushChange['kind'] = 'play',
): PushChange {
  return { id, kind, spaceId, op: 'put', baseVersion, data };
}

function del(
  spaceId: string,
  id: string,
  baseVersion: number | null,
  kind: PushChange['kind'] = 'play',
): PushChange {
  return { id, kind, spaceId, op: 'delete', baseVersion };
}

function push(u: SessionUser, ...changes: PushChange[]): Promise<PushResponse> {
  return pushChanges(db, u, { schemaVersion: SCHEMA_VERSION, changes });
}

async function accepted(u: SessionUser, change: PushChange): Promise<number> {
  const res = await push(u, change);
  expect(res.rejected).toEqual([]);
  const version = res.accepted[0]?.version;
  if (version === undefined) throw new Error('not accepted');
  return version;
}

async function counter(): Promise<number> {
  const [c] = await db.select().from(recordVersionCounter);
  return c!.v;
}

async function row(id: string) {
  const [r] = await db.select().from(records).where(eq(records.id, id));
  return r;
}

describe('sync push (FR-SYNC-05)', () => {
  it('T-SYNC-40 new record accepted with a version', async () => {
    const data = { ...play('p1'), spaceId: 'elsewhere', version: 99, createdBy: 'u-x', syncError: 'old' };
    const res = await call(t.app, 'POST', '/api/sync/push', {
      user: alice,
      body: {
        schemaVersion: SCHEMA_VERSION,
        changes: [{ ...put(alicePersonal, 'p1', data), originId: 'src-1' }],
      },
    });
    expect(res.status).toBe(200);
    const body = PushResponseSchema.parse(await res.json());
    expect(body.rejected).toEqual([]);
    expect(body.accepted).toHaveLength(1);
    expect(body.accepted[0]?.id).toBe('p1');
    const version = body.accepted[0]!.version;
    expect(version).toBeGreaterThan(0);

    const stored = await row('p1');
    expect(stored).toMatchObject({
      spaceId: alicePersonal,
      kind: 'play',
      version,
      deleted: false,
      createdBy: alice.id,
      updatedBy: alice.id,
      originId: 'src-1',
      schemaVersion: SCHEMA_VERSION,
    });
    // client meta never reaches stored data
    expect(stored!.data).toEqual(play('p1'));
  });

  it('T-SYNC-41 versions increase across spaces', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'a1', play('a1')));
    const v2 = await accepted(alice, put(TEAM, 't1', play('t1')));
    const v3 = await accepted(bob, put(bobPersonal, 'b1', play('b1')));
    const v4 = await accepted(alice, put(alicePersonal, 'a1', play('a1', { name: 'edit' }), v1));
    expect(v2).toBeGreaterThan(v1);
    expect(v3).toBeGreaterThan(v2);
    expect(v4).toBeGreaterThan(v3);
    // one request, several spaces: versions follow request order
    const res = await push(
      alice,
      put(TEAM, 't2', play('t2')),
      put(alicePersonal, 'a2', play('a2')),
      put(TEAM, 't3', play('t3')),
    );
    expect(res.accepted.map((a) => a.id)).toEqual(['t2', 'a2', 't3']);
    const vs = res.accepted.map((a) => a.version);
    expect(vs[0]!).toBeGreaterThan(v4);
    expect(vs[1]!).toBeGreaterThan(vs[0]!);
    expect(vs[2]!).toBeGreaterThan(vs[1]!);
    expect((await row('a1'))!.version).toBe(v4);
  });

  it('T-SYNC-42 stale baseVersion rejected with current', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1', { name: 'first' })));
    const v2 = await accepted(alice, put(alicePersonal, 'p1', play('p1', { name: 'second' }), v1));
    const res = await push(alice, put(alicePersonal, 'p1', play('p1', { name: 'other device' }), v1));
    expect(res.accepted).toEqual([]);
    expect(res.rejected).toHaveLength(1);
    const r = res.rejected[0]!;
    expect(r).toMatchObject({ id: 'p1', reason: 'stale' });
    const current = ServerRecordSchema.parse(r.current);
    expect(current).toEqual({
      id: 'p1',
      kind: 'play',
      spaceId: alicePersonal,
      data: play('p1', { name: 'second' }),
      schemaVersion: SCHEMA_VERSION,
      originId: null,
      createdBy: alice.id,
      version: v2,
      deleted: false,
    });
    // a new-record put (baseVersion null) over an existing row is stale too
    const again = await push(alice, put(alicePersonal, 'p1', play('p1')));
    expect(again.rejected[0]).toMatchObject({ id: 'p1', reason: 'stale' });
    expect((await row('p1'))!).toMatchObject({ version: v2, data: { name: 'second' } });
  });

  it('T-SYNC-43 put on a tombstone → deleted', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1')));
    const v2 = await accepted(alice, del(alicePersonal, 'p1', v1));
    expect(v2).toBeGreaterThan(v1);
    expect((await row('p1'))!).toMatchObject({ deleted: true, version: v2, data: null });

    for (const base of [v1, v2]) {
      const res = await push(alice, put(alicePersonal, 'p1', play('p1', { name: 'edit' }), base));
      expect(res.accepted).toEqual([]);
      expect(res.rejected[0]).toMatchObject({ id: 'p1', reason: 'deleted' });
      const current = ServerRecordSchema.parse(res.rejected[0]!.current);
      expect(current).toMatchObject({
        id: 'p1',
        deleted: true,
        version: v2,
        spaceId: alicePersonal,
        data: null,
      });
    }
    expect((await row('p1'))!).toMatchObject({ deleted: true, version: v2 });
  });

  it('T-SYNC-44 delete of an edited record → stale', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1')));
    const v2 = await accepted(alice, put(alicePersonal, 'p1', play('p1', { name: 'edited' }), v1));
    const res = await push(alice, del(alicePersonal, 'p1', v1));
    expect(res.accepted).toEqual([]);
    expect(res.rejected[0]).toMatchObject({ id: 'p1', reason: 'stale' });
    expect(ServerRecordSchema.parse(res.rejected[0]!.current)).toMatchObject({
      version: v2,
      deleted: false,
      data: { name: 'edited' },
    });
    expect((await row('p1'))!).toMatchObject({ deleted: false, version: v2 });
  });

  it('T-SYNC-45 id in another space → id-taken', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1')));
    // another user's space
    let res = await push(bob, put(bobPersonal, 'p1', play('p1')));
    expect(res.rejected).toEqual([{ id: 'p1', reason: 'id-taken' }]);
    // same user, another space (never moves a row)
    res = await push(alice, put(TEAM, 'p1', play('p1'), v1));
    expect(res.rejected).toEqual([{ id: 'p1', reason: 'id-taken' }]);
    // deletes too
    res = await push(bob, del(bobPersonal, 'p1', v1));
    expect(res.rejected).toEqual([{ id: 'p1', reason: 'id-taken' }]);
    // a tombstone keeps the id reserved
    await accepted(alice, del(alicePersonal, 'p1', v1));
    res = await push(bob, put(bobPersonal, 'p1', play('p1')));
    expect(res.rejected).toEqual([{ id: 'p1', reason: 'id-taken' }]);
    expect((await row('p1'))!.spaceId).toBe(alicePersonal);
  });

  it('T-SYNC-46 not a member → not-member', async () => {
    let res = await push(carol, put(TEAM, 'c1', play('c1')));
    expect(res.rejected).toEqual([{ id: 'c1', reason: 'not-member' }]);
    res = await push(carol, put(alicePersonal, 'c1', play('c1')));
    expect(res.rejected).toEqual([{ id: 'c1', reason: 'not-member' }]);
    res = await push(carol, put('no-such-space', 'c1', play('c1')));
    expect(res.rejected).toEqual([{ id: 'c1', reason: 'not-member' }]);
    // a soft-deleted team has no members
    await db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, TEAM));
    res = await push(alice, put(TEAM, 'c2', play('c2')));
    expect(res.rejected).toEqual([{ id: 'c2', reason: 'not-member' }]);
    expect(await row('c1')).toBeUndefined();
    expect(await row('c2')).toBeUndefined();
  });

  it('T-SYNC-47 invalid play → invalid', async () => {
    const bad = [
      play('p1', { side: 'sideways' }),
      { ...play('p1'), players: undefined },
      play('other-id'),
      play('p1', { schemaVersion: SCHEMA_VERSION + 1 }),
      'not an object',
      undefined,
    ];
    for (const data of bad) {
      const res = await push(alice, put(alicePersonal, 'p1', data));
      expect(res.rejected).toEqual([{ id: 'p1', reason: 'invalid' }]);
    }
    // a payload over 256 KB
    const huge = play('p1', { notes: 'x'.repeat(256 * 1024) });
    expect((await push(alice, put(alicePersonal, 'p1', huge))).rejected).toEqual([
      { id: 'p1', reason: 'invalid' },
    ]);
    expect(await row('p1')).toBeUndefined();
  });

  it('T-SYNC-48 matchup pointing at a missing play → missing-ref', async () => {
    const res = await push(alice, put(alicePersonal, 'm1', matchup('m1', 'nope', 'nope2'), null, 'matchup'));
    expect(res.rejected).toEqual([{ id: 'm1', reason: 'missing-ref' }]);

    // plays created earlier in the same request count; a rejected change does not undo accepted ones
    const ok = await push(
      alice,
      put(alicePersonal, 'o1', play('o1')),
      put(alicePersonal, 'd1', play('d1', { side: 'defense' })),
      put(alicePersonal, 'm2', matchup('m2', 'o1', 'missing'), null, 'matchup'),
      put(alicePersonal, 'm3', matchup('m3', 'o1', 'd1'), null, 'matchup'),
    );
    expect(ok.accepted.map((a) => a.id)).toEqual(['o1', 'd1', 'm3']);
    expect(ok.rejected).toEqual([{ id: 'm2', reason: 'missing-ref' }]);

    // a play in another space does not count
    await accepted(bob, put(bobPersonal, 'bp', play('bp')));
    const cross = await push(alice, put(alicePersonal, 'm4', matchup('m4', 'o1', 'bp'), null, 'matchup'));
    expect(cross.rejected).toEqual([{ id: 'm4', reason: 'missing-ref' }]);

    // a tombstoned play does not count
    const d1 = (await row('d1'))!.version;
    await accepted(alice, del(alicePersonal, 'd1', d1));
    const gone = await push(alice, put(alicePersonal, 'm5', matchup('m5', 'o1', 'd1'), null, 'matchup'));
    expect(gone.rejected).toEqual([{ id: 'm5', reason: 'missing-ref' }]);
  });

  it('T-SYNC-52 a change the database refuses (\\u0000 in a note) is rejected as invalid; the rest commit', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const res = await call(t.app, 'POST', '/api/sync/push', {
        user: alice,
        body: {
          schemaVersion: SCHEMA_VERSION,
          changes: [
            put(alicePersonal, 'p-before', play('p-before')),
            put(alicePersonal, 'p-nul', play('p-nul', { notes: 'line\u0000break' })),
            put(alicePersonal, 'p-after', play('p-after')),
          ],
        },
      });
      expect(res.status).toBe(200);
      const body = PushResponseSchema.parse(await res.json());
      expect(body.rejected).toEqual([{ id: 'p-nul', reason: 'invalid' }]);
      expect(body.accepted.map((a) => a.id)).toEqual(['p-before', 'p-after']);
      expect(await row('p-nul')).toBeUndefined();
      expect(await row('p-before')).toMatchObject({ deleted: false });
      expect(await row('p-after')).toMatchObject({ deleted: false });
    } finally {
      quiet.mockRestore();
    }
  });

  it('a database that is down still fails the whole push (the route answers 500), nothing is refused as invalid', async () => {
    await (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
    await expect(push(alice, put(alicePersonal, 'p1', play('p1')))).rejects.toThrow();
  });

  it('T-SYNC-49 old client schemaVersion → 426', async () => {
    const res = await call(t.app, 'POST', '/api/sync/push', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION - 1, changes: [put(alicePersonal, 'p1', play('p1'))] },
    });
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ error: 'update-required' });
    expect(await row('p1')).toBeUndefined();
  });

  it('a newer client schemaVersion → 409 server-outdated, nothing processed', async () => {
    const res = await call(t.app, 'POST', '/api/sync/push', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION + 1, changes: [put(alicePersonal, 'p1', play('p1'))] },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'conflict', message: 'server-outdated' });
    expect(await row('p1')).toBeUndefined();
  });

  it('T-SYNC-50 201 changes → 413', async () => {
    const changes = (n: number) =>
      Array.from({ length: n }, (_, i) => put('no-such-space', `x${i}`, play(`x${i}`)));
    const res = await call(t.app, 'POST', '/api/sync/push', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION, changes: changes(201) },
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too-large' });
    const ok = await call(t.app, 'POST', '/api/sync/push', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION, changes: changes(200) },
    });
    expect(ok.status).toBe(200);
    expect(PushResponseSchema.parse(await ok.json()).rejected).toHaveLength(200);
  });

  it('T-SYNC-51 a v2 play from a current client is stored migrated', async () => {
    let n = 0;
    const frozenLane = {
      polygon: [
        { x: -5, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 10 },
        { x: -5, y: 10 },
      ],
    };
    const v2 = play('p1', {
      schemaVersion: 2,
      side: 'defense',
      players: [
        {
          id: 'CB1',
          role: 'CB',
          label: 'CB1',
          start: { x: -2, y: 7 },
          actions: [{ type: 'zone', zone: frozenLane, dropPoint: { x: 0, y: 5 } }],
          matchRules: cornerRules(() => `r${++n}`),
        },
      ],
    });
    await accepted(alice, put(alicePersonal, 'p1', v2));
    const stored = (await row('p1'))!;
    expect(stored.schemaVersion).toBe(SCHEMA_VERSION);
    const data = stored.data as { schemaVersion: number; players: { actions: unknown[] }[] };
    expect(data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(data.players[0]!.actions).toEqual([{ type: 'zone', zone: 'lane', dropPoint: { x: -2, y: 7 } }]);
  });
});

describe('sync push permissions and settings', () => {
  it('a member cannot edit or delete another member’s team record; the owner can', async () => {
    const v1 = await accepted(alice, put(TEAM, 'ap', play('ap')));
    let res = await push(bob, put(TEAM, 'ap', play('ap', { name: 'bob' }), v1));
    expect(res.rejected).toMatchObject([
      { id: 'ap', reason: 'forbidden', current: { id: 'ap', version: v1 } },
    ]);
    res = await push(bob, del(TEAM, 'ap', v1));
    expect(res.rejected).toMatchObject([
      { id: 'ap', reason: 'forbidden', current: { id: 'ap', version: v1 } },
    ]);

    const b1 = await accepted(bob, put(TEAM, 'bp', play('bp')));
    const b2 = await accepted(bob, put(TEAM, 'bp', play('bp', { name: 'mine' }), b1));
    const b3 = await accepted(alice, put(TEAM, 'bp', play('bp', { name: 'owner' }), b2));
    expect((await row('bp'))!).toMatchObject({ createdBy: bob.id, updatedBy: alice.id, version: b3 });
  });

  it('team settings need the owner; personal settings are the user’s', async () => {
    const d = createDefaultSettings();
    const data = {
      fields: d.fields,
      defaultFormat: '7v7',
      presets: d.presets,
      tuning: d.tuning,
      routePriors: d.routePriors,
      spaceId: TEAM,
      version: 3,
    };
    const teamId = `settings:${TEAM}`;
    let res = await push(bob, put(TEAM, teamId, data, null, 'settings'));
    expect(res.rejected).toEqual([{ id: teamId, reason: 'forbidden' }]);
    const v = await accepted(alice, put(TEAM, teamId, data, null, 'settings'));
    const stored = (await row(teamId))!;
    expect(stored).toMatchObject({ kind: 'settings', spaceId: TEAM, version: v });
    expect(stored.data).toEqual({
      fields: d.fields,
      defaultFormat: '7v7',
      presets: d.presets,
      tuning: d.tuning,
      routePriors: d.routePriors,
    });

    const mine = `settings:${bobPersonal}`;
    await accepted(bob, put(bobPersonal, mine, { defaultFormat: '5v5' }, null, 'settings'));
    // the id must be settings:<spaceId>
    res = await push(bob, put(bobPersonal, `settings:${TEAM}x`, data, null, 'settings'));
    expect(res.rejected[0]).toMatchObject({ reason: 'invalid' });
    // bad settings content
    res = await push(
      alice,
      put(alicePersonal, `settings:${alicePersonal}`, { defaultFormat: 'huge' }, null, 'settings'),
    );
    expect(res.rejected[0]).toMatchObject({ reason: 'invalid' });
  });

  it('a put may not change the kind of an existing record', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1')));
    const res = await push(alice, put(alicePersonal, 'p1', matchup('p1', 'p1', 'p1'), v1, 'matchup'));
    expect(res.rejected).toEqual([{ id: 'p1', reason: 'invalid' }]);
  });

  it('a delete of a record the server never had stores nothing; with a baseVersion it is stale', async () => {
    const before = await counter();
    expect(await push(bob, del(TEAM, 'ghost', null))).toEqual({
      accepted: [{ id: 'ghost', version: 0 }],
      rejected: [],
    });
    expect(await row('ghost')).toBeUndefined();
    expect(await counter()).toBe(before);
    // so the id is still free, in this space or any other
    await accepted(alice, put(alicePersonal, 'ghost', play('ghost')));

    expect(await push(alice, del(alicePersonal, 'ghost2', 5))).toEqual({
      accepted: [],
      rejected: [{ id: 'ghost2', reason: 'stale' }],
    });
    expect(await row('ghost2')).toBeUndefined();
    expect(await counter()).toBe(before + 1);
  });

  it('a put that claims a server version for a record the server never had is stale, without current', async () => {
    const res = await push(alice, put(alicePersonal, 'lost', play('lost'), 7));
    expect(res).toEqual({ accepted: [], rejected: [{ id: 'lost', reason: 'stale' }] });
    expect(res.rejected[0]).not.toHaveProperty('current');
    expect(await row('lost')).toBeUndefined();
  });

  it('a repeated delete is a no-op; settings are never deleted; no squatting on the settings id', async () => {
    const v1 = await accepted(alice, put(alicePersonal, 'p1', play('p1')));
    const v2 = await accepted(alice, del(alicePersonal, 'p1', v1));
    expect(await push(alice, del(alicePersonal, 'p1', v1))).toEqual({
      accepted: [{ id: 'p1', version: v2 }],
      rejected: [],
    });
    expect((await row('p1'))!.version).toBe(v2);
    const sid = `settings:${alicePersonal}`;
    await accepted(alice, put(alicePersonal, sid, { defaultFormat: '5v5' }, null, 'settings'));
    const res = await push(alice, del(alicePersonal, sid, null, 'settings'));
    expect(res.rejected).toEqual([{ id: sid, reason: 'invalid' }]);
    const squat = await push(bob, put(TEAM, `settings:${TEAM}`, play(`settings:${TEAM}`)));
    expect(squat.rejected).toEqual([{ id: `settings:${TEAM}`, reason: 'invalid' }]);
  });

  it('signed out push is 401; malformed body is 400', async () => {
    expect((await call(t.app, 'POST', '/api/sync/push', { body: {} })).status).toBe(401);
    const res = await call(t.app, 'POST', '/api/sync/push', { user: alice, body: { changes: 'x' } });
    expect(res.status).toBe(400);
  });
});

describe('validateRecord / refsOf', () => {
  it('migrates by the record’s own schemaVersion, else the request’s', () => {
    const noVersion = { ...play('p1') } as Record<string, unknown>;
    delete noVersion.schemaVersion;
    const r = validateRecord('play', noVersion, SCHEMA_VERSION);
    expect(r).toEqual({ ok: true, data: { ...play('p1'), schemaVersion: SCHEMA_VERSION } });
    expect(validateRecord('play', noVersion, SCHEMA_VERSION + 1)).toEqual({ ok: false });
    expect(validateRecord('play', play('p1'), SCHEMA_VERSION + 1).ok).toBe(true);
  });

  it('lists matchup, install and lineup references', () => {
    const m = { ...matchup('m', 'o', 'd'), offenseLineupId: 'lo', defenseLineupId: 'ld' };
    expect(refsOf('matchup', m).sort()).toEqual(['d', 'ld', 'lo', 'o']);
    expect(
      refsOf('install', {
        items: [
          { id: 'i1', matchupId: 'm1', order: 0 },
          { id: 'i2', matchupId: 'm2', order: 1 },
          { id: 'i3', matchupId: 'm1', order: 2 },
        ],
      }).sort(),
    ).toEqual(['m1', 'm2']);
    expect(refsOf('lineup', { slots: [{ label: 'X', athleteId: 'a1' }, { label: 'Y' }] })).toEqual(['a1']);
    expect(refsOf('play', play('p'))).toEqual([]);
    expect(refsOf('athlete', {})).toEqual([]);
    expect(refsOf('settings', {})).toEqual([]);
  });
});
