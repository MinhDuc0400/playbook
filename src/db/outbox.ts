/**
 * Outbox of local changes waiting to be pushed (FR-SYNC-02). One row per record (`&recordId`):
 * - a later change replaces `op` and keeps the earlier `baseVersion` (and `seq`; the sync engine sends rows in
 *   reference order by kind, then `seq`, so an older row never goes out before a record it now references);
 * - deleting a record whose row is a never-pushed `put` (`baseVersion: null`) drops the row instead;
 * - `queuedAt` of a coalesced row always moves forward, so the sync engine can tell a row changed mid-push.
 * Writes happen inside the caller's transaction, so a record and its outbox row commit or abort together.
 */
import type { Transaction } from 'dexie';
import type { RecordKind } from '@/api/contract';
import type { SpaceId } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { withDbErrors } from './errors';
import { getDb } from './schema';

const writeListeners = new Set<() => void>();

/** Subscribe to "a local change was queued and committed" (not fired for pulled writes). Returns unsubscribe. */
export function onLocalWrite(cb: () => void): () => void {
  writeListeners.add(cb);
  return () => {
    writeListeners.delete(cb);
  };
}

/** Notify listeners now. Used after the queueing transaction commits, and by tests. */
export function emitLocalWrite(): void {
  for (const cb of [...writeListeners]) cb();
}

const hooked = new WeakSet<Transaction>();
/** Emit once per transaction, after it commits (an aborted transaction queued nothing). */
function emitAfterCommit(tx: Transaction): void {
  if (hooked.has(tx)) return;
  hooked.add(tx);
  tx.on('complete', emitLocalWrite);
}

export interface OutboxEntry {
  seq?: number;
  recordId: ID;
  kind: RecordKind;
  spaceId: SpaceId;
  op: 'put' | 'delete';
  baseVersion: number | null;
  queuedAt: number;
}

/** Queue one change inside `tx` (its scope must include the `outbox` table). */
export async function queueChange(tx: Transaction, e: Omit<OutboxEntry, 'seq' | 'queuedAt'>): Promise<void> {
  const outbox = tx.table<OutboxEntry, number>('outbox');
  emitAfterCommit(tx);
  const now = Date.now();
  const prev = await outbox.where('recordId').equals(e.recordId).first();
  if (!prev) {
    await outbox.add({ ...e, queuedAt: now });
    return;
  }
  if (e.op === 'delete' && prev.op === 'put' && prev.baseVersion === null) {
    // created and deleted before any push: the server never saw it
    await outbox.delete(prev.seq as number);
    return;
  }
  const queuedAt = Math.max(now, prev.queuedAt + 1);
  await outbox.put({ ...prev, kind: e.kind, spaceId: e.spaceId, op: e.op, queuedAt });
}

/** Rows in queue order (seq), optionally for one space. */
export async function listOutbox(spaceId?: SpaceId): Promise<OutboxEntry[]> {
  return withDbErrors(async () => {
    const db = getDb();
    const rows =
      spaceId === undefined
        ? await db.outbox.orderBy('seq').toArray()
        : await db.outbox.where('spaceId').equals(spaceId).sortBy('seq');
    return rows;
  });
}

/** Drop the rows of these records (after a push was accepted). */
export async function clearOutbox(recordIds: ID[]): Promise<void> {
  if (recordIds.length === 0) return;
  return withDbErrors(async () => {
    const db = getDb();
    await db.transaction('rw', db.outbox, () => db.outbox.where('recordId').anyOf(recordIds).delete());
  });
}

/** Number of rows waiting to be pushed. */
export async function countOutbox(): Promise<number> {
  return withDbErrors(async () => getDb().outbox.count());
}
