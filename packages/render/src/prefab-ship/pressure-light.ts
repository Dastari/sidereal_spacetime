import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PrefabRoom, DerivedDoor } from "@sidereal/content/ship-prefab";

// One authored batch may contain many rooms and both sides of each partition.
// Store runs of consecutive weights per room so cycling one hatch touches
// only the affected intervals, even on ships with millions of vertices.
const bindings = new WeakMap<
  AbstractMesh,
  { mesh: Mesh; runs: Map<string, number[]> }
>();

export function roomLightingIndex(
  rooms: readonly Pick<PrefabRoom, "rect" | "id">[],
  [ox, oy]: readonly [number, number],
) {
  const cells = new Map<number, string>();
  const key = (x: number, y: number) => x * 65536 + y;
  for (const {
    rect: [x0, y0, x1, y1],
    id,
  } of rooms) {
    for (let x = x0; x < x1; x++)
      for (let y = y0; y < y1; y++) cells.set(key(x, y), id);
  }
  return (mesh: Mesh, inside?: Uint8Array) => {
    const positions = mesh.getVerticesData("position")!;
    const runs = new Map<string, number[]>();
    let last: string | undefined;
    let current: number[] | undefined;
    for (let i = 0, j = 3; i < positions.length; i += 3, j += 4) {
      const x = Math.floor(ox - positions[i + 2]);
      const y = Math.floor(oy - positions[i]);
      const room = inside && !inside[i / 3] ? undefined : cells.get(key(x, y));
      if (room === last) continue;
      current?.push(j);
      current = undefined;
      if (room) {
        current = runs.get(room);
        if (!current) runs.set(room, (current = []));
        current.push(j);
      }
      last = room;
    }
    current?.push(mesh.getTotalVertices() * 4 + 3);
    if (runs.size) bindings.set(mesh, { mesh, runs });
  };
}

// The generated jambs and threshold straddle the hull, so a room-cell
// lookup would leave the outside half lit blue. Match each complete wall
// placement to its exterior opening in the kit's original Z-up coordinates.
export function registerHatchLamps(
  mesh: Mesh,
  ranges: readonly { role: string; first: number; count: number }[],
  doors: readonly DerivedDoor[],
) {
  const openings = doors.filter((d) => d.exterior);
  if (!openings.length) return false;
  const pos = mesh.getVerticesData("position")!,
    indices = mesh.getIndices()!;
  const runs = new Map<string, number[]>();
  for (const { role, first, count } of ranges) {
    if (role !== "wall" || !count) continue;
    let lo = Infinity,
      hi = -Infinity;
    for (let j = first; j < first + count; j++) {
      lo = Math.min(lo, indices[j]);
      hi = Math.max(hi, indices[j]);
    }
    let x = 0,
      y = 0;
    for (let v = lo; v <= hi; v++) {
      x += pos[v * 3];
      y += pos[v * 3 + 1];
    }
    x /= hi - lo + 1;
    y /= hi - lo + 1;
    const door = openings.find(
      ({ a, b }) =>
        x >= Math.min(a[0], b[0]) - 0.35 &&
        x <= Math.max(a[0], b[0]) + 0.35 &&
        y >= Math.min(a[1], b[1]) - 0.35 &&
        y <= Math.max(a[1], b[1]) + 0.35,
    );
    const id = door?.rooms[0] ?? door?.rooms[1];
    if (!id) continue;
    if (!runs.has(id)) runs.set(id, []);
    runs.get(id)!.push(lo * 4 + 3, (hi + 1) * 4 + 3);
  }
  if (!runs.size) return false;
  bindings.set(mesh, { mesh, runs });
  return true;
}

/** Flip the sign of the existing nonnegative ambient coefficient only on
 * transitions. No extra draw, texture, moving light or per-frame room walk. */
export function pressureLights(meshes: readonly AbstractMesh[]) {
  const receivers = meshes.flatMap((m) => bindings.get(m) ?? []);
  let previous: readonly string[] = [];
  return (unsafe: readonly string[] = []) => {
    if (
      unsafe === previous ||
      (unsafe.length === previous.length &&
        unsafe.every((id, i) => id === previous[i]))
    )
      return false;
    const changed = [...new Set([...unsafe, ...previous])].filter(
      (id) => unsafe.includes(id) !== previous.includes(id),
    );
    previous = unsafe;
    let dirty = false;
    for (const { mesh, runs } of receivers) {
      if (mesh.isDisposed() || !changed.some((id) => runs.has(id))) continue;
      const weights = mesh.getVerticesData("cabinWeights")!;
      for (const id of changed) {
        const spans = runs.get(id);
        if (!spans) continue;
        const sign = unsafe.includes(id) ? -1 : 1;
        for (let i = 0; i < spans.length; i += 2)
          for (let j = spans[i]; j < spans[i + 1]; j += 4)
            weights[j] = sign * Math.abs(weights[j]);
      }
      mesh.updateVerticesData("cabinWeights", weights);
      dirty = true;
    }
    return dirty;
  };
}
