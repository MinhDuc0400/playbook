/**
 * Copying records between spaces (FR-TEAM-03, FR-TEAM-04, spec "Copy rules"): the closure a record needs, matching
 * records across spaces by origin, planning a "new" or "update" copy, and re-keying ids with every reference
 * rewritten.
 * Pure TS: callers (repositories) apply the result.
 *
 * Cross-record references: matchup → offensePlayId, defensePlayId, offenseLineupId?, defenseLineupId?;
 * install → items[].matchupId; lineup → slots[].athleteId?. Play and athlete content hold none (slot ids,
 * progression, read plan keys and match-rule ids are local to the play).
 */
import type { RecordKind } from '@/api/contract';
import { KIND_OF_TABLE, type RecordMeta, type SpaceId, type SpaceTableName, type Stored } from './spaces';
import type { Athlete, ID, Install, Lineup, Matchup, Play } from './types';

export type RecordRef = { kind: 'play' | 'matchup' | 'install'; id: ID };

export interface SpaceRecords {
  plays: Stored<Play>[];
  matchups: Stored<Matchup>[];
  installs: Stored<Install>[];
  lineups: Stored<Lineup>[];
  athletes: Stored<Athlete>[];
}

export interface CopyPlan {
  create: SpaceRecords;
  reuse: Record<ID, ID>;
  topMatch?: ID;
  update: SpaceRecords;
  blocked: { kind: RecordKind; id: ID }[];
}

type Table = SpaceTableName;
type Row<T extends Table> = SpaceRecords[T][number];
type PerTable<V> = { [T in Table]: V };
type Resolve = (t: Table, id: ID) => ID;

const TABLES: readonly Table[] = ['plays', 'matchups', 'installs', 'lineups', 'athletes'];
const TABLE_OF_ROOT: Readonly<Record<RecordRef['kind'], Table>> = {
  play: 'plays',
  matchup: 'matchups',
  install: 'installs',
};

/** Copy of a record with its references to other records passed through `to`. */
const REWRITE: { [T in Table]: (r: Row<T>, to: Resolve) => Row<T> } = {
  plays: (p) => ({ ...p }),
  athletes: (a) => ({ ...a }),
  matchups: (m, to) => {
    const out = {
      ...m,
      offensePlayId: to('plays', m.offensePlayId),
      defensePlayId: to('plays', m.defensePlayId),
    };
    if (m.offenseLineupId !== undefined) out.offenseLineupId = to('lineups', m.offenseLineupId);
    if (m.defenseLineupId !== undefined) out.defenseLineupId = to('lineups', m.defenseLineupId);
    return out;
  },
  installs: (i, to) => ({
    ...i,
    items: i.items.map((it) => ({ ...it, matchupId: to('matchups', it.matchupId) })),
  }),
  lineups: (l, to) => ({
    ...l,
    slots: l.slots.map((s) =>
      s.athleteId === undefined ? { ...s } : { ...s, athleteId: to('athletes', s.athleteId) },
    ),
  }),
};

function emptyRecords(): SpaceRecords {
  return { plays: [], matchups: [], installs: [], lineups: [], athletes: [] };
}

/** Source id → id in the result, per table (ids are only unique within a table). */
function emptyMaps(): PerTable<Map<ID, ID>> {
  return {
    plays: new Map(),
    matchups: new Map(),
    installs: new Map(),
    lineups: new Map(),
    athletes: new Map(),
  };
}

function resolver(maps: PerTable<Map<ID, ID>>): Resolve {
  return (t, id) => maps[t].get(id) ?? id;
}

/** Calls `f` once per table with the table name as a type parameter, so rows and rewriters stay correlated. */
function eachTable(f: <T extends Table>(t: T) => void): void {
  for (const t of TABLES) f(t);
}

function rowsOf<T extends Table>(recs: SpaceRecords, t: T): Row<T>[] {
  return recs[t] as Row<T>[];
}

/** The record and everything it needs (install → matchups → 2 plays + lineups → athletes). Missing refs are skipped. */
export function collectClosure(root: RecordRef, src: SpaceRecords): SpaceRecords {
  const out = emptyRecords();
  const take = <T extends Table>(t: T, id: ID | undefined): Row<T> | undefined => {
    if (id === undefined || rowsOf(out, t).some((x) => x.id === id)) return undefined;
    const r = rowsOf(src, t).find((x) => x.id === id);
    if (r !== undefined) rowsOf(out, t).push(r);
    return r;
  };
  const lineup = (id: ID | undefined) =>
    take('lineups', id)?.slots.forEach((s) => take('athletes', s.athleteId));
  const matchup = (id: ID) => {
    const m = take('matchups', id);
    if (m === undefined) return;
    take('plays', m.offensePlayId);
    take('plays', m.defensePlayId);
    lineup(m.offenseLineupId);
    lineup(m.defenseLineupId);
  };
  if (root.kind === 'play') take('plays', root.id);
  else if (root.kind === 'matchup') matchup(root.id);
  else take('installs', root.id)?.items.forEach((it) => matchup(it.matchupId));
  return out;
}

/** The target record that is "the same" as `rec`: one is the other's origin, or both share an origin. */
export function findMatch(rec: RecordMeta & { id: ID }, target: (RecordMeta & { id: ID })[]): ID | undefined {
  return target.find(
    (t) =>
      rec.originId === t.id ||
      t.originId === rec.id ||
      (rec.originId !== undefined && rec.originId === t.originId),
  )?.id;
}

function setOrDelete<K extends 'createdBy' | 'originId' | 'version'>(
  o: RecordMeta,
  k: K,
  v: RecordMeta[K],
): void {
  if (v === undefined) delete o[k];
  else o[k] = v;
}

/**
 * Plans copying `root` and its closure into `targetSpaceId`.
 * - 'new': matched dependencies are reused; the rest (always including the root) are created with new ids.
 * - 'update': the root must have a match the user may write (throws otherwise). Matched records the user may write are overwritten in place (id,
 *   createdBy, originId, spaceId, createdAt and version of the match kept); unwritable ones are left as they are
 *   and listed in `blocked`. Unmatched records are created as in 'new'.
 * `reuse` maps source id → target id for every closure record that is referenced but not written. It is keyed by
 * source id only: ids are unique across kinds.
 * Copies are shallow; callers must not mutate the returned nested objects (they are shared with `src`).
 */
export function planCopy(a: {
  root: RecordRef;
  src: SpaceRecords;
  target: SpaceRecords;
  targetSpaceId: SpaceId;
  userId: string | undefined;
  mode: 'new' | 'update';
  canWrite: (r: RecordMeta & { kind: RecordKind }) => boolean;
  newId: () => ID;
  now: number;
}): CopyPlan {
  const closure = collectClosure(a.root, a.src);
  const plan: CopyPlan = { create: emptyRecords(), reuse: {}, update: emptyRecords(), blocked: [] };
  const maps = emptyMaps();
  const rootTable = TABLE_OF_ROOT[a.root.kind];
  const toCreate = emptyRecords();
  const toUpdate: PerTable<[RecordMeta, RecordMeta][]> = {
    plays: [],
    matchups: [],
    installs: [],
    lineups: [],
    athletes: [],
  };

  // Pass 1: decide each record and fill the id map, so pass 2 can rewrite references in any order.
  eachTable((t) => {
    const targetRows = rowsOf(a.target, t);
    for (const r of rowsOf(closure, t)) {
      const isRoot = t === rootTable && r.id === a.root.id;
      const matchId = findMatch(r, targetRows);
      if (isRoot) plan.topMatch = matchId;
      if (matchId === undefined || (a.mode === 'new' && isRoot)) {
        maps[t].set(r.id, a.newId());
        rowsOf(toCreate, t).push(r);
        continue;
      }
      maps[t].set(r.id, matchId);
      const match = targetRows.find((x) => x.id === matchId)!;
      if (a.mode === 'update') {
        if (a.canWrite({ ...match, kind: KIND_OF_TABLE[t] })) {
          toUpdate[t].push([r, match]);
          continue;
        }
        // Update is offered only when the root's match is writable; never plan a half-applied update.
        if (isRoot) throw new Error(`planCopy: may not write ${a.root.kind} ${matchId}, the match to update`);
        plan.blocked.push({ kind: KIND_OF_TABLE[t], id: matchId });
      }
      plan.reuse[r.id] = matchId;
    }
  });
  if (a.mode === 'update' && plan.topMatch === undefined) {
    throw new Error(`planCopy: update needs a match for ${a.root.kind} ${a.root.id} in the target space`);
  }

  // Pass 2: build the records with references rewritten.
  const to = resolver(maps);
  eachTable(<T extends Table>(t: T) => {
    const rewrite: (r: Row<T>, to: Resolve) => Row<T> = REWRITE[t];
    for (const r of rowsOf(toCreate, t)) {
      const out = rewrite(r, to);
      out.id = to(t, r.id);
      out.originId = r.id;
      out.spaceId = a.targetSpaceId;
      setOrDelete(out, 'createdBy', a.userId);
      out.createdAt = a.now;
      out.updatedAt = a.now;
      delete out.version;
      delete out.syncError;
      rowsOf(plan.create, t).push(out);
    }
    for (const [r, match] of toUpdate[t] as [Row<T>, Row<T>][]) {
      const out = rewrite(r, to);
      out.id = match.id;
      out.spaceId = match.spaceId;
      setOrDelete(out, 'createdBy', match.createdBy);
      setOrDelete(out, 'originId', match.originId);
      setOrDelete(out, 'version', match.version);
      out.createdAt = match.createdAt;
      out.updatedAt = a.now;
      delete out.syncError;
      rowsOf(plan.update, t).push(out);
    }
  });
  return plan;
}

const NANOID = /^[A-Za-z0-9_-]{21}$/;

/**
 * True for an id that can go to a synced space as it is: nanoid-shaped and not a built-in seed id. Seed ids
 * (`seed-…`) are fixed, so every user has the same ones; one of them is itself 21 characters long.
 */
export function isPortableId(id: string): boolean {
  return NANOID.test(id) && !id.startsWith('seed-');
}

/**
 * Gives a new id to every record whose id fails `keep` (default: `isPortableId`) and rewrites every
 * reference inside `recs`. References to ids outside `recs` stay as they are. Meta (incl. originId) is untouched.
 * `idMap` is old id → new id of the re-keyed records, keyed by source id only: ids are unique across kinds (if two
 * kinds did share an old id the last one would win there; the records themselves are still rewritten per kind).
 * Copies are shallow; callers must not mutate the returned nested objects (they are shared with `recs`).
 */
export function rekeyRecords(
  recs: SpaceRecords,
  newId: () => ID,
  keep: (id: ID) => boolean = isPortableId,
): { recs: SpaceRecords; idMap: Record<ID, ID> } {
  const maps = emptyMaps();
  const idMap: Record<ID, ID> = {};
  for (const t of TABLES) {
    for (const r of recs[t]) {
      if (keep(r.id) || maps[t].has(r.id)) continue;
      const id = newId();
      maps[t].set(r.id, id);
      idMap[r.id] = id;
    }
  }
  const to = resolver(maps);
  const out = emptyRecords();
  eachTable(<T extends Table>(t: T) => {
    const rewrite: (r: Row<T>, to: Resolve) => Row<T> = REWRITE[t];
    for (const r of rowsOf(recs, t)) rowsOf(out, t).push({ ...rewrite(r, to), id: to(t, r.id) });
  });
  return { recs: out, idMap };
}
