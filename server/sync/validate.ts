/**
 * Server-side record validation for sync push (FR-SYNC-05, FR-IO-02, T-SYNC-51): the same per-record migrations
 * and Zod schemas as JSON import, so the server stores every record at the current SCHEMA_VERSION.
 */
import { z } from 'zod';
import type { RecordKind } from '@/api/contract';
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import { migrateRecord } from '@/domain/recordMigrations';
import type { TableName } from '@/domain/recordMigrations';
import { META_KEYS } from '@/domain/spaces';
import { SCHEMA_VERSION } from '@/domain/types';
import type { ID, Install, Lineup, Matchup, Settings } from '@/domain/types';
import {
  AthleteSchema,
  InstallSchema,
  LineupSchema,
  MatchupSchema,
  PlaySchema,
  SettingsSchema,
} from '@/lib/io/schemas';

/** The synced part of the settings (copy of SPACE_SETTING_KEYS in src/db/repos/settings.ts, which imports Dexie). */
export const SPACE_SETTING_KEYS = ['fields', 'defaultFormat', 'presets', 'tuning', 'routePriors'] as const;
type SpaceSettingKey = (typeof SPACE_SETTING_KEYS)[number];
export type SpaceSettingsData = Partial<Pick<Settings, SpaceSettingKey>>;

/** Largest accepted record payload (spec "API surface": a play payload ≤ 256 KB). */
export const MAX_RECORD_BYTES = 256 * 1024;

const TABLE_OF_KIND: Readonly<Record<RecordKind, TableName>> = {
  play: 'plays',
  matchup: 'matchups',
  install: 'installs',
  athlete: 'athletes',
  lineup: 'lineups',
  settings: 'settings',
};

function settingsObject(): z.AnyZodObject {
  // SettingsSchema is declared as ZodType<Settings> but built with z.object; pick needs the object API.
  if (!(SettingsSchema instanceof z.ZodObject)) throw new Error('SettingsSchema is not a z.object');
  return SettingsSchema as unknown as z.AnyZodObject;
}

/** The five space keys, each optional (a space row may hold only some of them) and each fully validated. */
export const SpaceSettingsSchema = settingsObject()
  .pick({ fields: true, defaultFormat: true, presets: true, tuning: true, routePriors: true })
  .partial() as unknown as z.ZodType<SpaceSettingsData>;

const SCHEMA_OF_KIND: Readonly<Record<Exclude<RecordKind, 'settings'>, z.ZodType<unknown>>> = {
  play: PlaySchema,
  matchup: MatchupSchema,
  install: InstallSchema,
  athlete: AthleteSchema,
  lineup: LineupSchema,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Nested settings keys added after a row was saved get their defaults (D-22), as normalizeSettings does on
 * read. Only top-level keys present in `rec` are kept, so a partial row stays partial.
 */
function fillSettingsDefaults(rec: Record<string, unknown>): Record<string, unknown> {
  const present = SPACE_SETTING_KEYS.filter((k) => rec[k] !== undefined);
  const given: Record<string, unknown> = {};
  for (const k of present) given[k] = rec[k];
  const merged = normalizeSettings({ ...createDefaultSettings(), ...given } as Settings);
  const out: Record<string, unknown> = {};
  // only objects get nested defaults; a value of the wrong type is kept so validation rejects it
  for (const k of present) out[k] = isPlainObject(rec[k]) ? merged[k] : rec[k];
  return out;
}

/**
 * Migrate `data` from its own `schemaVersion` (else `schemaVersion`, the request's) to SCHEMA_VERSION, then
 * validate it with the kind's Zod schema. Client meta keys (spaceId, version, createdBy, originId, syncError)
 * are dropped first; the server keeps those in columns.
 */
export function validateRecord(
  kind: RecordKind,
  data: unknown,
  schemaVersion: number,
): { ok: true; data: unknown } | { ok: false } {
  if (!isPlainObject(data)) return { ok: false };
  const raw: Record<string, unknown> = { ...data };
  for (const k of META_KEYS) delete raw[k];
  const from = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : schemaVersion;
  let migrated: Record<string, unknown>;
  try {
    // the record is at SCHEMA_VERSION after this, also when it came without a schemaVersion of its own
    migrated = {
      ...(migrateRecord(TABLE_OF_KIND[kind], raw, from) as object),
      schemaVersion: SCHEMA_VERSION,
    };
  } catch {
    return { ok: false };
  }
  const parsed =
    kind === 'settings'
      ? SpaceSettingsSchema.safeParse(fillSettingsDefaults(migrated))
      : SCHEMA_OF_KIND[kind].safeParse(migrated);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false };
}

/** Ids of the records `data` (already validated for `kind`) points to, without duplicates. */
export function refsOf(kind: RecordKind, data: unknown): ID[] {
  const out: (ID | undefined)[] = [];
  if (kind === 'matchup') {
    const m = data as Matchup;
    out.push(m.offensePlayId, m.defensePlayId, m.offenseLineupId, m.defenseLineupId);
  } else if (kind === 'install') {
    for (const item of (data as Install).items) out.push(item.matchupId);
  } else if (kind === 'lineup') {
    for (const slot of (data as Lineup).slots) out.push(slot.athleteId);
  }
  return [...new Set(out.filter((id): id is ID => typeof id === 'string' && id.length > 0))];
}
