import { describe, expect, expectTypeOf, it } from 'vitest';
import { PublicShareSchema } from '@/api/contract';
import { createDefaultSettings } from '@/domain/defaults';
import { SCHEMA_VERSION } from '@/domain/types';
import type { FieldConfig, Install, InstallItem, Matchup, Play, PlayerSlot } from '@/domain/types';
import {
  FIELD_CONFIG_KEYS,
  INSTALL_ITEM_KEYS,
  INSTALL_KEYS,
  MATCHUP_KEYS,
  PLAYER_SLOT_KEYS,
  PLAY_KEYS,
  toPublicShare,
} from '../publicShare';

function slot(id: string, label: string): PlayerSlot {
  return { id, role: 'WR', label, start: { x: 1, y: -1 }, actions: [] };
}

function play(id: string, extra: Partial<Play> = {}): Play {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `Play ${id}`,
    side: 'offense',
    format: '5v5',
    formation: 'Trips',
    strength: 'right',
    players: [slot('s1', 'X')],
    tags: ['red zone'],
    notes: 'coach note',
    createdAt: 1,
    updatedAt: 2,
    ...extra,
  };
}

function matchup(id: string, offensePlayId: string, defensePlayId: string): Matchup {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name: `M ${id}`,
    offensePlayId,
    offenseFlipped: true,
    defensePlayId,
    defenseFlip: 'flip',
    offenseLineupId: 'lineup-o',
    defenseLineupId: 'lineup-d',
    overrides: [{ side: 'offense', label: 'X', preset: 'good', stats: { speed: 9 } }],
    anticipation: 0.7,
    ballSpot: { x: 2, yardLine: 30 },
    seed: 42,
    noise: true,
    notes: 'matchup note',
    createdAt: 3,
    updatedAt: 4,
  };
}

function install(items: InstallItem[]): Install {
  return {
    id: 'inst-1',
    schemaVersion: SCHEMA_VERSION,
    name: 'Week 1',
    description: 'desc',
    items,
    createdAt: 5,
    updatedAt: 6,
  };
}

/** Adds keys the allow-list must drop, the way a stray field could reach a stored record. */
function withJunk<T extends object>(obj: T): T {
  return Object.assign(obj, { athleteId: 'ath-1', stats: { speed: 9 }, lineups: ['l1'] });
}

const noShare = { title: 'T', kind: 'plays' as const, recordIds: [] as string[] };

describe('toPublicShare allow-lists', () => {
  it('the play allow-list names every Play field, nothing else', () => {
    expectTypeOf<Exclude<keyof Play, (typeof PLAY_KEYS)[number]>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof PlayerSlot, (typeof PLAYER_SLOT_KEYS)[number]>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof FieldConfig, (typeof FIELD_CONFIG_KEYS)[number]>>().toEqualTypeOf<never>();
    expect([...PLAY_KEYS].sort()).toEqual(
      [
        'id',
        'schemaVersion',
        'name',
        'side',
        'format',
        'formation',
        'strength',
        'strengthOverridden',
        'alignTo',
        'players',
        'progression',
        'readPlan',
        'tags',
        'notes',
        'createdAt',
        'updatedAt',
      ].sort(),
    );
  });

  it('the matchup allow-list leaves out lineup ids and overrides', () => {
    expectTypeOf<Exclude<keyof Matchup, (typeof MATCHUP_KEYS)[number]>>().toEqualTypeOf<
      'offenseLineupId' | 'defenseLineupId' | 'overrides'
    >();
    expect(MATCHUP_KEYS).toEqual([
      'id',
      'schemaVersion',
      'name',
      'offensePlayId',
      'offenseFlipped',
      'defensePlayId',
      'defenseFlip',
      'anticipation',
      'ballSpot',
      'seed',
      'noise',
      'notes',
      'createdAt',
      'updatedAt',
    ]);
    expectTypeOf<Exclude<keyof Install, (typeof INSTALL_KEYS)[number]>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof InstallItem, (typeof INSTALL_ITEM_KEYS)[number]>>().toEqualTypeOf<never>();
  });
});

describe('toPublicShare', () => {
  it('plays share: listed plays in share order, missing ones drop out, unknown keys dropped', () => {
    const p1 = withJunk(play('p1', { players: [withJunk(slot('s1', 'X'))] }));
    const p2 = play('p2', { strengthOverridden: true, progression: ['s1'], readPlan: { mode: 'best' } });
    const out = toPublicShare(
      { title: 'Red zone', kind: 'plays', recordIds: ['p2', 'gone', 'p1'] },
      { plays: [p1, p2, play('p3')], matchups: [], install: null, settings: null },
    );
    expect(out.title).toBe('Red zone');
    expect(out.kind).toBe('plays');
    expect(out.matchups).toEqual([]);
    expect(out.install).toBeNull();
    expect((out.plays as Play[]).map((p) => p.id)).toEqual(['p2', 'p1']);
    const first = out.plays[1] as Record<string, unknown>;
    expect(Object.keys(first).sort()).toEqual(
      [
        'id',
        'schemaVersion',
        'name',
        'side',
        'format',
        'formation',
        'strength',
        'players',
        'tags',
        'notes',
        'createdAt',
        'updatedAt',
      ].sort(),
    );
    const slotOut = (first.players as Record<string, unknown>[])[0]!;
    expect(Object.keys(slotOut).sort()).toEqual(['actions', 'id', 'label', 'role', 'start']);
    expect(out.plays[0]).toEqual(p2);
    expect(PublicShareSchema.parse(out)).toEqual(out);
  });

  it('builds new objects: the output never is the stored record', () => {
    const p1 = play('p1');
    const out = toPublicShare(
      { ...noShare, recordIds: ['p1'] },
      { plays: [p1], matchups: [], install: null, settings: null },
    );
    expect(out.plays[0]).not.toBe(p1);
    expect((out.plays[0] as Play).players[0]).not.toBe(p1.players[0]);
  });

  it('install share: matchups without lineups or overrides, their plays once each, items kept by name', () => {
    const inst = withJunk(
      install([
        withJunk({ id: 'i2', matchupId: 'm2', order: 2, coachNote: 'second' }),
        { id: 'i1', matchupId: 'm1', order: 1 },
        { id: 'i3', matchupId: 'm1', order: 3 },
      ]),
    );
    const out = toPublicShare(
      { title: 'Install', kind: 'install', recordIds: ['inst-1'] },
      {
        plays: [play('o1'), play('d1', { side: 'defense' }), play('o2'), play('unrelated')],
        matchups: [withJunk(matchup('m1', 'o1', 'd1')), matchup('m2', 'o2', 'd1')],
        install: inst,
        settings: null,
      },
    );
    const outInstall = out.install as Record<string, unknown>;
    expect(Object.keys(outInstall).sort()).toEqual(
      ['createdAt', 'description', 'id', 'items', 'name', 'schemaVersion', 'updatedAt'].sort(),
    );
    expect(outInstall.items).toEqual([
      { id: 'i2', matchupId: 'm2', order: 2, coachNote: 'second' },
      { id: 'i1', matchupId: 'm1', order: 1 },
      { id: 'i3', matchupId: 'm1', order: 3 },
    ]);
    const ms = out.matchups as Record<string, unknown>[];
    expect(ms.map((m) => m.id)).toEqual(['m1', 'm2']);
    for (const m of ms) {
      expect(Object.keys(m).every((k) => (MATCHUP_KEYS as readonly string[]).includes(k))).toBe(true);
      expect(m).not.toHaveProperty('overrides');
      expect(m).not.toHaveProperty('offenseLineupId');
      expect(m).not.toHaveProperty('defenseLineupId');
    }
    expect(ms[0]).toMatchObject({ ballSpot: { x: 2, yardLine: 30 }, notes: 'matchup note', seed: 42 });
    expect((out.plays as Play[]).map((p) => p.id)).toEqual(['o1', 'd1', 'o2']);
    const text = JSON.stringify(out);
    for (const bad of ['athleteId', 'ath-1', '"stats"', 'lineup-o', 'lineup-d', '"lineups"', '"overrides"']) {
      expect(text).not.toContain(bad);
    }
    expect(PublicShareSchema.parse(out)).toEqual(out);
  });

  it('install items whose matchup or one of its plays is gone drop out', () => {
    const out = toPublicShare(
      { title: 'Install', kind: 'install', recordIds: ['inst-1'] },
      {
        plays: [play('o1'), play('d1')],
        matchups: [matchup('m1', 'o1', 'd1'), matchup('m2', 'o1', 'gone-play')],
        install: install([
          { id: 'i1', matchupId: 'm1', order: 1 },
          { id: 'i2', matchupId: 'm2', order: 2 },
          { id: 'i3', matchupId: 'gone-matchup', order: 3 },
        ]),
        settings: null,
      },
    );
    expect((out.install as Install).items.map((i) => i.id)).toEqual(['i1']);
    expect((out.matchups as Matchup[]).map((m) => m.id)).toEqual(['m1']);
    expect((out.plays as Play[]).map((p) => p.id)).toEqual(['o1', 'd1']);
  });

  it('install share with the install gone: empty lists and install null', () => {
    const out = toPublicShare(
      { title: 'Install', kind: 'install', recordIds: ['inst-1'] },
      { plays: [play('o1')], matchups: [matchup('m1', 'o1', 'o1')], install: null, settings: null },
    );
    expect(out).toMatchObject({ install: null, matchups: [], plays: [] });
  });

  it('field settings: only fields and defaultFormat, never presets, tuning or routePriors', () => {
    const defaults = createDefaultSettings();
    const fields = { ...defaults.fields, '7v7': { ...defaults.fields['7v7'], width: 33 } };
    const out = toPublicShare(noShare, {
      plays: [],
      matchups: [],
      install: null,
      settings: withJunk({
        fields: { ...fields, '5v5': withJunk({ ...fields['5v5'] }) },
        defaultFormat: '7v7' as const,
        presets: defaults.presets,
        tuning: defaults.tuning,
        routePriors: defaults.routePriors,
      }),
    });
    expect(Object.keys(out.field).sort()).toEqual(['defaultFormat', 'fields']);
    expect(out.field).toEqual({ fields, defaultFormat: '7v7' });
    const text = JSON.stringify(out);
    for (const bad of ['presets', 'tuning', 'routePriors', 'athleteId', '"stats"'])
      expect(text).not.toContain(bad);
  });

  it('field settings fall back to the app defaults when missing or partial', () => {
    const defaults = createDefaultSettings();
    const none = toPublicShare(noShare, { plays: [], matchups: [], install: null, settings: null });
    expect(none.field).toEqual({ fields: defaults.fields, defaultFormat: defaults.defaultFormat });
    const partial = toPublicShare(noShare, {
      plays: [],
      matchups: [],
      install: null,
      settings: { defaultFormat: 'custom' },
    });
    expect(partial.field).toEqual({ fields: defaults.fields, defaultFormat: 'custom' });
  });
});
