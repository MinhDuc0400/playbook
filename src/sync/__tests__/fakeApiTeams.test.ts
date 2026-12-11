import { describe, expect, it } from 'vitest';
import { API } from '@/api/routes';
import { SCHEMA_VERSION } from '@/domain/types';
import { createApiClient } from '../apiClient';
import { createFakeApi, INVITE_TTL_MS } from './fakeApi';

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };

function setup(now = 1_000) {
  let clock = now;
  const fake = createFakeApi({ user: USER, now: () => clock });
  const api = createApiClient(fake.fetch);
  return { fake, api, tick: (ms: number) => (clock += ms) };
}

describe('fake API teams (mirrors Tasks 14.17/14.18)', () => {
  it('enforces the CSRF guard: a non-GET without a JSON content type gets 415', async () => {
    const { fake } = setup();
    const res = await fake.fetch('/api/teams/x/leave', { method: 'POST' });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: 'unsupported-media-type' });
    const ok = await fake.fetch(API.createTeam.split(' ')[1]!, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":"R"}',
    });
    expect(ok.status).toBe(201);
  });

  it('create makes me owner; non-member 404, member 403 on owner actions, owner cannot leave (409)', async () => {
    const { fake, api } = setup();
    const t = await api.createTeam('  Ravens ');
    expect(t).toMatchObject({ kind: 'team', name: 'Ravens', role: 'owner', ownerId: 'u1' });
    expect((await api.me())?.spaces.map((s) => s.id)).toContain(t.id);
    await expect(api.leave(t.id)).rejects.toMatchObject({ status: 409 });
    await expect(api.createTeam('   ')).rejects.toMatchObject({ status: 400 });

    fake.seedTeam({ id: 'other', name: 'Other', role: null });
    await expect(api.members('other')).rejects.toMatchObject({ status: 404 });
    await expect(api.deleteTeam('other')).rejects.toMatchObject({ status: 404 });

    fake.seedTeam({ id: 'm', name: 'Mine as member', role: 'member' });
    expect((await api.members('m')).map((x) => x.role).sort()).toEqual(['member', 'owner']);
    for (const call of [
      () => api.renameTeam('m', 'X'),
      () => api.deleteTeam('m'),
      () => api.createInvite('m'),
      () => api.listInvites('m'),
      () => api.removeMember('m', 'owner-1'),
    ])
      await expect(call()).rejects.toMatchObject({ status: 403, code: 'forbidden' });
    await api.leave('m');
    expect(fake.state.spaces.some((s) => s.id === 'm')).toBe(false);
  });

  it('invites: URL only on create, expired or revoked → 410, accept twice is idempotent', async () => {
    const { fake, api, tick } = setup();
    const t = await api.createTeam('Ravens');
    const inv = await api.createInvite(t.id);
    expect(inv.url).toMatch(/\/join\/tok-\d+$/);
    // the server lists url '' (raw response); the client drops it
    const raw = await fake.fetch(`/api/teams/${t.id}/invites`);
    expect(((await raw.json()) as { url: string }[])[0]!.url).toBe('');
    const listed = await api.listInvites(t.id);
    expect(listed).toEqual([{ id: inv.id, expiresAt: inv.expiresAt, uses: 0 }]);

    // another user joins
    fake.state.user = { id: 'u2', name: 'Two', email: 't@x.io' };
    fake.state.spaces = [];
    const token = inv.url.split('/join/')[1]!;
    expect(await api.previewInvite(token)).toEqual({
      teamName: 'Ravens',
      spaceId: t.id,
      alreadyMember: false,
    });
    const joined = await api.acceptInvite(token);
    expect(joined).toEqual({ id: t.id, kind: 'team', name: 'Ravens', role: 'member', ownerId: 'u1' });
    expect(await api.acceptInvite(token)).toEqual(joined);
    expect(await api.previewInvite(token)).toMatchObject({ alreadyMember: true });
    expect(fake.state.invites[0]!.uses).toBe(1);
    expect(fake.state.teams.get(t.id)!.members.map((m) => m.userId)).toEqual(['u1', 'u2']);

    tick(INVITE_TTL_MS);
    await expect(api.previewInvite(token)).rejects.toMatchObject({ status: 410, code: 'gone' });
    const revoked = fake.seedInvite(t.id, { revoked: true });
    await expect(api.acceptInvite(revoked.token)).rejects.toMatchObject({ status: 410 });
    await expect(api.acceptInvite('nope')).rejects.toMatchObject({ status: 404 });
    fake.state.user = null;
    await expect(api.previewInvite(revoked.token)).rejects.toMatchObject({ status: 401 });
  });

  it('team write rights on push go through canWriteRecord with my role', async () => {
    const { fake, api } = setup();
    fake.seedTeam({ id: 'm', name: 'T', role: 'member' });
    fake.state.records.set('theirs', {
      id: 'theirs',
      kind: 'play',
      spaceId: 'm',
      data: {},
      schemaVersion: SCHEMA_VERSION,
      originId: null,
      createdBy: 'owner-1',
      version: ++fake.state.counter,
      deleted: false,
    });
    const res = await api.push({
      schemaVersion: SCHEMA_VERSION,
      changes: [
        { id: 'theirs', kind: 'play', spaceId: 'm', op: 'put', baseVersion: 1, data: {} },
        { id: 'mine', kind: 'play', spaceId: 'm', op: 'put', baseVersion: null, data: {} },
        { id: `settings:m`, kind: 'settings', spaceId: 'm', op: 'put', baseVersion: null, data: {} },
      ],
    });
    expect(res.accepted.map((a) => a.id)).toEqual(['mine']);
    expect(res.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['theirs', 'forbidden'],
      ['settings:m', 'forbidden'],
    ]);
  });

  it('delete revokes the team invites and drops the team from my spaces', async () => {
    const { fake, api } = setup();
    const t = await api.createTeam('Ravens');
    const inv = await api.createInvite(t.id);
    await api.deleteTeam(t.id);
    expect(fake.state.spaces.some((s) => s.id === t.id)).toBe(false);
    await expect(api.previewInvite(inv.url.split('/join/')[1]!)).rejects.toMatchObject({ status: 410 });
  });
});
