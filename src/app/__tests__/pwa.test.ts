/** T-OFF-01..03: offline shell config and update banner (NFR-OFF-01). */
import { createElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { pwaOptions } from '../../../pwa.config';

const reload = vi.fn();
let needRefresh: (() => void) | undefined;
vi.mock('../pwa', () => ({
  registerPwa: (cb: () => void) => {
    needRefresh = cb;
    return reload;
  },
}));

import { UpdateBanner } from '../UpdateBanner';
import { t } from '@/i18n/vi';

describe('T-OFF-01 navigate fallback skips /api', () => {
  it('falls back to index.html and denies /api only', () => {
    const wb = pwaOptions.workbox!;
    expect(wb.navigateFallback).toBe('/index.html');
    const deny = wb.navigateFallbackDenylist!;
    const denied = (p: string): boolean => deny.some((r) => r.test(p));
    expect(denied('/api/me')).toBe(true);
    expect(denied('/play/1')).toBe(false);
    expect(denied('/s/x')).toBe(false);
    expect(denied('/join/abc')).toBe(false);
    expect(denied('/wristband')).toBe(false);
  });
  it('is an installable standalone prompt-update manifest', () => {
    expect(pwaOptions.registerType).toBe('prompt');
    expect(pwaOptions.manifest).toMatchObject({ name: 'Flagbook', display: 'standalone' });
  });
  it('the first install controls the open page (clientsClaim), updates still wait for the prompt', () => {
    const wb = pwaOptions.workbox!;
    expect(wb.clientsClaim).toBe(true);
    expect(wb.skipWaiting).not.toBe(true);
    // every lazy JS chunk is precached
    expect(wb.globPatterns).toEqual(expect.arrayContaining([expect.stringMatching(/\*\*\/\*\.\{js,/)]));
  });
});

describe('T-OFF-02 no runtime caching for /api', () => {
  it('has no runtimeCaching entry matching /api', () => {
    const rc = pwaOptions.workbox!.runtimeCaching ?? [];
    for (const e of rc) {
      const p = e.urlPattern;
      if (p instanceof RegExp) expect(p.test('/api/me')).toBe(false);
      else expect(String(p)).not.toContain('/api');
    }
  });
});

describe('T-OFF-03 UpdateBanner', () => {
  it('shows when a refresh is ready and calls reload(true)', () => {
    render(createElement(UpdateBanner));
    expect(screen.queryByText(t.pwa.updateReady)).toBeNull();
    act_(() => needRefresh?.());
    expect(screen.getByText(t.pwa.updateReady)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.pwa.reload }));
    expect(reload).toHaveBeenCalledWith(true);
  });
});

import { act } from '@testing-library/react';
function act_(fn: () => void): void {
  act(fn);
}
