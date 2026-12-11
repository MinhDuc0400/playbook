/**
 * What the team UI does around a server call (FR-TEAM-01, FR-TEAM-02): the session refresh that brings a new space
 * row, the sync that brings (or drops) its records, the active-space switch, and the error text. The active space only
 * changes after the server call succeeded, so a failure never leaves half state.
 */
import type { SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '@/db/activeSpace';
import type { SpaceId } from '@/domain/spaces';
import { t } from '@/i18n/vi';
import { ApiHttpError, OfflineError, type ApiClient } from '@/sync/apiClient';
import { getSession, refreshSession, type SessionState } from '@/sync/session';
import { syncOnce, withSyncLock } from '@/sync/syncOnce';

/** The signed-in user's personal space ("Của tôi"). */
export function personalSpaceOf(session: SessionState, spaces: readonly SpaceInfo[]): SpaceInfo | undefined {
  if (session.status !== 'signed-in') return undefined;
  return spaces.find((s) => s.kind === 'personal' && s.ownerId === session.user.id);
}

const inFlight = new Set<Promise<unknown>>();

/** Track background work started by a team action (so tests can wait for it). */
function track<T>(p: Promise<T>): Promise<T> {
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p)).catch(() => undefined);
  return p;
}

/** Resolves once every background refresh / sync started by a team action has finished. */
export async function settleTeamActions(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

/** One sync run under the cross-tab sync lock (never throws; failures are outcomes the status shows). */
export function syncSoon(api: ApiClient): Promise<unknown> {
  return track(withSyncLock(() => syncOnce(api)).catch((e: unknown) => console.warn('team sync failed', e)));
}

/**
 * After a create or accept: refresh the session so the space row exists, then make it active. Returns false when
 * the session (offline, server error) does not list the space yet; nothing is switched then. With `waitSync` the
 * first sync runs before the switch (join: the team's plays are there when the playbook opens).
 */
export async function enterSpace(
  api: ApiClient,
  spaceId: SpaceId,
  opts: { waitSync?: boolean } = {},
): Promise<boolean> {
  const session = await refreshSession(api);
  const listed = session.status === 'signed-in' && session.spaces.some((s) => s.id === spaceId);
  if (!listed) return false;
  if (opts.waitSync) await syncSoon(api);
  else void syncSoon(api);
  setActiveSpaceId(spaceId);
  return true;
}

/**
 * After the team is deleted or left on the server: switch to "Của tôi" first (never stay in a space that is going
 * away), then refresh the session and sync; the engine's space-removal path drops the local rows.
 */
export function leaveSpace(api: ApiClient, personalId: SpaceId | undefined): Promise<void> {
  return track(leaveSpaceNow(api, personalId));
}

async function leaveSpaceNow(api: ApiClient, personalId: SpaceId | undefined): Promise<void> {
  const fallback =
    personalId ??
    (() => {
      const s = getSession();
      return s.status === 'signed-in' ? personalSpaceOf(s, s.spaces)?.id : undefined;
    })();
  if (fallback) setActiveSpaceId(fallback);
  try {
    await refreshSession(api);
  } catch (e) {
    console.warn('refreshSession after leaving a team failed', e);
  }
  await syncSoon(api);
}

export type ErrorContext = 'team' | 'leave' | 'join';

/** Visible text for a failed team / invite call. */
export function errorText(e: unknown, ctx: ErrorContext = 'team'): string {
  if (e instanceof OfflineError) return ctx === 'join' ? t.team.join.offline : t.team.errors.offline;
  if (e instanceof ApiHttpError) {
    switch (e.status) {
      case 400:
        return t.team.errors.name;
      case 403:
        return t.team.errors.forbidden;
      case 404:
        return ctx === 'join' ? t.team.join.notFound : t.team.errors.notFound;
      case 409:
        return ctx === 'leave' ? t.team.errors.ownerCannotLeave : t.team.errors.conflict;
      case 410:
        return ctx === 'join' ? t.team.join.gone : t.team.errors.gone;
    }
  }
  console.warn('team action failed', e);
  return t.team.errors.generic;
}

export const TEAM_NAME_MAX = 60;

/** Team names are 1–60 characters after trimming (same rule as the server). */
export function validTeamName(name: string): string | null {
  const n = name.trim();
  return n.length >= 1 && n.length <= TEAM_NAME_MAX ? n : null;
}
