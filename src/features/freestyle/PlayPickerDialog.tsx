/** "Chọn play có sẵn" (FR-FS-13): load a saved 5v5 play into one side of the board, replacing its players. */
import { useMemo, useState } from 'react';
import { PlayThumbnail } from '@/components/field/PlayThumbnail';
import { Dialog } from '@/components/ui';
import { usePlays } from '@/db/hooks';
import { createDefaultFields } from '@/domain/field';
import type { Stored } from '@/domain/spaces';
import type { Play, Side } from '@/domain/types';
import { normalizeText } from '@/features/playbook/filterPlays';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import { sourceOf, toBoard } from './sources';

const FIELD = createDefaultFields()['5v5'];

export interface PlayPickerDialogProps {
  side: Side;
  open: boolean;
  onClose: () => void;
}

export function PlayPickerDialog({ side, open, onClose }: PlayPickerDialogProps): JSX.Element | null {
  const plays = usePlays();
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const needle = normalizeText(q.trim());
    return (plays ?? [])
      .filter((p) => p.side === side && p.format === '5v5' && normalizeText(p.name).includes(needle))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [plays, side, q]);

  const pick = (id: string): void => {
    const saved = items.find((p) => p.id === id);
    if (!saved) return;
    useEditorStore.getState().replaceSide(side, toBoard(saved, Date.now()), sourceOf(saved as Stored<Play>));
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={t.freestyle.pick.title(side)}>
      <div data-testid="fs-pick-dialog" className="flex flex-col gap-3">
        <input
          type="search"
          data-testid="fs-pick-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t.freestyle.pick.search}
          aria-label={t.freestyle.pick.search}
          className="min-h-[40px] rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        />
        <p className="text-xs text-slate-600 dark:text-slate-300">{t.freestyle.pick.replaceNote}</p>
        {items.length === 0 ? (
          <p className="text-sm">{t.freestyle.pick.empty(side)}</p>
        ) : (
          <ul className="grid max-h-[60vh] grid-cols-2 gap-2 overflow-y-auto">
            {items.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  data-testid={`fs-pick-item-${p.id}`}
                  onClick={() => pick(p.id)}
                  className="flex w-full flex-col gap-1 rounded-md border border-slate-300 p-2 text-left text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700"
                >
                  <PlayThumbnail
                    play={p}
                    field={FIELD}
                    width={160}
                    height={110}
                    className="mx-auto max-w-full"
                  />
                  <span className="truncate font-medium">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
