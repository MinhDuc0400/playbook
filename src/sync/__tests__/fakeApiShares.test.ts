import { describe, expect, it } from 'vitest';
import { ApiHttpError, createApiClient } from '../apiClient';
import { createFakeApi } from './fakeApi';

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };
const ME = 'sp-u1';

function setup() {
  let clock = Date.parse('2026-12-11T10:00:00Z');
  const fake = createFakeApi({ user: USER, now: () => clock });
  const api = createApiClient(fake.fetch);
  return { fake, api, tick: (ms: number) => (clock += ms) };
}

async function status(p: Promise<unknown>): Promise<number> {
  const e: unknown = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (!(e instanceof ApiHttpError)) throw new Error(`expected an ApiHttpError, got ${String(e)}`);
  return e.status;
}

describe('fake API shares (mirrors the share backend rules)', () => {
  it('create returns 201 ShareInfo with url /s/<id> and a trimmed title', async () => {
    const { fake, api } = setup();
    fake.seedRecord({ id: 'p1', kind: 'play', spaceId: ME });
    fake.seedRecord({ id: 'p2', kind: 'play', spaceId: ME });
    const res = await fake.fetch('/api/shares', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ spaceId: ME, kind: 'plays', recordIds: ['p1'], title: 'One' }),
    });
    expect(res.status).toBe(201);
    const s = await api.createShare({
      spaceId: ME,
      kind: 'plays',
      recordIds: ['p1', 'p2'],
      title: '  Two  ',
    });
    expect(s).toMatchObject({
      spaceId: ME,
      title: 'Two',
      kind: 'plays',
      recordIds: ['p1', 'p2'],
      createdBy: 'u1',
      createdAt: '2026-12-11T10:00:00.000Z',
    });
    expect(s.url).toBe(`https://flagbook.test/s/${s.id}`);
  });

  it('create: bad title, empty ids, missing, deleted or wrong-kind record → 400; other space 403; non-member 404', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'other', name: 'Other', role: null });
    fake.seedRecord({ id: 'p1', kind: 'play', spaceId: ME });
    fake.seedRecord({ id: 'gone', kind: 'play', spaceId: ME, deleted: true });
    fake.seedRecord({ id: 'i1', kind: 'install', spaceId: ME });
    fake.seedRecord({ id: 'i2', kind: 'install', spaceId: ME });
    fake.seedRecord({ id: 'far', kind: 'play', spaceId: 'other' });
    const body = { spaceId: ME, kind: 'plays' as const, recordIds: ['p1'], title: 'T' };
    expect(await status(api.createShare({ ...body, title: '   ' }))).toBe(400);
    expect(await status(api.createShare({ ...body, title: 'x'.repeat(101) }))).toBe(400);
    expect((await api.createShare({ ...body, title: 'x'.repeat(100) })).title).toHaveLength(100);
    expect(await status(api.createShare({ ...body, recordIds: [] }))).toBe(400);
    // at most 500 records per share
    const many = Array.from({ length: 501 }, (_, i) => `m${i}`);
    for (const id of many) fake.seedRecord({ id, kind: 'play', spaceId: ME });
    expect(await status(api.createShare({ ...body, recordIds: many }))).toBe(400);
    expect((await api.createShare({ ...body, recordIds: many.slice(0, 500) })).recordIds).toHaveLength(500);
    expect(await status(api.createShare({ ...body, recordIds: ['nope'] }))).toBe(400);
    expect(await status(api.createShare({ ...body, recordIds: ['gone'] }))).toBe(400);
    expect(await status(api.createShare({ ...body, recordIds: ['i1'] }))).toBe(400);
    expect(await status(api.createShare({ ...body, kind: 'install', recordIds: ['p1'] }))).toBe(400);
    expect(await status(api.createShare({ ...body, kind: 'install', recordIds: ['i1', 'i2'] }))).toBe(400);
    expect(await status(api.createShare({ ...body, recordIds: ['p1', 'far'] }))).toBe(403);
    expect(await status(api.createShare({ ...body, spaceId: 'other', recordIds: ['far'] }))).toBe(404);
    expect(await status(api.createShare({ ...body, spaceId: 'local' }))).toBe(404);
    // membership is checked before the body: a non-member with a bad body still gets 404
    expect(await status(api.createShare({ ...body, spaceId: 'other', title: ' ', recordIds: [] }))).toBe(404);
    expect((await api.createShare({ ...body, kind: 'install', recordIds: ['i1'] })).kind).toBe('install');
    fake.state.user = null;
    expect(await status(api.createShare(body))).toBe(401);
  });

  it('myShares: mine, not revoked, in live spaces I belong to, newest first', async () => {
    const { fake, api, tick } = setup();
    fake.seedTeam({ id: 'team', name: 'Ravens', role: 'member' });
    fake.seedTeam({ id: 'left', name: 'Left', role: 'member' });
    fake.seedRecord({ id: 'p1', kind: 'play', spaceId: ME });
    fake.seedRecord({ id: 'tp', kind: 'play', spaceId: 'team' });
    fake.seedRecord({ id: 'lp', kind: 'play', spaceId: 'left' });
    const first = await api.createShare({ spaceId: ME, kind: 'plays', recordIds: ['p1'], title: 'First' });
    tick(1000);
    const second = await api.createShare({
      spaceId: 'team',
      kind: 'plays',
      recordIds: ['tp'],
      title: 'Second',
    });
    tick(1000);
    const revoked = await api.createShare({
      spaceId: ME,
      kind: 'plays',
      recordIds: ['p1'],
      title: 'Revoked',
    });
    await api.createShare({ spaceId: 'left', kind: 'plays', recordIds: ['lp'], title: 'Left' });
    fake.seedShare({ spaceId: 'team', recordIds: ['tp'], createdBy: 'owner-1', title: 'Theirs' });
    await api.revokeShare(revoked.id);
    await api.leave('left');
    expect((await api.myShares()).map((s) => s.id)).toEqual([second.id, first.id]);
    // GET without a body is routed to the list, GET /api/shares/:id is the public read
    expect((await fake.fetch('/api/shares')).status).toBe(200);
  });

  it('revoke: creator or owner, idempotent; other member 403; non-member or unknown 404; team delete revokes', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'own', name: 'Own' });
    fake.seedTeam({ id: 'mem', name: 'Mem', role: 'member' });
    fake.seedTeam({ id: 'out', name: 'Out', role: null });
    const byMember = fake.seedShare({ spaceId: 'own', createdBy: 'u9' });
    const byOwner = fake.seedShare({ spaceId: 'mem', createdBy: 'owner-1' });
    const outside = fake.seedShare({ spaceId: 'out', createdBy: 'owner-1' });
    fake.seedRecord({ id: 'mp', kind: 'play', spaceId: 'mem' });
    const mine = await api.createShare({ spaceId: 'mem', kind: 'plays', recordIds: ['mp'], title: 'M' });

    const res = await fake.fetch(`/api/shares/${mine.id}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(204);
    await api.revokeShare(mine.id); // second revoke: still fine
    await api.revokeShare(byMember.id); // I own the team
    expect(fake.state.shares.find((s) => s.id === byMember.id)!.revoked).toBe(true);
    expect(await status(api.revokeShare(byOwner.id))).toBe(403);
    expect(await status(api.revokeShare(outside.id))).toBe(404);
    expect(await status(api.revokeShare('nope'))).toBe(404);
    const noJson = await fake.fetch(`/api/shares/${byOwner.id}`, { method: 'DELETE' });
    expect(noJson.status).toBe(415);

    const kept = fake.seedShare({ spaceId: 'own', createdBy: 'u1' });
    await api.deleteTeam('own');
    expect(fake.state.shares.find((s) => s.id === kept.id)!.revoked).toBe(true);
  });
});
