import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type {
  StationPlan,
  StationPoint,
  StationRoom,
} from "@sidereal/content/station-plan-rules";
import {
  pinnedStationPlan,
  stationRectCorners,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type { StationPose } from "../station/exterior";
import type { LampBlocker, LampOutline } from "./types";

/** Pairs of ends in local X/Z, ready to project without walking a mesh. */
export function outline(edges: number[]): LampOutline {
  let r2 = 0;
  for (let i = 0; i < edges.length; i += 2)
    r2 = Math.max(r2, edges[i]! ** 2 + edges[i + 1]! ** 2);
  return { edges: Float32Array.from(edges), radius: Math.sqrt(r2) };
}

export function rectangle(
  edges: number[],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
) {
  edges.push(x0, z0, x1, z0, x1, z0, x1, z1, x1, z1, x0, z1, x0, z1, x0, z0);
}

export function polygon(
  edges: number[],
  points: readonly (readonly [number, number])[],
) {
  let last = points[points.length - 1]!;
  for (const p of points) {
    edges.push(last[0], -last[1], p[0], -p[1]);
    last = p;
  }
}

function jointAxis(room: StationRoom, at: StationPoint): "x" | "y" | undefined {
  if (at[1] === room.rect[1] || at[1] === room.rect[3]) return "x";
  if (at[0] === room.rect[0] || at[0] === room.rect[2]) return "y";
  return undefined;
}

function counterClockwise(points: StationPoint[]): StationPoint[] {
  const kept = points.filter(
    (p, i) =>
      !points
        .slice(0, i)
        .some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01),
  );
  if (kept.length < 3) return [];
  let area = 0;
  kept.forEach((p, i) => {
    const q = kept[(i + 1) % kept.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  });
  if (Math.abs(area) < 0.02) return [];
  return area > 0 ? kept : kept.reverse();
}

/** Builds station shadow outlines directly from `StationPlan` without triggering a full `compileStation`. */
function planShadowOutline(plan: StationPlan): LampOutline {
  const wings = new Map(plan.wings.map((w) => [w.id, w]));
  const rooms = new Map(plan.rooms.map((r) => [r.id, r]));
  const edges: number[] = [];
  for (const room of plan.rooms) {
    if (room.kind === "void") continue;
    const wing = wings.get(room.wing);
    if (!wing) continue;
    polygon(
      edges,
      stationRectCorners(room.rect).map((p) => wingToStation(wing, p)),
    );
  }
  for (const joint of plan.joints) {
    const end = ({ wing: wId, room: rId, at }: typeof joint.a) => {
      const w = wings.get(wId),
        r = rooms.get(rId),
        axis = r && jointAxis(r, at);
      if (!w || !axis) return undefined;
      const half = joint.width / 2,
        [hx, hy] = axis === "x" ? [half, 0] : [0, half];
      return [
        wingToStation(w, [at[0] - hx, at[1] - hy]),
        wingToStation(w, [at[0] + hx, at[1] + hy]),
      ] as [StationPoint, StationPoint];
    };
    const a = end(joint.a),
      b = end(joint.b);
    if (!a || !b) continue;
    const [a0, a1] = a;
    let [b0, b1] = b;
    const apart = (p: StationPoint, q: StationPoint) =>
      Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (apart(a0, b0) + apart(a1, b1) > apart(a0, b1) + apart(a1, b0))
      [b0, b1] = [b1, b0];
    const poly = counterClockwise([a0, a1, b1, b0]);
    if (poly.length >= 3) polygon(edges, poly);
  }
  return outline(edges);
}

const stations = new WeakMap<StationPlan, LampOutline>();
export function* stationShadows(
  poses: readonly StationPose[],
  rootOf: (id: string) => TransformNode | undefined,
): Generator<LampBlocker> {
  for (const pose of poses) {
    const root = rootOf(pose.id);
    if (!root?.isEnabled()) continue;
    const plan = pinnedStationPlan(pose.planId, pose.planRevision)?.plan;
    if (!plan) continue;
    let shape = stations.get(plan);
    if (!shape) stations.set(plan, (shape = planShadowOutline(plan)));
    yield {
      outline: shape,
      x: root.position.x,
      z: root.position.z,
      cos: Math.cos(root.rotation.y),
      sin: -Math.sin(root.rotation.y),
      scale: 1,
    };
  }
}

/** Cell rows run towards -Z. Keep both sides of a tunnel and every island.
 * Coalesce uninterrupted edges, so a long straight cut costs one segment. */
const rims = new WeakMap<Uint8Array, LampOutline>();
export function rockRim(cells: Uint8Array): LampOutline {
  const known = rims.get(cells);
  if (known) return known;
  const n = Math.sqrt(cells.length),
    edges: number[] = [];
  for (let line = 0; line <= n; line++) {
    let xStart = -1,
      yStart = -1;
    for (let k = 0; k <= n; k++) {
      const row = line * n + k,
        col = k * n + line,
        horizontal = k < n && !!cells[row] !== !!cells[row - n],
        vertical =
          k < n &&
          (line < n && !!cells[col]) !== (line > 0 && !!cells[col - 1]);
      if (horizontal && xStart < 0) xStart = k;
      if (vertical && yStart < 0) yStart = k;
      if (!horizontal && xStart >= 0) {
        edges.push(
          (xStart * 2) / n - 1,
          1 - (line * 2) / n,
          (k * 2) / n - 1,
          1 - (line * 2) / n,
        );
        xStart = -1;
      }
      if (!vertical && yStart >= 0) {
        edges.push(
          (line * 2) / n - 1,
          1 - (yStart * 2) / n,
          (line * 2) / n - 1,
          1 - (k * 2) / n,
        );
        yStart = -1;
      }
    }
  }
  const shape = outline(edges);
  rims.set(cells, shape);
  return shape;
}

/** A split piece turns about its own centre, but still uses the parent grid. */
const rocks = new WeakMap<
  TransformNode,
  { outline: LampOutline; radius: number; x: number; y: number }
>();
export function setRockRim(
  node: TransformNode,
  cells: Uint8Array,
  radius: number,
  x = 0,
  y = 0,
) {
  rocks.set(node, { outline: rockRim(cells), radius, x, y });
}
export function rockShadow(
  node: TransformNode,
  scale: number,
): LampBlocker | undefined {
  const rock = rocks.get(node);
  if (!rock || scale <= 0) return undefined;
  const cos = Math.cos(node.rotation.y),
    sin = -Math.sin(node.rotation.y);
  return {
    outline: rock.outline,
    x: node.position.x + (rock.x * cos - rock.y * sin) * scale,
    z: node.position.z + (rock.x * sin + rock.y * cos) * scale,
    cos,
    sin,
    scale: rock.radius * scale,
  };
}
