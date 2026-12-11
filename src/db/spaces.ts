/**
 * Kind and role of a space (FR-SYNC-02, FR-TEAM-04). `local` has no row in `spaces`; a synced space without a
 * row (not pulled yet, or left) is treated as a team the user does not own, the most restrictive reading.
 */
import { LOCAL_SPACE_ID, type SpaceInfo, type SpaceKind, type SpaceRole } from '@/api/contract';
import type { SpaceId } from '@/domain/spaces';
import { withDbErrors } from './errors';
import { getDb } from './schema';

export type SpaceKindOrLocal = 'local' | SpaceKind;

export interface SpaceAccess {
  kind: SpaceKindOrLocal;
  /** Owner of `local` and of a personal space is always the user. */
  role: SpaceRole;
}

/** Kind and role of `spaceId`, unwrapped (for callers that report errors themselves, e.g. inside a transaction). */
export async function readSpaceAccess(spaceId: SpaceId): Promise<SpaceAccess> {
  if (spaceId === LOCAL_SPACE_ID) return { kind: 'local', role: 'owner' };
  const row = await getDb().spaces.get(spaceId);
  if (!row) return { kind: 'team', role: 'member' };
  return { kind: row.kind, role: row.kind === 'personal' ? 'owner' : row.role };
}

/** Kind and role of `spaceId`. Reads `spaces` (inside the caller's transaction when there is one). */
export function getSpaceAccess(spaceId: SpaceId): Promise<SpaceAccess> {
  return withDbErrors(() => readSpaceAccess(spaceId));
}

export async function getSpaceKind(spaceId: SpaceId): Promise<SpaceKindOrLocal> {
  return (await getSpaceAccess(spaceId)).kind;
}

/** Space settings may be written: always in local and personal, only by the owner in a team. */
export function canWriteSpaceSettings(access: SpaceAccess): boolean {
  return access.kind !== 'team' || access.role === 'owner';
}

/** "Thay thế toàn bộ" is allowed in local and personal only (spec "JSON export / import with spaces"). */
export function canReplaceSpace(kind: SpaceKindOrLocal): boolean {
  return kind !== 'team';
}

/**
 * `spaces` rows of the signed-in session only (the snapshot written by refreshSession). Rows another account left
 * on the device (kept because they hold unpushed changes) are never listed. Empty when signed out.
 */
export function listSessionSpaces(): Promise<SpaceInfo[]> {
  return withDbErrors(async () => {
    const db = getDb();
    const snap = (await db.syncMeta.get('session'))?.value as { spaces?: SpaceInfo[] } | undefined;
    const ids = new Set((Array.isArray(snap?.spaces) ? snap.spaces : []).map((s) => s.id));
    return (await db.spaces.toArray()).filter((s) => ids.has(s.id));
  });
}
