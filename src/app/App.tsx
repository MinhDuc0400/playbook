/** Root: bootstrap once, then render the router. Lead-owned wiring. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import type { SpaceId } from '@/domain/spaces';
import { t } from '@/i18n/vi';
import { createApiClient } from '@/sync/apiClient';
import { afterSignIn } from '@/sync/firstSignIn';
import { useSession } from '@/sync/session';
import { bootstrap } from './bootstrap';
import { MergeLocalDialog } from './MergeLocalDialog';
import { createAppRouter, isPublicSharePath } from './router';
import { useApplyTheme } from './theme';
import { SyncNotices } from './SyncNotices';
import { SyncRuntime } from './SyncRuntime';
import { UpdateBanner } from './UpdateBanner';

function ThemeApplier(): null {
  useApplyTheme();
  return null;
}

/**
 * When the session is signed in online: clear other accounts' leftovers and, once per user and device, move the
 * local playbook into the account (FR-ACC-02). A second device gets the merge question. A failure (offline) is
 * retried on the next start; until then the active space stays `local`.
 */
export function FirstSignIn(): JSX.Element | null {
  const session = useSession();
  const userId = session.status === 'signed-in' && !session.offline ? session.user.id : null;
  const api = useMemo(() => createApiClient(), []);
  const started = useRef<string | null>(null);
  const [ask, setAsk] = useState<SpaceId | null>(null);
  useEffect(() => {
    if (!userId || started.current === userId) return;
    started.current = userId;
    afterSignIn(api)
      .then((out) => {
        if (out?.result === 'needs-choice') setAsk(out.personalSpaceId);
      })
      .catch((e: unknown) => console.warn('first sign-in migration failed, retried on next start', e));
  }, [api, userId]);
  useEffect(() => {
    if (!userId) {
      started.current = null;
      setAsk(null);
    }
  }, [userId]);
  if (!ask) return null;
  return <MergeLocalDialog api={api} personalSpaceId={ask} onDone={() => setAsk(null)} />;
}

/** The normal app: bootstrap the local DB, then sync, session, PWA updates and the router. */
function LocalApp(): JSX.Element {
  const [ready, setReady] = useState(false);
  const router = useMemo(() => createAppRouter(), []);
  useEffect(() => {
    void bootstrap().finally(() => setReady(true));
  }, []);
  if (!ready) return <div className="p-6">{t.common.loading}</div>;
  return (
    <>
      <ThemeApplier />
      <UpdateBanner />
      <SyncRuntime />
      <FirstSignIn />
      <SyncNotices />
      <RouterProvider router={router} />
    </>
  );
}

/**
 * A share link (`/s/<id>`, FR-SHR-02): only the router. No bootstrap, sync, session, theme (stored settings) or
 * service worker registration, so visiting a link never creates or opens the local DB. Leaving the page is a full
 * page load (plain link), which then starts the normal app.
 */
function PublicApp(): JSX.Element {
  const router = useMemo(() => createAppRouter(), []);
  return <RouterProvider router={router} />;
}

export function App(): JSX.Element {
  const [publicView] = useState(() => isPublicSharePath(window.location.pathname));
  return publicView ? <PublicApp /> : <LocalApp />;
}
