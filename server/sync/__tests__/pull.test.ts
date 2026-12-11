import { beforeEach, describe, expect, it } from 'vitest';
import { PullResponseSchema } from '@/api/contract';
import type { PullResponse, SessionUser } from '@/api/contract';
import { SCHEMA_VERSION } from '@/domain/types';
import type { Db } from '../../db/client';
import { memberships, records, spaces, user } from '../../db/schema';
import { ensurePersonalSpace } from '../../spaces/personal';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';
import { pushChanges } from '../push';
import { and, eq } from 'drizzle-orm';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const TEAM = 'team-1';

let t: TestApp;
let db: Db;
let alicePersonal: string;
let bobPersonal: string;

beforeEach(async () => {
  t = await createTestApp();
  db = t.db;
  for (const u of [alice, bob]) await db.insert(user).values({ id: u.id, name: u.name, email: u.email });
  alicePersonal = (await ensurePersonalSpace(db, alice)).id;
  bobPersonal = (await ensurePersonalSpace(db, bob)).id;
  await db.insert(spaces).values({ id: TEAM, kind: 'team', name: 'Team', ownerId: alice.id });
  await db.insert(memberships).values([
    { spaceId: TEAM, userId: alice.id, role: 'owner' },
    { spaceId: TEAM, userId: bob.id, role: 'member' },
  ]);
});

function play(id: string): Record<string, unknown> {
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
  };
}

async function pushPlay(u: SessionUser, spaceId: string, id: string): Promise<number> {
  const res = await pushChanges(db, u, {
    schemaVersion: SCHEMA_VERSION,
    changes: [{ id, kind: 'play', spaceId, op: 'put', baseVersion: null, data: play(id) }],
  });
  expect(res.rejected).toEqual([]);
  return res.accepted[0]!.version;
}

async function pull(u: SessionUser, cursors: Record<string, number> = {}): Promise<PullResponse> {
  const res = await call(t.app, 'POST', '/api/sync/pull', {
    user: u,
    body: { schemaVersion: SCHEMA_VERSION, cursors },
  });
  expect(res.status).toBe(200);
  return PullResponseSchema.parse(await res.json());
}

describe('sync pull (FR-SYNC-06)', () => {
  it('T-SYNC-55 pull from zero returns everything in version order', async () => {
    const v1 = await pushPlay(alice, alicePersonal, 'a');
    const v2 = await pushPlay(bob, TEAM, 'b');
    const v3 = await pushPlay(alice, alicePersonal, 'c');
    const res = await pull(alice);
    expect(res.records.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(res.records.map((r) => r.version)).toEqual([v1, v2, v3]);
    expect(res.records[1]).toMatchObject({ kind: 'play', spaceId: TEAM, createdBy: bob.id, deleted: false });
    expect(res.records[0]!.data).toEqual(play('a'));
    expect(res.hasMore).toBe(false);
    expect(res.cursors).toEqual({ [alicePersonal]: v3, [TEAM]: v2 });
    expect(res.spaces.map((s) => [s.id, s.role]).sort()).toEqual(
      [
        [alicePersonal, 'owner'],
        [TEAM, 'owner'],
      ].sort(),
    );
  });

  it('T-SYNC-56 cursor skips seen records', async () => {
    const v1 = await pushPlay(alice, alicePersonal, 'a');
    const v2 = await pushPlay(alice, TEAM, 'b');
    const v3 = await pushPlay(alice, alicePersonal, 'c');
    const res = await pull(alice, { [alicePersonal]: v1, [TEAM]: 0 });
    expect(res.records.map((r) => r.id)).toEqual(['b', 'c']);
    const none = await pull(alice, { [alicePersonal]: v3, [TEAM]: v2 });
    expect(none.records).toEqual([]);
    expect(none.cursors).toEqual({ [alicePersonal]: v3, [TEAM]: v2 });
    expect(none.hasMore).toBe(false);
  });

  it('T-SYNC-57 tombstones are returned', async () => {
    const v1 = await pushPlay(alice, alicePersonal, 'a');
    const del = await pushChanges(db, alice, {
      schemaVersion: SCHEMA_VERSION,
      changes: [{ id: 'a', kind: 'play', spaceId: alicePersonal, op: 'delete', baseVersion: v1 }],
    });
    const v2 = del.accepted[0]!.version;
    const res = await pull(alice, { [alicePersonal]: v1 });
    expect(res.records).toHaveLength(1);
    expect(res.records[0]).toMatchObject({ id: 'a', deleted: true, version: v2, data: null });
    expect(res.cursors[alicePersonal]).toBe(v2);
  });

  it('T-SYNC-58 paging: 650 records -> 500 + hasMore, then 150', async () => {
    const rows = Array.from({ length: 650 }, (_, i) => ({
      id: `r${String(i).padStart(3, '0')}`,
      spaceId: alicePersonal,
      kind: 'play' as const,
      data: play(`r${i}`),
      schemaVersion: SCHEMA_VERSION,
      createdBy: alice.id,
      updatedBy: alice.id,
      version: i + 1,
    }));
    await db.insert(records).values(rows);
    const first = await pull(alice);
    expect(first.records).toHaveLength(500);
    expect(first.hasMore).toBe(true);
    expect(first.cursors[alicePersonal]).toBe(500);
    const second = await pull(alice, first.cursors);
    expect(second.records).toHaveLength(150);
    expect(second.hasMore).toBe(false);
    expect(second.records[0]!.version).toBe(501);
    expect(second.cursors[alicePersonal]).toBe(650);
  });

  it('T-SYNC-59 spaces of other users never leak', async () => {
    await pushPlay(bob, bobPersonal, 'secret');
    await pushPlay(alice, alicePersonal, 'mine');
    const res = await pull(alice, { [bobPersonal]: 0 });
    expect(res.records.map((r) => r.id)).toEqual(['mine']);
    expect(res.spaces.map((s) => s.id)).not.toContain(bobPersonal);
    expect(Object.keys(res.cursors)).not.toContain(bobPersonal);
  });

  it('T-SYNC-60 a deleted space is not listed', async () => {
    await pushPlay(alice, TEAM, 'team-play');
    await pushPlay(alice, alicePersonal, 'mine');
    await db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, TEAM));
    const res = await pull(alice, { [TEAM]: 0 });
    expect(res.spaces.map((s) => s.id)).toEqual([alicePersonal]);
    expect(res.records.map((r) => r.id)).toEqual(['mine']);
    expect(Object.keys(res.cursors)).toEqual([alicePersonal]);
  });

  it('T-SYNC-61 paging across spaces keeps per-space cursors', async () => {
    const THIRD = 'team-2';
    await db.insert(spaces).values({ id: THIRD, kind: 'team', name: 'Team 2', ownerId: alice.id });
    await db.insert(memberships).values({ spaceId: THIRD, userId: alice.id, role: 'owner' });
    const mk = (spaceId: string, tag: string, version: number) => ({
      id: `${tag}-${version}`,
      spaceId,
      kind: 'play' as const,
      data: play(`${tag}-${version}`),
      schemaVersion: SCHEMA_VERSION,
      createdBy: alice.id,
      updatedBy: alice.id,
      version,
    });
    const rows = [];
    // versions 1..590 interleaved over two spaces (2:1), then 591..620 in the third space, after the cut
    for (let v = 1; v <= 590; v++) rows.push(v % 3 === 0 ? mk(TEAM, 't', v) : mk(alicePersonal, 'p', v));
    for (let v = 591; v <= 620; v++) rows.push(mk(THIRD, 'x', v));
    await db.insert(records).values(rows);

    const first = await pull(alice, { [THIRD]: 7 });
    expect(first.hasMore).toBe(true);
    expect(first.records.map((r) => r.version)).toEqual(Array.from({ length: 500 }, (_, i) => i + 1));
    const maxOf = (space: string): number =>
      Math.max(...first.records.filter((r) => r.spaceId === space).map((r) => r.version));
    expect(first.cursors[alicePersonal]).toBe(maxOf(alicePersonal));
    expect(first.cursors[TEAM]).toBe(maxOf(TEAM));
    expect(first.cursors[THIRD]).toBe(7);

    const seen = first.records.map((r) => r.id);
    let cursors = first.cursors;
    for (let i = 0, more = true; more; i++) {
      expect(i).toBeLessThan(5);
      const page = await pull(alice, cursors);
      seen.push(...page.records.map((r) => r.id));
      cursors = page.cursors;
      more = page.hasMore;
    }
    expect(seen).toHaveLength(620);
    expect(new Set(seen)).toEqual(new Set(rows.map((r) => r.id)));
    expect(cursors).toEqual({ [alicePersonal]: 590, [TEAM]: 588, [THIRD]: 620 });
  });

  it("T-SYNC-62 removed member's old cursor key returns nothing", async () => {
    await pushPlay(alice, TEAM, 'team-play');
    await pushPlay(bob, bobPersonal, 'bobs');
    await db.delete(memberships).where(and(eq(memberships.spaceId, TEAM), eq(memberships.userId, bob.id)));
    const res = await pull(bob, { [TEAM]: 0 });
    expect(res.records.map((r) => r.id)).toEqual(['bobs']);
    expect(Object.keys(res.cursors)).toEqual([bobPersonal]);
    expect(res.spaces.map((s) => s.id)).not.toContain(TEAM);
  });

  it('an older client gets 426 update-required', async () => {
    const res = await call(t.app, 'POST', '/api/sync/pull', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION - 1, cursors: {} },
    });
    expect(res.status).toBe(426);
    expect(await res.json()).toMatchObject({ error: 'update-required' });
  });

  it('a newer client gets 409 server-outdated', async () => {
    const res = await call(t.app, 'POST', '/api/sync/pull', {
      user: alice,
      body: { schemaVersion: SCHEMA_VERSION + 1, cursors: {} },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'conflict', message: 'server-outdated' });
  });
});
