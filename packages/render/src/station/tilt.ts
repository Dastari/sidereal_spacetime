/**
 * Leaves out what cannot be seen from the camera's present lean (#490).
 *
 * In flight the camera looks almost straight down. A face that looks down, or a
 * table deep inside a hall whose roof is on, then costs triangles that never
 * reach the screen. For every triangle this finds the least lean of a line of
 * sight, from straight down, at which it can show, sorts the triangles by it,
 * and draws only the first ones. Nothing that can be seen is ever left out.
 */
import { finishSteps } from "../steps";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationPoint } from "@sidereal/content/station-plan";
import type {
  CompiledStation,
  CompiledStationRoom,
} from "@sidereal/sim/station-structure";

/** Triangles are grouped by lean in steps of this, radians. */
const STEP = 0.1,
  STEPS = Math.ceil(Math.PI / 2 / STEP);
/** The camera may lean this much more before the next frame, radians. */
const AHEAD = 0.04;
/** After the camera leans back, the rest is left out this much later, so that a
 * camera that swings does not change what is drawn all the time. */
const CALM_MS = 700;

/** Least lean at which something shows: its middle in the plane of the
 * renderer, its lowest point over the floor, and its radius, metres. With
 * `facing`, a unit vector in the same plane, it shows only towards that side. */
export type StationCover = (
  x: number,
  z: number,
  low: number,
  radius: number,
  facing?: readonly [x: number, z: number],
) => number;

/**
 * The roof over a hall. A line of sight from above can only come in beside the
 * roof, so through a gap in the walls of this hall or of one it is open to.
 * Every door, window and arch counts as a gap, and nothing in between is thought
 * to stand in the way. None for a hall with glass, a hole or a glass storey above.
 */
export function roofCover(
  station: CompiledStation,
  roomId: string,
  /** Underside of the roof over the floor, metres. */
  roofM: number,
): StationCover | undefined {
  const start = station.rooms.get(roomId),
    deck = start && station.decks.get(start.deck);
  if (!start || !deck) return;
  const all = [...station.rooms.values()];
  const covered = (room: CompiledStationRoom) =>
    room.kind === "room" &&
    !room.id.startsWith("joint:") &&
    room.roof !== "glass" &&
    room.storeys === 1 &&
    !all.some(
      (over) =>
        over !== room &&
        over.wing === room.wing &&
        over.deck >= room.deck &&
        (over.kind === "void" ||
          (over.deck > room.deck &&
            (over.roof === "glass" || over.glassMode === "open"))) &&
        over.rect[0] < room.rect[2] &&
        over.rect[2] > room.rect[0] &&
        over.rect[1] < room.rect[3] &&
        over.rect[3] > room.rect[1],
    );
  if (!covered(start)) return;
  const gaps: { a: StationPoint; b: StationPoint }[] = [],
    known = new Set([roomId]);
  for (const id of known) {
    const room = station.rooms.get(id)!;
    const pass = (
      { a, b }: { a: StationPoint; b: StationPoint },
      rooms: readonly (string | undefined)[],
    ) => {
      const next = rooms.find((other) => other !== id),
        beyond = next === undefined ? undefined : station.rooms.get(next);
      if (beyond && covered(beyond)) known.add(beyond.id);
      else gaps.push({ a, b });
    };
    for (const wall of deck.walls) {
      if (!wall.rooms.includes(id)) continue;
      const outer = wall.rooms.includes(undefined),
        solid =
          wall.kind === "wall" ||
          (wall.kind === "hull" &&
            !wall.glass &&
            // The windows of such a room are clear from near by.
            room.glassMode !== "open");
      if (!solid || (wall.glass && outer)) pass(wall, wall.rooms);
    }
    for (const opening of deck.openings)
      if (opening.rooms.includes(id)) pass(opening, opening.rooms);
  }
  return (x, z, low, radius, facing) => {
    if (low >= roofM) return 0;
    let least = Infinity;
    for (const { a, b } of gaps) {
      // Station (x, y) is (x, -z) in the renderer. The gap as seen from here.
      const ax = a[0] - x,
        ay = a[1] + z,
        dx = b[0] - a[0],
        dy = b[1] - a[1];
      let from = 0,
        to = 1;
      if (facing) {
        // Only the part of the gap that some point of the triangle looks to.
        const start = ax * facing[0] - ay * facing[1] + radius,
          slope = dx * facing[0] - dy * facing[1],
          edge = -start / slope;
        if (start < 0 && start + slope < 0) continue;
        if (start < 0) from = edge;
        else if (start + slope < 0) to = edge;
      }
      const t = Math.min(
        to,
        Math.max(from, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)),
      );
      least = Math.min(least, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return Math.atan(Math.max(0, least - radius) / (roofM - low));
  };
}

interface Cut {
  mesh: Mesh;
  /** Corners to draw for each step of the lean. */
  ends: Uint32Array;
}

const CORNERS_PER_STEP = 3 * 1024;

/** Pure triangle lean sort on raw typed arrays, shared with the exterior worker. */
export function sortTiltIndices(
  at: ArrayLike<number>,
  index: Uint16Array | Uint32Array,
  cover?: StationCover,
): { indices: Uint16Array | Uint32Array; ends: Uint32Array } | undefined {
  if (!index.length) return;
  const steps = new Uint8Array(index.length / 3),
    ends = new Uint32Array(STEPS + 1);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i]! * 3,
      b = index[i + 1]! * 3,
      c = index[i + 2]! * 3,
      ax = at[a]!,
      ay = at[a + 1]!,
      az = at[a + 2]!,
      bx = at[b]!,
      by = at[b + 1]!,
      bz = at[b + 2]!,
      cx = at[c]!,
      cy = at[c + 1]!,
      cz = at[c + 2]!,
      nx = (cy - ay) * (bz - az) - (cz - az) * (by - ay),
      ny = (cz - az) * (bx - ax) - (cx - ax) * (bz - az),
      nz = (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
    const flat = Math.hypot(nx, nz);
    let lean = ny < 0 ? Math.atan2(-ny, flat) : 0;
    if (cover && lean < STEPS * STEP) {
      const mx = (ax + bx + cx) / 3,
        mz = (az + bz + cz) / 3;
      lean = Math.max(
        lean,
        cover(
          mx,
          mz,
          Math.min(ay, by, cy),
          Math.max(
            Math.hypot(ax - mx, az - mz),
            Math.hypot(bx - mx, bz - mz),
            Math.hypot(cx - mx, cz - mz),
          ),
          flat > 0 && ny <= flat * 1e-3 ? [nx / flat, nz / flat] : undefined,
        ),
      );
    }
    const step = Math.min(STEPS, Math.floor(lean / STEP));
    steps[i / 3] = step;
    ends[step]! += 3;
  }
  if (ends[0] === index.length) return;
  const next = new Uint32Array(STEPS + 1);
  for (let step = 1; step <= STEPS; step++) {
    next[step] = ends[step - 1]!;
    ends[step]! += ends[step - 1]!;
  }
  const order =
    index instanceof Uint16Array
      ? new Uint16Array(index.length)
      : new Uint32Array(index.length);
  for (let i = 0; i < index.length; i += 3) {
    const to = next[steps[i / 3]!]!;
    next[steps[i / 3]!] = to + 3;
    for (let k = 0; k < 3; k++) order[to + k] = index[i + k]!;
  }
  return { indices: order, ends };
}

/** Sorts the triangles of a mesh by the lean at which they first show. */
function* sorted(
  mesh: Mesh,
  cover?: StationCover,
): Generator<void, Cut | undefined> {
  const at = mesh.getVerticesData("position"),
    index = mesh.getIndices();
  if (!at || !index?.length) return;
  const steps = new Uint8Array(index.length / 3),
    ends = new Uint32Array(STEPS + 1);
  for (let i = 0; i < index.length; i += 3) {
    if (i && i % CORNERS_PER_STEP === 0) yield;
    const a = index[i]! * 3,
      b = index[i + 1]! * 3,
      c = index[i + 2]! * 3,
      ax = at[a]!,
      ay = at[a + 1]!,
      az = at[a + 2]!,
      bx = at[b]!,
      by = at[b + 1]!,
      bz = at[b + 2]!,
      cx = at[c]!,
      cy = at[c + 1]!,
      cz = at[c + 2]!,
      // Drawn faces turn clockwise, so this points out of them.
      nx = (cy - ay) * (bz - az) - (cz - az) * (by - ay),
      ny = (cz - az) * (bx - ax) - (cx - ax) * (bz - az),
      nz = (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
    // A face that looks down shows once the view leans past its own slope.
    const flat = Math.hypot(nx, nz);
    let lean = ny < 0 ? Math.atan2(-ny, flat) : 0;
    if (cover && lean < STEPS * STEP) {
      const mx = (ax + bx + cx) / 3,
        mz = (az + bz + cz) / 3;
      lean = Math.max(
        lean,
        cover(
          mx,
          mz,
          Math.min(ay, by, cy),
          Math.max(
            Math.hypot(ax - mx, az - mz),
            Math.hypot(bx - mx, bz - mz),
            Math.hypot(cx - mx, cz - mz),
          ),
          // An upright face shows only to the side it looks to.
          flat > 0 && ny <= flat * 1e-3 ? [nx / flat, nz / flat] : undefined,
        ),
      );
    }
    const step = Math.min(STEPS, Math.floor(lean / STEP));
    steps[i / 3] = step;
    ends[step]! += 3;
  }
  if (ends[0] === index.length) return;
  if (index.length > CORNERS_PER_STEP) yield;
  const next = new Uint32Array(STEPS + 1);
  for (let step = 1; step <= STEPS; step++) {
    next[step] = ends[step - 1]!;
    ends[step]! += ends[step - 1]!;
  }
  const order =
    index instanceof Uint16Array
      ? new Uint16Array(index.length)
      : new Uint32Array(index.length);
  for (let i = 0; i < index.length; i += 3) {
    if (i && i % CORNERS_PER_STEP === 0) yield;
    const to = next[steps[i / 3]!]!;
    next[steps[i / 3]!] = to + 3;
    for (let k = 0; k < 3; k++) order[to + k] = index[i + k]!;
  }
  // Only publish the finished order. An abandoned sort leaves the original intact.
  if (index.length > CORNERS_PER_STEP) yield;
  mesh.setIndices(order, at.length / 3);
  return { mesh, ends };
}

/** Farthest that a line of sight leans from straight down in this view. */
export function viewLean(camera: Camera, aspect: number): number {
  const down = camera.getViewMatrix().m[6]!,
    toward = camera.getScene().useRightHandedSystem ? down : -down,
    half = Math.tan(camera.fov / 2);
  return (
    Math.acos(Math.min(1, Math.max(-1, toward))) +
    Math.atan(half * Math.hypot(1, aspect))
  );
}

/** What of a station's outside is drawn for the lean of the view. */
export function createStationTilt() {
  const cuts: Cut[] = [];
  let now = STEPS,
    calmSince = Infinity;
  const apply = ({ mesh, ends }: Cut) => {
    if (mesh.isDisposed() || !mesh.subMeshes?.length) return false;
    const part = mesh.subMeshes[0]!,
      count = ends[now]!;
    if (part.indexCount === count && mesh.isVisible === count > 0) return false;
    part.indexCount = count;
    mesh.isVisible = count > 0;
    return true;
  };
  function* addSteps(mesh: Mesh, cover?: StationCover) {
    const cut = yield* sorted(mesh, cover);
    if (!cut) return;
    cuts.push(cut);
    apply(cut);
  }
  return {
    /** Only for solid meshes that never tip over, before they are first drawn. */
    addSteps,
    add(mesh: Mesh, cover?: StationCover) {
      finishSteps(addSteps(mesh, cover));
    },
    /** Registers a mesh whose index buffer was already sorted in the exterior worker. */
    addPrecomputed(mesh: Mesh, ends: Uint32Array | undefined) {
      if (!ends) return;
      const cut = { mesh, ends };
      cuts.push(cut);
      apply(cut);
    },
    /** Drops a mesh (e.g. a temporary Stage 1 far mesh) before disposal. */
    remove(mesh: Mesh) {
      for (let i = cuts.length - 1; i >= 0; i--)
        if (cuts[i]!.mesh === mesh) cuts.splice(i, 1);
    },
    /** True when other triangles are drawn than before. */
    update(lean: number, nowMs: number) {
      const step = Math.min(
        STEPS,
        Math.max(0, Math.floor((lean + AHEAD) / STEP)),
      );
      if (step >= now) calmSince = Infinity;
      if (step === now) return false;
      if (step < now) {
        if (calmSince === Infinity) calmSince = nowMs;
        if (nowMs - calmSince < CALM_MS) return false;
        calmSince = Infinity;
      }
      now = step;
      let changed = false;
      for (const cut of cuts) if (apply(cut)) changed = true;
      return changed;
    },
  };
}
export type StationTilt = ReturnType<typeof createStationTilt>;
