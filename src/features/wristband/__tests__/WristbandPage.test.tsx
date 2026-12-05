import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@/domain/defaults';
import { makePlay } from '@/db/__tests__/fixtures';
import { playsRepo, settingsRepo } from '@/db/repos';
const ex = vi.hoisted(() => ({ pdf: vi.fn(async () => {}) }));
vi.mock('@/lib/export/wristbandPdf', () => ({ exportWristbandPdf: ex.pdf }));

import WristbandPage from '../WristbandPage';
import { wristbandSaves } from '../useWristband';

afterEach(async () => {
  cleanup();
  await wristbandSaves();
});

beforeEach(async () => {
  for (const p of await playsRepo.list()) await playsRepo.remove(p.id);
  await settingsRepo.put(createDefaultSettings());
});

async function open(): Promise<void> {
  await playsRepo.put(makePlay('a', { name: 'Alpha', tags: ['rz'] }));
  await playsRepo.put(makePlay('b', { name: 'Bravo', formation: 'Bunch' }));
  await playsRepo.put(makePlay('c', { name: 'Charlie', tags: ['rz'] }));
  await playsRepo.put(makePlay('d', { name: 'Delta D', side: 'defense' }));
  render(
    <MemoryRouter>
      <WristbandPage />
    </MemoryRouter>,
  );
  await screen.findByTestId('wb-pick-a');
}
const numbers = () => screen.queryAllByTestId('wb-number').map((n) => n.textContent);
const names = () => screen.queryAllByTestId('wb-name').map((n) => n.textContent);

describe('WristbandPage (FR-IO-09)', () => {
  it('T-WB-19 lists only offense plays', async () => {
    await open();
    expect(screen.getByTestId('wb-pick-b')).toBeInTheDocument();
    expect(screen.queryByTestId('wb-pick-d')).toBeNull();
  });

  it('T-WB-20 pick, reorder, remove: numbers follow the order', async () => {
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    fireEvent.click(screen.getByTestId('wb-pick-b'));
    fireEvent.click(screen.getByTestId('wb-pick-c'));
    expect(names()).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(numbers()).toEqual(['1', '2', '3']);
    fireEvent.click(screen.getByTestId('wb-up-c'));
    expect(names()).toEqual(['Alpha', 'Charlie', 'Bravo']);
    fireEvent.click(screen.getByTestId('wb-down-a'));
    expect(names()).toEqual(['Charlie', 'Alpha', 'Bravo']);
    fireEvent.click(screen.getByTestId('wb-remove-a'));
    expect(names()).toEqual(['Charlie', 'Bravo']);
    expect(within(screen.getByTestId('wb-picked-c')).getByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wb-pick-b'));
    expect(names()).toEqual(['Charlie']);
  });

  it('T-WB-21 "pick all" takes the filtered plays only', async () => {
    await open();
    fireEvent.change(screen.getByTestId('wb-tag'), { target: { value: 'rz' } });
    expect(screen.queryByTestId('wb-pick-b')).toBeNull();
    fireEvent.click(screen.getByTestId('wb-pick-all'));
    expect(names()).toEqual(['Alpha', 'Charlie']);
    fireEvent.click(screen.getByTestId('wb-clear'));
    expect(names()).toEqual([]);
  });

  it('T-WB-22 layout changes the preview pages', async () => {
    for (let i = 0; i < 7; i++) await playsRepo.put(makePlay(`p${i}`, { name: `P${i}` }));
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-all'));
    expect(screen.getAllByTestId('wb-page')).toHaveLength(2); // 10 plays, A6 3×2
    // Rows follow the drawing (D-67): these plays fit a 20 × 16 yd window; 6 columns → 3 rows, 18 a page.
    fireEvent.change(screen.getByTestId('wb-cols'), { target: { value: '6' } });
    expect(screen.getByTestId('wb-rows')).toHaveTextContent('3');
    expect(screen.getAllByTestId('wb-page')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('wb-paper'), { target: { value: 'a4' } });
    fireEvent.change(screen.getByTestId('wb-orientation'), { target: { value: 'portrait' } });
    expect(screen.getAllByTestId('wb-page')[0]!.style.width).toBe('210mm');
    fireEvent.click(screen.getByTestId('wb-show-name'));
    expect(names()).toEqual([]);
  });

  it('T-WB-23 export is disabled with no picks', async () => {
    await open();
    expect(screen.getByTestId('wb-export')).toBeDisabled();
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    expect(screen.getByTestId('wb-export')).toBeEnabled();
  });

  it('picks come back after a remount', async () => {
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-c'));
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    document.body.innerHTML = '';
    render(
      <MemoryRouter>
        <WristbandPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(names()).toEqual(['Charlie', 'Alpha']));
  });

  it('T-WB-26 export sends the page elements and the layout', async () => {
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    fireEvent.click(screen.getByTestId('wb-pick-b'));
    fireEvent.click(screen.getByTestId('wb-export'));
    await waitFor(() => expect(ex.pdf).toHaveBeenCalledTimes(1));
    const [pages, layout] = ex.pdf.mock.calls[0] as unknown as [HTMLElement[], { paper: string }];
    expect(pages).toHaveLength(1);
    expect(pages[0]).toBe(screen.getByTestId('wb-page'));
    expect(layout.paper).toBe('a6');
  });

  it('T-WB-31 cols / rows can be cleared and retyped', async () => {
    await open();
    const cols = screen.getByTestId('wb-cols');
    fireEvent.change(cols, { target: { value: '' } });
    expect(cols).toHaveValue(null); // stays empty while typing, no snap back to 3
    fireEvent.change(cols, { target: { value: '4' } });
    expect(cols).toHaveValue(4);
    expect(screen.getByTestId('wb-summary')).toHaveTextContent('8');
    fireEvent.change(cols, { target: { value: '' } });
    fireEvent.blur(cols);
    expect(cols).toHaveValue(4); // leaving it empty keeps the last value
    fireEvent.change(cols, { target: { value: '34' } });
    expect(cols).toHaveValue(6); // over the max shows the clamped value at once
  });

  it('T-WB-32 the picker and layout are locked while exporting', async () => {
    let finish = (): void => {};
    ex.pdf.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    fireEvent.click(screen.getByTestId('wb-export'));
    await waitFor(() => expect(screen.getByTestId('wb-paper')).toBeDisabled());
    expect(screen.getByTestId('wb-cols')).toBeDisabled();
    expect(screen.getByTestId('wb-pick-b')).toBeDisabled();
    expect(screen.getByTestId('wb-remove-a')).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(screen.getByTestId('wb-paper')).toBeEnabled());
  });

  it('a failed export shows an error', async () => {
    ex.pdf.mockRejectedValueOnce(new Error('boom'));
    await open();
    fireEvent.click(screen.getByTestId('wb-pick-a'));
    fireEvent.click(screen.getByTestId('wb-export'));
    expect(await screen.findByTestId('wb-export-error')).toBeInTheDocument();
  });
});
