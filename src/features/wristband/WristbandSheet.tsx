/**
 * Wristband sheet (FR-IO-09, D-56): pages of the chosen paper laid out in real millimetres, equal cells, each with
 * the call number, the play name and the cropped diagram. Numbers continue across pages. Always light.
 */
import { useMemo } from 'react';
import type { FieldConfig, Format, Play } from '@/domain/types';
import {
  cellRectsMm,
  cellScale,
  CSS_PX_PER_MM,
  pageSizeMm,
  paginate,
  type NumberSize,
  type WristbandLayout,
} from './layout';
import { wristbandColors } from './colors';
import { WristbandDiagram } from './WristbandDiagram';

/** Number size steps (mm) for the reference cell; the header strip is 1.3 × that. */
export const NUMBER_FONT_MM: Record<NumberSize, number> = { sm: 4, md: 6, lg: 9 };
const CELL_PAD_MM = 1;
const CUT = '0.2mm dashed #94a3b8';

export function WristbandSheet({
  plays,
  layout,
  fields,
  onPageRef,
}: {
  plays: readonly Play[];
  layout: WristbandLayout;
  fields: Record<Format, FieldConfig>;
  /** Export: the page elements, in order. */
  onPageRef?: (index: number, el: HTMLDivElement | null) => void;
}): JSX.Element {
  const page = pageSizeMm(layout.paper, layout.orientation);
  const cells = cellRectsMm(layout);
  const pages = paginate(plays, cells.length);
  const colors = useMemo(() => wristbandColors(plays), [plays]);
  // Bigger cells (big paper, few cells) scale the number and the drawing up so they stay readable.
  const k = cells[0] ? cellScale(cells[0]) : 1;
  const fontMm = NUMBER_FONT_MM[layout.numberSize] * k;
  const headerMm = fontMm * 1.3;

  return (
    <div className="flex flex-col items-start gap-4">
      {pages.map((items, pi) => (
        <div
          key={pi}
          ref={(el) => onPageRef?.(pi, el)}
          data-testid="wb-page"
          style={{
            position: 'relative',
            width: `${page.w}mm`,
            height: `${page.h}mm`,
            background: '#fff',
            color: '#0f172a',
            colorScheme: 'light',
            boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
            flex: 'none',
          }}
        >
          {items.map((play, ci) => {
            const cell = cells[ci]!;
            const n = pi * cells.length + ci + 1;
            const diagramW = (cell.w - 2 * CELL_PAD_MM) * CSS_PX_PER_MM;
            // The header sits on top of the diagram (D-61), so the drawing gets the whole cell.
            const diagramH = (cell.h - 2 * CELL_PAD_MM) * CSS_PX_PER_MM;
            return (
              <div
                key={`${play.id}-${n}`}
                data-testid="wb-cell"
                style={{
                  position: 'absolute',
                  left: `${cell.x}mm`,
                  top: `${cell.y}mm`,
                  width: `${cell.w}mm`,
                  height: `${cell.h}mm`,
                  padding: `${CELL_PAD_MM}mm`,
                  boxSizing: 'border-box',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    zIndex: 1,
                    top: `${CELL_PAD_MM}mm`,
                    left: `${CELL_PAD_MM}mm`,
                    maxWidth: `${cell.w - 2 * CELL_PAD_MM}mm`,
                    paddingRight: '1mm',
                    background: 'rgba(255, 255, 255, 0.85)',
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: '1.5mm',
                    height: `${headerMm}mm`,
                    lineHeight: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                  }}
                >
                  <span data-testid="wb-number" style={{ fontSize: `${fontMm}mm`, fontWeight: 800 }}>
                    {n}
                  </span>
                  {layout.showName && (
                    <span
                      data-testid="wb-name"
                      style={{
                        fontSize: `${Math.max(2.5, fontMm * 0.55)}mm`,
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {play.name}
                    </span>
                  )}
                </div>
                {diagramW > 0 && diagramH > 0 && (
                  <WristbandDiagram
                    play={play}
                    field={fields[play.format]}
                    widthPx={diagramW}
                    heightPx={diagramH}
                    scale={k}
                    colors={colors}
                  />
                )}
              </div>
            );
          })}
          {layout.cutLines && <CutLines layout={layout} />}
        </div>
      ))}
    </div>
  );
}

/** Dashed lines along the inner cell borders and the margin edge. */
function CutLines({ layout }: { layout: WristbandLayout }): JSX.Element {
  const cells = cellRectsMm(layout);
  const first = cells[0]!;
  const last = cells[cells.length - 1]!;
  const x0 = first.x;
  const y0 = first.y;
  const x1 = last.x + last.w;
  const y1 = last.y + last.h;
  const xs = Array.from({ length: layout.cols + 1 }, (_, i) => x0 + i * first.w);
  const ys = Array.from({ length: layout.rows + 1 }, (_, i) => y0 + i * first.h);
  const line = (key: string, style: React.CSSProperties): JSX.Element => (
    <div
      key={key}
      data-testid="wb-cut-line"
      style={{ position: 'absolute', pointerEvents: 'none', ...style }}
    />
  );
  return (
    <>
      {xs.map((x) =>
        line(`v${x}`, { left: `${x}mm`, top: `${y0}mm`, height: `${y1 - y0}mm`, borderLeft: CUT }),
      )}
      {ys.map((y) =>
        line(`h${y}`, { top: `${y}mm`, left: `${x0}mm`, width: `${x1 - x0}mm`, borderTop: CUT }),
      )}
    </>
  );
}
