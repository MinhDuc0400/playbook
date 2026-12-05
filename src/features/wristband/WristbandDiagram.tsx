/**
 * Wristband cell diagram (FR-IO-09, D-56, D-62): LOS − 10 to LOS + 10 yd (`diagramExtent`), a line every 5 yd
 * (LOS thicker), motion, routes (from the motion end), option stem + M / Z branches, then the players. Paths are cut
 * at the crop; one that leaves through the top gets its break depth beside the cut, in the player's colour.
 * Always light colours (`print` in the field context).
 */
import { isBlockRoute } from '@/domain/routeTree';
import { memo, useId, useMemo } from 'react';
import { FieldContext } from '@/components/field/FieldContext';
import { PlayerToken } from '@/components/field/PlayerToken';
import { RoutePath } from '@/components/field/RoutePath';
import { fitViewport, toScreen } from '@/components/field/viewport';
import { DEFAULT_BALL_SPOT } from '@/domain/field';
import type {
  FieldConfig,
  MotionAction,
  OptionRouteAction,
  Play,
  PlayerSlot,
  RouteAction,
} from '@/domain/types';
import { wristbandColors } from './colors';
import { diagramExtent, topOverflow, YARD_STEP, type Overflow } from './extent';

const PADDING_PX = 4;
/** Room for the option M / Z labels: drawn 12 px past the branch end, 13 px bold (≈ 7 px half-size) + margin. */
const LABEL_PADDING_PX = 20;
/** Yard number at a cut: bold, white halo so it reads over lines. */
const DEPTH_FONT_PX = 11;
const DEPTH_GAP_PX = 3;

function WristbandDiagramImpl({
  play,
  field,
  widthPx,
  heightPx,
  scale = 1,
  colors,
}: {
  play: Play;
  field: FieldConfig;
  widthPx: number;
  heightPx: number;
  /** Draw at 1 / scale size and let the SVG grow it, so lines, tokens and labels grow with the cell. */
  scale?: number;
  /** Letter → colour shared by the whole sheet (D-59); defaults to this play alone. */
  colors?: ReadonlyMap<string, string>;
}): JSX.Element {
  const w = widthPx / scale;
  const h = heightPx / scale;
  const palette = useMemo(() => colors ?? wristbandColors([play]), [colors, play]);
  const extent = useMemo(() => diagramExtent(play, field), [play, field]);
  const hasOption = play.players.some((p) => p.actions.some((a) => a.type === 'option'));
  const padding = hasOption ? LABEL_PADDING_PX : PADDING_PX;
  const viewport = useMemo(() => fitViewport(w, h, extent, padding), [w, h, extent, padding]);
  const ctx = useMemo(
    () => ({ viewport, field, ballSpot: DEFAULT_BALL_SPOT, print: true }),
    [viewport, field],
  );
  const left = toScreen({ x: extent.minX, y: 0 }, viewport).x;
  const right = toScreen({ x: extent.maxX, y: 0 }, viewport).x;
  const clipId = `wb-clip-${useId().replace(/:/g, '')}`;
  const top = toScreen({ x: 0, y: extent.maxY }, viewport).y;
  const bottom = toScreen({ x: 0, y: extent.minY }, viewport).y;
  const lines: number[] = [];
  // 5-yd lines counted from the LOS, inside the crop.
  for (let y = Math.ceil(extent.minY / YARD_STEP) * YARD_STEP; y <= extent.maxY + 1e-9; y += YARD_STEP)
    lines.push(y);

  return (
    <FieldContext.Provider value={ctx}>
      <svg width={widthPx} height={heightPx} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={top} width={w} height={bottom - top} />
          </clipPath>
        </defs>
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
        <g clipPath={`url(#${clipId})`}>
          {play.players.map((slot) => {
            const motion = slot.actions.find((a): a is MotionAction => a.type === 'motion');
            const route = slot.actions.find((a): a is RouteAction => a.type === 'route');
            const option = slot.actions.find((a): a is OptionRouteAction => a.type === 'option');
            const from = motion?.path[motion.path.length - 1] ?? slot.start;
            const stemEnd = option?.stem[option.stem.length - 1] ?? from;
            const color = palette.get(slot.label);
            return (
              <g key={slot.id}>
                {motion && (
                  <RoutePath
                    from={slot.start}
                    path={motion.path}
                    variant="motion"
                    color={color}
                    testId={`wb-motion-${slot.label}`}
                  />
                )}
                {route && (
                  <RoutePath
                    from={from}
                    path={route.path}
                    smooth={route.smooth}
                    variant="route"
                    block={isBlockRoute(route)}
                    color={color}
                    testId={`wb-route-${slot.label}`}
                  />
                )}
                {option && (
                  <>
                    <RoutePath
                      from={from}
                      path={option.stem}
                      variant="route"
                      color={color}
                      testId={`wb-option-stem-${slot.label}`}
                    />
                    <RoutePath from={stemEnd} path={option.vsMan} variant="option-man" color={color} />
                    <RoutePath from={stemEnd} path={option.vsZone} variant="option-zone" color={color} />
                  </>
                )}
              </g>
            );
          })}
        </g>
        {play.players.map((slot) => {
          const overflow = slotOverflow(slot);
          if (!overflow) return null;
          const c = toScreen({ x: overflow.x, y: extent.maxY }, viewport);
          const flip = c.x > w - 2 * DEPTH_FONT_PX;
          return (
            <text
              key={`d-${slot.id}`}
              data-testid={`wb-depth-${slot.label}`}
              x={flip ? c.x - DEPTH_GAP_PX : c.x + DEPTH_GAP_PX}
              y={c.y + DEPTH_FONT_PX * 0.6}
              textAnchor={flip ? 'end' : 'start'}
              dominantBaseline="central"
              fontSize={DEPTH_FONT_PX}
              fontWeight={800}
              fill={palette.get(slot.label)}
              stroke="#fff"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {overflow.depth}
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

/** Where a slot's route (or option stem, then branch) first leaves through the top of the crop. */
function slotOverflow(slot: PlayerSlot): Overflow | null {
  const motion = slot.actions.find((a): a is MotionAction => a.type === 'motion');
  const route = slot.actions.find((a): a is RouteAction => a.type === 'route');
  const option = slot.actions.find((a): a is OptionRouteAction => a.type === 'option');
  const from = motion?.path[motion.path.length - 1] ?? slot.start;
  if (route) return topOverflow(from, route.path);
  if (!option) return null;
  const stemEnd = option.stem[option.stem.length - 1] ?? from;
  return (
    topOverflow(from, option.stem) ??
    topOverflow(stemEnd, option.vsMan) ??
    topOverflow(stemEnd, option.vsZone)
  );
}

export const WristbandDiagram = memo(WristbandDiagramImpl);
