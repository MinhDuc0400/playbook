/**
 * In-memory fake of the sync server for frontend tests (Tasks 14.13+). Mirrors the push/pull rules of
 * Tasks 14.11/14.12 for a single user. Delete of an unknown record with a null base is reported as accepted with `version: 0` (accepted, nothing stored; no version is issued). Skips: Zod data validation (`invalid` is never returned) and
 * schemaVersion gating. References: matchups must point at existing, live plays in the same space.
 */
import type {
  PushChange,
  RecordKind,
  PushRequest,
  PushResponse,
  PullRequest,
  PullResponse,
  ServerRecord,
  SessionUser,
  SpaceInfo,
} from '@/api/contract';
import { canWriteRecord } from '@/api/permissions';
import { ApiHttpError, type ApiClient } from '../apiClient';

export interface FakeServerState {
  user: SessionUser | null;
  spaces: SpaceInfo[];
  records: Map<string, ServerRecord>;
  counter: number;
  pageSize: number;
}

export interface FakeApiOptions {
  user?: SessionUser;
  /** Max records per pull page (default 500). */
  pageSize?: number;
}

export function createFakeApi(opts: FakeApiOptions = {}): ApiClient & { state: FakeServerState } {
  const user = opts.user ?? { id: 'u1', name: 'Coach', email: 'coach@example.com' };
  const state: FakeServerState = {
    user,
    spaces: [{ id: `sp-${user.id}`, kind: 'personal', name: user.name, role: 'owner', ownerId: user.id }],
    records: new Map(),
    counter: 0,
    pageSize: opts.pageSize ?? 500,
  };

  /** Every reference of a put: [target id, expected kind]. Settings reference nothing. */
  function refsOf(c: PushChange): [string, RecordKind][] {
    if (c.op !== 'put') return [];
    const d = (c.data ?? {}) as Record<string, unknown>;
    const out: [string, RecordKind][] = [];
    const add = (id: unknown, kind: RecordKind): void => {
      if (typeof id === 'string') out.push([id, kind]);
    };
    if (c.kind === 'matchup') {
      add(d.offensePlayId, 'play');
      add(d.defensePlayId, 'play');
      add(d.offenseLineupId, 'lineup');
      add(d.defenseLineupId, 'lineup');
    } else if (c.kind === 'install') {
      for (const it of (d.items as { matchupId?: unknown }[] | undefined) ?? []) add(it.matchupId, 'matchup');
    } else if (c.kind === 'lineup') {
      for (const sl of (d.slots as { athleteId?: unknown }[] | undefined) ?? []) add(sl.athleteId, 'athlete');
    }
    return out;
  }

  /** A target must exist, be live, sit in the same space and have the expected kind. */
  function refMissing(c: PushChange): boolean {
    return refsOf(c).some(([id, kind]) => {
      const r = state.records.get(id);
      return !r || r.deleted || r.spaceId !== c.spaceId || r.kind !== kind;
    });
  }

  function applyOne(
    c: PushChange,
  ): { version: number } | 'noop' | { reason: PushResponse['rejected'][number] } {
    const reject = (reason: PushResponse['rejected'][number]['reason'], current?: ServerRecord) => ({
      reason: { id: c.id, reason, ...(current ? { current } : {}) },
    });
    const space = state.spaces.find((s) => s.id === c.spaceId);
    if (!space) return reject('not-member');
    const stored = state.records.get(c.id);
    if (stored && stored.spaceId !== c.spaceId) return reject('id-taken');
    if (
      !canWriteRecord({
        spaceKind: space.kind,
        role: space.role,
        userId: user.id,
        kind: c.kind,
        createdBy: stored?.createdBy,
      })
    )
      return reject('forbidden');
    if (refMissing(c)) return reject('missing-ref');
    if (stored) {
      if (c.op === 'put' && stored.deleted) return reject('deleted', stored);
      if (stored.version !== c.baseVersion) return reject('stale', stored);
    } else {
      // Unknown record: delete of null base is a no-op (no version handed out), non-null base is stale.
      if (c.op === 'delete') return c.baseVersion === null ? 'noop' : reject('stale');
      if (c.baseVersion !== null) return reject('stale');
    }
    const version = ++state.counter;
    state.records.set(c.id, {
      id: c.id,
      kind: c.kind,
      spaceId: c.spaceId,
      data: c.op === 'delete' ? null : (c.data ?? null),
      schemaVersion: 1,
      originId: c.originId ?? stored?.originId ?? null,
      createdBy: stored?.createdBy ?? user.id,
      version,
      deleted: c.op === 'delete',
    });
    return { version };
  }

  return {
    state,
    async me() {
      return state.user ? { user: state.user, spaces: state.spaces } : null;
    },
    async push(b: PushRequest): Promise<PushResponse> {
      if (!state.user) throw new ApiHttpError(401, 'unauthorized');
      if (b.changes.length > 200) throw new ApiHttpError(413, 'too-large');
      const out: PushResponse = { accepted: [], rejected: [] };
      for (const c of b.changes) {
        const r = applyOne(c);
        if (r === 'noop') out.accepted.push({ id: c.id, version: 0 });
        else if ('version' in r) out.accepted.push({ id: c.id, version: r.version });
        else out.rejected.push(r.reason);
      }
      return out;
    },
    async pull(b: PullRequest): Promise<PullResponse> {
      if (!state.user) throw new ApiHttpError(401, 'unauthorized');
      const ids = Object.keys(b.cursors).filter((id) => state.spaces.some((s) => s.id === id));
      const all = [...state.records.values()]
        .filter((r) => ids.includes(r.spaceId) && r.version > (b.cursors[r.spaceId] ?? 0))
        .sort((x, y) => x.version - y.version);
      const records = all.slice(0, state.pageSize);
      const cursors: Record<string, number> = {};
      for (const id of ids) cursors[id] = b.cursors[id] ?? 0;
      for (const r of records) cursors[r.spaceId] = Math.max(cursors[r.spaceId] ?? 0, r.version);
      return {
        spaces: state.spaces.filter((s) => ids.includes(s.id)),
        records,
        cursors,
        hasMore: all.length > records.length,
      };
    },
  };
}
