/**
 * Freestyle page shell (FR-FS-01..03, FR-FS-16, D-27): blank two-sided board, no dialog, no formations.
 * Extension points: T13.4 trial run (FreestyleTopBar `fs-run`), T13.5 draft restore/save (mount effect).
 */
import { nanoid } from 'nanoid';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { BallSpot, Settings } from '@/domain/types';
import { PanelTabs } from '@/components/ui/PanelTabs';
import { useSettings } from '@/db/hooks';
import { playsRepo } from '@/db/repos';
import { DEFAULT_BALL_SPOT } from '@/domain/field';
import type { Stored } from '@/domain/spaces';
import type { Play, Point, Role, Side } from '@/domain/types';
import { DefensePanel } from '@/features/editor/defense/DefensePanel';
import { EditorCanvas } from '@/features/editor/EditorCanvas';
import { OffensePanel } from '@/features/editor/offense/OffensePanel';
import { Toolbar } from '@/features/editor/Toolbar';
import { useEditorShortcuts } from '@/features/editor/useEditorShortcuts';
import { t } from '@/i18n/vi';
import { useIsDesktop } from '@/lib/useMediaQuery';
import { useEditorStore } from '@/store/editorStore';
import { FreestyleTopBar } from './FreestyleTopBar';
import { PlayerTray } from './PlayerTray';
import { TrialView } from './TrialView';
import { loadBallSpot, loadDraft, saveBallSpot } from './draft';
import { emptyPlay, placeRole } from './trayOps';
import { useFreestyleDraft } from './useFreestyleDraft';
import { sourceOf, toBoard } from './sources';
import { trialHint, useTrialKeys, useTrialPlays } from './useFreestyleTrial';

function isBoardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return target === document.body || target.tagName === 'svg' || target.closest('svg') !== null;
}

/** Tab (outside inputs/buttons) toggles the active side. */
function useSideToggleKey(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (!isBoardTarget(e.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      useEditorStore.getState().switchSide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

interface BoardProps {
  maxPlayers: number;
  snap: boolean;
  showGrid: boolean;
  field: Parameters<typeof EditorCanvas>[0]['field'];
  settings: Settings;
  notice: boolean;
}

function Board({ maxPlayers, snap, showGrid, field, settings, notice }: BoardProps): JSX.Element {
  const isDesktop = useIsDesktop();
  const [trial, setTrial] = useState(false);
  const [ballSpot, setBallSpot] = useState<BallSpot>(() => loadBallSpot() ?? DEFAULT_BALL_SPOT);
  const onBallSpotChange = useCallback((b: BallSpot) => {
    setBallSpot(b);
    saveBallSpot(b);
  }, []);
  const [liveOn, setLiveOn] = useState(false);
  const live = isDesktop && liveOn;
  const plays = useTrialPlays();
  const hint = trialHint(plays);
  const onRun = useCallback(() => setTrial(true), []);
  const onEdit = useCallback(() => setTrial(false), []);
  useTrialKeys(trial, hint === null && !live, onRun, onEdit); // live: Space toggles playback
  const topBar = (
    <>
      {notice ? (
        <p
          data-testid="fs-link-notice"
          role="status"
          className="m-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {t.freestyle.pick.notFound}
        </p>
      ) : null}
      <FreestyleTopBar
        trial={trial}
        hint={hint}
        onRun={onRun}
        onEdit={onEdit}
        live={live}
        onLiveChange={isDesktop ? setLiveOn : undefined}
        field={field}
        ballSpot={ballSpot}
      />
    </>
  );
  const isOffense = useEditorStore((s) => s.play?.side !== 'defense');
  const [pendingRole, setPendingRole] = useState<Role | null>(null);

  const onPlace = useCallback(
    (role: Role, point: Point): void => {
      const store = useEditorStore.getState();
      const before = new Set(store.play?.players.map((p) => p.id));
      store.apply('place-role', placeRole(role, point, maxPlayers, nanoid));
      const added = useEditorStore.getState().play?.players.find((p) => !before.has(p.id));
      if (added) useEditorStore.getState().select([added.id]);
    },
    [maxPlayers],
  );

  // Side switch drops any armed chip (its role may not exist on the other side).
  useEffect(() => setPendingRole(null), [isOffense]);

  const canvas = (
    <EditorCanvas
      key={live ? 'live' : 'edit'} // remount: the stage keeps its zoom on resize, so refit to the new column
      field={field}
      ballSpot={ballSpot}
      onBallSpotChange={onBallSpotChange}
      snap={snap}
      showGrid={showGrid}
      pendingRole={pendingRole}
      onPlace={onPlace}
    />
  );
  const tray = (
    <PlayerTray maxPlayers={maxPlayers} pendingRole={pendingRole} onPendingRole={setPendingRole} />
  );
  const panel = isOffense ? <OffensePanel /> : <DefensePanel />;

  if (trial && plays.offense && plays.defense) {
    const view = (
      <TrialView offense={plays.offense} defense={plays.defense} settings={settings} ballSpot={ballSpot} />
    );
    return isDesktop ? (
      <div data-testid="freestyle-page" className="flex h-[calc(100vh-3.5rem)] min-h-[480px] flex-col">
        {topBar}
        {view}
      </div>
    ) : (
      <div data-testid="freestyle-page" className="flex min-h-[calc(100dvh-3.5rem)] min-w-0 flex-col">
        {topBar}
        {view}
      </div>
    );
  }

  if (!isDesktop) {
    return (
      <div data-testid="freestyle-page" className="flex min-h-[calc(100dvh-3.5rem)] min-w-0 flex-col">
        {topBar}
        <Toolbar />
        <div
          data-testid="freestyle-field"
          className="h-[max(50dvh,320px)] min-w-0 shrink-0 overflow-hidden border-y border-slate-200 dark:border-slate-700"
        >
          {canvas}
        </div>
        <div className="min-w-0 p-2">{tray}</div>
        <PanelTabs
          className="min-w-0"
          tabs={[{ id: 'players', label: t.freestyle.panelsPlayers, content: panel }]}
        />
      </div>
    );
  }

  const livePane = live ? (
    <section
      aria-label={t.freestyle.trialLabel}
      className="min-h-0 min-w-0 border-l border-slate-200 dark:border-slate-700"
    >
      {hint === null && plays.offense && plays.defense ? (
        <TrialView
          embedded
          offense={plays.offense}
          defense={plays.defense}
          settings={settings}
          ballSpot={ballSpot}
        />
      ) : (
        <p
          data-testid="fs-live-hint"
          role="status"
          className="m-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          {hint}
        </p>
      )}
    </section>
  ) : null;

  return (
    <div
      data-testid="freestyle-page"
      className={`grid h-[calc(100vh-3.5rem)] min-h-[480px] grid-rows-[auto_minmax(0,1fr)] ${
        live
          ? 'grid-cols-[auto_minmax(0,3fr)_minmax(20rem,2fr)_16rem]'
          : 'grid-cols-[auto_minmax(0,1fr)_20rem]'
      }`}
    >
      <div className={live ? 'col-span-4' : 'col-span-3'}>{topBar}</div>
      <aside className="border-r border-slate-200 dark:border-slate-700">
        <Toolbar />
      </aside>
      <div data-testid="freestyle-field" className="min-w-0 overflow-hidden">
        {canvas}
      </div>
      {livePane}
      <aside className="flex min-w-0 flex-col gap-3 overflow-y-auto border-l border-slate-200 p-2 dark:border-slate-700">
        <div className="shrink-0">{tray}</div>
        {panel}
      </aside>
    </div>
  );
}

/** The saved play behind a link param, or null when it is missing, on the other side or not 5v5. */
async function resolveLinked(id: string | null, side: Side): Promise<Play | null> {
  if (!id) return null;
  const saved = await playsRepo.get(id);
  return saved && saved.side === side && saved.format === '5v5' ? saved : null;
}

export default function FreestylePage(): JSX.Element {
  const settings = useSettings();
  const [ready, setReady] = useState(false);
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState(false);
  const linksRead = useRef(false);
  const mounted = useRef(false);
  const ppl = settings?.fields['5v5'].playersPerSide ?? 0;

  useEditorShortcuts(ppl);
  useSideToggleKey();
  useFreestyleDraft(ready);

  const haveSettings = settings !== undefined;
  useEffect(() => {
    if (!haveSettings || ready) return;
    const draft = loadDraft();
    if (draft)
      useEditorStore.getState().loadPair(draft.offense, draft.defense, draft.activeSide, draft.sources);
    else useEditorStore.getState().loadPair(emptyPlay('offense'), emptyPlay('defense'), 'offense');
    setReady(true);
  }, [haveSettings, ready]);

  // Links (`?offense=` / `?defense=`): read once, after the draft restore, so each load is its own undo step.
  useEffect(() => {
    if (!ready || linksRead.current) return;
    linksRead.current = true;
    const wanted: [Side, string | null][] = [
      ['offense', params.get('offense')],
      ['defense', params.get('defense')],
    ];
    setParams({}, { replace: true });
    if (wanted.every(([, id]) => id === null)) return;
    void (async () => {
      const found = await Promise.all(wanted.map(([side, id]) => resolveLinked(id, side)));
      if (!mounted.current) return;
      let bad = false;
      wanted.forEach(([side, id], i) => {
        const saved = found[i];
        if (saved) {
          useEditorStore
            .getState()
            .replaceSide(side, toBoard(saved, Date.now()), sourceOf(saved as Stored<Play>));
        } else if (id !== null) bad = true;
      });
      if (bad) setNotice(true);
    })();
  }, [ready, params, setParams]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!settings || !ready) return <div className="p-6">{t.common.loading}</div>;
  return (
    <Board
      field={settings.fields['5v5']}
      maxPlayers={settings.fields['5v5'].playersPerSide}
      snap={settings.ui.snap}
      showGrid={settings.ui.showGrid}
      settings={settings}
      notice={notice}
    />
  );
}
