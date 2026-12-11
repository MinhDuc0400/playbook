/**
 * Sync engine against the real server app (T14.I2): the client API client, engine and first sign-in talking to
 * server/http over an in-memory PGlite database, instead of the fake API. Covers what the fake cannot prove:
 * data round-tripped through Zod validation and jsonb, and the real pull's cursor handling (FR-SYNC-05..07).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type PullRequest, type SessionUser } from '@/api/contract';
import { setActiveSpaceId } from '@/db/activeSpace';
import { listOutbox } from '@/db/outbox';
import { getDb, resetDb } from '@/db/schema';
import { ensureSeeded } from '@/db/seed/seed';
import { makeInstall, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { installsRepo, matchupsRepo, playsRepo, settingsRepo } from '@/db/repos';
import { useSyncStore } from '@/store/syncStore';
import { stripMeta } from '@/domain/spaces';
import { SCHEMA_VERSION } from '@/domain/types';
import { memberships, records, spaces } from '../../../server/db/schema';
import { createTestApp, signIn, type TestApp } from '../../../server/test/client';
import { createApiClient, OfflineError, type ApiClient } from '../apiClient';
import { createSyncEngine, type SyncNotice } from '../engine';
import { migrateLocalToPersonal } from '../firstSignIn';
import { refreshSession, resetSession } from '../session';
import { sameData, WRITE_ORDER } from '../local';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(), signIn: { social: vi.fn() } }),
}));

const USER: SessionUser = { id: 'u-real', name: 'Coach', email: 'real@example.com' };

let server: TestApp;
let api: ApiClient;
let pulls: PullRequest[];
let seq = 0;

/** The browser client over the in-process server app, signed in as USER; records every pull request. */
async function realApi(t: TestApp): Promise<ApiClient> {
  const cookie = await signIn(t.app, USER);
  const client = createApiClient(async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('cookie', cookie);
    return t.app(new Request(`http://localhost${String(input)}`, { ...init, headers }));
  });
  return {
    me: () => client.me(),
    push: (b) => client.push(b),
    pull: (b) => {
      pulls.push(structuredClone(b));
      return client.pull(b);
    },
  };
}

function engine(a: ApiClient, notices: SyncNotice[] = []) {
  return createSyncEngine({
    api: a,
    now: () => 5000,
    newId: () => `copy-${++seq}`,
    notify: (n) => notices.push(n),
  });
}

async function personalId(): Promise<string> {
  const me = await api.me();
  const p = me?.spaces.find((s) => s.kind === 'personal');
  if (!p) throw new Error('no personal space');
  return p.id;
}

async function localRecords(spaceId: string) {
  const db = getDb();
  const out = [];
  for (const t of WRITE_ORDER) out.push(...(await db[t].where('spaceId').equals(spaceId).toArray()));
  return out;
}

beforeEach(async () => {
  await resetDb();
  resetSession();
  setActiveSpaceId(LOCAL_SPACE_ID);
  useSyncStore.getState().reset();
  seq = 0;
  pulls = [];
  server = await createTestApp();
  api = await realApi(server);
  await refreshSession(api);
});

describe('sync against the real server', () => {
  it('round-trip: every migrated sample record comes back from push + pull deep-equal to what was pushed', async () => {
    const personal = await personalId();
    await ensureSeeded();
    expect(await migrateLocalToPersonal({ api, personalSpaceId: personal })).toBe('moved');
    expect(await listOutbox()).toEqual([]);
    const local = await localRecords(personal);
    expect(local.length).toBeGreaterThan(5);

    const res = await api.pull({ schemaVersion: SCHEMA_VERSION, cursors: {} });
    const byId = new Map(res.records.map((r) => [r.id, r]));
    for (const rec of local) {
      const r = byId.get(rec.id);
      expect(r, rec.id).toBeDefined();
      expect(r!.version).toBe(rec.version);
      // the comparison the engine's lost-response dedupe makes (conflicts.ts landedAlready)
      expect(sameData(stripMeta(rec), r!.data), `${rec.id} ${JSON.stringify(stripMeta(rec))}`).toBe(true);
    }
  });

  it('migrated space settings pass the server validation (no rejected notice)', async () => {
    const personal = await personalId();
    await ensureSeeded();
    await settingsRepo.update({ defaultFormat: '7v7' }); // local space settings, copied on first sign-in

    expect(await migrateLocalToPersonal({ api, personalSpaceId: personal })).toBe('moved');

    expect(useSyncStore.getState().notices).toEqual([]);
    expect(await listOutbox()).toEqual([]);
    const local = await getDb().spaceSettings.get(personal);
    expect(local).toMatchObject({ defaultFormat: '7v7', version: expect.any(Number) });
    const res = await api.pull({ schemaVersion: SCHEMA_VERSION, cursors: {} });
    const row = res.records.find((r) => r.id === `settings:${personal}`);
    expect(row).toMatchObject({ kind: 'settings', version: local!.version, deleted: false });
    expect(row!.data).toMatchObject({ defaultFormat: '7v7' });
  });

  it('lost push response: the retry is recognised as already landed, no "(xung đột)" copy', async () => {
    const personal = await personalId();
    setActiveSpaceId(personal);
    await ensureSeeded();
    await migrateLocalToPersonal({ api, personalSpaceId: personal });
    // an update and a create whose push lands on the server but whose response never arrives
    const [first] = await getDb().plays.where('spaceId').equals(personal).toArray();
    await playsRepo.put({ ...(first as NonNullable<typeof first>), name: 'Renamed' });
    await playsRepo.put(makePlay('Qwertyuiop0123456789z', { name: 'Brand new' }));
    let lost = 0;
    const flaky: ApiClient = {
      ...api,
      async push(b) {
        await api.push(b);
        lost++;
        throw new OfflineError();
      },
    };
    expect(await engine(flaky).syncNow()).toEqual({ ok: false, reason: 'offline' });
    expect(lost).toBe(1);
    expect(await listOutbox()).toHaveLength(2);

    const notices: SyncNotice[] = [];
    const out = await engine(api, notices).syncNow();

    // both changes come back `stale` (the server has them) and are resolved as accepted
    expect(out).toMatchObject({ ok: true, conflicts: 2 });
    expect(notices.filter((n) => n.kind === 'conflict-copy')).toEqual([]);
    expect(await listOutbox()).toEqual([]);
    const names = (await getDb().plays.where('spaceId').equals(personal).toArray()).map((p) => p.name);
    expect(names.filter((n) => n.includes('xung đột'))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['Renamed', 'Brand new']));
    const rows = await server.db.select().from(records);
    expect(rows.filter((r) => (r.data as { name?: string } | null)?.name?.includes('xung đột'))).toEqual([]);
  });

  it('T-SYNC-90 offline install edit, then a new matchup added to it: the server accepts both', async () => {
    const personal = await personalId();
    setActiveSpaceId(personal);
    await playsRepo.put(makePlay('Ord0000000000000play1', { name: 'O' }));
    await playsRepo.put(makePlay('Ord0000000000000play2', { name: 'D' }));
    await installsRepo.put(makeInstall('Ord0000000000install', [], { name: 'Install' }));
    expect(await engine(api).syncNow()).toMatchObject({ ok: true, conflicts: 0 });

    // offline edits: the install row (older seq) now references a matchup queued after it
    const install = async () => (await getDb().installs.get('Ord0000000000install'))!;
    await installsRepo.put({ ...(await install()), name: 'Install 2' });
    await matchupsRepo.put(
      makeMatchup('Ord00000000000match1', 'Ord0000000000000play1', 'Ord0000000000000play2', { name: 'M' }),
    );
    await installsRepo.put({
      ...(await install()),
      items: makeInstall('Ord0000000000install', ['Ord00000000000match1']).items,
    });

    const notices: SyncNotice[] = [];
    expect(await engine(api, notices).syncNow()).toMatchObject({ ok: true, pushed: 2, conflicts: 0 });

    expect(notices).toEqual([]);
    expect(await listOutbox()).toEqual([]);
    expect((await install()).syncError).toBeUndefined();
    const rows = await server.db.select().from(records);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get('Ord00000000000match1')).toMatchObject({ deleted: false, spaceId: personal });
    expect(byId.get('Ord0000000000install')!.data).toMatchObject({
      name: 'Install 2',
      items: [{ matchupId: 'Ord00000000000match1' }],
    });
  });

  it('cursors: every known space is sent, and a space with no cursor yet gets all its records', async () => {
    const personal = await personalId();
    setActiveSpaceId(personal);
    for (const n of [1, 2, 3])
      await playsRepo.put(makePlay(`Asdfghjkl012345678${n}zz`, { name: `Mine ${n}` }));
    expect((await engine(api).syncNow()).ok).toBe(true);
    const firstCursor = pulls.at(-1)!.cursors[personal];
    expect(firstCursor).toBe(0); // never pulled before

    // a team the user joins later, already holding records written before (lower versions than ours are fine)
    await server.db.insert(spaces).values({ id: 'team-x', kind: 'team', name: 'Đội X', ownerId: USER.id });
    await server.db.insert(memberships).values({ spaceId: 'team-x', userId: USER.id, role: 'owner' });
    const teamPlay = (id: string, name: string) => {
      const { spaceId: _s, ...data } = { ...makePlay(id, { name }), spaceId: 'team-x' };
      return {
        id,
        spaceId: 'team-x',
        kind: 'play' as const,
        data,
        schemaVersion: SCHEMA_VERSION,
        createdBy: USER.id,
        updatedBy: USER.id,
        version: 1,
      };
    };
    // version 1 is below the personal cursor: a cursor shared across spaces would skip it
    await server.db.insert(records).values(teamPlay('Team0000000000000001a', 'Team play'));
    await refreshSession(api);

    pulls = [];
    expect((await engine(api).syncNow()).ok).toBe(true);
    expect(pulls[0]!.cursors).toEqual({ [personal]: expect.any(Number), 'team-x': 0 });
    expect(pulls[0]!.cursors[personal]).toBeGreaterThan(1);
    const team = await getDb().plays.where('spaceId').equals('team-x').toArray();
    expect(team.map((p) => p.name)).toEqual(['Team play']);

    // the next pull sends both saved cursors and gets nothing new
    pulls = [];
    const again = await engine(api).syncNow();
    expect(again).toMatchObject({ ok: true, pulled: 0 });
    expect(pulls[0]!.cursors).toEqual({ [personal]: expect.any(Number), 'team-x': 1 });
  });
});
