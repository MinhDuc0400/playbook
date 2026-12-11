/** Import into the active space (FR-IO-02, FR-IO-03, FR-SYNC-04, spec "JSON export / import with spaces"). */
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import {
  makeAthlete,
  makeInstall,
  makeLineup,
  makeMatchup,
  makePlay,
  makeSettings,
} from '@/db/__tests__/fixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { onDbError } from '@/db/errors';
import { listOutbox } from '@/db/outbox';
import { playsRepo, settingsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { createDefaultSettings } from '@/domain/defaults';
import type { Stored } from '@/domain/spaces';
import { SCHEMA_VERSION, type ExportFile, type Play, type WristbandLayout } from '@/domain/types';
import { importData, ImportModeError } from '../importData';

const PERSONAL = 'personal-1';
const TEAM = 'team-1';

function space(id: string, kind: SpaceInfo['kind'], role: SpaceInfo['role'] = 'owner'): SpaceInfo {
  return { id, kind, name: id, role, ownerId: 'u1' };
}

function stored<T extends object>(rec: T, spaceId: string, extra: Partial<Stored<T>> = {}): Stored<T> {
  return { ...rec, spaceId, ...extra } as Stored<T>;
}

function fileOf(data: ExportFile['data']): ExportFile {
  return { app: 'flagbook', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), data };
}

/** A file with one record of every kind, wired together. */
function fullFile(): ExportFile {
  return fileOf({
    plays: [makePlay('p1'), makePlay('p2', { side: 'defense' })],
    athletes: [makeAthlete('a1')],
    lineups: [makeLineup('l1', { slots: [{ label: 'X', athleteId: 'a1' }] })],
    matchups: [makeMatchup('m1', 'p1', 'p2', { offenseLineupId: 'l1' })],
    installs: [makeInstall('i1', ['m1'])],
    settings: makeSettings({ defaultFormat: '7v7', ui: { ...makeSettings().ui, theme: 'dark' } }),
  });
}

async function all(spaceId: string) {
  const db = getDb();
  const of = <T extends { spaceId: string }>(rows: T[]) => rows.filter((r) => r.spaceId === spaceId);
  return {
    plays: of(await db.plays.toArray()),
    athletes: of(await db.athletes.toArray()),
    lineups: of(await db.lineups.toArray()),
    matchups: of(await db.matchups.toArray()),
    installs: of(await db.installs.toArray()),
  };
}

beforeEach(async () => {
  localStorage.removeItem('flagbook.space');
  setActiveSpaceId(LOCAL_SPACE_ID);
  await resetDb();
  await getDb().spaces.bulkPut([space(PERSONAL, 'personal'), space(TEAM, 'team')]);
});

describe('T-SYNC-35 import in local merges by id as today', () => {
  it('newer keeps ids, updates newer, skips older and queues nothing', async () => {
    await playsRepo.bulkPut([
      makePlay('old', { updatedAt: 100, name: 'stored-old' }),
      makePlay('new', { updatedAt: 500, name: 'stored-new' }),
    ]);
    const report = await importData(
      fileOf({
        plays: [
          makePlay('old', { updatedAt: 200, name: 'incoming' }),
          makePlay('new', { updatedAt: 400, name: 'incoming' }),
          makePlay('add'),
        ],
      }),
      'merge',
      'newer',
    );
    expect(report.plays).toEqual({ added: 1, updated: 1, skipped: 1 });
    expect((await playsRepo.list()).map((p) => [p.id, p.name])).toEqual([
      ['add', 'Play add'],
      ['new', 'stored-new'],
      ['old', 'incoming'],
    ]);
    expect(await listOutbox()).toEqual([]);
  });

  it('copy gives a colliding id a new id and rewrites references; other ids are kept', async () => {
    await playsRepo.put(makePlay('p1', { name: 'stored' }));
    const report = await importData(
      fileOf({ plays: [makePlay('p1'), makePlay('p2')], matchups: [makeMatchup('m1', 'p1', 'p2')] }),
      'merge',
      'copy',
    );
    expect(report.plays).toEqual({ added: 2, updated: 0, skipped: 0 });
    const plays = await playsRepo.list();
    const copy = plays.find((p) => p.name === 'Play p1')!;
    expect(copy.id).not.toBe('p1');
    expect(plays.map((p) => p.id)).toContain('p2');
    expect((await getDb().matchups.get('m1'))?.offensePlayId).toBe(copy.id);
    expect(await listOutbox()).toEqual([]);
  });
});

describe('T-SYNC-32 import in a synced space re-keys everything and queues puts', () => {
  for (const [label, id] of [
    ['personal', PERSONAL],
    ['team', TEAM],
  ] as const) {
    it(`${label}: every record gets a fresh id, references are rewritten, one put per record`, async () => {
      // the same ids already live in this space: re-keying means they are never touched
      await getDb().plays.put(stored(makePlay('p1', { name: 'mine' }), id, { version: 3 }));
      setActiveSpaceId(id);
      const report = await importData(fullFile(), 'merge', 'newer');
      expect(report.plays).toEqual({ added: 2, updated: 0, skipped: 0 });
      for (const t of ['athletes', 'lineups', 'matchups', 'installs'] as const) {
        expect(report[t]).toEqual({ added: 1, updated: 0, skipped: 0 });
      }
      expect(await getDb().plays.get('p1')).toEqual(
        stored(makePlay('p1', { name: 'mine' }), id, { version: 3 }),
      );

      const recs = await all(id);
      const imported = recs.plays.filter((p) => p.name !== 'mine');
      expect(imported).toHaveLength(2);
      const fileIds = ['p1', 'p2', 'a1', 'l1', 'm1', 'i1'];
      const newIds = [...imported, ...recs.athletes, ...recs.lineups, ...recs.matchups, ...recs.installs].map(
        (r) => r.id,
      );
      for (const nid of newIds) expect(fileIds).not.toContain(nid);
      expect(new Set(newIds).size).toBe(6);

      const off = imported.find((p) => p.name === 'Play p1')!;
      const def = imported.find((p) => p.name === 'Play p2')!;
      const [a] = recs.athletes;
      const [l] = recs.lineups;
      const [m] = recs.matchups;
      const [i] = recs.installs;
      expect(l?.slots[0]?.athleteId).toBe(a?.id);
      expect(m).toMatchObject({ offensePlayId: off.id, defensePlayId: def.id, offenseLineupId: l?.id });
      expect(i?.items[0]?.matchupId).toBe(m?.id);
      for (const r of [off, def, a, l, m, i]) {
        expect(r?.spaceId).toBe(id);
        expect(r?.version).toBeUndefined();
      }

      const rows = await listOutbox(id);
      expect(rows.filter((r) => r.kind !== 'settings').map((r) => [r.recordId, r.op, r.baseVersion])).toEqual(
        [off.id, def.id, a!.id, l!.id, m!.id, i!.id].map((rid) => [rid, 'put', null]),
      );
      expect(await listOutbox(LOCAL_SPACE_ID)).toEqual([]);
    });
  }

  it('importing the same file twice adds a second copy instead of colliding', async () => {
    setActiveSpaceId(PERSONAL);
    await importData(fullFile(), 'merge', 'newer');
    const again = await importData(fullFile(), 'merge', 'copy');
    expect(again.plays).toEqual({ added: 2, updated: 0, skipped: 0 });
    expect((await all(PERSONAL)).plays).toHaveLength(4);
  });

  it('file records carrying sync meta never set version, createdBy or another space', async () => {
    setActiveSpaceId(PERSONAL);
    const play = { ...makePlay('x'), spaceId: 'elsewhere', version: 9, createdBy: 'mallory' } as Play;
    await importData(fileOf({ plays: [play] }), 'merge');
    const [rec] = (await all(PERSONAL)).plays;
    expect(rec?.version).toBeUndefined();
    expect(rec?.createdBy).toBeUndefined();
    expect((await getDb().plays.toArray()).every((p) => p.spaceId === PERSONAL)).toBe(true);
  });
});

describe('T-SYNC-33 replace in a team throws ImportModeError', () => {
  it('throws before writing anything', async () => {
    setActiveSpaceId(TEAM);
    await getDb().plays.put(stored(makePlay('keep'), TEAM, { version: 1 }));
    const dbErrors: unknown[] = [];
    const off = onDbError((e) => dbErrors.push(e));
    await expect(importData(fullFile(), 'replace')).rejects.toBeInstanceOf(ImportModeError);
    off();
    expect(dbErrors).toEqual([]); // a mode error is not a storage error (no DB error banner)
    expect((await all(TEAM)).plays.map((p) => p.id)).toEqual(['keep']);
    expect(await getDb().spaceSettings.get(TEAM)).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
  });

  it('a synced space without a spaces row is treated as a team (no replace)', async () => {
    setActiveSpaceId('unknown-space');
    await expect(importData(fullFile(), 'replace')).rejects.toBeInstanceOf(ImportModeError);
  });
});

describe('T-SYNC-36 replace in local clears only local', () => {
  it('other spaces, their settings and outbox rows are untouched; device keeps all but ui / lastExportAt', async () => {
    const db = getDb();
    await playsRepo.put(makePlay('lp'));
    await db.plays.put(stored(makePlay('tp'), TEAM, { version: 2 }));
    await db.athletes.put(stored(makeAthlete('ta'), TEAM));
    await db.spaceSettings.put({ spaceId: TEAM, defaultFormat: '7v7', version: 4 });
    await db.outbox.add({
      recordId: 'ta',
      kind: 'athlete',
      spaceId: TEAM,
      op: 'put',
      baseVersion: null,
      queuedAt: 1,
    });
    await settingsRepo.put(makeSettings({ seedVersion: 7, lastExportAt: 1 }));

    const file = fileOf({
      plays: [makePlay('fp')],
      settings: makeSettings({
        seedVersion: 1,
        lastExportAt: 99,
        ui: { ...makeSettings().ui, theme: 'dark' },
      }),
    });
    const report = await importData(file, 'replace');
    expect(report.plays.added).toBe(1);
    expect((await playsRepo.list()).map((p) => p.id)).toEqual(['fp']);
    expect(await db.plays.get('tp')).toEqual(stored(makePlay('tp'), TEAM, { version: 2 }));
    expect(await db.athletes.get('ta')).toBeDefined();
    expect(await db.spaceSettings.get(TEAM)).toEqual({ spaceId: TEAM, defaultFormat: '7v7', version: 4 });
    expect((await listOutbox()).map((r) => r.recordId)).toEqual(['ta']);
    const device = await db.settings.get('app');
    expect(device?.seedVersion).toBe(7);
    expect(device?.lastExportAt).toBe(99);
    expect(device?.ui.theme).toBe('dark');
  });

  it('a file id held by another space gets a new id instead of moving that record', async () => {
    const db = getDb();
    await db.plays.put(stored(makePlay('shared', { name: 'team copy' }), TEAM, { version: 1 }));
    const report = await importData(
      fileOf({ plays: [makePlay('shared')], matchups: [makeMatchup('m', 'shared', 'shared')] }),
      'replace',
    );
    expect(report.plays.added).toBe(1);
    expect(await db.plays.get('shared')).toEqual(
      stored(makePlay('shared', { name: 'team copy' }), TEAM, { version: 1 }),
    );
    const [p] = await playsRepo.list();
    expect(p?.id).not.toBe('shared');
    expect((await db.matchups.get('m'))?.offensePlayId).toBe(p?.id);
  });

  it('a file without settings drops the local spaceSettings row', async () => {
    await settingsRepo.update({ defaultFormat: '7v7' });
    await importData(fileOf({ plays: [] }), 'replace');
    expect(await getDb().spaceSettings.get(LOCAL_SPACE_ID)).toBeUndefined();
    expect((await settingsRepo.getOrDefault()).defaultFormat).toBe(createDefaultSettings().defaultFormat);
  });
});

describe('T-SYNC-37 replace in personal queues deletes for synced records only', () => {
  it('synced records become deletes, never-pushed ones vanish with their outbox rows, new records are puts', async () => {
    const db = getDb();
    await db.plays.put(stored(makePlay('synced'), PERSONAL, { version: 5 }));
    await db.plays.put(stored(makePlay('edited'), PERSONAL, { version: 2 }));
    await db.plays.put(stored(makePlay('team'), TEAM, { version: 1 }));
    await db.spaceSettings.put({ spaceId: PERSONAL, defaultFormat: '5v5', version: 6 });
    setActiveSpaceId(PERSONAL);
    await playsRepo.put(makePlay('fresh')); // never pushed: put row with baseVersion null
    await playsRepo.put(makePlay('edited', { name: 'pending edit' })); // put row with baseVersion 2

    await importData(
      fileOf({ plays: [makePlay('fp')], settings: makeSettings({ defaultFormat: '7v7' }) }),
      'replace',
    );

    const left = (await all(PERSONAL)).plays;
    expect(left).toHaveLength(1);
    expect(left[0]?.name).toBe('Play fp');
    expect(left[0]?.id).not.toBe('fp');
    expect(await db.plays.get('team')).toBeDefined();
    const rows = (await listOutbox(PERSONAL)).map((r) => [r.recordId, r.op, r.baseVersion]);
    expect(rows).toEqual(
      expect.arrayContaining([
        ['edited', 'delete', 2],
        ['synced', 'delete', 5],
        [left[0]?.id, 'put', null],
        [`settings:${PERSONAL}`, 'put', 6],
      ]),
    );
    expect(rows).toHaveLength(4);
    expect(await db.spaceSettings.get(PERSONAL)).toMatchObject({ defaultFormat: '7v7', version: 6 });
  });

  it('a file without settings resets the personal space settings and tells the server', async () => {
    const db = getDb();
    await db.spaceSettings.put({ spaceId: PERSONAL, defaultFormat: '7v7', version: 3 });
    setActiveSpaceId(PERSONAL);
    await importData(fileOf({ plays: [] }), 'replace');
    expect((await settingsRepo.getOrDefault()).defaultFormat).toBe(createDefaultSettings().defaultFormat);
    expect(await db.spaceSettings.get(PERSONAL)).toMatchObject({ version: 3 });
    expect((await listOutbox(PERSONAL)).map((r) => [r.recordId, r.op, r.baseVersion])).toEqual([
      [`settings:${PERSONAL}`, 'put', 3],
    ]);
  });
});

describe('T-SYNC-38 merge newer in local keeps the stored sync meta', () => {
  it('an updated record keeps createdBy, originId and version of the stored row', async () => {
    const db = getDb();
    await db.plays.put(
      stored(makePlay('p', { updatedAt: 1 }), LOCAL_SPACE_ID, { createdBy: 'u1', originId: 'o', version: 4 }),
    );
    const report = await importData(
      fileOf({ plays: [makePlay('p', { updatedAt: 2, name: 'new' })] }),
      'merge',
    );
    expect(report.plays.updated).toBe(1);
    expect(await db.plays.get('p')).toEqual(
      stored(makePlay('p', { updatedAt: 2, name: 'new' }), LOCAL_SPACE_ID, {
        createdBy: 'u1',
        originId: 'o',
        version: 4,
      }),
    );
  });
});

describe('T-SYNC-39 settings: space keys count and go through the settings path', () => {
  it('local: a file differing only in a space key counts as updated and is applied', async () => {
    await settingsRepo.put(makeSettings());
    const report = await importData(fileOf({ settings: makeSettings({ defaultFormat: '7v7' }) }), 'merge');
    expect(report.settings).toEqual({ added: 0, updated: 1, skipped: 0 });
    expect((await settingsRepo.get())?.defaultFormat).toBe('7v7');
  });

  it('local: a device row equal to the file does not hide a space-key change', async () => {
    const file = makeSettings({ defaultFormat: '7v7' });
    await getDb().settings.put(file); // legacy device row that happens to hold the file's space keys
    await getDb().spaceSettings.put({ spaceId: LOCAL_SPACE_ID, defaultFormat: '5v5' });
    const report = await importData(fileOf({ settings: file }), 'merge');
    expect(report.settings).toEqual({ added: 0, updated: 1, skipped: 0 });
    expect((await settingsRepo.get())?.defaultFormat).toBe('7v7');
  });

  it('local: an identical file counts as skipped', async () => {
    await settingsRepo.put(makeSettings());
    const report = await importData(fileOf({ settings: await settingsRepo.getOrDefault() }), 'merge');
    expect(report.settings).toEqual({ added: 0, updated: 0, skipped: 1 });
  });

  it('personal: space keys are written and settings:<spaceId> is queued with the stored version', async () => {
    await getDb().spaceSettings.put({ spaceId: PERSONAL, defaultFormat: '5v5', version: 8 });
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(PERSONAL);
    const report = await importData(fileOf({ settings: makeSettings({ defaultFormat: '7v7' }) }), 'merge');
    expect(report.settings.updated).toBe(1);
    expect((await settingsRepo.get())?.defaultFormat).toBe('7v7');
    expect((await listOutbox(PERSONAL)).map((r) => [r.recordId, r.kind, r.op, r.baseVersion])).toEqual([
      [`settings:${PERSONAL}`, 'settings', 'put', 8],
    ]);
    expect(report.notes).toEqual([]);
  });

  it('team owner: space keys are applied and queued', async () => {
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(TEAM);
    await importData(fileOf({ settings: makeSettings({ defaultFormat: '7v7' }) }), 'merge');
    expect((await settingsRepo.get())?.defaultFormat).toBe('7v7');
    expect((await listOutbox(TEAM)).map((r) => r.recordId)).toEqual([`settings:${TEAM}`]);
  });

  it('team member: space keys are skipped with a note; device keys still apply', async () => {
    await getDb().spaces.put(space(TEAM, 'team', 'member'));
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(TEAM);
    const report = await importData(
      fileOf({
        settings: makeSettings({ defaultFormat: '7v7', ui: { ...makeSettings().ui, theme: 'dark' } }),
      }),
      'merge',
    );
    expect(report.notes).toEqual(['space-settings-skipped']);
    expect(report.settings.updated).toBe(1);
    expect((await settingsRepo.get())?.defaultFormat).toBe(createDefaultSettings().defaultFormat);
    expect((await settingsRepo.get())?.ui.theme).toBe('dark');
    expect(await getDb().spaceSettings.get(TEAM)).toBeUndefined();
    expect(await listOutbox(TEAM)).toEqual([]);
  });

  it('team member: a file differing only in space keys is skipped with a note', async () => {
    await getDb().spaces.put(space(TEAM, 'team', 'member'));
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(TEAM);
    const report = await importData(fileOf({ settings: makeSettings({ defaultFormat: '7v7' }) }), 'merge');
    expect(report.settings).toEqual({ added: 0, updated: 0, skipped: 1 });
    expect(report.notes).toEqual(['space-settings-skipped']);
  });
  it('team member: no note when the file space keys equal the current ones', async () => {
    await getDb().spaces.put(space(TEAM, 'team', 'member'));
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(TEAM);
    const ui = { ...makeSettings().ui, theme: 'dark' as const };
    const report = await importData(fileOf({ settings: makeSettings({ ui }) }), 'merge');
    expect(report.notes).toEqual([]);
    expect(report.settings.updated).toBe(1);
  });
});

const layout: WristbandLayout = {
  paper: 'a4',
  orientation: 'portrait',
  cols: 2,
  rows: 3,
  numberSize: 'md',
  showName: true,
  cutLines: true,
};
const picks = (playIds: string[], over: Partial<WristbandLayout> = {}) => ({
  playIds,
  layout: { ...layout, ...over },
});

/** Device row with picks in local (legacy key), PERSONAL and TEAM. */
async function devicePicks(): Promise<void> {
  const s = makeSettings();
  await getDb().settings.put({
    ...s,
    ui: {
      ...s.ui,
      wristband: picks(['local-old']),
      wristbandBySpace: {
        [LOCAL_SPACE_ID]: picks(['local-mine']),
        [PERSONAL]: picks(['personal-mine']),
        [TEAM]: picks(['team-mine']),
      },
    },
  });
}

/** A file exported from a space 'src' of another device: its picks point at the file plays p1 / p2. */
function fileWithPicks(): ExportFile {
  const s = makeSettings();
  return fileOf({
    plays: [makePlay('p1'), makePlay('p2')],
    settings: {
      ...s,
      ui: {
        ...s.ui,
        theme: 'dark',
        wristband: picks(['elsewhere']),
        wristbandBySpace: {
          src: picks(['p2', 'gone', 'p1'], { cols: 4 }),
          other: picks(['x', 'y']),
        },
      },
    },
  });
}

describe("T-SYNC-93 merge import keeps every space's device picks", () => {
  for (const [label, id] of [
    ['local', LOCAL_SPACE_ID],
    ['personal', PERSONAL],
    ['team', TEAM],
  ] as const) {
    it(`${label}: the file ui applies, wristband picks stay as they were`, async () => {
      await devicePicks();
      const before = (await getDb().settings.get('app'))?.ui;
      setActiveSpaceId(id);
      await importData(fileWithPicks(), 'merge', 'copy');
      const ui = (await getDb().settings.get('app'))?.ui;
      expect(ui?.theme).toBe('dark');
      expect(ui?.wristband).toEqual(before?.wristband);
      expect(ui?.wristbandBySpace).toEqual(before?.wristbandBySpace);
    });
  }
});

describe('T-SYNC-94 replace applies the file picks to the active space only', () => {
  it('personal: the source space picks are remapped to the new ids, unknown ids dropped', async () => {
    await devicePicks();
    setActiveSpaceId(PERSONAL);
    await importData(fileWithPicks(), 'replace');
    const plays = (await all(PERSONAL)).plays;
    const idOf = (name: string) => plays.find((p) => p.name === name)?.id;
    const ui = (await getDb().settings.get('app'))?.ui;
    expect(ui?.wristbandBySpace?.[PERSONAL]).toEqual(
      picks([idOf('Play p2')!, idOf('Play p1')!], { cols: 4 }),
    );
    expect(ui?.wristbandBySpace?.[TEAM]).toEqual(picks(['team-mine']));
    expect(ui?.wristbandBySpace?.[LOCAL_SPACE_ID]).toEqual(picks(['local-mine']));
    expect(ui?.wristband).toEqual(picks(['local-old']));
  });

  it('local: ids are kept, the local entry is set', async () => {
    await devicePicks();
    await importData(fileWithPicks(), 'replace');
    expect(await settingsRepo.wristband(LOCAL_SPACE_ID).get()).toEqual(picks(['p2', 'p1'], { cols: 4 }));
    expect(await settingsRepo.wristband(PERSONAL).get()).toEqual(picks(['personal-mine']));
  });

  it('a file whose picks match none of its plays leaves the device picks alone', async () => {
    await devicePicks();
    setActiveSpaceId(PERSONAL);
    await importData(fileOf({ plays: [makePlay('p9')], settings: fileWithPicks().data.settings }), 'replace');
    expect(await settingsRepo.wristband(PERSONAL).get()).toEqual(picks(['personal-mine']));
  });
});
