import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveSpaceId, setActiveSpaceId } from '@/db/activeSpace';
import { playsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { makePlay } from '@/db/__tests__/fixtures';
import { SCHEMA_VERSION } from '@/domain/types';
import { t } from '@/i18n/vi';
import { refreshSession, resetSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { FirstSignIn } from '../App';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(async () => undefined), signIn: { social: vi.fn() } }),
}));
const api = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/sync/apiClient', async (orig) => ({
  ...(await orig<typeof import('@/sync/apiClient')>()),
  createApiClient: () => api.current,
}));

const USER = { id: 'u1', name: 'Coach', email: 'c@x.io' };

/** A second device: the account already has a play. */
function secondDevice() {
  const fake = createFakeApi({ user: USER });
  const { id: _id, ...data } = makePlay('remote-1', { name: 'Remote' });
  fake.state.records.set('remote-1', {
    id: 'remote-1',
    kind: 'play',
    spaceId: 'sp-u1',
    data: { id: 'remote-1', ...data },
    schemaVersion: SCHEMA_VERSION,
    originId: null,
    createdBy: USER.id,
    version: ++fake.state.counter,
    deleted: false,
  });
  api.current = fake;
  return fake;
}

beforeEach(async () => {
  await resetDb();
  resetSession();
  setActiveSpaceId('local');
});
afterEach(cleanup);

describe('FirstSignIn and MergeLocalDialog', () => {
  it('asks on a second device; merge moves the local playbook into the account', async () => {
    const fake = secondDevice();
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    render(<FirstSignIn />);
    await act(async () => {
      await refreshSession(fake);
    });
    fireEvent.click(await screen.findByRole('button', { name: t.account.mergeLocal.merge }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(getActiveSpaceId()).toBe('sp-u1');
    expect(await getDb().plays.get('p-mine')).toBeUndefined();
    const mine = (await getDb().plays.where('spaceId').equals('sp-u1').toArray()).find(
      (p) => p.name === 'Mine',
    );
    expect(mine).toBeDefined();
  });

  it('drop leaves the local playbook where it is and switches to the account', async () => {
    const fake = secondDevice();
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    render(<FirstSignIn />);
    await act(async () => {
      await refreshSession(fake);
    });
    fireEvent.click(await screen.findByRole('button', { name: t.account.mergeLocal.drop }));
    await waitFor(() => expect(getActiveSpaceId()).toBe('sp-u1'));
    expect(await getDb().plays.get('p-mine')).toMatchObject({ spaceId: 'local' });
    expect(fake.state.records.size).toBe(1);
  });

  it('an empty account gets the local playbook without a question', async () => {
    api.current = createFakeApi({ user: USER });
    await playsRepo.put(makePlay('p-mine', { name: 'Mine' }));
    render(<FirstSignIn />);
    await act(async () => {
      await refreshSession(api.current as ReturnType<typeof createFakeApi>);
    });
    await waitFor(() => expect(getActiveSpaceId()).toBe('sp-u1'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
