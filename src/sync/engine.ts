/**
 * Sync engine (FR-SYNC-05, FR-SYNC-06, FR-SYNC-07): push the outbox in batches, then pull until `!hasMore`.
 * One run at a time per tab (concurrent calls share the running promise); cross-tab locking is not done here.
 * A failure never deletes outbox rows. Rejections are resolved in conflicts.ts, pulled data written in
 * applyPull.ts.
 */
import type { PushChange, PushResponse, RecordKind } from '@/api/contract';
import { isSyncedSpace } from '@/db/activeSpace';
import type { OutboxEntry } from '@/db/outbox';
import { inSpace } from '@/db/repos/base';
import { SPACE_SETTING_KEYS } from '@/db/repos/settings';
import { getDb } from '@/db/schema';
import { stripMeta, type SpaceId } from '@/domain/spaces';
import { SCHEMA_VERSION, type ID } from '@/domain/types';
import { ApiHttpError, OfflineError, type ApiClient } from './apiClient';
import { pullAll } from './applyPull';
import { resolveRejections } from './conflicts';
import {
  Notices,
  outboxRow,
  readSnapshot,
  sameRow,
  tableOf,
  userSpaceIds,
  writeTx,
  type SyncDb,
} from './local';

export type SyncOutcome =
  | { ok: true; pushed: number; pulled: number; conflicts: number }
  | {
      ok: false;
      reason: 'offline' | 'signed-out' | 'update-required' | 'server-outdated' | 'error';
      message?: string;
    };

export interface SyncEngine {
  syncNow(): Promise<SyncOutcome>;
}

export type SyncNotice = {
  kind: 'conflict-copy' | 'own-copy' | 'rejected' | 'space-removed' | 'update-required';
  names: string[];
};

interface Deps {
  api: ApiClient;
  now: () => number;
  newId: () => ID;
  notify: (n: SyncNotice) => void;
}

const BATCH_SIZE = 200;
/** Safety net; a batch that changes nothing already ends the push. */
const MAX_BATCHES = 1000;

export function createSyncEngine(deps: Deps): SyncEngine {
  let running: Promise<SyncOutcome> | null = null;
  return {
    syncNow() {
      running ??= run(deps).finally(() => {
        running = null;
      });
      return running;
    },
  };
}

async function run(deps: Deps): Promise<SyncOutcome> {
  const notices = new Notices();
  try {
    const snap = await readSnapshot(getDb());
    if (!snap) return { ok: false, reason: 'signed-out' };
    const { pushed, conflicts } = await pushAll(deps, notices, snap.user.id);
    const pulled = await pullAll(deps.api, {
      userId: snap.user.id,
      newId: deps.newId,
      now: deps.now(),
      notices,
    });
    await notices.resolve(getDb());
    return { ok: true, pushed, pulled, conflicts };
  } catch (e) {
    const out = failure(e);
    // the app is older than the server: the outbox stays, the user is asked to reload (spec "Versions")
    if (!out.ok && out.reason === 'update-required') deps.notify({ kind: 'update-required', names: [] });
    return out;
  } finally {
    notices.flush(deps.notify);
  }
}

/** Message of the server's 409 when the client's schemaVersion is newer than the deployment's. */
export const SERVER_OUTDATED = 'server-outdated';

function failure(e: unknown): SyncOutcome {
  if (e instanceof OfflineError) return { ok: false, reason: 'offline' };
  if (e instanceof ApiHttpError && e.status === 426) return { ok: false, reason: 'update-required' };
  if (e instanceof ApiHttpError && e.status === 409 && e.message === SERVER_OUTDATED)
    return { ok: false, reason: 'server-outdated' };
  if (e instanceof ApiHttpError && e.status === 401) return { ok: false, reason: 'signed-out' };
  return { ok: false, reason: 'error', message: e instanceof Error ? e.message : String(e) };
}

interface Outgoing {
  row: OutboxEntry;
  change: PushChange;
}

async function pushAll(
  deps: Deps,
  notices: Notices,
  userId: string,
): Promise<{ pushed: number; conflicts: number }> {
  const db = getDb();
  let pushed = 0;
  let conflicts = 0;
  let last = '';
  /** Puts the server accepted during this run: a missing-ref pointing at one of them is retried, not marked. */
  const acceptedPuts = new Set<ID>();
  for (let i = 0; i < MAX_BATCHES; i++) {
    const mine = await userSpaceIds(db, userId);
    const batch = await writeTx(db, (tdb) => nextBatch(tdb, mine));
    if (batch.length === 0) break;
    const signature = batch.map(({ row }) => `${row.seq}:${row.queuedAt}:${row.baseVersion}`).join('|');
    if (signature === last) break; // the previous batch changed nothing: stop instead of looping
    last = signature;
    const res = await deps.api.push({ schemaVersion: SCHEMA_VERSION, changes: batch.map((b) => b.change) });
    const sent = new Map(batch.map((b) => [b.row.recordId, b.row]));
    pushed += await writeTx(db, (tdb) => applyAccepted(tdb, res.accepted, sent));
    for (const a of res.accepted) if (sent.get(a.id)?.op === 'put') acceptedPuts.add(a.id);
    conflicts += res.rejected.length;
    await resolveRejections(res.rejected, sent, {
      newId: deps.newId,
      now: deps.now(),
      notices,
      userId,
      acceptedPuts,
    });
  }
  return { pushed, conflicts };
}

/** Kinds in reference order: each kind's records only reference kinds before it (local.ts WRITE_ORDER). */
const KIND_ORDER: readonly RecordKind[] = ['play', 'athlete', 'lineup', 'matchup', 'install'];

/**
 * Position of a row in a push: puts in reference order, then the other kinds (settings), then deletes in reverse
 * reference order (installs before matchups before plays). The server checks references in request order, and a
 * coalesced outbox row keeps its old `seq`, so queue order alone can send a referrer before what it references.
 */
function pushRank(row: OutboxEntry): number {
  const i = KIND_ORDER.indexOf(row.kind);
  const n = KIND_ORDER.length;
  if (row.op === 'put') return i === -1 ? n : i;
  return n + 1 + (i === -1 ? n : n - 1 - i);
}

/** Outbox rows in push order: by pushRank, then queue order (`seq`) within a rank. */
export function pushOrder(rows: readonly OutboxEntry[]): OutboxEntry[] {
  return [...rows].sort((a, b) => pushRank(a) - pushRank(b) || (a.seq ?? 0) - (b.seq ?? 0));
}

/**
 * Up to BATCH_SIZE changes in push order (pushOrder over the whole outbox, so a referenced record never waits for
 * a later batch than its referrer), only for this user's spaces (rows another account left on the device are
 * never sent). Rows whose record has `syncError` are skipped; a put row whose record no longer exists in its
 * space has nothing to send and is dropped.
 */
async function nextBatch(db: SyncDb, mine: ReadonlySet<SpaceId>): Promise<Outgoing[]> {
  const out: Outgoing[] = [];
  for (const row of pushOrder(await db.outbox.orderBy('seq').toArray())) {
    if (out.length >= BATCH_SIZE) break;
    if (!isSyncedSpace(row.spaceId) || !mine.has(row.spaceId)) continue; // never another account's rows
    const body = await changeBody(db, row);
    if (body === 'skip') continue;
    if (body === 'orphan') {
      await db.outbox.delete(row.seq as number);
      continue;
    }
    const { recordId: id, kind, spaceId, op, baseVersion } = row;
    out.push({ row, change: { id, kind, spaceId, op, baseVersion, ...body } });
  }
  return out;
}

async function changeBody(
  db: SyncDb,
  row: OutboxEntry,
): Promise<Pick<PushChange, 'data' | 'originId'> | 'skip' | 'orphan'> {
  if (row.op === 'delete') return {};
  if (row.kind === 'settings') {
    const s = await db.spaceSettings.get(row.spaceId);
    if (!s) return 'orphan';
    const data: Record<string, unknown> = {};
    for (const k of SPACE_SETTING_KEYS) if (s[k] !== undefined) data[k] = s[k];
    return { data };
  }
  const rec = inSpace(await tableOf(db, row.kind).get(row.recordId), row.spaceId);
  if (!rec) return 'orphan';
  if (rec.syncError !== undefined) return 'skip';
  return rec.originId === undefined
    ? { data: stripMeta(rec) }
    : { data: stripMeta(rec), originId: rec.originId };
}

/**
 * Accepted changes: an outbox row still as sent is deleted; a row changed during the push (the user edited the
 * record again) stays, with the accepted version as its new base. `version: 0` means nothing was stored (delete
 * of a record the server never had): no version is written and a changed row's base becomes null. A record deleted locally during the push has no
 * row and no record left: nothing to do, the next pull brings it back.
 */
async function applyAccepted(
  db: SyncDb,
  accepted: PushResponse['accepted'],
  sent: ReadonlyMap<ID, OutboxEntry>,
): Promise<number> {
  let n = 0;
  for (const a of accepted) {
    const s = sent.get(a.id);
    if (!s) continue;
    n++;
    const row = await outboxRow(db, a.id);
    if (row && sameRow(row, s)) await db.outbox.delete(row.seq as number);
    // changed mid-push: rebase on what the server now holds (version 0: nothing, so the next push is a create)
    else if (row)
      await db.outbox.update(row.seq as number, { baseVersion: a.version > 0 ? a.version : null });
    if (a.version > 0) await setVersion(db, s, a.version);
  }
  return n;
}

async function setVersion(db: SyncDb, s: OutboxEntry, version: number): Promise<void> {
  if (s.kind === 'settings') {
    const row = await db.spaceSettings.get(s.spaceId);
    if (row) await db.spaceSettings.put({ ...row, version });
    return;
  }
  const table = tableOf(db, s.kind);
  const rec = inSpace(await table.get(s.recordId), s.spaceId);
  if (rec) await table.put({ ...rec, version });
}
