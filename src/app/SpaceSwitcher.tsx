/**
 * Header space switcher (FR-TEAM-01, FR-SYNC-02). Signed out: "Máy này" (the local space) only. Signed in:
 * "Của tôi", then the teams by name, then "+ Tạo đội". Choosing a space makes it active (every page re-queries)
 * and opens the playbook list, so no page is left on a record id of the previous space.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LOCAL_SPACE_ID } from '@/api/contract';
import { setActiveSpaceId, useActiveSpaceId } from '@/db/activeSpace';
import { useSpaces } from '@/db/hooks';
import { CreateTeamDialog } from '@/features/team/CreateTeamDialog';
import { personalSpaceOf } from '@/features/team/teamActions';
import { t } from '@/i18n/vi';
import { createApiClient, type AppApi } from '@/sync/apiClient';
import { useSession } from '@/sync/session';

/** Option value of the "Tạo đội" entry (never a space id: ids are nanoids or `sp-…`). */
const CREATE = '__create-team__';

const selectClass =
  'max-w-48 truncate rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const linkClass =
  'whitespace-nowrap rounded-md px-2 py-1 text-sm text-blue-700 hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300 dark:hover:bg-slate-700';

export interface SpaceSwitcherProps {
  api?: AppApi;
  /** After a space was chosen or created (the phone menu closes itself). */
  onSwitch?: () => void;
}

export function SpaceSwitcher({ api: injected, onSwitch }: SpaceSwitcherProps = {}): JSX.Element | null {
  const session = useSession();
  const spaces = useSpaces();
  const active = useActiveSpaceId();
  const navigate = useNavigate();
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const [creating, setCreating] = useState(false);

  if (session.status === 'unknown') return null;
  if (session.status === 'signed-out') {
    return (
      <span
        data-testid="space-switcher"
        title={t.team.switcher.label}
        className="whitespace-nowrap text-sm text-slate-600 dark:text-slate-300"
      >
        {t.team.switcher.local}
      </span>
    );
  }
  if (!spaces) return null;

  const personal = personalSpaceOf(session, spaces);
  const teams = spaces.filter((s) => s.kind === 'team').sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const activeTeam = teams.find((s) => s.id === active);

  const choose = (value: string): void => {
    if (value === CREATE) {
      setCreating(true);
      return;
    }
    if (value === active) return;
    setActiveSpaceId(value);
    navigate('/');
    onSwitch?.();
  };

  return (
    <div className="flex items-center gap-1">
      <select
        aria-label={t.team.switcher.label}
        data-testid="space-switcher"
        className={selectClass}
        value={active}
        onChange={(e) => choose(e.target.value)}
      >
        {/* Signed in, `local` only shows while it is still the active space (first sign-in not done yet). */}
        {active === LOCAL_SPACE_ID ? <option value={LOCAL_SPACE_ID}>{t.team.switcher.local}</option> : null}
        {personal ? <option value={personal.id}>{t.team.switcher.personal}</option> : null}
        {teams.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
        <option value={CREATE}>{t.team.switcher.create}</option>
      </select>
      {activeTeam ? (
        <Link
          to={`/team/${encodeURIComponent(activeTeam.id)}`}
          className={linkClass}
          onClick={() => onSwitch?.()}
        >
          {t.team.switcher.manage}
        </Link>
      ) : null}
      <CreateTeamDialog
        open={creating}
        onClose={() => setCreating(false)}
        api={api}
        onCreated={(id) => {
          navigate(`/team/${encodeURIComponent(id)}`);
          onSwitch?.();
        }}
      />
    </div>
  );
}
