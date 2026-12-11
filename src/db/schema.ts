/**
 * Dexie schema (SRS §5.7, D-07). Lead-owned wiring.
 * v1 = SRS stores; v2 adds updatedAt indexes on athletes/lineups and backfills
 * schemaVersion / timestamps (FR-DAT-01 migration, see migrations.ts).
 * v5 (FR-SYNC-02) indexes `spaceId` on every record table and adds spaces, spaceSettings, outbox, syncMeta.
 */
import Dexie, { type Table } from 'dexie';
import type { SpaceInfo } from '@/api/contract';
import type { SpaceId, Stored } from '@/domain/spaces';
import type { Athlete, ID, Install, Lineup, Matchup, Play, Settings } from '@/domain/types';
import { upgradeToV2, upgradeToV3, upgradeToV4, upgradeToV5 } from './migrations';
import type { OutboxEntry } from './outbox';

export const DB_NAME = 'flagbook';

export const STORES_V1 = {
  plays: 'id, side, format, name, formation, *tags, updatedAt',
  athletes: 'id, name, preset',
  lineups: 'id, side, format, name',
  matchups: 'id, offensePlayId, defensePlayId, updatedAt',
  installs: 'id, name, updatedAt',
  settings: 'key',
} as const;

export const STORES_V2 = {
  ...STORES_V1,
  athletes: 'id, name, preset, updatedAt',
  lineups: 'id, side, format, name, updatedAt',
} as const;

export const STORES_V5 = {
  plays: 'id, spaceId, side, format, name, formation, *tags, updatedAt',
  athletes: 'id, spaceId, name, preset, updatedAt',
  lineups: 'id, spaceId, side, format, name, updatedAt',
  matchups: 'id, spaceId, offensePlayId, defensePlayId, updatedAt',
  installs: 'id, spaceId, name, updatedAt',
  settings: 'key',
  spaces: 'id',
  spaceSettings: 'spaceId',
  outbox: '++seq, &recordId, spaceId',
  syncMeta: 'key',
} as const;

/** The synced part of the settings, per space. `version` belongs to sync (set by pull), never by callers. */
export type SpaceSettingsRow = { spaceId: SpaceId; version?: number } & Partial<
  Pick<Settings, 'fields' | 'defaultFormat' | 'presets' | 'tuning' | 'routePriors'>
>;

/** Per-space cursor, last pull time, signed-in user snapshot (written by the sync engine). */
export interface SyncMetaRow {
  key: string;
  value: unknown;
}

export class FlagDB extends Dexie {
  plays!: Table<Stored<Play>, ID>;
  athletes!: Table<Stored<Athlete>, ID>;
  lineups!: Table<Stored<Lineup>, ID>;
  matchups!: Table<Stored<Matchup>, ID>;
  installs!: Table<Stored<Install>, ID>;
  settings!: Table<Settings, string>;
  spaces!: Table<SpaceInfo, SpaceId>;
  spaceSettings!: Table<SpaceSettingsRow, SpaceId>;
  outbox!: Table<OutboxEntry, number>;
  syncMeta!: Table<SyncMetaRow, string>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores(STORES_V1);
    this.version(2).stores(STORES_V2).upgrade(upgradeToV2);
    this.version(3).stores(STORES_V2).upgrade(upgradeToV3);
    this.version(4).stores(STORES_V2).upgrade(upgradeToV4);
    this.version(5).stores(STORES_V5).upgrade(upgradeToV5);
  }
}

let instance: FlagDB | null = null;

/** App-wide DB singleton. */
export function getDb(): FlagDB {
  if (!instance) instance = new FlagDB();
  return instance;
}

/**
 * Close and delete the DB, then reopen a fresh empty one (tests). Deletes every space's data and the outbox.
 */
export async function resetDb(): Promise<FlagDB> {
  const db = getDb();
  db.close();
  await Dexie.delete(db.name);
  instance = new FlagDB(db.name);
  await instance.open();
  return instance;
}
