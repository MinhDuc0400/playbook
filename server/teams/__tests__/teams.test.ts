import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { MemberInfoSchema, MeResponseSchema, PullResponseSchema, SpaceInfoSchema } from '@/api/contract';
import type { SessionUser } from '@/api/contract';
import { SCHEMA_VERSION } from '@/domain/types';
import { memberships, shares, spaces, user } from '../../db/schema';
import { deleteTeam, renameTeam } from '../teams';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const carol: SessionUser = { id: 'u-carol', name: 'Carol', email: 'carol@example.com' };

let t: TestApp;

beforeEach(async () => {
  t = await createTestApp();
  for (const u of [alice, bob, carol]) {
    await t.db.insert(user).values({ id: u.id, name: u.name, email: u.email });
  }
});

async function createTeam(u: SessionUser, name = 'Falcons'): Promise<string> {
  const res = await call(t.app, 'POST', '/api/teams', { user: u, body: { name } });
  expect(res.status).toBe(201);
  return SpaceInfoSchema.parse(await res.json()).id;
}

async function addMember(spaceId: string, u: SessionUser): Promise<void> {
  await t.db.insert(memberships).values({ spaceId, userId: u.id, role: 'member' });
}

async function mySpaces(u: SessionUser): Promise<string[]> {
  const res = await call(t.app, 'GET', '/api/me', { user: u });
  return MeResponseSchema.parse(await res.json()).spaces.map((s) => s.id);
}

async function pullSpaces(u: SessionUser): Promise<string[]> {
  const res = await call(t.app, 'POST', '/api/sync/pull', {
    user: u,
    body: { schemaVersion: SCHEMA_VERSION, cursors: {} },
  });
  expect(res.status).toBe(200);
  return PullResponseSchema.parse(await res.json()).spaces.map((s) => s.id);
}

describe('teams', () => {
  it('T-TEAM-20 create makes me owner', async () => {
    const res = await call(t.app, 'POST', '/api/teams', { user: alice, body: { name: '  Falcons  ' } });
    expect(res.status).toBe(201);
    const space = SpaceInfoSchema.parse(await res.json());
    expect(space).toMatchObject({ kind: 'team', name: 'Falcons', role: 'owner', ownerId: alice.id });
    const [row] = await t.db.select().from(memberships).where(eq(memberships.spaceId, space.id));
    expect(row).toMatchObject({ userId: alice.id, role: 'owner' });
    expect(await mySpaces(alice)).toContain(space.id);
  });

  it('create and rename reject invalid names with 400', async () => {
    const id = await createTeam(alice);
    for (const name of ['', '   ', 'x'.repeat(61), 5, undefined]) {
      const c = await call(t.app, 'POST', '/api/teams', { user: alice, body: { name } });
      expect(c.status).toBe(400);
      const r = await call(t.app, 'PATCH', `/api/teams/${id}`, { user: alice, body: { name } });
      expect(r.status).toBe(400);
    }
    const ok = await call(t.app, 'POST', '/api/teams', { user: alice, body: { name: 'x'.repeat(60) } });
    expect(ok.status).toBe(201);
  });

  it('owner renames the team', async () => {
    const id = await createTeam(alice);
    const res = await call(t.app, 'PATCH', `/api/teams/${id}`, { user: alice, body: { name: ' Hawks ' } });
    expect(res.status).toBe(200);
    expect(SpaceInfoSchema.parse(await res.json())).toMatchObject({ id, name: 'Hawks', role: 'owner' });
  });

  it('T-TEAM-21 member cannot rename or delete', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    const r = await call(t.app, 'PATCH', `/api/teams/${id}`, { user: bob, body: { name: 'Mine' } });
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: 'forbidden' });
    const d = await call(t.app, 'DELETE', `/api/teams/${id}`, { user: bob, body: {} });
    expect(d.status).toBe(403);
    const [row] = await t.db.select().from(spaces).where(eq(spaces.id, id));
    expect(row).toMatchObject({ name: 'Falcons', deletedAt: null });
  });

  it('non-member gets 404 on rename, delete, remove and leave', async () => {
    const id = await createTeam(alice);
    expect(
      (await call(t.app, 'PATCH', `/api/teams/${id}`, { user: carol, body: { name: 'X' } })).status,
    ).toBe(404);
    expect((await call(t.app, 'DELETE', `/api/teams/${id}`, { user: carol, body: {} })).status).toBe(404);
    expect(
      (await call(t.app, 'DELETE', `/api/teams/${id}/members/${alice.id}`, { user: carol, body: {} })).status,
    ).toBe(404);
    expect((await call(t.app, 'POST', `/api/teams/${id}/leave`, { user: carol, body: {} })).status).toBe(404);
    expect((await call(t.app, 'GET', '/api/teams/nope/members', { user: carol })).status).toBe(404);
  });

  it('T-TEAM-22 delete hides the team from pull and revokes shares', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    await t.db.insert(shares).values({
      id: 'sh-1',
      spaceId: id,
      createdBy: alice.id,
      title: 'Pack',
      kind: 'plays',
      recordIds: ['p1'],
    });
    expect(await pullSpaces(bob)).toContain(id);

    const res = await call(t.app, 'DELETE', `/api/teams/${id}`, { user: alice, body: {} });
    expect(res.status).toBe(204);

    expect(await pullSpaces(alice)).not.toContain(id);
    expect(await pullSpaces(bob)).not.toContain(id);
    expect(await mySpaces(bob)).not.toContain(id);
    const [share] = await t.db.select().from(shares).where(eq(shares.id, 'sh-1'));
    expect(share?.revokedAt).not.toBeNull();
    const [row] = await t.db.select().from(spaces).where(eq(spaces.id, id));
    expect(row?.deletedAt).not.toBeNull();
  });

  it('every route on a deleted team behaves as if it did not exist', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    await call(t.app, 'DELETE', `/api/teams/${id}`, { user: alice, body: {} });
    const calls: [string, string, unknown?][] = [
      ['PATCH', `/api/teams/${id}`, { name: 'X' }],
      ['DELETE', `/api/teams/${id}`, {}],
      ['GET', `/api/teams/${id}/members`],
      ['DELETE', `/api/teams/${id}/members/${bob.id}`, {}],
      ['POST', `/api/teams/${id}/leave`, {}],
    ];
    for (const [method, path, body] of calls) {
      const res = await call(t.app, method, path, { user: alice, body });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it('delete keeps the records', async () => {
    const id = await createTeam(alice);
    const res = await call(t.app, 'DELETE', `/api/teams/${id}`, { user: alice, body: {} });
    expect(res.status).toBe(204);
    const rows = await t.db.select().from(memberships).where(eq(memberships.spaceId, id));
    expect(rows).toHaveLength(1);
  });

  it('members lists every member for any member', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    const res = await call(t.app, 'GET', `/api/teams/${id}/members`, { user: bob });
    expect(res.status).toBe(200);
    const list = MemberInfoSchema.array().parse(await res.json());
    expect(list.map((m) => [m.userId, m.name, m.role])).toEqual([
      [alice.id, 'Alice', 'owner'],
      [bob.id, 'Bob', 'member'],
    ]);
  });

  it('T-TEAM-23 owner removes a member, member loses access', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    expect(await pullSpaces(bob)).toContain(id);
    const res = await call(t.app, 'DELETE', `/api/teams/${id}/members/${bob.id}`, { user: alice, body: {} });
    expect(res.status).toBe(204);
    expect(await pullSpaces(bob)).not.toContain(id);
    expect(await mySpaces(bob)).not.toContain(id);
    expect((await call(t.app, 'GET', `/api/teams/${id}/members`, { user: bob })).status).toBe(404);
  });

  it('removeMember: member gets 403, owner target 409, non-member target 404', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    const byMember = await call(t.app, 'DELETE', `/api/teams/${id}/members/${alice.id}`, {
      user: bob,
      body: {},
    });
    expect(byMember.status).toBe(403);
    const owner = await call(t.app, 'DELETE', `/api/teams/${id}/members/${alice.id}`, {
      user: alice,
      body: {},
    });
    expect(owner.status).toBe(409);
    expect(await owner.json()).toMatchObject({ error: 'conflict' });
    const stranger = await call(t.app, 'DELETE', `/api/teams/${id}/members/${carol.id}`, {
      user: alice,
      body: {},
    });
    expect(stranger.status).toBe(404);
  });

  it('member can leave and then loses access', async () => {
    const id = await createTeam(alice);
    await addMember(id, bob);
    const res = await call(t.app, 'POST', `/api/teams/${id}/leave`, { user: bob, body: {} });
    expect(res.status).toBe(204);
    expect(await mySpaces(bob)).not.toContain(id);
    expect(await mySpaces(alice)).toContain(id);
  });

  it('T-TEAM-24 owner cannot leave', async () => {
    const id = await createTeam(alice);
    const res = await call(t.app, 'POST', `/api/teams/${id}/leave`, { user: alice, body: {} });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'conflict' });
    expect(await mySpaces(alice)).toContain(id);
  });

  it('T-TEAM-25 non-member gets 404 for members list', async () => {
    const id = await createTeam(alice);
    const res = await call(t.app, 'GET', `/api/teams/${id}/members`, { user: carol });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'not-found' });
  });

  it('personal spaces are not teams: team routes answer 404', async () => {
    await call(t.app, 'GET', '/api/me', { user: alice });
    const [personal] = await t.db.select().from(spaces).where(eq(spaces.ownerId, alice.id));
    const res = await call(t.app, 'GET', `/api/teams/${personal?.id}/members`, { user: alice });
    expect(res.status).toBe(404);
    expect(
      (await call(t.app, 'DELETE', `/api/teams/${personal?.id}`, { user: alice, body: {} })).status,
    ).toBe(404);
  });

  it('rename and delete lose a race with an earlier delete (data layer, bypassing the role check)', async () => {
    const id = await createTeam(alice);
    await t.db.insert(shares).values({
      id: 'sh-2',
      spaceId: id,
      createdBy: alice.id,
      title: 'Pack',
      kind: 'plays',
      recordIds: ['p1'],
    });
    const first = new Date('2026-01-01T00:00:00Z');
    expect(await deleteTeam(t.db, id, first)).toBe(true);
    const [after] = await t.db.select().from(spaces).where(eq(spaces.id, id));

    expect(await renameTeam(t.db, id, 'Late')).toBeNull();
    expect(await deleteTeam(t.db, id, new Date('2026-06-01T00:00:00Z'))).toBe(false);

    const [row] = await t.db.select().from(spaces).where(eq(spaces.id, id));
    expect(row?.name).toBe('Falcons');
    expect(row?.deletedAt?.toISOString()).toBe(first.toISOString());
    expect(row?.deletedAt).toEqual(after?.deletedAt);
    const [share] = await t.db.select().from(shares).where(eq(shares.id, 'sh-2'));
    expect(share?.revokedAt?.toISOString()).toBe(first.toISOString());
  });

  describe('push after losing access', () => {
    async function pushPlay(u: SessionUser, spaceId: string): Promise<unknown> {
      const data = {
        id: 'px1',
        schemaVersion: SCHEMA_VERSION,
        name: 'P',
        side: 'offense',
        format: '5v5',
        formation: 'custom',
        strength: 'balanced',
        players: [],
        tags: [],
        createdAt: 1,
        updatedAt: 1,
      };
      const res = await call(t.app, 'POST', '/api/sync/push', {
        user: u,
        body: {
          schemaVersion: SCHEMA_VERSION,
          changes: [{ id: 'px1', kind: 'play', spaceId, op: 'put', baseVersion: null, data }],
        },
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { rejected: unknown }).rejected;
    }

    it('a removed member is rejected with not-member', async () => {
      const id = await createTeam(alice);
      await addMember(id, bob);
      await call(t.app, 'DELETE', `/api/teams/${id}/members/${bob.id}`, { user: alice, body: {} });
      expect(await pushPlay(bob, id)).toEqual([{ id: 'px1', reason: 'not-member' }]);
    });

    it('a member of a deleted team is rejected with not-member', async () => {
      const id = await createTeam(alice);
      await addMember(id, bob);
      await call(t.app, 'DELETE', `/api/teams/${id}`, { user: alice, body: {} });
      expect(await pushPlay(bob, id)).toEqual([{ id: 'px1', reason: 'not-member' }]);
    });
  });
});
