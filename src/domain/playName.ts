/**
 * Play name suggestions from the drawn routes (D-80): name each receiver's route (route-tree template, else by
 * shape), find known concepts, then build "<formation> [Motion] <Concept>" and "<formation> <routes left to right>".
 * Pure: no React, Dexie or DOM (NFR-ARC-01).
 */
import { isRouteTemplateId, type RouteTemplateId } from './routeTree';
import type { Play, PlayerSlot, Point } from './types';

export type RouteName = RouteTemplateId | 'option';

export type ConceptName = 'Mesh' | 'Smash' | 'Flood' | 'Four Verts' | 'Levels' | 'Stick' | 'Slant-Flat';

const MIN_LENGTH = 2; // yd: shorter drawings are not routes
const ON_BALL = 0.25;

interface Local {
  out: number;
  up: number;
}

/** Where the route starts: the motion's end when there is one, else the alignment spot. */
function routeStart(slot: PlayerSlot): Point {
  const motion = slot.actions.find((a) => a.type === 'motion');
  return motion && motion.type === 'motion' && motion.path.length > 0
    ? motion.path[motion.path.length - 1]!
    : slot.start;
}

/** +1 when "outside" is +x. A player on the ball faces the way the route ends. */
function outward(start: Point, end: Point): 1 | -1 {
  if (start.x >= ON_BALL) return 1;
  if (start.x <= -ON_BALL) return -1;
  return end.x < start.x ? -1 : 1;
}

function classifyShape(start: Point, path: readonly Point[]): RouteTemplateId | null {
  if (path.length === 0) return null;
  const dir = outward(start, path[path.length - 1]!);
  const pts: Local[] = [start, ...path].map((p) => ({ out: dir * (p.x - start.x), up: p.y - start.y }));
  let length = 0;
  for (let i = 1; i < pts.length; i++)
    length += Math.hypot(pts[i]!.out - pts[i - 1]!.out, pts[i]!.up - pts[i - 1]!.up);
  if (length < MIN_LENGTH) return null;

  const a = pts[pts.length - 2]!;
  const b = pts[pts.length - 1]!;
  const dx = b.out - a.out;
  const dy = b.up - a.up;
  const breakDepth = a.up;
  const maxUp = Math.max(...pts.map((p) => p.up));

  if (Math.abs(dy) <= Math.abs(dx) * 0.5) {
    if (dx > 0) return breakDepth <= 3.5 ? 'flat' : 'out';
    return breakDepth <= 5 ? 'drag' : 'in';
  }
  if (dy < 0) {
    if (dx > 0) return 'comeback';
    return maxUp <= 6.5 ? 'hitch' : 'curl';
  }
  if (Math.abs(dx) <= dy * 0.4) {
    const before = pts.slice(0, -1);
    const wide = before.find((p) => p.out >= 2.5);
    if (wide) return wide.up < 3 ? 'wheel' : 'out-and-up';
    if (before.some((p) => p.out <= -2)) return 'sluggo';
    return 'go';
  }
  if (dx < 0) return breakDepth <= 5 ? 'slant' : 'post';
  return breakDepth <= 3 ? 'flat' : 'corner';
}

/** Name of the slot's route: its route-tree template, else classified by shape; null without a clear route. */
export function routeName(slot: PlayerSlot): RouteName | null {
  for (const action of slot.actions) {
    if (action.type === 'option') return 'option';
    if (action.type === 'route') {
      if (action.templateId && isRouteTemplateId(action.templateId)) return action.templateId;
      return classifyShape(routeStart(slot), action.path);
    }
  }
  return null;
}

interface Entry {
  name: RouteName;
  x: number;
  /** -1 left of the ball, +1 right. */
  side: -1 | 1;
  breakDepth: number;
  /** Field x direction of the last segment (-1, 0, +1). */
  lastDx: number;
}

function entries(play: Play): Entry[] {
  const out: Entry[] = [];
  for (const slot of play.players) {
    if (slot.role === 'QB') continue;
    const name = routeName(slot);
    if (!name) continue;
    const start = routeStart(slot);
    const action = slot.actions.find((a) => a.type === 'route' || a.type === 'option');
    const path = action?.type === 'route' ? action.path : action?.type === 'option' ? action.stem : [];
    const pts = [start, ...path];
    const end = pts[pts.length - 1]!;
    const prev = pts[pts.length - 2] ?? start;
    const side: -1 | 1 =
      slot.start.x >= ON_BALL ? 1 : slot.start.x <= -ON_BALL ? -1 : end.x < slot.start.x ? -1 : 1;
    out.push({
      name,
      x: slot.start.x,
      side,
      breakDepth: prev.y - start.y,
      lastDx: Math.sign(end.x - prev.x),
    });
  }
  return out;
}

const is =
  (...names: RouteName[]) =>
  (e: Entry): boolean =>
    names.includes(e.name);

/** True when some side has an `outer` route wider than an `inner` one. */
function outsideOf(es: Entry[], outer: (e: Entry) => boolean, inner: (e: Entry) => boolean): boolean {
  return es.some(
    (o) =>
      outer(o) && es.some((i) => i !== o && inner(i) && i.side === o.side && Math.abs(o.x) > Math.abs(i.x)),
  );
}

function sameSide(es: Entry[], ...tests: ((e: Entry) => boolean)[]): boolean {
  return ([-1, 1] as const).some((side) => {
    const used = new Set<Entry>();
    return tests.every((test) => {
      const hit = es.find((e) => e.side === side && !used.has(e) && test(e));
      if (hit) used.add(hit);
      return hit !== undefined;
    });
  });
}

/** Known concepts in the play, most specific first. */
export function findConcepts(play: Play): ConceptName[] {
  if (play.side !== 'offense') return [];
  const es = entries(play);
  const found: ConceptName[] = [];
  const drags = es.filter(is('drag'));
  if (drags.some((a) => drags.some((b) => a.lastDx * b.lastDx < 0))) found.push('Mesh');
  if (outsideOf(es, is('hitch', 'curl'), is('corner'))) found.push('Smash');
  if (sameSide(es, is('go', 'corner'), is('out', 'comeback'), is('flat'))) found.push('Flood');
  if (es.filter(is('go')).length >= 4) found.push('Four Verts');
  const ins = es.filter(is('in'));
  if (ins.some((a) => ins.some((b) => a.side === b.side && b.breakDepth - a.breakDepth >= 3)))
    found.push('Levels');
  if (!found.includes('Smash') && sameSide(es, is('hitch', 'curl'), is('flat'))) found.push('Stick');
  if (outsideOf(es, is('slant'), is('flat'))) found.push('Slant-Flat');
  return found;
}

/** "out-and-up" → "Out-and-Up", "whip-in" → "Whip-In". */
function display(name: RouteName): string {
  return name
    .split('-')
    .map((w) => (w === 'and' ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('-');
}

function unique(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const next = `${name} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/**
 * Up to 3 names for an offense play: concepts first ("Trips Smash"), then the routes left to right
 * ("Trips Slant-Go-Out"). "Motion" follows the formation when a player has a motion. A name in `takenNames` (other
 * plays of the space, any case) gets " 2", " 3"… Empty for defense or when no receiver has a route.
 */
export function suggestPlayNames(play: Play, takenNames: readonly string[]): string[] {
  if (play.side !== 'offense') return [];
  const routes = entries(play)
    .filter((e) => e.name !== 'block')
    .sort((a, b) => a.x - b.x)
    .map((e) => display(e.name));
  if (routes.length === 0) return [];
  const motion = play.players.some((p) => p.actions.some((a) => a.type === 'motion'));
  const prefix = [play.formation.trim(), motion ? 'Motion' : ''].filter(Boolean).join(' ');
  const withPrefix = (s: string): string => (prefix ? `${prefix} ${s}` : s);
  const bases = [...findConcepts(play).slice(0, 2).map(withPrefix), withPrefix(routes.join('-'))];
  const taken = new Set(takenNames.map((n) => n.trim().toLowerCase()));
  const out: string[] = [];
  for (const base of bases) {
    const name = unique(base, taken);
    if (!out.includes(name)) out.push(name);
    if (out.length === 3) break;
  }
  return out;
}
