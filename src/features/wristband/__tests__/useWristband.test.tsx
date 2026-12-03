import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDefaultSettings } from '@/domain/defaults';
import { makePlay } from '@/db/__tests__/fixtures';
import { playsRepo, settingsRepo } from '@/db/repos';
import { SettingsSchema } from '@/lib/io/schemas';
import { DEFAULT_LAYOUT } from '../layout';
import { useWristband, wristbandSaves } from '../useWristband';

afterEach(async () => {
  cleanup();
  await wristbandSaves();
});

beforeEach(async () => {
  for (const p of await playsRepo.list()) await playsRepo.remove(p.id);
  await settingsRepo.put(createDefaultSettings());
});

describe('useWristband: remembered picks and layout (FR-IO-09)', () => {
  it('T-WB-16 defaults: no picks, the default layout', async () => {
    const { result } = renderHook(() => useWristband());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.playIds).toEqual([]);
    expect(result.current.layout).toEqual(DEFAULT_LAYOUT);
  });

  it('T-WB-17 picks and layout are saved and come back', async () => {
    await playsRepo.put(makePlay('a'));
    await playsRepo.put(makePlay('b'));
    const first = renderHook(() => useWristband());
    await waitFor(() => expect(first.result.current.ready).toBe(true));
    await act(async () => {
      first.result.current.setPlayIds(['b', 'a']);
      first.result.current.setLayout({ ...DEFAULT_LAYOUT, paper: 'a4', cols: 2 });
    });
    first.unmount();
    const again = renderHook(() => useWristband());
    await waitFor(() => expect(again.result.current.playIds).toEqual(['b', 'a']));
    expect(again.result.current.layout).toMatchObject({ paper: 'a4', cols: 2 });
  });

  it('T-WB-18 a deleted play (or a defense play) is dropped from the picks', async () => {
    await playsRepo.put(makePlay('a'));
    await playsRepo.put(makePlay('d', { side: 'defense' }));
    const { result } = renderHook(() => useWristband());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      result.current.setPlayIds(['a', 'gone', 'd']);
    });
    await waitFor(() => expect(result.current.playIds).toEqual(['a']));
  });

  it('settings with and without ui.wristband both parse', () => {
    const s = createDefaultSettings();
    expect(SettingsSchema.safeParse(s).success).toBe(true);
    const withWb = { ...s, ui: { ...s.ui, wristband: { playIds: ['a'], layout: DEFAULT_LAYOUT } } };
    expect(SettingsSchema.safeParse(withWb).success).toBe(true);
    const bad = {
      ...s,
      ui: { ...s.ui, wristband: { playIds: ['a'], layout: { ...DEFAULT_LAYOUT, paper: 'a0' } } },
    };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });
});
