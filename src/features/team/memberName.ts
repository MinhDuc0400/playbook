/**
 * Display name of a team member for read-only banners (FR-TEAM-05): from `members(spaceId)`, cached per API and
 * space for the session. A failed call (offline) is not cached, and the name stays unknown (null).
 */
import { useEffect, useState } from 'react';
import type { MemberInfo } from '@/api/contract';
import type { TeamApi } from '@/sync/apiClient';

export type MembersApi = Pick<TeamApi, 'members'>;

const cache = new WeakMap<MembersApi, Map<string, Promise<MemberInfo[]>>>();

function membersOf(api: MembersApi, spaceId: string): Promise<MemberInfo[]> {
  let bySpace = cache.get(api);
  if (!bySpace) {
    bySpace = new Map();
    cache.set(api, bySpace);
  }
  const hit = bySpace.get(spaceId);
  if (hit) return hit;
  const map = bySpace;
  const p = api.members(spaceId).catch((e: unknown) => {
    map.delete(spaceId);
    throw e;
  });
  map.set(spaceId, p);
  return p;
}

/** Name of `userId` in team `spaceId`; null while loading, when unknown, or when the list cannot be loaded. */
export function useMemberName(
  api: MembersApi,
  spaceId: string | undefined,
  userId: string | undefined,
): string | null {
  const [found, setFound] = useState<{ key: string; name: string | null } | null>(null);
  const key = spaceId && userId ? `${spaceId}\u0000${userId}` : null;
  useEffect(() => {
    if (!spaceId || !userId || !key) return undefined;
    let cancelled = false;
    membersOf(api, spaceId).then(
      (members) => {
        if (!cancelled) setFound({ key, name: members.find((m) => m.userId === userId)?.name ?? null });
      },
      () => {
        if (!cancelled) setFound({ key, name: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, spaceId, userId, key]);
  return found && found.key === key ? found.name : null;
}
