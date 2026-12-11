/**
 * In-memory fake of the sync server for frontend tests (Tasks 14.13+). Mirrors the push/pull rules of
 * Tasks 14.11/14.12 for a single signed-in user, and the team, member and invite rules of Tasks 14.17/14.18:
 * a non-member gets 404, a member doing an owner action 403, the owner cannot leave (409), an expired or revoked
 * invite 410, accepting twice changes nothing. `state.spaces` is the signed-in user's view (with role); team
 * write rights on push go through `canWriteRecord` with that role. Delete of an unknown record with a null base is reported as accepted with `version: 0` (accepted, nothing stored; no version is issued). Skips: Zod data validation (`invalid` is never returned) and
 * schemaVersion gating. References: matchups must point at existing, live plays in the same space.
 *
 * Shares (Task 14.24, the share backend rules): create needs a space I belong to (else 404, checked first), a title of 1–100
 * characters after trimming, 1–500 ids (`install`: exactly one), every id a live record of the right kind
 * (else 400) in that space (a record of another space 403); it returns 201 with `url = https://flagbook.test/s/<id>`.
 * `myShares` lists my non-revoked shares in spaces I still belong to, newest first. Revoke: creator or space owner,
 * idempotent; another member 403; non-member or unknown id 404. Deleting a team revokes its shares.
 */
import type {
  InviteInfo,
  MemberInfo,
  PushChange,
  RecordKind,
  PushRequest,
  PushResponse,
  PullRequest,
  PullResponse,
  ServerRecord,
  SessionUser,
  ShareInfo,
  SpaceInfo,
  SpaceRole,
} from '@/api/contract';
import { canWriteRecord } from '@/api/permissions';
import { API } from '@/api/routes';
import { ApiHttpError, type AppApi, type CreateShareInput } from '../apiClient';

export interface FakeTeam {
  id: string;
  name: string;
  ownerId: string;
  members: MemberInfo[];
  deleted: boolean;
}

export interface FakeInvite {
  id: string;
  token: string;
  spaceId: string;
  expiresAt: number;
  revoked: boolean;
  uses: number;
}

export interface FakeShare extends ShareInfo {
  revoked: boolean;
}

export interface FakeServerState {
  user: SessionUser | null;
  spaces: SpaceInfo[];
  records: Map<string, ServerRecord>;
  counter: number;
  pageSize: number;
  /** Team details (members of every user). A team in `spaces` without an entry gets one on first use. */
  teams: Map<string, FakeTeam>;
  invites: FakeInvite[];
  /** Every share of every user, in creation order. */
  shares: FakeShare[];
  now: () => number;
}

export interface FakeApiOptions {
  user?: SessionUser;
  /** Max records per pull page (default 500). */
  pageSize?: number;
  /** Clock for invite expiry (default Date.now). */
  now?: () => number;
}

export interface SeedTeam {
  id: string;
  name: string;
  ownerId?: string;
  /** The signed-in user's role; `null` = not a member. Default 'owner'. */
  role?: SpaceRole | null;
  /** Members besides the signed-in user (the owner is added when it is someone else). */
  others?: MemberInfo[];
}

export type FakeApi = AppApi & {
  state: FakeServerState;
  /**
   * The same fake behind a `fetch` (for `createApiClient(fake.fetch)`): routes from `API`, JSON bodies, errors as
   * `ApiError` bodies with their status, and the server's CSRF guard (a non-GET without a JSON content type → 415).
   */
  fetch: typeof fetch;
  seedTeam(t: SeedTeam): FakeTeam;
  seedInvite(spaceId: string, over?: Partial<FakeInvite>): FakeInvite;
  /** A server record as a push would leave it (version from the counter, created by me unless given). */
  seedRecord(r: Pick<ServerRecord, 'id' | 'kind' | 'spaceId'> & Partial<ServerRecord>): ServerRecord;
  /** A share in any space, by anyone (no checks); defaults: kind 'plays', created now by me. */
  seedShare(over: Pick<FakeShare, 'spaceId'> & Partial<FakeShare>): FakeShare;
};

const SHARE_TITLE_MAX = 100;
const SHARE_RECORDS_MAX = 500;

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const JOINED_AT = '2026-12-01T00:00:00.000Z';

export function createFakeApi(opts: FakeApiOptions = {}): FakeApi {
  const user = opts.user ?? { id: 'u1', name: 'Coach', email: 'coach@example.com' };
  const state: FakeServerState = {
    user,
    spaces: [{ id: `sp-${user.id}`, kind: 'personal', name: user.name, role: 'owner', ownerId: user.id }],
    records: new Map(),
    counter: 0,
    pageSize: opts.pageSize ?? 500,
    teams: new Map(),
    invites: [],
    shares: [],
    now: opts.now ?? Date.now,
  };
  let seq = 0;

  const asMember = (u: SessionUser, role: SpaceRole): MemberInfo => ({
    userId: u.id,
    name: u.name,
    ...(u.image ? { image: u.image } : {}),
    role,
    joinedAt: JOINED_AT,
  });

  function signedIn(): SessionUser {
    if (!state.user) throw new ApiHttpError(401, 'unauthorized');
    return state.user;
  }

  /** The team behind a space of the signed-in user's view (created from the view when missing). */
  function teamOf(space: SpaceInfo): FakeTeam {
    let team = state.teams.get(space.id);
    if (!team) {
      team = {
        id: space.id,
        name: space.name,
        ownerId: space.ownerId,
        members: [asMember(signedIn(), space.role)],
        deleted: false,
      };
      state.teams.set(space.id, team);
    }
    return team;
  }

  /** A live team the signed-in user belongs to, else 404 (a non-member never learns the team exists). */
  function memberTeam(spaceId: string): { space: SpaceInfo; team: FakeTeam } {
    signedIn();
    const space = state.spaces.find((s) => s.id === spaceId && s.kind === 'team');
    const team = space ? teamOf(space) : undefined;
    if (!space || !team || team.deleted) throw new ApiHttpError(404, 'not-found');
    return { space, team };
  }

  function ownerTeam(spaceId: string): { space: SpaceInfo; team: FakeTeam } {
    const found = memberTeam(spaceId);
    if (found.space.role !== 'owner') throw new ApiHttpError(403, 'forbidden');
    return found;
  }

  function validName(name: string): string {
    const n = name.trim();
    if (n.length < 1 || n.length > 60) throw new ApiHttpError(400, 'bad-request');
    return n;
  }

  /** A usable invite: unknown → 404, revoked, expired or team deleted → 410. */
  function liveInvite(token: string): { invite: FakeInvite; team: FakeTeam } {
    signedIn();
    const invite = state.invites.find((i) => i.token === token);
    const team = invite ? state.teams.get(invite.spaceId) : undefined;
    if (!invite || !team) throw new ApiHttpError(404, 'not-found');
    if (invite.revoked || invite.expiresAt <= state.now() || team.deleted)
      throw new ApiHttpError(410, 'gone');
    return { invite, team };
  }

  function seedInvite(spaceId: string, over: Partial<FakeInvite> = {}): FakeInvite {
    const n = ++seq;
    const invite: FakeInvite = {
      id: `inv-${n}`,
      token: `tok-${n}`,
      spaceId,
      expiresAt: state.now() + INVITE_TTL_MS,
      revoked: false,
      uses: 0,
      ...over,
    };
    state.invites.push(invite);
    return invite;
  }

  const isMember = (spaceId: string): boolean => state.spaces.some((s) => s.id === spaceId);

  function seedShare(over: Pick<FakeShare, 'spaceId'> & Partial<FakeShare>): FakeShare {
    const id = over.id ?? `shr-${++seq}`;
    const share: FakeShare = {
      id,
      title: 'Share',
      kind: 'plays',
      recordIds: [],
      createdBy: state.user?.id ?? user.id,
      createdAt: new Date(state.now()).toISOString(),
      url: `https://flagbook.test/s/${id}`,
      revoked: false,
      ...over,
    };
    state.shares.push(share);
    return share;
  }

  const publicInfo = ({ revoked: _r, ...info }: FakeShare): ShareInfo => ({
    ...info,
    recordIds: [...info.recordIds],
  });

  /** Checks a create as the server does: membership first (404), then the body (400), then records (400 / 403). */
  function checkShare(b: CreateShareInput): string {
    signedIn();
    const space = state.spaces.find((s) => s.id === b.spaceId);
    const team = space?.kind === 'team' ? teamOf(space) : undefined;
    if (!space || team?.deleted) throw new ApiHttpError(404, 'not-found');
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (title.length < 1 || title.length > SHARE_TITLE_MAX) throw new ApiHttpError(400, 'bad-request');
    const ids = Array.isArray(b.recordIds) ? b.recordIds : [];
    if (ids.length === 0 || ids.length > SHARE_RECORDS_MAX || ids.some((id) => typeof id !== 'string'))
      throw new ApiHttpError(400, 'bad-request');
    if (b.kind !== 'plays' && b.kind !== 'install') throw new ApiHttpError(400, 'bad-request');
    if (b.kind === 'install' && ids.length !== 1) throw new ApiHttpError(400, 'bad-request');
    const want: RecordKind = b.kind === 'install' ? 'install' : 'play';
    for (const id of ids) {
      const r = state.records.get(id);
      if (!r || r.deleted) throw new ApiHttpError(400, 'bad-request');
      if (r.spaceId !== b.spaceId) throw new ApiHttpError(403, 'forbidden');
      if (r.kind !== want) throw new ApiHttpError(400, 'bad-request');
    }
    return title;
  }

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

  const api: Omit<FakeApi, 'fetch'> = {
    state,
    seedTeam(t: SeedTeam): FakeTeam {
      const me = signedIn();
      const role = t.role === undefined ? 'owner' : t.role;
      const ownerId = t.ownerId ?? (role === 'owner' ? me.id : 'owner-1');
      const members: MemberInfo[] = [];
      if (ownerId !== me.id && !(t.others ?? []).some((m) => m.userId === ownerId))
        members.push({ userId: ownerId, name: 'Owner', role: 'owner', joinedAt: JOINED_AT });
      if (role) members.push(asMember(me, role));
      members.push(...(t.others ?? []));
      const team: FakeTeam = { id: t.id, name: t.name, ownerId, members, deleted: false };
      state.teams.set(t.id, team);
      if (role) state.spaces.push({ id: t.id, kind: 'team', name: t.name, role, ownerId });
      return team;
    },
    seedInvite,
    seedShare,
    seedRecord(r): ServerRecord {
      const rec: ServerRecord = {
        data: {},
        schemaVersion: 1,
        originId: null,
        createdBy: state.user?.id ?? user.id,
        deleted: false,
        ...r,
        version: r.version ?? ++state.counter,
      };
      state.records.set(rec.id, rec);
      return rec;
    },
    async createShare(b: CreateShareInput): Promise<ShareInfo> {
      const title = checkShare(b);
      return publicInfo(
        seedShare({
          spaceId: b.spaceId,
          kind: b.kind,
          recordIds: [...b.recordIds],
          title,
          createdBy: signedIn().id,
        }),
      );
    },
    async myShares(): Promise<ShareInfo[]> {
      const me = signedIn();
      return state.shares
        .filter((sh) => sh.createdBy === me.id && !sh.revoked && isMember(sh.spaceId))
        .reverse()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(publicInfo);
    },
    async revokeShare(id: string): Promise<void> {
      const me = signedIn();
      const share = state.shares.find((sh) => sh.id === id);
      const space = share ? state.spaces.find((s) => s.id === share.spaceId) : undefined;
      if (!share || !space) throw new ApiHttpError(404, 'not-found');
      if (share.createdBy !== me.id && space.role !== 'owner') throw new ApiHttpError(403, 'forbidden');
      share.revoked = true;
    },
    async createTeam(name: string): Promise<SpaceInfo> {
      const me = signedIn();
      const n = validName(name);
      const id = `team-${++seq}`;
      state.teams.set(id, { id, name: n, ownerId: me.id, members: [asMember(me, 'owner')], deleted: false });
      const space: SpaceInfo = { id, kind: 'team', name: n, role: 'owner', ownerId: me.id };
      state.spaces.push(space);
      return { ...space };
    },
    async renameTeam(spaceId: string, name: string): Promise<void> {
      const { team } = ownerTeam(spaceId);
      const n = validName(name);
      team.name = n;
      state.spaces = state.spaces.map((s) => (s.id === spaceId ? { ...s, name: n } : s));
    },
    async deleteTeam(spaceId: string): Promise<void> {
      const { team } = ownerTeam(spaceId);
      team.deleted = true;
      for (const i of state.invites) if (i.spaceId === spaceId) i.revoked = true;
      for (const sh of state.shares) if (sh.spaceId === spaceId) sh.revoked = true;
      state.spaces = state.spaces.filter((s) => s.id !== spaceId);
    },
    async members(spaceId: string): Promise<MemberInfo[]> {
      return memberTeam(spaceId).team.members.map((m) => ({ ...m }));
    },
    async removeMember(spaceId: string, userId: string): Promise<void> {
      const { team } = ownerTeam(spaceId);
      if (userId === team.ownerId) throw new ApiHttpError(409, 'conflict');
      if (!team.members.some((m) => m.userId === userId)) throw new ApiHttpError(404, 'not-found');
      team.members = team.members.filter((m) => m.userId !== userId);
    },
    async leave(spaceId: string): Promise<void> {
      const me = signedIn();
      const { space, team } = memberTeam(spaceId);
      if (space.role === 'owner') throw new ApiHttpError(409, 'conflict');
      team.members = team.members.filter((m) => m.userId !== me.id);
      state.spaces = state.spaces.filter((s) => s.id !== spaceId);
    },
    async createInvite(spaceId: string): Promise<InviteInfo> {
      ownerTeam(spaceId);
      const inv = seedInvite(spaceId);
      return {
        id: inv.id,
        url: `https://flagbook.test/join/${inv.token}`,
        expiresAt: new Date(inv.expiresAt).toISOString(),
        uses: inv.uses,
      };
    },
    /** As the server: `url` is '' in the list (the token only leaves the server once, on create). */
    async listInvites(spaceId: string): Promise<InviteInfo[]> {
      ownerTeam(spaceId);
      const now = state.now();
      return state.invites
        .filter((i) => i.spaceId === spaceId && !i.revoked && i.expiresAt > now)
        .map((i) => ({ id: i.id, url: '', expiresAt: new Date(i.expiresAt).toISOString(), uses: i.uses }));
    },
    async revokeInvite(spaceId: string, inviteId: string): Promise<void> {
      ownerTeam(spaceId);
      const inv = state.invites.find((i) => i.id === inviteId && i.spaceId === spaceId);
      if (!inv) throw new ApiHttpError(404, 'not-found');
      inv.revoked = true;
    },
    async previewInvite(token: string) {
      const { team } = liveInvite(token);
      return { teamName: team.name, spaceId: team.id, alreadyMember: isMember(team.id) };
    },
    async acceptInvite(token: string): Promise<SpaceInfo> {
      const me = signedIn();
      const { invite, team } = liveInvite(token);
      const mine = state.spaces.find((s) => s.id === team.id);
      if (mine) return { ...mine };
      team.members.push(asMember(me, 'member'));
      const space: SpaceInfo = {
        id: team.id,
        kind: 'team',
        name: team.name,
        role: 'member',
        ownerId: team.ownerId,
      };
      state.spaces.push(space);
      invite.uses += 1;
      return { ...space };
    },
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
  return { ...api, fetch: fakeFetch(api) };
}

const STATUS: Record<string, number> = {
  createTeam: 201,
  createInvite: 201,
  createShare: 201,
};

/** `fetch` over the fake: matches `METHOD /path/:param` routes of `API`, calls the method with params + body. */
function fakeFetch(api: Omit<FakeApi, 'fetch'>): typeof fetch {
  const routes = Object.entries(API).map(([key, route]) => {
    const [method, path] = route.split(' ') as [string, string];
    const names: string[] = [];
    const re = new RegExp(
      `^${path.replace(/:([a-zA-Z]+)/g, (_m, n: string) => {
        names.push(n);
        return '([^/]+)';
      })}$`,
    );
    return { key, method, re, names };
  });
  const respond = (status: number, body?: unknown): Response =>
    body === undefined
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  return async (input, init) => {
    const url = new URL(String(input), 'http://fake.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    const contentType = new Headers(init?.headers).get('content-type') ?? '';
    if (method !== 'GET' && !contentType.includes('application/json'))
      return respond(415, { error: 'unsupported-media-type' });
    let body: Record<string, unknown> = {};
    if (method !== 'GET') {
      try {
        body = JSON.parse(String(init?.body ?? '')) as Record<string, unknown>;
      } catch {
        return respond(400, { error: 'bad-request' });
      }
    }
    const hit = routes
      .filter((r) => r.method === method)
      .map((r) => ({ r, m: r.re.exec(url.pathname) }))
      .find((x) => x.m);
    if (!hit) return respond(404, { error: 'not-found' });
    const p = Object.fromEntries(hit.r.names.map((n, i) => [n, decodeURIComponent(hit.m![i + 1]!)]));
    const id = p.id ?? '';
    const name = typeof body.name === 'string' ? body.name : '';
    try {
      const out: unknown = await (async () => {
        switch (hit.r.key) {
          case 'me': {
            const me = await api.me();
            if (!me) throw new ApiHttpError(401, 'unauthorized');
            return me;
          }
          case 'push':
            return api.push(body as unknown as PushRequest);
          case 'pull':
            return api.pull(body as unknown as PullRequest);
          case 'createTeam':
            return api.createTeam(name);
          case 'renameTeam':
            return api.renameTeam(id, name);
          case 'deleteTeam':
            return api.deleteTeam(id);
          case 'members':
            return api.members(id);
          case 'removeMember':
            return api.removeMember(id, p.userId ?? '');
          case 'leave':
            return api.leave(id);
          case 'createInvite':
            return api.createInvite(id);
          case 'listInvites':
            return api.listInvites(id);
          case 'revokeInvite':
            return api.revokeInvite(id, p.inviteId ?? '');
          case 'previewInvite':
            return api.previewInvite(p.token ?? '');
          case 'acceptInvite':
            return api.acceptInvite(p.token ?? '');
          case 'createShare':
            return api.createShare(body as unknown as CreateShareInput);
          case 'myShares':
            return api.myShares();
          case 'revokeShare':
            return api.revokeShare(id);
          default:
            throw new ApiHttpError(404, 'not-found');
        }
      })();
      return respond(out === undefined ? 204 : (STATUS[hit.r.key] ?? 200), out);
    } catch (e) {
      if (e instanceof ApiHttpError) return respond(e.status, { error: e.code });
      throw e;
    }
  };
}
