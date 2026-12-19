/**
 * Feature flags (D-26). "Simple mode" is the default; `Settings.ui.advanced = true` shows everything.
 * Components read these flags and do not mount hidden panels.
 */
import { createContext, useContext } from 'react';
import { useSettings } from '@/db/hooks';

/**
 * Install is hidden for now (D-81): no nav entry and its routes redirect home. The feature code and data stay so it
 * can come back by flipping this to true.
 */
export const INSTALL_ENABLED = false;

export interface Features {
  /** Master switch (Settings → "Chế độ nâng cao"). */
  advanced: boolean;
  /** Roster screen, lineups, Kém/TB/Hay, stat sliders, token level rings, custom-stats notes. */
  showStats: boolean;
  /** "Chạy 50 lần", Benchmark, Suggest (simulation tier), outcome statistics. */
  showSimulationStats: boolean;
  /** Read plan editor, read timeline / score chart, "QB tự ném". */
  showReadModel: boolean;
  /** Seed dice, noise, ball spot, anticipation, Random defense. */
  showMatchupTuning: boolean;
  /** Settings sections: field config, presets, tuning, benchmark. */
  showTuningSettings: boolean;
  /** Nav entries / routes. */
  showRoster: boolean;
  showSuggest: boolean;
}

export function featuresFor(advanced: boolean): Features {
  return {
    advanced,
    showStats: advanced,
    showSimulationStats: advanced,
    showReadModel: advanced,
    showMatchupTuning: advanced,
    showTuningSettings: advanced,
    showRoster: advanced,
    showSuggest: advanced,
  };
}

let override: boolean | null = null;

/** Tests only: force Simple (false) / Advanced (true) regardless of stored settings; null = use settings. */
export function setFeatureOverride(advanced: boolean | null): void {
  override = advanced;
}

/**
 * Fixed flags for a subtree that has no local database (the public share viewer): when set, settings are not read
 * and the DB is never opened. Wins over the test override.
 */
export const FixedFeaturesContext = createContext<Features | null>(null);

/** Flags plus a loading marker, from a single settings read (no separate queries that can resolve apart). */
export function useFeatureState(): { loading: boolean; features: Features } {
  const fixed = useContext(FixedFeaturesContext);
  const settings = useSettings(fixed === null);
  if (fixed) return { loading: false, features: fixed };
  const loading = override === null && settings === undefined;
  return { loading, features: featuresFor(override ?? settings?.ui.advanced === true) };
}

/** Current flags from the stored settings; Simple mode while settings are loading (use useFeatureState to gate redirects). */
export function useFeatures(): Features {
  return useFeatureState().features;
}
