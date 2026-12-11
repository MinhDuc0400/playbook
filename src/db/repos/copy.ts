/**
 * Copying records between spaces (FR-TEAM-05 "Đưa vào đội", FR-TEAM-06 "Nhân bản về của tôi", spec "Copy rules").
 * Planning is the pure `planCopy` (domain/copy); this module loads the two spaces, plans outside any transaction
 * and applies the plan in one rw transaction through the base helpers, so every write queues an outbox put.
 *
 * Field values of a copy: `originId` = source id, `createdBy` left unset (writable here; the server stamps the
 * session user on push), `createdAt` / `updatedAt` = now, name unchanged.
 */
import { nanoid } from 'nanoid';
import type { RecordKind } from '@/api/contract';
import { planCopy, type CopyPlan, type RecordRef, type SpaceRecords } from '@/domain/copy';
import { KIND_OF_TABLE, type RecordMeta, type SpaceId, type SpaceTableName } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { withDbErrors } from '../errors';
import { canWriteWith, readWriteContext, type WriteContext } from '../permissions';
import { getDb } from '../schema';
import { listInSpace, putRecords } from './base';

/** Every space table, referenced records before the records that reference them. */
const WRITE_ORDER: readonly SpaceTableName[] = ['athletes', 'lineups', 'plays', 'matchups', 'installs'];

const TABLE_OF_ROOT: Readonly<Record<RecordRef['kind'], SpaceTableName>> = {
  play: 'plays',
  matchup: 'matchups',
  install: 'installs',
};

/** Unwrapped; inside a transaction its scope must include the five record tables. */
async function readSpaceRecords(spaceId: SpaceId): Promise<SpaceRecords> {
  const db = getDb();
  const [plays, matchups, installs, lineups, athletes] = await Promise.all([
    listInSpace(db.plays, spaceId),
    listInSpace(db.matchups, spaceId),
    listInSpace(db.installs, spaceId),
    listInSpace(db.lineups, spaceId),
    listInSpace(db.athletes, spaceId),
  ]);
  return { plays, matchups, installs, lineups, athletes };
}

/** All records of `spaceId`, read in one transaction (a consistent snapshot). */
export function loadSpaceRecords(spaceId: SpaceId): Promise<SpaceRecords> {
  return withDbErrors(async () => {
    const db = getDb();
    return db.transaction('r', [db.plays, db.matchups, db.installs, db.lineups, db.athletes], () =>
      readSpaceRecords(spaceId),
    );
  });
}

/** Id in the target space of the plan's root: its new copy, else the match it updates. */
function rootTargetId(plan: CopyPlan, root: RecordRef): ID {
  const created = plan.create[TABLE_OF_ROOT[root.kind]].find((r) => r.originId === root.id);
  const id = created?.id ?? plan.topMatch;
  if (id === undefined) throw new Error(`applyCopyPlan: the plan holds no ${root.kind} for ${root.id}`);
  return id;
}

/**
 * Write a plan (from `planCopy` for `root`) in one rw transaction over the record tables and the outbox:
 * creates and updates go through `putRecords`, so in a synced space each queues a put (new records with
 * baseVersion null). All or nothing: a failing put (e.g. CrossSpaceIdError) writes nothing. Returns the id of the
 * root in the target space. Never awaits anything but Dexie inside the transaction.
 */
export async function applyCopyPlan(plan: CopyPlan, root: RecordRef): Promise<ID> {
  const targetId = rootTargetId(plan, root);
  return withDbErrors(async () => {
    const db = getDb();
    const scope = [db.plays, db.matchups, db.installs, db.lineups, db.athletes, db.outbox];
    await db.transaction('rw', scope, async (tx) => {
      for (const name of WRITE_ORDER) {
        const rows = [...plan.create[name], ...plan.update[name]];
        const spaceId = rows[0]?.spaceId;
        if (spaceId === undefined) continue;
        // one table at a time keeps rows and table types together (SpaceRecords is per table)
        await putRecords(tx, db[name] as never, rows as never[], spaceId);
      }
    });
    return targetId;
  });
}

/** What a copy of `root` into a space would meet: the top-level match there and whether it may be updated. */
export interface CopyCheck {
  topMatch?: ID;
  /** The match exists and the user may write it ("Cập nhật bản trong đội" is offered only then). */
  canUpdate: boolean;
}

/** A matched dependency an update left as it was (another member's record). */
export interface BlockedRecord {
  kind: RecordKind;
  id: ID;
  /** Name of the record in the target space; undefined for a matchup without a name. */
  name: string | undefined;
}

export interface CopyResult {
  /** The root in the target space. */
  targetId: ID;
  blocked: BlockedRecord[];
}

/** planCopy's `canWrite` under `ctx`. The rule reads only the creator (and space), never the id. */
const writer =
  (ctx: WriteContext) =>
  (r: RecordMeta & { kind: RecordKind }): boolean =>
    canWriteWith(ctx, { id: '', spaceId: r.spaceId, createdBy: r.createdBy }, r.kind);

async function prepare(
  root: RecordRef,
  from: SpaceId,
  to: SpaceId,
  mode: 'new' | 'update',
): Promise<{ plan: CopyPlan; target: SpaceRecords; ctx: WriteContext }> {
  const [src, target, ctx] = await Promise.all([
    loadSpaceRecords(from),
    loadSpaceRecords(to),
    withDbErrors(() => readWriteContext(to)),
  ]);
  const plan = planCopy({
    root,
    src,
    target,
    targetSpaceId: to,
    userId: undefined,
    mode,
    canWrite: writer(ctx),
    newId: nanoid,
    now: Date.now(),
  });
  return { plan, target, ctx };
}

/** Whether copying `root` (a record of `from`) into `to` finds a match there, and whether it may be updated. */
export async function checkCopy(root: RecordRef, from: SpaceId, to: SpaceId): Promise<CopyCheck> {
  const { plan, target, ctx } = await prepare(root, from, to, 'new');
  if (plan.topMatch === undefined) return { canUpdate: false };
  const match = target[TABLE_OF_ROOT[root.kind]].find((r) => r.id === plan.topMatch);
  const canUpdate = match !== undefined && canWriteWith(ctx, match, root.kind);
  return { topMatch: plan.topMatch, canUpdate };
}

function nameIn(target: SpaceRecords, kind: RecordKind, id: ID): string | undefined {
  const table = (Object.keys(KIND_OF_TABLE) as SpaceTableName[]).find((t) => KIND_OF_TABLE[t] === kind);
  if (table === undefined) return undefined;
  const rec = (target[table] as { id: ID; name?: string }[]).find((r) => r.id === id);
  return rec?.name;
}

/**
 * Copy `root` (a record of `from`) and what it needs into `to`. 'new' always creates the root (matched
 * dependencies are reused); 'update' overwrites the root's match and every matched dependency the user may write
 * (throws if the root's match is missing or not writable: check with `checkCopy` first).
 */
export async function copyRecord(a: {
  root: RecordRef;
  from: SpaceId;
  to: SpaceId;
  mode: 'new' | 'update';
}): Promise<CopyResult> {
  const { plan, target } = await prepare(a.root, a.from, a.to, a.mode);
  const targetId = await applyCopyPlan(plan, a.root);
  const blocked = plan.blocked.map((b) => ({ ...b, name: nameIn(target, b.kind, b.id) }));
  return { targetId, blocked };
}
