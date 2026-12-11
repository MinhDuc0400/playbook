/**
 * Import (FR-IO-02, FR-IO-03) into the active space (FR-SYNC-04, spec "JSON export / import with spaces"):
 * - `local`: merge by id ('newer' / 'copy') or replace, as before spaces existed;
 * - personal / team: every record gets a fresh id with references rewritten (two people importing the same
 *   file never collide), so every record is "added"; each queues an outbox put.
 * "replace" is allowed in `local` and personal only and clears only the active space.
 */
import type { Table, Transaction } from 'dexie';
import { nanoid } from 'nanoid';
import { migrateRecord, type TableName } from '@/domain/recordMigrations';
import { getActiveSpaceId, isSyncedSpace } from '@/db/activeSpace';
import { reportDbError } from '@/db/errors';
import { queueChange } from '@/db/outbox';
import { listInSpace, putRecords } from '@/db/repos/base';
import {
  mergeSettings,
  SPACE_SETTING_KEYS,
  writeSettings,
  type SettingsPatch,
  type WristbandPicks,
} from '@/db/repos/settings';
import { getDb } from '@/db/schema';
import {
  canReplaceSpace,
  canWriteSpaceSettings,
  readSpaceAccess,
  type SpaceAccess,
  type SpaceKindOrLocal,
} from '@/db/spaces';
import { rekeyRecords, type SpaceRecords } from '@/domain/copy';
import { createDefaultSettings, normalizeSettings } from '@/domain/defaults';
import { KIND_OF_TABLE, stripMeta, type SpaceId, type Stored } from '@/domain/spaces';
import { SCHEMA_VERSION, type ExportFile, type ID, type Settings } from '@/domain/types';
import { ExportFileSchema } from './schemas';

export type ImportMode = 'merge' | 'replace';
/** merge: same id → keep newer updatedAt ('newer') or import as a copy with a new id ('copy'). Local only. */
export type MergeStrategy = 'newer' | 'copy';

/** Lines for the report besides the counts. */
export type ImportNote = 'space-settings-skipped';

export interface TableReport {
  added: number;
  updated: number;
  skipped: number;
}
export interface ImportReport {
  plays: TableReport;
  athletes: TableReport;
  lineups: TableReport;
  matchups: TableReport;
  installs: TableReport;
  settings: TableReport;
  /** 'space-settings-skipped': the file's space settings were not applied (team member). */
  notes: ImportNote[];
}

/** importData called with a mode the active space does not allow ("replace" in a team). */
export class ImportModeError extends Error {
  constructor(
    readonly mode: ImportMode,
    readonly spaceKind: SpaceKindOrLocal,
  ) {
    super(`import mode "${mode}" is not allowed in a ${spaceKind} space`);
    this.name = 'ImportModeError';
  }
}

export type ParseResult = { ok: true; file: ExportFile } | { ok: false; errors: string[] };

const MAX_ERRORS = 20;
const RECORD_TABLES = ['plays', 'athletes', 'lineups', 'matchups', 'installs'] as const;
type RecordTable = (typeof RECORD_TABLES)[number];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** JSON.parse + migrate (migrateRecord) + zod validation. Never throws. */
export function parseImport(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`JSON: ${errMessage(e)}`] };
  }
  if (!isObject(raw)) return { ok: false, errors: ['File: not a JSON object'] };
  if (raw.app !== 'flagbook') return { ok: false, errors: ['app: expected "flagbook"'] };
  const fileVersion = raw.schemaVersion;
  if (typeof fileVersion !== 'number' || !Number.isInteger(fileVersion) || fileVersion < 0) {
    return { ok: false, errors: ['schemaVersion: expected a non-negative integer'] };
  }
  if (fileVersion > SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [`schemaVersion ${fileVersion}: file from a newer app version (current ${SCHEMA_VERSION})`],
    };
  }
  if (!isObject(raw.data)) return { ok: false, errors: ['data: expected an object'] };

  const errors: string[] = [];
  const data: Record<string, unknown> = {};
  const migrate = (table: TableName, rec: unknown, path: string): unknown => {
    const own = isObject(rec) && typeof rec.schemaVersion === 'number' ? rec.schemaVersion : fileVersion;
    try {
      return migrateRecord(table, rec, own);
    } catch (e) {
      errors.push(`${path}: ${errMessage(e)}`);
      return rec;
    }
  };
  for (const table of RECORD_TABLES) {
    const list = raw.data[table];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(`data.${table}: expected an array`);
      continue;
    }
    data[table] = list.map((rec, i) => migrate(table, rec, `data.${table}[${i}]`));
  }
  if (raw.data.settings !== undefined) {
    const migrated = migrate('settings', raw.data.settings, 'data.settings');
    // Files from older app versions lack newer tuning/preset keys: fill them with defaults (D-22).
    data.settings = isObject(migrated) ? normalizeSettings(migrated as unknown as Settings) : migrated;
  }
  if (errors.length > 0) return { ok: false, errors: errors.slice(0, MAX_ERRORS) };

  const parsed = ExportFileSchema.safeParse({
    app: raw.app,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: raw.exportedAt,
    data,
  });
  if (!parsed.success) {
    const msgs = parsed.error.issues.map((issue) => {
      const path = issue.path
        .map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? p : `.${p}`))
        .join('');
      return `${path || 'file'}: ${issue.message}`;
    });
    return { ok: false, errors: msgs.slice(0, MAX_ERRORS) };
  }
  return { ok: true, file: parsed.data };
}

const emptyReport = (): TableReport => ({ added: 0, updated: 0, skipped: 0 });

/** Record tables in write order (a record's references are written before it, so pushes go in that order). */
const WRITE_ORDER = [
  'plays',
  'athletes',
  'lineups',
  'matchups',
  'installs',
] as const satisfies readonly RecordTable[];

type AnyTable = Table<Stored<{ id: ID; updatedAt: number }>, ID>;

function tables(): Record<RecordTable, AnyTable> {
  const db = getDb();
  return {
    plays: db.plays as unknown as AnyTable,
    athletes: db.athletes as unknown as AnyTable,
    lineups: db.lineups as unknown as AnyTable,
    matchups: db.matchups as unknown as AnyTable,
    installs: db.installs as unknown as AnyTable,
  };
}

/** The file's records in `spaceId`, without any sync meta the file may carry. */
function fileRecords(file: ExportFile, spaceId: SpaceId): SpaceRecords {
  const own = <T extends object>(list: T[] | undefined): Stored<T>[] =>
    (list ?? []).map((r) => ({ ...stripMeta(r as Stored<T>), spaceId }));
  const d = file.data;
  return {
    plays: own(d.plays),
    athletes: own(d.athletes),
    lineups: own(d.lineups),
    matchups: own(d.matchups),
    installs: own(d.installs),
  };
}

/** Ids of `recs` already held by a stored record (any space, or only other spaces than `spaceId`). */
async function takenIds(recs: SpaceRecords, notIn?: SpaceId): Promise<Set<ID>> {
  const tbl = tables();
  const taken = new Set<ID>();
  for (const name of WRITE_ORDER) {
    const stored = await tbl[name].bulkGet(recs[name].map((r) => r.id));
    for (const s of stored) if (s && s.spaceId !== notIn) taken.add(s.id);
  }
  return taken;
}

/** Write every record of `recs` through the shared helpers (stamps the space, queues puts when synced). */
async function putAll(tx: Transaction, recs: SpaceRecords, spaceId: SpaceId, report: ImportReport) {
  const tbl = tables();
  for (const name of WRITE_ORDER) {
    const list = recs[name] as Stored<{ id: ID; updatedAt: number }>[];
    await putRecords(tx, tbl[name], list, spaceId);
    report[name].added += list.length;
  }
}

/** Merge by the 'newer' rule (local only). An id held by another space is skipped (never moved). */
async function mergeNewer(tx: Transaction, recs: SpaceRecords, spaceId: SpaceId, report: ImportReport) {
  const tbl = tables();
  for (const name of WRITE_ORDER) {
    const incoming = recs[name] as Stored<{ id: ID; updatedAt: number }>[];
    const existing = await tbl[name].bulkGet(incoming.map((r) => r.id));
    const write: typeof incoming = [];
    const r = report[name];
    incoming.forEach((rec, i) => {
      const stored = existing[i];
      if (!stored) {
        write.push(rec);
        r.added++;
      } else if (stored.spaceId === spaceId && rec.updatedAt > stored.updatedAt) {
        write.push(rec);
        r.updated++;
      } else r.skipped++;
    });
    // putRecords keeps the stored row's version / createdBy / originId
    await putRecords(tx, tbl[name], write, spaceId);
  }
}

/**
 * Remove every record of `spaceId` (other spaces untouched). In a synced space a record the server has
 * (it carries a version) queues a delete; one never pushed is dropped together with its outbox row.
 */
async function clearSpace(tx: Transaction, spaceId: SpaceId): Promise<void> {
  const db = getDb();
  const tbl = tables();
  const synced = isSyncedSpace(spaceId);
  for (const name of WRITE_ORDER) {
    const rows = await listInSpace(tbl[name], spaceId);
    await tbl[name].bulkDelete(rows.map((r) => r.id));
    if (!synced) continue;
    for (const row of rows) {
      if (row.version === undefined) {
        await db.outbox.where('recordId').equals(row.id).delete();
      } else {
        await queueChange(tx, {
          recordId: row.id,
          kind: KIND_OF_TABLE[name],
          spaceId,
          op: 'delete',
          baseVersion: row.version,
        });
      }
    }
  }
  if (!synced) await db.outbox.where('spaceId').equals(spaceId).delete();
}

/** JSON with object keys sorted, so key order never counts as a change. */
function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x !== null && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
}

const same = (a: unknown, b: unknown): boolean => stableJson(a) === stableJson(b);

/**
 * The file's wristband picks for the space it was exported from, with play ids mapped by `playIdMap`
 * (file id → stored id; unmapped ids dropped). The file does not name its source space: the source entry is
 * the one whose picks hit the most file plays (ids are unique across spaces, so other entries hit none).
 * Undefined when no entry picks a file play.
 */
export function sourcePicks(ui: Settings['ui'], playIdMap: ReadonlyMap<ID, ID>): WristbandPicks | undefined {
  const entries = [...Object.values(ui.wristbandBySpace ?? {}), ...(ui.wristband ? [ui.wristband] : [])];
  let best: WristbandPicks | undefined;
  let hits = 0;
  for (const e of entries) {
    const n = e.playIds.filter((id) => playIdMap.has(id)).length;
    if (n > hits) {
      best = e;
      hits = n;
    }
  }
  if (!best) return undefined;
  const playIds = best.playIds.flatMap((id) => {
    const to = playIdMap.get(id);
    return to === undefined ? [] : [to];
  });
  return { playIds, layout: best.layout };
}

/**
 * The file's `ui` for this device: the file's preferences, but this device's wristband picks for every space
 * (picks are per device and per space). `picks`, when given (replace only), becomes the active space's entry.
 */
function deviceUi(
  fileUi: Settings['ui'],
  current: Settings['ui'],
  spaceId: SpaceId,
  picks: WristbandPicks | undefined,
): Settings['ui'] {
  const { wristband: _w, wristbandBySpace: _b, ...rest } = fileUi;
  const ui: Settings['ui'] = { ...rest };
  if (current.wristband !== undefined) ui.wristband = current.wristband;
  const bySpace = picks ? { ...current.wristbandBySpace, [spaceId]: picks } : current.wristbandBySpace;
  if (bySpace !== undefined) ui.wristbandBySpace = bySpace;
  return ui;
}

/**
 * Apply the file's settings through the settings path (space keys into the active space, queued when
 * synced; `ui` / `lastExportAt` into the device row). Space keys apply only if the user may write them;
 * otherwise a note is added when they differ. Wristband picks: see deviceUi.
 * added: nothing stored yet; updated: a key that applies differs; skipped: nothing that applies differs.
 */
async function importSettings(
  tx: Transaction,
  spaceId: SpaceId,
  access: SpaceAccess,
  file: Settings,
  picks: WristbandPicks | undefined,
  report: ImportReport,
): Promise<void> {
  const db = getDb();
  const device = await db.settings.get('app');
  const spaceRow = await db.spaceSettings.get(spaceId);
  const merged = mergeSettings(device, spaceRow);
  const current = merged as unknown as Record<string, unknown>;
  const incoming = file as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = { ui: deviceUi(file.ui, merged.ui, spaceId, picks) };
  if (file.lastExportAt !== undefined) patch.lastExportAt = file.lastExportAt;
  const spaceKeys = canWriteSpaceSettings(access);
  if (spaceKeys) for (const k of SPACE_SETTING_KEYS) patch[k] = incoming[k];
  else if (SPACE_SETTING_KEYS.some((k) => !same(current[k], incoming[k]))) {
    report.notes.push('space-settings-skipped');
  }

  const r = report.settings;
  if (!device && (!spaceKeys || !spaceRow)) r.added = 1;
  else if (Object.entries(patch).some(([k, v]) => !same(current[k], v))) r.updated = 1;
  else r.skipped = 1;
  if (r.added || r.updated) await writeSettings(tx, spaceId, patch as SettingsPatch);
}

/** Replace with a file without settings: the space falls back to the defaults (and tells the server). */
async function resetSpaceSettings(tx: Transaction, spaceId: SpaceId): Promise<void> {
  if (!isSyncedSpace(spaceId)) {
    await getDb().spaceSettings.delete(spaceId);
    return;
  }
  const defaults = createDefaultSettings();
  const patch: SettingsPatch = {};
  for (const k of SPACE_SETTING_KEYS) (patch as Record<string, unknown>)[k] = defaults[k];
  await writeSettings(tx, spaceId, patch);
}

/**
 * Write a parsed file into the active space in ONE rw transaction (nothing written on failure).
 * - local, merge: per record by id (see MergeStrategy); 'copy' re-keys colliding ids and rewrites references.
 * - local, replace: clear the local space, then add all (an id held by another space gets a new id).
 * - personal / team: every record gets a fresh id; every write queues an outbox put. merge strategies do not
 *   matter (no collisions). replace (personal only) clears the space first, queueing deletes for synced records.
 * Throws ImportModeError for replace in a team, before writing anything (the space kind is read in the
 * same transaction). Wristband picks: merge keeps every device pick; replace sets the active space's entry
 * from the file's source-space picks, remapped to the written ids.
 */
export async function importData(
  parsed: ExportFile,
  mode: ImportMode,
  strategy: MergeStrategy = 'newer',
): Promise<ImportReport> {
  const db = getDb();
  const spaceId = getActiveSpaceId();
  const recs = fileRecords(parsed, spaceId);
  const scope = [
    db.plays,
    db.athletes,
    db.lineups,
    db.matchups,
    db.installs,
    db.settings,
    db.spaceSettings,
    db.outbox,
    db.spaces,
  ];
  try {
    return await db.transaction('rw', scope, async (tx) => {
      const access = await readSpaceAccess(spaceId);
      if (mode === 'replace' && !canReplaceSpace(access.kind)) throw new ImportModeError(mode, access.kind);
      const report: ImportReport = {
        plays: emptyReport(),
        athletes: emptyReport(),
        lineups: emptyReport(),
        matchups: emptyReport(),
        installs: emptyReport(),
        settings: emptyReport(),
        notes: [],
      };
      /** Re-key with `keep` and write all; returns file play id → written play id. */
      const rekeyAndPut = async (keep: (id: ID) => boolean): Promise<Map<ID, ID>> => {
        const out = rekeyRecords(recs, nanoid, keep).recs;
        await putAll(tx, out, spaceId, report);
        return new Map(recs.plays.map((p, i) => [p.id, out.plays[i]?.id ?? p.id]));
      };

      if (mode === 'replace') await clearSpace(tx, spaceId);
      let playIdMap: Map<ID, ID> | undefined;
      if (access.kind !== 'local') {
        playIdMap = await rekeyAndPut(() => false);
      } else if (mode === 'replace') {
        const taken = await takenIds(recs, spaceId);
        playIdMap = await rekeyAndPut((id) => !taken.has(id));
      } else if (strategy === 'newer') {
        await mergeNewer(tx, recs, spaceId, report);
      } else {
        const taken = await takenIds(recs);
        await rekeyAndPut((id) => !taken.has(id));
      }

      const settings = parsed.data.settings;
      // wristband picks follow the file only on replace (merge never touches any picks)
      const picks =
        mode === 'replace' && settings && playIdMap ? sourcePicks(settings.ui, playIdMap) : undefined;
      if (settings) await importSettings(tx, spaceId, access, settings, picks, report);
      else if (mode === 'replace') await resetSpaceSettings(tx, spaceId);
      return report;
    });
  } catch (e) {
    if (!(e instanceof ImportModeError)) reportDbError(e);
    throw e;
  }
}
