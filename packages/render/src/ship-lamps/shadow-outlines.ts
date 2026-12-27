import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  hostedStation,
  type CompiledStation,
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

const stations = new WeakMap<CompiledStation, LampOutline>();
export function* stationShadows(
  poses: readonly StationPose[],
  rootOf: (id: string) => TransformNode | undefined,
): Generator<LampBlocker> {
  for (const pose of poses) {
    const root = rootOf(pose.id);
    if (!root?.isEnabled()) continue;
    const station = hostedStation({ ...pose, stationId: pose.id });
    if (!station) continue;
    let shape = stations.get(station);
    if (!shape) {
      const edges: number[] = [];
      for (const room of station.rooms.values())
        if (room.kind !== "void") polygon(edges, room.polygon);
      stations.set(station, (shape = outline(edges)));
    }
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
  share: number,
): LampBlocker | undefined {
  const rock = rocks.get(node);
  if (!rock || share <= 0) return;
  const cos = Math.cos(node.rotation.y),
    sin = -Math.sin(node.rotation.y);
  return {
    outline: rock.outline,
    cos,
    sin,
    scale: share * rock.radius,
    x: node.position.x - share * (rock.x * cos + rock.y * sin),
    z: node.position.z - share * (rock.x * sin - rock.y * cos),
  };
}
