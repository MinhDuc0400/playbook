/**
 * Public share viewer at `/s/<id>` (FR-SHR-02, FR-SHR-04). Anyone with the link sees the shared plays read-only,
 * or presents the shared install, without signing in. Nothing here reads or writes the local database: data comes
 * from the public API only, feature flags are fixed (Simple mode) and the engine runs with `publicSnapshot` and the
 * forced Simple sim input (D-26).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { PlayThumbnail } from '@/components/field/PlayThumbnail';
import { FixedFeaturesContext, featuresFor } from '@/config/features';
import { isTypingTarget, PlayView } from '@/features/install/PlayView';
import { NoteText } from '@/features/install/NoteText';
import { t } from '@/i18n/vi';
import { useIsDesktop } from '@/lib/useMediaQuery';
import {
  ApiHttpError,
  ApiParseError,
  OfflineError,
  createPublicShareClient,
  type PublicShareApi,
  type PublicShareData,
} from '@/sync/apiClient';
import { publicMatchups, publicSnapshot, type PublicSlide } from './publicBundle';

const PUBLIC_FEATURES = featuresFor(false);

type Failure = 'gone' | 'offline' | 'invalid' | 'failed';
type View =
  { kind: 'loading' } | { kind: 'ready'; share: PublicShareData } | { kind: 'error'; failure: Failure };

function failureOf(e: unknown): Failure {
  if (e instanceof ApiHttpError && (e.status === 404 || e.status === 410)) return 'gone';
  if (e instanceof OfflineError) return 'offline';
  if (e instanceof ApiParseError) return 'invalid';
  return 'failed';
}

/** `<meta name="robots" content="noindex">` while the page is mounted. */
function useNoIndex(): void {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

const btn =
  'min-h-10 shrink-0 rounded-md border border-slate-500 bg-slate-800 px-3 py-2 text-sm text-white hover:bg-slate-700 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-40';

/** A plain link (full page load): the app opens with its own startup, never inside this DB-free page. */
function Footer({ dark = false }: { dark?: boolean }): JSX.Element {
  return (
    <footer
      className={`shrink-0 px-4 py-2 text-center text-xs ${dark ? 'text-slate-400' : 'text-slate-500'}`}
    >
      <a href="/" className="hover:underline">
        {t.share.viewer.footer}
      </a>
    </footer>
  );
}

/** The light page around the plays grid and the messages. */
function Page({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div data-testid="share-page" className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <main className="mx-auto w-full max-w-6xl flex-1">{children}</main>
      <Footer />
    </div>
  );
}

function Message({
  testId,
  text,
  onRetry,
}: {
  testId: string;
  text: string;
  onRetry?: () => void;
}): JSX.Element {
  return (
    <div data-testid={testId} className="flex flex-col items-start gap-3 p-6">
      <p role={onRetry ? 'alert' : undefined}>{text}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-10 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          {t.share.viewer.retry}
        </button>
      )}
    </div>
  );
}

function PlaysGrid({ share }: { share: PublicShareData }): JSX.Element {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3 p-4">
      {share.plays.map((play) => (
        <li
          key={play.id}
          data-testid={`share-play-${play.id}`}
          className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3"
        >
          <PlayThumbnail
            play={play}
            field={share.field.fields[play.format]}
            className="mx-auto max-w-full !h-auto"
          />
          <h2 className="truncate text-base font-semibold">{play.name}</h2>
          {play.notes?.trim() ? (
            <div aria-label={t.share.viewer.notes} className="text-sm text-slate-700">
              <NoteText text={play.notes} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Present-mode slides in install item order (no exit: the page has nowhere to go back to). */
function Slides({ share, slides }: { share: PublicShareData; slides: PublicSlide[] }): JSX.Element {
  const snapshot = useMemo(() => publicSnapshot(share), [share]);
  const isDesktop = useIsDesktop();
  const [index, setIndex] = useState(0);
  const [showNotes, setShowNotes] = useState(isDesktop);
  const [loop, setLoop] = useState(false);
  const last = slides.length - 1;
  const cur = Math.min(index, last);
  const slide = slides[cur]!;

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      switch (e.key) {
        case 'ArrowRight':
          e.preventDefault();
          setIndex((i) => Math.min(last, i + 1));
          break;
        case 'ArrowLeft':
          e.preventDefault();
          setIndex((i) => Math.max(0, i - 1));
          break;
        case 'n':
        case 'N':
          setShowNotes((v) => !v);
          break;
        case 'l':
        case 'L':
          setLoop((v) => !v);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [last]);

  return (
    <div data-testid="share-slides" className="fixed inset-0 flex flex-col bg-slate-900 text-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 px-3 py-2">
        <p data-testid="share-title" className="mr-2 truncate font-semibold">
          {share.title}
        </p>
        <button
          type="button"
          data-testid="share-prev"
          className={btn}
          disabled={cur <= 0}
          onClick={() => setIndex(Math.max(0, cur - 1))}
        >
          {t.present.prev}
        </button>
        <span data-testid="share-index" className="min-w-[4rem] text-center">
          {t.present.position(cur + 1, slides.length)}
        </span>
        <button
          type="button"
          data-testid="share-next"
          className={btn}
          disabled={cur >= last}
          onClick={() => setIndex(Math.min(last, cur + 1))}
        >
          {t.present.next}
        </button>
        <span className="flex-1" />
        <button
          type="button"
          data-testid="share-notes-toggle"
          aria-pressed={showNotes}
          className={btn}
          onClick={() => setShowNotes((v) => !v)}
        >
          {t.present.notes}
        </button>
        <button
          type="button"
          data-testid="share-loop"
          aria-pressed={loop}
          className={btn}
          onClick={() => setLoop((v) => !v)}
        >
          {t.present.loop}
        </button>
      </div>
      <PlayView
        key={slide.item.id}
        matchup={slide.matchup}
        offense={slide.offense}
        defense={slide.defense}
        snapshot={snapshot}
        item={slide.item}
        loop={loop}
        showNotes={showNotes}
        contrast={false}
        simple
      />
      <Footer dark />
    </div>
  );
}

function Ready({ share }: { share: PublicShareData }): JSX.Element {
  const slides = useMemo(() => publicMatchups(share), [share]);
  if (share.kind === 'install' && slides.length > 0) return <Slides share={share} slides={slides} />;
  const empty = share.kind === 'install' || share.plays.length === 0;
  const count = t.share.nPlays(share.plays.length);
  return (
    <Page>
      <h1 data-testid="share-title" className="px-4 pt-4 text-xl font-semibold">
        {share.title}
      </h1>
      {empty ? (
        <Message testId="share-empty" text={t.share.viewer.empty} />
      ) : (
        <>
          {/* a multi-play share's default title is the count itself: no second copy under it */}
          {share.title.trim() === count ? null : <p className="px-4 text-sm text-slate-500">{count}</p>}
          <PlaysGrid share={share} />
        </>
      )}
    </Page>
  );
}

/** `/s/` with no id or extra segments: the same message as a revoked link, no request, no DB. */
export function ShareGonePage(): JSX.Element {
  useNoIndex();
  return (
    <Page>
      <Message testId="share-gone" text={t.share.viewer.gone} />
    </Page>
  );
}

export default function SharePage({ api: injected }: { api?: PublicShareApi } = {}): JSX.Element {
  const { id = '' } = useParams();
  const api = useMemo(() => injected ?? createPublicShareClient(), [injected]);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>({ kind: 'loading' });
  useNoIndex();

  useEffect(() => {
    let live = true;
    setView({ kind: 'loading' });
    api.publicShare(id).then(
      (share) => live && setView({ kind: 'ready', share }),
      (e: unknown) => live && setView({ kind: 'error', failure: failureOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [api, id, attempt]);

  const retry = (): void => setAttempt((n) => n + 1);
  let body: JSX.Element;
  if (view.kind === 'ready') body = <Ready share={view.share} />;
  else if (view.kind === 'loading') {
    body = (
      <Page>
        <Message testId="share-loading" text={t.share.viewer.loading} />
      </Page>
    );
  } else if (view.failure === 'gone') {
    body = (
      <Page>
        <Message testId="share-gone" text={t.share.viewer.gone} />
      </Page>
    );
  } else {
    body = (
      <Page>
        <Message testId={`share-${view.failure}`} text={t.share.viewer[view.failure]} onRetry={retry} />
      </Page>
    );
  }
  return <FixedFeaturesContext.Provider value={PUBLIC_FEATURES}>{body}</FixedFeaturesContext.Provider>;
}
