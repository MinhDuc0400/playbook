/**
 * Pure per-record schema migrations (FR-DAT-01, FR-IO-02). No Dexie: shared by the Dexie upgraders in
 * src/db/migrations.ts, JSON import and the sync server.
 * schemaVersion 0 = records written before schemaVersion existed.
 */
import { areaMatchToRules } from '@/domain/areaMatchToRules';
import { liveLaneZones } from '@/domain/areaRules';
import { SCHEMA_VERSION, type Play } from '@/domain/types';

export type TableName = 'plays' | 'athletes' | 'lineups' | 'matchups' | 'installs' | 'settings';

export const TABLES: readonly TableName[] = [
  'plays',
  'athletes',
  'lineups',
  'matchups',
  'installs',
  'settings',
];
const TIMESTAMPED: ReadonlySet<TableName> = new Set<TableName>(['athletes', 'lineups']);

export type Raw = Record<string, unknown>;

/** Mutate `rec` in place to the v1 shape (schemaVersion, plus timestamps on athletes/lineups). */
export function backfillV1(table: TableName, rec: Raw, now: number): void {
  if (typeof rec.schemaVersion !== 'number') rec.schemaVersion = SCHEMA_VERSION;
  if (TIMESTAMPED.has(table)) {
    if (typeof rec.createdAt !== 'number')
      rec.createdAt = typeof rec.updatedAt === 'number' ? rec.updatedAt : now;
    if (typeof rec.updatedAt !== 'number') rec.updatedAt = rec.createdAt as number;
  }
}

/** schemaVersion 1 → 2 for one record (D-48): plays get their `areaMatch` converted. */
export function toV2(table: TableName, rec: Raw): Raw {
  const out = table === 'plays' ? (areaMatchToRules(rec as unknown as Play) as unknown as Raw) : rec;
  return { ...out, schemaVersion: 2 };
}

/** schemaVersion 2 → 3 for one record (D-51): frozen lane rectangles become the live 'lane' zone. */
export function toV3(table: TableName, rec: Raw): Raw {
  const out = table === 'plays' ? (liveLaneZones(rec as unknown as Play) as unknown as Raw) : rec;
  return { ...out, schemaVersion: 3 };
}

/**
 * Bring one raw record of `table` from `fromVersion` up to SCHEMA_VERSION. Returns a new object.
 * Throws if fromVersion > SCHEMA_VERSION.
 */
export function migrateRecord(table: TableName, record: unknown, fromVersion: number): unknown {
  if (!Number.isInteger(fromVersion) || fromVersion < 0 || fromVersion > SCHEMA_VERSION) {
    throw new Error(
      `cannot migrate ${table} record from schemaVersion ${String(fromVersion)} (current ${SCHEMA_VERSION})`,
    );
  }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) {
    throw new TypeError(`cannot migrate ${table} record: not an object`);
  }
  let copy: Raw = { ...(record as Raw) };
  if (fromVersion === 0) {
    backfillV1(table, copy, Date.now());
    copy.schemaVersion = 1;
  }
  if (fromVersion < 2) copy = toV2(table, copy);
  if (fromVersion < 3) copy = toV3(table, copy);
  return copy;
}
