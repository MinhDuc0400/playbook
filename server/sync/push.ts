/**
 * Sync push (FR-SYNC-05): apply each queued client change with membership, id, permission, validation,
 * reference and version checks. One transaction per change, in request order: a rejected change never undoes
 * an accepted one, and a record can reference one created earlier in the same request. A change whose data the
 * database itself refuses (e.g. `\u0000` in a string, which jsonb cannot store) is rejected as `invalid`; the
 * other changes still commit, so one bad record cannot fail every push of the batch forever.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type {
  PushChange,
  PushRequest,
  PushResponse,
  RejectReason,
  ServerRecord,
  SessionUser,
} from '@/api/contract';
import { canWriteRecord } from '@/api/permissions';
import { SCHEMA_VERSION } from '@/domain/types';
import type { Db } from '../db/client';
import { nextVersion } from '../db/client';
import { memberships, records, spaces } from '../db/schema';
import { MAX_RECORD_BYTES, refsOf, validateRecord } from './validate';

type RecordRow = typeof records.$inferSelect;

type Outcome = { ok: true; version: number } | { ok: false; reason: RejectReason; current?: ServerRecord };

const SETTINGS_PREFIX = 'settings:';

/** A stored row in the shared contract shape. A tombstone never exposes data (rows deleted before this rule too). */
export function toServerRecord(row: RecordRow): ServerRecord {
  return {
    id: row.id,
    kind: row.kind,
    spaceId: row.spaceId,
    data: row.deleted ? null : row.data,
    schemaVersion: row.schemaVersion,
    originId: row.originId,
    createdBy: row.createdBy,
    version: row.version,
    deleted: row.deleted,
  };
}

const reject = (reason: RejectReason, current?: RecordRow): Outcome =>
  current ? { ok: false, reason, current: toServerRecord(current) } : { ok: false, reason };

/** Thrown inside a change's transaction when a concurrent insert took the id first; the change is retried. */
class InsertRace extends Error {}

const MAX_ATTEMPTS = 3;

/** Version of an accepted change that stored nothing (delete of a record the server never had). */
export const UNSTORED_VERSION = 0;

export async function pushChanges(db: Db, user: SessionUser, body: PushRequest): Promise<PushResponse> {
  const out: PushResponse = { accepted: [], rejected: [] };
  for (const change of body.changes) {
    const result = await applyOrRefuse(db, user, change, body.schemaVersion);
    if (result.ok) out.accepted.push({ id: change.id, version: result.version });
    else
      out.rejected.push(
        result.current
          ? { id: change.id, reason: result.reason, current: result.current }
          : { id: change.id, reason: result.reason },
      );
  }
  return out;
}

/** Postgres SQLSTATE of `err` or of an error in its cause chain (drizzle wraps the driver's error). */
function sqlState(err: unknown): string | undefined {
  let e: unknown = err;
  for (let depth = 0; e && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * The database refused the change's data: SQLSTATE class 22 (data exception, e.g. 22P05 for `\u0000` in jsonb) or
 * 54 (program limit exceeded). Connection and server failures are not: they still fail the request (500), so
 * the client keeps the change queued instead of marking it with `syncError`.
 */
function isDataError(err: unknown): boolean {
  const state = sqlState(err);
  return state !== undefined && (state.startsWith('22') || state.startsWith('54'));
}

async function applyOrRefuse(
  db: Db,
  user: SessionUser,
  change: PushChange,
  schemaVersion: number,
): Promise<Outcome> {
  try {
    return await applyWithRetry(db, user, change, schemaVersion);
  } catch (err) {
    if (!isDataError(err)) throw err;
    console.warn(`sync push: change ${change.id} refused by the database (${sqlState(err)})`);
    return reject('invalid');
  }
}

async function applyWithRetry(
  db: Db,
  user: SessionUser,
  change: PushChange,
  schemaVersion: number,
): Promise<Outcome> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction((tx) => applyChange(tx as unknown as Db, user, change, schemaVersion));
    } catch (err) {
      if (!(err instanceof InsertRace) || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? '').byteLength;
}

/** Ids reserved for one kind: `settings:<spaceId>` is the space's settings record and nothing else. */
function idFitsKind(change: PushChange): boolean {
  if (change.kind === 'settings') return change.id === `${SETTINGS_PREFIX}${change.spaceId}`;
  return !change.id.startsWith(SETTINGS_PREFIX);
}

async function applyChange(
  tx: Db,
  user: SessionUser,
  change: PushChange,
  schemaVersion: number,
): Promise<Outcome> {
  const [space] = await tx
    .select({ kind: spaces.kind, role: memberships.role })
    .from(memberships)
    .innerJoin(spaces, eq(spaces.id, memberships.spaceId))
    .where(
      and(eq(memberships.spaceId, change.spaceId), eq(memberships.userId, user.id), isNull(spaces.deletedAt)),
    );
  if (!space) return reject('not-member');

  const [existing] = await tx.select().from(records).where(eq(records.id, change.id)).for('update');
  if (existing && existing.spaceId !== change.spaceId) return reject('id-taken');

  const allowed = canWriteRecord({
    spaceKind: space.kind,
    role: space.role,
    userId: user.id,
    kind: existing?.kind ?? change.kind,
    createdBy: existing?.createdBy,
  });
  // check order: not-member, id-taken, forbidden (with the stored record, before any delete or put checks),
  // invalid, missing-ref, deleted, stale
  if (!allowed) return reject('forbidden', existing);

  if (change.op === 'delete') return applyDelete(tx, user, change, existing);

  if (!idFitsKind(change) || (existing && existing.kind !== change.kind)) return reject('invalid');
  if (byteLength(change.data) > MAX_RECORD_BYTES) return reject('invalid');
  const valid = validateRecord(change.kind, change.data, schemaVersion);
  if (!valid.ok) return reject('invalid');
  if (change.kind !== 'settings' && (valid.data as { id?: unknown }).id !== change.id)
    return reject('invalid');

  const refs = refsOf(change.kind, valid.data);
  if (refs.length > 0) {
    const found = await tx
      .select({ id: records.id })
      .from(records)
      .where(and(inArray(records.id, refs), eq(records.spaceId, change.spaceId), eq(records.deleted, false)))
      .for('share');
    if (found.length !== refs.length) return reject('missing-ref');
  }

  if (existing?.deleted) return reject('deleted', existing);
  if (existing && existing.version !== change.baseVersion) return reject('stale', existing);
  // the client says the server had it, but there is no row: stale, nothing to send back
  if (!existing && change.baseVersion !== null) return reject('stale');

  // last step before the write: holds the version counter lock as briefly as possible

  const version = await nextVersion(tx);
  if (existing) {
    await tx
      .update(records)
      .set({
        data: valid.data,
        schemaVersion: SCHEMA_VERSION,
        updatedBy: user.id,
        updatedAt: sql`now()`,
        version,
      })
      .where(eq(records.id, change.id));
  } else {
    const inserted = await tx
      .insert(records)
      .values({
        id: change.id,
        spaceId: change.spaceId,
        kind: change.kind,
        data: valid.data,
        schemaVersion: SCHEMA_VERSION,
        originId: change.originId ?? null,
        createdBy: user.id,
        updatedBy: user.id,
        version,
      })
      .onConflictDoNothing()
      .returning({ id: records.id });
    if (inserted.length === 0) throw new InsertRace();
  }
  return { ok: true, version };
}

async function applyDelete(
  tx: Db,
  user: SessionUser,
  change: PushChange,
  existing: RecordRow | undefined,
): Promise<Outcome> {
  // the settings record is never deleted (its id would stay reserved as a tombstone)
  if (change.kind === 'settings' || !idFitsKind(change)) return reject('invalid');
  if (!existing) {
    // never stored on the server: a new record's delete is accepted with nothing stored (version 0, no
    // tombstone, so a delete can never reserve an id); one that claims a server version is stale
    return change.baseVersion === null ? { ok: true, version: UNSTORED_VERSION } : reject('stale');
  }
  if (existing.deleted) return { ok: true, version: existing.version };
  if (existing.version !== change.baseVersion) return reject('stale', existing);

  const version = await nextVersion(tx);
  await tx
    .update(records)
    .set({ deleted: true, data: sql`'null'::jsonb`, updatedBy: user.id, updatedAt: sql`now()`, version })
    .where(eq(records.id, change.id));
  return { ok: true, version };
}
