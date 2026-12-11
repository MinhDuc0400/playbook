/** Starts the sync scheduler while signed in; stops it on sign-out and unmount (StrictMode-safe cleanup). */
import { useEffect } from 'react';
import { startSyncRuntime } from '@/sync/runtime';
import { useSession } from '@/sync/session';

export function SyncRuntime(): null {
  const signedIn = useSession().status === 'signed-in';
  useEffect(() => {
    if (!signedIn) return;
    return startSyncRuntime();
  }, [signedIn]);
  return null;
}
