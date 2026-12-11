/**
 * Generic table repository (NFR-ARC-04: components use repositories, never Dexie), scoped to the active
 * space (FR-SYNC-02): reads only see records of the active space; writes stamp it and, in a synced space,
 * queue an outbox row in the same transaction.
 */
import type { Table, Transaction } from 'dexie';
import type { RecordKind } from '@/api/contract';
import {
  KIND_OF_TABLE,
  type RecordMeta,
  type SpaceId,
  type SpaceTableName,
  type Stored,
} from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { getActiveSpaceId, isSyncedSpace } from '../activeSpace';
import { withDbErrors } from '../errors';
import { queueChange } from '../outbox';

export interface Repo<T extends { id: ID }> {
  get(id: ID): Promise<T | undefined>;
  getMany(ids: ID[]): Promise<(T | undefined)[]>;
  list(): Promise<T[]>;
  /** Write as-is inside a rw transaction. Callers set updatedAt. */
  put(rec: T): Promise<void>;
  bulkPut(recs: T[]): Promise<void>;
  remove(id: ID): Promise<void>;
  count(): Promise<number>;
}

type SpaceTable<T> = Table<Stored<T>, ID>;

/** The record if it belongs to `spaceId`, else undefined. */
export function inSpace<T>(rec: Stored<T> | undefined, spaceId: SpaceId): Stored<T> | undefined {
  return rec && rec.spaceId === spaceId ? rec : undefined;
}

/**
 * Stored form of `rec` for a local write: its own spaceId if it carries one, else `spaceId`.
 * `version` belongs to sync: it is the stored row's (same record, same space) or absent, never the caller's
 * (a record loaded before a pull would otherwise roll it back). `createdBy` of a stored row is kept;
 * `originId` is the caller's, else the stored row's. `syncError` is dropped: a local edit is a new attempt.
 */
export function stampRecord<T extends { id: ID }>(
  rec: T,
  prev: Stored<T> | undefined,
  spaceId: SpaceId,
): Stored<T> {
  const own = rec as T & Partial<RecordMeta>;
  const { version: _ignored, syncError: _cleared, ...rest } = own;
  const out = { ...rest, spaceId: own.spaceId ?? spaceId } as Stored<T>;
  const same = prev && prev.spaceId === out.spaceId ? prev : undefined;
  if (same?.version !== undefined) out.version = same.version;
  if (same?.createdBy !== undefined) out.createdBy = same.createdBy;
  if (out.originId === undefined && same?.originId !== undefined) out.originId = same.originId;
  return out;
}

/** A put whose id is already held by a record of another space (ids are one key space across spaces). */
export class CrossSpaceIdError extends Error {
  constructor(
    readonly table: string,
    readonly id: ID,
    readonly heldBy: SpaceId,
    readonly spaceId: SpaceId,
  ) {
    super(`${table} ${id} belongs to space ${heldBy}, not ${spaceId}`);
    this.name = 'CrossSpaceIdError';
  }
}

function kindOf(table: Table): RecordKind {
  const kind = KIND_OF_TABLE[table.name as SpaceTableName] as RecordKind | undefined;
  if (!kind) throw new Error(`not a space table: ${table.name}`);
  return kind;
}

/**
 * Put records inside `tx` (scope: `table` + outbox): stamp each (see stampRecord) and, for those in a
 * synced space, queue a put whose baseVersion is the stored row's version (null for a new record).
 * Throws CrossSpaceIdError, before writing anything, if an id is held by a record of another space.
 */
export async function putRecords<T extends { id: ID }>(
  tx: Transaction,
  table: SpaceTable<T>,
  recs: readonly T[],
  spaceId: SpaceId,
): Promise<Stored<T>[]> {
  if (recs.length === 0) return [];
  const prevs = await table.bulkGet(recs.map((r) => r.id));
  const next = recs.map((rec, i) => stampRecord(rec, prevs[i], spaceId));
  next.forEach((rec, i) => {
    const prev = prevs[i];
    if (prev && prev.spaceId !== rec.spaceId) {
      throw new CrossSpaceIdError(table.name, rec.id, prev.spaceId, rec.spaceId);
    }
  });
  await table.bulkPut(next);
  for (let i = 0; i < next.length; i++) {
    const rec = next[i] as Stored<T>;
    if (!isSyncedSpace(rec.spaceId)) continue;
    await queueChange(tx, {
      recordId: rec.id,
      kind: kindOf(table),
      spaceId: rec.spaceId,
      op: 'put',
      baseVersion: inSpace(prevs[i], rec.spaceId)?.version ?? null,
    });
  }
  return next;
}

/** putRecords for one record. Returns what was written. */
export async function putRecord<T extends { id: ID }>(
  tx: Transaction,
  table: SpaceTable<T>,
  rec: T,
  spaceId: SpaceId,
): Promise<Stored<T>> {
  const [out] = await putRecords(tx, table, [rec], spaceId);
  return out as Stored<T>;
}

/**
 * Delete one record of `spaceId` inside `tx` (scope: `table` + outbox); a record of another space is left
 * alone. In a synced space a delete is queued. Returns whether something was deleted.
 */
export async function deleteRecord<T extends { id: ID }>(
  tx: Transaction,
  table: SpaceTable<T>,
  id: ID,
  spaceId: SpaceId,
): Promise<boolean> {
  const prev = inSpace(await table.get(id), spaceId);
  if (!prev) return false;
  await table.delete(id);
  if (isSyncedSpace(spaceId)) {
    await queueChange(tx, {
      recordId: id,
      kind: kindOf(table),
      spaceId,
      op: 'delete',
      baseVersion: prev.version ?? null,
    });
  }
  return true;
}

/** All records of `spaceId` (primary-key order). */
export function listInSpace<T>(table: SpaceTable<T>, spaceId: SpaceId): Promise<Stored<T>[]> {
  return table.where('spaceId').equals(spaceId).toArray();
}

/**
 * Build a Repo over a table getter (getter so tests can reset the DB). All ops go through withDbErrors and
 * read the active space at call time.
 */
export function createRepo<T extends { id: ID }>(table: () => SpaceTable<T>): Repo<T> {
  const write = (fn: (tx: Transaction, t: SpaceTable<T>, spaceId: SpaceId) => Promise<unknown>) =>
    withDbErrors(async () => {
      const t = table();
      const spaceId = getActiveSpaceId();
      await t.db.transaction('rw', t, t.db.table('outbox'), (tx) => fn(tx, t, spaceId));
    });
  return {
    get: (id) => withDbErrors(async () => inSpace(await table().get(id), getActiveSpaceId())),
    getMany: (ids) =>
      withDbErrors(async () => {
        const spaceId = getActiveSpaceId();
        return (await table().bulkGet(ids)).map((r) => inSpace(r, spaceId));
      }),
    list: () => withDbErrors(() => listInSpace(table(), getActiveSpaceId())),
    put: (rec) => write((tx, t, spaceId) => putRecord(tx, t, rec, spaceId)),
    bulkPut: (recs) => write((tx, t, spaceId) => putRecords(tx, t, recs, spaceId)),
    remove: (id) => write((tx, t, spaceId) => deleteRecord(tx, t, id, spaceId)),
    count: () => withDbErrors(() => table().where('spaceId').equals(getActiveSpaceId()).count()),
  };
}
