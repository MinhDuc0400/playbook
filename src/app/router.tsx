/** Routes (SRS §12.1). Lead-owned wiring. Every screen sits in its own ErrorBoundary (NFR-REL-04). */
import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, useLocation } from 'react-router-dom';
import { INSTALL_ENABLED, useFeatureState, type Features } from '@/config/features';
import { t } from '@/i18n/vi';
import { ErrorBoundary } from './ErrorBoundary';
import { Layout } from './Layout';

const PlaybookPage = lazy(() => import('@/features/playbook/PlaybookPage'));
const EditorPage = lazy(() => import('@/features/editor/EditorPage'));
const FreestylePage = lazy(() => import('@/features/freestyle/FreestylePage'));
const InstallListPage = lazy(() => import('@/features/install/InstallListPage'));
const InstallDetailPage = lazy(() => import('@/features/install/InstallDetailPage'));
const PresentPage = lazy(() => import('@/features/install/PresentPage'));
const RosterPage = lazy(() => import('@/features/roster/RosterPage'));
const SuggestPage = lazy(() => import('@/features/suggest/SuggestPage'));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'));
const WristbandPage = lazy(() => import('@/features/wristband/WristbandPage'));
const TeamPage = lazy(() => import('@/features/team/TeamPage'));
const JoinPage = lazy(() => import('@/features/team/JoinPage'));
const SharePage = lazy(() => import('@/features/share/SharePage'));
const ShareGonePage = lazy(() =>
  import('@/features/share/SharePage').then((m) => ({ default: m.ShareGonePage })),
);

function Screen({ children }: { children: ReactNode }): JSX.Element {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<div className="p-6">{t.common.loading}</div>}>{children}</Suspense>
    </ErrorBoundary>
  );
}

/** Simple mode hides some routes: redirect home once settings are known (D-26). */
export function FeatureGuard({ flag, children }: { flag: keyof Features; children: ReactNode }): JSX.Element {
  const { loading, features } = useFeatureState();
  if (loading) return <div className="p-6">{t.common.loading}</div>;
  if (!features[flag]) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Install screens, or a redirect home while Install is hidden (D-81). */
function InstallScreen({ children }: { children: ReactNode }): JSX.Element {
  if (!INSTALL_ENABLED) return <Navigate to="/" replace />;
  return <Screen>{children}</Screen>;
}

const PUBLIC_SHARE_PREFIX = '/s/';

export const routes = [
  {
    path: '/',
    element: <Layout />,
    children: [
      {
        index: true,
        element: (
          <Screen>
            <PlaybookPage />
          </Screen>
        ),
      },
      {
        path: 'play/new',
        element: (
          <Screen>
            <EditorPage />
          </Screen>
        ),
      },
      {
        path: 'play/:id',
        element: (
          <Screen>
            <EditorPage />
          </Screen>
        ),
      },
      {
        path: 'freestyle',
        element: (
          <Screen>
            <FreestylePage />
          </Screen>
        ),
      },
      { path: 'matchup/*', element: <Navigate to="/freestyle" replace /> },
      {
        path: 'install',
        element: (
          <InstallScreen>
            <InstallListPage />
          </InstallScreen>
        ),
      },
      {
        path: 'wristband',
        element: (
          <Screen>
            <WristbandPage />
          </Screen>
        ),
      },
      {
        path: 'install/:id',
        element: (
          <InstallScreen>
            <InstallDetailPage />
          </InstallScreen>
        ),
      },
      {
        path: 'roster',
        element: (
          <FeatureGuard flag="showRoster">
            <Screen>
              <RosterPage />
            </Screen>
          </FeatureGuard>
        ),
      },
      {
        path: 'suggest',
        element: (
          <FeatureGuard flag="showSuggest">
            <Screen>
              <SuggestPage />
            </Screen>
          </FeatureGuard>
        ),
      },
      {
        path: 'settings',
        element: (
          <Screen>
            <SettingsPage />
          </Screen>
        ),
      },
      {
        path: 'team/:id',
        element: (
          <Screen>
            <TeamPage />
          </Screen>
        ),
      },
      {
        path: 'join/:token',
        element: (
          <Screen>
            <JoinPage />
          </Screen>
        ),
      },
    ],
  },
  // Present mode is fullscreen, outside the app frame.
  {
    path: '/install/:id/present',
    element: (
      <InstallScreen>
        <PresentPage />
      </InstallScreen>
    ),
  },
  // Public share viewer (FR-SHR-02): outside Layout, which touches the session, spaces and the local DB.
  {
    path: `${PUBLIC_SHARE_PREFIX}:id`,
    element: (
      <Screen>
        <SharePage />
      </Screen>
    ),
  },
  // `/s/` with no id, or extra segments: the gone message instead of the router's default error page.
  {
    path: `${PUBLIC_SHARE_PREFIX}*`,
    element: (
      <Screen>
        <ShareGonePage />
      </Screen>
    ),
  },
];

/** True for `/s/<id>`: the app then skips its startup (no local DB, sync, session or service worker). */
export function isPublicSharePath(pathname: string): boolean {
  return pathname.startsWith(PUBLIC_SHARE_PREFIX);
}

export function createAppRouter() {
  return createBrowserRouter(routes);
}
