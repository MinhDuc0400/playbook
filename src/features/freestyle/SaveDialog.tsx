/** "Lưu" (FR-FS-10, D-81): per side, overwrite the original play or create a new one. Stays on /freestyle. */
import { useEffect, useState } from 'react';
import { Dialog } from '@/components/ui';
import { getActiveSpaceId } from '@/db/activeSpace';
import { canWriteWith, readWriteContext } from '@/db/permissions';
import { playsRepo } from '@/db/repos';
import type { BoardSources } from '@/domain/playContent';
import type { SpaceId, Stored } from '@/domain/spaces';
import type { Play, Side } from '@/domain/types';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import { freshPlay, overwritten, planSave, type SaveRow } from './savePlan';
import { sourceOf } from './sources';
import { pickTrialPlays } from './useFreestyleTrial';

type Choice = 'overwrite' | 'new';
interface RowState {
  choice: Choice;
  copy: boolean;
  name: string;
}
interface Plan {
  rows: SaveRow[];
  board: { offense: Play | null; defense: Play | null };
}

const field =
  'min-h-[40px] rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const sideName = (side: Side): string =>
  side === 'offense' ? t.freestyle.sideOffense : t.freestyle.sideDefense;

export interface SaveDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function SaveDialog({ open, onClose, onSaved }: SaveDialogProps): JSX.Element | null {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [state, setState] = useState<Partial<Record<Side, RowState>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) {
      // Every open starts fresh: no old plan, choices or error.
      setPlan(null);
      setState({});
      setError(false);
      setBusy(false);
      return undefined;
    }
    let live = true;
    void (async () => {
      const { play, companion, sources } = useEditorStore.getState();
      const board = pickTrialPlays(play, companion);
      const activeSpaceId: SpaceId = getActiveSpaceId();
      const ctx = await readWriteContext(activeSpaceId);
      const originals: Partial<Record<Side, Play>> = {};
      for (const side of ['offense', 'defense'] as const) {
        const id = sources[side]?.playId;
        const found = id ? await playsRepo.get(id) : undefined;
        if (found) originals[side] = found;
      }
      const taken = (await playsRepo.list()).map((p) => p.name);
      if (!live) return;
      const rows = planSave(
        board,
        sources,
        {
          activeSpaceId,
          original: (side) => originals[side],
          canWrite: (p) => canWriteWith(ctx, p as Stored<Play>, 'play'),
        },
        Date.now(),
        taken,
      );
      setPlan({ rows, board });
      setState(
        Object.fromEntries(rows.map((r) => [r.side, { choice: 'new', copy: false, name: r.defaultName }])),
      );
    })();
    return () => {
      live = false;
    };
  }, [open, reload]);

  if (!open) return null;

  const patch = (side: Side, p: Partial<RowState>): void =>
    setState((s) => ({ ...s, [side]: { ...(s[side] as RowState), ...p } }));

  const confirm = async (): Promise<void> => {
    if (!plan || busy) return;
    setBusy(true);
    setError(false);
    const now = Date.now();
    const next: BoardSources = { ...useEditorStore.getState().sources };
    let failed = false;
    let written = 0;
    for (const row of plan.rows) {
      const st = state[row.side];
      const board = plan.board[row.side];
      if (!st || !board) continue;
      if (row.mode === 'unchanged' && !st.copy) continue;
      let record: Play;
      if (row.mode === 'edited' && st.choice === 'overwrite') {
        // Re-read: a sync pull may have changed the original's name, tags or notes since the dialog opened.
        let fresh: Play | undefined;
        try {
          fresh = row.block === null && row.source ? await playsRepo.get(row.source.playId) : undefined;
        } catch {
          fresh = undefined;
        }
        if (!fresh) {
          failed = true;
          continue;
        }
        record = overwritten(fresh, board, now);
      } else {
        record = freshPlay(board, st.name.trim() || row.defaultName, now);
      }
      try {
        await playsRepo.put(record);
      } catch {
        failed = true;
        continue;
      }
      written += 1;
      next[row.side] = sourceOf({ ...record, spaceId: getActiveSpaceId() } as Stored<Play>);
    }
    useEditorStore.getState().setSources(next);
    setBusy(false);
    if (failed) {
      setError(true);
      setPlan(null);
      setReload((n) => n + 1);
      return;
    }
    if (written > 0) onSaved(); // nothing written (only unchanged rows): no "saved" mark
    onClose();
  };

  const renderRow = (row: SaveRow): JSX.Element | null => {
    const st = state[row.side];
    if (!st) return null;
    const dlg = t.freestyle.saveDialog;
    const naming =
      row.mode === 'fresh' ||
      (row.mode === 'edited' && st.choice === 'new') ||
      (row.mode === 'unchanged' && st.copy);
    return (
      <fieldset
        key={row.side}
        data-testid={`fs-save-row-${row.side}`}
        data-mode={row.mode}
        className="flex flex-col gap-2 rounded-md border border-slate-300 p-3 dark:border-slate-600"
      >
        <legend className="px-1 text-sm font-semibold">
          {sideName(row.side)}
          {row.source ? ` · ${row.source.name}` : ''}
        </legend>
        {row.mode === 'edited' && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`fs-save-choice-${row.side}`}
                data-testid={`fs-save-overwrite-${row.side}`}
                checked={st.choice === 'overwrite'}
                disabled={row.block !== null}
                onChange={() => patch(row.side, { choice: 'overwrite' })}
              />
              {dlg.overwrite(row.source?.name ?? '')}
            </label>
            {row.block !== null && (
              <p className="pl-6 text-xs text-slate-600 dark:text-slate-300">{dlg.blocked[row.block]}</p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`fs-save-choice-${row.side}`}
                data-testid={`fs-save-new-${row.side}`}
                checked={st.choice === 'new'}
                onChange={() => patch(row.side, { choice: 'new' })}
              />
              {dlg.asNew}
            </label>
          </>
        )}
        {row.mode === 'unchanged' && (
          <>
            <p className="text-sm">{dlg.unchanged}</p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid={`fs-save-copy-${row.side}`}
                checked={st.copy}
                onChange={(e) => patch(row.side, { copy: e.target.checked })}
              />
              {dlg.copyAnyway}
            </label>
          </>
        )}
        {row.mode === 'fresh' && <p className="text-sm">{dlg.asNew}</p>}
        {naming && (
          <input
            type="text"
            data-testid={`fs-save-name-${row.side}`}
            aria-label={dlg.name}
            placeholder={dlg.name}
            value={st.name}
            onChange={(e) => patch(row.side, { name: e.target.value })}
            className={field}
          />
        )}
      </fieldset>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title={t.freestyle.saveDialog.title}>
      <div data-testid="fs-save-dialog" className="flex flex-col gap-3">
        {plan?.rows.map(renderRow)}
        {error && (
          <p data-testid="fs-save-error" role="alert" className="text-sm text-red-700 dark:text-red-400">
            {t.freestyle.saveError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={`${field} font-medium`} onClick={onClose}>
            {t.freestyle.saveDialog.cancel}
          </button>
          <button
            type="button"
            data-testid="fs-save-confirm"
            disabled={!plan || busy}
            className={`${field} bg-blue-600 font-medium text-white disabled:opacity-40`}
            onClick={() => void confirm()}
          >
            {t.freestyle.saveDialog.confirm}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
