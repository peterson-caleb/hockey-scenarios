import type { Area, Drill, Frame, XY, Zone } from './types';

// Spec B5: reflect every x coordinate across the rink center line, including
// routes, puck, answer areas and replays. Actor IDs stay the same.

export function mirrorDrill(drill: Drill): Drill {
  const W = drill.rink.widthFt;
  const mx = (p: XY): XY => [W - p[0], p[1]];
  const mArea = <T extends Area>(a: T): T =>
    'center' in a ? { ...a, center: mx(a.center) } : { ...a, polygon: a.polygon.map(mx) };
  const mFrame = (f: Frame): Frame => ({
    ...f,
    xy: Object.fromEntries(Object.entries(f.xy).map(([k, v]) => [k, mx(v)])),
    puck: f.puck ? { ...f.puck, ...(f.puck.xy ? { xy: mx(f.puck.xy) } : {}) } : f.puck,
    routes: f.routes ? Object.fromEntries(Object.entries(f.routes).map(([k, v]) => [k, v.map(mx)])) : f.routes,
    ...(f.face ? { face: Object.fromEntries(Object.entries(f.face).map(([k, a]) => [k, (540 - a) % 360])) } : {}),
  });
  return {
    ...drill,
    shared: drill.shared.map(mFrame),
    branches: drill.branches.map((b) => ({
      ...b,
      frames: b.frames.map(mFrame),
      read: { ...b.read, zones: b.read.zones?.map((z) => mArea(z) as Zone) },
      review: {
        model: b.review.model.map(mFrame),
        contrast: b.review.contrast
          ? { ifWithin: mArea(b.review.contrast.ifWithin), frames: b.review.contrast.frames.map(mFrame) }
          : undefined,
      },
    })),
  };
}

export function mirrorPoint(drill: Drill, p: XY): XY {
  return [drill.rink.widthFt - p[0], p[1]];
}
