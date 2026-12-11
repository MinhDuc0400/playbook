/**
 * "Chia sẻ link" (FR-SHR-01, FR-SHR-03): a member shares selected plays or an install of the active space. Only in a
 * synced space and online; otherwise the button is disabled and says "Cần đăng nhập và có mạng". The dialog has the
 * title (default from the records, editable, 1–100 characters), the note that coach notes show in the link, and
 * "Tạo link" (blocked above 500 records, the server's limit); after that the URL with copy. Each create makes one link; the dialog then only offers copy and close.
 */
import { useId, useMemo, useRef, useState } from 'react';
import type { ShareKind } from '@/api/contract';
import { Button, Dialog, TextInput, type ButtonSize } from '@/components/ui';
import type { SpaceId } from '@/domain/spaces';
import type { ID } from '@/domain/types';
import { t } from '@/i18n/vi';
import { copyText, type CopyResult } from '@/lib/copyText';
import { createApiClient, type ShareApi } from '@/sync/apiClient';
import { SHARE_RECORDS_MAX, shareErrorText, useShareSpace, validShareTitle } from './shareActions';

export interface ShareButtonProps {
  kind: ShareKind;
  recordIds: readonly ID[];
  /** Initial title in the dialog; the user can edit it. */
  defaultTitle: string;
  api?: ShareApi;
  'data-testid'?: string;
  size?: ButtonSize;
}

export function ShareButton({
  kind,
  recordIds,
  defaultTitle,
  api: injected,
  'data-testid': testId = 'btn-share',
  size = 'md',
}: ShareButtonProps): JSX.Element {
  const spaceId = useShareSpace();
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  /** The space the dialog was opened for (kept if the network drops meanwhile; the create then fails visibly). */
  const [openFor, setOpenFor] = useState<SpaceId | null>(null);
  const hintId = useId();
  const unavailable = spaceId === null;
  return (
    <>
      <Button
        size={size}
        data-testid={testId}
        disabled={unavailable || recordIds.length === 0}
        aria-describedby={unavailable ? hintId : undefined}
        onClick={() => setOpenFor(spaceId)}
      >
        {t.share.button}
      </Button>
      {unavailable ? (
        <span id={hintId} className="text-xs text-slate-600 dark:text-slate-300">
          {t.share.needOnline}
        </span>
      ) : null}
      {openFor ? (
        <ShareDialog
          api={api}
          spaceId={openFor}
          kind={kind}
          recordIds={recordIds}
          defaultTitle={defaultTitle}
          onClose={() => setOpenFor(null)}
        />
      ) : null}
    </>
  );
}

export interface ShareDialogProps {
  api: ShareApi;
  spaceId: SpaceId;
  kind: ShareKind;
  recordIds: readonly ID[];
  defaultTitle: string;
  onClose: () => void;
}

export function ShareDialog({
  api,
  spaceId,
  kind,
  recordIds,
  defaultTitle,
  onClose,
}: ShareDialogProps): JSX.Element {
  const [title, setTitle] = useState(defaultTitle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const invalidId = useId();
  const valid = validShareTitle(title);
  const tooMany = recordIds.length > SHARE_RECORDS_MAX;
  const d = t.share.dialog;

  const create = async (): Promise<void> => {
    if (!valid || tooMany || busy) return;
    setBusy(true);
    setError(null);
    try {
      const share = await api.createShare({ spaceId, kind, recordIds: [...recordIds], title: valid });
      setUrl(share.url);
    } catch (e) {
      setError(shareErrorText(e, 'create'));
    } finally {
      setBusy(false);
    }
  };

  const close = (): void => {
    if (!busy) onClose();
  };

  return (
    <Dialog open onClose={close} title={d.title}>
      {url === null ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextInput
            label={d.name}
            value={title}
            autoComplete="off"
            aria-invalid={valid ? undefined : true}
            aria-describedby={valid ? undefined : invalidId}
            onChange={(e) => setTitle(e.target.value)}
          />
          {valid ? null : (
            <p id={invalidId} className="text-sm text-red-700 dark:text-red-300">
              {d.nameInvalid}
            </p>
          )}
          {tooMany ? <p className="text-sm text-red-700 dark:text-red-300">{d.tooMany}</p> : null}
          <p className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100">
            {d.notesWarning}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300">{d.privacy}</p>
          {error ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={close} disabled={busy}>
              {d.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={!valid || tooMany || busy}>
              {d.create}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextInput
                ref={urlRef}
                label={d.url}
                value={url}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
            <Button onClick={() => void copyText(url, urlRef.current).then(setCopy)}>{d.copy}</Button>
          </div>
          {copy === 'copied' ? <p className="text-sm text-green-700">{d.copied}</p> : null}
          {copy === 'fallback' ? <p className="text-sm">{d.copyFallback}</p> : null}
          <div className="flex justify-end">
            <Button onClick={close}>{d.close}</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
