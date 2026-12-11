/** First sign-in on a device (migration) and sign-out (FR-ACC-02, FR-SYNC-02). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushRequest, ServerRecord, SessionUser } from '@/api/contract';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { listOutbox } from '@/db/outbox';
import { lineupsRepo, matchupsRepo, playsRepo, settingsRepo, athletesRepo, installsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { ensureSeeded, isUnchangedSample, SEED_VERSION } from '@/db/seed/seed';
import { BANGKOK_IDS } from '@/db/seed/bangkok';
import { SEED_IDS } from '@/db/seed/samplePlays';
import { listSessionSpaces } from '@/db/spaces';
import { makeAthlete, makeInstall, makeLineup, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { DEFAULT_LAYOUT } from '@/domain/wristbandLayout';
import { SCHEMA_VERSION, type Play } from '@/domain/types';
import { OfflineError, type ApiClient } from '../apiClient';
import { afterSignIn, migrateLocalToPersonal } from '../firstSignIn';
import { getSession, refreshSession, resetSession } from '../session';
import { signOut } from '../signOut';
import { createFakeApi } from './fakeApi';

const signOutMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: signOutMock, signIn: { social: vi.fn() } }),
}));

const USER: SessionUser = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';
/** 21 characters, nanoid-shaped: kept as is when moved into an empty account. */
const PORTABLE = 'Abcdefghij0123456789x';

type Fake = ReturnType<typeof createFakeApi>;

function setup(): { api: Fake; pushes: PushRequest[] } {
  const api = createFakeApi({ user: USER });
  const pushes: PushRequest[] = [];
  const push = api.push.bind(api);
  api.push = async (b) => {
    pushes.push(b);
    return push(b);
  };
  return { api, pushes };
}

function offline(api: ApiClient): ApiClient {
  const fail = async (): Promise<never> => {
    throw new OfflineError();
  };
  return { me: api.me, push: fail, pull: fail };
}

/** A record already on the server in the personal space (written by another device). */
function serverRow(api: Fake, r: Partial<ServerRecord> & Pick<ServerRecord, 'id' | 'kind'>): ServerRecord {
  const row: ServerRecord = {
    spaceId: ME,
    data: null,
    schemaVersion: SCHEMA_VERSION,
    originId: null,
    createdBy: USER.id,
    deleted: false,
    ...r,
    version: ++api.state.counter,
  };
  api.state.records.set(row.id, row);
  return row;
}

function remotePlay(api: Fake, id: string, name: string): ServerRecord {
  const { id: _id, ...data } = makePlay(id, { name });
  return serverRow(api, { id, kind: 'play', data: { id, ...data } });
}

async function inSpace(spaceId: string): Promise<{ plays: Play[]; total: number }> {
  const db = getDb();
  const plays = await db.plays.where('spaceId').equals(spaceId).toArray();
  let total = 0;
  for (const t of [db.plays, db.matchups, db.installs, db.athletes, db.lineups] as const) {
    total += await t.where('spaceId').equals(spaceId).count();
  }
  return { plays, total };
}

/** The user's own local content on top of the seeds: a non-portable play, a portable play, a matchup using a
 *  sample, a lineup with an athlete, an install. */
async function addMine(): Promise<void> {
  await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
  await playsRepo.put(makePlay(PORTABLE, { name: 'Portable' }));
  await athletesRepo.put(makeAthlete('a-1'));
  await lineupsRepo.put(makeLineup('l-1', { slots: [{ label: 'X', preset: 'avg', athleteId: 'a-1' }] }));
  await matchupsRepo.put(
    makeMatchup('m-mine', 'p-mine', SEED_IDS.cover2, { name: 'Mine vs C2', offenseLineupId: 'l-1' }),
  );
  await installsRepo.put(makeInstall('i-mine', ['m-mine'], { name: 'Install mine' }));
}

async function flag(userId: string): Promise<unknown> {
  return (await getDb().syncMeta.get(`migrated:${userId}`))?.value;
}

beforeEach(async () => {
  await resetDb();
  resetSession();
  setActiveSpaceId('local');
  signOutMock.mockReset();
  signOutMock.mockResolvedValue(undefined);
});

describe('first sign-in on a device', () => {
  it('T-ACC-20 empty account: local records move with new ids, references intact', async () => {
    await ensureSeeded();
    await addMine();
    const before = await inSpace('local');
    const { api, pushes } = setup();
    await refreshSession(api);

    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME })).toBe('moved');

    expect((await inSpace('local')).total).toBe(0);
    const after = await inSpace(ME);
    expect(after.total).toBe(before.total);
    const db = getDb();
    const all = [
      ...(await db.plays.toArray()),
      ...(await db.matchups.toArray()),
      ...(await db.installs.toArray()),
      ...(await db.athletes.toArray()),
      ...(await db.lineups.toArray()),
    ];
    for (const r of all) {
      expect(r.spaceId).toBe(ME);
      expect(r.id.startsWith('seed-'), r.id).toBe(false);
      expect(['p-mine', 'a-1', 'l-1', 'm-mine', 'i-mine']).not.toContain(r.id);
    }
    // a portable id moves as it is; samples come along (a first account gets its sample plays)
    expect(await db.plays.get(PORTABLE)).toMatchObject({ spaceId: ME, name: 'Portable' });
    const byName = new Map(after.plays.map((p) => [p.name, p]));
    expect(byName.has('Trips Flood')).toBe(true);
    // references follow the new ids
    const m = (await db.matchups.where('spaceId').equals(ME).toArray()).find((x) => x.name === 'Mine vs C2')!;
    expect(m.offensePlayId).toBe(byName.get('Mine')!.id);
    expect((await db.plays.get(m.defensePlayId))?.name).toBe('Cover 2');
    const lineup = await db.lineups.get(m.offenseLineupId!);
    expect(lineup?.spaceId).toBe(ME);
    expect((await db.athletes.get(lineup!.slots[0]!.athleteId!))?.spaceId).toBe(ME);
    const install = (await db.installs.where('spaceId').equals(ME).toArray()).find(
      (i) => i.name === 'Install mine',
    )!;
    expect(install.items[0]!.matchupId).toBe(m.id);
    for (const i of await db.installs.toArray()) {
      for (const it of i.items) expect((await db.matchups.get(it.matchupId))?.spaceId).toBe(ME);
    }
    // every record was queued as a new record and pushed
    const sent = pushes.flatMap((p) => p.changes).filter((c) => c.kind !== 'settings');
    expect(sent).toHaveLength(before.total);
    for (const c of sent) expect(c).toMatchObject({ op: 'put', baseVersion: null, spaceId: ME });
    expect(await listOutbox()).toEqual([]);
    expect([...api.state.records.values()].filter((r) => r.kind !== 'settings')).toHaveLength(before.total);
    expect(await flag(USER.id)).toBeTruthy();
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('moved: wristband picks follow the new ids and unknown ids are dropped', async () => {
    await ensureSeeded();
    await addMine();
    await settingsRepo
      .wristband('local')
      .update({ playIds: [SEED_IDS.mesh, 'p-mine', PORTABLE, 'gone'], layout: DEFAULT_LAYOUT });
    const { api } = setup();
    await refreshSession(api);

    await migrateLocalToPersonal({ api, personalSpaceId: ME });

    const picks = await settingsRepo.wristband(ME).get();
    const db = getDb();
    const names = await Promise.all(picks!.playIds.map(async (id) => (await db.plays.get(id))?.name));
    expect(names).toEqual(['Mesh', 'Mine', 'Portable']);
    for (const id of picks!.playIds) expect((await db.plays.get(id))?.spaceId).toBe(ME);
  });

  it('moved: the local space settings are copied to the personal space and queued', async () => {
    await settingsRepo.update({ defaultFormat: '7v7' });
    await playsRepo.put(makePlay('p-mine'));
    const { api, pushes } = setup();
    await refreshSession(api);

    await migrateLocalToPersonal({ api, personalSpaceId: ME });

    expect((await getDb().spaceSettings.get(ME))?.defaultFormat).toBe('7v7');
    const settings = pushes.flatMap((p) => p.changes).find((c) => c.kind === 'settings');
    expect(settings).toMatchObject({ id: `settings:${ME}`, op: 'put', spaceId: ME });
    expect(api.state.records.get(`settings:${ME}`)?.data).toMatchObject({ defaultFormat: '7v7' });
  });

  it('T-ACC-21 second device asks', async () => {
    await ensureSeeded();
    await addMine();
    const before = await inSpace('local');
    const { api, pushes } = setup();
    remotePlay(api, 'remote-1', 'From other device');
    await refreshSession(api);

    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME })).toBe('needs-choice');

    expect((await inSpace('local')).total).toBe(before.total);
    expect(await listOutbox()).toEqual([]);
    expect(pushes).toEqual([]);
    expect(await flag(USER.id)).toBeUndefined();
    expect(getActiveSpaceId()).toBe('local');
  });

  it('T-ACC-22 merge skips unchanged samples and keeps an edited sample', async () => {
    await ensureSeeded();
    const mesh = await playsRepo.get(SEED_IDS.mesh);
    await playsRepo.put({ ...mesh!, name: 'Mesh (edited)' });
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    const localBefore = await inSpace('local');
    const { api, pushes } = setup();
    remotePlay(api, 'remote-1', 'From other device');
    await refreshSession(api);

    expect(isUnchangedSample((await playsRepo.get(SEED_IDS.smash))!)).toBe(true);
    expect(isUnchangedSample((await playsRepo.get(SEED_IDS.mesh))!)).toBe(false);
    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME, choice: 'merge' })).toBe('merged');

    const names = (await inSpace(ME)).plays.map((p) => p.name).sort();
    expect(names).toEqual(['From other device', 'Mesh (edited)', 'Mine']);
    const db = getDb();
    for (const p of (await inSpace(ME)).plays) {
      if (p.id === 'remote-1') continue;
      expect([SEED_IDS.mesh, 'p-mine']).not.toContain(p.id);
    }
    // unchanged samples stay in local; the moved ones left it
    const localAfter = await inSpace('local');
    expect(localAfter.total).toBe(localBefore.total - 2);
    expect(await db.plays.get(SEED_IDS.smash)).toMatchObject({ spaceId: 'local' });
    expect(await db.plays.get(SEED_IDS.mesh)).toBeUndefined();
    expect(await db.plays.get('p-mine')).toBeUndefined();
    // the moved records were queued as new records
    const sent = pushes.flatMap((p) => p.changes);
    expect(sent.map((c) => (c.data as { name: string }).name).sort()).toEqual(['Mesh (edited)', 'Mine']);
    for (const c of sent) expect(c).toMatchObject({ op: 'put', baseVersion: null });
    expect(await flag(USER.id)).toBeTruthy();
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('merge brings along an unchanged sample that a moved record needs, so references stay valid', async () => {
    await ensureSeeded();
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    await matchupsRepo.put(makeMatchup('m-mine', 'p-mine', SEED_IDS.cover1, { name: 'Mine vs C1' }));
    const { api } = setup();
    remotePlay(api, 'remote-1', 'From other device');
    await refreshSession(api);

    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME, choice: 'merge' })).toBe('merged');

    const db = getDb();
    const m = (await db.matchups.where('spaceId').equals(ME).toArray())[0]!;
    const def = await db.plays.get(m.defensePlayId);
    expect(def).toMatchObject({ spaceId: ME, name: 'Cover 1' });
    expect(def!.id).not.toBe(SEED_IDS.cover1);
    // the sample itself stays in local for the local Bangkok content
    expect(await db.plays.get(SEED_IDS.cover1)).toMatchObject({ spaceId: 'local' });
    expect(await listOutbox()).toEqual([]);
    expect(api.state.records.get(m.id)?.deleted).toBe(false);
  });

  it('merge keeps the account settings and the personal wristband picks', async () => {
    await ensureSeeded();
    await settingsRepo.update({ defaultFormat: '7v7' });
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    await settingsRepo.wristband('local').update({ playIds: ['p-mine'], layout: DEFAULT_LAYOUT });
    await settingsRepo.wristband(ME).update({ playIds: ['remote-1'], layout: DEFAULT_LAYOUT });
    const { api, pushes } = setup();
    remotePlay(api, 'remote-1', 'From other device');
    serverRow(api, { id: `settings:${ME}`, kind: 'settings', data: { defaultFormat: '5v5' } });
    await refreshSession(api);

    await migrateLocalToPersonal({ api, personalSpaceId: ME, choice: 'merge' });

    expect((await getDb().spaceSettings.get(ME))?.defaultFormat).toBe('5v5');
    expect(pushes.flatMap((p) => p.changes).some((c) => c.kind === 'settings')).toBe(false);
    expect((await settingsRepo.wristband(ME).get())?.playIds).toEqual(['remote-1']);
  });

  it('T-ACC-23 drop leaves the account untouched', async () => {
    await ensureSeeded();
    await addMine();
    const before = await inSpace('local');
    const { api, pushes } = setup();
    remotePlay(api, 'remote-1', 'From other device');
    const serverBefore = structuredClone([...api.state.records.entries()]);
    await refreshSession(api);

    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME, choice: 'drop' })).toBe('dropped');

    expect([...api.state.records.entries()]).toEqual(serverBefore);
    expect(pushes).toEqual([]);
    expect((await inSpace('local')).total).toBe(before.total);
    expect(await listOutbox()).toEqual([]);
    expect(await flag(USER.id)).toBeTruthy();
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('nothing to migrate: an empty local space marks the user migrated', async () => {
    const { api } = setup();
    await refreshSession(api);
    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME })).toBe('nothing');
    expect(await flag(USER.id)).toBeTruthy();
    expect(getActiveSpaceId()).toBe(ME);
  });

  it('offline: the migration fails without changing anything and runs again later', async () => {
    await playsRepo.put(makePlay('p-mine'));
    const { api } = setup();
    await refreshSession(api);
    await expect(migrateLocalToPersonal({ api: offline(api), personalSpaceId: ME })).rejects.toThrow();
    expect((await inSpace('local')).total).toBe(1);
    expect(await flag(USER.id)).toBeUndefined();
    expect(getActiveSpaceId()).toBe('local');
  });

  it('afterSignIn runs the migration once per user and device', async () => {
    await playsRepo.put(makePlay('p-mine'));
    const { api } = setup();
    await refreshSession(api);
    expect(await afterSignIn(api)).toEqual({ personalSpaceId: ME, result: 'moved' });
    setActiveSpaceId('local');
    await playsRepo.put(makePlay('p-later'));
    expect(await afterSignIn(api)).toEqual({ personalSpaceId: ME, result: 'already' });
    expect(await getDb().plays.get('p-later')).toMatchObject({ spaceId: 'local' });
  });

  it('T-ACC-28 signing in again on a migrated device leaves `local` for the personal space', async () => {
    const { api } = setup();
    await refreshSession(api);
    expect(await afterSignIn(api)).toEqual({ personalSpaceId: ME, result: 'nothing' });
    setActiveSpaceId('local'); // e.g. the session ended and the user signed in again
    expect(await afterSignIn(api)).toEqual({ personalSpaceId: ME, result: 'already' });
    expect(getActiveSpaceId()).toBe(ME);

    // a team space the user picked stays picked
    setActiveSpaceId('team1');
    expect(await afterSignIn(api)).toEqual({ personalSpaceId: ME, result: 'already' });
    expect(getActiveSpaceId()).toBe('team1');
  });
});

describe('seeding', () => {
  it('T-ACC-26 seed never writes into a synced space', async () => {
    setActiveSpaceId(ME);
    expect((await ensureSeeded()).seeded).toBe(true);
    const db = getDb();
    expect((await inSpace(ME)).total).toBe(0);
    expect((await inSpace('local')).total).toBeGreaterThan(0);
    expect(await listOutbox()).toEqual([]);

    // an older device row: seed upgrades still only touch local, even when a synced record holds a seed id
    await db.plays.clear();
    await db.matchups.clear();
    await db.installs.clear();
    const app = (await db.settings.get('app'))!;
    await db.settings.put({ ...app, seedVersion: 1 });
    await db.plays.put({ ...makePlay(BANGKOK_IDS.spy, { name: 'Pulled' }), spaceId: ME });
    expect((await ensureSeeded()).seeded).toBe(false);
    expect(await db.plays.get(BANGKOK_IDS.spy)).toMatchObject({ spaceId: ME, name: 'Pulled' });
    expect((await inSpace(ME)).total).toBe(1);
    expect(await listOutbox()).toEqual([]);
    expect(getActiveSpaceId()).toBe(ME);
  });
});

describe('sign-out', () => {
  async function signedInWithData(): Promise<Fake> {
    const { api } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p-local'));
    expect(await migrateLocalToPersonal({ api, personalSpaceId: ME })).toBe('moved');
    return api;
  }

  it('T-ACC-24 sign-out with unpushed changes asks first', async () => {
    const api = await signedInWithData();
    await playsRepo.put(makePlay('p-unpushed'));
    expect(await listOutbox(ME)).toHaveLength(1);

    expect(await signOut({ api: offline(api), dropUnpushed: false })).toBe('has-unpushed');

    expect(await getDb().plays.get('p-unpushed')).toMatchObject({ spaceId: ME });
    expect(await listOutbox(ME)).toHaveLength(1);
    expect(getSession().status).toBe('signed-in');
    expect(await getDb().syncMeta.get('session')).toBeDefined();
    expect(signOutMock).not.toHaveBeenCalled();
    expect(getActiveSpaceId()).toBe(ME);

    expect(await signOut({ api: offline(api), dropUnpushed: true })).toBe('done');
    expect(await getDb().plays.get('p-unpushed')).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
    expect(getSession()).toEqual({ status: 'signed-out' });
  });

  it('sign-out pushes pending changes first', async () => {
    const api = await signedInWithData();
    await playsRepo.put(makePlay('p-late'));
    expect(await signOut({ api, dropUnpushed: false })).toBe('done');
    expect(api.state.records.get('p-late')).toMatchObject({ spaceId: ME, deleted: false });
  });

  it('T-ACC-25 sign-out removes synced data and returns to local', async () => {
    await ensureSeeded();
    const api = await signedInWithData();
    const db = getDb();
    await settingsRepo.update({ defaultFormat: '7v7' });
    await settingsRepo.wristband(ME).update({ playIds: [], layout: DEFAULT_LAYOUT });
    // another account's pending work left on the device, and local data kept by a drop elsewhere
    await db.spaces.put({ id: 'sp-u2', kind: 'personal', name: 'Other', role: 'owner', ownerId: 'u2' });
    await db.plays.put({ ...makePlay('p-u2'), spaceId: 'sp-u2' });
    await db.outbox.add({
      recordId: 'p-u2',
      kind: 'play',
      spaceId: 'sp-u2',
      op: 'put',
      baseVersion: null,
      queuedAt: 1,
    });
    await db.syncMeta.put({ key: 'cursors:u2', value: { 'sp-u2': 3 } });
    await db.plays.put({ ...makePlay('p-kept-local'), spaceId: 'local' });
    signOutMock.mockRejectedValueOnce(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await signOut({ api, dropUnpushed: false })).toBe('done');
    warn.mockRestore();

    expect((await inSpace(ME)).total).toBe(0);
    expect(await db.spaces.get(ME)).toBeUndefined();
    expect(await db.spaceSettings.get(ME)).toBeUndefined();
    expect(await db.syncMeta.get('session')).toBeUndefined();
    expect(await db.syncMeta.get('cursors:u1')).toBeUndefined();
    expect(await db.syncMeta.get('migrated:u1')).toBeUndefined();
    expect((await db.settings.get('app'))?.ui.wristbandBySpace?.[ME]).toBeUndefined();
    // other accounts' data and local data stay
    expect(await db.plays.get('p-u2')).toMatchObject({ spaceId: 'sp-u2' });
    expect(await listOutbox('sp-u2')).toHaveLength(1);
    expect(await db.syncMeta.get('cursors:u2')).toBeDefined();
    expect(await db.plays.get('p-kept-local')).toMatchObject({ spaceId: 'local' });
    // signed out, back in local, nothing re-seeded
    expect(signOutMock).toHaveBeenCalled();
    expect(getSession()).toEqual({ status: 'signed-out' });
    expect(getActiveSpaceId()).toBe('local');
    expect((await db.settings.get('app'))?.seedVersion).toBe(SEED_VERSION);
    expect((await ensureSeeded()).seeded).toBe(false);
    expect((await inSpace('local')).total).toBe(1);
  });

  it('a refresh in flight when signOut runs cannot undo it', async () => {
    const api = await signedInWithData();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: ApiClient = {
      ...api,
      me: async () => {
        await gate;
        return api.me();
      },
    };
    const pending = refreshSession(slow);
    expect(await signOut({ api, dropUnpushed: false })).toBe('done');
    release();
    await pending;
    expect(getSession()).toEqual({ status: 'signed-out' });
    expect(await getDb().syncMeta.get('session')).toBeUndefined();
    expect(await getDb().spaces.count()).toBe(0);
  });
});

describe('another account on the same device', () => {
  it("T-ACC-27 signing in as another account removes the previous account's synced data unless it has unpushed changes", async () => {
    const db = getDb();
    // user u2's data, left behind by an expired session (no sign-out)
    await db.spaces.bulkPut([
      { id: 'sp-u2', kind: 'personal', name: 'Other', role: 'owner', ownerId: 'u2' },
      { id: 'team-u2', kind: 'team', name: 'Đội của u2', role: 'member', ownerId: 'u9' },
    ]);
    await db.plays.bulkPut([
      { ...makePlay('p-u2'), spaceId: 'sp-u2' },
      { ...makePlay('p-team'), spaceId: 'team-u2' },
    ]);
    await db.spaceSettings.put({ spaceId: 'sp-u2', defaultFormat: '7v7' });
    await db.outbox.add({
      recordId: 'p-team',
      kind: 'play',
      spaceId: 'team-u2',
      op: 'put',
      baseVersion: 2,
      queuedAt: 1,
    });
    await db.syncMeta.bulkPut([
      { key: 'cursors:u2', value: { 'sp-u2': 4, 'team-u2': 2 } },
      { key: 'migrated:u2', value: true },
    ]);
    await settingsRepo.wristband('sp-u2').update({ playIds: ['p-u2'], layout: DEFAULT_LAYOUT });
    await db.plays.put({ ...makePlay('p-local'), spaceId: 'local' });

    const { api } = setup();
    await refreshSession(api);
    const out = await afterSignIn(api);
    expect(out?.personalSpaceId).toBe(ME);

    // without pending work: gone
    expect(await db.plays.get('p-u2')).toBeUndefined();
    expect(await db.spaces.get('sp-u2')).toBeUndefined();
    expect(await db.spaceSettings.get('sp-u2')).toBeUndefined();
    expect((await db.settings.get('app'))?.ui.wristbandBySpace?.['sp-u2']).toBeUndefined();
    // with pending work: kept untouched, but not listed for this session and never synced by it
    expect(await db.plays.get('p-team')).toMatchObject({ spaceId: 'team-u2' });
    expect(await db.spaces.get('team-u2')).toBeDefined();
    expect(await listOutbox('team-u2')).toHaveLength(1);
    expect((await db.syncMeta.get('cursors:u2'))?.value).toEqual({ 'team-u2': 2 });
    expect((await listSessionSpaces()).map((s) => s.id)).toEqual([ME]);
    expect(api.state.records.has('p-team')).toBe(false);
    // the local playbook moved into the new account as usual
    expect(await db.plays.get('p-local')).toBeUndefined();
    expect((await inSpace(ME)).total).toBe(1);
  });

  it('forgets an account completely once none of its spaces is left', async () => {
    const db = getDb();
    await db.spaces.put({ id: 'sp-u2', kind: 'personal', name: 'Other', role: 'owner', ownerId: 'u2' });
    await db.plays.put({ ...makePlay('p-u2'), spaceId: 'sp-u2' });
    await db.syncMeta.bulkPut([
      { key: 'cursors:u2', value: { 'sp-u2': 4 } },
      { key: 'migrated:u2', value: true },
    ]);
    const { api } = setup();
    await refreshSession(api);
    await afterSignIn(api);
    expect(await db.syncMeta.get('cursors:u2')).toBeUndefined();
    expect(await db.syncMeta.get('migrated:u2')).toBeUndefined();
    expect(await db.plays.count()).toBe(0);
  });
});
