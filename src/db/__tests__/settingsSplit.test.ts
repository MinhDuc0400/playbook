/** Settings split: space settings vs device preferences (FR-SYNC-03, T-SYNC-20..24). */
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import { setActiveSpaceId } from '../activeSpace';
import { listOutbox } from '../outbox';
import { loadDbSnapshot } from '../repos/bundle';
import { SPACE_SETTING_KEYS, settingsRepo } from '../repos/settings';
import { getDb, resetDb } from '../schema';

const TEAM = 'team-1';
const OTHER = 'team-2';
const layout = {
  paper: 'a4',
  orientation: 'portrait',
  cols: 2,
  rows: 3,
  numberSize: 'md',
  showName: true,
  cutLines: true,
} as const;

beforeEach(async () => {
  localStorage.removeItem('flagbook.space');
  setActiveSpaceId(LOCAL_SPACE_ID);
  await resetDb();
});

describe('settings split (FR-SYNC-03)', () => {
  it('SPACE_SETTING_KEYS lists the five space keys', () => {
    expect([...SPACE_SETTING_KEYS]).toEqual(['fields', 'defaultFormat', 'presets', 'tuning', 'routePriors']);
  });

  it('fresh DB: no spaceSettings row gives defaults, and the first space update creates the row', async () => {
    expect(await getDb().spaceSettings.get('local')).toBeUndefined();
    expect(await settingsRepo.getOrDefault()).toEqual(createDefaultSettings());
    const next = await settingsRepo.update({ defaultFormat: '7v7' });
    expect(next.defaultFormat).toBe('7v7');
    const row = await getDb().spaceSettings.get('local');
    expect(row?.defaultFormat).toBe('7v7');
    expect(row?.presets).toEqual(createDefaultSettings().presets);
    expect((await settingsRepo.getOrDefault()).defaultFormat).toBe('7v7');
  });

  it('merges exactly like the old single row for a v4-style local DB', async () => {
    const s = createDefaultSettings();
    s.defaultFormat = '7v7';
    s.ui.theme = 'dark';
    s.lastExportAt = 5;
    await getDb().settings.put(s);
    await getDb().spaceSettings.put({
      spaceId: 'local',
      fields: s.fields,
      defaultFormat: s.defaultFormat,
      presets: s.presets,
      tuning: s.tuning,
      routePriors: s.routePriors,
    });
    expect(await settingsRepo.getOrDefault()).toEqual(normalizeSettings(s));
  });

  it('T-SYNC-20 fields update goes to the active space', async () => {
    setActiveSpaceId(TEAM);
    const base = createDefaultSettings();
    const fields = { ...base.fields, '5v5': { ...base.fields['5v5'], passClock: 99 } };
    const next = await settingsRepo.update({ fields });
    expect(next.fields['5v5']).toMatchObject({ passClock: 99 });
    const row = await getDb().spaceSettings.get(TEAM);
    expect(row?.fields?.['5v5']).toMatchObject({ passClock: 99 });
    expect(row?.spaceId).toBe(TEAM);
    expect(await getDb().spaceSettings.get('local')).toBeUndefined();
    expect((await settingsRepo.getOrDefault()).fields['5v5']).toMatchObject({ passClock: 99 });
  });

  it('T-SYNC-21 theme update stays on the device row', async () => {
    setActiveSpaceId(TEAM);
    const next = await settingsRepo.update({ ui: { ...createDefaultSettings().ui, theme: 'dark' } });
    expect(next.ui.theme).toBe('dark');
    expect((await getDb().settings.get('app'))?.ui.theme).toBe('dark');
    expect(await getDb().spaceSettings.get(TEAM)).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
    setActiveSpaceId(OTHER);
    expect((await settingsRepo.getOrDefault()).ui.theme).toBe('dark');
  });

  it('T-SYNC-22 two spaces keep separate presets', async () => {
    const d = createDefaultSettings();
    const weak = { ...d.presets, avg: { ...d.presets.avg, speed: 1 } };
    const strong = { ...d.presets, avg: { ...d.presets.avg, speed: 9 } };
    setActiveSpaceId(TEAM);
    await settingsRepo.update({ presets: weak });
    setActiveSpaceId(OTHER);
    expect((await settingsRepo.getOrDefault()).presets).toEqual(d.presets);
    await settingsRepo.update({ presets: strong });
    expect((await settingsRepo.getOrDefault()).presets.avg.speed).toBe(9);
    setActiveSpaceId(TEAM);
    expect((await settingsRepo.getOrDefault()).presets.avg.speed).toBe(1);
    expect((await loadDbSnapshot()).settings.presets.avg.speed).toBe(1);
    setActiveSpaceId(LOCAL_SPACE_ID);
    expect((await settingsRepo.getOrDefault()).presets).toEqual(d.presets);
  });

  it('T-SYNC-23 synced space settings update queues settings:<spaceId>', async () => {
    setActiveSpaceId(TEAM);
    await settingsRepo.update({ defaultFormat: '7v7' });
    let rows = await listOutbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recordId: `settings:${TEAM}`,
      kind: 'settings',
      spaceId: TEAM,
      op: 'put',
      baseVersion: null,
    });
    // a later change keeps one row; baseVersion follows the stored version
    await getDb().spaceSettings.update(TEAM, { version: 4 });
    await getDb().outbox.clear();
    await settingsRepo.update({ defaultFormat: '5v5' });
    rows = await listOutbox();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.baseVersion).toBe(4);
    expect((await getDb().spaceSettings.get(TEAM))?.version).toBe(4);
    // local space queues nothing
    await getDb().outbox.clear();
    setActiveSpaceId(LOCAL_SPACE_ID);
    await settingsRepo.update({ defaultFormat: '7v7' });
    expect(await listOutbox()).toEqual([]);
  });

  it('T-SYNC-24 wristband picks are per space', async () => {
    setActiveSpaceId(TEAM);
    expect(await settingsRepo.wristband(TEAM).get()).toBeUndefined();
    await settingsRepo.wristband(TEAM).update({ playIds: ['a', 'b'], layout });
    await settingsRepo.wristband(OTHER).update({ playIds: ['z'] });
    expect(await settingsRepo.wristband(TEAM).get()).toEqual({ playIds: ['a', 'b'], layout });
    expect((await settingsRepo.wristband(OTHER).get())?.playIds).toEqual(['z']);
    expect(await settingsRepo.wristband(LOCAL_SPACE_ID).get()).toBeUndefined();
    expect(await listOutbox()).toEqual([]);
  });

  it('a legacy ui.wristband value is read as the local entry', async () => {
    const s = createDefaultSettings();
    await getDb().settings.put({ ...s, ui: { ...s.ui, wristband: { playIds: ['x'], layout } } });
    expect((await settingsRepo.wristband('local').get())?.playIds).toEqual(['x']);
    expect(await settingsRepo.wristband(TEAM).get()).toBeUndefined();
    await settingsRepo.wristband('local').update({ playIds: ['y'] });
    expect(await settingsRepo.wristband('local').get()).toEqual({ playIds: ['y'], layout });
  });
});
