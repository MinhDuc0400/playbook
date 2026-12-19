/**
 * Delete a play (FR-DAT-02). Only the play is removed. In a team (FR-TEAM-05) a member cannot delete another
 * member's play: the dialog explains why and offers no delete.
 */
import { useEffect, useState } from 'react';
import { Button, Dialog } from '@/components/ui';
import { ReadOnlyRecordError, checkPlayDelete, deletePlay } from '@/db/repos/cascade';
import type { Play } from '@/domain/types';
import { t } from '@/i18n/vi';

export interface DeletePlayDialogProps {
  play: Play;
  open: boolean;
  onClose: () => void;
}

export function DeletePlayDialog({ play, open, onClose }: DeletePlayDialogProps): JSX.Element | null {
  const s = t.playbookActions.deleteDialog;
  /** null while checking. */
  const [writable, setWritable] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setWritable(null);
    setError(null);
    checkPlayDelete(play.id).then(
      (c) => {
        if (!cancelled) setWritable(c.playWritable);
      },
      () => {
        if (!cancelled) setError(s.failed);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, play.id, s.failed]);

  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await deletePlay(play.id);
      onClose();
    } catch (e) {
      // rights changed since the dialog opened (a pull): show the refusal instead
      if (e instanceof ReadOnlyRecordError) setWritable(false);
      else setError(s.failed);
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={s.title}>
      <div className="flex flex-col gap-3" data-testid="delete-dialog">
        {writable === null && !error && <p>{s.loading}</p>}
        {writable === false && (
          <p role="alert" data-testid="delete-blocked" className="text-amber-800 dark:text-amber-200">
            {s.notYours}
          </p>
        )}
        {writable === true && <p>{s.confirm(play.name)}</p>}
        {error && (
          <p role="alert" className="text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button data-testid="delete-cancel" onClick={onClose}>
            {s.cancel}
          </Button>
          {writable === true && (
            <Button variant="danger" data-testid="delete-confirm" disabled={busy} onClick={() => void run()}>
              {s.confirmButton}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
