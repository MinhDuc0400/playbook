/**
 * Matchup screen (SRS §12.1): `/matchup/new` (create dialog) and `/matchup/:id` (simulate, tweak,
 * play back, save). FR-MU-01..04, FR-MU-08, FR-DAT-03, FR-DAT-04.
 * FR-TEAM-05: another member's team matchup is read-only (playback, QB mode and overlays work; auto-save is off
 * and every control that changes the matchup is disabled). While the rights load the page shows "loading".
 * FR-TEAM-04: "Nhân bản về của tôi" in the header on any team matchup.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ExportPngButton } from '@/components/ExportPngButton';
import { PanelTabs, Select } from '@/components/ui';
import { Timeline, type TimelineMarker } from '@/components/field/Timeline';
import { eventMarkers } from '@/components/field/markers';
import { usePlayback } from '@/components/field/usePlayback';
import { useFeatures } from '@/config/features';
import { useDbSnapshot, useMatchupBundle } from '@/db/hooks';
import { useCanWrite } from '@/db/permissions';
import { AddToInstallButton } from '@/features/install/AddToInstallButton';
import { CopyOutButton } from '@/features/team/CopyOutButton';
import { matchupsRepo } from '@/db/repos/matchups';
import type { DbSnapshot, Matchup, Play, SimEventType } from '@/domain/types';
import { t } from '@/i18n/vi';
import { useAutoSave } from '@/lib/useAutoSave';
import { useIsDesktop } from '@/lib/useMediaQuery';
import { useMatchupStore, type OverlayKey } from '@/store/matchupStore';
import { hasCustomTuning, levelOf } from '@/features/sim/buildSimInput';
import { ControlsPanel } from './ControlsPanel';
import { MatchupField } from '@/features/sim/MatchupField';
import { NewMatchupDialog } from './NewMatchupDialog';
import { PlayerPanel } from './PlayerPanel';
import { OpenWindows } from '@/features/sim/OpenWindows';
import { ReadTimeline } from './ReadTimeline';
import { bestThrowTime } from '@/features/sim/bestThrow';
import { QbModePanel } from '@/features/sim/QbModePanel';
import { RandomDefense } from './RandomDefense';
import { ResultPanel } from './ResultPanel';
import { RunManyPanel } from './RunManyPanel';
import { useMatchupShortcuts } from '@/features/sim/useMatchupShortcuts';
import { useMatchupSim } from '@/features/sim/useMatchupSim';
import { buildQbKeyMap, qbFeedback, useQbKeys, useQbModeState } from '@/features/sim/useQbMode';

const MARKER_TYPES: ReadonlySet<SimEventType> = new Set([
  'snap',
  'break',
  'ruleFired',
  'throw',
  'catch',
  'sack',
  'int',
  'deflect',
  'incomplete',
]);
const OVERLAY_KEYS: OverlayKey[] = [
  'plannedRoutes',
  'trails',
  'zones',
  'manLines',
  'ballPath',
  'separation',
  'qbEyes',
  'perception',
];
const NO_LEVELS: Record<string, ReturnType<typeof levelOf>> = {};
const frame = 'h-[calc(100vh-3.5rem)] min-h-[480px]';

function NewMatchupEntry(): JSX.Element {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (
    <NewMatchupDialog
      open
      initialOffenseId={params.get('offense') ?? ''}
      initialDefenseId={params.get('defense') ?? ''}
      onClose={() => navigate('/')}
    />
  );
}

/** Controls that change the matchup: all disabled when it is read-only (FR-TEAM-05). */
function Locked({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }): JSX.Element {
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      {children}
    </fieldset>
  );
}

function Notice({ testId, children }: { testId: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col items-start gap-3 p-6" data-testid={testId}>
      {children}
      <Link to="/" className="text-blue-700 underline dark:text-blue-300">
        {t.matchup.back}
      </Link>
    </div>
  );
}

function MatchupEditor({
  initial,
  offense,
  defense,
  snapshot,
  readOnly,
}: {
  initial: Matchup;
  offense: Play;
  defense: Play;
  snapshot: DbSnapshot;
  /** Another member's team matchup (FR-TEAM-05): never saved, edit controls disabled. */
  readOnly: boolean;
}): JSX.Element {
  // Working copy: initialised once per id (the editor is keyed by id); our own saves do not reset it.
  const [working, setWorking] = useState<Matchup>(initial);
  const [hidden, setHidden] = useState(false);
  const isDesktop = useIsDesktop();
  const [overlayOpen, setOverlayOpen] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const autosave = useAutoSave(working, (m) => matchupsRepo.put({ ...m, updatedAt: Date.now() }), {
    enabled: !readOnly,
  });
  // Random pick (FR-RD-01): flush right after the commit (effects run after useAutoSave's own) so the
  // persisted defensePlayId is never stale.
  const [pickedAt, setPickedAt] = useState(0);
  const flush = autosave.flush;
  useEffect(() => {
    if (pickedAt > 0) void flush();
  }, [pickedAt, flush]);

  const overlays = useMatchupStore((s) => s.overlays);
  const toggleOverlay = useMatchupStore((s) => s.toggleOverlay);
  const debugDefenderId = useMatchupStore((s) => s.debugDefenderId);
  const setDebugDefender = useMatchupStore((s) => s.setDebugDefender);
  const features = useFeatures();
  const qb = useQbModeState();
  const { built, result, error } = useMatchupSim(
    working,
    offense,
    defense,
    snapshot,
    features.showReadModel && overlays.perception,
    qb.override,
    !features.advanced,
  );
  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of built?.offense.players ?? []) out[p.id] = p.label;
    return out;
  }, [built]);
  const duration = result && result.frames.length > 0 ? result.frames[result.frames.length - 1]!.t : 0;
  const minT = result && result.frames.length > 0 ? result.frames[0]!.t : 0;
  const playback = usePlayback({ duration, minT });
  const ended = duration > 0 && !playback.playing && playback.t >= duration;

  // "QB tự ném" (D-23): keys / token clicks throw at the playhead; the re-run keeps t and playback.
  const keyMap = useMemo(() => buildQbKeyMap(result, built?.offense.players ?? []), [result, built]);
  const qbThrown = qb.manualThrow !== null;
  const { throwTo } = qb;
  const playbackT = playback.t;
  const pickReceiver = useCallback((id: string) => throwTo(id, playbackT), [throwTo, playbackT]);
  useQbKeys(qb.enabled, keyMap, pickReceiver);
  const { seek, play } = playback;
  const minTRef = useRef(minT);
  useEffect(() => {
    minTRef.current = minT;
  });
  const restart = useCallback(() => {
    seek(minTRef.current);
    play();
  }, [seek, play]);
  const feedback = useMemo(
    () => (result && qb.manualThrow ? qbFeedback(result, keyMap, qb.manualThrow) : null),
    [result, qb.manualThrow, keyMap],
  );
  const [bestTime, setBestTime] = useState<{ t: number; separation: number } | null>(null);
  const [bestNone, setBestNone] = useState(false);
  const builtInput = built?.input;
  const pickBest = useCallback(
    (id: string) => {
      if (!result || !builtInput) return;
      const b = bestThrowTime({ result, input: builtInput, targetId: id });
      if (!b) {
        setBestNone(true);
        return;
      }
      setBestNone(false);
      setBestTime(b);
      throwTo(id, b.t);
      restart();
    },
    [result, builtInput, throwTo, restart],
  );
  const hideReadInfo = qb.enabled && !qbThrown;
  const runManyInput = useMemo(() => {
    if (!built) return null;
    if (!qb.enabled) return built.input;
    const { qbControl: _c, manualThrow: _m, ...rest } = built.input;
    return rest;
  }, [built, qb.enabled]);

  const markers = useMemo<TimelineMarker[]>(
    () =>
      eventMarkers(result?.events ?? [], MARKER_TYPES, [
        ...(built?.offense.players ?? []),
        ...(built?.defense.players ?? []),
      ]),
    [result, built],
  );
  const markTimes = useMemo(() => markers.map((m) => m.t), [markers]);
  useMatchupShortcuts(playback, markTimes);

  const levels = useMemo(() => {
    if (!features.showStats) return NO_LEVELS;
    const out: Record<string, ReturnType<typeof levelOf>> = {};
    if (!built) return out;
    for (const p of built.offense.players) {
      const st = built.input.offenseStats[p.id];
      if (st) out[p.id] = levelOf(st, snapshot);
    }
    for (const p of built.defense.players) {
      const st = built.input.defenseStats[p.id];
      if (st) out[p.id] = levelOf(st, snapshot);
    }
    return out;
  }, [built, snapshot, features.showStats]);

  const field = snapshot.settings.fields[offense.format];

  const overlayItems = (
    <>
      {OVERLAY_KEYS.filter((k) => features.showReadModel || (k !== 'qbEyes' && k !== 'perception')).map(
        (k) => (
          <label key={k} className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              data-testid={`overlay-toggle-${k}`}
              checked={overlays[k]}
              onChange={() => toggleOverlay(k)}
            />
            {t.matchupField.overlays[k]}
          </label>
        ),
      )}
      {features.showReadModel && overlays.perception && built && (
        <Select
          label={t.matchupField.debugDefender}
          data-testid="debug-defender"
          value={debugDefenderId ?? ''}
          onChange={(e) => setDebugDefender(e.target.value === '' ? null : e.target.value)}
        >
          <option value="">{t.matchupField.debugDefenderNone}</option>
          {built.defense.players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
      )}
    </>
  );
  const qbToggle = (
    <label
      title={t.matchup.qb.toggleHelp}
      className="flex min-h-10 shrink-0 items-center gap-1 rounded border bg-white px-2 py-1 text-sm shadow dark:bg-slate-800 lg:min-h-0"
    >
      <input
        type="checkbox"
        data-testid="qb-mode-toggle"
        checked={qb.enabled}
        onChange={(e) => {
          e.currentTarget.blur(); // keep Space / keys for playback and the QB keys
          if (e.target.checked) {
            qb.enable();
            restart();
          } else {
            setBestTime(null);
            setBestNone(false);
            qb.disable();
          }
        }}
      />
      {t.matchup.qb.toggle}
    </label>
  );
  const fieldBody =
    error !== null ? (
      <p role="alert" data-testid="matchup-sim-error" className="p-4 text-red-700 dark:text-red-300">
        {t.matchup.simError}: {error}
      </p>
    ) : built && result ? (
      <div ref={fieldRef} className="h-full w-full">
        <MatchupField
          built={built}
          result={result}
          t={playback.t}
          field={field}
          ballSpot={working.ballSpot}
          levels={levels}
          hideDefenseOverlays={hidden}
          hideReadInfo={hideReadInfo}
          qbKeys={qb.enabled ? keyMap : undefined}
          onQbPick={qb.enabled ? pickReceiver : undefined}
        />
      </div>
    ) : null;
  const qbPanel = qb.enabled ? (
    <QbModePanel
      keyMap={keyMap}
      feedback={feedback}
      bestTime={bestTime}
      bestNone={bestNone}
      onPickBest={pickBest}
      onRetry={() => {
        setBestTime(null);
        setBestNone(false);
        qb.retry();
        restart();
      }}
      onExit={() => {
        setBestTime(null);
        setBestNone(false);
        qb.disable();
      }}
    />
  ) : null;
  const randomDefense = features.showMatchupTuning ? (
    <Locked readOnly={readOnly}>
      <RandomDefense
        offense={offense}
        defense={defense}
        hidden={hidden}
        ended={ended}
        onPick={(id) => {
          setWorking((m) => ({ ...m, defensePlayId: id }));
          // Flush on the next commit so the bundle reloads with the new defense before the reveal.
          setPickedAt((n) => n + 1);
        }}
        onHiddenChange={setHidden}
      />
    </Locked>
  ) : null;
  const editLinks = (
    <div className="flex gap-3 text-sm">
      <Link
        data-testid="edit-offense"
        to={`/play/${offense.id}`}
        className="text-blue-700 underline dark:text-blue-300"
      >
        {t.matchup.edit.offense}
      </Link>
      {hidden ? (
        <span data-testid="defense-name-hidden">{t.randomDef.hiddenName}</span>
      ) : (
        <Link
          data-testid="edit-defense"
          to={`/play/${defense.id}`}
          className="text-blue-700 underline dark:text-blue-300"
        >
          {t.matchup.edit.defense}
        </Link>
      )}
    </div>
  );
  const customNote =
    !features.advanced && hasCustomTuning(working) ? (
      <p
        data-testid="simple-custom-note"
        className="rounded border border-amber-500 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"
      >
        {t.matchup.simpleCustomNote}
      </p>
    ) : null;
  const resultPanel =
    features.showSimulationStats && built && result && !hideReadInfo ? (
      <ResultPanel result={result} offense={built.offense} t={playback.t} tuning={built.input.tuning} />
    ) : null;
  const notesField = (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {t.matchup.notes}
      <textarea
        data-testid="matchup-notes"
        rows={4}
        disabled={readOnly}
        value={working.notes ?? ''}
        onChange={(e) => setWorking((m) => ({ ...m, notes: e.target.value }))}
        className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
      />
    </label>
  );
  // FR-TEAM-04: on any team matchup (read-only or not); renders nothing outside a team
  const copyOut = (
    <CopyOutButton
      root={{ kind: 'matchup', id: working.id }}
      data-testid="matchup-copy-out"
      before={autosave.flush}
    />
  );
  const readOnlyNote = readOnly ? (
    <p
      role="status"
      data-testid="matchup-readonly"
      className="border-b border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100"
    >
      {t.matchup.readOnly}
    </p>
  ) : null;
  const timelines = (
    <>
      <Timeline playback={playback} duration={duration} minT={minT} markers={markers} gutter="normal" />
      {built && result && (
        <OpenWindows result={result} offense={built.offense} t={playback.t} tuning={built.input.tuning} />
      )}
      {customNote}
      {features.showReadModel && built && result && (
        <ReadTimeline
          result={result}
          offense={built.offense}
          t={playback.t}
          tuning={built.input.tuning}
          hideScores={hideReadInfo}
        />
      )}
    </>
  );

  if (!isDesktop) {
    return (
      <div data-testid="matchup-page" data-layout="mobile" className="flex min-w-0 flex-col">
        {readOnlyNote}
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
          <Link
            to="/"
            className="inline-flex min-h-10 items-center text-blue-700 underline dark:text-blue-300"
          >
            {t.matchup.back}
          </Link>
          <input
            data-testid="matchup-name"
            aria-label={t.matchup.name}
            disabled={readOnly}
            value={working.name ?? ''}
            onChange={(e) => setWorking((m) => ({ ...m, name: e.target.value }))}
            className="min-h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          />
          {readOnly ? null : (
            <span
              data-testid="matchup-save-status"
              className="shrink-0 text-xs text-slate-600 dark:text-slate-300"
            >
              {t.common.saveStatus[autosave.status]}
            </span>
          )}
          {copyOut}
        </div>
        <div
          data-testid="matchup-field-area"
          className="relative h-[max(50dvh,300px)] min-w-0 overflow-hidden"
        >
          {fieldBody}
          <div className="pointer-events-none absolute left-1 right-1 top-1 z-20 flex items-start gap-1 overflow-x-auto [&>*]:pointer-events-auto">
            {qbToggle}
            <ExportPngButton getNode={() => fieldRef.current} fileName={`${working.name || 'matchup'}.png`} />
            <button
              type="button"
              data-testid="overlay-menu"
              aria-expanded={overlayOpen}
              title={t.matchup.overlayMenuHelp}
              onClick={() => setOverlayOpen((v) => !v)}
              className="min-h-10 shrink-0 rounded border bg-white px-2 py-1 text-sm shadow dark:bg-slate-800"
            >
              {t.matchup.overlayMenu}
            </button>
          </div>
          {overlayOpen && (
            <div
              data-testid="overlay-sheet"
              className="absolute right-1 top-12 z-30 flex max-h-[calc(100%-3.5rem)] max-w-[calc(100%-0.5rem)] flex-col gap-1 overflow-y-auto rounded border bg-white p-2 text-sm shadow dark:bg-slate-800"
            >
              {overlayItems}
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1 px-2 py-2">{timelines}</div>
        {qbPanel && <div className="px-2 pb-2">{qbPanel}</div>}
        <PanelTabs
          mode="tabs"
          tabs={[
            ...(features.showSimulationStats
              ? [
                  {
                    id: 'result',
                    label: t.matchup.tabs.result,
                    content: <div className="p-2">{resultPanel}</div>,
                  },
                ]
              : []),
            {
              id: 'params',
              label: t.matchup.tabs.params,
              content: (
                <div className="flex flex-col gap-3 p-2">
                  {randomDefense}
                  <Locked readOnly={readOnly}>
                    <ControlsPanel matchup={working} format={offense.format} onChange={setWorking} />
                  </Locked>
                  {editLinks}
                </div>
              ),
            },
            ...(features.showStats
              ? [
                  {
                    id: 'players',
                    label: t.matchup.tabs.players,
                    content: (
                      <div className="p-2">
                        {built && (
                          <Locked readOnly={readOnly}>
                            <PlayerPanel
                              matchup={working}
                              built={built}
                              snapshot={snapshot}
                              onChange={setWorking}
                            />
                          </Locked>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
            ...(features.showSimulationStats
              ? [
                  {
                    id: 'runMany',
                    label: t.matchup.tabs.runMany,
                    content: (
                      <div className="p-2">
                        {runManyInput && <RunManyPanel input={runManyInput} labels={labels} />}
                      </div>
                    ),
                  },
                ]
              : []),
            {
              id: 'notes',
              label: t.matchup.tabs.notes,
              content: (
                <div className="flex flex-col items-start gap-3 p-2">
                  {notesField}
                  <AddToInstallButton matchupId={working.id} />
                </div>
              ),
            },
          ]}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="matchup-page"
      className={`grid ${frame} grid-cols-[minmax(0,1fr)_22rem] grid-rows-[auto_minmax(0,1fr)_auto]`}
    >
      {readOnlyNote ? <div className="col-span-2">{readOnlyNote}</div> : null}
      <div className="col-span-2 flex flex-wrap items-end gap-3 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
        <Link to="/" className="text-blue-700 underline dark:text-blue-300">
          {t.matchup.back}
        </Link>
        <div className="min-w-[12rem] flex-1">
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t.matchup.name}
            <input
              data-testid="matchup-name"
              disabled={readOnly}
              value={working.name ?? ''}
              onChange={(e) => setWorking((m) => ({ ...m, name: e.target.value }))}
              className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            />
          </label>
        </div>
        {readOnly ? null : (
          <span data-testid="matchup-save-status" className="text-sm text-slate-600 dark:text-slate-300">
            {t.common.saveStatus[autosave.status]}
          </span>
        )}
        <AddToInstallButton matchupId={working.id} />
        {copyOut}
      </div>

      <div className="relative min-w-0 overflow-hidden">
        {fieldBody}
        <div className="pointer-events-none absolute bottom-2 right-2 top-2 z-20 flex items-start gap-2 [&>*]:pointer-events-auto">
          {qbToggle}
          <ExportPngButton getNode={() => fieldRef.current} fileName={`${working.name || 'matchup'}.png`} />
          <details className="max-h-full overflow-y-auto rounded border bg-white p-2 text-sm shadow dark:bg-slate-800">
            <summary data-testid="overlay-menu" title={t.matchup.overlayMenuHelp} className="cursor-pointer">
              {t.matchup.overlayMenu}
            </summary>
            <div className="mt-2 flex flex-col gap-1">{overlayItems}</div>
          </details>
        </div>
      </div>

      <aside className="row-span-2 flex flex-col gap-3 overflow-y-auto border-l border-slate-200 p-3 dark:border-slate-700">
        {qbPanel}
        {randomDefense}
        <Locked readOnly={readOnly}>
          <ControlsPanel matchup={working} format={offense.format} onChange={setWorking} />
        </Locked>
        {features.showStats && built && (
          <Locked readOnly={readOnly}>
            <PlayerPanel matchup={working} built={built} snapshot={snapshot} onChange={setWorking} />
          </Locked>
        )}
        {editLinks}
        {features.showSimulationStats && runManyInput && (
          <RunManyPanel input={runManyInput} labels={labels} />
        )}
        {resultPanel}
        {notesField}
      </aside>

      <div className="flex flex-col gap-1 px-3 py-2">{timelines}</div>
    </div>
  );
}

function MatchupLoader({ id }: { id: string }): JSX.Element {
  const bundle = useMatchupBundle(id);
  const snapshot = useDbSnapshot();
  const canWrite = useCanWrite(bundle?.status === 'ok' ? bundle.matchup : null);
  if (bundle === undefined || snapshot === undefined) return <div className="p-6">{t.matchup.loading}</div>;
  if (bundle.status === 'missing-matchup') {
    return (
      <Notice testId="matchup-not-found">
        <p>{t.matchup.notFound}</p>
      </Notice>
    );
  }
  if (bundle.status === 'missing-play') {
    const both = bundle.missing.length > 1;
    const msg = both ? t.matchup.missingPlay.both : t.matchup.missingPlay[bundle.missing[0] ?? 'offense'];
    return (
      <Notice testId="matchup-missing-play">
        <p>{msg}</p>
      </Notice>
    );
  }
  if (canWrite === undefined) return <div className="p-6">{t.matchup.loading}</div>;
  return (
    <MatchupEditor
      key={id}
      readOnly={!canWrite}
      initial={bundle.matchup}
      offense={bundle.offense}
      defense={bundle.defense}
      snapshot={snapshot}
    />
  );
}

export default function MatchupPage(): JSX.Element {
  const { id } = useParams();
  if (id === undefined) return <NewMatchupEntry />;
  return <MatchupLoader key={id} id={id} />;
}
