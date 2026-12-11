import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { InviteInfoSchema, InvitePreviewSchema, SpaceInfoSchema } from '@/api/contract';
import type { InviteInfo, SessionUser } from '@/api/contract';
import { invites, memberships, spaces, user } from '../../db/schema';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const carol: SessionUser = { id: 'u-carol', name: 'Carol', email: 'carol@example.com' };
const DAY = 24 * 60 * 60 * 1000;

let t: TestApp;
let clock: Date;

beforeEach(async () => {
  t = await createTestApp();
  clock = new Date();
  t.deps.now = () => clock;
  for (const u of [alice, bob, carol]) {
    await t.db.insert(user).values({ id: u.id, name: u.name, email: u.email });
  }
});

async function createTeam(u: SessionUser, name = 'Falcons'): Promise<string> {
  const res = await call(t.app, 'POST', '/api/teams', { user: u, body: { name } });
  return SpaceInfoSchema.parse(await res.json()).id;
}

async function createInvite(teamId: string, u: SessionUser = alice): Promise<InviteInfo> {
  const res = await call(t.app, 'POST', `/api/teams/${teamId}/invites`, { user: u, body: {} });
  expect(res.status).toBe(201);
  return InviteInfoSchema.parse(await res.json());
}

function tokenOf(info: InviteInfo): string {
  return info.url.split('/join/')[1] ?? '';
}

describe('invites', () => {
  it('T-TEAM-30 token stored hashed, never returned by list', async () => {
    const teamId = await createTeam(alice);
    const info = await createInvite(teamId);
    const token = tokenOf(info);
    expect(info.url).toBe(`http://localhost/join/${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(info.expiresAt).getTime()).toBe(clock.getTime() + 7 * DAY);

    const rows = await t.db.select().from(invites);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const res = await call(t.app, 'GET', `/api/teams/${teamId}/invites`, { user: alice });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(token);
    expect(text).not.toContain('/join/');
  });

  it('list returns url empty, only active invites ordered by expiry', async () => {
    const teamId = await createTeam(alice);
    const first = await createInvite(teamId);
    clock = new Date(clock.getTime() + DAY);
    const second = await createInvite(teamId);
    const revoked = await createInvite(teamId);
    await call(t.app, 'DELETE', `/api/teams/${teamId}/invites/${revoked.id}`, { user: alice, body: {} });
    clock = new Date(clock.getTime() + 6.5 * DAY); // first expired, second alive
    const res = await call(t.app, 'GET', `/api/teams/${teamId}/invites`, { user: alice });
    const list = InviteInfoSchema.array().parse(await res.json());
    expect(list.map((i) => i.id)).toEqual([second.id]);
    expect(list[0]?.url).toBe('');
    expect(first.id).not.toBe(second.id);
  });

  it('T-TEAM-31 accept joins as member', async () => {
    const teamId = await createTeam(alice, 'Falcons');
    const token = tokenOf(await createInvite(teamId));
    const prev = await call(t.app, 'GET', `/api/invites/${token}`, { user: bob });
    expect(InvitePreviewSchema.parse(await prev.json())).toEqual({
      teamName: 'Falcons',
      spaceId: teamId,
      alreadyMember: false,
    });
    const res = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} });
    expect(res.status).toBe(200);
    expect(SpaceInfoSchema.parse(await res.json())).toEqual({
      id: teamId,
      kind: 'team',
      name: 'Falcons',
      role: 'member',
      ownerId: alice.id,
    });
    const [m] = await t.db.select().from(memberships).where(eq(memberships.userId, bob.id));
    expect(m).toMatchObject({ spaceId: teamId, role: 'member' });
    const prev2 = await call(t.app, 'GET', `/api/invites/${token}`, { user: bob });
    expect(InvitePreviewSchema.parse(await prev2.json()).alreadyMember).toBe(true);
  });

  it('T-TEAM-32 accept after 7 days gives 410', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    clock = new Date(clock.getTime() + 7 * DAY + 1000);
    const acc = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} });
    expect(acc.status).toBe(410);
    expect(await acc.json()).toMatchObject({ error: 'gone' });
    const prev = await call(t.app, 'GET', `/api/invites/${token}`, { user: bob });
    expect(prev.status).toBe(410);
  });

  it('T-TEAM-33 revoked gives 410', async () => {
    const teamId = await createTeam(alice);
    const info = await createInvite(teamId);
    const token = tokenOf(info);
    const del = await call(t.app, 'DELETE', `/api/teams/${teamId}/invites/${info.id}`, {
      user: alice,
      body: {},
    });
    expect(del.status).toBe(204);
    const again = await call(t.app, 'DELETE', `/api/teams/${teamId}/invites/${info.id}`, {
      user: alice,
      body: {},
    });
    expect(again.status).toBe(204);
    expect((await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} })).status).toBe(
      410,
    );
    expect((await call(t.app, 'GET', `/api/invites/${token}`, { user: bob })).status).toBe(410);
  });

  it('T-TEAM-34 accept twice is idempotent and counts once', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    for (let i = 0; i < 2; i++) {
      const res = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} });
      expect(res.status).toBe(200);
    }
    const [row] = await t.db.select().from(invites);
    expect(row?.uses).toBe(1);
    expect(await t.db.select().from(memberships).where(eq(memberships.userId, bob.id))).toHaveLength(1);
    // the owner accepting their own link changes nothing
    const own = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: alice, body: {} });
    expect(own.status).toBe(200);
    expect(SpaceInfoSchema.parse(await own.json()).role).toBe('owner');
    expect((await t.db.select().from(invites))[0]?.uses).toBe(1);
  });

  it('concurrent accept by the same user counts once', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await t.db.select().from(invites))[0]?.uses).toBe(1);
    expect(await t.db.select().from(memberships).where(eq(memberships.userId, bob.id))).toHaveLength(1);
  });

  it('T-TEAM-35 a member cannot create invites', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} });
    const res = await call(t.app, 'POST', `/api/teams/${teamId}/invites`, { user: bob, body: {} });
    expect(res.status).toBe(403);
    expect((await call(t.app, 'GET', `/api/teams/${teamId}/invites`, { user: bob })).status).toBe(403);
    const info = await createInvite(teamId);
    expect(
      (await call(t.app, 'DELETE', `/api/teams/${teamId}/invites/${info.id}`, { user: bob, body: {} }))
        .status,
    ).toBe(403);
    // a non-member sees 404
    expect(
      (await call(t.app, 'POST', `/api/teams/${teamId}/invites`, { user: carol, body: {} })).status,
    ).toBe(404);
  });

  it('deleted team gives 410 on preview and accept', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    await t.db.update(spaces).set({ deletedAt: clock }).where(eq(spaces.id, teamId));
    expect((await call(t.app, 'GET', `/api/invites/${token}`, { user: bob })).status).toBe(410);
    expect((await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: bob, body: {} })).status).toBe(
      410,
    );
  });

  it('unknown token gives 404', async () => {
    expect((await call(t.app, 'GET', '/api/invites/nope', { user: bob })).status).toBe(404);
    expect((await call(t.app, 'POST', '/api/invites/nope/accept', { user: bob, body: {} })).status).toBe(404);
  });

  it('signed out gives 401', async () => {
    const teamId = await createTeam(alice);
    const token = tokenOf(await createInvite(teamId));
    expect((await call(t.app, 'GET', `/api/invites/${token}`)).status).toBe(401);
    expect((await call(t.app, 'POST', `/api/invites/${token}/accept`, { body: {} })).status).toBe(401);
    expect((await call(t.app, 'GET', `/api/teams/${teamId}/invites`)).status).toBe(401);
  });

  it('cross-team and unknown revoke give 404', async () => {
    const teamA = await createTeam(alice, 'A');
    const teamB = await createTeam(alice, 'B');
    const info = await createInvite(teamA);
    const res = await call(t.app, 'DELETE', `/api/teams/${teamB}/invites/${info.id}`, {
      user: alice,
      body: {},
    });
    expect(res.status).toBe(404);
    expect((await t.db.select().from(invites))[0]?.revokedAt).toBeNull();
    const unknown = await call(t.app, 'DELETE', `/api/teams/${teamA}/invites/missing`, {
      user: alice,
      body: {},
    });
    expect(unknown.status).toBe(404);
  });
});
