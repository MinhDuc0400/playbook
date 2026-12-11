import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  InviteInfoSchema,
  MeResponseSchema,
  PublicShareSchema,
  PushResponseSchema,
  ShareInfoSchema,
  SpaceInfoSchema,
} from '@/api/contract';
import type { PublicShare, PushChange, SessionUser, ShareInfo } from '@/api/contract';
import { createDefaultSettings } from '@/domain/defaults';
import { SCHEMA_VERSION } from '@/domain/types';
import type { Install, Matchup, Play } from '@/domain/types';
import { shares, spaces } from '../../db/schema';
import { call, createTestApp } from '../../test/client';
import type { TestApp } from '../../test/client';

const alice: SessionUser = { id: 'u-alice', name: 'Alice', email: 'alice@example.com' };
const bob: SessionUser = { id: 'u-bob', name: 'Bob', email: 'bob@example.com' };
const carol: SessionUser = { id: 'u-carol', name: 'Carol', email: 'carol@example.com' };
const dave: SessionUser = { id: 'u-dave', name: 'Dave', email: 'dave@example.com' };

let t: TestApp;

beforeEach(async () => {
  t = await createTestApp();
});

// ---------- setup through the real routes ----------

async function createTeam(owner: SessionUser, name = 'Falcons'): Promise<string> {
  const res = await call(t.app, 'POST', '/api/teams', { user: owner, body: { name } });
  expect(res.status).toBe(201);
  return SpaceInfoSchema.parse(await res.json()).id;
}

async function join(teamId: string, owner: SessionUser, u: SessionUser): Promise<void> {
  const inv = await call(t.app, 'POST', `/api/teams/${teamId}/invites`, { user: owner, body: {} });
  expect(inv.status).toBe(201);
  const token = InviteInfoSchema.parse(await inv.json()).url.split('/join/')[1] ?? '';
  const res = await call(t.app, 'POST', `/api/invites/${token}/accept`, { user: u, body: {} });
  expect(res.status).toBe(200);
}

async function personalSpace(u: SessionUser): Promise<string> {
  const res = await call(t.app, 'GET', '/api/me', { user: u });
  const space = MeResponseSchema.parse(await res.json()).spaces.find((s) => s.kind === 'personal');
  if (!space) throw new Error('no personal space');
  return space.id;
}

/** Pushes puts (version map returned so tests can delete later). */
async function push(u: SessionUser, changes: PushChange[]): Promise<Record<string, number>> {
  const res = await call(t.app, 'POST', '/api/sync/push', {
    user: u,
    body: { schemaVersion: SCHEMA_VERSION, changes },
  });
  expect(res.status).toBe(200);
  const body = PushResponseSchema.parse(await res.json());
  expect(body.rejected).toEqual([]);
  return Object.fromEntries(body.accepted.map((a) => [a.id, a.version]));
}

function put(
  spaceId: string,
  kind: PushChange['kind'],
  data: object,
  id = (data as { id?: string }).id ?? '',
): PushChange {
  return { id, kind, spaceId, op: 'put', baseVersion: null, data };
}

function play(id: string, side: Play['side'] = 'offense'): Play {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `Play ${id}`,
    side,
    format: '5v5',
    formation: 'Trips',
    strength: 'balanced',
    players: [
      {
        id: 's1',
        role: side === 'offense' ? 'WR' : 'CB',
        label: side === 'offense' ? 'X' : 'CB1',
        start: { x: 3, y: side === 'offense' ? -1 : 5 },
        actions: [],
      },
    ],
    tags: [],
    notes: `notes ${id}`,
    createdAt: 1,
    updatedAt: 1,
  };
}

function matchup(
  id: string,
  offensePlayId: string,
  defensePlayId: string,
  extra: Partial<Matchup> = {},
): Matchup {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `Matchup ${id}`,
    offensePlayId,
    offenseFlipped: false,
    defensePlayId,
    defenseFlip: 'auto',
    overrides: [],
    anticipation: 0.5,
    ballSpot: { x: 0, yardLine: 20 },
    seed: 7,
    noise: false,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function install(id: string, items: Install['items']): Install {
  return { id, schemaVersion: SCHEMA_VERSION, name: `Install ${id}`, items, createdAt: 1, updatedAt: 1 };
}

const stats = {
  speed: 7.7,
  accel: 1.3,
  cutLoss: 0.31,
  reaction: 0.27,
  iq: 0.83,
  hands: 0.91,
  ballSkills: 0.77,
  release: 0.41,
  accuracy: 0.87,
  armRange: 43,
  eyeDiscipline: 0.61,
};

function athlete(id: string, name: string) {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name,
    preset: 'custom',
    stats,
    positions: ['WR'],
    createdAt: 1,
    updatedAt: 1,
  };
}

function lineup(id: string, side: Play['side'], slots: { label: string; athleteId?: string }[]) {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `Lineup ${id}`,
    side,
    format: '5v5',
    slots,
    createdAt: 1,
    updatedAt: 1,
  };
}

async function createShare(
  u: SessionUser,
  body: { spaceId: string; kind: 'plays' | 'install'; recordIds: string[]; title: string },
): Promise<ShareInfo> {
  const res = await call(t.app, 'POST', '/api/shares', { user: u, body });
  expect(res.status).toBe(201);
  return ShareInfoSchema.parse(await res.json());
}

async function readPublic(id: string): Promise<{ status: number; text: string; res: Response }> {
  const res = await call(t.app, 'GET', `/api/shares/${id}`); // signed out
  return { status: res.status, text: await res.text(), res };
}

async function readPublicOk(id: string): Promise<PublicShare> {
  const r = await readPublic(id);
  expect(r.status).toBe(200);
  return PublicShareSchema.parse(JSON.parse(r.text));
}

async function myShares(u: SessionUser): Promise<ShareInfo[]> {
  const res = await call(t.app, 'GET', '/api/shares', { user: u });
  expect(res.status).toBe(200);
  return ShareInfoSchema.array().parse(await res.json());
}

function revoke(u: SessionUser, id: string): Promise<Response> {
  return call(t.app, 'DELETE', `/api/shares/${id}`, { user: u, body: {} });
}

/** Team owned by alice with bob as member and two plays + one matchup + one install, all by alice. */
async function teamWithInstall(): Promise<string> {
  const team = await createTeam(alice);
  await join(team, alice, bob);
  await push(alice, [
    put(team, 'play', play('o1')),
    put(team, 'play', play('d1', 'defense')),
    put(team, 'matchup', matchup('m1', 'o1', 'd1')),
    put(
      team,
      'install',
      install('inst-1', [{ id: 'i1', matchupId: 'm1', order: 1, coachNote: 'watch the flat' }]),
    ),
  ]);
  return team;
}

// ---------- tests ----------

describe('share links (FR-SHR-01..04)', () => {
  it('T-SHR-01 create a plays share and read it signed out', async () => {
    const team = await createTeam(alice);
    await join(team, alice, bob);
    await push(bob, [put(team, 'play', play('p1')), put(team, 'play', play('p2'))]);

    const info = await createShare(bob, {
      spaceId: team,
      kind: 'plays',
      recordIds: ['p2', 'p1'],
      title: '  Red zone  ',
    });
    expect(info).toMatchObject({
      spaceId: team,
      kind: 'plays',
      recordIds: ['p2', 'p1'],
      title: 'Red zone',
      createdBy: bob.id,
    });
    expect(info.id).toMatch(/^[A-Za-z0-9_-]{21,}$/);
    expect(info.url).toBe(`http://localhost/s/${info.id}`);
    expect(Number.isNaN(Date.parse(info.createdAt))).toBe(false);

    const r = await readPublic(info.id);
    expect(r.status).toBe(200);
    expect(r.res.headers.get('cache-control')).toBe('no-store');
    const body = PublicShareSchema.parse(JSON.parse(r.text));
    expect(body.title).toBe('Red zone');
    expect(body.kind).toBe('plays');
    expect(body.plays).toEqual([play('p2'), play('p1')]);
    expect(body.matchups).toEqual([]);
    expect(body.install).toBeNull();
    const defaults = createDefaultSettings();
    expect(body.field).toEqual({ fields: defaults.fields, defaultFormat: defaults.defaultFormat });
    // the public view never names who made the link
    expect(r.text).not.toContain(bob.id);
  });

  it('T-SHR-02 install share includes its matchups and plays', async () => {
    const team = await teamWithInstall();
    const settings = createDefaultSettings();
    const fields = { ...settings.fields, '5v5': { ...settings.fields['5v5'], width: 27 } };
    await push(alice, [
      put(team, 'settings', { fields, defaultFormat: '7v7' }, `settings:${team}`),
      put(team, 'play', play('stray')),
    ]);
    const info = await createShare(bob, {
      spaceId: team,
      kind: 'install',
      recordIds: ['inst-1'],
      title: 'Week 1',
    });

    const body = await readPublicOk(info.id);
    expect(body.kind).toBe('install');
    expect(body.install).toEqual({
      id: 'inst-1',
      schemaVersion: SCHEMA_VERSION,
      name: 'Install inst-1',
      items: [{ id: 'i1', matchupId: 'm1', order: 1, coachNote: 'watch the flat' }],
      createdAt: 1,
      updatedAt: 1,
    });
    const { overrides: _o, ...m1Public } = matchup('m1', 'o1', 'd1');
    expect(body.matchups).toEqual([m1Public]);
    expect(body.plays).toEqual([play('o1'), play('d1', 'defense')]);
    expect(body.field).toEqual({ fields, defaultFormat: '7v7' });
  });

  it('T-SHR-03 privacy: install with named athletes, lineups and overrides → the serialized response contains no athlete name, no "stats", no lineup id, no "overrides", "presets", "tuning", "routePriors"', async () => {
    const team = await createTeam(alice);
    await join(team, alice, bob);
    const defaults = createDefaultSettings();
    await push(alice, [
      put(
        team,
        'settings',
        {
          fields: defaults.fields,
          defaultFormat: '5v5',
          presets: defaults.presets,
          tuning: defaults.tuning,
          routePriors: defaults.routePriors,
        },
        `settings:${team}`,
      ),
      put(team, 'athlete', athlete('ath-1', 'Zephyrine Quackenbush')),
      put(team, 'athlete', athlete('ath-2', 'Bartholomew Oyelaran')),
      put(team, 'lineup', lineup('lineup-off-77', 'offense', [{ label: 'X', athleteId: 'ath-1' }])),
      put(team, 'lineup', lineup('lineup-def-88', 'defense', [{ label: 'CB1', athleteId: 'ath-2' }])),
      put(team, 'play', play('o1')),
      put(team, 'play', play('d1', 'defense')),
      put(
        team,
        'matchup',
        matchup('m1', 'o1', 'd1', {
          offenseLineupId: 'lineup-off-77',
          defenseLineupId: 'lineup-def-88',
          overrides: [{ side: 'offense', label: 'X', preset: 'good', stats: { speed: 9.9 } }],
        }),
      ),
      put(team, 'install', install('inst-1', [{ id: 'i1', matchupId: 'm1', order: 1 }])),
    ]);
    const info = await createShare(bob, {
      spaceId: team,
      kind: 'install',
      recordIds: ['inst-1'],
      title: 'Week 1',
    });

    const r = await readPublic(info.id);
    expect(r.status).toBe(200);
    const body = PublicShareSchema.parse(JSON.parse(r.text));
    expect(body.matchups).toHaveLength(1);
    expect(body.plays).toHaveLength(2);
    const serialized = JSON.stringify(body);
    expect(serialized).toBe(r.text);
    for (const forbidden of [
      'Zephyrine Quackenbush',
      'Zephyrine',
      'Bartholomew Oyelaran',
      'Oyelaran',
      'ath-1',
      'ath-2',
      '"stats"',
      'lineup-off-77',
      'lineup-def-88',
      '"overrides"',
      '"presets"',
      '"tuning"',
      '"routePriors"',
      'athleteId',
      'LineupId',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('T-SHR-04 deleted play drops out', async () => {
    const team = await createTeam(alice);
    const versions = await push(alice, [put(team, 'play', play('p1')), put(team, 'play', play('p2'))]);
    const info = await createShare(alice, {
      spaceId: team,
      kind: 'plays',
      recordIds: ['p1', 'p2'],
      title: 'Two',
    });
    expect((await readPublicOk(info.id)).plays).toHaveLength(2);

    await push(alice, [{ id: 'p1', kind: 'play', spaceId: team, op: 'delete', baseVersion: versions.p1! }]);
    const body = await readPublicOk(info.id);
    expect(body.plays).toEqual([play('p2')]);
  });

  it('install share: an item whose matchup was deleted drops out', async () => {
    const team = await createTeam(alice);
    const versions = await push(alice, [
      put(team, 'play', play('o1')),
      put(team, 'play', play('d1', 'defense')),
      put(team, 'matchup', matchup('m1', 'o1', 'd1')),
      put(team, 'matchup', matchup('m2', 'o1', 'd1')),
      put(
        team,
        'install',
        install('inst-1', [
          { id: 'i1', matchupId: 'm1', order: 1 },
          { id: 'i2', matchupId: 'm2', order: 2 },
        ]),
      ),
    ]);
    const info = await createShare(alice, {
      spaceId: team,
      kind: 'install',
      recordIds: ['inst-1'],
      title: 'I',
    });
    await push(alice, [
      { id: 'm1', kind: 'matchup', spaceId: team, op: 'delete', baseVersion: versions.m1! },
    ]);
    const body = await readPublicOk(info.id);
    expect((body.install as Install).items.map((i) => i.id)).toEqual(['i2']);
    expect((body.matchups as Matchup[]).map((m) => m.id)).toEqual(['m2']);
  });

  it('T-SHR-05 revoked → 404', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    const info = await createShare(alice, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'One' });
    expect((await revoke(alice, info.id)).status).toBe(204);
    const r = await readPublic(info.id);
    expect(r.status).toBe(404);
    expect(r.res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(r.text)).toEqual({ error: 'not-found' });
    expect((await readPublic('no-such-share-id-000000')).status).toBe(404);
  });

  it('revoke twice is idempotent (204 both times)', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    const info = await createShare(alice, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'One' });
    expect((await revoke(alice, info.id)).status).toBe(204);
    const [first] = await t.db.select().from(shares).where(eq(shares.id, info.id));
    expect((await revoke(alice, info.id)).status).toBe(204);
    const [second] = await t.db.select().from(shares).where(eq(shares.id, info.id));
    expect(second?.revokedAt).toEqual(first?.revokedAt);
  });

  it("T-SHR-06 member cannot revoke another member's share, owner can", async () => {
    const team = await createTeam(alice);
    await join(team, alice, bob);
    await join(team, alice, carol);
    await push(bob, [put(team, 'play', play('p1'))]);
    const info = await createShare(bob, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'Bob' });

    const denied = await revoke(carol, info.id);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'forbidden' });
    expect((await readPublic(info.id)).status).toBe(200);

    expect((await revoke(alice, info.id)).status).toBe(204);
    expect((await readPublic(info.id)).status).toBe(404);

    const own = await createShare(bob, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'Bob 2' });
    expect((await revoke(bob, own.id)).status).toBe(204);
    expect((await readPublic(own.id)).status).toBe(404);
  });

  it('revoke by a non-member, or of an unknown share, is 404', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    const info = await createShare(alice, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'One' });
    expect((await revoke(dave, info.id)).status).toBe(404);
    expect((await revoke(alice, 'unknown-share-id-0000000')).status).toBe(404);
    expect((await readPublic(info.id)).status).toBe(200);
  });

  it('T-SHR-07 creator leaves, share still works', async () => {
    const team = await createTeam(alice);
    await join(team, alice, bob);
    await push(bob, [put(team, 'play', play('p1'))]);
    const info = await createShare(bob, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'Bob' });

    const left = await call(t.app, 'POST', `/api/teams/${team}/leave`, { user: bob, body: {} });
    expect(left.status).toBe(204);
    expect((await readPublicOk(info.id)).plays).toEqual([play('p1')]);
    // bob no longer sees it in his list and cannot revoke it; the owner still can
    expect(await myShares(bob)).toEqual([]);
    expect((await revoke(bob, info.id)).status).toBe(404);
    expect((await revoke(alice, info.id)).status).toBe(204);
    expect((await readPublic(info.id)).status).toBe(404);
  });

  it('T-SHR-08 team deleted → 404', async () => {
    const team = await teamWithInstall();
    const info = await createShare(bob, {
      spaceId: team,
      kind: 'install',
      recordIds: ['inst-1'],
      title: 'I',
    });
    expect((await readPublic(info.id)).status).toBe(200);
    const del = await call(t.app, 'DELETE', `/api/teams/${team}`, { user: alice, body: {} });
    expect(del.status).toBe(204);
    expect((await readPublic(info.id)).status).toBe(404);
    expect(await myShares(bob)).toEqual([]);
  });

  it('public read 404s when the space is deleted even if the share row was not revoked', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    const info = await createShare(alice, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'One' });
    await t.db.update(spaces).set({ deletedAt: new Date() }).where(eq(spaces.id, team));
    expect((await readPublic(info.id)).status).toBe(404);
  });

  it('T-SHR-09 ids from another space → 403', async () => {
    const team = await createTeam(alice);
    const mine = await personalSpace(alice);
    await push(alice, [put(team, 'play', play('p1')), put(mine, 'play', play('private-1'))]);
    for (const recordIds of [['private-1'], ['p1', 'private-1']]) {
      const res = await call(t.app, 'POST', '/api/shares', {
        user: alice,
        body: { spaceId: team, kind: 'plays', recordIds, title: 'Mixed' },
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'forbidden' });
    }
    expect(await t.db.select().from(shares)).toEqual([]);
  });

  it('personal space shares work the same way', async () => {
    const mine = await personalSpace(alice);
    await push(alice, [put(mine, 'play', play('p1'))]);
    const info = await createShare(alice, { spaceId: mine, kind: 'plays', recordIds: ['p1'], title: 'Mine' });
    expect((await readPublicOk(info.id)).plays).toEqual([play('p1')]);
  });
});

describe('create share validation', () => {
  async function status(u: SessionUser, body: unknown): Promise<number> {
    return (await call(t.app, 'POST', '/api/shares', { user: u, body })).status;
  }

  it('requires a session and a JSON body', async () => {
    const team = await createTeam(alice);
    expect((await call(t.app, 'POST', '/api/shares', { body: { spaceId: team } })).status).toBe(401);
    const res = await call(t.app, 'POST', '/api/shares', {
      user: alice,
      body: {},
      headers: { 'content-type': 'text/plain' },
    });
    expect(res.status).toBe(415);
  });

  it('a non-member of the space gets 404', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    expect(await status(dave, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'X' })).toBe(404);
    expect(
      await status(alice, { spaceId: 'no-such-space', kind: 'plays', recordIds: ['p1'], title: 'X' }),
    ).toBe(404);
  });

  it('a missing or deleted record id → 400', async () => {
    const team = await createTeam(alice);
    const v = await push(alice, [put(team, 'play', play('p1')), put(team, 'play', play('p2'))]);
    await push(alice, [{ id: 'p2', kind: 'play', spaceId: team, op: 'delete', baseVersion: v.p2! }]);
    expect(await status(alice, { spaceId: team, kind: 'plays', recordIds: ['p1', 'nope'], title: 'X' })).toBe(
      400,
    );
    expect(await status(alice, { spaceId: team, kind: 'plays', recordIds: ['p1', 'p2'], title: 'X' })).toBe(
      400,
    );
  });

  it('kind must match the records', async () => {
    const team = await teamWithInstall();
    await push(alice, [
      put(team, 'install', install('inst-2', [{ id: 'i1', matchupId: 'm1', order: 1 }])),
      put(team, 'athlete', athlete('ath-1', 'Named Person')),
      put(team, 'lineup', lineup('l1', 'offense', [])),
    ]);
    const base = { spaceId: team, title: 'X' };
    // plays share: every id a play
    expect(await status(alice, { ...base, kind: 'plays', recordIds: ['o1', 'm1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'plays', recordIds: ['inst-1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'plays', recordIds: ['ath-1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'plays', recordIds: ['l1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'plays', recordIds: [`settings:${team}`] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'plays', recordIds: [] })).toBe(400);
    // install share: exactly one install id
    expect(await status(alice, { ...base, kind: 'install', recordIds: ['o1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'install', recordIds: ['inst-1', 'inst-2'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'install', recordIds: [] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'matchup', recordIds: ['m1'] })).toBe(400);
    expect(await status(alice, { ...base, kind: 'install', recordIds: ['inst-1'] })).toBe(201);
  });

  it('title is trimmed and 1 to 100 characters', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1'))]);
    const base = { spaceId: team, kind: 'plays', recordIds: ['p1'] };
    for (const title of ['', '   ', 'x'.repeat(101), 5, undefined]) {
      expect(await status(alice, { ...base, title })).toBe(400);
    }
    expect(await status(alice, { ...base, title: 'x'.repeat(100) })).toBe(201);
    const info = await createShare(alice, {
      spaceId: team,
      kind: 'plays',
      recordIds: ['p1'],
      title: ` ${'y'.repeat(100)} `,
    });
    expect(info.title).toBe('y'.repeat(100));
  });

  it('duplicate ids are stored once', async () => {
    const team = await createTeam(alice);
    await push(alice, [put(team, 'play', play('p1')), put(team, 'play', play('p2'))]);
    const info = await createShare(alice, {
      spaceId: team,
      kind: 'plays',
      recordIds: ['p1', 'p2', 'p1'],
      title: 'D',
    });
    expect(info.recordIds).toEqual(['p1', 'p2']);
  });
});

describe('my shares', () => {
  it("lists my live shares newest first, hiding revoked ones, other people's, and spaces I left", async () => {
    const team = await createTeam(alice);
    const other = await createTeam(carol, 'Other');
    await join(team, alice, bob);
    await join(other, carol, bob);
    await push(bob, [put(team, 'play', play('p1')), put(other, 'play', play('q1'))]);
    await push(alice, [put(team, 'play', play('a1'))]);

    let clock = Date.parse('2026-12-01T00:00:00Z');
    t.deps.now = () => new Date(clock);
    const older = await createShare(bob, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'older' });
    clock += 1000;
    const newer = await createShare(bob, { spaceId: team, kind: 'plays', recordIds: ['p1'], title: 'newer' });
    clock += 1000;
    const revoked = await createShare(bob, {
      spaceId: team,
      kind: 'plays',
      recordIds: ['p1'],
      title: 'revoked',
    });
    clock += 1000;
    const inOther = await createShare(bob, {
      spaceId: other,
      kind: 'plays',
      recordIds: ['q1'],
      title: 'other',
    });
    clock += 1000;
    await createShare(alice, { spaceId: team, kind: 'plays', recordIds: ['a1'], title: 'alice' });
    expect((await revoke(bob, revoked.id)).status).toBe(204);

    const list = await myShares(bob);
    expect(list.map((s) => s.id)).toEqual([inOther.id, newer.id, older.id]);
    expect(list[1]).toEqual(newer);
    expect(list[1]?.url).toBe(`http://localhost/s/${newer.id}`);
    expect(list[1]?.createdAt).toBe('2026-12-01T00:00:01.000Z');

    const left = await call(t.app, 'POST', `/api/teams/${other}/leave`, { user: bob, body: {} });
    expect(left.status).toBe(204);
    expect((await myShares(bob)).map((s) => s.id)).toEqual([newer.id, older.id]);
    expect((await myShares(carol)).map((s) => s.id)).toEqual([]);
  });

  it('requires a session', async () => {
    expect((await call(t.app, 'GET', '/api/shares')).status).toBe(401);
  });
});
