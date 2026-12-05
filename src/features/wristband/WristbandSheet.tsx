/**
 * Wristband sheet (FR-IO-09, D-56, D-67): pages of the chosen paper laid out in real millimetres; equal cells sized
 * to their content (`sheetGrid`), each with a header strip (call number, play name) over the diagram. Numbers
 * continue across pages. Always light.
 */
import { useMemo } from 'react';
import type { FieldConfig, Format, Play } from '@/domain/types';
import {
  CELL_PAD_MM,
  CSS_PX_PER_MM,
  HEADER_LINE,
  pageSizeMm,
  paginate,
  sheetGrid,
  type RectMm,
  type SheetGrid,
  type WristbandLayout,
} from './layout';
import { wristbandColors } from './colors';
import { sheetExtent, type ExtentYd } from './extent';
import { WristbandDiagram } from './WristbandDiagram';

const CUT = '0.2mm dashed #94a3b8';

/** One window, label margin and grid for the whole sheet (D-65, D-67). */
export function sheetLayout(
  plays: readonly Play[],
  layout: WristbandLayout,
  fields: Record<Format, FieldConfig>,
): { frame: ExtentYd; labelRoom: boolean; grid: SheetGrid } {
  const frame = sheetExtent(plays, fields);
  const labelRoom = plays.some((p) => p.players.some((s) => s.actions.some((a) => a.type === 'option')));
  const aspect = (frame.maxY - frame.minY) / Math.max(frame.maxX - frame.minX, 1e-6);
  return { frame, labelRoom, grid: sheetGrid(layout, aspect, labelRoom) };
}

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
  const colors = useMemo(() => wristbandColors(plays), [plays]);
  // Every cell shares one window, label margin and size, so all diagrams are laid out alike.
  const { frame, labelRoom, grid } = useMemo(
    () => sheetLayout(plays, layout, fields),
    [plays, layout, fields],
  );
  const { cells, scale: k, headerMm } = grid;
  const pages = paginate(plays, cells.length);
  const fontMm = headerMm / HEADER_LINE;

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
            const diagramH = (cell.h - 2 * CELL_PAD_MM - headerMm) * CSS_PX_PER_MM;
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
                    frame={frame}
                    labelRoom={labelRoom}
                  />
                )}
              </div>
            );
          })}
          {layout.cutLines && <CutLines cells={cells} cols={layout.cols} />}
        </div>
      ))}
    </div>
  );
}

/** Dashed lines along the inner cell borders and the margin edge. */
function CutLines({ cells, cols: wanted }: { cells: readonly RectMm[]; cols: number }): JSX.Element {
  const cols = Math.min(wanted, cells.length);
  const rows = Math.ceil(cells.length / cols);
  const first = cells[0]!;
  const last = cells[cells.length - 1]!;
  const x0 = first.x;
  const y0 = first.y;
  const x1 = last.x + last.w;
  const y1 = last.y + last.h;
  const xs = Array.from({ length: cols + 1 }, (_, i) => x0 + i * first.w);
  const ys = Array.from({ length: rows + 1 }, (_, i) => y0 + i * first.h);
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
