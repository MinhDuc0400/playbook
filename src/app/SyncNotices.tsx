/** Toast stack for sync notices (FR-SYNC-06, FR-SYNC-07): one toast per notice, naming the records. */
import { useEffect } from 'react';
import { t } from '@/i18n/vi';
import { useSyncStore, type ToastNotice } from '@/store/syncStore';

const AUTO_DISMISS_MS = 10_000;

function message(n: ToastNotice): string {
  const names = n.names.join(', ');
  switch (n.kind) {
    case 'conflict-copy':
      return t.sync.notice.conflictCopy(names);
    case 'own-copy':
      return t.sync.notice.ownCopy(names);
    case 'rejected':
      return t.sync.notice.rejected(names);
    case 'space-removed':
      return t.sync.notice.spaceRemoved(names);
    case 'update-required':
      return t.sync.notice.updateRequired;
  }
}

function Toast({ notice }: { notice: ToastNotice }): JSX.Element {
  const dismiss = useSyncStore((s) => s.dismissNotice);
  useEffect(() => {
    const id = setTimeout(() => dismiss(notice.id), AUTO_DISMISS_MS);
    return () => clearTimeout(id);
  }, [dismiss, notice.id]);
  return (
    <div
      role="status"
      data-testid="sync-notice"
      className="flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-800"
    >
      <span className="min-w-0 flex-1 break-words">{message(notice)}</span>
      <button
        type="button"
        aria-label={t.sync.notice.dismiss}
        className="rounded px-1 text-slate-500 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-700"
        onClick={() => dismiss(notice.id)}
      >
        ×
      </button>
    </div>
  );
}

export function SyncNotices(): JSX.Element | null {
  const all = useSyncStore((s) => s.notices);
  const notices = all.filter((n) => n.kind === 'update-required' || n.names.length > 0);
  if (notices.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
      {notices.map((n) => (
        <Toast key={n.id} notice={n} />
      ))}
    </div>
  );
}
