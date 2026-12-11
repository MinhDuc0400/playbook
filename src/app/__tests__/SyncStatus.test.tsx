import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb, resetDb } from '@/db/schema';
import { useSyncStore } from '@/store/syncStore';
import { OfflineError } from '@/sync/apiClient';
import { resetSession, refreshSession } from '@/sync/session';
import { createFakeApi } from '@/sync/__tests__/fakeApi';
import { SyncNotices } from '../SyncNotices';
import { SyncStatus } from '../SyncStatus';

beforeEach(async () => {
  await resetDb();
  resetSession();
  useSyncStore.getState().reset();
});
afterEach(cleanup);

async function signIn(): Promise<void> {
  await act(async () => {
    await refreshSession(createFakeApi());
  });
}

describe('SyncStatus', () => {
  it('T-SYNC-90 status shows pending count offline', async () => {
    await signIn();
    render(<SyncStatus />);
    expect(screen.getByText('Đã đồng bộ')).toBeInTheDocument();
    act(() => useSyncStore.getState().setSyncing());
    expect(screen.getByText('Đang đồng bộ')).toBeInTheDocument();
    act(() => useSyncStore.setState({ state: 'offline', pending: 3 }));
    expect(screen.getByText('Offline · 3 thay đổi chờ')).toBeInTheDocument();
    act(() => useSyncStore.setState({ state: 'error' }));
    expect(screen.getByText('Lỗi đồng bộ')).toBeInTheDocument();
  });

  it('update-required reads "Cần tải lại"; server-outdated is a sync error with a server hint', async () => {
    await signIn();
    render(<SyncStatus />);
    act(() => useSyncStore.setState({ state: 'update-required', pending: 2 }));
    expect(screen.getByText('Cần tải lại')).toBeInTheDocument();
    act(() => useSyncStore.setState({ state: 'server-outdated' }));
    const status = screen.getByText('Lỗi đồng bộ (máy chủ cũ)');
    expect(status).toHaveAttribute(
      'title',
      'Máy chủ cũ hơn ứng dụng. Thay đổi vẫn được giữ và sẽ đồng bộ khi máy chủ được cập nhật.',
    );
  });

  it('offline with nothing pending shows just "Offline"; session offline refreshes the count', async () => {
    await signIn();
    act(() => useSyncStore.setState({ state: 'offline', pending: 0 }));
    const { unmount } = render(<SyncStatus />);
    expect(screen.getByText('Offline')).toBeInTheDocument();
    unmount();
    await getDb().outbox.add({
      recordId: 'r1',
      kind: 'play',
      spaceId: 'local',
      op: 'put',
      baseVersion: null,
      queuedAt: 1,
    });
    await act(async () => {
      await refreshSession({ ...createFakeApi(), me: async () => Promise.reject(new OfflineError()) });
    });
    // snapshot from the first sign-in keeps the session signed-in and offline
    render(<SyncStatus />);
    expect(await screen.findByText('Offline · 1 thay đổi chờ')).toBeInTheDocument();
  });

  it('is hidden when signed out', async () => {
    await act(async () => {
      await refreshSession({
        me: async () => null,
        push: async () => ({ accepted: [], rejected: [] }),
        pull: async () => ({ spaces: [], records: [], cursors: {}, hasMore: false }),
      });
    });
    const { container } = render(<SyncStatus />);
    expect(container).toBeEmptyDOMElement();
  });

  it('records outcomes: offline, error, ok with pending, lastSyncAt', () => {
    const s = useSyncStore.getState();
    s.applyOutcome({ ok: false, reason: 'offline' }, 2, 10);
    expect(useSyncStore.getState()).toMatchObject({ state: 'offline', pending: 2 });
    s.applyOutcome({ ok: false, reason: 'update-required' }, 2, 11);
    expect(useSyncStore.getState()).toMatchObject({ state: 'update-required', pending: 2 });
    s.applyOutcome({ ok: false, reason: 'server-outdated' }, 2, 11);
    expect(useSyncStore.getState()).toMatchObject({ state: 'server-outdated', pending: 2 });
    s.applyOutcome({ ok: false, reason: 'error' }, 2, 11);
    expect(useSyncStore.getState().state).toBe('error');
    s.applyOutcome({ ok: true, pushed: 1, pulled: 0, conflicts: 0 }, 1, 12);
    expect(useSyncStore.getState()).toMatchObject({ state: 'synced', pending: 1, lastSyncAt: 12 });
  });
});

describe('SyncNotices', () => {
  it('skips empty-name notices except update-required', () => {
    render(<SyncNotices />);
    act(() => {
      useSyncStore.getState().pushNotice({ kind: 'rejected', names: [] });
      useSyncStore.getState().pushNotice({ kind: 'update-required', names: [] });
    });
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('update prompts merge into one toast while it is shown', () => {
    render(<SyncNotices />);
    act(() => {
      useSyncStore.getState().pushNotice({ kind: 'update-required', names: [] });
      useSyncStore.getState().pushNotice({ kind: 'update-required', names: ['Future'] });
      useSyncStore.getState().pushNotice({ kind: 'update-required', names: [] });
    });
    expect(screen.getAllByText('Có bản mới, tải lại để đồng bộ')).toHaveLength(1);
    expect(useSyncStore.getState().notices).toMatchObject([{ kind: 'update-required', names: ['Future'] }]);
  });

  it('shows one toast per notice naming the records', () => {
    render(<SyncNotices />);
    act(() => {
      useSyncStore.getState().pushNotice({ kind: 'conflict-copy', names: ['Play A', 'Play B'] });
      useSyncStore.getState().pushNotice({ kind: 'update-required', names: [] });
    });
    expect(screen.getByText('Đã lưu bản xung đột: Play A, Play B')).toBeInTheDocument();
    expect(screen.getByText('Có bản mới, tải lại để đồng bộ')).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(2);
  });
});
