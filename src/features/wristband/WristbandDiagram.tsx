/**
 * Wristband cell diagram (FR-IO-09, D-56, D-62, D-63): LOS − 10 to LOS + 10 yd (`diagramExtent`), a line every
 * 5 yd (LOS thicker), motion, routes (from the motion end), option stem + M / Z branches, then the players. A route
 * deeper than 10 yd is squeezed into the frame and keeps its arrow; its real break depth sits beside the break, in
 * the player's colour.
 * Always light colours (`print` in the field context).
 */
import { isBlockRoute } from '@/domain/routeTree';
import { memo, useMemo } from 'react';
import { FieldContext } from '@/components/field/FieldContext';
import { arrowHead } from '@/components/field/paths';
import { PlayerToken, tokenRadiusPx } from '@/components/field/PlayerToken';
import { RoutePath } from '@/components/field/RoutePath';
import { fitViewport, toScreen, type ScreenPoint, type Viewport } from '@/components/field/viewport';
import { DEFAULT_BALL_SPOT } from '@/domain/field';
import type {
  FieldConfig,
  MotionAction,
  OptionRouteAction,
  Play,
  PlayerSlot,
  Point,
  RouteAction,
} from '@/domain/types';
import { wristbandColors } from './colors';
import { placeDepthLabel, type LabelObstacles } from './depthLabel';
import { DRAW_PAD_PX, LABEL_PAD_PX } from './layout';
import { diagramExtent, squeezeDeep, YARD_STEP, type DepthMark, type ExtentYd } from './extent';

/** Yard number at a break: bold, small, white halo so it reads over lines (D-68). */
const DEPTH_FONT_PX = 9;
/** Route arrowhead length (D-68): smaller than the editor's, the line stops inside it. */
const WB_ARROW_PX = 6;

function WristbandDiagramImpl({
  play,
  field,
  widthPx,
  heightPx,
  scale = 1,
  colors,
  frame,
  labelRoom,
}: {
  play: Play;
  field: FieldConfig;
  widthPx: number;
  heightPx: number;
  /** Draw at 1 / scale size and let the SVG grow it, so lines, tokens and labels grow with the cell. */
  scale?: number;
  /** Letter → colour shared by the whole sheet (D-59); defaults to this play alone. */
  colors?: ReadonlyMap<string, string>;
  /** Window shared by the whole sheet (D-65); defaults to this play alone. */
  frame?: ExtentYd;
  /** Leave room for option M / Z labels; the sheet sets it for all cells when any play has an option. */
  labelRoom?: boolean;
}): JSX.Element {
  const w = widthPx / scale;
  const h = heightPx / scale;
  const palette = useMemo(() => colors ?? wristbandColors([play]), [colors, play]);
  const extent = useMemo(() => frame ?? diagramExtent(play, field), [frame, play, field]);
  const hasOption = labelRoom ?? play.players.some((p) => p.actions.some((a) => a.type === 'option'));
  const padding = hasOption ? LABEL_PAD_PX : DRAW_PAD_PX;
  const viewport = useMemo(() => {
    const vp = fitViewport(w, h, extent, padding);
    // Sit on the bottom of the cell (D-66): spare height goes to the top, where the number and name are.
    const cy = extent.minY + (h / 2 - padding) / vp.scale;
    return { ...vp, center: { x: vp.center.x, y: cy } };
  }, [w, h, extent, padding]);
  const ctx = useMemo(
    () => ({ viewport, field, ballSpot: DEFAULT_BALL_SPOT, print: true }),
    [viewport, field],
  );
  const obstacles = useMemo(() => drawnObstacles(play, viewport), [play, viewport]);
  const left = toScreen({ x: extent.minX, y: 0 }, viewport).x;
  const right = toScreen({ x: extent.maxX, y: 0 }, viewport).x;
  const lines: number[] = [];
  // 5-yd lines counted from the LOS, inside the crop.
  for (let y = Math.ceil(extent.minY / YARD_STEP) * YARD_STEP; y <= extent.maxY + 1e-9; y += YARD_STEP)
    lines.push(y);

  return (
    <FieldContext.Provider value={ctx}>
      <svg width={widthPx} height={heightPx} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
        {lines.map((y) => {
          const sy = toScreen({ x: 0, y }, viewport).y;
          const los = y === 0;
          return (
            <line
              key={y}
              data-testid={los ? 'wb-los' : 'wb-yard-line'}
              x1={left}
              x2={right}
              y1={sy}
              y2={sy}
              stroke={los ? '#0f172a' : '#94a3b8'}
              strokeWidth={los ? 2 : 1}
            />
          );
        })}
        {play.players.map((slot) => {
          const d = drawnPaths(slot);
          const color = palette.get(slot.label);
          return (
            <g key={slot.id}>
              {d.motion && (
                <RoutePath
                  from={slot.start}
                  path={d.motion}
                  variant="motion"
                  color={color}
                  testId={`wb-motion-${slot.label}`}
                />
              )}
              {d.route && (
                <RoutePath
                  from={d.from}
                  path={d.route.path}
                  smooth={d.route.smooth}
                  variant="route"
                  block={d.route.block}
                  color={color}
                  arrowSize={WB_ARROW_PX}
                  testId={`wb-route-${slot.label}`}
                />
              )}
              {d.option && (
                <>
                  <RoutePath
                    from={d.from}
                    path={d.option.stem}
                    variant="route"
                    color={color}
                    arrowSize={WB_ARROW_PX}
                    testId={`wb-option-stem-${slot.label}`}
                  />
                  <RoutePath
                    from={d.option.stemEnd}
                    path={d.option.vsMan}
                    variant="option-man"
                    color={color}
                  />
                  <RoutePath
                    from={d.option.stemEnd}
                    path={d.option.vsZone}
                    variant="option-zone"
                    color={color}
                  />
                </>
              )}
            </g>
          );
        })}
        {play.players.map((slot) => {
          const mark = drawnPaths(slot).mark;
          if (!mark) return null;
          const text = String(mark.depth);
          // Right beside the break, in the most open spot around it (D-68).
          const c = placeDepthLabel(toScreen(mark.at, viewport), text, DEPTH_FONT_PX, obstacles, { w, h });
          return (
            <text
              key={`d-${slot.id}`}
              data-testid={`wb-depth-${slot.label}`}
              x={c.x}
              y={c.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={DEPTH_FONT_PX}
              fontWeight={800}
              fill={palette.get(slot.label)}
              stroke="#fff"
              strokeWidth={2.5}
              paintOrder="stroke"
            >
              {text}
            </text>
          );
        })}
        {play.players.map((p) => (
          <PlayerToken
            key={p.id}
            id={p.id}
            side={play.side}
            label={p.label}
            pos={p.start}
            color={palette.get(p.label)}
          />
        ))}
      </svg>
    </FieldContext.Provider>
  );
}

interface DrawnPaths {
  /** Where the route / option starts: the motion end, else the start. */
  from: Point;
  motion?: readonly Point[];
  route?: { path: Point[]; smooth?: readonly boolean[]; block: boolean };
  option?: { stem: Point[]; stemEnd: Point; vsMan: Point[]; vsZone: Point[] };
  mark: DepthMark | null;
}

/** A slot's paths as drawn on the wristband: routes deeper than LOS + 10 squeezed into the frame (D-63). */
function drawnPaths(slot: PlayerSlot): DrawnPaths {
  const motion = slot.actions.find((a): a is MotionAction => a.type === 'motion');
  const route = slot.actions.find((a): a is RouteAction => a.type === 'route');
  const option = slot.actions.find((a): a is OptionRouteAction => a.type === 'option');
  const from = motion?.path[motion.path.length - 1] ?? slot.start;
  const out: DrawnPaths = { from, motion: motion?.path, mark: null };
  if (route) {
    const { lines, mark } = squeezeDeep([[from, ...route.path]]);
    out.route = { path: lines[0]!.slice(1), smooth: route.smooth, block: isBlockRoute(route) };
    out.mark = mark;
  } else if (option) {
    const stemEnd = option.stem[option.stem.length - 1] ?? from;
    const { lines, mark } = squeezeDeep([
      [from, ...option.stem],
      [stemEnd, ...option.vsMan],
      [stemEnd, ...option.vsZone],
    ]);
    const [stem, man, zone] = lines as [Point[], Point[], Point[]];
    out.option = {
      stem: stem.slice(1),
      stemEnd: stem[stem.length - 1]!,
      vsMan: man.slice(1),
      vsZone: zone.slice(1),
    };
    out.mark = mark;
  }
  return out;
}

/** Every drawn line, arrowhead and token of the cell, in screen px, for placing depth numbers. */
function drawnObstacles(play: Play, vp: Viewport): LabelObstacles {
  const segments: { a: ScreenPoint; b: ScreenPoint }[] = [];
  const add = (from: Point, path: readonly Point[] | undefined, arrow: boolean): void => {
    if (!path || path.length === 0) return;
    const pts = [from, ...path].map((p) => toScreen(p, vp));
    for (let i = 1; i < pts.length; i += 1) segments.push({ a: pts[i - 1]!, b: pts[i]! });
    const head = arrow ? arrowHead(pts, WB_ARROW_PX) : null;
    if (head) for (let i = 0; i < 3; i += 1) segments.push({ a: head[i]!, b: head[(i + 1) % 3]! });
  };
  for (const slot of play.players) {
    const d = drawnPaths(slot);
    add(slot.start, d.motion, false);
    if (d.route) add(d.from, d.route.path, !d.route.block);
    if (d.option) {
      add(d.from, d.option.stem, true);
      add(d.option.stemEnd, d.option.vsMan, false);
      add(d.option.stemEnd, d.option.vsZone, false);
    }
  }
  const r = tokenRadiusPx(vp);
  return { segments, circles: play.players.map((p) => ({ c: toScreen(p.start, vp), r })) };
}

export const WristbandDiagram = memo(WristbandDiagramImpl);
