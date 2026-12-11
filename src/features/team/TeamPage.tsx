/**
 * Team page `/team/:id` (FR-TEAM-01, FR-TEAM-02). Everyone: name and members (avatar, name, role). Owner: "Tạo
 * link mời" (the URL is shown once, with copy), active links with expiry, uses and revoke, remove member, rename,
 * delete (type the team name). Member: "Rời đội". Role comes from the session's spaces (`me().spaces[].role`); the server
 * re-checks every call. "Link chia sẻ của tôi" (FR-SHR-01): my shares in this team, with revoke. The server only lists
 * the caller's own shares (`myShares`), so the owner sees only theirs here too.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { MemberInfo, SpaceInfo } from '@/api/contract';
import { Button, Dialog, TextInput } from '@/components/ui';
import { useSpaces } from '@/db/hooks';
import { MySharesList } from '@/features/share/MySharesList';
import { t } from '@/i18n/vi';
import { copyText } from '@/lib/copyText';
import { createApiClient, type AppApi, type ListedInvite } from '@/sync/apiClient';
import { refreshSession, useSession } from '@/sync/session';
import {
  errorText,
  leaveSpace,
  personalSpaceOf,
  TEAM_NAME_MAX,
  validTeamName,
  type ErrorContext,
} from './teamActions';

const sectionClass =
  'flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800';

function Alert({ text }: { text: string | null }): JSX.Element | null {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
      {text}
    </p>
  );
}

/** Runs one server call at a time; failures become visible text. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<void>, ctx: ErrorContext = 'team'): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorText(e, ctx));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

function Avatar({ member }: { member: MemberInfo }): JSX.Element {
  const [failed, setFailed] = useState(false);
  if (member.image && !failed) {
    return (
      <img
        src={member.image}
        alt={t.team.page.avatarAlt(member.name)}
        className="h-8 w-8 rounded-full"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white"
    >
      {(member.name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

function Members({
  api,
  space,
  userId,
  owner,
}: {
  api: AppApi;
  space: SpaceInfo;
  userId: string;
  owner: boolean;
}): JSX.Element {
  const [members, setMembers] = useState<MemberInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MemberInfo | null>(null);
  const action = useAction();

  const load = useCallback(async () => {
    try {
      setMembers(await api.members(space.id));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, [api, space.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const closeRemove = (): void => {
    setRemoving(null);
    action.clear();
  };

  const remove = async (): Promise<void> => {
    const target = removing;
    if (!target) return;
    const ok = await action.run(() => api.removeMember(space.id, target.userId));
    if (ok) {
      setRemoving(null);
      await load();
    }
  };

  return (
    <section className={sectionClass}>
      <h2 className="text-lg font-semibold">{t.team.page.members}</h2>
      <Alert text={loadError} />
      {members === null && !loadError ? <p>{t.common.loading}</p> : null}
      {members ? (
        <ul aria-label={t.team.page.members} className="flex flex-col gap-2">
          {members.map((m) => (
            <li key={m.userId} className="flex items-center gap-3">
              <Avatar member={m} />
              <span className="min-w-0 flex-1 truncate">
                {m.name}
                {m.userId === userId ? ` ${t.team.page.you}` : ''}
              </span>
              <span className="text-sm text-slate-600 dark:text-slate-300">
                {m.role === 'owner' ? t.team.page.roleOwner : t.team.page.roleMember}
              </span>
              {owner && m.role !== 'owner' ? (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>
                  {t.team.page.remove}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <Dialog open={removing !== null} onClose={closeRemove} title={t.team.page.removeConfirm.title}>
        <p className="mb-4 text-sm">{t.team.page.removeConfirm.message(removing?.name ?? '')}</p>
        <Alert text={action.error} />
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button onClick={closeRemove}>{t.team.page.removeConfirm.cancel}</Button>
          <Button variant="danger" disabled={action.busy} onClick={() => void remove()}>
            {t.team.page.removeConfirm.confirm}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('vi-VN');
}

function Invites({ api, spaceId }: { api: AppApi; spaceId: string }): JSX.Element {
  const [invites, setInvites] = useState<ListedInvite[] | null>(null);
  /** The one-time URL of the invite created last (`id` to drop it when that invite is revoked). */
  const [created, setCreated] = useState<{ id: string; url: string } | null>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const urlRef = useRef<HTMLInputElement>(null);
  const action = useAction();
  const { run } = action;

  const load = useCallback(async () => {
    const now = Date.now();
    // the list never carries a URL (ListedInvite); expired ones are not "active"
    setInvites((await api.listInvites(spaceId)).filter((i) => !(Date.parse(i.expiresAt) <= now)));
  }, [api, spaceId]);
  useEffect(() => {
    void run(load);
  }, [run, load]);

  const create = (): Promise<boolean> =>
    action.run(async () => {
      const inv = await api.createInvite(spaceId);
      setCreated({ id: inv.id, url: inv.url });
      setCopy('idle');
      await load();
    });

  const revoke = (id: string): Promise<boolean> =>
    action.run(async () => {
      await api.revokeInvite(spaceId, id);
      setCreated((c) => (c?.id === id ? null : c));
      await load();
    });

  const copyUrl = async (): Promise<void> => {
    if (!created) return;
    setCopy(await copyText(created.url, urlRef.current));
  };

  return (
    <section className={sectionClass}>
      <h2 className="text-lg font-semibold">{t.team.page.invites}</h2>
      <div>
        <Button variant="primary" disabled={action.busy} onClick={() => void create()}>
          {t.team.page.createInvite}
        </Button>
      </div>
      {created ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextInput
                ref={urlRef}
                label={t.team.page.inviteUrl}
                value={created.url}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
            <Button onClick={() => void copyUrl()}>{t.team.page.copy}</Button>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{t.team.page.inviteOnce}</p>
          {copy === 'copied' ? <p className="text-sm text-green-700">{t.team.page.copied}</p> : null}
          {copy === 'fallback' ? <p className="text-sm">{t.team.page.copyFallback}</p> : null}
        </div>
      ) : null}
      <Alert text={action.error} />
      <h3 className="font-medium">{t.team.page.activeInvites}</h3>
      {invites && invites.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">{t.team.page.noInvites}</p>
      ) : null}
      {invites && invites.length > 0 ? (
        <ul aria-label={t.team.page.activeInvites} className="flex flex-col gap-2">
          {invites.map((i) => (
            <li key={i.id} className="flex items-center gap-3 text-sm">
              <span className="flex-1">{t.team.page.inviteRow(formatDate(i.expiresAt), i.uses)}</span>
              <Button size="sm" variant="ghost" disabled={action.busy} onClick={() => void revoke(i.id)}>
                {t.team.page.revoke}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Rename({ api, space }: { api: AppApi; space: SpaceInfo }): JSX.Element {
  const [name, setName] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const action = useAction();
  const value = name ?? space.name;
  const valid = validTeamName(value);

  const save = async (): Promise<void> => {
    if (!valid) return;
    setDone(false);
    const ok = await action.run(async () => {
      await api.renameTeam(space.id, valid);
      await refreshSession(api);
    });
    if (ok) {
      setName(null);
      setDone(true);
    }
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextInput
            label={t.team.page.renameLabel}
            value={value}
            maxLength={TEAM_NAME_MAX}
            onChange={(e) => {
              setName(e.target.value);
              setDone(false);
            }}
          />
        </div>
        <Button type="submit" disabled={action.busy || !valid || valid === space.name}>
          {t.team.page.rename}
        </Button>
      </div>
      {done ? <p className="text-sm text-green-700">{t.team.page.renamed}</p> : null}
      <Alert text={action.error} />
    </form>
  );
}

/** Delete (owner, type the exact name) or leave (member). Both end in "Của tôi" on the playbook. */
function GoneDialog({
  open,
  onClose,
  kind,
  space,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  kind: 'delete' | 'leave';
  space: SpaceInfo;
  onConfirm: () => Promise<void>;
}): JSX.Element {
  const [typed, setTyped] = useState('');
  const action = useAction();
  const strings = kind === 'delete' ? t.team.page.deleteConfirm : t.team.page.leaveConfirm;
  const confirmed = kind === 'leave' || typed === space.name;
  const close = (): void => {
    if (action.busy) return;
    setTyped('');
    action.clear();
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title={strings.title}>
      <div className="flex flex-col gap-3">
        <p className="text-sm">{strings.message(space.name)}</p>
        {kind === 'delete' ? (
          <TextInput
            label={t.team.page.deleteConfirm.label}
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        ) : null}
        <Alert text={action.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={close} disabled={action.busy}>
            {strings.cancel}
          </Button>
          <Button
            variant="danger"
            disabled={!confirmed || action.busy}
            onClick={() => void action.run(onConfirm, kind === 'leave' ? 'leave' : 'team')}
          >
            {strings.confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export default function TeamPage({ api: injected }: { api?: AppApi } = {}): JSX.Element {
  const { id = '' } = useParams();
  const session = useSession();
  const spaces = useSpaces();
  const navigate = useNavigate();
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const [dialog, setDialog] = useState<'delete' | 'leave' | null>(null);

  if (session.status === 'unknown' || (session.status === 'signed-in' && spaces === undefined)) {
    return <div className="p-6">{t.team.page.loading}</div>;
  }
  const space =
    session.status === 'signed-in' ? spaces?.find((s) => s.id === id && s.kind === 'team') : undefined;
  if (session.status !== 'signed-in' || !space) {
    return (
      <section className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <p>{t.team.page.notFound}</p>
        <div>
          <Button onClick={() => navigate('/')}>{t.team.page.back}</Button>
        </div>
      </section>
    );
  }
  const owner = space.role === 'owner';
  const personalId = personalSpaceOf(session, spaces ?? [])?.id;

  /** The server call succeeded: back to "Của tôi" and the playbook, then refresh + sync in the background. */
  const goneOn = async (call: () => Promise<void>): Promise<void> => {
    await call();
    setDialog(null);
    void leaveSpace(api, personalId); // switches to "Của tôi" synchronously, then refreshes and syncs
    navigate('/');
  };

  return (
    <div data-testid="team-page" className="mx-auto flex max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-2xl font-bold">{space.name}</h1>
      <Members api={api} space={space} userId={session.user.id} owner={owner} />
      {owner ? <Invites api={api} spaceId={space.id} /> : null}
      <section className={sectionClass}>
        <h2 className="text-lg font-semibold">{t.team.page.shares}</h2>
        <MySharesList api={api} spaceId={space.id} />
      </section>
      <section className={sectionClass}>
        <h2 className="text-lg font-semibold">{t.team.page.settings}</h2>
        {owner ? (
          <>
            <Rename key={space.id} api={api} space={space} />
            <div>
              <Button variant="danger" onClick={() => setDialog('delete')}>
                {t.team.page.delete}
              </Button>
            </div>
          </>
        ) : (
          <div>
            <Button variant="danger" onClick={() => setDialog('leave')}>
              {t.team.page.leave}
            </Button>
          </div>
        )}
      </section>
      <GoneDialog
        open={dialog === 'delete'}
        kind="delete"
        space={space}
        onClose={() => setDialog(null)}
        onConfirm={() => goneOn(() => api.deleteTeam(space.id))}
      />
      <GoneDialog
        open={dialog === 'leave'}
        kind="leave"
        space={space}
        onClose={() => setDialog(null)}
        onConfirm={() => goneOn(() => api.leave(space.id))}
      />
    </div>
  );
}
