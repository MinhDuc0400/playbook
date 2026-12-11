/** Spaces, Dexie v5 and the outbox (FR-SYNC-02, T-SYNC-10..18). */
import { act, renderHook, waitFor } from '@testing-library/react';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { insideRules, templateRuleIds } from '@/domain/areaRules';
import { createDefaultSettings } from '@/domain/defaults';
import { META_KEYS, stripMeta, type Stored } from '@/domain/spaces';
import type { Play } from '@/domain/types';
import { exportAll } from '@/lib/io/exportData';
import { importData } from '@/lib/io/importData';
import { getActiveSpaceId, isSyncedSpace, setActiveSpaceId, useActiveSpaceId } from '../activeSpace';
import { usePlays } from '../hooks';
import { listOutbox, queueChange } from '../outbox';
import { athletesRepo, deletePlay, installsRepo, lineupsRepo, matchupsRepo, playsRepo } from '../repos';
import { FlagDB, getDb, resetDb, STORES_V1, STORES_V2 } from '../schema';
import { BANGKOK_IDS, createBangkokContent, upgradeToPairRead } from '../seed/bangkok';
import { ensureSeeded } from '../seed/seed';
import { makeAthlete, makeInstall, makeLineup, makeMatchup, makePlay } from './fixtures';

const TEAM = 'team-1';

function stored<T extends object>(rec: T, spaceId: string, extra: Partial<Stored<T>> = {}): Stored<T> {
  return { ...rec, spaceId, ...extra } as Stored<T>;
}

beforeEach(async () => {
  localStorage.removeItem('flagbook.space');
  setActiveSpaceId(LOCAL_SPACE_ID);
  await resetDb();
});

describe('active space', () => {
  it('defaults to local, persists in localStorage and tells synced spaces apart', () => {
    localStorage.removeItem('flagbook.space');
    expect(getActiveSpaceId()).toBe('local');
    setActiveSpaceId(TEAM);
    expect(localStorage.getItem('flagbook.space')).toBe(TEAM);
    expect(getActiveSpaceId()).toBe(TEAM);
    expect(isSyncedSpace(TEAM)).toBe(true);
    expect(isSyncedSpace(LOCAL_SPACE_ID)).toBe(false);
  });

  it('useActiveSpaceId and the live-query hooks follow setActiveSpaceId', async () => {
    await getDb().plays.bulkPut([stored(makePlay('lp'), 'local'), stored(makePlay('tp'), TEAM)]);
    const { result } = renderHook(() => ({ space: useActiveSpaceId(), plays: usePlays() }));
    await waitFor(() => expect(result.current.plays?.map((p) => p.id)).toEqual(['lp']));
    act(() => setActiveSpaceId(TEAM));
    expect(result.current.space).toBe(TEAM);
    await waitFor(() => expect(result.current.plays?.map((p) => p.id)).toEqual(['tp']));
  });

  it('stripMeta drops every meta key and keeps the rest', () => {
    const play = makePlay('p1');
    const rec = stored(play, TEAM, { createdBy: 'u1', originId: 'o1', version: 3, syncError: 'invalid' });
    expect(stripMeta(rec)).toEqual(play);
    expect(META_KEYS).toEqual(['spaceId', 'createdBy', 'originId', 'version', 'syncError']);
  });
});

describe('T-SYNC-10 v4→v5 upgrade stamps local and copies settings', () => {
  const names: string[] = [];
  const opened: Dexie[] = [];
  afterEach(async () => {
    opened.splice(0).forEach((d) => d.close());
    await Promise.all(names.splice(0).map((n) => Dexie.delete(n)));
  });

  it('every record gets spaceId local; fields/defaultFormat/presets/tuning/routePriors go to spaceSettings', async () => {
    const name = `flagbook-v5-${Date.now()}`;
    names.push(name);
    const v4 = new Dexie(name);
    v4.version(1).stores(STORES_V1);
    v4.version(2).stores(STORES_V2);
    v4.version(3).stores(STORES_V2);
    v4.version(4).stores(STORES_V2);
    const play = makePlay('p1', { tags: ['quick'] });
    const matchup = makeMatchup('m1', 'p1', 'p1');
    const install = makeInstall('i1', ['m1']);
    const athlete = makeAthlete('a1');
    const lineup = makeLineup('l1');
    const settings = { ...createDefaultSettings(), defaultFormat: '7v7' as const, lastExportAt: 42 };
    await v4.table('plays').put(play);
    await v4.table('matchups').put(matchup);
    await v4.table('installs').put(install);
    await v4.table('athletes').put(athlete);
    await v4.table('lineups').put(lineup);
    await v4.table('settings').put(settings);
    v4.close();

    const db = new FlagDB(name);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(5);
    expect(await db.plays.get('p1')).toEqual({ ...play, spaceId: 'local' });
    expect(await db.matchups.get('m1')).toEqual({ ...matchup, spaceId: 'local' });
    expect(await db.installs.get('i1')).toEqual({ ...install, spaceId: 'local' });
    expect(await db.athletes.get('a1')).toEqual({ ...athlete, spaceId: 'local' });
    expect(await db.lineups.get('l1')).toEqual({ ...lineup, spaceId: 'local' });
    // spaceId is indexed on every record table
    for (const table of [db.plays, db.matchups, db.installs, db.athletes, db.lineups]) {
      expect(await table.where('spaceId').equals('local').count()).toBe(1);
    }
    expect(await db.spaceSettings.get('local')).toEqual({
      spaceId: 'local',
      fields: settings.fields,
      defaultFormat: '7v7',
      presets: settings.presets,
      tuning: settings.tuning,
      routePriors: settings.routePriors,
    });
    // the settings row keeps everything until Task 14.7 switches readers
    expect(await db.settings.get('app')).toEqual(settings);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.spaces.count()).toBe(0);
    expect(await db.syncMeta.count()).toBe(0);
  });
});

describe('T-SYNC-11 list/get only see the active space', () => {
  beforeEach(async () => {
    const db = getDb();
    await db.plays.bulkPut([
      stored(makePlay('lp', { tags: ['a'] }), 'local'),
      stored(makePlay('tp', { tags: ['b'] }), TEAM),
    ]);
    await db.matchups.bulkPut([
      stored(makeMatchup('lm', 'lp', 'lp'), 'local'),
      stored(makeMatchup('tm', 'tp', 'tp'), TEAM),
    ]);
    await db.installs.bulkPut([
      stored(makeInstall('li', ['lm']), 'local'),
      stored(makeInstall('ti', ['tm']), TEAM),
    ]);
    await db.athletes.bulkPut([stored(makeAthlete('la'), 'local'), stored(makeAthlete('ta'), TEAM)]);
    await db.lineups.bulkPut([stored(makeLineup('ll'), 'local'), stored(makeLineup('tl'), TEAM)]);
  });

  it('local sees only local records', async () => {
    expect((await playsRepo.list()).map((p) => p.id)).toEqual(['lp']);
    expect(await playsRepo.count()).toBe(1);
    expect(await playsRepo.get('tp')).toBeUndefined();
    expect((await playsRepo.get('lp'))?.id).toBe('lp');
    expect((await playsRepo.getMany(['tp', 'lp'])).map((p) => p?.id)).toEqual([undefined, 'lp']);
    expect((await playsRepo.listBySide('offense')).map((p) => p.id)).toEqual(['lp']);
    expect((await playsRepo.listByTag('b')).map((p) => p.id)).toEqual([]);
    expect(await playsRepo.allTags()).toEqual(['a']);
    expect((await matchupsRepo.list()).map((m) => m.id)).toEqual(['lm']);
    expect(await matchupsRepo.listByPlay('tp')).toEqual([]);
    expect(await matchupsRepo.countByPlay()).toEqual({ lp: 1 });
    expect((await installsRepo.list()).map((i) => i.id)).toEqual(['li']);
    expect(await installsRepo.listByMatchup('tm')).toEqual([]);
    expect((await athletesRepo.list()).map((a) => a.id)).toEqual(['la']);
    expect((await lineupsRepo.listFor('offense', '5v5')).map((l) => l.id)).toEqual(['ll']);
  });

  it('switching the active space switches what the repos see', async () => {
    setActiveSpaceId(TEAM);
    expect((await playsRepo.list()).map((p) => p.id)).toEqual(['tp']);
    expect(await playsRepo.get('lp')).toBeUndefined();
    expect((await playsRepo.listByTag('b')).map((p) => p.id)).toEqual(['tp']);
    expect(await playsRepo.allTags()).toEqual(['b']);
    expect((await matchupsRepo.listByPlay('tp')).map((m) => m.id)).toEqual(['tm']);
    expect((await installsRepo.listByMatchup('tm')).map((i) => i.id)).toEqual(['ti']);
    expect(await athletesRepo.count()).toBe(1);
    expect((await lineupsRepo.list()).map((l) => l.id)).toEqual(['tl']);
  });

  it('remove does not touch a record of another space', async () => {
    await playsRepo.remove('tp');
    expect(await getDb().plays.get('tp')).toBeDefined();
  });
});

describe('T-SYNC-12 put stamps the active space', () => {
  it('stamps local by default and the active space after a switch; keeps a carried spaceId', async () => {
    await playsRepo.put(makePlay('a'));
    expect((await getDb().plays.get('a'))?.spaceId).toBe('local');

    setActiveSpaceId(TEAM);
    await playsRepo.put(makePlay('b'));
    await athletesRepo.bulkPut([makeAthlete('x')]);
    expect((await getDb().plays.get('b'))?.spaceId).toBe(TEAM);
    expect((await getDb().athletes.get('x'))?.spaceId).toBe(TEAM);

    await playsRepo.put(stored(makePlay('c'), 'other'));
    expect((await getDb().plays.get('c'))?.spaceId).toBe('other');
  });

  it('an edit without meta keeps the stored version, createdBy and originId', async () => {
    setActiveSpaceId(TEAM);
    await getDb().plays.put(stored(makePlay('p'), TEAM, { version: 4, createdBy: 'u1', originId: 'o' }));
    await playsRepo.put(makePlay('p', { name: 'Edited' }));
    expect(await getDb().plays.get('p')).toEqual(
      stored(makePlay('p', { name: 'Edited' }), TEAM, { version: 4, createdBy: 'u1', originId: 'o' }),
    );
  });

  it('a local write never sets version: a stale loaded copy does not roll it back, a new record has none', async () => {
    setActiveSpaceId(TEAM);
    await getDb().plays.put(stored(makePlay('p'), TEAM, { version: 6 }));
    await playsRepo.put(stored(makePlay('p', { name: 'Stale' }), TEAM, { version: 2 }));
    expect((await getDb().plays.get('p'))?.version).toBe(6);
    await playsRepo.put(stored(makePlay('fresh'), TEAM, { version: 9 }));
    expect((await getDb().plays.get('fresh'))?.version).toBeUndefined();
  });
});

describe('T-SYNC-13 synced put writes one outbox row in the same transaction', () => {
  it('queues put with baseVersion null for a new record and the stored version for a synced one', async () => {
    setActiveSpaceId(TEAM);
    await playsRepo.put(makePlay('new'));
    await getDb().matchups.put(stored(makeMatchup('m', 'new', 'new'), TEAM, { version: 7 }));
    await matchupsRepo.put(makeMatchup('m', 'new', 'new', { seed: 9 }));
    const rows = await listOutbox();
    expect(rows.map(({ seq: _s, queuedAt: _q, ...r }) => r)).toEqual([
      { recordId: 'new', kind: 'play', spaceId: TEAM, op: 'put', baseVersion: null },
      { recordId: 'm', kind: 'matchup', spaceId: TEAM, op: 'put', baseVersion: 7 },
    ]);
    expect(rows.every((r) => typeof r.seq === 'number' && typeof r.queuedAt === 'number')).toBe(true);
    expect(await listOutbox(TEAM)).toHaveLength(2);
    expect(await listOutbox('local')).toEqual([]);
  });

  it('queues every kind under its table', async () => {
    setActiveSpaceId(TEAM);
    await athletesRepo.put(makeAthlete('a'));
    await lineupsRepo.put(makeLineup('l'));
    await installsRepo.put(makeInstall('i', []));
    expect((await listOutbox()).map((r) => [r.recordId, r.kind])).toEqual([
      ['a', 'athlete'],
      ['l', 'lineup'],
      ['i', 'install'],
    ]);
  });

  it('an aborted transaction leaves neither the record nor an outbox row', async () => {
    setActiveSpaceId(TEAM);
    const db = getDb();
    await expect(
      db.transaction('rw', db.plays, db.outbox, async () => {
        await playsRepo.put(makePlay('x'));
        expect(await db.outbox.count()).toBe(1);
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await db.plays.get('x')).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
  });
});

describe('T-SYNC-14 local writes never queue', () => {
  it('put, bulkPut, remove and a cascading delete in local add no outbox row', async () => {
    await playsRepo.put(makePlay('p'));
    await playsRepo.bulkPut([makePlay('q')]);
    await matchupsRepo.put(makeMatchup('m', 'p', 'q'));
    await installsRepo.put(makeInstall('i', ['m']));
    await playsRepo.duplicate('q');
    await playsRepo.remove('q');
    await deletePlay('p', { cascade: true });
    expect(await getDb().outbox.count()).toBe(0);
  });
});

describe('T-SYNC-15 coalesce keeps first baseVersion', () => {
  it('two queued changes of one record leave one row with the first baseVersion and the last op', async () => {
    const db = getDb();
    const base = { recordId: 'r', kind: 'play' as const, spaceId: TEAM };
    await db.transaction('rw', db.outbox, (tx) => queueChange(tx, { ...base, op: 'put', baseVersion: 3 }));
    const [first] = await listOutbox();
    await db.transaction('rw', db.outbox, (tx) => queueChange(tx, { ...base, op: 'put', baseVersion: 5 }));
    await db.transaction('rw', db.outbox, (tx) => queueChange(tx, { ...base, op: 'delete', baseVersion: 6 }));
    const rows = await listOutbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ seq: first?.seq, recordId: 'r', op: 'delete', baseVersion: 3 });
  });

  it('repeated edits of a synced record through the repo keep one row', async () => {
    setActiveSpaceId(TEAM);
    await getDb().plays.put(stored(makePlay('p'), TEAM, { version: 3 }));
    await playsRepo.put(makePlay('p', { name: 'One' }));
    await playsRepo.put(makePlay('p', { name: 'Two' }));
    const rows = await listOutbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recordId: 'p', op: 'put', baseVersion: 3 });
  });
});

describe('T-SYNC-16 create then delete offline leaves no outbox row', () => {
  it('the never-pushed put row is dropped together with the record', async () => {
    setActiveSpaceId(TEAM);
    await playsRepo.put(makePlay('p'));
    await playsRepo.put(makePlay('p', { name: 'Edited' }));
    expect(await listOutbox()).toHaveLength(1);
    await playsRepo.remove('p');
    expect(await listOutbox()).toEqual([]);
    expect(await getDb().plays.get('p')).toBeUndefined();
  });
});

describe('T-SYNC-17 edit then delete of a synced record queues one delete with the original baseVersion', () => {
  it('put/4 then remove → one delete row with baseVersion 4', async () => {
    setActiveSpaceId(TEAM);
    await getDb().plays.put(stored(makePlay('p'), TEAM, { version: 4 }));
    await playsRepo.put(makePlay('p', { name: 'Edited' }));
    await playsRepo.remove('p');
    const rows = await listOutbox();
    expect(rows.map(({ seq: _s, queuedAt: _q, ...r }) => r)).toEqual([
      { recordId: 'p', kind: 'play', spaceId: TEAM, op: 'delete', baseVersion: 4 },
    ]);
  });

  it('a cascading play delete in a synced space queues the play, its matchups and the touched installs', async () => {
    setActiveSpaceId(TEAM);
    const db = getDb();
    await db.plays.bulkPut([stored(makePlay('o'), TEAM, { version: 1 }), stored(makePlay('d'), TEAM)]);
    await db.matchups.put(stored(makeMatchup('m', 'o', 'd'), TEAM, { version: 2 }));
    await db.installs.put(stored(makeInstall('i', ['m']), TEAM, { version: 3 }));
    await deletePlay('o', { cascade: true });
    const rows = await listOutbox();
    expect(rows.map((r) => [r.recordId, r.op, r.baseVersion])).toEqual([
      ['i', 'put', 3],
      ['m', 'delete', 2],
      ['o', 'delete', 1],
    ]);
  });
});

describe('T-SYNC-18 export holds only the active space and no meta keys', () => {
  it('exports the active space with meta stripped', async () => {
    const db = getDb();
    const meta = { createdBy: 'u1', originId: 'x', version: 2, syncError: 'invalid' };
    await db.plays.bulkPut([
      stored(makePlay('lp'), 'local'),
      stored(makePlay('tp'), TEAM, meta) as Stored<Play>,
    ]);
    await db.athletes.bulkPut([stored(makeAthlete('la'), 'local'), stored(makeAthlete('ta'), TEAM, meta)]);
    await db.lineups.put(stored(makeLineup('tl'), TEAM, meta));
    await db.matchups.put(stored(makeMatchup('tm', 'tp', 'tp'), TEAM, meta));
    await db.installs.put(stored(makeInstall('li', []), 'local'));

    const local = await exportAll();
    expect(local.data.plays?.map((p) => p.id)).toEqual(['lp']);
    expect(local.data.athletes?.map((a) => a.id)).toEqual(['la']);
    expect(local.data.lineups).toEqual([]);
    expect(local.data.matchups).toEqual([]);
    expect(local.data.installs?.map((i) => i.id)).toEqual(['li']);
    expect(local.data.plays?.[0]).toEqual(makePlay('lp'));

    setActiveSpaceId(TEAM);
    const team = await exportAll();
    expect(team.data.plays?.map((p) => p.id)).toEqual(['tp']);
    expect(team.data.matchups?.map((m) => m.id)).toEqual(['tm']);
    const records = [
      ...(team.data.plays ?? []),
      ...(team.data.athletes ?? []),
      ...(team.data.lineups ?? []),
      ...(team.data.matchups ?? []),
      ...(team.data.installs ?? []),
    ];
    for (const rec of records) {
      for (const k of META_KEYS) expect(Object.keys(rec)).not.toContain(k);
    }
  });
});

describe('seeding is local-only (FR-SYNC-02, FR-DAT-05)', () => {
  it('seeds into local whatever the active space, and never queues', async () => {
    setActiveSpaceId(TEAM);
    expect(await ensureSeeded(1000)).toEqual({ seeded: true });
    expect(await playsRepo.list()).toEqual([]);
    const all = await getDb().plays.toArray();
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((p) => p.spaceId === 'local')).toBe(true);
    expect(await listOutbox()).toEqual([]);
  });

  it('seed upgrades leave a record of another space with a seed id alone', async () => {
    const settings = createDefaultSettings();
    const fresh = createBangkokContent(1000, settings.fields['5v5']).plays.find(
      (p) => p.id === BANGKOK_IDS.rush,
    );
    if (!fresh) throw new Error('fixture: rush play');
    // the Rush play as seeds v2/v3 wrote it (LB/S on the inside template), see seed.test.ts
    const idOf = (label: string) => fresh.players.find((x) => x.label === label)?.id ?? '';
    const mate: Record<string, string> = { LB: idOf('CB2'), S: idOf('CB1') };
    const old: Play = {
      ...fresh,
      players: fresh.players.map((x) => {
        const m = mate[x.label];
        return m ? { ...x, matchRules: insideRules(templateRuleIds(x.id), m) } : x;
      }),
    };
    expect(upgradeToPairRead(old)).not.toBe(old); // a local copy would be upgraded
    await getDb().plays.put(stored(old, TEAM));
    await getDb().settings.put({ ...settings, seedVersion: 3 });
    await ensureSeeded(2000);
    expect(await getDb().plays.get(BANGKOK_IDS.rush)).toEqual(stored(old, TEAM));
  });
});

describe('import writes into the active space (FR-IO-02, FR-SYNC-02)', () => {
  it('stamps the active space; an id held by another space is never moved', async () => {
    await playsRepo.put(makePlay('p'));
    const file = await exportAll();
    setActiveSpaceId(TEAM);
    // a synced space re-keys every imported record (T-SYNC-32), whatever the strategy
    for (const strategy of ['newer', 'copy'] as const) {
      const report = await importData(file, 'merge', strategy);
      expect(report.plays).toEqual({ added: 1, updated: 0, skipped: 0 });
    }
    const team = await playsRepo.list();
    expect(team).toHaveLength(2);
    expect(team.every((p) => p.id !== 'p' && (p as Stored<Play>).spaceId === TEAM)).toBe(true);
    expect((await getDb().plays.get('p'))?.spaceId).toBe('local');
  });
});
