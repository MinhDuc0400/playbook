/**
 * Teams against the real server app (T14.I3): the browser API client's team calls and the sync engine's
 * space-removal path talking to server/http over an in-memory PGlite database, instead of the fake API. Proves the
 * two sides agree on shapes and status codes (FR-TEAM-01, FR-TEAM-02) and that a removed member keeps unpushed team
 * work (FR-TEAM-02, FR-SYNC-07).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type SessionUser } from '@/api/contract';
import { API } from '@/api/routes';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { listOutbox } from '@/db/outbox';
import { playsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { makePlay } from '@/db/__tests__/fixtures';
import { errorText } from '@/features/team/teamActions';
import { t } from '@/i18n/vi';
import { useSyncStore } from '@/store/syncStore';
import { records } from '../../../server/db/schema';
import { createTestApp, signIn, type TestApp } from '../../../server/test/client';
import { ApiHttpError, createApiClient, type AppApi } from '../apiClient';
import { createSyncEngine, type SyncNotice } from '../engine';
import { refreshSession, resetSession } from '../session';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(), signIn: { social: vi.fn() } }),
}));

const OWNER: SessionUser = { id: 'u-owner', name: 'Owner Coach', email: 'owner@example.com' };
const MEMBER: SessionUser = { id: 'u-member', name: 'Member Coach', email: 'member@example.com' };
const OUTSIDER: SessionUser = { id: 'u-out', name: 'Outsider', email: 'out@example.com' };

let server: TestApp;
/** `<METHOD> <path>` → HTTP status, for every call any client made (latest wins). */
let statuses: Map<string, number>;
let seq = 0;

/** The browser client over the in-process server app, signed in as `user`; records each response status. */
async function clientFor(user: SessionUser): Promise<AppApi> {
  const cookie = await signIn(server.app, user);
  return createApiClient(async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('cookie', cookie);
    const res = await server.app(new Request(`http://localhost${String(input)}`, { ...init, headers }));
    statuses.set(`${init?.method ?? 'GET'} ${String(input)}`, res.status);
    return res;
  });
}

function route(key: keyof typeof API, params: Record<string, string>): string {
  let r: string = API[key];
  for (const [k, v] of Object.entries(params)) r = r.replace(`:${k}`, encodeURIComponent(v));
  return r;
}

async function httpError(p: Promise<unknown>): Promise<ApiHttpError> {
  const e: unknown = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (!(e instanceof ApiHttpError)) throw new Error(`expected an ApiHttpError, got ${String(e)}`);
  return e;
}

function tokenOf(url: string): string {
  const m = /\/join\/([^/]+)$/.exec(url);
  if (!m?.[1]) throw new Error(`no token in ${url}`);
  return m[1];
}

beforeEach(async () => {
  await resetDb();
  resetSession();
  setActiveSpaceId(LOCAL_SPACE_ID);
  useSyncStore.getState().reset();
  seq = 0;
  statuses = new Map();
  server = await createTestApp();
});

describe('team routes against the real server', () => {
  it('T14.I3 the client reads every real team response: 201 create, arrays, 204s, 403 / 404, 410 gone', async () => {
    const owner = await clientFor(OWNER);
    const member = await clientFor(MEMBER);
    const outsider = await clientFor(OUTSIDER);

    // create: 201 with the new space (role owner)
    const team = await owner.createTeam('  Đội Thử  ');
    expect(team).toEqual({
      id: expect.any(String),
      kind: 'team',
      name: 'Đội Thử',
      role: 'owner',
      ownerId: OWNER.id,
    });
    expect(statuses.get(route('createTeam', {}))).toBe(201);
    expect((await httpError(owner.createTeam('   '))).status).toBe(400);

    // members: an array of MemberInfo
    expect(await owner.members(team.id)).toEqual([
      { userId: OWNER.id, name: OWNER.name, role: 'owner', joinedAt: expect.any(String) },
    ]);

    // invite: 201, the URL once; the list never carries it
    const invite = await owner.createInvite(team.id);
    expect(statuses.get(route('createInvite', { id: team.id }))).toBe(201);
    expect(invite.url).toMatch(/^http:\/\/localhost\/join\/[A-Za-z0-9_-]{43}$/);
    expect(invite.uses).toBe(0);
    expect(Date.parse(invite.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    const listed = await owner.listInvites(team.id);
    expect(listed).toEqual([{ id: invite.id, expiresAt: invite.expiresAt, uses: 0 }]);
    expect(listed[0]).not.toHaveProperty('url');
    const token = tokenOf(invite.url);

    // join: preview, accept (role member), accepting again changes nothing
    expect(await member.previewInvite(token)).toEqual({
      teamName: 'Đội Thử',
      spaceId: team.id,
      alreadyMember: false,
    });
    expect(await member.acceptInvite(token)).toEqual({ ...team, role: 'member' });
    expect(await member.previewInvite(token)).toMatchObject({ alreadyMember: true });
    expect(await member.acceptInvite(token)).toMatchObject({ role: 'member' });
    expect((await owner.listInvites(team.id))[0]?.uses).toBe(1);
    expect((await member.me())?.spaces).toContainEqual({ ...team, role: 'member' });
    expect((await member.members(team.id)).map((m) => [m.userId, m.role])).toEqual([
      [OWNER.id, 'owner'],
      [MEMBER.id, 'member'],
    ]);

    // owner actions by a member: 403; anything by a non-member: 404
    for (const call of [
      member.createInvite(team.id),
      member.listInvites(team.id),
      member.renameTeam(team.id, 'Nope'),
      member.deleteTeam(team.id),
      member.removeMember(team.id, OWNER.id),
    ]) {
      const e = await httpError(call);
      expect([e.status, e.code]).toEqual([403, 'forbidden']);
      expect(errorText(e)).toBe(t.team.errors.forbidden);
    }
    for (const call of [outsider.members(team.id), outsider.leave(team.id), outsider.createInvite(team.id)]) {
      const e = await httpError(call);
      expect([e.status, e.code]).toEqual([404, 'not-found']);
    }

    // rename (200 with a body the client ignores); the owner can neither leave nor be removed: 409
    await owner.renameTeam(team.id, 'Đội Mới');
    expect(statuses.get(route('renameTeam', { id: team.id }))).toBe(200);
    expect((await member.me())?.spaces).toContainEqual({ ...team, name: 'Đội Mới', role: 'member' });
    const ownerLeaves = await httpError(owner.leave(team.id));
    expect([ownerLeaves.status, errorText(ownerLeaves, 'leave')]).toEqual([
      409,
      t.team.errors.ownerCannotLeave,
    ]);
    expect((await httpError(owner.removeMember(team.id, OWNER.id))).status).toBe(409);

    // remove: 204; the removed member is a non-member (404) and the team leaves their spaces
    await owner.removeMember(team.id, MEMBER.id);
    expect(statuses.get(route('removeMember', { id: team.id, userId: MEMBER.id }))).toBe(204);
    expect((await httpError(member.members(team.id))).status).toBe(404);
    expect((await member.me())?.spaces.map((s) => s.id)).not.toContain(team.id);

    // a removed member can rejoin with a link that is still valid
    expect(await member.acceptInvite(token)).toMatchObject({ id: team.id, role: 'member' });
    expect((await owner.listInvites(team.id))[0]?.uses).toBe(2);

    // leave: 204
    await member.leave(team.id);
    expect(statuses.get(route('leave', { id: team.id }))).toBe(204);

    // revoke: 204, then the link is gone (410) for preview and accept; the list drops it
    await owner.revokeInvite(team.id, invite.id);
    expect(statuses.get(route('revokeInvite', { id: team.id, inviteId: invite.id }))).toBe(204);
    for (const call of [member.previewInvite(token), member.acceptInvite(token)]) {
      const e = await httpError(call);
      expect([e.status, e.code, errorText(e, 'join')]).toEqual([410, 'gone', t.team.join.gone]);
    }
    expect(await owner.listInvites(team.id)).toEqual([]);
    const unknown = await httpError(member.previewInvite('x'.repeat(43)));
    expect([unknown.status, errorText(unknown, 'join')]).toEqual([404, t.team.join.notFound]);

    // delete: 204, then the team is gone for its owner too (404) and leaves the owner's spaces
    await owner.deleteTeam(team.id);
    expect(statuses.get(route('deleteTeam', { id: team.id }))).toBe(204);
    expect((await httpError(owner.members(team.id))).status).toBe(404);
    expect((await owner.me())?.spaces.map((s) => s.id)).not.toContain(team.id);
  });
});

describe('member removal against the real server', () => {
  it('T14.I3 a removed member with a pending team edit drops the team on the next sync and keeps the edit as "(bản của tôi)"', async () => {
    const owner = await clientFor(OWNER);
    const member = await clientFor(MEMBER);
    const team = await owner.createTeam('Đội Gỡ');
    const token = tokenOf((await owner.createInvite(team.id)).url);
    await member.acceptInvite(token);

    // the member's device: signed in, team pulled, one own play pushed into the team
    const session = await refreshSession(member);
    expect(session.status).toBe('signed-in');
    const personal = (await member.me())?.spaces.find((s) => s.kind === 'personal')?.id as string;
    const notices: SyncNotice[] = [];
    const engine = createSyncEngine({
      api: member,
      now: () => 9000,
      newId: () => `Copy${String(++seq).padStart(17, '0')}`,
      notify: (n) => notices.push(n),
    });
    expect((await engine.syncNow()).ok).toBe(true);
    setActiveSpaceId(team.id);
    const playId = 'Teamplay0000000000001';
    await playsRepo.put(makePlay(playId, { name: 'Trips' }));
    expect(await engine.syncNow()).toMatchObject({ ok: true, pushed: 1, conflicts: 0 });
    expect((await getDb().plays.get(playId))?.createdBy).toBe(MEMBER.id); // stamped by the server, pulled back

    // an edit not pushed yet when the owner removes the member
    const stored = await getDb().plays.get(playId);
    await playsRepo.put({ ...(stored as NonNullable<typeof stored>), name: 'Trips Pending' });
    expect(await listOutbox()).toHaveLength(1);
    await owner.removeMember(team.id, MEMBER.id);

    notices.length = 0;
    const out = await engine.syncNow();

    expect(out).toMatchObject({ ok: true });
    expect(notices).toContainEqual({ kind: 'space-removed', names: ['Đội Gỡ'] });
    expect(notices).toContainEqual({ kind: 'own-copy', names: ['Trips Pending (bản của tôi)'] });
    expect(notices.filter((n) => n.kind === 'rejected')).toEqual([]); // the not-member refusal is quiet
    const db = getDb();
    expect(await db.plays.where('spaceId').equals(team.id).count()).toBe(0);
    expect(await db.spaces.get(team.id)).toBeUndefined();
    expect(getActiveSpaceId()).toBe(personal);
    const mine = await db.plays.where('spaceId').equals(personal).toArray();
    expect(mine.map((p) => [p.name, p.originId, p.syncError])).toEqual([
      ['Trips Pending (bản của tôi)', playId, undefined],
    ]);
    expect((await listOutbox()).map((r) => [r.spaceId, r.op, r.baseVersion])).toEqual([
      [personal, 'put', null],
    ]);

    // the copy goes up on the next run; the team play on the server is as it was before the edit
    expect(await engine.syncNow()).toMatchObject({ ok: true, pushed: 1 });
    expect(await listOutbox()).toEqual([]);
    const rows = await server.db.select().from(records);
    const names = rows.map((r) => [r.spaceId, (r.data as { name?: string }).name]);
    expect(names).toContainEqual([team.id, 'Trips']);
    expect(names).toContainEqual([personal, 'Trips Pending (bản của tôi)']);
    expect(names).not.toContainEqual([team.id, 'Trips Pending']);
  });
});
