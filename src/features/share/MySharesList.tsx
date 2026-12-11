/**
 * "Link chia sẻ của tôi" (FR-SHR-01, FR-SHR-02): my active share links, newest first, with title (opens the link),
 * kind, creation date and "Thu hồi" (confirm step; the row goes once the server agreed, or when the server says the
 * link is not there any more, 404). With `spaceId` only that
 * space's links (team page); with `showSpace` each row names its space (Settings, across spaces). The server lists
 * only the caller's own links, so a team owner sees theirs, not the members'.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ShareInfo, SpaceInfo } from '@/api/contract';
import { Button, Dialog } from '@/components/ui';
import type { SpaceId } from '@/domain/spaces';
import { t } from '@/i18n/vi';
import { ApiHttpError, createApiClient, type ShareApi } from '@/sync/apiClient';
import { useSession } from '@/sync/session';
import { shareErrorText } from './shareActions';

export interface MySharesListProps {
  api?: ShareApi;
  /** Only the links of this space (team page). */
  spaceId?: SpaceId;
  /** Name each row's space (Settings). */
  showSpace?: boolean;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('vi-VN');
}

function spaceLabel(space: SpaceInfo | undefined): string {
  if (!space) return '';
  return space.kind === 'personal' ? t.team.switcher.personal : space.name;
}

function Alert({ text }: { text: string | null }): JSX.Element | null {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
      {text}
    </p>
  );
}

export function MySharesList({ api: injected, spaceId, showSpace = false }: MySharesListProps): JSX.Element {
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const session = useSession();
  const spaces = session.status === 'signed-in' ? session.spaces : [];
  const [shares, setShares] = useState<ShareInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ShareInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A revoke found the link already gone (404) and dropped its row. */
  const [goneNotice, setGoneNotice] = useState(false);
  const l = t.share.list;

  useEffect(() => {
    let alive = true;
    api.myShares().then(
      (list) => {
        if (!alive) return;
        setShares(spaceId ? list.filter((s) => s.spaceId === spaceId) : list);
        setLoadError(null);
      },
      (e: unknown) => {
        if (alive) setLoadError(shareErrorText(e, 'list'));
      },
    );
    return () => {
      alive = false;
    };
  }, [api, spaceId]);

  const closeRevoke = (): void => {
    if (busy) return;
    setRevoking(null);
    setError(null);
  };

  const revoke = async (): Promise<void> => {
    const target = revoking;
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    setGoneNotice(false);
    const drop = (): void => {
      setShares((list) => list?.filter((s) => s.id !== target.id) ?? null);
      setRevoking(null);
    };
    try {
      await api.revokeShare(target.id);
      drop();
    } catch (e) {
      if (e instanceof ApiHttpError && e.status === 404) {
        drop(); // the link is gone for me anyway (unknown, or I left the team)
        setGoneNotice(true);
      } else setError(shareErrorText(e, 'revoke'));
    } finally {
      setBusy(false);
    }
  };

  const meta = (s: ShareInfo): string =>
    [
      showSpace ? spaceLabel(spaces.find((x) => x.id === s.spaceId)) : '',
      s.kind === 'install' ? l.kindInstall : t.share.nPlays(s.recordIds.length),
      l.created(formatDate(s.createdAt)),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="flex flex-col gap-2">
      {spaceId ? <p className="text-xs text-slate-600 dark:text-slate-300">{l.onlyMine}</p> : null}
      <Alert text={loadError} />
      {goneNotice ? (
        <p role="status" className="text-sm text-slate-600 dark:text-slate-300">
          {l.goneRemoved}
        </p>
      ) : null}
      {shares === null && !loadError ? <p className="text-sm">{l.loading}</p> : null}
      {shares && shares.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">{l.empty}</p>
      ) : null}
      {shares && shares.length > 0 ? (
        <ul aria-label={l.title} className="flex flex-col gap-2">
          {shares.map((s) => (
            <li key={s.id} data-testid={`share-row-${s.id}`} className="flex items-center gap-3 text-sm">
              <div className="min-w-0 flex-1">
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-words font-medium text-blue-700 underline dark:text-blue-300"
                >
                  {s.title}
                </a>
                <div className="text-xs text-slate-600 dark:text-slate-300">{meta(s)}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setRevoking(s)}>
                {l.revoke}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <Dialog open={revoking !== null} onClose={closeRevoke} title={t.share.revokeConfirm.title}>
        <p className="mb-4 text-sm">{t.share.revokeConfirm.message(revoking?.title ?? '')}</p>
        <Alert text={error} />
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button onClick={closeRevoke} disabled={busy}>
            {t.share.revokeConfirm.cancel}
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void revoke()}>
            {t.share.revokeConfirm.confirm}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
