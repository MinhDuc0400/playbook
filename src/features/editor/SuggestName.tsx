/**
 * "Gợi ý tên" (D-80): offense plays only, hidden when read-only. Opens a list of names built from the drawn routes
 * (suggestPlayNames); picking one renames the play as one undo step. Names other plays of the space use get a
 * number. Disabled, with the reason in its title, until a route is drawn.
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { playsRepo } from '@/db/repos/plays';
import { suggestPlayNames } from '@/domain/playName';
import { t } from '@/i18n/vi';
import { useEditorStore } from '@/store/editorStore';
import { setMeta } from './ops';

export function SuggestName({ className = '' }: { className?: string }): JSX.Element | null {
  const play = useEditorStore((s) => s.play);
  const readOnly = useEditorStore((s) => s.readOnly);
  const apply = useEditorStore((s) => s.apply);
  const [names, setNames] = useState<string[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = names !== null;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setNames(null);
    };
    const onDown = (e: PointerEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setNames(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  if (!play || play.side !== 'offense' || readOnly) return null;
  const s = t.editor.topBar;
  const possible = suggestPlayNames(play, []).length > 0;

  const toggle = async (): Promise<void> => {
    if (open) {
      setNames(null);
      return;
    }
    const others = (await playsRepo.list()).filter((p) => p.id !== play.id).map((p) => p.name);
    const current = useEditorStore.getState().play;
    if (current) setNames(suggestPlayNames(current, others));
  };
  const pick = (name: string): void => {
    apply('rename', setMeta({ name }));
    setNames(null);
  };

  return (
    <div ref={box} className={`relative ${className}`.trim()}>
      <Button
        data-testid="btn-suggest-name"
        className="whitespace-nowrap"
        title={possible ? s.suggestNameTitle : s.suggestNameEmpty}
        disabled={!possible}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => void toggle()}
      >
        {s.suggestName}
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label={s.suggestNameList}
          data-testid="suggest-name-menu"
          className="absolute left-0 top-full z-30 mt-1 flex min-w-56 flex-col gap-1 rounded-md border border-slate-300 bg-white p-1 shadow-lg dark:border-slate-600 dark:bg-slate-800"
        >
          {names.map((name) => (
            <button
              key={name}
              type="button"
              role="menuitem"
              className="rounded px-3 py-2 text-left text-sm text-slate-900 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-700"
              onClick={() => pick(name)}
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
