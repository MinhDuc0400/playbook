/** Header account control: Google sign-in, or avatar + name + sign-out (FR-ACC-01, FR-ACC-03). */
import { useState } from 'react';
import { t } from '@/i18n/vi';
import { signIn, signOut, useSession } from '@/sync/session';

const btn =
  'whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-200 dark:hover:bg-slate-700';

export function AccountMenu(): JSX.Element | null {
  const session = useSession();
  const [imgFailed, setImgFailed] = useState(false);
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
      <button type="button" data-testid="account-sign-out" className={btn} onClick={() => void signOut()}>
        {t.account.signOut}
      </button>
    </div>
  );
}
