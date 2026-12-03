import { beforeEach, describe, expect, it, vi } from 'vitest';

const pdf = vi.hoisted(() => ({ ctor: vi.fn(), addPage: vi.fn(), addImage: vi.fn() }));
const dl = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock('html-to-image', () => ({ toPng: vi.fn(async () => 'data:image/png;base64,AAAA') }));
vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor(opts: unknown) {
      pdf.ctor(opts);
    }
    addPage = pdf.addPage;
    addImage = pdf.addImage;
    output = vi.fn(() => new Blob(['x']));
  },
}));
vi.mock('../download', () => dl);

import { toPng } from 'html-to-image';
import { DEFAULT_LAYOUT } from '@/features/wristband/layout';
import { exportWristbandPdf } from '../wristbandPdf';

beforeEach(() => vi.clearAllMocks());

describe('wristband PDF (FR-IO-09)', () => {
  it('T-WB-25 one PDF page per sheet page, the chosen paper, a dated file name', async () => {
    const pages = [document.createElement('div'), document.createElement('div')];
    await exportWristbandPdf(pages, DEFAULT_LAYOUT, new Date(2026, 11, 4));
    expect(pdf.ctor).toHaveBeenCalledWith({ unit: 'mm', format: 'a6', orientation: 'landscape' });
    expect(toPng).toHaveBeenCalledTimes(2);
    expect(vi.mocked(toPng).mock.calls[0]![1]).toMatchObject({ backgroundColor: '#ffffff' });
    expect(vi.mocked(toPng).mock.calls[0]![1]!.pixelRatio).toBeCloseTo(3.125, 2);
    expect(pdf.addImage).toHaveBeenCalledTimes(2);
    expect(pdf.addImage).toHaveBeenCalledWith('data:image/png;base64,AAAA', 'PNG', 0, 0, 148, 105);
    expect(pdf.addPage).toHaveBeenCalledTimes(1);
    expect(dl.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'wristband-2026-12-04.pdf');
  });

  it('A1 portrait uses a lower pixel ratio and the A1 page', async () => {
    await exportWristbandPdf([document.createElement('div')], {
      ...DEFAULT_LAYOUT,
      paper: 'a1',
      orientation: 'portrait',
    });
    expect(pdf.ctor).toHaveBeenCalledWith({ unit: 'mm', format: 'a1', orientation: 'portrait' });
    expect(vi.mocked(toPng).mock.calls[0]![1]!.pixelRatio).toBeLessThan(2); // ~144 dpi, not 300
    expect(pdf.addImage).toHaveBeenCalledWith(expect.any(String), 'PNG', 0, 0, 594, 841);
  });

  it('no pages: nothing is downloaded', async () => {
    await exportWristbandPdf([], DEFAULT_LAYOUT);
    expect(dl.downloadBlob).not.toHaveBeenCalled();
  });
});
