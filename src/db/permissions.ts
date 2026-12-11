/**
 * Write rights on this device (FR-TEAM-04): the server's rule (`canWriteRecord`) applied to stored rows, the
 * signed-in session snapshot (`syncMeta['session']`, what refreshSession saves, also used offline) and the
 * `spaces` rows. The UI uses it to open records read-only; the server re-checks every push.
 *
 * - `local` space, or signed out: always writable (as before teams).
 * - A synced space without a row reads as a team the user does not own (see readSpaceAccess).
 * - A record without `createdBy` was created here and not pushed yet: writable.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { LOCAL_SPACE_ID, type RecordKind } from '@/api/contract';
import { canWriteRecord } from '@/api/permissions';
import type { SpaceId } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { useActiveSpaceId, getActiveSpaceId } from './activeSpace';
import { withDbErrors } from './errors';
import { getDb } from './schema';
import { canWriteSpaceSettings, readSpaceAccess, type SpaceAccess } from './spaces';

/** A stored record (or a record read through a repository): its space and creator, when known. */
export interface WriteSubject {
  id: ID;
  spaceId?: SpaceId;
  createdBy?: string;
}

/** What the rule needs besides the record: the space's kind and role, and the signed-in user (null = signed out). */
export interface WriteContext {
  access: SpaceAccess;
  userId: string | null;
}

/** Signed-in user id from the session snapshot; null when signed out. Unwrapped (usable inside a transaction). */
async function readSessionUserId(): Promise<string | null> {
  const value = (await getDb().syncMeta.get('session'))?.value as { user?: { id?: unknown } } | undefined;
  const id = value?.user?.id;
  return typeof id === 'string' ? id : null;
}

/** Context of the `local` space: everything is writable, nothing to read. */
export const LOCAL_WRITE_CONTEXT: WriteContext = { access: { kind: 'local', role: 'owner' }, userId: null };

/**
 * Write context of `spaceId`. Unwrapped: inside a transaction its scope must include `spaces` and `syncMeta`.
 * Inside a transaction, check `local` first and use LOCAL_WRITE_CONTEXT: awaiting a promise that does no
 * IndexedDB work before the first request lets Dexie lose the transaction (PrematureCommitError).
 */
export async function readWriteContext(spaceId: SpaceId): Promise<WriteContext> {
  if (spaceId === LOCAL_SPACE_ID) return LOCAL_WRITE_CONTEXT;
  const [access, userId] = await Promise.all([readSpaceAccess(spaceId), readSessionUserId()]);
  return { access, userId };
}

/** The rule for one record under a known context (pure). `kind` only matters for 'settings'. */
export function canWriteWith(ctx: WriteContext, rec: WriteSubject, kind: RecordKind): boolean {
  if (ctx.access.kind === 'local' || ctx.userId === null) return true;
  return canWriteRecord({
    spaceKind: ctx.access.kind,
    role: ctx.access.role,
    userId: ctx.userId,
    kind,
    createdBy: rec.createdBy,
  });
}

/** May the user change or delete `rec`? A record without `spaceId` belongs to the active space. */
export function canWriteLocal(
  rec: WriteSubject,
  kind: Exclude<RecordKind, 'settings'> = 'play',
): Promise<boolean> {
  return withDbErrors(async () => {
    const ctx = await readWriteContext(rec.spaceId ?? getActiveSpaceId());
    return canWriteWith(ctx, rec, kind);
  });
}

/**
 * Live context of `spaceId`; `local` answers at once (no loading state, so local screens never wait).
 * useLiveQuery keeps its previous result while the query for new deps runs, so the result carries the space it
 * was read for: a result of another space (right after a switch) reads as loading, never as that space's rights.
 */
function useWriteContext(spaceId: SpaceId): WriteContext | undefined {
  const live = useLiveQuery(async () => ({ spaceId, ctx: await readWriteContext(spaceId) }), [spaceId]);
  if (spaceId === LOCAL_SPACE_ID) return LOCAL_WRITE_CONTEXT;
  return live?.spaceId === spaceId ? live.ctx : undefined;
}

/** Live write context of the active space (for filtering lists with canWriteWith); undefined while loading. */
export function useActiveWriteContext(): WriteContext | undefined {
  return useWriteContext(useActiveSpaceId());
}

/**
 * Live `canWriteLocal`: undefined while the role or session is loading (callers treat that as read-only) or
 * when there is no record.
 */
export function useCanWrite(rec: WriteSubject | null | undefined): boolean | undefined {
  const active = useActiveSpaceId();
  const ctx = useWriteContext(rec?.spaceId ?? active);
  if (!rec || !ctx) return undefined;
  return canWriteWith(ctx, rec, 'play');
}

/** May the user change the active space's settings (field, presets, tuning)? Undefined while loading. */
export function useCanWriteSpaceSettings(): boolean | undefined {
  const ctx = useWriteContext(useActiveSpaceId());
  if (!ctx) return undefined;
  return ctx.userId === null || canWriteSpaceSettings(ctx.access);
}
