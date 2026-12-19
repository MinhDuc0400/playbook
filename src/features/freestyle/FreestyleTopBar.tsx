/** Freestyle top bar (FR-FS-01, FR-FS-03): title, side switch, undo/redo, clear, run placeholder. */
import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { t } from '@/i18n/vi';
import { flipPlay } from '@/domain/flip';
import type { BallSpot, FieldConfig, Side } from '@/domain/types';
import { validatePlay } from '@/domain/validate';
import { useEditorStore } from '@/store/editorStore';
import { boardDiffers } from '@/domain/playContent';
import { clearDraft } from './draft';
import { PlayPickerDialog } from './PlayPickerDialog';
import { SaveDialog } from './SaveDialog';
import { emptyPlay } from './trayOps';
import { pickTrialPlays } from './useFreestyleTrial';

const btn =
  'inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700';

export interface FreestyleTopBarProps {
  /** Trial view is showing (FR-FS-05): editing controls are disabled, `fs-edit` replaces `fs-run`. */
  trial?: boolean;
  /** Why Chạy thử is disabled (shown under the bar); null when it can run. */
  hint?: string | null;
  onRun?: () => void;
  onEdit?: () => void;
  /** Live split toggle (FR-FS-06); rendered only when `onLiveChange` is given (desktop). */
  live?: boolean;
  onLiveChange?: (v: boolean) => void;
  /** Field used for warnings (FR-FS-12); badge hidden without it. */
  field?: FieldConfig;
  /** Ball spot the warnings are checked at (route out of bounds near the end zone). */
  ballSpot?: BallSpot;
}

export function FreestyleTopBar({
  trial = false,
  hint = null,
  onRun,
  onEdit,
  live = false,
  onLiveChange,
  field,
  ballSpot,
}: FreestyleTopBarProps = {}): JSX.Element {
  const side = useEditorStore((s) => s.play?.side ?? 'offense');
  const canUndo = useStore(useEditorStore.temporal, (s) => s.pastStates.length > 0);
  const canRedo = useStore(useEditorStore.temporal, (s) => s.futureStates.length > 0);
  const [confirming, setConfirming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const sources = useEditorStore((s) => s.sources);
  const play = useEditorStore((s) => s.play);
  const companion = useEditorStore((s) => s.companion);
  // The board as it was when the last save finished; "Đã lưu" shows only while the board is still that one.
  const [savedBoard, setSavedBoard] = useState<{
    play: typeof play;
    companion: typeof companion;
    sources: typeof sources;
  } | null>(null);
  const saved =
    savedBoard !== null &&
    savedBoard.play === play &&
    savedBoard.companion === companion &&
    savedBoard.sources === sources;
  const canSave = useMemo(() => {
    const { offense, defense } = pickTrialPlays(play, companion);
    return (offense?.players.length ?? 0) + (defense?.players.length ?? 0) > 0;
  }, [play, companion]);
  const warnings = useMemo(() => {
    if (!field) return [];
    const { offense, defense } = pickTrialPlays(play, companion);
    return [offense, defense].flatMap((p) => {
      if (!p || p.players.length === 0) return [];
      return validatePlay(p, field, ballSpot ? { ballSpot } : undefined).map((w) => {
        const slot = p.players.find((s) => s.id === w.slotId)?.label ?? '?';
        const values: Record<string, string | number> = { ...w.params, slot, rushLine: field.rushLine };
        return t.editor.warnings.messages[w.code].replace(/\{(\w+)\}/g, (_, k: string) =>
          String(values[k] ?? ''),
        );
      });
    });
  }, [play, companion, field, ballSpot]);

  const choose = (target: Side): void => {
    if (useEditorStore.getState().play?.side !== target) useEditorStore.getState().switchSide();
  };

  const onClear = (): void => {
    const { play, companion } = useEditorStore.getState();
    const any = (play?.players.length ?? 0) + (companion?.players.length ?? 0) > 0;
    if (any && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    clearBoard();
    clearDraft();
  };

  const sideLabel = (id: Side, base: string): string => {
    const source = sources[id];
    if (!source) return base;
    const sidePlay = play?.side === id ? play : companion;
    const edited = sidePlay ? boardDiffers(source.baseline, sidePlay) : false;
    return `${base} · ${source.name}${edited ? ' •' : ''}`;
  };
  const sides: { id: Side; label: string }[] = [
    { id: 'offense', label: sideLabel('offense', t.freestyle.sideOffense) },
    { id: 'defense', label: sideLabel('defense', t.freestyle.sideDefense) },
  ];

  return (
    <>
      <div
        role="toolbar"
        aria-label={t.freestyle.topBarLabel}
        data-testid="fs-topbar"
        className="flex min-w-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
      >
        <h1 className="mr-1 text-base font-bold">{t.freestyle.title}</h1>
        <div
          role="group"
          aria-label={t.freestyle.sideLabel}
          className="inline-flex overflow-hidden rounded-md"
        >
          {sides.map((s) => (
            <button
              key={s.id}
              type="button"
              data-testid={`fs-side-${s.id}`}
              aria-pressed={side === s.id}
              disabled={trial}
              onClick={() => choose(s.id)}
              className={`min-h-[40px] min-w-[40px] px-3 text-sm font-medium ${
                side === s.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-100'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="fs-pick"
          className={btn}
          disabled={trial}
          onClick={() => setPicking(true)}
        >
          {t.freestyle.pick.button}
        </button>
        <button
          type="button"
          data-testid="fs-undo"
          className={btn}
          disabled={trial || !canUndo}
          aria-label={t.editor.topBar.undo}
          title={t.editor.topBar.undo}
          onClick={() => useEditorStore.getState().undo()}
        >
          ↶
        </button>
        <button
          type="button"
          data-testid="fs-redo"
          className={btn}
          disabled={trial || !canRedo}
          aria-label={t.editor.topBar.redo}
          title={t.editor.topBar.redo}
          onClick={() => useEditorStore.getState().redo()}
        >
          ↷
        </button>
        <button
          type="button"
          data-testid="fs-clear"
          className={btn}
          disabled={trial}
          title={t.freestyle.clearTitle}
          onClick={onClear}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? t.freestyle.clearConfirm : t.freestyle.clear}
        </button>
        <button
          type="button"
          data-testid="fs-flip"
          className={btn}
          disabled={trial}
          title={t.freestyle.flipTitle}
          onClick={() => useEditorStore.getState().apply('flip', flipPlay)}
        >
          {t.freestyle.flip}
        </button>
        {field && (
          <span
            data-testid="fs-warnings"
            className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900 dark:text-amber-100"
            title={warnings.length ? warnings.join('\n') : t.freestyle.warningsNone}
          >
            {t.freestyle.warnings}: {warnings.length}
          </span>
        )}
        <span className="ml-auto" />
        {onLiveChange && !trial && (
          <label
            title={t.freestyle.liveTitle}
            className="flex min-h-[40px] items-center gap-1 text-sm font-medium"
          >
            <input
              type="checkbox"
              data-testid="fs-live"
              checked={live}
              onChange={(e) => {
                e.currentTarget.blur(); // keep Space for playback
                onLiveChange(e.target.checked);
              }}
            />
            {t.freestyle.live}
          </label>
        )}
        {!trial && (
          <>
            <button
              type="button"
              data-testid="fs-save"
              className={btn}
              disabled={!canSave}
              title={canSave ? t.freestyle.saveTitle : t.freestyle.saveDisabled}
              onClick={() => {
                setSavedBoard(null);
                setSaving(true);
              }}
            >
              {t.freestyle.save}
            </button>
            {saved && (
              <span
                data-testid="fs-saved"
                role="status"
                className="text-sm text-green-700 dark:text-green-400"
              >
                {t.freestyle.saved}
              </span>
            )}
          </>
        )}
        {trial ? (
          <button
            type="button"
            data-testid="fs-edit"
            className={btn}
            title={t.freestyle.editTitle}
            onClick={onEdit}
          >
            {t.freestyle.edit}
          </button>
        ) : (
          <button
            type="button"
            data-testid="fs-run"
            className={btn}
            disabled={hint !== null}
            title={hint ?? t.freestyle.runTitle}
            onClick={onRun}
          >
            {t.freestyle.run}
          </button>
        )}
      </div>
      <SaveDialog
        open={saving}
        onClose={() => setSaving(false)}
        onSaved={() => {
          const b = useEditorStore.getState();
          setSavedBoard({ play: b.play, companion: b.companion, sources: b.sources });
        }}
      />
      <PlayPickerDialog side={side} open={picking} onClose={() => setPicking(false)} />
      {hint !== null && !trial && (
        <p
          data-testid="fs-hint"
          role="status"
          className="border-b border-amber-300 bg-amber-50 px-3 py-1 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {hint}
        </p>
      )}
    </>
  );
}

/** Reset both sides to blank boards (keeps the active side). */
export function clearBoard(): void {
  const s = useEditorStore.getState();
  const active = s.play?.side ?? 'offense';
  s.loadPair(emptyPlay('offense'), emptyPlay('defense'), active);
}
