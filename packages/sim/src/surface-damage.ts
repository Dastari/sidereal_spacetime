import type {
  DeckColliderSegment,
  DeckCollisionFrame,
  DeckObstacle,
} from "./construction-collision";
/** Ship or station coordinates in metres. Height is measured from the deck floor. */
export interface SurfaceImpact {
  targetId: string;
  kind: string;
  weaponId: string;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  hits: number;
  atMs: number;
  expiresMs: number;
}

export interface DamagePatch {
  marks: SurfaceImpact[];
  panes: SurfaceImpact[];
}

/** One entry per pane, independent of cosmetic eviction. The last round starts the fracture. */
export function addImpact(
  patch: DamagePatch,
  hit: SurfaceImpact,
  pane: boolean,
  limit: number,
  mergeM: number,
  paneStep = 1,
) {
  if (pane) {
    const index = patch.panes.findIndex((p) => p.targetId === hit.targetId);
    const old = patch.panes[index];
    const step = Math.max(1, paneStep);
    const next = Math.min(3, (old?.hits ?? 0) + step);
    if (!old) patch.panes.push({ ...hit, hits: Math.max(hit.hits, next) });
    else if (old.hits < 3)
      patch.panes[index] = { ...hit, hits: Math.max(hit.hits, next) };
    return;
  }
  const marks = patch.marks;
  const at = marks.findIndex(
    (m) =>
      m.targetId === hit.targetId &&
      m.kind === hit.kind &&
      m.nx * hit.nx + m.ny * hit.ny + m.nz * hit.nz > 0.99 &&
      Math.hypot(m.x - hit.x, m.y - hit.y, m.z - hit.z) <= mergeM,
  );
  const prior = at < 0 ? undefined : marks.splice(at, 1)[0];
  marks.push(
    prior
      ? {
          ...prior,
          atMs: hit.atMs,
          expiresMs: hit.expiresMs,
          weaponId: hit.weaponId,
          hits: Math.min(65535, prior.hits + 1),
        }
      : hit,
  );
  if (marks.length > limit) marks.splice(0, marks.length - limit);
}

export function expireImpacts(patch: DamagePatch, now: number): DamagePatch {
  const keep = (m: SurfaceImpact) => !m.expiresMs || m.expiresMs > now;
  return { marks: patch.marks.filter(keep), panes: patch.panes.filter(keep) };
}

/** Ship glazing rests on an eleven-texel wall. Stations also have a lintel. */
export const SHIP_WINDOW_SILL_M = 11 / 16;
export const WINDOW_SILL_M = 1.1;
export const WINDOW_TOP_M = 2.25;

/** A repair names a specific impact, not an array index that eviction can reuse. */
export const surfaceRepairId = (
  rowId: string,
  p: SurfaceImpact,
  pane: boolean,
) =>
  (pane ? "pane:" : "mark:") +
  // Exterior view rows have a delivery group after the private JSON key.
  JSON.stringify([
    rowId.replace(/#\d+$/, ""),
    p.targetId,
    p.atMs,
    p.x,
    p.y,
    p.z,
  ]);

export interface Aperture {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  sillM: number;
}
export const vaultablePane = (g: Aperture) =>
  g.sillM === SHIP_WINDOW_SILL_M && Math.hypot(g.bx - g.ax, g.by - g.ay) >= 0.8;

/** Split a merged partition precisely at each missing one-metre pane. A body still
 * has to fit between the ends and stand on valid floor on the other side. */
export function openPartitions(
  walls: readonly DeckColliderSegment[],
  gaps: readonly Aperture[],
) {
  let result = walls;
  for (const g of gaps) {
    if (!vaultablePane(g)) continue;
    const horizontal = g.ay === g.by,
      axis = horizontal ? 0 : 1,
      cross = 1 - axis,
      line = horizontal ? g.ay : g.ax,
      lo = Math.min(horizontal ? g.ax : g.ay, horizontal ? g.bx : g.by),
      hi = Math.max(horizontal ? g.ax : g.ay, horizontal ? g.bx : g.by);
    result = result.flatMap((w) => {
      if (
        !w.id.startsWith("partition:") ||
        w.a[cross] !== line ||
        w.b[cross] !== line
      )
        return [w];
      const [a, b] = w.a[axis] < w.b[axis] ? [w.a, w.b] : [w.b, w.a];
      if (b[axis] <= lo || a[axis] >= hi) return [w];
      const parts: (typeof w)[] = [];
      if (a[axis] < lo)
        parts.push({ ...w, a, b: horizontal ? [lo, line] : [line, lo] });
      if (b[axis] > hi)
        parts.push({
          ...w,
          id: w.id + "@" + hi,
          a: horizontal ? [hi, line] : [line, hi],
          b,
        });
      return parts;
    });
  }
  return result;
}

/** Shared by ship walking and the vault prompt. A sill is a solid obstacle
 * whose edges block walking. Only the existing vault rules can cross it. */
export function withWindowSills(
  frame: DeckCollisionFrame,
  gaps: readonly Aperture[],
): DeckCollisionFrame {
  if (!gaps.length) return frame;
  const sills: DeckObstacle[] = [];
  const edges: DeckColliderSegment[] = [];
  for (const g of gaps) {
    if (!vaultablePane(g)) continue;
    const { ax, ay, bx, by, sillM } = g;
    const half = 1 / 16,
      x = ay === by ? 0 : half,
      y = ax === bx ? 0 : half;
    const id = "window-sill:" + ax + "," + ay + ":" + bx + "," + by;
    const vertices: DeckObstacle["vertices"] = [
      [ax + x, ay + y],
      [bx + x, by + y],
      [bx - x, by - y],
      [ax - x, ay - y],
    ];
    sills.push({ id, definitionId: "window-sill", vertices, topM: sillM });
    vertices.forEach((a, i) =>
      edges.push({
        id: id + ":" + i,
        a,
        b: vertices[(i + 1) % 4],
        halfWidthM: 0,
      }),
    );
  }
  return sills.length
    ? {
        ...frame,
        obstacles: [...frame.obstacles, ...sills],
        segments: [...openPartitions(frame.segments, gaps), ...edges],
      }
    : frame;
}
