/**
 * One present-mode slide (FR-IN-04, FR-IN-05): the animated matchup, open windows, coach notes and the timeline.
 * Data comes in as props (no db hooks), so the install presenter and the public share viewer both feed it.
 */
import { useEffect, useMemo } from 'react';
import { Timeline, type TimelineMarker } from '@/components/field/Timeline';
import { eventMarkers } from '@/components/field/markers';
import { usePlayback } from '@/components/field/usePlayback';
import type { DbSnapshot, InstallItem, Matchup, Play, SimEventType } from '@/domain/types';
import { levelOf } from '@/features/matchup/buildSimInput';
import { MatchupField } from '@/features/matchup/MatchupField';
import { OpenWindows } from '@/features/matchup/OpenWindows';
import { useMatchupSim } from '@/features/matchup/useMatchupSim';
import { t } from '@/i18n/vi';
import { useIsDesktop } from '@/lib/useMediaQuery';
import { NoteText } from './NoteText';

const MARKER_TYPES: ReadonlySet<SimEventType> = new Set(['snap', 'break', 'throw', 'catch', 'sack', 'int']);

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function PlayView({
  matchup,
  offense,
  defense,
  snapshot,
  item,
  loop,
  showNotes,
  contrast,
  simple = false,
}: {
  matchup: Matchup;
  offense: Play;
  defense: Play;
  snapshot: DbSnapshot;
  item: InstallItem;
  loop: boolean;
  showNotes: boolean;
  contrast: boolean;
  /** Forced Simple sim input (D-26): average stats, seed 1, anticipation 0.5, no noise, QB auto. */
  simple?: boolean;
}): JSX.Element {
  const isDesktop = useIsDesktop();
  const { built, result, error } = useMatchupSim(
    matchup,
    offense,
    defense,
    snapshot,
    false,
    undefined,
    simple,
  );
  const duration = result && result.frames.length > 0 ? result.frames[result.frames.length - 1]!.t : 0;
  const minT = result && result.frames.length > 0 ? result.frames[0]!.t : 0;
  const playback = usePlayback({ duration, minT, autoPlay: true, loop });
  const { setLoop, toggle } = playback;
  useEffect(() => setLoop(loop), [loop, setLoop]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === ' ') {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  const markers = useMemo<TimelineMarker[]>(
    () =>
      eventMarkers(result?.events ?? [], MARKER_TYPES, [
        ...(built?.offense.players ?? []),
        ...(built?.defense.players ?? []),
      ]),
    [result, built],
  );
  const levels = useMemo(() => {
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
  }, [built, snapshot]);

  const title = matchup.name?.trim() || `${offense.name} ${t.present.versus} ${defense.name}`;
  return (
    <>
      <h1 data-testid="present-title" className="px-4 py-1 text-lg font-semibold">
        {title}
      </h1>
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          <div className="min-h-[50vh] flex-1">
            {error !== null ? (
              <p role="alert" data-testid="present-sim-error" className="p-4 text-red-300">
                {t.present.simError}: {error}
              </p>
            ) : built && result ? (
              <MatchupField
                built={built}
                result={result}
                t={playback.t}
                field={snapshot.settings.fields[offense.format]}
                ballSpot={matchup.ballSpot}
                levels={levels}
                theme={contrast ? 'contrast' : 'normal'}
              />
            ) : null}
          </div>
          {built && result && (
            <div className="shrink-0 px-3 py-2">
              <OpenWindows
                result={result}
                offense={offense}
                t={playback.t}
                tuning={snapshot.settings.tuning}
                size="large"
              />
            </div>
          )}
        </div>
        {showNotes && (
          <aside
            data-testid="present-notes"
            aria-label={t.present.notesSheet}
            className={
              isDesktop
                ? 'w-72 shrink-0 overflow-y-auto border-l border-slate-600 p-4 text-lg'
                : 'absolute inset-x-0 bottom-0 z-30 max-h-[45%] overflow-y-auto rounded-t-xl border-t border-slate-500 bg-slate-800/95 p-4 text-base shadow-2xl'
            }
          >
            {item.coachNote?.trim() ? (
              <NoteText text={item.coachNote} />
            ) : (
              <p className="text-slate-400">{t.present.noNotes}</p>
            )}
          </aside>
        )}
      </div>
      <div className="bg-white px-3 py-1 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
        <Timeline
          playback={playback}
          duration={duration}
          minT={minT}
          markers={markers}
          compact
          gutter="large"
        />
      </div>
    </>
  );
}
