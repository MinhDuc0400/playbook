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
  const label =
    state === 'offline'
      ? pending > 0
        ? t.sync.status.offline(pending)
        : t.sync.status.offlineEmpty
      : state === 'syncing'
        ? t.sync.status.syncing
        : state === 'error'
          ? t.sync.status.error
          : t.sync.status.synced;
  const color =
    state === 'error'
      ? 'text-red-600 dark:text-red-400'
      : state === 'offline'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-600 dark:text-slate-300';
  return (
    <span
      role="status"
      aria-label={t.sync.status.label}
      data-testid="sync-status"
      data-state={state}
      data-pending={pending}
      className={`whitespace-nowrap text-xs font-medium ${color}`}
    >
      {label}
    </span>
  );
}
