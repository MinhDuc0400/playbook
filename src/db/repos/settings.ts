/**
 * Settings, split in two (FR-SYNC-03):
 * - space settings (SPACE_SETTING_KEYS) live in `spaceSettings[activeSpaceId]` and sync with the space;
 * - device preferences (theme, grid, advanced, last export, seed version, wristband picks) stay in `settings['app']`.
 * Callers see one merged `Settings`. Missing parts fall back to the defaults.
 */
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import type { SpaceId } from '@/domain/spaces';
import type { ID, Settings, WristbandLayout } from '@/domain/types';
import { DEFAULT_LAYOUT } from '@/domain/wristbandLayout';
import type { Transaction } from 'dexie';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { getActiveSpaceId, isSyncedSpace } from '../activeSpace';
import { withDbErrors } from '../errors';
import { queueChange } from '../outbox';
import { getDb, type SpaceSettingsRow } from '../schema';

export const SPACE_SETTING_KEYS = ['fields', 'defaultFormat', 'presets', 'tuning', 'routePriors'] as const;
type SpaceKey = (typeof SPACE_SETTING_KEYS)[number];

export type SettingsPatch = Partial<Omit<Settings, 'key'>>;
type Patch = SettingsPatch;
export type WristbandPicks = { playIds: ID[]; layout: WristbandLayout };

export interface SettingsRepo {
  /** Merged settings of the device and the active space, or undefined when the device row does not exist. */
  get(): Promise<Settings | undefined>;
  /** Merged settings, or createDefaultSettings() for missing parts (nothing is written). */
  getOrDefault(): Promise<Settings>;
  put(s: Settings): Promise<void>;
  /** Shallow-merge patch (space keys into the active space, the rest into the device row), return the merge. */
  update(patch: Patch): Promise<Settings>;
  /** Wristband picks of one space, kept on the device (FR-IO-09). */
  wristband(spaceId: SpaceId): {
    get(): Promise<WristbandPicks | undefined>;
    update(patch: Partial<WristbandPicks>): Promise<void>;
  };
}

const KEY = 'app';

/** Device row + space row -> Settings. Space keys of a stale device row never leak into other spaces. */
export function mergeSettings(device: Settings | undefined, space: SpaceSettingsRow | undefined): Settings {
  const base: Settings = { ...(device ?? createDefaultSettings()) };
  const bare = base as Partial<Settings>;
  for (const k of SPACE_SETTING_KEYS) delete bare[k];
  const out: Settings = { ...createDefaultSettings(), ...base };
  const o = out as unknown as Record<SpaceKey, unknown>;
  const d = createDefaultSettings() as unknown as Record<SpaceKey, unknown>;
  for (const k of SPACE_SETTING_KEYS) o[k] = space?.[k] ?? d[k];
  return normalizeSettings(out);
}

function splitPatch(patch: Patch): { space: Patch; device: Patch } {
  const space: Record<string, unknown> = {};
  const device: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'key') continue;
    if ((SPACE_SETTING_KEYS as readonly string[]).includes(k)) space[k] = v;
    else device[k] = v;
  }
  return { space: space as Patch, device: device as Patch };
}

/**
 * One update inside `tx` (scope: settings, spaceSettings and outbox): space keys into `spaceSettings[spaceId]`
 * (queues `settings:<spaceId>` in a synced space), the rest into the device row. Returns the merged result.
 */
export async function writeSettings(tx: Transaction, spaceId: SpaceId, patch: Patch): Promise<Settings> {
  const db = getDb();
  const { space, device } = splitPatch(patch);
  const storedDevice = await db.settings.get(KEY);
  const storedSpace = await db.spaceSettings.get(spaceId);

  if (Object.keys(device).length > 0 || !storedDevice) {
    // keep the stored row as is (including legacy space keys) and apply only the device part
    await db.settings.put({ ...(storedDevice ?? createDefaultSettings()), ...device, key: KEY });
  }
  if (Object.keys(space).length > 0) {
    const next = { ...mergeSettings(storedDevice, storedSpace), ...space };
    const row: SpaceSettingsRow = { spaceId };
    for (const k of SPACE_SETTING_KEYS) (row as Record<SpaceKey, unknown>)[k] = next[k];
    // version belongs to sync: keep the stored one, never the caller's
    if (storedSpace?.version !== undefined) row.version = storedSpace.version;
    await db.spaceSettings.put(row);
    if (isSyncedSpace(spaceId)) {
      await queueChange(tx, {
        recordId: `settings:${spaceId}`,
        kind: 'settings',
        spaceId,
        op: 'put',
        baseVersion: storedSpace?.version ?? null,
      });
    }
  }
  // shallow merge like before the split: a patched top-level key replaces the merged one
  return { ...mergeSettings(storedDevice, storedSpace), ...device, ...space, key: KEY };
}

export const settingsRepo: SettingsRepo = {
  get: () =>
    withDbErrors(async () => {
      const db = getDb();
      const spaceId = getActiveSpaceId();
      const device = await db.settings.get(KEY);
      return device ? mergeSettings(device, await db.spaceSettings.get(spaceId)) : undefined;
    }),
  getOrDefault: () =>
    withDbErrors(async () => {
      const db = getDb();
      const spaceId = getActiveSpaceId();
      return mergeSettings(await db.settings.get(KEY), await db.spaceSettings.get(spaceId));
    }),
  put: async (s) => {
    await settingsRepo.update(s);
  },
  update: (patch) =>
    withDbErrors(async () => {
      const db = getDb();
      const spaceId = getActiveSpaceId();
      return db.transaction('rw', [db.settings, db.spaceSettings, db.outbox], (tx) =>
        writeSettings(tx, spaceId, patch),
      );
    }),
  wristband: (spaceId) => ({
    get: () =>
      withDbErrors(async () => {
        const ui = (await getDb().settings.get(KEY))?.ui;
        return ui?.wristbandBySpace?.[spaceId] ?? (spaceId === LOCAL_SPACE_ID ? ui?.wristband : undefined);
      }),
    update: (patch) =>
      withDbErrors(async () => {
        const db = getDb();
        await db.transaction('rw', db.settings, async () => {
          const stored = (await db.settings.get(KEY)) ?? createDefaultSettings();
          const prev =
            stored.ui.wristbandBySpace?.[spaceId] ??
            (spaceId === LOCAL_SPACE_ID ? stored.ui.wristband : undefined);
          const picks: WristbandPicks = {
            playIds: patch.playIds ?? prev?.playIds ?? [],
            layout: patch.layout ?? prev?.layout ?? DEFAULT_LAYOUT,
          };
          const ui = { ...stored.ui, wristbandBySpace: { ...stored.ui.wristbandBySpace, [spaceId]: picks } };
          await db.settings.put({ ...stored, ui, key: KEY });
        });
      }),
  }),
};
