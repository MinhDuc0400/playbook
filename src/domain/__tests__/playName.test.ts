/** Play name suggestions from the drawn routes (D-80, docs/superpowers/specs/2026-12-13-play-name-suggest-design.md). */
import { describe, expect, it } from 'vitest';
import { buildRoute, type RouteTemplateId } from '../routeTree';
import { findConcepts, routeName, suggestPlayNames } from '../playName';
import type { Action, Play, PlayerSlot, Point, RouteAction } from '../types';

/** A route drawn by hand: the template's shape without its templateId. */
function drawn(id: RouteTemplateId, start: Point, depth?: number): RouteAction {
  const r = buildRoute(id, start, depth === undefined ? undefined : { depth });
  delete r.templateId;
  return r;
}

function wr(label: string, x: number, route: Action | null): PlayerSlot {
  return { id: label, role: 'WR', label, start: { x, y: -1 }, actions: route ? [route] : [] };
}

function offense(players: PlayerSlot[], over: Partial<Play> = {}): Play {
  const qb: PlayerSlot = {
    id: 'q',
    role: 'QB',
    label: 'Q',
    start: { x: 0, y: -5 },
    actions: [{ type: 'qbDrop', depth: 2, style: 'shotgun' }],
  };
  return {
    id: 'p',
    schemaVersion: 1,
    name: '',
    side: 'offense',
    format: '5v5',
    formation: 'Trips',
    strength: 'right',
    players: [qb, ...players],
    tags: [],
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

/** A receiver with a route-tree route (templateId kept), like the sample plays. */
function tree(label: string, x: number, id: RouteTemplateId, depth: number, outward?: 1 | -1): PlayerSlot {
  const start = { x, y: x === 0 ? -0.5 : -1 };
  return {
    id: label,
    role: x === 0 ? 'C' : 'WR',
    label,
    start,
    actions: [buildRoute(id, start, { depth, outward })],
  };
}

/** The sample plays' receivers (src/db/seed/samplePlays.ts). */
const SAMPLES = {
  flood: offense(
    [tree('C', 0, 'drag', 2, 1), tree('Z', 12, 'go', 15), tree('Y', 8, 'out', 10), tree('H', 4.5, 'flat', 1)],
    { formation: 'Trips' },
  ),
  mesh: offense(
    [
      tree('C', 0, 'hitch', 5, -1),
      tree('X', -12, 'go', 15),
      tree('Y', -6, 'drag', 2),
      tree('Z', 12, 'drag', 4),
    ],
    { formation: '2x1' },
  ),
  smash: offense(
    [
      tree('C', 0, 'flat', 1, -1),
      tree('Z', 12, 'hitch', 5),
      tree('Y', 7, 'corner', 10),
      tree('X', -12, 'slant', 3),
    ],
    { formation: '2x1' },
  ),
};

describe('routeName', () => {
  const shapes: RouteTemplateId[] = [
    'hitch',
    'slant',
    'out',
    'in',
    'go',
    'post',
    'corner',
    'curl',
    'comeback',
    'flat',
    'drag',
    'wheel',
    'out-and-up',
    'sluggo',
  ];
  for (const id of shapes) {
    it(`a hand-drawn ${id} is named ${id} on either side`, () => {
      for (const x of [10, -10]) {
        const start = { x, y: -1 };
        expect(routeName({ id: 's', role: 'WR', label: 'Z', start, actions: [drawn(id, start)] })).toBe(id);
      }
    });
  }

  it('a route from the route tree keeps its template name, even a block', () => {
    const start = { x: 6, y: -1 };
    expect(routeName(wr('Z', 6, buildRoute('whip', start)))).toBe('whip');
    expect(routeName(wr('Z', 6, buildRoute('block', start)))).toBe('block');
  });

  it('a one-click slant straight from the line is a slant', () => {
    const route: RouteAction = { type: 'route', path: [{ x: 6, y: 5 }], endBehavior: 'continue' };
    expect(routeName(wr('Z', 11, route))).toBe('slant');
  });

  it('an option route is named option', () => {
    const route: Action = {
      type: 'option',
      stem: [{ x: 8, y: 5 }],
      vsMan: [{ x: 12, y: 5 }],
      vsZone: [{ x: 8, y: 4 }],
      decideAtStemEnd: true,
    };
    expect(routeName(wr('Y', 8, route))).toBe('option');
  });

  it('no route, or a scribble shorter than 2 yd, has no name', () => {
    expect(routeName(wr('Z', 10, null))).toBeNull();
    const tiny: RouteAction = { type: 'route', path: [{ x: 10.5, y: 0 }], endBehavior: 'stop' };
    expect(routeName(wr('Z', 10, tiny))).toBeNull();
  });
});

describe('findConcepts', () => {
  it('names the seed concepts: Trips Flood, Mesh, Smash', () => {
    expect(findConcepts(SAMPLES.flood)[0]).toBe('Flood');
    expect(findConcepts(SAMPLES.mesh)[0]).toBe('Mesh');
    expect(findConcepts(SAMPLES.smash)[0]).toBe('Smash');
  });

  it('finds Four Verts, Levels, Stick and Slant-Flat', () => {
    const r = (id: RouteTemplateId, x: number, depth?: number) =>
      wr(`${id}${x}`, x, drawn(id, { x, y: -1 }, depth));
    expect(findConcepts(offense([r('go', -12), r('go', -5), r('go', 5), r('go', 12)]))).toContain(
      'Four Verts',
    );
    expect(findConcepts(offense([r('in', 12, 12), r('in', 6, 6)]))).toContain('Levels');
    expect(findConcepts(offense([r('go', 14), r('hitch', 9), r('flat', 4)]))).toContain('Stick');
    expect(findConcepts(offense([r('slant', 12), r('flat', 6)]))).toContain('Slant-Flat');
  });

  it('routes on different sides do not make a one-side concept', () => {
    const r = (id: RouteTemplateId, x: number) => wr(`${id}${x}`, x, drawn(id, { x, y: -1 }));
    expect(findConcepts(offense([r('hitch', 12), r('corner', -7)]))).not.toContain('Smash');
  });
});

describe('suggestPlayNames', () => {
  it('concept first, then the routes left to right', () => {
    const names = suggestPlayNames(SAMPLES.smash, []);
    expect(names[0]).toBe('2x1 Smash');
    expect(names).toContain('2x1 Slant-Flat-Corner-Hitch');
    expect(names.length).toBeLessThanOrEqual(3);
  });

  it('no concept: formation and the routes left to right', () => {
    const r = (id: RouteTemplateId, x: number) => wr(`${id}${x}`, x, drawn(id, { x, y: -1 }));
    expect(suggestPlayNames(offense([r('post', 12), r('slant', -10), r('go', 4)]), [])).toEqual([
      'Trips Slant-Go-Post',
    ]);
  });

  it('a motion adds "Motion" after the formation', () => {
    const z = wr('Z', 12, drawn('go', { x: 12, y: -1 }));
    z.actions.unshift({ type: 'motion', path: [{ x: 8, y: -1 }], duration: 1 });
    expect(suggestPlayNames(offense([z]), [])[0]).toBe('Trips Motion Go');
  });

  it('a name already used in the space gets a number', () => {
    const names = suggestPlayNames(SAMPLES.smash, ['2x1 smash', '2x1 Smash 2']);
    expect(names[0]).toBe('2x1 Smash 3');
  });

  it('no formation: the name starts with the concept', () => {
    expect(suggestPlayNames({ ...SAMPLES.mesh, formation: '' }, [])[0]).toBe('Mesh');
  });

  it('nothing to suggest without a route, or for a defense play', () => {
    expect(suggestPlayNames(offense([wr('Z', 12, null)]), [])).toEqual([]);
    expect(suggestPlayNames({ ...SAMPLES.smash, side: 'defense' }, [])).toEqual([]);
  });
});
