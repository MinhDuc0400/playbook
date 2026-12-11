/**
 * Editor screen (SRS §12.1): `/play/new` (new-play dialog) and `/play/:id` (load, edit, auto-save).
 * FR-ED-01, FR-ED-04, FR-ED-05, FR-ED-06, FR-ED-07, FR-DAT-04.
 * FR-TEAM-04: another member's team play opens read-only (store flag, auto-save off, banner); while the rights
 * are loading the page stays on "loading" and the store refuses edits.
 * FR-TEAM-05 / FR-TEAM-06: "Đưa vào đội" in the top bar for a personal play; "Nhân bản về của tôi" in the read-only
 * banner, or in the top bar when the team play is writable.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { usePlay, useSettings } from '@/db/hooks';
import { useCanWrite } from '@/db/permissions';
import { playsRepo } from '@/db/repos/plays';
import { DEFAULT_BALL_SPOT } from '@/domain/field';
import type { RecordMeta } from '@/domain/spaces';
import type { FieldConfig, Play, Settings } from '@/domain/types';
import { t } from '@/i18n/vi';
import { useAutoSave } from '@/lib/useAutoSave';
import { useIsDesktop } from '@/lib/useMediaQuery';
import { PanelTabs } from '@/components/ui/PanelTabs';
import type { MembersApi } from '@/features/team/memberName';
import { CopyOutButton } from '@/features/team/CopyOutButton';
import { CopyToTeamButton } from '@/features/team/CopyToTeamDialog';
import { CopySpacesProvider } from '@/features/team/copySpaces';
import { createApiClient } from '@/sync/apiClient';
import { useEditorStore } from '@/store/editorStore';
import { DefensePanel } from './defense/DefensePanel';
import { EditorCanvas } from './EditorCanvas';
import { MetaPanel } from './MetaPanel';
import { NewPlayDialog } from './NewPlayDialog';
import { OffensePanel } from './offense/OffensePanel';
import { PreviewOverlay } from './offense/PreviewOverlay';
import { ReadOnlyBanner } from './ReadOnlyBanner';
import { Toolbar } from './Toolbar';
import { TopBar } from './TopBar';
import { useEditorShortcuts } from './useEditorShortcuts';
import { usePlayWarnings, WarningsPanel } from './WarningsPanel';

const frame = 'h-[calc(100vh-3.5rem)] min-h-[480px]';

function NewPlayEntry(): JSX.Element {
  const navigate = useNavigate();
  const settings = useSettings();
  if (!settings) return <div className="p-6">{t.editor.loading}</div>;
  return <NewPlayDialog open defaultFormat={settings.defaultFormat} onClose={() => navigate('/')} />;
}

function PlayEditor({ id, api }: { id: string; api: MembersApi }): JSX.Element {
  const play = usePlay(id);
  const settings = useSettings();
  const canWrite = useCanWrite(play);
  const editable = canWrite === true;
  const storePlay = useEditorStore((s) => s.play);
  const previewing = useEditorStore((s) => s.previewing);
  const setPreviewing = useEditorStore((s) => s.setPreviewing);

  // Read-only until the rights are known (FR-TEAM-04). Layout effect: set before the first paint of the layout.
  useLayoutEffect(() => {
    useEditorStore.getState().setReadOnly(!editable);
  }, [editable]);
  useLayoutEffect(() => () => useEditorStore.getState().setReadOnly(false), []);

  // Load into the store once per id: later live-query updates come from our own auto-save.
  const loadedFor = useRef<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  useEffect(() => {
    if (play && play.id === id && loadedFor.current !== id) {
      loadedFor.current = id;
      useEditorStore.getState().load(play);
      setLoadedId(id);
    }
  }, [play, id]);

  // A play left in the store by an earlier visit must not be shown or saved before this load.
  const inStore = loadedId === id && storePlay?.id === id;
  // Arm auto-save one render after the load so the loaded play is the saved baseline (not re-saved).
  const [armedFor, setArmedFor] = useState<string | null>(null);
  useEffect(() => {
    if (inStore) setArmedFor(id);
  }, [inStore, id]);

  const autosave = useAutoSave(
    storePlay,
    async (p) => {
      if (p) await playsRepo.put({ ...p, updatedAt: Date.now() });
    },
    { enabled: inStore && armedFor === id && editable },
  );

  const fieldForShortcuts = settings && storePlay ? settings.fields[storePlay.format] : undefined;
  useEditorShortcuts(fieldForShortcuts?.playersPerSide ?? 0);

  if (play === null) {
    return (
      <div className="flex flex-col items-start gap-3 p-6" data-testid="editor-not-found">
        <p>{t.editor.notFound}</p>
        <Link to="/" className="text-blue-700 underline dark:text-blue-300">
          {t.editor.backToPlaybook}
        </Link>
      </div>
    );
  }
  if (!inStore || !storePlay || !settings || canWrite === undefined) {
    return <div className="p-6">{t.editor.loading}</div>;
  }

  const meta = play as (Play & Partial<RecordMeta>) | undefined;
  const root = { kind: 'play', id } as const;
  const banner =
    canWrite === false ? (
      <ReadOnlyBanner
        api={api}
        spaceId={meta?.spaceId}
        createdBy={meta?.createdBy}
        action={<CopyOutButton root={root} showWhileLoading />}
      />
    ) : null;
  const actions = (
    <>
      <CopyToTeamButton root={root} before={autosave.flush} />
      {canWrite ? <CopyOutButton root={root} before={autosave.flush} /> : null}
    </>
  );

  return (
    <EditorLayout
      banner={banner}
      actions={actions}
      autosave={autosave}
      field={settings.fields[storePlay.format]}
      isOffense={storePlay.side === 'offense'}
      snap={settings.ui.snap}
      showGrid={settings.ui.showGrid}
      tuning={settings.tuning}
      previewing={previewing}
      onClosePreview={() => setPreviewing(false)}
    />
  );
}

interface EditorLayoutProps {
  /** Read-only banner (FR-TEAM-04), or null. */
  banner: React.ReactNode;
  /** Copy actions for the top bar (FR-TEAM-05, FR-TEAM-06). */
  actions: React.ReactNode;
  autosave: ReturnType<typeof useAutoSave>;
  field: FieldConfig;
  isOffense: boolean;
  snap: boolean;
  showGrid: boolean;
  tuning: Settings['tuning'];
  previewing: boolean;
  onClosePreview: () => void;
}

/** Panels under a read-only play: every control inside is disabled (FR-TEAM-04). */
function Locked({ children }: { children: React.ReactNode }): JSX.Element {
  const readOnly = useEditorStore((s) => s.readOnly);
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      {children}
    </fieldset>
  );
}

function EditorLayout(props: EditorLayoutProps): JSX.Element {
  const { autosave, field, isOffense, previewing } = props;
  const isDesktop = useIsDesktop();
  const warnings = usePlayWarnings(field, DEFAULT_BALL_SPOT);

  const fieldNode =
    previewing && isOffense ? (
      <PreviewOverlay
        field={field}
        ballSpot={DEFAULT_BALL_SPOT}
        tuning={props.tuning}
        onClose={props.onClosePreview}
      />
    ) : (
      <EditorCanvas field={field} ballSpot={DEFAULT_BALL_SPOT} snap={props.snap} showGrid={props.showGrid} />
    );

  if (!isDesktop) {
    // Phones/tablets (D-25): one column, field first, panels in a tab strip below.
    return (
      <div data-testid="editor-page" className="flex min-h-[calc(100dvh-3.5rem)] min-w-0 flex-col">
        {props.banner}
        <TopBar autosave={autosave} actions={props.actions} />
        <Toolbar />
        <div
          data-testid="editor-field"
          className="h-[max(50dvh,320px)] min-w-0 shrink-0 overflow-hidden border-y border-slate-200 dark:border-slate-700"
        >
          {fieldNode}
        </div>
        <PanelTabs
          className="min-w-0"
          tabs={[
            {
              id: 'play',
              label: t.editor.panels.play,
              content: (
                <Locked>
                  <MetaPanel />
                </Locked>
              ),
            },
            {
              id: 'players',
              label: t.editor.panels.players,
              content: <Locked>{isOffense ? <OffensePanel /> : <DefensePanel />}</Locked>,
            },
            {
              id: 'warnings',
              label: `${t.editor.panels.warnings}${warnings.length > 0 ? ` (${warnings.length})` : ''}`,
              content: <WarningsPanel field={field} ballSpot={DEFAULT_BALL_SPOT} warnings={warnings} />,
            },
          ]}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="editor-page"
      className={`grid ${frame} grid-cols-[auto_minmax(0,1fr)_20rem] grid-rows-[auto_minmax(0,1fr)_auto]`}
    >
      <div className="col-span-3">
        {props.banner}
        <TopBar autosave={autosave} actions={props.actions} />
      </div>
      <aside className="border-r border-slate-200 dark:border-slate-700">
        <Toolbar />
      </aside>
      <div className="min-w-0 overflow-hidden">{fieldNode}</div>
      <aside className="overflow-y-auto border-l border-slate-200 dark:border-slate-700">
        <Locked>
          <MetaPanel />
          {isOffense ? <OffensePanel /> : <DefensePanel />}
        </Locked>
      </aside>
      <div className="col-span-3">
        <WarningsPanel field={field} ballSpot={DEFAULT_BALL_SPOT} warnings={warnings} />
      </div>
    </div>
  );
}

/** `api` serves the members list for the read-only banner (tests inject a fake). */
export default function EditorPage({ api: injected }: { api?: MembersApi } = {}): JSX.Element {
  const { id } = useParams();
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  if (id === undefined) return <NewPlayEntry />;
  // one spaces query for the copy actions in the top bar and the banner
  return (
    <CopySpacesProvider>
      <PlayEditor key={id} id={id} api={api} />
    </CopySpacesProvider>
  );
}
