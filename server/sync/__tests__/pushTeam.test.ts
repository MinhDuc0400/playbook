import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { InviteInfoSchema, PushResponseSchema, SpaceInfoSchema } from '@/api/contract';
import type { PushChange, PushResponse, SessionUser } from '@/api/contract';
import { createDefaultSettings } from '@/domain/defaults';
import { SCHEMA_VERSION } from '@/domain/types';
import { records, user } from '../../db/schema';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const carol: SessionUser = { id: 'u-carol', name: 'Carol', email: 'carol@example.com' };

let t: TestApp;
let team: string;

async function createTeam(u: SessionUser): Promise<string> {
  const res = await call(t.app, 'POST', '/api/teams', { user: u, body: { name: 'Falcons' } });
  return SpaceInfoSchema.parse(await res.json()).id;
}

async function join(teamId: string, u: SessionUser): Promise<void> {
  const inv = await call(t.app, 'POST', `/api/teams/${teamId}/invites`, { user: alice, body: {} });
  const token = InviteInfoSchema.parse(await inv.json()).url.split('/join/')[1] ?? '';
  const acc = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: u, body: {} });
  expect(acc.status).toBe(200);
}

beforeEach(async () => {
  t = await createTestApp();
  for (const u of [alice, bob, carol]) {
    await t.db.insert(user).values({ id: u.id, name: u.name, email: u.email });
  }
  team = await createTeam(alice);
  await join(team, bob);
  await join(team, carol);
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

function put(
  id: string,
  data: unknown,
  baseVersion: number | null = null,
  kind: PushChange['kind'] = 'play',
) {
  return { id, kind, spaceId: team, op: 'put' as const, baseVersion, data };
}

function del(id: string, baseVersion: number | null): PushChange {
  return { id, kind: 'play', spaceId: team, op: 'delete', baseVersion };
}

async function push(u: SessionUser, ...changes: PushChange[]): Promise<PushResponse> {
  const res = await call(t.app, 'POST', '/api/sync/push', {
    user: u,
    body: { schemaVersion: SCHEMA_VERSION, changes },
  });
  expect(res.status).toBe(200);
  return PushResponseSchema.parse(await res.json());
}

async function accepted(u: SessionUser, change: PushChange): Promise<number> {
  const res = await push(u, change);
  expect(res.rejected).toEqual([]);
  return res.accepted[0]!.version;
}

async function row(id: string) {
  const [r] = await t.db.select().from(records).where(eq(records.id, id));
  return r!;
}

describe('team write rights on push (FR-TEAM-05)', () => {
  it('T-TEAM-40 member edits own team play', async () => {
    const v1 = await accepted(bob, put('p1', play('p1')));
    expect((await row('p1')).createdBy).toBe(bob.id);
    const v2 = await accepted(bob, put('p1', play('p1', { name: 'Mine v2' }), v1));
    expect(v2).toBeGreaterThan(v1);
    expect((await row('p1')).data).toMatchObject({ name: 'Mine v2' });
    await accepted(bob, del('p1', v2));
    expect((await row('p1')).deleted).toBe(true);
  });

  it('T-TEAM-41 member edit of another’s play → forbidden with current', async () => {
    const v1 = await accepted(alice, put('p1', play('p1')));
    const res = await push(carol, put('p1', play('p1', { name: 'Hijack' }), v1));
    expect(res.accepted).toEqual([]);
    expect(res.rejected).toHaveLength(1);
    const r = res.rejected[0]!;
    expect(r.reason).toBe('forbidden');
    expect(r.current).toMatchObject({ id: 'p1', createdBy: alice.id, version: v1, deleted: false });
    expect(r.current?.data).toMatchObject({ name: 'Play p1' });
    expect((await row('p1')).data).toMatchObject({ name: 'Play p1' });
  });

  it('T-TEAM-42 owner edits anyone’s play, and the member stays createdBy', async () => {
    const v1 = await accepted(bob, put('p1', play('p1')));
    const v2 = await accepted(alice, put('p1', play('p1', { name: 'Owner edit' }), v1));
    const r = await row('p1');
    expect(r.data).toMatchObject({ name: 'Owner edit' });
    expect(r.version).toBe(v2);
    expect(r.createdBy).toBe(bob.id);
    expect(r.updatedBy).toBe(alice.id);
    await accepted(alice, del('p1', v2));
    expect((await row('p1')).createdBy).toBe(bob.id);
  });

  it('T-TEAM-43 member delete of another’s play → forbidden, before stale', async () => {
    const v1 = await accepted(alice, put('p1', play('p1')));
    const fresh = await push(bob, del('p1', v1));
    expect(fresh.rejected[0]?.reason).toBe('forbidden');
    expect(fresh.rejected[0]?.current).toMatchObject({ id: 'p1', version: v1, createdBy: alice.id });
    const stale = await push(bob, del('p1', v1 + 1000));
    expect(stale.rejected[0]?.reason).toBe('forbidden');
    expect((await row('p1')).deleted).toBe(false);
  });

  it('T-TEAM-44 member settings write → forbidden, owner allowed', async () => {
    const id = `settings:${team}`;
    const data = createDefaultSettings();
    const denied = await push(bob, put(id, data, null, 'settings'));
    expect(denied.rejected[0]?.reason).toBe('forbidden');
    const v1 = await accepted(alice, put(id, data, null, 'settings'));
    const again = await push(bob, put(id, data, v1, 'settings'));
    expect(again.rejected[0]?.reason).toBe('forbidden');
    expect(again.rejected[0]?.current).toMatchObject({ id, kind: 'settings', version: v1 });
  });

  it('T-TEAM-45 write to a deleted team → not-member', async () => {
    const v1 = await accepted(bob, put('p1', play('p1')));
    const d = await call(t.app, 'DELETE', `/api/teams/${team}`, { user: alice, body: {} });
    expect(d.status).toBeLessThan(300);
    for (const u of [alice, bob]) {
      const res = await push(u, put('p1', play('p1', { name: 'late' }), v1), put('p2', play('p2')));
      expect(res.accepted).toEqual([]);
      expect(res.rejected.map((r) => r.reason)).toEqual(['not-member', 'not-member']);
    }
  });

  it('T-TEAM-45 a removed member gets not-member', async () => {
    const rm = await call(t.app, 'DELETE', `/api/teams/${team}/members/${bob.id}`, {
      user: alice,
      body: {},
    });
    expect(rm.status).toBeLessThan(300);
    const res = await push(bob, put('p1', play('p1')));
    expect(res.rejected[0]?.reason).toBe('not-member');
  });

  it('T-TEAM-46 createdBy cannot be spoofed by the client', async () => {
    const spoof = { ...play('p1'), createdBy: alice.id };
    const res = await call(t.app, 'POST', '/api/sync/push', {
      user: bob,
      body: {
        schemaVersion: SCHEMA_VERSION,
        changes: [{ ...put('p1', spoof), createdBy: alice.id, updatedBy: alice.id }],
      },
    });
    const body = PushResponseSchema.parse(await res.json());
    expect(body.rejected).toEqual([]);
    const r = await row('p1');
    expect(r.createdBy).toBe(bob.id);
    // an update by the owner with a spoofed createdBy leaves the stored one unchanged
    const v2 = await accepted(alice, {
      ...put('p1', { ...play('p1', { name: 'x' }), createdBy: alice.id }, r.version),
      createdBy: alice.id,
    } as PushChange);
    const after = await row('p1');
    expect(after.version).toBe(v2);
    expect(after.createdBy).toBe(bob.id);
    // a member cannot claim another's record by spoofing createdBy on it
    const claim = await push(carol, put('p1', { ...play('p1'), createdBy: carol.id }, v2));
    expect(claim.rejected[0]?.reason).toBe('forbidden');
  });
});
