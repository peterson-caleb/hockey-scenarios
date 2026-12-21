import { useId, useMemo, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { boardsPath, markings, NHL } from '../core/rink';
import { upIce } from '../core/facing';
import type { PuckSample } from '../core/timeline';
import type { Area, Drill, XY, Zone } from '../core/types';

export const COLORS = {
  navy: '#15324b',
  teal: '#0e7c6b',
  tealSoft: 'rgba(14,124,107,0.22)',
  red: '#c4473d',
  amber: '#d99a06',
  ice: '#f4f9fc',
  boards: '#6f97ad',
  line: '#e3a3a0',
  blue: '#7fa7dc',
};

export interface ZoneDraw {
  zone: Zone | (Area & { grade: number; id: string });
  color?: string;
  label?: string;
  selected?: boolean;
}

export interface RinkProps {
  drill: Drill; // already oriented
  actors: Record<string, XY>;
  /** Degrees per actor; missing players face up ice. */
  facing?: Record<string, number>;
  /** Players who show a sight cone. Others show only the point of the oval. */
  cones?: string[];
  puck: PuckSample | null;
  highlight?: string[];
  zones?: ZoneDraw[];
  marker?: XY | null;
  markerLabel?: string;
  probe?: XY | null;
  arrow?: [XY, XY] | null;
  pulseRole?: boolean;
  caption?: string | null;
  interactive?: boolean;
  onPointer?: (kind: 'down' | 'move' | 'up', p: XY) => void;
  onKey?: (e: KeyboardEvent<SVGSVGElement>) => void;
  ariaLabel?: string;
  /** Editor drawing under the players (routes, earlier positions). */
  underlay?: ReactNode;
  /** Editor drawing over everything (live stroke). */
  overlay?: ReactNode;
  /** Text shown on each oval when it differs from the internal id. */
  labels?: Record<string, string>;
}

const ACTOR_R = 2.6;
/** Player body: an oval, shoulders wider than front to back, with a nose showing where they look. */
const BODY_RX = 2.05;
const BODY_RY = 2.85;
const PAD = 3;

/** Draw offset for a held puck: toward rink center and toward the far end, mirror-symmetric. */
export function puckOffset(drill: Drill) {
  const cx = drill.rink.widthFt / 2;
  const sy = drill.rink.defend === 'top' ? 1 : -1;
  return (p: XY): XY => [p[0] < cx ? 2.4 : p[0] > cx ? -2.4 : 0, 2.4 * sy];
}

function Arrow({ from, to }: { from: XY; to: XY }) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  const start: XY = [from[0] + ux * (ACTOR_R + 0.8), from[1] + uy * (ACTOR_R + 0.8)];
  const tip: XY = [to[0] - ux * 0.5, to[1] - uy * 0.5];
  const h = 2.2;
  const base: XY = [tip[0] - ux * h, tip[1] - uy * h];
  const left: XY = [base[0] - uy * h * 0.6, base[1] + ux * h * 0.6];
  const right: XY = [base[0] + uy * h * 0.6, base[1] - ux * h * 0.6];
  return (
    <g>
      <line x1={start[0]} y1={start[1]} x2={base[0]} y2={base[1]} stroke={COLORS.teal} strokeWidth={0.7} strokeLinecap="round" />
      <polygon points={`${tip} ${left} ${right}`} fill={COLORS.teal} />
    </g>
  );
}

function AreaShape({ a, fill, stroke, dash, w = 0.35 }: { a: Area; fill: string; stroke: string; dash?: string; w?: number }) {
  if ('center' in a)
    return <circle cx={a.center[0]} cy={a.center[1]} r={a.r} fill={fill} stroke={stroke} strokeWidth={w} strokeDasharray={dash} />;
  return <polygon points={a.polygon.map((p) => p.join(',')).join(' ')} fill={fill} stroke={stroke} strokeWidth={w} strokeDasharray={dash} />;
}

export function Rink(p: RinkProps) {
  const { drill } = p;
  const { rink } = drill;
  const W = rink.widthFt;
  const L = rink.lengthFt;
  const clipId = useId().replace(/:/g, '');
  const m = useMemo(() => markings(rink), [rink]);
  const boards = useMemo(() => boardsPath(rink), [rink]);
  const svgRef = useRef<SVGSVGElement>(null);
  const home = new Set(drill.teams.home);
  const holder = p.puck?.holder ?? null;

  const toFeet = (e: PointerEvent<SVGSVGElement>): XY | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const r = pt.matrixTransform(ctm.inverse());
    return [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10];
  };
  const handler = (kind: 'down' | 'move' | 'up') => (e: PointerEvent<SVGSVGElement>) => {
    if (!p.onPointer) return;
    if (kind === 'down') svgRef.current?.setPointerCapture(e.pointerId);
    if (kind === 'move' && e.buttons === 0 && e.pointerType === 'mouse') return;
    const f = toFeet(e);
    if (f) p.onPointer(kind, f);
  };

  const ids = Object.keys(p.actors);
  const ordered = [...ids.filter((id) => id !== drill.role), drill.role].filter((id) => p.actors[id]);

  return (
    <svg
      ref={svgRef}
      className={`rink${p.interactive ? ' interactive' : ''}`}
      viewBox={`${-PAD} ${-PAD} ${W + 2 * PAD} ${L + 2 * PAD}`}
      role="img"
      aria-label={p.ariaLabel ?? 'Rink'}
      tabIndex={p.interactive ? 0 : -1}
      onPointerDown={handler('down')}
      onPointerMove={handler('move')}
      onPointerUp={handler('up')}
      onPointerCancel={handler('up')}
      onKeyDown={p.onKey}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={boards} />
        </clipPath>
      </defs>
      <path d={boards} fill={COLORS.ice} />
      <g clipPath={`url(#${clipId})`}>
        {m.blueLines.map((y) => (
          <rect key={`b${y}`} x={0} y={y - 0.5} width={W} height={1} fill={COLORS.blue} />
        ))}
        {m.centerLine !== null && <rect x={0} y={m.centerLine - 0.5} width={W} height={1} fill={COLORS.line} />}
        {m.centerCircle && <circle cx={m.centerCircle[0]} cy={m.centerCircle[1]} r={15} fill="none" stroke={COLORS.blue} strokeWidth={0.3} />}
        {m.goalLines.map((y) => (
          <line key={`g${y}`} x1={0} x2={W} y1={y} y2={y} stroke={COLORS.line} strokeWidth={0.35} />
        ))}
        {m.circles.map(([x, y]) => (
          <g key={`c${x},${y}`}>
            <circle cx={x} cy={y} r={NHL.circleRFt} fill="none" stroke={COLORS.line} strokeWidth={0.3} />
            <circle cx={x} cy={y} r={1} fill={COLORS.line} />
          </g>
        ))}
        {m.dots.map(([x, y]) => (
          <circle key={`d${x},${y}`} cx={x} cy={y} r={1} fill={COLORS.line} />
        ))}
        {m.nets.map((n) => {
          const r = NHL.creaseRFt;
          const sweep = n.dir === 1 ? 0 : 1;
          return (
            <g key={`n${n.y}`}>
              <path d={`M ${n.x - r} ${n.y} A ${r} ${r} 0 0 ${sweep} ${n.x + r} ${n.y} Z`} fill="#cfe6f3" stroke={COLORS.line} strokeWidth={0.25} />
              <rect
                x={n.x - NHL.netWidthFt / 2}
                y={n.dir === 1 ? n.y - NHL.netDepthFt : n.y}
                width={NHL.netWidthFt}
                height={NHL.netDepthFt}
                fill="#fff"
                stroke={COLORS.red}
                strokeWidth={0.4}
              />
            </g>
          );
        })}
      </g>
      <path d={boards} fill="none" stroke={COLORS.boards} strokeWidth={0.8} />

      {p.zones?.map((z, i) => {
        const c = z.color ?? COLORS.teal;
        const g = z.zone.grade;
        return (
          <g key={`z${i}`} opacity={0.95}>
            <AreaShape
              a={z.zone}
              fill={g === 2 ? `${c}38` : g === 1 ? `${c}14` : 'none'}
              stroke={c}
              dash={g === 2 ? undefined : '1.2 0.9'}
              w={z.selected ? 0.8 : 0.35}
            />
            {z.label && 'center' in z.zone && (
              <text x={z.zone.center[0]} y={z.zone.center[1] + z.zone.r + 3} className="zone-label" fill={c}>
                {z.label}
              </text>
            )}
          </g>
        );
      })}

      {p.underlay}

      {p.arrow && <Arrow from={p.arrow[0]} to={p.arrow[1]} />}

      {p.marker && (
        <g className="marker" pointerEvents="none">
          <circle cx={p.marker[0]} cy={p.marker[1]} r={2.4} fill="rgba(255,255,255,0.7)" stroke={COLORS.teal} strokeWidth={0.6} strokeDasharray="1 0.6" />
          <line x1={p.marker[0] - 1.2} x2={p.marker[0] + 1.2} y1={p.marker[1]} y2={p.marker[1]} stroke={COLORS.teal} strokeWidth={0.35} />
          <line x1={p.marker[0]} x2={p.marker[0]} y1={p.marker[1] - 1.2} y2={p.marker[1] + 1.2} stroke={COLORS.teal} strokeWidth={0.35} />
        </g>
      )}

      {ordered.map((id) => {
        const [x, y] = p.actors[id];
        const isRole = id === drill.role;
        const hl = p.highlight?.includes(id);
        const fill = home.has(id) ? COLORS.navy : COLORS.red;
        return (
          <g key={id} transform={`translate(${x} ${y})`} pointerEvents="none">
            {hl && <circle r={ACTOR_R + 2.2} fill="none" stroke={COLORS.amber} strokeWidth={0.9} className="cue-ring" />}
            <g transform={`rotate(${(p.facing?.[id] ?? upIce(drill, id)).toFixed(1)})`}>
              {isRole && <ellipse rx={BODY_RX + 1.1} ry={BODY_RY + 1.1} fill="#fff" stroke={COLORS.teal} strokeWidth={0.8} className={p.pulseRole ? 'role-pulse' : undefined} />}
              {p.cones?.includes(id) && <polygon points={`${BODY_RX - 0.4},-1.1 ${BODY_RX + 7},-3.6 ${BODY_RX + 7},3.6 ${BODY_RX - 0.4},1.1`} fill={fill} opacity={0.18} />}
              <polygon points={`${BODY_RX + 1.5},0 ${BODY_RX - 0.4},-1.5 ${BODY_RX - 0.4},1.5`} fill={fill} />
              <ellipse rx={BODY_RX} ry={BODY_RY} fill={fill} stroke={home.has(id) ? 'none' : '#fff'} strokeWidth={home.has(id) ? 0 : 0.3} />
              {holder === id && <ellipse rx={BODY_RX + 0.45} ry={BODY_RY + 0.45} fill="none" stroke="#111" strokeWidth={0.35} />}
            </g>
            <text className="actor-label" y={0.95}>
              {p.labels?.[id] ?? id}
            </text>
          </g>
        );
      })}

      {p.marker && p.markerLabel && (
        <text x={p.marker[0]} y={p.marker[1] - 3.6} className="marker-label" pointerEvents="none">
          {p.markerLabel}
        </text>
      )}

      {p.puck && <circle cx={p.puck.xy[0]} cy={p.puck.xy[1]} r={0.95} fill="#111" stroke="#fff" strokeWidth={0.3} pointerEvents="none" />}

      {p.probe && (
        <g pointerEvents="none">
          <circle cx={p.probe[0]} cy={p.probe[1]} r={0.7} fill={COLORS.amber} stroke="#000" strokeWidth={0.2} />
        </g>
      )}

      {p.overlay}

      {p.caption && (
        <g pointerEvents="none">
          <rect x={2} y={L - 9} width={W - 4} height={7} rx={1.5} fill="rgba(21,50,75,0.9)" />
          <text x={W / 2} y={L - 4.4} className="caption">
            {p.caption}
          </text>
        </g>
      )}
    </svg>
  );
}
