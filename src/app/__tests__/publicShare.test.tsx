import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DB_NAME, getDb } from '@/db/schema';
import { jsonResponse, offensePlay, playsShare } from '@/features/share/__tests__/fixtures';
import { t } from '@/i18n/vi';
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
    // The guarantee is carried by the two checks below: getDb is a spy on the export only, so a call through the
    // schema module's own binding would slip past it; indexedDB.open and databases() see every open.
    expect(idbOpen).not.toHaveBeenCalled();
    const dbs = await indexedDB.databases();
    expect(dbs.map((d) => d.name)).not.toContain(DB_NAME);
  });
});

describe('App on a bad /s/ path (FR-SHR-02)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it.each(['/s/', '/s/a/b'])('%s shows the gone message without fetching or opening the DB', async (path) => {
    const f = vi.fn<FetchFn>(async () => jsonResponse(playsShare([offensePlay('Mesh')])));
    vi.stubGlobal('fetch', f);
    window.history.replaceState(null, '', path);
    const { App } = await import('../App');
    render(<App />);
    expect(await screen.findByText(t.share.viewer.gone)).toBeInTheDocument();
    expect(screen.queryByText('Mesh')).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(idbOpen).not.toHaveBeenCalled();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(DB_NAME);
  });
});
