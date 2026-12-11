/**
 * `/join/<token>` (FR-TEAM-03). Signed out: "Đăng nhập để tham gia" (Google sign-in comes back here; clicking it
 * also keeps the token in sessionStorage). Signed in: preview "Tham gia <tên đội>" → accept → session refresh + sync →
 * the team is the active space → playbook. Already a member: "Mở đội". 410 → gone, offline → offline message.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { InvitePreview } from '@/api/contract';
import { Button } from '@/components/ui';
import { t } from '@/i18n/vi';
import { ApiHttpError, createApiClient, type AppApi } from '@/sync/apiClient';
import { signIn, useSession } from '@/sync/session';
import { clearPendingJoin, rememberJoinToken } from './pendingJoin';
import { enterSpace, errorText } from './teamActions';

type View =
  { kind: 'loading' } | { kind: 'preview'; preview: InvitePreview } | { kind: 'failed'; message: string };

export default function JoinPage({ api: injected }: { api?: AppApi } = {}): JSX.Element {
  const { token = '' } = useParams();
  const session = useSession();
  const navigate = useNavigate();
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const status = session.status;

  useEffect(() => {
    if (status !== 'signed-in') return;
    clearPendingJoin();
    let live = true;
    setView({ kind: 'loading' });
    api.previewInvite(token).then(
      (preview) => live && setView({ kind: 'preview', preview }),
      (e: unknown) => live && setView({ kind: 'failed', message: errorText(e, 'join') }),
    );
    return () => {
      live = false;
    };
  }, [api, token, status]);

  /** Refresh + sync, then the team is active and the playbook opens. */
  const open = async (spaceId: string): Promise<void> => {
    if (await enterSpace(api, spaceId, { waitSync: true })) navigate('/');
    else setActionError(t.team.errors.notReady);
  };

  const accept = async (): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      const space = await api.acceptInvite(token);
      await open(space.id);
    } catch (e) {
      // a link that died since the preview: nothing left to accept
      if (e instanceof ApiHttpError && (e.status === 410 || e.status === 404))
        setView({ kind: 'failed', message: errorText(e, 'join') });
      else setActionError(errorText(e, 'join'));
    } finally {
      setBusy(false);
    }
  };

  const openTeam = async (spaceId: string): Promise<void> => {
    setBusy(true);
    setActionError(null);
    try {
      await open(spaceId);
    } catch (e) {
      setActionError(errorText(e, 'join'));
    } finally {
      setBusy(false);
    }
  };

  let body: JSX.Element;
  if (status === 'unknown') body = <p>{t.common.loading}</p>;
  else if (status === 'signed-out') {
    body = (
      <>
        <p>{t.team.join.signInHint}</p>
        <div>
          <Button
            variant="primary"
            onClick={() => {
              // only a deliberate sign-in from this page brings the app back here afterwards
              rememberJoinToken(token);
              void signIn();
            }}
          >
            {t.team.join.signIn}
          </Button>
        </div>
      </>
    );
  } else if (view.kind === 'loading') body = <p>{t.team.join.loading}</p>;
  else if (view.kind === 'failed') {
    body = (
      <p role="alert" className="text-red-700 dark:text-red-300">
        {view.message}
      </p>
    );
  } else {
    const { teamName, spaceId, alreadyMember } = view.preview;
    body = alreadyMember ? (
      <>
        <p>{t.team.join.alreadyMember(teamName)}</p>
        <div>
          <Button variant="primary" disabled={busy} onClick={() => void openTeam(spaceId)}>
            {t.team.join.open}
          </Button>
        </div>
      </>
    ) : (
      <>
        <p>{t.team.join.invitedTo(teamName)}</p>
        <div>
          <Button variant="primary" disabled={busy} onClick={() => void accept()}>
            {t.team.join.accept(teamName)}
          </Button>
        </div>
      </>
    );
  }

  return (
    <section data-testid="join-page" className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">{t.team.join.title}</h1>
      {body}
      {actionError ? (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {actionError}
        </p>
      ) : null}
    </section>
  );
}
