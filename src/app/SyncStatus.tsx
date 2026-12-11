/** Header sync indicator (FR-SYNC-08). Hidden when signed out. */
import { useEffect } from 'react';
import { t } from '@/i18n/vi';
import { refreshPending, useSyncStatus } from '@/store/syncStore';
import { useSession } from '@/sync/session';

export function SyncStatus(): JSX.Element | null {
  const session = useSession();
  const { state: raw, pending } = useSyncStatus();
  const sessionOffline = session.status === 'signed-in' && session.offline;
  useEffect(() => {
    if (sessionOffline) void refreshPending();
  }, [sessionOffline]);
  if (session.status !== 'signed-in') return null;
  const state = raw === 'synced' && session.offline ? 'offline' : raw;
  const st = t.sync.status;
  const label =
    state === 'offline'
      ? pending > 0
        ? st.offline(pending)
        : st.offlineEmpty
      : state === 'syncing'
        ? st.syncing
        : state === 'error'
          ? st.error
          : state === 'update-required'
            ? st.updateRequired
            : state === 'server-outdated'
              ? st.serverOutdated
              : st.synced;
  const color =
    state === 'error' || state === 'server-outdated'
      ? 'text-red-600 dark:text-red-400'
      : state === 'offline' || state === 'update-required'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-600 dark:text-slate-300';
  return (
    <span
      role="status"
      aria-label={t.sync.status.label}
      data-testid="sync-status"
      data-state={state}
      data-pending={pending}
      title={state === 'server-outdated' ? st.serverOutdatedHint : undefined}
      className={`whitespace-nowrap text-xs font-medium ${color}`}
    >
      {label}
    </span>
  );
}
