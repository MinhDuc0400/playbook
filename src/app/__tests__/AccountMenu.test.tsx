import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '@/db/schema';
import { t } from '@/i18n/vi';
import { OfflineError } from '@/sync/apiClient';
import { refreshSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { AccountMenu } from '../AccountMenu';

beforeEach(async () => {
  await resetDb();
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
});
