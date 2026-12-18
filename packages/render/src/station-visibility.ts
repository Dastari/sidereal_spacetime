import {
  BAY,
  type StationLayout,
  type StationPlacement,
} from "@sidereal/content/station-layout";
import { stationWalkGrid } from "@sidereal/content/station-space";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AuthoredRange } from "./prefab-ship/wayfarer-authored-study";

type Point = { x: number; y: number };
const dx = [1, 0, -1, 0],
  dy = [0, 1, 0, -1];

// Authoring only. A Studio observer can be moved to any office without
// changing admission, door state or data subscriptions on the game server.
export function visitorPlan(plan: StationLayout) {
  const grid = stationWalkGrid(plan);
  const barriers = plan.pieces
    .filter(
      (p) => p.layer === "ground" && (p.part === "wall" || p.part === "door"),
    )
    .map((p) => ({
      x: p.x,
      y: p.y,
      turn: p.turn,
      door:
        p.part === "door"
          ? plan.doors.find(
              (d) =>
                d.x === p.x + 2 * dx[p.turn] && d.y === p.y + 2 * dy[p.turn],
            )
          : undefined,
    }));
  const clear = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < plan.width &&
    y < plan.depth &&
    grid.ground[Math.floor(y * 2) * grid.width + Math.floor(x * 2)] === 1;
  const observer = { x: 0, y: 0 };
  const lifts = new Map<string, number>();
  let requested: string | undefined;
  function canSee(target: Point, walking = false) {
    for (const edge of barriers) {
      const c = dx[edge.turn],
        s = dy[edge.turn];
      const near = (observer.x - edge.x) * -s + (observer.y - edge.y) * c;
      const far = (target.x - edge.x) * -s + (target.y - edge.y) * c;
      if (near * far >= 0) continue;
      const t = near / (near - far);
      const u =
        c * (observer.x - edge.x + (target.x - observer.x) * t) +
        s * (observer.y - edge.y + (target.y - observer.y) * t);
      if (u < 0 || u > BAY) continue;
      if (
        edge.door &&
        Math.abs(u - 2) < (walking ? 1.13 : 1.4) &&
        (lifts.get(edge.door.id) ?? 0) >= 0.95
      )
        continue;
      return false;
    }
    return true;
  }
  function start(id?: string) {
    const room = plan.rooms.find((r) => r.id === id) ?? plan.rooms[0];
    const door = room.door;
    lifts.clear();
    requested = undefined;
    const sign = door.turn === 2 ? 1 : -1;
    for (const depth of [1.75, 1.25, 0.75, 2.25, -1.25]) {
      for (const offset of [0.25, -0.25, 0.75, -0.75]) {
        const x = door.x + offset,
          y = door.y + sign * depth;
        if (clear(x, y)) {
          observer.x = x;
          observer.y = y;
          return;
        }
      }
    }
    throw Error("Inaccessible office: " + id);
  }
  function nearby() {
    return plan.doors.find(
      (d) =>
        Math.abs(d.x - observer.x) <= 1.65 && Math.abs(d.y - observer.y) <= 2.5,
    );
  }
  function move(x: number, y: number) {
    // A walk step spans one half-metre cell. Never skip a threshold or cut a diagonal.
    if (Math.abs(x) + Math.abs(y) !== 1 || !Number.isInteger(x)) return false;
    const next = { x: observer.x + x / 2, y: observer.y + y / 2 };
    if (!clear(next.x, next.y) || !canSee(next, true)) return false;
    Object.assign(observer, next);
    return true;
  }
  function toggle(powered: boolean) {
    const d = nearby();
    if (!d || !powered || Math.abs(d.y - observer.y) < 0.6) return false;
    requested = requested === d.id ? undefined : d.id;
    return true;
  }
  function tick(dt: number, powered: boolean) {
    let changed = false;
    for (const d of plan.doors) {
      const last = lifts.get(d.id) ?? 0;
      const gap = Math.abs(d.y - observer.y);
      const beside = gap <= 0.6 && Math.abs(d.x - observer.x) < 1.7;
      if (
        requested === d.id &&
        (!powered || gap > 3 || Math.abs(d.x - observer.x) > 3)
      )
        requested = undefined;
      const open = requested === d.id || (beside && last >= 0.95);
      const lift = open
        ? Math.min(1, last + dt * 1.85)
        : Math.max(0, last - dt * 1.85);
      if (Math.min(last, lift) < 0.95 && Math.max(last, lift) >= 0.95)
        changed = true;
      lifts.set(d.id, lift);
    }
    return changed;
  }
  // An open threshold reveals the adjoining office as one readable space.
  // For longer sightlines through glazing keep the direct line-of-sight test.
  function visible(target: Point) {
    for (const room of plan.rooms) {
      if ((lifts.get(room.id) ?? 0) < 0.95) continue;
      if (
        target.x >= room.x &&
        target.x <= room.x + room.width &&
        target.y >= room.y &&
        target.y <= room.y + room.depth &&
        canSee(room.door)
      )
        return true;
    }
    return canSee(target);
  }
  function location() {
    return (
      plan.rooms.find(
        (r) =>
          observer.x > r.x &&
          observer.x < r.x + r.width &&
          observer.y > r.y &&
          observer.y < r.y + r.depth,
      )?.label ??
      (observer.x < plan.freightWidth
        ? "Freight aisle"
        : observer.y < 12
          ? "Arrivals"
          : "Concourse")
    );
  }
  return {
    observer,
    start,
    nearby,
    move,
    tick,
    toggle,
    location,
    canSee,
    visible,
    lifts,
  };
}

// Test one anchor per physical placement, so a multi-material model disappears
// as one unit. Walls and both moving leaves are tested on the threshold itself.
function anchor(p: StationPlacement): Point {
  const t = p.turn;
  const [u, v] =
    p.part === "floor"
      ? [2, 2]
      : p.part === "doorLeaf"
        ? [2, p.z === 0 ? -0.08 : -0.24]
        : [
              "wall",
              "door",
              "window",
              "rail",
              "check",
              "shop",
              "store",
              "bench",
              "belt",
              "rack",
              "stair",
              "board",
            ].includes(p.part)
          ? [2, 0]
          : p.part === "island"
            ? [1, 0.5]
            : [0, 0];
  return { x: p.x + dx[t] * u - dy[t] * v, y: p.y + dy[t] * u + dx[t] * v };
}

export function stationMask(plan: StationLayout, meshes: readonly Mesh[]) {
  const anchors = plan.pieces.map(anchor);
  const groups = meshes.flatMap((mesh) => {
    const info = mesh.metadata.authoredStudy;
    if (!info.receiverRegion.startsWith("ground")) return [];
    const ranges = info.placementRanges as AuthoredRange[];
    const indices = mesh.getIndices();
    if (!indices) return [];
    const original = new Uint32Array(indices);
    const rows = ranges.map((r) => ({
      start: r.indexStart,
      end: r.indexStart + r.indexCount,
      id: Number(r.object.slice(4)),
    }));
    const shown = new Uint8Array(rows.length).fill(1);
    return [{ mesh, rows, original, shown }];
  });
  const visible = new Uint8Array(anchors.length);
  // Preserve the normal draw budget. Only re-index affected material batches on
  // a visibility change. Restore the exact source ranges on leaving the walk.
  return (see?: (p: Point) => boolean) => {
    for (let i = 0; i < anchors.length; i++)
      visible[i] = !see || see(anchors[i]) ? 1 : 0;
    for (const { mesh, rows, original, shown } of groups) {
      let dirty = false,
        count = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i],
          show = visible[row.id];
        if (shown[i] !== show) dirty = true;
        shown[i] = show;
        if (show) count += row.end - row.start;
      }
      if (!dirty) continue;
      mesh.setEnabled(count > 0);
      if (!count) continue;
      if (count === original.length) {
        mesh.setIndices(original);
        continue;
      }
      const next = new Uint32Array(count);
      let cursor = 0;
      for (let i = 0; i < rows.length; i++)
        if (shown[i]) {
          const { start, end } = rows[i];
          next.set(original.subarray(start, end), cursor);
          cursor += end - start;
        }
      mesh.setIndices(next);
    }
  };
}
