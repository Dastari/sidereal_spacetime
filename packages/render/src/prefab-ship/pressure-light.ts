import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PrefabRoom } from "@sidereal/content/ship-prefab";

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
