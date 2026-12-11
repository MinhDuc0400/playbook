import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { DEFAULT_TUNING } from '@/domain/defaults';
import { DEFAULT_PRESETS } from '@/domain/presets';
import { simulate } from '@/engine/simulate';
import { t } from '@/i18n/vi';
import { createPublicShareClient } from '@/sync/apiClient';
import SharePage from '../SharePage';
import { installShare, jsonResponse, offensePlay, defensePlay, playsShare } from './fixtures';

vi.mock('@/engine/simulate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/engine/simulate')>();
  return { ...actual, simulate: vi.fn(actual.simulate) };
});

type FetchFn = (...a: Parameters<typeof fetch>) => Promise<Response>;

function renderShare(fetchImpl: FetchFn, id = 'abc') {
  const api = createPublicShareClient(fetchImpl as typeof fetch);
  return render(
    <MemoryRouter initialEntries={[`/s/${id}`]}>
      <Routes>
        <Route path="/s/:id" element={<SharePage api={api} />} />
      </Routes>
    </MemoryRouter>,
  );
}

const key = (k: string) => act(() => void fireEvent.keyDown(window, { key: k }));

let idbOpen: MockInstance<IDBFactory['open']>;
let rect: MockInstance<HTMLElement['getBoundingClientRect']> | null = null;
beforeEach(() => {
  vi.mocked(simulate).mockClear();
  idbOpen = vi.spyOn(indexedDB, 'open');
});
afterEach(() => {
  idbOpen.mockRestore();
  rect?.mockRestore();
  rect = null;
});

/** The local DB is `flagbook` (src/db/schema.ts); the App-level check with getDb / bootstrap spies is in src/app. */
function expectNoDb(): void {
  expect(idbOpen.mock.calls.filter(([name]) => name === 'flagbook')).toEqual([]);
}

describe('SharePage (FR-SHR-02, FR-SHR-04)', () => {
  it('T-SHR-20 plays share renders every play name', async () => {
    const plays = [offensePlay('Mesh', 'Read the flat'), offensePlay('Smash'), defensePlay('Cover 3')];
    const f = vi.fn<FetchFn>(async () => jsonResponse(playsShare(plays, 'Red zone')));
    renderShare(f, 'abc');
    for (const name of ['Mesh', 'Smash', 'Cover 3'])
      expect(await screen.findByText(name)).toBeInTheDocument();
    expect(screen.getByTestId('share-title')).toHaveTextContent('Red zone');
    expect(screen.getByText('Read the flat')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^share-play-/)).toHaveLength(3);
    // read-only: no buttons, no links into the app other than the footer
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/']);
    expect(String(f.mock.calls[0]![0])).toBe('/api/shares/abc');
    expectNoDb();
  });

  it('T-SHR-21 install share plays the first matchup with default presets', async () => {
    const { body, first, second } = installShare();
    // a server that leaked overrides and lineup ids, and a matchup with its own seed, anticipation (> 0.5 turns on
    // the oracle path) and noise: the viewer still runs the forced Simple input (D-26)
    const leaky = {
      ...body,
      matchups: (body.matchups as Record<string, unknown>[]).map((m) => ({
        ...m,
        seed: 7,
        anticipation: 0.9,
        noise: true,
        offenseLineupId: 'L1',
        overrides: [{ side: 'offense', label: 'QB', preset: 'good', stats: { speed: 1 } }],
      })),
    };
    // a measurable container: FieldStage renders the svg and every overlay (some read feature flags)
    rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    renderShare(async () => jsonResponse(leaky));
    expect(await screen.findByTestId('present-title')).toHaveTextContent(first.name);
    expect(await screen.findByTestId('field-svg')).toBeInTheDocument();
    expect(screen.getByTestId('share-title')).toHaveTextContent('Week 1');
    expect(screen.getByTestId('share-index')).toHaveTextContent('1 / 2');

    expect(simulate).toHaveBeenCalled();
    const input = vi.mocked(simulate).mock.calls[0]![0];
    const stats = [...Object.values(input.offenseStats), ...Object.values(input.defenseStats)];
    expect(stats.length).toBeGreaterThan(0);
    for (const s of stats) expect(s).toEqual(DEFAULT_PRESETS.avg);
    expect(input.tuning).toEqual(DEFAULT_TUNING);
    expect(input.seed).toBe(1);
    expect(input.anticipation).toBe(0.5);
    expect(input.noise).toBe(false);
    expect(input.qbControl).toBe('auto');

    // desktop (jsdom): the coach note of the item is open
    expect(screen.getByTestId('present-notes')).toHaveTextContent(first.note);
    key('ArrowRight');
    expect(screen.getByTestId('share-index')).toHaveTextContent('2 / 2');
    await waitFor(() => expect(screen.getByTestId('present-title')).toHaveTextContent(second.name));
    expect(screen.getByTestId('present-notes')).toHaveTextContent(t.present.noNotes);
    fireEvent.click(screen.getByTestId('share-prev'));
    expect(screen.getByTestId('share-index')).toHaveTextContent('1 / 2');
    fireEvent.click(screen.getByTestId('share-notes-toggle'));
    expect(screen.queryByTestId('present-notes')).toBeNull();
    // let any live query effect run before checking that none touched the DB
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expectNoDb();
  });

  it('T-SHR-22 gone link message', async () => {
    renderShare(async () => jsonResponse({ error: 'not-found' }, 404));
    expect(await screen.findByText('Link không còn hiệu lực')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expectNoDb();
  });

  it('offline shows a message with retry, and retry loads the share', async () => {
    const f = vi
      .fn<FetchFn>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(playsShare([offensePlay('Mesh')])));
    renderShare(f);
    expect(await screen.findByText(t.share.viewer.offline)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.share.viewer.retry }));
    expect(await screen.findByText('Mesh')).toBeInTheDocument();
    expect(f).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(t.share.viewer.offline)).toBeNull();
  });

  it('a deleted install (install: null) shows the empty state', async () => {
    renderShare(async () => jsonResponse({ ...installShare().body, install: null, plays: [], matchups: [] }));
    expect(await screen.findByText(t.share.viewer.empty)).toBeInTheDocument();
    expect(screen.getByTestId('share-title')).toHaveTextContent('Week 1');
    expect(screen.queryByTestId('present-title')).toBeNull();
  });

  it('the play count shows under a custom title, not under the default "<n> play" title', async () => {
    const plays = [offensePlay('Mesh'), offensePlay('Smash')];
    const view = renderShare(async () => jsonResponse(playsShare(plays, 'Red zone')));
    expect(await screen.findByText('Mesh')).toBeInTheDocument();
    expect(screen.getByText(t.share.nPlays(2))).toBeInTheDocument();
    view.unmount();
    // the default title of a multi-play share is the count itself (playsShareTitle): shown once, as the heading
    renderShare(async () => jsonResponse(playsShare(plays, t.share.nPlays(2))));
    expect(await screen.findByText('Mesh')).toBeInTheDocument();
    expect(screen.getByTestId('share-title')).toHaveTextContent(t.share.nPlays(2));
    expect(screen.getAllByText(t.share.nPlays(2))).toHaveLength(1);
  });

  it('a plays share whose plays are all deleted shows the empty state', async () => {
    renderShare(async () => jsonResponse(playsShare([])));
    expect(await screen.findByText(t.share.viewer.empty)).toBeInTheDocument();
  });

  it('a malformed payload is rejected and nothing of it is rendered', async () => {
    renderShare(async () =>
      jsonResponse({
        ...playsShare([offensePlay('Mesh')]),
        plays: [offensePlay('Mesh'), { id: 'x', name: 'Evil' }],
      }),
    );
    expect(await screen.findByText(t.share.viewer.invalid)).toBeInTheDocument();
    expect(screen.queryByText('Evil')).toBeNull();
    expect(screen.queryByText('Mesh')).toBeNull();
  });

  it('sets robots noindex while mounted', async () => {
    const view = renderShare(async () => jsonResponse(playsShare([offensePlay('Mesh')])));
    await screen.findByText('Mesh');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
    view.unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });
});
