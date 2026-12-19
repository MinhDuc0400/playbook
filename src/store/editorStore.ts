/**
 * Editor store (D-14): Zustand + zundo temporal (undo ≥ 100 steps, FR-ED-04).
 * Only `play` is tracked by history; selection/tool/draft are UI state.
 */
import { temporal, type TemporalState } from 'zundo';
import { create, type Mutate, type StoreApi, type UseBoundStore } from 'zustand';
import type { BoardSources, PlaySource } from '@/domain/playContent';
import type { ID, Play, Point, Side } from '@/domain/types';
import { getRoute, type Recipe } from '@/features/editor/ops';
import type { ToolId } from '@/features/editor/tools/types';

export const HISTORY_LIMIT = 200;

export interface SelectedPoint {
  slotId: ID;
  index: number; // route path index
}

/** In-progress drawing owned by the active tool (e.g. route points being clicked). */
export type EditorDraft =
  | { kind: 'route'; slotId: ID; points: Point[]; smooth: boolean[]; cursor: Point | null }
  | { kind: 'polygon'; slotId: ID; points: Point[]; cursor: Point | null }
  | { kind: 'man'; slotId: ID }
  | { kind: 'generic'; data: Record<string, unknown> };

export interface EditorState {
  play: Play | null;
  /** Freestyle (D-27): the passive side of the two-sided board; null outside Freestyle. */
  companion: Play | null;
  /** Freestyle (D-81): which saved play each side came from; part of undo history. */
  sources: BoardSources;
  selection: ID[];
  selectedPoint: SelectedPoint | null;
  tool: ToolId;
  draft: EditorDraft | null;
  /** Defense: ghost offense formation id (FR-DEF-01); null = default for the format. */
  ghostFormationId: string | null;
  previewing: boolean;
  /**
   * Read-only (FR-TEAM-05: another member's team play, or rights still loading). Every change to the play is a
   * no-op: apply, gestures, undo / redo; only the Select tool can be active. Not cleared by load().
   */
  readOnly: boolean;

  /** Replace the play and clear history, selection and draft. */
  load(play: Play | null, companion?: Play | null): void;
  /** Load a Freestyle pair; `active` picks which side becomes `play`. Clears history. */
  loadPair(
    offense: Play | null,
    defense: Play | null,
    active: 'offense' | 'defense',
    sources?: BoardSources,
  ): void;
  /** Replace one side with `play` and set / clear its source (one undo step). No-op when read-only or empty. */
  replaceSide(side: Side, play: Play, source: PlaySource | null): void;
  /** Set the sources without recording history (after a save). */
  setSources(sources: BoardSources): void;
  /** Swap play<->companion (not undoable). No-op without both, or during a gesture. */
  switchSide(): void;
  /** Apply a recipe to the play (one undo step, label for debugging). No-op when play is null or unchanged. */
  apply(label: string, recipe: Recipe): void;
  /** Start a drag: later applies are merged into one undo step until endGesture(). */
  beginGesture(): void;
  endGesture(): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  setTool(tool: ToolId): void;
  select(ids: ID[]): void;
  setSelectedPoint(p: SelectedPoint | null): void;
  setDraft(d: EditorDraft | null): void;
  setGhostFormation(id: string | null): void;
  setPreviewing(v: boolean): void;
  /** Turning it on drops a gesture in progress and the draft, and switches to the Select tool. */
  setReadOnly(v: boolean): void;
}

/** The slice of state tracked by undo/redo. */
interface HistorySlice {
  play: Play | null;
  companion: Play | null;
  sources: BoardSources;
}

/** React hook + vanilla API (`useEditorStore.getState()`, `.setState`, `.subscribe`, `.temporal`). */
export type EditorStore = UseBoundStore<
  Mutate<StoreApi<EditorState>, [['temporal', StoreApi<TemporalState<HistorySlice>>]]>
>;

/** Base play of the gesture in progress (null = none). Single store, so module scope is fine. */
let gestureBase: Play | null = null;

/** Drop selection / selected point that no longer exist in `play`. Returns {} when nothing is stale. */
function pruneUi(
  play: Play | null,
  selection: ID[],
  selectedPoint: SelectedPoint | null,
): Partial<Pick<EditorState, 'selection' | 'selectedPoint'>> {
  const ids = new Set(play?.players.map((s) => s.id));
  const patch: Partial<Pick<EditorState, 'selection' | 'selectedPoint'>> = {};
  const kept = selection.filter((id) => ids.has(id));
  if (kept.length !== selection.length) patch.selection = kept;
  if (selectedPoint) {
    const route = play ? getRoute(play, selectedPoint.slotId) : undefined;
    if (!route || selectedPoint.index >= route.path.length) patch.selectedPoint = null;
  }
  return patch;
}

function pruneAfterHistory(): void {
  const { play, selection, selectedPoint } = useEditorStore.getState();
  const patch = pruneUi(play, selection, selectedPoint);
  if (Object.keys(patch).length > 0) useEditorStore.setState(patch);
}

export const useEditorStore: EditorStore = create<EditorState>()(
  temporal(
    (set, get) => ({
      play: null,
      companion: null,
      sources: {},
      selection: [],
      selectedPoint: null,
      tool: 'select',
      draft: null,
      ghostFormationId: null,
      previewing: false,
      readOnly: false,

      load: (play, companion = null) => {
        const history = useEditorStore.temporal.getState();
        gestureBase = null;
        history.pause();
        set({
          play,
          companion,
          sources: {},
          selection: [],
          selectedPoint: null,
          draft: null,
          previewing: false,
        });
        history.clear();
        history.resume();
      },

      loadPair: (offense, defense, active, sources = {}) => {
        if (active === 'offense') get().load(offense, defense);
        else get().load(defense, offense);
        if (Object.keys(sources).length > 0) get().setSources(sources);
      },

      replaceSide: (side, play, source) => {
        const { play: current, sources, readOnly } = get();
        if (readOnly || !current || gestureBase) return;
        const next = { ...sources };
        if (source) next[side] = source;
        else delete next[side];
        set({
          ...(current.side === side ? { play } : { companion: play }),
          sources: next,
          selection: [],
          selectedPoint: null,
          draft: null,
          tool: 'select',
        });
      },

      setSources: (sources) => {
        const live = get().sources;
        const history = useEditorStore.temporal.getState();
        // A save is not undoable: rewrite the source of each changed side in every history entry of the same
        // lineage (same playId, or both none), so undo / redo never bring back the pre-save source.
        const rewrite = (entry: Partial<HistorySlice>): Partial<HistorySlice> => {
          const before = entry.sources ?? {};
          let next = before;
          for (const side of ['offense', 'defense'] as const) {
            if (sources[side] === live[side]) continue;
            if (before[side]?.playId !== live[side]?.playId) continue;
            next = { ...next };
            if (sources[side]) next[side] = sources[side];
            else delete next[side];
          }
          return next === before ? entry : { ...entry, sources: next };
        };
        history.pause();
        set({ sources });
        history.resume();
        useEditorStore.temporal.setState({
          pastStates: history.pastStates.map(rewrite),
          futureStates: history.futureStates.map(rewrite),
        });
      },

      switchSide: () => {
        const { play, companion } = get();
        if (gestureBase || !play || !companion) return;
        const history = useEditorStore.temporal.getState();
        history.pause();
        set({
          play: companion,
          companion: play,
          selection: [],
          selectedPoint: null,
          draft: null,
          tool: 'select',
        });
        history.resume();
      },

      apply: (_label, recipe) => {
        const { play, selection, selectedPoint, readOnly } = get();
        if (!play || readOnly) return;
        const next = recipe(play);
        if (next === play) return;
        set({ play: next, ...pruneUi(next, selection, selectedPoint) });
      },

      beginGesture: () => {
        const { play, readOnly } = get();
        if (gestureBase || !play || readOnly) return;
        gestureBase = play;
        useEditorStore.temporal.getState().pause();
      },

      endGesture: () => {
        if (!gestureBase) return;
        const base = gestureBase;
        gestureBase = null;
        const final = get().play;
        const history = useEditorStore.temporal.getState();
        if (final === base) {
          history.resume();
          return;
        }
        set({ play: base }); // still paused: not recorded
        history.resume();
        set({ play: final }); // recorded: one step from base
      },

      undo: () => {
        if (gestureBase || get().readOnly) return;
        useEditorStore.temporal.getState().undo();
        pruneAfterHistory();
      },

      redo: () => {
        if (gestureBase || get().readOnly) return;
        useEditorStore.temporal.getState().redo();
        pruneAfterHistory();
      },

      canUndo: () => useEditorStore.temporal.getState().pastStates.length > 0,
      canRedo: () => useEditorStore.temporal.getState().futureStates.length > 0,

      setTool: (tool) => {
        if (get().readOnly && tool !== 'select') return;
        set({ tool });
      },
      select: (ids) => set({ selection: ids }),
      setSelectedPoint: (p) => set({ selectedPoint: p }),
      setDraft: (d) => set({ draft: d }),
      setGhostFormation: (id) => set({ ghostFormationId: id }),
      setPreviewing: (v) => set({ previewing: v }),
      setReadOnly: (v) => {
        if (v === get().readOnly) return;
        if (!v) {
          set({ readOnly: false });
          return;
        }
        if (gestureBase) {
          // drop the gesture: back to its base, unrecorded
          const base = gestureBase;
          gestureBase = null;
          const history = useEditorStore.temporal.getState();
          set({ play: base });
          history.resume();
        }
        set({ readOnly: true, tool: 'select', draft: null });
      },
    }),
    {
      partialize: (s): HistorySlice => ({ play: s.play, companion: s.companion, sources: s.sources }),
      limit: HISTORY_LIMIT,
      equality: (a, b) => a.play === b.play && a.companion === b.companion && a.sources === b.sources,
    },
  ),
);
