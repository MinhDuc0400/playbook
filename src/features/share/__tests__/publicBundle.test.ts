import { describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_TUNING } from '@/domain/defaults';
import { DEFAULT_PRESETS } from '@/domain/presets';
import { SCHEMA_VERSION, type Install, type Matchup } from '@/domain/types';
import type { PublicShareData } from '@/sync/apiClient';
import { publicMatchups, publicSnapshot } from '../publicBundle';
import { defensePlay, offensePlay, wireMatchup } from './fixtures';

const off = offensePlay('Smash');
const def = defensePlay('Cover 2');
const full = (name: string): Matchup => ({ ...wireMatchup(off, def, name), overrides: [] });

function install(items: Install['items']): Install {
  return { id: 'i', schemaVersion: SCHEMA_VERSION, name: 'I', items, createdAt: 1, updatedAt: 1 };
}

function share(over: Partial<PublicShareData> = {}): PublicShareData {
  const d = createDefaultSettings();
  return {
    title: 'T',
    kind: 'install',
    plays: [off, def],
    matchups: [],
    install: null,
    field: { fields: d.fields, defaultFormat: d.defaultFormat },
    ...over,
  };
}

describe('publicSnapshot (FR-SHR-02)', () => {
  it('uses default presets, tuning and priors, the share field settings, and no lineups or athletes', () => {
    const fields = createDefaultSettings().fields;
    fields['5v5'] = { ...fields['5v5'], width: 33, passClock: 9 };
    const snap = publicSnapshot(share({ field: { fields, defaultFormat: '7v7' } }));
    const d = createDefaultSettings();
    expect(snap.settings.fields['5v5'].width).toBe(33);
    expect(snap.settings.fields['5v5'].passClock).toBe(9);
    expect(snap.settings.defaultFormat).toBe('7v7');
    expect(snap.settings.presets).toEqual(DEFAULT_PRESETS);
    expect(snap.settings.tuning).toEqual(DEFAULT_TUNING);
    expect(snap.settings.routePriors).toEqual(d.routePriors);
    expect(snap.lineups).toEqual({});
    expect(snap.athletes).toEqual({});
  });
});

describe('publicMatchups (FR-SHR-02)', () => {
  it('returns one slide per install item in item order, with both plays', () => {
    const a = full('A');
    const b = full('B');
    const slides = publicMatchups(
      share({
        matchups: [a, b],
        install: install([
          { id: 'x', matchupId: a.id, order: 2, coachNote: 'third' },
          { id: 'y', matchupId: b.id, order: 0 },
          { id: 'z', matchupId: a.id, order: 1 },
        ]),
      }),
    );
    expect(slides.map((s) => [s.item.id, s.matchup.name])).toEqual([
      ['y', 'B'],
      ['z', 'A'],
      ['x', 'A'],
    ]);
    expect(slides[0]!.offense).toBe(off);
    expect(slides[0]!.defense).toBe(def);
    expect(slides[2]!.item.coachNote).toBe('third');
  });

  it('drops items whose matchup or either play is missing', () => {
    const a = full('A');
    const orphan = { ...full('B'), defensePlayId: 'gone' };
    const slides = publicMatchups(
      share({
        matchups: [a, orphan],
        install: install([
          { id: 'x', matchupId: 'nope', order: 0 },
          { id: 'y', matchupId: orphan.id, order: 1 },
          { id: 'z', matchupId: a.id, order: 2 },
        ]),
      }),
    );
    expect(slides.map((s) => s.item.id)).toEqual(['z']);
  });

  it('never carries lineup ids or stat overrides, even when the input has them', () => {
    const a: Matchup = {
      ...full('A'),
      offenseLineupId: 'L1',
      defenseLineupId: 'L2',
      overrides: [{ side: 'offense', label: 'QB', preset: 'good', stats: { speed: 1 } }],
    };
    const [slide] = publicMatchups(
      share({ matchups: [a], install: install([{ id: 'x', matchupId: a.id, order: 0 }]) }),
    );
    expect(slide!.matchup.overrides).toEqual([]);
    expect('offenseLineupId' in slide!.matchup).toBe(false);
    expect('defenseLineupId' in slide!.matchup).toBe(false);
  });

  it('is empty for a plays share and for a deleted install', () => {
    expect(publicMatchups(share({ kind: 'plays', matchups: [full('A')] }))).toEqual([]);
    expect(publicMatchups(share({ install: null, matchups: [full('A')] }))).toEqual([]);
  });
});
