import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveSpaceId } from '@/db/activeSpace';
import { playsRepo } from '@/db/repos';
import { getDb, resetDb } from '@/db/schema';
import { makePlay } from '@/db/__tests__/fixtures';
import { t } from '@/i18n/vi';
import { OfflineError, type ApiClient } from '@/sync/apiClient';
import { getSession, refreshSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { AccountMenu } from '../AccountMenu';

vi.mock('better-auth/client', () => ({
  createAuthClient: () => ({ signOut: vi.fn(async () => undefined), signIn: { social: vi.fn() } }),
}));

beforeEach(async () => {
  await resetDb();
  setActiveSpaceId('local');
});
afterEach(cleanup);

describe('AccountMenu', () => {
  it('T-ACC-13 AccountMenu shows sign-in when signed out', async () => {
    await act(async () => {
      await refreshSession({
        me: async () => null,
        push: async () => ({ accepted: [], rejected: [] }),
        pull: async () => ({ spaces: [], records: [], cursors: {}, hasMore: false }),
      });
    });
    render(<AccountMenu />);
    expect(screen.getByRole('button', { name: t.account.signIn })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.account.signOut })).toBeNull();
  });

  it('signed-in shows name, initial avatar and sign-out; offline adds a badge', async () => {
    await act(async () => {
      await refreshSession(createFakeApi({ user: { id: 'u1', name: 'Coach', email: 'c@x.io' } }));
    });
    const { unmount } = render(<AccountMenu />);
    expect(screen.getByText('Coach')).toBeInTheDocument();
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.account.signOut })).toBeInTheDocument();
    expect(screen.queryByText(t.account.offline)).toBeNull();
    unmount();

    await act(async () => {
      await refreshSession({
        me: async () => {
          throw new OfflineError('x');
        },
        push: async () => ({ accepted: [], rejected: [] }),
        pull: async () => ({ spaces: [], records: [], cursors: {}, hasMore: false }),
      });
    });
    render(<AccountMenu />);
    expect(screen.getByText(t.account.offline)).toBeInTheDocument();
  });

  it('sign-out with unpushed changes asks, and confirming drops them and signs out', async () => {
    const fake = createFakeApi({ user: { id: 'u1', name: 'Coach', email: 'c@x.io' } });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId('sp-u1');
    await playsRepo.put(makePlay('p-unpushed'));
    const fail = async (): Promise<never> => {
      throw new OfflineError();
    };
    const api: ApiClient = { me: fake.me, push: fail, pull: fail };
    render(<AccountMenu api={api} />);

    fireEvent.click(screen.getByRole('button', { name: t.account.signOut }));
    expect(await screen.findByText(t.account.signOutConfirm.message(1))).toBeInTheDocument();
    expect(getSession().status).toBe('signed-in');

    fireEvent.click(screen.getByRole('button', { name: t.account.signOutConfirm.confirm }));
    await waitFor(() => expect(getSession()).toEqual({ status: 'signed-out' }));
    expect(await getDb().plays.get('p-unpushed')).toBeUndefined();
    expect(await screen.findByRole('button', { name: t.account.signIn })).toBeInTheDocument();
  });

  it('cancelling the question keeps everything', async () => {
    const fake = createFakeApi({ user: { id: 'u1', name: 'Coach', email: 'c@x.io' } });
    await act(async () => {
      await refreshSession(fake);
    });
    setActiveSpaceId('sp-u1');
    await playsRepo.put(makePlay('p-unpushed'));
    const fail = async (): Promise<never> => {
      throw new OfflineError();
    };
    render(<AccountMenu api={{ me: fake.me, push: fail, pull: fail }} />);
    fireEvent.click(screen.getByRole('button', { name: t.account.signOut }));
    fireEvent.click(await screen.findByRole('button', { name: t.account.signOutConfirm.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(getSession().status).toBe('signed-in');
    expect(await getDb().plays.get('p-unpushed')).toBeDefined();
  });
});
