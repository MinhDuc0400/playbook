/** Public share payloads as the server sends them (T14.23 `toPublicShare`): matchups carry no overrides key. */
import { createDefaultSettings } from '@/domain/defaults';
import { createPlay } from '@/domain/formations';
import { SCHEMA_VERSION, type Matchup, type Play } from '@/domain/types';
import { createMatchup } from '@/features/matchup/buildSimInput';

let n = 0;
const idGen = (): string => `sh${++n}`;

export function offensePlay(name: string, notes?: string): Play {
  const p = createPlay({ side: 'offense', format: '5v5', formationId: '5v5-off-2x1', now: 1, idGen });
  return { ...p, name, ...(notes === undefined ? {} : { notes }) };
}

export function defensePlay(name: string): Play {
  const p = createPlay({ side: 'defense', format: '5v5', formationId: '5v5-def-cover-2', now: 1, idGen });
  return { ...p, name };
}

/** A matchup as JSON on the wire: no `overrides`, no lineup ids (allow-listed by the server). */
export function wireMatchup(off: Play, def: Play, name: string): Omit<Matchup, 'overrides'> {
  const { overrides: _o, ...rest } = createMatchup({
    offensePlayId: off.id,
    defensePlayId: def.id,
    now: 1,
    idGen,
  });
  return { ...rest, name };
}

export function wireField(): { fields: unknown; defaultFormat: string } {
  const d = createDefaultSettings();
  return { fields: d.fields, defaultFormat: d.defaultFormat };
}

export function playsShare(plays: Play[], title = 'Red zone'): Record<string, unknown> {
  return { title, kind: 'plays', plays, matchups: [], install: null, field: wireField() };
}

/**
 * Install share with two items whose `order` is the reverse of the matchups array: item order must win.
 * The first slide (order 0) is "Second matchup" with coach note "Watch the flat".
 */
export function installShare(): {
  body: Record<string, unknown>;
  first: { name: string; note: string };
  second: { name: string };
} {
  const off = offensePlay('Smash');
  const def = defensePlay('Cover 2');
  const a = wireMatchup(off, def, 'First matchup');
  const b = wireMatchup(off, def, 'Second matchup');
  return {
    body: {
      title: 'Week 1',
      kind: 'install',
      plays: [off, def],
      matchups: [a, b],
      install: {
        id: 'inst1',
        schemaVersion: SCHEMA_VERSION,
        name: 'Week 1',
        items: [
          { id: 'it-a', matchupId: a.id, order: 1 },
          { id: 'it-b', matchupId: b.id, order: 0, coachNote: 'Watch the flat' },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
      field: wireField(),
    },
    first: { name: 'Second matchup', note: 'Watch the flat' },
    second: { name: 'First matchup' },
  };
}

export const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
