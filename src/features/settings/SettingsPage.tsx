/**
 * Settings screen (SRS §12.1). Sections render in order; Phase 5 appends field/tuning/preset/benchmark.
 * FR-TEAM-06: in a team the space sections (field, presets, tuning) are owner-only; a member sees them disabled
 * with a short note (also while the role is loading). Device preferences stay editable.
 * FR-SHR-01: signed in, "Link chia sẻ của tôi" lists my share links across spaces, with revoke.
 */
import { useMemo, type ReactNode } from 'react';
import { useFeatures } from '@/config/features';
import { Select } from '@/components/ui';
import { settingsRepo } from '@/db/repos';
import { useSettings } from '@/db/hooks';
import { useCanWriteSpaceSettings } from '@/db/permissions';
import type { ThemePref } from '@/domain/types';
import { MySharesList } from '@/features/share/MySharesList';
import { t } from '@/i18n/vi';
import { createApiClient, type ShareApi } from '@/sync/apiClient';
import { useSession } from '@/sync/session';
import { AdvancedToggle } from './AdvancedToggle';
import { BenchmarkSection } from './BenchmarkSection';
import { DataSection } from './DataSection';
import { FieldSection } from './FieldSection';
import { PresetsSection } from './PresetsSection';
import { TuningSection } from './TuningSection';

function AppearanceSection(): JSX.Element {
  const settings = useSettings();
  const ui = settings?.ui ?? { theme: 'system' as ThemePref, snap: true, showGrid: true };
  const patch = (next: Partial<typeof ui>): void => {
    void settingsRepo.update({ ui: { ...ui, ...next } });
  };
  return (
    <div className="flex flex-col gap-3">
      <Select
        label={t.settings.appearance.theme}
        data-testid="settings-theme"
        value={ui.theme}
        onChange={(e) => patch({ theme: e.target.value as ThemePref })}
      >
        <option value="light">{t.settings.appearance.themeLight}</option>
        <option value="dark">{t.settings.appearance.themeDark}</option>
        <option value="system">{t.settings.appearance.themeSystem}</option>
      </Select>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="settings-snap"
          checked={ui.snap}
          onChange={(e) => patch({ snap: e.target.checked })}
        />
        {t.settings.appearance.snap}
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="settings-grid"
          checked={ui.showGrid}
          onChange={(e) => patch({ showGrid: e.target.checked })}
        />
        {t.settings.appearance.grid}
      </label>
    </div>
  );
}

interface SectionDef {
  id: string;
  title: string;
  /** `readOnly`: the section writes space settings the user may not change (FR-TEAM-06). */
  render: (readOnly: boolean) => ReactNode;
  /** Writes the active space's settings (owner-only in a team). */
  space?: boolean;
}

/** Every control inside is disabled when `readOnly`. */
function Locked({ readOnly, children }: { readOnly: boolean; children: ReactNode }): JSX.Element {
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      {children}
    </fieldset>
  );
}

const TUNING_SECTIONS: SectionDef[] = [
  {
    id: 'field',
    title: t.tuning.sections.field,
    space: true,
    render: (readOnly) => <FieldSection readOnly={readOnly} />,
  },
  {
    id: 'presets',
    title: t.tuning.sections.presets,
    space: true,
    render: (readOnly) => (
      <Locked readOnly={readOnly}>
        <PresetsSection />
      </Locked>
    ),
  },
  {
    id: 'tuning',
    title: t.tuning.sections.tuning,
    space: true,
    render: (readOnly) => (
      <Locked readOnly={readOnly}>
        <TuningSection />
      </Locked>
    ),
  },
  { id: 'benchmark', title: t.tuning.sections.benchmark, render: () => <BenchmarkSection /> },
];

const BASE_SECTIONS: SectionDef[] = [
  { id: 'data', title: t.settings.sections.data, render: () => <DataSection /> },
  { id: 'appearance', title: t.settings.sections.appearance, render: () => <AppearanceSection /> },
  { id: 'advanced', title: t.settings.sections.advanced, render: () => <AdvancedToggle /> },
];

export default function SettingsPage({ api: injected }: { api?: ShareApi } = {}): JSX.Element {
  const { showTuningSettings } = useFeatures();
  const signedIn = useSession().status === 'signed-in';
  const api = useMemo(() => injected ?? createApiClient(), [injected]);
  const shares: SectionDef = {
    id: 'shares',
    title: t.share.list.title,
    render: () => <MySharesList api={api} showSpace />,
  };
  // my share links follow the data section, only when signed in (there are none in the local space)
  const base = signedIn ? BASE_SECTIONS.flatMap((s) => (s.id === 'data' ? [s, shares] : [s])) : BASE_SECTIONS;
  const sections = showTuningSettings ? [...TUNING_SECTIONS, ...base] : base;
  // Space settings stay read-only until the role is known (never flash editable controls to a member).
  const readOnly = useCanWriteSpaceSettings() !== true;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 p-4 sm:p-6" data-testid="page-settings">
      <h1 className="text-xl font-semibold">{t.settings.title}</h1>
      {sections.map((s) => (
        <section key={s.id} data-testid={`settings-section-${s.id}`} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{s.title}</h2>
          {s.space && readOnly ? (
            <p data-testid="settings-owner-only" className="text-sm text-amber-800 dark:text-amber-200">
              {t.settings.ownerOnly}
            </p>
          ) : null}
          {s.render(s.space === true && readOnly)}
        </section>
      ))}
    </div>
  );
}
