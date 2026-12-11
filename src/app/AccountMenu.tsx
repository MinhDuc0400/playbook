/** Header account control: Google sign-in, or avatar + name + sign-out (FR-ACC-01, FR-ACC-02, FR-ACC-03). */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { t } from '@/i18n/vi';
import { createApiClient, type ApiClient } from '@/sync/apiClient';
import { signIn, useSession } from '@/sync/session';
import { countUnpushed, signOut } from '@/sync/signOut';

const btn =
  'whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-200 dark:hover:bg-slate-700';

/** Sign-out with the unpushed-changes question: `has-unpushed` asks; confirming signs out and drops them. */
function useSignOut(api: ApiClient) {
  const [pending, setPending] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (dropUnpushed: boolean): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      const out = await signOut({ api, dropUnpushed });
      setPending(out === 'has-unpushed' ? await countUnpushed() : null);
    } catch (e) {
      console.warn('signOut failed', e);
      setPending(null);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return { pending, busy, failed, run, cancel: () => setPending(null) };
}

export function AccountMenu({ api: injected }: { api?: ApiClient } = {}): JSX.Element | null {
  const session = useSession();
  const [imgFailed, setImgFailed] = useState(false);
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const out = useSignOut(api);
  if (session.status === 'unknown') return null;
  if (session.status === 'signed-out') {
    return (
      <button type="button" data-testid="account-sign-in" className={btn} onClick={() => void signIn()}>
        {t.account.signIn}
      </button>
    );
  }
  const { user, offline } = session;
  const initial = (user.name.trim()[0] ?? user.email[0] ?? '?').toUpperCase();
  return (
    <div
      role="group"
      aria-label={t.account.label}
      data-testid="account-menu"
      className="flex items-center gap-2"
    >
      {user.image && !imgFailed ? (
        <img
          src={user.image}
          alt={t.account.avatarAlt}
          className="h-7 w-7 rounded-full"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white"
        >
          {initial}
        </span>
      )}
      <span className="max-w-32 truncate text-sm">{user.name}</span>
      {offline ? (
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-900 dark:text-amber-100">
          {t.account.offline}
        </span>
      ) : null}
      <button
        type="button"
        data-testid="account-sign-out"
        className={btn}
        disabled={out.busy}
        onClick={() => void out.run(false)}
      >
        {t.account.signOut}
      </button>
      {out.failed ? (
        <span role="alert" className="text-xs text-red-700 dark:text-red-300">
          {t.account.signOutFailed}
        </span>
      ) : null}
      <Dialog open={out.pending !== null} onClose={out.cancel} title={t.account.signOutConfirm.title}>
        <p className="mb-4 text-sm">{t.account.signOutConfirm.message(out.pending ?? 0)}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={out.cancel}>{t.account.signOutConfirm.cancel}</Button>
          <Button variant="danger" disabled={out.busy} onClick={() => void out.run(true)}>
            {t.account.signOutConfirm.confirm}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
