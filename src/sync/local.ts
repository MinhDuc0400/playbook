/**
 * Local-side helpers shared by the sync engine parts (FR-SYNC-05): tables by kind, display names, cursors,
 * outbox rows and the signed-in user snapshot. Callers pass the db so these run inside their transaction.
 */
import type { Table, Transaction } from 'dexie';
import type { RecordKind, SessionUser, SpaceInfo } from '@/api/contract';
import type { OutboxEntry } from '@/db/outbox';
import type { FlagDB } from '@/db/schema';
import type { SpaceId, SpaceTableName, Stored } from '@/domain/spaces';
import type { Athlete, ID, Install, Lineup, Matchup, Play } from '@/domain/types';
import { t } from '@/i18n/vi';
import type { SyncNotice } from './engine';

export type DataKind = Exclude<RecordKind, 'settings'>;
export type AnyRecord = Play | Matchup | Install | Athlete | Lineup;
export type AnyTable = Table<Stored<AnyRecord>, ID>;
export type Cursors = Record<SpaceId, number>;

export const TABLE_OF_KIND: Readonly<Record<DataKind, SpaceTableName>> = {
  play: 'plays',
  matchup: 'matchups',
  install: 'installs',
  athlete: 'athletes',
  lineup: 'lineups',
};

/** Dependency order: a table comes after the tables its records reference. */
export const WRITE_ORDER: readonly SpaceTableName[] = [
  'plays',
  'athletes',
  'lineups',
  'matchups',
  'installs',
];

export function tableOf(db: SyncDb, kind: DataKind): AnyTable {
  return db[TABLE_OF_KIND[kind]] as unknown as AnyTable;
}

const SYNC_TABLES = [
  'plays',
  'matchups',
  'installs',
  'athletes',
  'lineups',
  'outbox',
  'spaceSettings',
  'syncMeta',
  'spaces',
  'settings',
] as const;

/** The tables the engine reads and writes. */
export type SyncDb = Pick<FlagDB, (typeof SYNC_TABLES)[number]>;

/** Every table the engine touches; its transactions use this scope. */
export function syncTables(db: FlagDB): Table[] {
  return SYNC_TABLES.map((name) => db[name] as Table);
}

/**
 * The sync tables bound to `tx`: every operation goes to that transaction, never to the ambient one. Dexie's
 * ambient zone does not survive every chain of native awaits (it was lost returning from a nested async copy
 * planner), and an operation that misses the transaction lets it commit before its body is done.
 */
export function inTx(tx: Transaction): SyncDb {
  return Object.fromEntries(SYNC_TABLES.map((name) => [name, tx.table(name)])) as unknown as SyncDb;
}

/** Run `body` in one read-write transaction over the sync tables, with tables bound to it. */
export function writeTx<T>(db: FlagDB, body: (tdb: SyncDb, tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction('rw', syncTables(db), (tx) => body(inTx(tx), tx));
}

export function settingsRecordId(spaceId: SpaceId): ID {
  return `settings:${spaceId}`;
}

export function outboxRow(db: SyncDb, recordId: ID): Promise<OutboxEntry | undefined> {
  return db.outbox.where('recordId').equals(recordId).first();
}

/** `row` is still the row that was sent: queueChange keeps `seq` on a coalesce but always moves `queuedAt`. */
export function sameRow(row: OutboxEntry | undefined, sent: OutboxEntry): boolean {
  return row !== undefined && row.seq === sent.seq && row.queuedAt === sent.queuedAt;
}

/** What the user sees as the record's name. An unnamed matchup is "<offense> vs <defense>", as in the list. */
export async function displayName(db: SyncDb, kind: DataKind, rec: AnyRecord): Promise<string> {
  if (kind !== 'matchup') return (rec as Exclude<AnyRecord, Matchup>).name;
  const m = rec as Matchup;
  if (m.name) return m.name;
  const s = t.playbookActions.matchupList;
  const [o, d] = await db.plays.bulkGet([m.offensePlayId, m.defensePlayId]);
  return s.versus(o?.name ?? s.unknownPlay, d?.name ?? s.unknownPlay);
}

/** Cursors are per user: another account's cursors (and so its spaces) are never read by this user's sync. */
function cursorsKey(userId: string): string {
  return `cursors:${userId}`;
}

export async function readCursors(db: SyncDb, userId: string): Promise<Cursors> {
  const v = (await db.syncMeta.get(cursorsKey(userId)))?.value;
  return v && typeof v === 'object' ? { ...(v as Cursors) } : {};
}

export async function writeCursors(db: SyncDb, userId: string, cursors: Cursors): Promise<void> {
  await db.syncMeta.put({ key: cursorsKey(userId), value: cursors });
}

/** Keep the space's cursor below `version`, so the next pull fetches the record at `version` (or later) again. */
export async function lowerCursor(
  db: SyncDb,
  userId: string,
  spaceId: SpaceId,
  version: number,
): Promise<void> {
  const cursors = await readCursors(db, userId);
  cursors[spaceId] = Math.max(0, Math.min(cursors[spaceId] ?? 0, version - 1));
  await writeCursors(db, userId, cursors);
}

interface SessionSnapshot {
  user: SessionUser;
  spaces: SpaceInfo[];
}

/** The signed-in user snapshot written by refreshSession, or undefined when signed out. */
export async function readSnapshot(db: SyncDb): Promise<SessionSnapshot | undefined> {
  const v = (await db.syncMeta.get('session'))?.value as SessionSnapshot | undefined;
  return v && v.user && Array.isArray(v.spaces) ? v : undefined;
}

/**
 * Synced spaces of the signed-in user: the session snapshot's spaces plus the spaces in this user's cursors.
 * Records, outbox rows and `spaces` rows left by another account are never part of it.
 */
export async function userSpaceIds(db: SyncDb, userId: string): Promise<Set<SpaceId>> {
  const snap = await readSnapshot(db);
  const ids = new Set<SpaceId>(Object.keys(await readCursors(db, userId)));
  if (snap?.user.id === userId) for (const s of snap.spaces) ids.add(s.id);
  return ids;
}

/** The signed-in user's personal space (a `spaces` row of kind personal that the user owns). */
export async function personalSpaceId(db: SyncDb, userId: string): Promise<SpaceId | undefined> {
  const rows = await db.spaces.toArray();
  return rows.find((s) => s.kind === 'personal' && s.ownerId === userId)?.id;
}

/** Structural equality of JSON-like values (key order ignored, as a jsonb round-trip may reorder keys). */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const NOTICE_ORDER: readonly SyncNotice['kind'][] = [
  'conflict-copy',
  'own-copy',
  'rejected',
  'space-removed',
  'update-required',
];

/**
 * Notices collected during one sync, sent once at the end: one per kind, names without duplicates. A record
 * that is gone locally now (a refused delete) is named after the pull restores it (`resolve`); if the run
 * fails before that, its id stands in.
 */
export class Notices {
  private readonly byKind = new Map<SyncNotice['kind'], string[]>();
  private pending: { kind: SyncNotice['kind']; recordKind: DataKind; id: ID }[] = [];

  add(kind: SyncNotice['kind'], name: string): void {
    const names = this.byKind.get(kind) ?? [];
    if (!names.includes(name)) names.push(name);
    this.byKind.set(kind, names);
  }

  /** Name the record later, from the local table (call `resolve` after the pull). */
  addRecord(kind: SyncNotice['kind'], recordKind: DataKind, id: ID): void {
    this.pending.push({ kind, recordKind, id });
  }

  async resolve(db: SyncDb): Promise<void> {
    for (const p of this.pending) {
      const rec = await tableOf(db, p.recordKind).get(p.id);
      this.add(p.kind, rec ? await displayName(db, p.recordKind, rec) : p.id);
    }
    this.pending = [];
  }

  flush(notify: (n: SyncNotice) => void): void {
    for (const p of this.pending) this.add(p.kind, p.id);
    this.pending = [];
    for (const kind of NOTICE_ORDER) {
      const names = this.byKind.get(kind);
      if (names && names.length > 0) notify({ kind, names });
    }
    this.byKind.clear();
  }
}
