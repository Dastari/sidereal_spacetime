import type { Scene } from "@babylonjs/core/scene";
import type { Light } from "@babylonjs/core/Lights/light";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  changedGlowCuts,
  keepGlowMask,
  setHiddenByRoom,
  type GlowPlacementRange,
} from "../ship-glow-occluders";
import { cutAgain } from "../hidden-ranges";
import { hideAssetLight } from "../authored-asset-lighting";
import type { RoomMap } from "./room-map";
import {
  ALWAYS,
  drawnGroups,
  packIndices,
  sortTriangles,
  type PartRange,
  type TriangleRooms,
  type TriangleRun,
} from "./triangle-rooms";

/** Reach around the middle of a door or wall fitting: it is seen from either side. */
const FITTING_REACH_M = 0.6;

interface Entry {
  mesh: Mesh;
  rooms: TriangleRooms;
  /** Sorted by triangle. Otherwise the mesh is drawn or skipped as a whole. */
  packed?: {
    full: Uint16Array | Uint32Array;
    out: Uint16Array | Uint32Array;
    /** The GPU buffer can be rewritten and may hold a short list. */
    live: boolean;
  };
  /** Which groups are drawn now, one digit each. */
  state: string;
  hidden: boolean;
}

const typed = (mesh: Mesh) => {
  const indices = mesh.getIndices()!;
  if (indices instanceof Uint16Array || indices instanceof Uint32Array)
    return indices;
  return mesh.getTotalVertices() > 65535
    ? Uint32Array.from(indices)
    : Uint16Array.from(indices);
};
const packing = (full: Uint16Array | Uint32Array) => ({
  full,
  out:
    full instanceof Uint16Array
      ? new Uint16Array(full.length)
      : new Uint32Array(full.length),
  live: false,
});
const whole = (triangles: number, group: readonly number[]): TriangleRooms => ({
  groups: group.length ? [[], group] : [[]],
  runs: [{ first: 0, count: triangles, group: group.length ? 1 : ALWAYS }],
});

function partRanges(mesh: Mesh): PartRange[] {
  const placed = mesh.metadata?.authoredStudy?.placementRanges as
    | { role: string; indexStart: number; indexCount: number; inner?: true }[]
    | undefined;
  if (placed?.length)
    return placed.map((r) => ({
      first: r.indexStart / 3,
      count: r.indexCount / 3,
      role: r.role,
      placed: true,
      inner: r.inner,
    }));
  const roles = mesh.metadata?.roleRanges as
    { role: string; first: number; count: number }[] | undefined;
  if (roles?.length)
    return roles.map((r) => ({
      first: r.first / 3,
      count: r.count / 3,
      role: r.role,
    }));
  return [
    {
      first: 0,
      count: mesh.getTotalIndices() / 3,
      role: mesh.metadata?.role,
      placed: !!mesh.metadata?.partId,
    },
  ];
}

/** The runs of one source inside a merged mask, renumbered to the mask's own groups. */
function sliceRuns(
  runs: readonly TriangleRun[],
  from: number,
  count: number,
  to: number,
  group: (source: number) => number,
  out: TriangleRun[],
) {
  for (const run of runs) {
    const first = Math.max(run.first, from),
      last = Math.min(run.first + run.count, from + count);
    if (last > first)
      out.push({
        first: to + first - from,
        count: last - first,
        group: group(run.group),
      });
  }
}

/**
 * Draws only the chosen rooms of a loaded ship. The ship's batches merge many rooms per material,
 * so hiding meshes alone would hide nothing: each batch gets a shorter index list on the GPU, and a
 * batch with no drawn triangle leaves the frame entirely. The CPU copy of every index list stays
 * whole, because picking, outlines, furnishing edits and glow masks read it.
 */
export function createVesselCull(
  scene: Scene,
  root: TransformNode,
  map: RoomMap,
  /** Merged black copies of the ship in its glow layer; a new array after each rebuild. */
  glowMasks: () => readonly Mesh[],
) {
  let entries: Entry[] | undefined;
  let masks: { source: readonly Mesh[]; entries: Entry[] } | undefined;
  let lights: { light: Light; room: number; off: boolean }[] = [];
  let drawn: ReadonlySet<string> | undefined;
  const bySource = new Map<number, Entry>();
  const engine = scene.getEngine();
  const inverse = new Matrix(),
    toShip = new Matrix(),
    point = new Vector3();

  const seen = (room: number) => !drawn || drawn.has(map.ids[room]);
  const roomsAround = (x: number, y: number) => {
    const found: number[] = [];
    for (const [dx, dy] of [
      [0, 0],
      [FITTING_REACH_M, 0],
      [-FITTING_REACH_M, 0],
      [0, FITTING_REACH_M],
      [0, -FITTING_REACH_M],
    ]) {
      const room = map.indexAt(x + dx, y + dy);
      if (room < 0) return [];
      if (!found.includes(room)) found.push(room);
    }
    return found.sort((a, b) => a - b);
  };

  function sort(mesh: Mesh): Entry | undefined {
    const indices = mesh.getIndices();
    const positions = mesh.getVerticesData("position");
    if (!indices?.length || !positions) return;
    mesh.computeWorldMatrix(true).multiplyToRef(inverse, toShip);
    const triangles = indices.length / 3;
    const batch =
      mesh.geometry!.meshes.length === 1 &&
      mesh.subMeshes.length === 1 &&
      !mesh.hasInstances &&
      !mesh.hasThinInstances &&
      !mesh.skeleton &&
      !mesh.metadata?.orbitalJoint &&
      !mesh.metadata?.authoredAccessDoor;
    if (batch) {
      const rooms = sortTriangles(map, indices, positions, partRanges(mesh), {
        normals: mesh.getVerticesData("normal"),
        toShip: toShip.isIdentity() ? undefined : toShip.m,
      });
      if (rooms.groups.length === 1) return;
      // One group for the whole mesh needs no second index list.
      if (rooms.runs.length === 1)
        return {
          mesh,
          rooms: whole(triangles, rooms.groups[rooms.runs[0].group]),
          state: "",
          hidden: false,
        };
      const entry = {
        ...{ mesh, rooms, state: "", hidden: false },
        packed: packing(typed(mesh)),
      };
      cutAgain.set(mesh, () => {
        const now = typed(mesh);
        // Laid out anew: that is no cut of ours any more.
        if (now.length !== entry.packed.full.length) return;
        entry.packed.full = now;
        // Whoever wrote it left a buffer that can hold a short list.
        entry.packed.live = true;
        if (!entry.state) return;
        entry.state = "written";
        show(entry, seen);
      });
      return entry;
    }
    const box = mesh.getBoundingInfo().boundingBox;
    Vector3.TransformCoordinatesToRef(box.centerWorld, inverse, point);
    const role = mesh.metadata?.role;
    const fitting =
      mesh.metadata?.authoredAccessDoor || role === "wall" || role === "hull";
    const room = map.indexAt(point.x, -point.z);
    const group = fitting
      ? roomsAround(point.x, -point.z)
      : room < 0
        ? []
        : [room];
    return group.length
      ? { mesh, rooms: whole(triangles, group), state: "", hidden: false }
      : undefined;
  }

  // Some meshes touch no rooms. Remember those too so revealing another
  // room never sorts their triangles a second time.
  let sorted = new WeakSet<Mesh>();
  function collect() {
    root.computeWorldMatrix(true).invertToRef(inverse);
    entries = (entries ?? []).filter(({ mesh }) => !mesh.isDisposed());
    bySource.clear();
    for (const entry of entries) bySource.set(entry.mesh.uniqueId, entry);

    for (const mesh of root.getChildMeshes()) {
      if (
        !(mesh instanceof Mesh) ||
        sorted.has(mesh) ||
        !mesh.geometry ||
        !mesh.getTotalVertices() ||
        mesh.metadata?.glowOccluder ||
        mesh.metadata?.roomCover ||
        // Door leaves and wall panels skip their own hidden instances; single-room
        // thin-instanced groups (`roomCullWhole`) still hide as a whole by room.
        (mesh.hasThinInstances && !mesh.metadata?.roomCullWhole) ||
        !mesh.isVisible ||
        !inDrawnBank(mesh)
      )
        continue;
      sorted.add(mesh);
      const entry = sort(mesh);
      if (!entry) continue;
      entries.push(entry);
      bySource.set(mesh.uniqueId, entry);
    }
    lights = lights.filter(({ light }) => !light.isDisposed());
    const known = new Set(lights.map(({ light }) => light));
    for (const light of scene.lights) {
      if (known.has(light)) continue;
      let node = light.parent;
      while (node && node !== root) node = node.parent;
      if (!node) continue;
      const position = (light as Light & { position?: Vector3 }).position;
      if (!position) continue;
      light.parent!.computeWorldMatrix(true).multiplyToRef(inverse, toShip);
      Vector3.TransformCoordinatesToRef(position, toShip, point);
      const room = map.indexAt(point.x, -point.z);
      if (room >= 0) lights.push({ light, room, off: false });
    }
  }

  /** The flight view's own batches are disabled in the deck view and stay out of this. */
  function inDrawnBank(mesh: AbstractMesh) {
    for (
      let node: AbstractMesh | TransformNode | null = mesh;
      node && node !== root;
      node = node.parent as TransformNode | null
    )
      if (!node.isEnabled(false)) return false;
    return true;
  }

  function show(entry: Entry, visible: (room: number) => boolean) {
    const { mesh, rooms, packed } = entry;
    if (mesh.isDisposed()) return false;
    const groups = drawnGroups(rooms, visible);
    const state = groups.map((g) => (g ? 1 : 0)).join("");
    if (state === entry.state) return false;
    const untouched = !entry.state && groups.every(Boolean);
    entry.state = state;
    if (untouched) return false;
    let hidden = !groups[rooms.runs[0].group];
    if (packed) {
      const count = packIndices(packed.full, rooms.runs, groups, packed.out);
      hidden = !count;
      if (count) {
        const geometry = mesh.geometry!;
        // The first change swaps in an updatable buffer with the same contents. That is not an
        // edit of the ship, so its merged glow masks stay as they are.
        if (!packed.live) {
          packed.live = true;
          keepGlowMask(geometry, () =>
            geometry.setIndices(packed.full, null, true, true),
          );
        }
        geometry.updateIndices(packed.out, 0, true);
        if (mesh.metadata?.glowOccluder) changedGlowCuts.add(mesh);
        mesh.subMeshes[0].indexCount = count;
      }
    }
    if (hidden !== entry.hidden) {
      entry.hidden = hidden;
      setHiddenByRoom(mesh, hidden);
      mesh.isVisible = !hidden;
    }
    return true;
  }

  function maskEntries(source: readonly Mesh[]): Entry[] {
    const result: Entry[] = [];
    for (const mesh of source) {
      const placements = mesh.metadata?.trianglePlacements as
        readonly GlowPlacementRange[] | undefined;
      if (!placements?.length || mesh.subMeshes.length !== 1) continue;
      const groups: number[][] = [[]];
      const known = new Map<string, number>();
      const runs: TriangleRun[] = [];
      // Ranges of one source follow each other in its own triangle order, from its first triangle.
      const cursors = new Map<number, number>();
      for (const range of placements) {
        const from = cursors.get(range.sourceMeshId) ?? 0;
        cursors.set(range.sourceMeshId, from + range.count);
        const rooms = bySource.get(range.sourceMeshId)?.rooms;
        if (!rooms) {
          runs.push({ first: range.start, count: range.count, group: ALWAYS });
          continue;
        }
        sliceRuns(
          rooms.runs,
          from,
          range.count,
          range.start,
          (group) => {
            if (group === ALWAYS) return ALWAYS;
            const key = rooms.groups[group].join();
            let index = known.get(key);
            if (index === undefined) {
              index = groups.push([...rooms.groups[group]]) - 1;
              known.set(key, index);
            }
            return index;
          },
          runs,
        );
      }
      if (groups.length === 1) continue;
      result.push({
        mesh,
        rooms: { groups, runs },
        packed: packing(typed(mesh)),
        state: "",
        hidden: false,
      });
    }
    return result;
  }

  function apply() {
    if (!drawn || !entries) return false;
    let changed = false;
    for (const entry of entries) changed = show(entry, seen) || changed;
    const current = glowMasks();
    if (masks?.source !== current)
      masks = { source: current, entries: maskEntries(current) };
    for (const entry of masks.entries) changed = show(entry, seen) || changed;
    for (const row of lights) {
      const off = !seen(row.room);
      if (hideAssetLight(row.light, off)) continue;
      if (off && row.light.isEnabled(false)) {
        row.light.setEnabled(false);
        row.off = true;
        changed = true;
      } else if (!off && row.off) {
        row.off = false;
        row.light.setEnabled(true);
        changed = true;
      }
    }
    return changed;
  }

  function release(restoreLights: boolean) {
    for (const entry of [...(entries ?? []), ...(masks?.entries ?? [])]) {
      const { mesh, packed } = entry;
      cutAgain.delete(mesh);
      if (mesh.isDisposed()) continue;
      // Anything that replaced the index list since has already uploaded a whole one.
      if (packed?.live && mesh.getIndices() === packed.full) {
        mesh.geometry!.updateIndices(packed.full, 0, true);
        if (mesh.metadata?.glowOccluder) changedGlowCuts.add(mesh);
        mesh.subMeshes[0].indexCount = packed.full.length;
      }
      if (entry.hidden) {
        setHiddenByRoom(mesh, false);
        mesh.isVisible = true;
      }
    }
    for (const row of lights) {
      if (hideAssetLight(row.light, false)) continue;
      if (row.off && restoreLights && !row.light.isDisposed())
        row.light.setEnabled(true);
    }
    entries = undefined;
    sorted = new WeakSet();
    masks = undefined;
    lights = [];
    bySource.clear();
  }

  // A restored graphics context uploads the whole CPU lists again.
  const restored = engine.onContextRestoredObservable.add(() => {
    for (const entry of [...(entries ?? []), ...(masks?.entries ?? [])])
      if (entry.packed?.live) entry.state = "restored";
  });
  return {
    /** The layout stayed put. Keep the current index buffers and lamp state. */
    extend() {
      if (entries) collect();
    },
    /** Draw only these rooms. Cheap when nothing changed; call every frame. */
    draw(rooms: ReadonlySet<string>) {
      drawn = rooms;
      if (!entries) collect();
      return apply();
    },
    /**
     * Draw the whole ship again. Lights the ship view has already switched for its new view stay
     * as that view set them (`viewChanged`).
     */
    restore(viewChanged = false) {
      drawn = undefined;
      if (!entries) return false;
      release(!viewChanged);
      return true;
    },
    /** Rooms per batch, for diagnostics and tests. */
    stats() {
      let hiddenMeshes = 0,
        triangles = 0,
        drawnTriangles = 0;
      for (const { mesh, hidden, packed } of entries ?? []) {
        if (hidden) hiddenMeshes++;
        const total = mesh.getTotalIndices() / 3;
        triangles += total;
        if (!hidden)
          drawnTriangles += packed ? mesh.subMeshes[0].indexCount / 3 : total;
      }
      return {
        batches: entries?.length ?? 0,
        hiddenMeshes,
        triangles,
        drawnTriangles,
        hiddenLights: lights.filter((row) => row.off).length,
      };
    },
    dispose() {
      engine.onContextRestoredObservable.remove(restored);
      release(true);
    },
  };
}
export type VesselCull = ReturnType<typeof createVesselCull>;
