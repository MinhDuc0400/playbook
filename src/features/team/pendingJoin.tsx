/**
 * Keeps an invite token through the Google sign-in redirect (FR-TEAM-03). The join page's "Đăng nhập để tham gia"
 * button remembers the token in sessionStorage (same tab, survives the OAuth round trip); once the session is signed in,
 * `PendingJoinRedirect` (in the app frame) sends the app back to `/join/<token>` once, even when the sign-in
 * came back to another page.
 */
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '@/sync/session';

export const PENDING_JOIN_KEY = 'flagbook.pendingJoin';

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function rememberJoinToken(token: string): void {
  try {
    storage()?.setItem(PENDING_JOIN_KEY, token);
  } catch {
    // private mode / quota: the sign-in still comes back to the current URL
  }
}

export function readPendingJoin(): string | null {
  try {
    return storage()?.getItem(PENDING_JOIN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function clearPendingJoin(): void {
  try {
    storage()?.removeItem(PENDING_JOIN_KEY);
  } catch {
    // nothing to clear
  }
}

export function joinPath(token: string): string {
  return `/join/${encodeURIComponent(token)}`;
}

export function PendingJoinRedirect(): null {
  const signedIn = useSession().status === 'signed-in';
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => {
    if (!signedIn) return;
    const token = readPendingJoin();
    if (!token) return;
    clearPendingJoin();
    const target = joinPath(token);
    if (pathname !== target) navigate(target, { replace: true });
  }, [signedIn, pathname, navigate]);
  return null;
}
