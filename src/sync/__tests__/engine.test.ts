/** Sync engine against the in-memory fake server (FR-SYNC-05, FR-SYNC-06, FR-SYNC-07). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushChange, PushRequest, ServerRecord, SpaceInfo } from '@/api/contract';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { listOutbox } from '@/db/outbox';
import { athletesRepo, installsRepo, lineupsRepo, matchupsRepo, playsRepo, settingsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { makeAthlete, makeInstall, makeLineup, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { SCHEMA_VERSION, type Play } from '@/domain/types';
import { ApiHttpError, OfflineError } from '../apiClient';
import { createSyncEngine, type SyncNotice } from '../engine';
import { refreshSession } from '../session';
import { createFakeApi } from './fakeApi';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(), signIn: { social: vi.fn() } }),
}));

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';
const TEAM: SpaceInfo = { id: 'team1', kind: 'team', name: 'Đội A', role: 'member', ownerId: 'other' };

let seq = 0;
const newId = () => `new-${++seq}`;

type Fake = ReturnType<typeof createFakeApi>;

function setup(pageSize?: number) {
  const api = createFakeApi({ user: USER, pageSize });
  const notices: SyncNotice[] = [];
  const engine = createSyncEngine({ api, now: () => 5000, newId, notify: (n) => notices.push(n) });
  return { api, engine, notices };
}

/** Another device (same user) writes through the fake server. */
async function remote(api: Fake, change: PushRequest['changes'][number]): Promise<number> {
  const res = await api.push({ schemaVersion: SCHEMA_VERSION, changes: [change] });
  expect(res.rejected).toEqual([]);
  return res.accepted[0]!.version;
}

/** A server row set directly (bypasses push rules: other users, other spaces, any order). */
function serverRow(api: Fake, r: Partial<ServerRecord> & Pick<ServerRecord, 'id' | 'kind'>): ServerRecord {
  const row: ServerRecord = {
    spaceId: ME,
    data: null,
    schemaVersion: SCHEMA_VERSION,
    originId: null,
    createdBy: USER.id,
    deleted: false,
    ...r,
    version: r.version ?? ++api.state.counter,
  };
  api.state.counter = Math.max(api.state.counter, row.version);
  api.state.records.set(row.id, row);
  return row;
}

async function localPlay(id: string): Promise<Play & { version?: number; syncError?: string }> {
  const p = await getDb().plays.get(id);
  if (!p) throw new Error(`no local play ${id}`);
  return p;
}

beforeEach(async () => {
  await resetDb();
  seq = 0;
  setActiveSpaceId(ME);
});

describe('sync engine', () => {
  it('T-SYNC-70 push then pull round-trip sets versions', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    serverRow(api, { id: 'p2', kind: 'play', data: makePlay('p2', { name: 'Other device' }) });

    const out = await engine.syncNow();

    expect(out).toEqual({ ok: true, pushed: 1, pulled: 2, conflicts: 0 });
    expect((await localPlay('p1')).version).toBe(api.state.records.get('p1')!.version);
    const p2 = await localPlay('p2');
    expect(p2).toMatchObject({ name: 'Other device', spaceId: ME, createdBy: 'u1', version: 1 });
    expect(await listOutbox()).toEqual([]);
    expect((await getDb().syncMeta.get('cursors:u1'))?.value).toEqual({ [ME]: api.state.counter });

    expect(await engine.syncNow()).toEqual({ ok: true, pushed: 0, pulled: 0, conflicts: 0 });
  });

  it('T-SYNC-71 stale edit becomes a "(xung đột)" copy and the original returns from the server', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    const v2 = await remote(api, {
      id: 'p1',
      kind: 'play',
      spaceId: ME,
      op: 'put',
      baseVersion: v1,
      data: makePlay('p1', { name: 'Server' }),
    });
    await playsRepo.put({ ...(await localPlay('p1')), name: 'Local' });

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, conflicts: 1 });
    expect(await localPlay('p1')).toMatchObject({ name: 'Server', version: v2 });
    const copy = await localPlay('new-1');
    expect(copy).toMatchObject({ name: 'Local (xung đột)', spaceId: ME });
    expect(copy.version).toBe(api.state.records.get('new-1')!.version);
    expect(api.state.records.get('new-1')!.data).toMatchObject({ name: 'Local (xung đột)' });
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'conflict-copy', names: ['Local (xung đột)'] });
  });

  it('T-SYNC-72 edit of a record deleted elsewhere survives as a copy', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    await remote(api, { id: 'p1', kind: 'play', spaceId: ME, op: 'delete', baseVersion: v1 });
    await playsRepo.put({ ...(await localPlay('p1')), name: 'Local' });

    await engine.syncNow();

    expect(await getDb().plays.get('p1')).toBeUndefined();
    expect(api.state.records.get('p1')!.deleted).toBe(true);
    expect(await localPlay('new-1')).toMatchObject({ name: 'Local (xung đột)' });
    expect(api.state.records.get('new-1')!.deleted).toBe(false);
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'conflict-copy', names: ['Local (xung đột)'] });
  });

  it('T-SYNC-73 delete of an edited record is dropped and the record comes back', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    const v2 = await remote(api, {
      id: 'p1',
      kind: 'play',
      spaceId: ME,
      op: 'put',
      baseVersion: v1,
      data: makePlay('p1', { name: 'Server' }),
    });
    await playsRepo.remove('p1');

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, conflicts: 1 });
    expect(await localPlay('p1')).toMatchObject({ name: 'Server', version: v2 });
    expect(api.state.records.get('p1')!.deleted).toBe(false);
    expect(await getDb().plays.count()).toBe(1);
    expect(await listOutbox()).toEqual([]);
  });

  it('T-SYNC-74 rejected new record keeps syncError and is not pushed again', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await athletesRepo.put(makeAthlete('a1'));
    await engine.syncNow();
    const v1 = ((await getDb().athletes.get('a1')) as { version?: number }).version!;
    await remote(api, { id: 'a1', kind: 'athlete', spaceId: ME, op: 'delete', baseVersion: v1 });
    await lineupsRepo.put(
      makeLineup('l1', { name: 'L', slots: [{ label: 'X', preset: 'avg', athleteId: 'a1' }] }),
    );

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, conflicts: 1 });
    expect((await getDb().lineups.get('l1'))?.syncError).toBe('missing-ref');
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['l1']);
    expect(notices).toContainEqual({ kind: 'rejected', names: ['L'] });
    expect(api.state.records.has('l1')).toBe(false);

    const push = vi.spyOn(api, 'push');
    expect(await engine.syncNow()).toMatchObject({ ok: true, pushed: 0 });
    expect(push).not.toHaveBeenCalled();

    // editing the record clears the error, so it goes out again
    await lineupsRepo.put({ ...(await getDb().lineups.get('l1'))!, name: 'L2' });
    expect((await getDb().lineups.get('l1'))?.syncError).toBeUndefined();
    await engine.syncNow();
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]![0].changes.map((c) => c.id)).toEqual(['l1']);
  });

  it('T-SYNC-74b hidden matchup/install pointing at a deleted play: missing-ref is quiet and not retried (D-81)', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    await playsRepo.put(makePlay('p2'));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    await remote(api, { id: 'p1', kind: 'play', spaceId: ME, op: 'delete', baseVersion: v1 });
    await matchupsRepo.put(makeMatchup('m1', 'p1', 'p2', { name: 'M' }));
    await installsRepo.put(makeInstall('i1', ['m1'], { name: 'I' }));

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true });
    expect(notices.filter((n) => n.kind === 'rejected')).toEqual([]);
    // the records keep their local data; the error marker stops them from being pushed again
    expect(await getDb().matchups.get('m1')).toMatchObject({ name: 'M', syncError: 'missing-ref' });
    expect(await getDb().installs.get('i1')).toMatchObject({ name: 'I', syncError: 'missing-ref' });
    expect(api.state.records.has('m1')).toBe(false);
    const push = vi.spyOn(api, 'push');
    expect(await engine.syncNow()).toMatchObject({ ok: true, pushed: 0 });
    expect(push).not.toHaveBeenCalled();
    expect(notices.filter((n) => n.kind === 'rejected')).toEqual([]);

    // editing the record is a new attempt
    await matchupsRepo.put({ ...(await getDb().matchups.get('m1'))!, name: 'M2' });
    expect((await getDb().matchups.get('m1'))?.syncError).toBeUndefined();
  });

  it('T-SYNC-90 offline: install edited, then a new matchup added to it → matchup goes first, both accepted', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    await playsRepo.put(makePlay('p2'));
    await installsRepo.put(makeInstall('i1', [], { name: 'Install' }));
    await engine.syncNow();
    // offline: the install's outbox row is queued first and keeps its seq when the matchup is added to it
    await installsRepo.put({ ...(await getDb().installs.get('i1'))!, name: 'Install 2' });
    await matchupsRepo.put(makeMatchup('m1', 'p1', 'p2', { name: 'M' }));
    await installsRepo.put({
      ...(await getDb().installs.get('i1'))!,
      items: makeInstall('i1', ['m1']).items,
    });
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['i1', 'm1']);
    const push = vi.spyOn(api, 'push');

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, pushed: 2, conflicts: 0 });
    expect(push.mock.calls[0]![0].changes.map((c) => c.id)).toEqual(['m1', 'i1']);
    expect((await getDb().installs.get('i1'))?.syncError).toBeUndefined();
    expect(api.state.records.get('i1')!.data).toMatchObject({
      name: 'Install 2',
      items: [{ matchupId: 'm1' }],
    });
    expect(await listOutbox()).toEqual([]);
    expect(notices.filter((n) => n.kind === 'rejected')).toEqual([]);
  });

  it('push order: puts by dependency (plays, athletes, lineups, matchups, installs, settings), then deletes in reverse', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    // queued in the worst order: referrers before what they reference, deletes before puts
    const db = getDb();
    const del = (recordId: string, kind: PushChange['kind']) =>
      db.outbox.add({ recordId, kind, spaceId: ME, op: 'delete', baseVersion: null, queuedAt: 1 });
    for (const [id, kind] of [
      ['pX', 'play'],
      ['aX', 'athlete'],
      ['lX', 'lineup'],
      ['mX', 'matchup'],
      ['iX', 'install'],
    ] as const)
      await del(id, kind);
    await installsRepo.put(makeInstall('i2', ['m2']));
    await settingsRepo.update({ defaultFormat: '7v7' });
    await matchupsRepo.put(makeMatchup('m2', 'p2', 'p2', { offenseLineupId: 'l2' }));
    await lineupsRepo.put(makeLineup('l2', { slots: [{ label: 'X', preset: 'avg', athleteId: 'a2' }] }));
    await athletesRepo.put(makeAthlete('a2'));
    await playsRepo.put(makePlay('p2'));
    const push = vi.spyOn(api, 'push');

    const out = await engine.syncNow();

    expect(push.mock.calls[0]![0].changes.map((c) => `${c.op}:${c.id}`)).toEqual([
      'put:p2',
      'put:a2',
      'put:l2',
      'put:m2',
      'put:i2',
      `put:settings:${ME}`,
      'delete:iX',
      'delete:mX',
      'delete:lX',
      'delete:aX',
      'delete:pX',
    ]);
    expect(out).toMatchObject({ ok: true, conflicts: 0 });
    expect(await listOutbox()).toEqual([]);
  });

  it('missing-ref whose target was accepted in the same push, or is still queued, is retried, not marked', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    await engine.syncNow();
    const real = api.push.bind(api);

    // a server that applies the batch in another order: the install is refused, the matchup accepted
    await matchupsRepo.put(makeMatchup('m1', 'p1', 'p1', { name: 'M' }));
    await installsRepo.put(makeInstall('i1', ['m1'], { name: 'I1' }));
    api.push = (b) => real({ ...b, changes: [...b.changes].reverse() });
    expect(await engine.syncNow()).toMatchObject({ ok: true, conflicts: 1 });
    expect((await getDb().installs.get('i1'))?.syncError).toBeUndefined();
    expect(api.state.records.has('i1')).toBe(true);

    // the referenced matchup did not go out with the install: the install waits for it
    await matchupsRepo.put(makeMatchup('m2', 'p1', 'p1', { name: 'M2' }));
    await installsRepo.put(makeInstall('i2', ['m2'], { name: 'I2' }));
    let held = true;
    api.push = (b) => {
      const changes = held ? b.changes.filter((c) => c.id !== 'm2') : b.changes;
      held = false;
      return real({ ...b, changes });
    };
    expect(await engine.syncNow()).toMatchObject({ ok: true });
    expect((await getDb().installs.get('i2'))?.syncError).toBeUndefined();
    expect((await listOutbox()).map((r) => r.recordId).sort()).toEqual(['i2', 'm2']);
    expect(await engine.syncNow()).toMatchObject({ ok: true, pushed: 2, conflicts: 0 });
    expect(api.state.records.has('i2')).toBe(true);
    expect(await listOutbox()).toEqual([]);
    expect(notices.filter((n) => n.kind === 'rejected')).toEqual([]);
  });

  it('T-SYNC-75 id-taken re-keys and pushes again', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    serverRow(api, { id: 'taken1', kind: 'play', spaceId: 'sp-someone', data: {}, createdBy: 'x' });
    await playsRepo.put(makePlay('taken1', { name: 'Mine' }));
    await matchupsRepo.put(makeMatchup('m1', 'taken1', 'taken1', { name: 'M' }));
    await settingsRepo.wristband(ME).update({ playIds: ['taken1', 'p9'] });

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true });
    expect(await getDb().plays.get('taken1')).toBeUndefined();
    expect(await localPlay('new-1')).toMatchObject({ name: 'Mine', spaceId: ME });
    const m1 = await getDb().matchups.get('m1');
    expect(m1).toMatchObject({ offensePlayId: 'new-1', defensePlayId: 'new-1' });
    expect(m1?.syncError).toBeUndefined();
    expect(api.state.records.get('new-1')).toMatchObject({ spaceId: ME, deleted: false });
    expect(api.state.records.get('m1')?.data).toMatchObject({ offensePlayId: 'new-1' });
    expect(api.state.records.get('taken1')!.spaceId).toBe('sp-someone');
    expect(await listOutbox()).toEqual([]);
    expect((await settingsRepo.wristband(ME).get())?.playIds).toEqual(['new-1', 'p9']);
  });

  it('T-SYNC-76 update-required keeps the outbox and raises the update prompt', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    api.push = async () => {
      throw new ApiHttpError(426, 'update-required');
    };

    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'update-required' });
    expect((await listOutbox()).map((r) => [r.recordId, r.op, r.baseVersion])).toEqual([['p1', 'put', null]]);
    expect(notices).toEqual([{ kind: 'update-required', names: [] }]);
  });

  it('409 server-outdated (server older than the app) keeps the outbox, no update prompt', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    api.pull = async () => {
      throw new ApiHttpError(409, 'conflict', 'server-outdated');
    };
    api.push = async () => {
      throw new ApiHttpError(409, 'conflict', 'server-outdated');
    };

    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'server-outdated' });
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['p1']);
    expect(notices).toEqual([]);
  });

  it('T-SYNC-77 newer schemaVersion record is not stored', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    serverRow(api, {
      id: 'future',
      kind: 'play',
      schemaVersion: SCHEMA_VERSION + 1,
      data: { ...makePlay('future'), name: 'Future' },
    });
    serverRow(api, { id: 'p2', kind: 'play', data: makePlay('p2') });

    await engine.syncNow();

    expect(await getDb().plays.get('future')).toBeUndefined();
    expect(await getDb().plays.get('p2')).toBeDefined();
    expect(notices).toContainEqual({ kind: 'update-required', names: ['Future'] });
    // the cursor stays below the skipped record, so it is fetched again after the app updates
    expect((await getDb().syncMeta.get('cursors:u1'))?.value).toEqual({ [ME]: 0 });

    notices.length = 0;
    await engine.syncNow();
    expect(await getDb().plays.get('future')).toBeUndefined();
    expect(notices).toContainEqual({ kind: 'update-required', names: ['Future'] });
  });

  it('T-SYNC-78 pages with a matchup before its plays all land', async () => {
    const { api, engine } = setup(1);
    await refreshSession(api);
    serverRow(api, { id: 'm1', kind: 'matchup', data: makeMatchup('m1', 'o1', 'd1') });
    serverRow(api, { id: 'o1', kind: 'play', data: makePlay('o1') });
    serverRow(api, { id: 'd1', kind: 'play', data: makePlay('d1', { side: 'defense' }) });

    const out = await engine.syncNow();

    expect(out).toEqual({ ok: true, pushed: 0, pulled: 3, conflicts: 0 });
    expect(await getDb().matchups.get('m1')).toMatchObject({ offensePlayId: 'o1', version: 1 });
    expect((await getDb().plays.bulkGet(['o1', 'd1'])).map((p) => p?.version)).toEqual([2, 3]);
    expect((await getDb().syncMeta.get('cursors:u1'))?.value).toEqual({ [ME]: 3 });
  });

  it('T-SYNC-79 a space missing from pull is removed locally with a notice', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    serverRow(api, { id: 'synced', kind: 'play', spaceId: TEAM.id, data: makePlay('synced') });
    await refreshSession(api);
    await getDb().plays.put({ ...makePlay('l1'), spaceId: 'local' });
    await playsRepo.put(makePlay('p1'));
    await engine.syncNow();
    setActiveSpaceId(TEAM.id);
    await playsRepo.put(makePlay('t1', { name: 'Pending' }));
    await settingsRepo.wristband(TEAM.id).update({ playIds: ['t1'] });
    api.state.spaces = api.state.spaces.filter((s) => s.id !== TEAM.id);

    const out = await engine.syncNow();

    expect(out).toEqual({ ok: true, pushed: 0, pulled: 0, conflicts: 1 }); // t1: not-member
    expect(await getDb().plays.where('spaceId').equals(TEAM.id).count()).toBe(0);
    expect(await getDb().plays.get('p1')).toBeDefined();
    expect(await getDb().plays.get('l1')).toBeDefined();
    // the unpushed team play survives as a personal copy, pushed in the next sync
    const copies = await getDb()
      .plays.where('spaceId')
      .equals(ME)
      .filter((p) => p.originId === 't1')
      .toArray();
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ name: 'Pending (bản của tôi)', createdBy: 'u1' });
    expect(copies[0]!.syncError).toBeUndefined();
    expect((await listOutbox()).map((r) => [r.recordId, r.spaceId])).toEqual([[copies[0]!.id, ME]]);
    expect(await getDb().spaces.get(TEAM.id)).toBeUndefined();
    expect(await settingsRepo.wristband(TEAM.id).get()).toBeUndefined();
    expect(notices).toContainEqual({ kind: 'space-removed', names: ['Đội A'] });
    expect(notices).toContainEqual({ kind: 'own-copy', names: ['Pending (bản của tôi)'] });
    expect(getActiveSpaceId()).toBe(ME);
    expect((await getDb().syncMeta.get('cursors:u1'))?.value).not.toHaveProperty(TEAM.id);

    await engine.syncNow();
    expect(api.state.records.get(copies[0]!.id)).toMatchObject({ spaceId: ME, deleted: false });
    expect(await listOutbox()).toEqual([]);
  });

  it('a pull that lists no space at all removes nothing', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    serverRow(api, { id: 'synced', kind: 'play', spaceId: TEAM.id, data: makePlay('synced') });
    await refreshSession(api);
    await engine.syncNow();
    const real = api.pull;
    api.pull = async (b) => ({ ...(await real(b)), spaces: [] });

    expect(await engine.syncNow()).toMatchObject({ ok: true });

    expect(await getDb().plays.get('synced')).toBeDefined();
    expect(await getDb().spaces.get(TEAM.id)).toBeDefined();
    expect(notices.filter((n) => n.kind === 'space-removed')).toEqual([]);
  });

  it('the personal space is never removed, even when the server stops listing it', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    await engine.syncNow();
    await playsRepo.put({ ...(await localPlay('p1')), name: 'Pending' });
    const real = api.pull;
    api.pull = async (b) => {
      const res = await real(b);
      return { ...res, spaces: res.spaces.filter((s) => s.id !== ME) };
    };

    await engine.syncNow();

    expect(await localPlay('p1')).toMatchObject({ name: 'Pending', spaceId: ME });
    expect(await getDb().spaces.get(ME)).toBeDefined();
    expect(notices).toContainEqual({ kind: 'rejected', names: ['Coach'] });
    expect(notices.filter((n) => n.kind === 'space-removed')).toEqual([]);
  });

  it("T-SYNC-82 another account's spaces and outbox are untouched by sync", async () => {
    const db = getDb();
    const A = 'sp-uA';
    await db.spaces.put({ id: A, kind: 'personal', name: 'Alice', role: 'owner', ownerId: 'uA' });
    await db.plays.bulkPut([
      { ...makePlay('a1', { name: 'Synced' }), spaceId: A, version: 4, createdBy: 'uA' },
      { ...makePlay('a2', { name: 'Unpushed' }), spaceId: A },
    ]);
    await db.outbox.add({
      recordId: 'a2',
      kind: 'play',
      spaceId: A,
      op: 'put',
      baseVersion: null,
      queuedAt: 1,
    });
    await db.syncMeta.put({ key: 'cursors:uA', value: { [A]: 4 } });
    const before = { plays: await db.plays.toArray(), outbox: await db.outbox.toArray() };

    const { api, engine, notices } = setup(); // signs in as u1
    await refreshSession(api);
    const push = vi.spyOn(api, 'push');
    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true });
    expect(push).not.toHaveBeenCalled();
    expect(await db.plays.toArray()).toEqual(before.plays);
    expect(await db.outbox.toArray()).toEqual(before.outbox);
    expect(await db.spaces.get(A)).toBeDefined();
    expect((await db.syncMeta.get('cursors:uA'))?.value).toEqual({ [A]: 4 });
    expect((await db.syncMeta.get('cursors:u1'))?.value).toEqual({ [ME]: 0 });
    expect(notices).toEqual([]);
  });

  it('T-SYNC-83 a push whose response was lost does not create a conflict copy', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    const real = api.push;
    api.push = async (b) => {
      await real(b);
      throw new OfflineError();
    };
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'offline' });
    expect(api.state.records.get('p1')?.version).toBe(1);
    api.push = real;

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true });
    expect(await getDb().plays.count()).toBe(1);
    expect(await localPlay('p1')).toMatchObject({ name: 'Trips', version: 1 });
    expect(await listOutbox()).toEqual([]);
    expect(api.state.records.size).toBe(1);
    expect(notices.filter((n) => n.kind === 'conflict-copy')).toEqual([]);
  });

  it('a refused delete of a team record brings it back and names it in the notice', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    serverRow(api, {
      id: 't1',
      kind: 'play',
      spaceId: TEAM.id,
      createdBy: 'other',
      data: makePlay('t1', { name: 'Theirs' }),
    });
    await refreshSession(api);
    await engine.syncNow();
    setActiveSpaceId(TEAM.id);
    await playsRepo.remove('t1');

    await engine.syncNow();

    expect(await localPlay('t1')).toMatchObject({ name: 'Theirs', spaceId: TEAM.id });
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'rejected', names: ['Theirs'] });
  });

  it('T-SYNC-80 pulled tombstone deletes locally and queues nothing', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    await remote(api, { id: 'p1', kind: 'play', spaceId: ME, op: 'delete', baseVersion: v1 });

    const out = await engine.syncNow();

    expect(out).toEqual({ ok: true, pushed: 0, pulled: 1, conflicts: 0 });
    expect(await getDb().plays.get('p1')).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
  });

  it('T-SYNC-81 an edit made during a push is pushed next time with the accepted version as base', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'First' }));
    const real = api.push;
    const sent: PushRequest[] = [];
    api.push = async (b) => {
      sent.push(structuredClone(b));
      const res = await real(b);
      if (sent.length === 1) await playsRepo.put({ ...(await localPlay('p1')), name: 'Edited' });
      return res;
    };

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, pushed: 2 });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.changes[0]).toMatchObject({ id: 'p1', baseVersion: null });
    expect(sent[1]!.changes[0]).toMatchObject({ id: 'p1', baseVersion: 1 });
    expect(api.state.records.get('p1')).toMatchObject({ version: 2, data: { name: 'Edited' } });
    expect(await localPlay('p1')).toMatchObject({ name: 'Edited', version: 2 });
    expect(await listOutbox()).toEqual([]);
  });

  it('a delete accepted with version 0 while the record was re-created is pushed next as a create', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await getDb().plays.put({ ...makePlay('p1'), spaceId: ME }); // never synced: no version, no row
    await playsRepo.remove('p1');
    expect((await listOutbox()).map((r) => [r.op, r.baseVersion])).toEqual([['delete', null]]);
    const real = api.push;
    const sent: PushRequest[] = [];
    api.push = async (b) => {
      sent.push(structuredClone(b));
      const res = await real(b);
      if (sent.length === 1) await playsRepo.put(makePlay('p1', { name: 'Back' }));
      return res;
    };

    await engine.syncNow();

    expect(sent.map((b) => b.changes.map((c) => [c.op, c.baseVersion]))).toEqual([
      [['delete', null]],
      [['put', null]],
    ]);
    expect(api.state.records.get('p1')).toMatchObject({ deleted: false, data: { name: 'Back' } });
    expect(await localPlay('p1')).toMatchObject({ name: 'Back', version: 1 });
    expect(await listOutbox()).toEqual([]);
  });

  it('a record accepted by the server but deleted locally during the push comes back on pull', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Kept' }));
    const real = api.push;
    api.push = async (b) => {
      const res = await real(b);
      await playsRepo.remove('p1');
      return res;
    };

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, pushed: 1 });
    expect(await localPlay('p1')).toMatchObject({ name: 'Kept', version: 1 });
    expect(await listOutbox()).toEqual([]);
  });

  it('a pulled record with a pending local edit keeps the edit until the push resolves it', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1', { name: 'Trips' }));
    await engine.syncNow();
    const v1 = (await localPlay('p1')).version!;
    await remote(api, {
      id: 'p1',
      kind: 'play',
      spaceId: ME,
      op: 'put',
      baseVersion: v1,
      data: makePlay('p1', { name: 'Server' }),
    });
    const real = api.pull;
    api.pull = async (b) => {
      await playsRepo.put({ ...(await localPlay('p1')), name: 'Local' });
      return real(b);
    };

    await engine.syncNow();

    expect(await localPlay('p1')).toMatchObject({ name: 'Local', version: v1 });
    expect((await listOutbox()).map((r) => [r.recordId, r.baseVersion])).toEqual([['p1', v1]]);

    api.pull = real;
    await engine.syncNow();
    expect(await localPlay('p1')).toMatchObject({ name: 'Server' });
    expect(await localPlay('new-1')).toMatchObject({ name: 'Local (xung đột)' });
  });

  it('forbidden edit of a team matchup becomes a "(bản của tôi)" copy with its plays in the personal space', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    const team = { spaceId: TEAM.id, createdBy: 'other' };
    serverRow(api, { id: 'o1', kind: 'play', data: makePlay('o1', { name: 'O' }), ...team });
    serverRow(api, { id: 'd1', kind: 'play', data: makePlay('d1', { name: 'D' }), ...team });
    const tm = serverRow(api, {
      id: 'tm',
      kind: 'matchup',
      data: makeMatchup('tm', 'o1', 'd1', { name: 'Team M' }),
      ...team,
    });
    await refreshSession(api);
    await engine.syncNow();
    setActiveSpaceId(TEAM.id);
    await matchupsRepo.put({ ...(await getDb().matchups.get('tm'))!, name: 'Mine' });
    expect((await listOutbox()).map((r) => [r.recordId, r.baseVersion])).toEqual([['tm', tm.version]]);

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, conflicts: 1 });
    expect(await getDb().matchups.get('tm')).toMatchObject({ name: 'Team M', spaceId: TEAM.id });
    const mine = await getDb().matchups.where('spaceId').equals(ME).toArray();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ name: 'Mine (bản của tôi)', originId: 'tm' });
    const plays = await getDb().plays.where('spaceId').equals(ME).toArray();
    expect(plays.map((p) => p.originId).sort()).toEqual(['d1', 'o1']);
    expect(plays.map((p) => p.id).sort()).toEqual([mine[0]!.offensePlayId, mine[0]!.defensePlayId].sort());
    expect(api.state.records.get(mine[0]!.id)).toMatchObject({ spaceId: ME, deleted: false });
    expect(mine[0]!.version).toBe(api.state.records.get(mine[0]!.id)!.version);
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'own-copy', names: ['Mine (bản của tôi)'] });
  });

  it('forbidden edit of a team lineup copies it with its athletes into the personal space', async () => {
    const { api, engine, notices } = setup();
    api.state.spaces.push(TEAM);
    const team = { spaceId: TEAM.id, createdBy: 'other' };
    serverRow(api, { id: 'ta', kind: 'athlete', data: makeAthlete('ta', { name: 'Ann' }), ...team });
    const slots = [{ label: 'X', preset: 'avg' as const, athleteId: 'ta' }];
    serverRow(api, {
      id: 'tl',
      kind: 'lineup',
      data: makeLineup('tl', { name: 'Starters', slots }),
      ...team,
    });
    await refreshSession(api);
    await engine.syncNow();
    setActiveSpaceId(TEAM.id);
    await lineupsRepo.put({ ...(await getDb().lineups.get('tl'))!, name: 'Mine' });

    await engine.syncNow();

    expect(await getDb().lineups.get('tl')).toMatchObject({ name: 'Starters' });
    const [lineup] = await getDb().lineups.where('spaceId').equals(ME).toArray();
    const [athlete] = await getDb().athletes.where('spaceId').equals(ME).toArray();
    expect(lineup).toMatchObject({ name: 'Mine (bản của tôi)', originId: 'tl', createdBy: 'u1' });
    expect(athlete).toMatchObject({ name: 'Ann', originId: 'ta' });
    expect(lineup!.slots[0]!.athleteId).toBe(athlete!.id);
    expect(api.state.records.get(lineup!.id)).toMatchObject({ spaceId: ME, deleted: false });
    expect(api.state.records.get(athlete!.id)).toMatchObject({ spaceId: ME, deleted: false });
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'own-copy', names: ['Mine (bản của tôi)'] });
  });

  it('forbidden edit with no personal space keeps the record with syncError', async () => {
    const { api, engine } = setup();
    api.state.spaces = [TEAM];
    serverRow(api, {
      id: 't1',
      kind: 'play',
      spaceId: TEAM.id,
      createdBy: 'other',
      data: makePlay('t1', { name: 'Theirs' }),
    });
    await refreshSession(api);
    await engine.syncNow();
    setActiveSpaceId(TEAM.id);
    await playsRepo.put({ ...(await localPlay('t1')), name: 'Mine' });

    await engine.syncNow();

    expect(await localPlay('t1')).toMatchObject({ name: 'Mine', syncError: 'forbidden' });
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['t1']);
  });

  it('stale settings keep the server copy with a rejected notice and no copy', async () => {
    const { api, engine, notices } = setup();
    await refreshSession(api);
    await settingsRepo.update({ defaultFormat: '7v7' });
    await engine.syncNow();
    const v1 = (await getDb().spaceSettings.get(ME))?.version;
    expect(v1).toBe(1);
    await remote(api, {
      id: `settings:${ME}`,
      kind: 'settings',
      spaceId: ME,
      op: 'put',
      baseVersion: v1!,
      data: { defaultFormat: '5v5' },
    });
    await settingsRepo.update({ defaultFormat: 'custom' });

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, conflicts: 1 });
    expect(await getDb().spaceSettings.get(ME)).toMatchObject({ defaultFormat: '5v5', version: 2 });
    expect(await getDb().plays.count()).toBe(0);
    expect(await listOutbox()).toEqual([]);
    expect(notices).toContainEqual({ kind: 'rejected', names: ['Cài đặt sân'] });
  });

  it('pushes more than 200 changes in batches', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.bulkPut(Array.from({ length: 201 }, (_, i) => makePlay(`p${i}`)));
    const push = vi.spyOn(api, 'push');

    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true, pushed: 201 });
    expect(push.mock.calls.map((c) => c[0].changes.length)).toEqual([200, 1]);
    expect(await listOutbox()).toEqual([]);
  });

  it('offline, server errors, 401 and a signed-out device map to outcomes and keep the outbox', async () => {
    const { api, engine } = setup();
    const push = vi.spyOn(api, 'push');
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'signed-out' });
    expect(push).not.toHaveBeenCalled();

    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    push.mockRejectedValueOnce(new OfflineError());
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'offline' });
    push.mockRejectedValueOnce(new ApiHttpError(500, 'bad-request', 'boom'));
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'error', message: 'boom' });
    push.mockRejectedValueOnce(new ApiHttpError(409, 'conflict', 'something else'));
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'error', message: 'something else' });
    api.state.user = null;
    expect(await engine.syncNow()).toEqual({ ok: false, reason: 'signed-out' });
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['p1']);
  });

  it('concurrent syncNow calls share one run', async () => {
    const { api, engine } = setup();
    await refreshSession(api);
    await playsRepo.put(makePlay('p1'));
    const push = vi.spyOn(api, 'push');

    const a = engine.syncNow();
    const b = engine.syncNow();
    expect(b).toBe(a);
    await a;
    expect(push).toHaveBeenCalledTimes(1);
    const c = engine.syncNow();
    expect(c).not.toBe(a);
    await c;
  });
});
