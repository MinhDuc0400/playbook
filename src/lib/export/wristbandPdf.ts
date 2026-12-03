/**
 * Wristband → PDF (FR-IO-09, D-56): each sheet page element (already laid out in mm, always light) is captured
 * with html-to-image at ~300 dpi (lower for big sheets, within canvas limits) and fills one jsPDF page of the
 * chosen paper. Saved as `wristband-YYYY-MM-DD.pdf`.
 */
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { CSS_PX_PER_MM, pageSizeMm, pixelRatioFor, type WristbandLayout } from '@/features/wristband/layout';
import { downloadBlob } from './download';

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * html-to-image loses SVG colours that come from CSS classes (routes and tokens came out black), so the computed
 * fill / stroke / colour of every SVG element is written inline first. Same values, so the page looks the same.
 */
export function inlineSvgColors(root: HTMLElement): void {
  for (const n of root.querySelectorAll<SVGElement>('svg *')) {
    const cs = getComputedStyle(n);
    if (cs.fill) n.style.fill = cs.fill;
    if (cs.stroke) n.style.stroke = cs.stroke;
    if (cs.color) n.style.color = cs.color;
  }
}

export async function exportWristbandPdf(
  pages: readonly HTMLElement[],
  layout: WristbandLayout,
  now: Date = new Date(),
): Promise<void> {
  if (pages.length === 0) return;
  const { w, h } = pageSizeMm(layout.paper, layout.orientation);
  const pixelRatio = pixelRatioFor(w, h, CSS_PX_PER_MM);
  const doc = new jsPDF({ unit: 'mm', format: layout.paper, orientation: layout.orientation });
  for (const [i, el] of pages.entries()) {
    inlineSvgColors(el);
    const image = await toPng(el, { pixelRatio, backgroundColor: '#ffffff', style: { boxShadow: 'none' } });
    if (i > 0) doc.addPage();
    // 'FAST' = deflate: an A6 page drops from ~8 MB (raw pixels) to ~80 KB.
    doc.addImage(image, 'PNG', 0, 0, w, h, undefined, 'FAST');
  }
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  downloadBlob(doc.output('blob'), `wristband-${date}.pdf`);
}
