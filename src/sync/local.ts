/**
 * Local-side helpers shared by the sync engine parts (FR-SYNC-05): tables by kind, display names, cursors,
 * outbox rows and the signed-in user snapshot. Callers pass the db so these run inside their transaction.
 */
import type { Table } from 'dexie';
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

export function tableOf(db: FlagDB, kind: DataKind): AnyTable {
  return db[TABLE_OF_KIND[kind]] as unknown as AnyTable;
}

/** Every table the engine touches; its write transactions use this scope. */
export function syncTables(db: FlagDB): Table[] {
  return [
    db.plays,
    db.matchups,
    db.installs,
    db.athletes,
    db.lineups,
    db.outbox,
    db.spaceSettings,
    db.syncMeta,
    db.spaces,
    db.settings,
  ];
}

export function settingsRecordId(spaceId: SpaceId): ID {
  return `settings:${spaceId}`;
}

export function outboxRow(db: FlagDB, recordId: ID): Promise<OutboxEntry | undefined> {
  return db.outbox.where('recordId').equals(recordId).first();
}

/** `row` is still the row that was sent: queueChange keeps `seq` on a coalesce but always moves `queuedAt`. */
export function sameRow(row: OutboxEntry | undefined, sent: OutboxEntry): boolean {
  return row !== undefined && row.seq === sent.seq && row.queuedAt === sent.queuedAt;
}

/** What the user sees as the record's name. An unnamed matchup is "<offense> vs <defense>", as in the list. */
export async function displayName(db: FlagDB, kind: DataKind, rec: AnyRecord): Promise<string> {
  if (kind !== 'matchup') return (rec as Exclude<AnyRecord, Matchup>).name;
  const m = rec as Matchup;
  if (m.name) return m.name;
  const s = t.playbookActions.matchupList;
  const [o, d] = await db.plays.bulkGet([m.offensePlayId, m.defensePlayId]);
  return s.versus(o?.name ?? s.unknownPlay, d?.name ?? s.unknownPlay);
}

const CURSORS_KEY = 'cursors';

export async function readCursors(db: FlagDB): Promise<Cursors> {
  const v = (await db.syncMeta.get(CURSORS_KEY))?.value;
  return v && typeof v === 'object' ? { ...(v as Cursors) } : {};
}

export async function writeCursors(db: FlagDB, cursors: Cursors): Promise<void> {
  await db.syncMeta.put({ key: CURSORS_KEY, value: cursors });
}

/** Keep the space's cursor below `version`, so the next pull fetches the record at `version` (or later) again. */
export async function lowerCursor(db: FlagDB, spaceId: SpaceId, version: number): Promise<void> {
  const cursors = await readCursors(db);
  cursors[spaceId] = Math.max(0, Math.min(cursors[spaceId] ?? 0, version - 1));
  await writeCursors(db, cursors);
}

interface SessionSnapshot {
  user: SessionUser;
  spaces: SpaceInfo[];
}

/** The signed-in user snapshot written by refreshSession, or undefined when signed out. */
export async function readSnapshot(db: FlagDB): Promise<SessionSnapshot | undefined> {
  const v = (await db.syncMeta.get('session'))?.value as SessionSnapshot | undefined;
  return v && v.user && Array.isArray(v.spaces) ? v : undefined;
}

export async function personalSpaceId(db: FlagDB): Promise<SpaceId | undefined> {
  const rows = await db.spaces.toArray();
  return rows.find((s) => s.kind === 'personal')?.id;
}

const NOTICE_ORDER: readonly SyncNotice['kind'][] = [
  'conflict-copy',
  'own-copy',
  'rejected',
  'space-removed',
  'update-required',
];

/** Notices collected during one sync, sent once at the end: one per kind, names without duplicates. */
export class Notices {
  private readonly byKind = new Map<SyncNotice['kind'], string[]>();

  add(kind: SyncNotice['kind'], name: string): void {
    const names = this.byKind.get(kind) ?? [];
    if (!names.includes(name)) names.push(name);
    this.byKind.set(kind, names);
  }

  flush(notify: (n: SyncNotice) => void): void {
    for (const kind of NOTICE_ORDER) {
      const names = this.byKind.get(kind);
      if (names && names.length > 0) notify({ kind, names });
    }
    this.byKind.clear();
  }
}
