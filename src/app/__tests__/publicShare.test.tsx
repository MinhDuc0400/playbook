import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DB_NAME, getDb } from '@/db/schema';
import { jsonResponse, offensePlay, playsShare } from '@/features/share/__tests__/fixtures';
import { bootstrap } from '../bootstrap';

vi.mock('../bootstrap', () => ({ bootstrap: vi.fn(async () => undefined) }));
vi.mock('@/db/schema', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db/schema')>();
  return { ...actual, getDb: vi.fn(actual.getDb) };
});

type FetchFn = (...a: Parameters<typeof fetch>) => Promise<Response>;

let idbOpen: MockInstance<IDBFactory['open']>;
beforeEach(() => {
  idbOpen = vi.spyOn(indexedDB, 'open');
});
afterEach(() => {
  idbOpen.mockRestore();
  vi.unstubAllGlobals();
});

describe('App on a /s/ path (FR-SHR-02: nothing stored in the viewer browser)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('T-SHR-23 /s/ path does not open the flagbook DB', async () => {
    const f = vi.fn<FetchFn>(async () =>
      jsonResponse(playsShare([offensePlay('Mesh'), offensePlay('Smash')])),
    );
    vi.stubGlobal('fetch', f);
    window.history.replaceState(null, '', '/s/xyz');
    const { App } = await import('../App');
    render(<App />);
    expect(await screen.findByText('Mesh')).toBeInTheDocument();
    expect(screen.getByText('Smash')).toBeInTheDocument();
    expect(String(f.mock.calls[0]![0])).toBe('/api/shares/xyz');
    // only the public read: no session, sync or sign-in calls
    expect(f).toHaveBeenCalledTimes(1);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(getDb).not.toHaveBeenCalled();
    expect(idbOpen.mock.calls.filter(([name]) => name === DB_NAME)).toEqual([]);
    expect(idbOpen).not.toHaveBeenCalled();
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).not.toContain(DB_NAME);
  });
});
