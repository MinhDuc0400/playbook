/**
 * Rules the share UI applies before and after a server call (FR-SHR-01, FR-SHR-02): when sharing is possible,
 * the title check (same as the server), default titles and the error text.
 */
import { LOCAL_SPACE_ID } from '@/api/contract';
import { useActiveSpaceId } from '@/db/activeSpace';
import type { SpaceId } from '@/domain/spaces';
import { t } from '@/i18n/vi';
import { useSyncStore } from '@/store/syncStore';
import { ApiHttpError, OfflineError } from '@/sync/apiClient';
import { useSession } from '@/sync/session';

export const SHARE_TITLE_MAX = 100;
/** The server takes at most this many records in one share (more is a 400). */
export const SHARE_RECORDS_MAX = 500;

/** Share titles are 1–100 characters after trimming (same rule as the server). */
export function validShareTitle(title: string): string | null {
  const n = title.trim();
  return n.length >= 1 && n.length <= SHARE_TITLE_MAX ? n : null;
}

/** One play: its name. Several: "<n> play". */
export function playsShareTitle(names: readonly string[]): string {
  const one = names.length === 1 ? names[0]!.trim() : '';
  return (one || t.share.nPlays(names.length)).slice(0, SHARE_TITLE_MAX);
}

export function installShareTitle(name: string): string {
  return (name.trim() || t.share.untitledInstall).slice(0, SHARE_TITLE_MAX);
}

/**
 * The space a share would be created in, or null when sharing is not possible: signed out, the `local` space
 * (never synced), a space the session does not list, or offline (the session came from the saved snapshot, or the
 * last sync run found no network, as the header status shows).
 */
export function useShareSpace(): SpaceId | null {
  const session = useSession();
  const active = useActiveSpaceId();
  const syncOffline = useSyncStore((s) => s.state === 'offline');
  if (session.status !== 'signed-in' || session.offline || syncOffline) return null;
  if (active === LOCAL_SPACE_ID || !session.spaces.some((s) => s.id === active)) return null;
  return active;
}

export type ShareErrorContext = 'create' | 'revoke' | 'list';

/** Visible text for a failed share call. */
export function shareErrorText(e: unknown, ctx: ShareErrorContext): string {
  const s = t.share.errors;
  if (e instanceof OfflineError) return s.offline;
  if (e instanceof ApiHttpError) {
    switch (e.status) {
      case 400:
        if (ctx === 'create') return s.notSynced;
        break;
      case 401:
        return s.unauthorized;
      case 403:
        return s.forbidden;
      case 404:
        return ctx === 'create' ? s.spaceNotFound : s.shareNotFound;
      case 410:
        return s.gone;
    }
  }
  console.warn('share action failed', e);
  return s.generic;
}
