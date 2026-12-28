import type { RoomMap } from "./room-map";

/** Cut height of the covers over hidden rooms (metres above the ship datum). */
export const COVER_HEIGHT_M = 1.74;
/** Reach across a wall from its face or its top to the room beside it. */
const WALL_REACH_M = 0.35;
/** A flat wall piece longer than this runs along its wall, and only the rooms at its sides see it. */
const WALL_RUN_M = 0.4;
/** Reach from a short piece, such as the block where walls meet, to the rooms that touch it. */
const WALL_BLOCK_REACH_M = 0.2;
/** Inner walls are cut this little above the covers (1.75 m), the hull well above them (2 m). */
const INNER_CUT_BAND_M = 0.05;
/** Reach from the end of an inner wall at the hull to the nearest room. */
const WALL_NEAR_M = 0.6;
/** Reach through an exterior wall from its cabin face to open space. */
const HULL_REACH_M = 0.95;
/** A fitted placement larger than this is a run (pipes, cables): sort it triangle by triangle. */
const WHOLE_PLACEMENT_M = 4;
/** Part that belongs to no single room (hull skin, exterior equipment): always drawn. */
export const ALWAYS = 0;

export interface PartRange {
  /** First triangle and triangle count. */
  first: number;
  count: number;
  role?: string;
  /** One placed object: it is shown or hidden as a whole. */
  placed?: boolean;
  /** Wall between rooms, at any height: never part of the hull it ends at. */
  inner?: boolean;
}

/** Consecutive triangles that are drawn under the same condition. */
export interface TriangleRun {
  first: number;
  count: number;
  /** Index into `TriangleRooms.groups`. */
  group: number;
}

export interface TriangleRooms {
  /** Room indices per group. Any one of them being drawn draws the group. Group 0 is ALWAYS. */
  groups: readonly (readonly number[])[];
  runs: readonly TriangleRun[];
}

/**
 * Sort every triangle of one static ship mesh by the rooms it is seen from. Positions are read
 * through `point`, in ship-local renderer axes (X starboard, Y up, Z aft).
 */
export function sortTriangles(
  map: RoomMap,
  indices: ArrayLike<number>,
  positions: ArrayLike<number>,
  ranges: readonly PartRange[],
  options: {
    /** Vertex normals. Without them a wall face counts for the rooms on both of its sides. */
    normals?: ArrayLike<number> | null;
    /** Mesh to ship matrix (Babylon row vectors) when the mesh has a pose of its own. */
    toShip?: ArrayLike<number>;
  } = {},
): TriangleRooms {
  const { normals, toShip } = options;
  const groups: number[][] = [[]];
  const known = new Map<string, number>();
  const groupOf = (rooms: readonly number[]) => {
    if (!rooms.length) return ALWAYS;
    const sorted = [...new Set(rooms)].sort((a, b) => a - b);
    const key = sorted.join();
    let group = known.get(key);
    if (group === undefined) {
      group = groups.push(sorted) - 1;
      known.set(key, group);
    }
    return group;
  };
  // Nearly every triangle belongs to one room; skip the key building for those.
  const single = new Map<number, number>();
  const groupOfRoom = (room: number) => {
    if (room < 0) return ALWAYS;
    let group = single.get(room);
    if (group === undefined) {
      group = groupOf([room]);
      single.set(room, group);
    }
    return group;
  };
  const runs: TriangleRun[] = [];
  const add = (first: number, count: number, group: number) => {
    const last = runs[runs.length - 1];
    if (last && last.group === group && last.first + last.count === first)
      last.count += count;
    else if (count) runs.push({ first, count, group });
  };
  const p = new Float64Array(9);
  /** 1 or -1 turns the winding normal to the lit side; 0 when that side is not known. */
  const facing = (triangle: number, nx: number, ny: number, nz: number) => {
    if (!normals) return 0;
    let x = 0,
      y = 0,
      z = 0;
    for (let k = 0; k < 3; k++) {
      const v = indices[triangle * 3 + k] * 3;
      x += normals[v];
      y += normals[v + 1];
      z += normals[v + 2];
    }
    if (toShip)
      [x, y, z] = [
        x * toShip[0] + y * toShip[4] + z * toShip[8],
        x * toShip[1] + y * toShip[5] + z * toShip[9],
        x * toShip[2] + y * toShip[6] + z * toShip[10],
      ];
    return Math.sign(x * nx + y * ny + z * nz);
  };
  const read = (triangle: number) => {
    for (let k = 0; k < 3; k++) {
      const v = indices[triangle * 3 + k] * 3,
        x = positions[v],
        y = positions[v + 1],
        z = positions[v + 2],
        o = k * 3;
      if (toShip) {
        const m = toShip;
        p[o] = x * m[0] + y * m[4] + z * m[8] + m[12];
        p[o + 1] = x * m[1] + y * m[5] + z * m[9] + m[13];
        p[o + 2] = x * m[2] + y * m[6] + z * m[10] + m[14];
      } else {
        p[o] = x;
        p[o + 1] = y;
        p[o + 2] = z;
      }
    }
  };
  const seen: number[] = [];
  /** Centre and three points just inside the corners. */
  const samples = (visit: (x: number, y: number) => boolean | void) => {
    const cx = (p[0] + p[3] + p[6]) / 3,
      cz = (p[2] + p[5] + p[8]) / 3;
    if (visit(cx, -cz) === false) return;
    for (let k = 0; k < 9; k += 3) {
      const x = cx + (p[k] - cx) * 0.85,
        z = cz + (p[k + 2] - cz) * 0.85;
      if (Math.abs(x - cx) + Math.abs(z - cz) < 0.2) continue;
      if (visit(x, -z) === false) return;
    }
  };
  /** The room nearest to a triangle at the foot of the hull, where none lies beside it. */
  const nearest = () => {
    const room = map.nearest(
      (p[0] + p[3] + p[6]) / 3,
      -(p[2] + p[5] + p[8]) / 3,
      WALL_NEAR_M,
    );
    if (room !== undefined) seen.push(map.ids.indexOf(room));
  };
  const flat = () => {
    // Floors, light pools, contact shadows and loose fittings lie inside their room.
    seen.length = 0;
    samples((x, y) => {
      const room = map.indexAt(x, y);
      if (room >= 0 && !seen.includes(room)) seen.push(room);
    });
    return seen.length === 1 ? groupOfRoom(seen[0]) : groupOf(seen);
  };
  const structure = (triangle: number, role?: string, inner?: boolean) => {
    const innerCut = (top: number) =>
      inner ||
      (top > COVER_HEIGHT_M && top < COVER_HEIGHT_M + INNER_CUT_BAND_M);
    const ux = p[3] - p[0],
      uy = p[4] - p[1],
      uz = p[5] - p[2],
      vx = p[6] - p[0],
      vy = p[7] - p[1],
      vz = p[8] - p[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!length) {
      const group = flat();
      if (group !== ALWAYS || !inner) return group;
      nearest();
      return groupOf(seen);
    }
    const across = Math.hypot(nx, nz) / length;
    let outside = false;
    seen.length = 0;
    const look = (x: number, y: number) => {
      const room = map.indexAt(x, y);
      if (room < 0) outside = true;
      else if (!seen.includes(room)) seen.push(room);
    };
    if (across < 0.7) {
      // Wall tops, sills and lintels are part of the outline of every room beside them. Looking
      // along the wall as well would leave stubs of it standing in the covers past each corner.
      const spanX = Math.max(p[0], p[3], p[6]) - Math.min(p[0], p[3], p[6]),
        spanY = Math.max(p[2], p[5], p[8]) - Math.min(p[2], p[5], p[8]);
      const block = Math.max(spanX, spanY) < WALL_RUN_M;
      const reach = block ? WALL_BLOCK_REACH_M : WALL_REACH_M,
        reachX = !block && spanX > spanY * 1.5 ? 0 : reach,
        reachY = !block && spanY > spanX * 1.5 ? 0 : reach;
      samples((x, y) => {
        if (reachX) {
          look(x + reachX, y);
          look(x - reachX, y);
        }
        if (reachY) {
          look(x, y + reachY);
          look(x, y - reachY);
        }
      });
      // An inner wall ends in the hull. Its cut top there stands just above the covers and still
      // belongs to the rooms at its sides, or the one side a slanted hull leaves; the hull itself is
      // cut higher.
      // A post in the corner of a slanted hull has no room straight beside it.
      const cut = innerCut(Math.max(p[1], p[4], p[7]));
      if (outside && cut && !seen.length) nearest();
      return outside && !(cut && seen.length) ? ALWAYS : groupOf(seen);
    }
    const side = facing(triangle, nx, ny, nz);
    const dx = (nx / (length * across)) * (side || 1),
      dy = (-nz / (length * across)) * (side || 1);
    const probe = (reach: number) =>
      samples((x, y) => {
        look(x + dx * reach, y + dy * reach);
        // A reveal inside a doorway looks along the wall. Take the room on its own side of the
        // wall line, not the one the line happens to be counted to.
        look(x + dx * reach - dy * 0.1, y + dy * reach + dx * 0.1);
        look(x + dx * reach + dy * 0.1, y + dy * reach - dx * 0.1);
        return !outside;
      });
    probe(WALL_REACH_M);
    if (!side) probe(-WALL_REACH_M);
    const top = Math.max(p[1], p[4], p[7]);
    // The end of an inner wall at a slanted hull looks out through it. It stands just above the
    // covers, so it belongs to the rooms around it and not to the hull.
    if (outside && (role === "wall" || role === "post") && innerCut(top)) {
      for (const reach of [WALL_REACH_M, -WALL_REACH_M])
        samples((sx, sy) => look(sx + dx * reach, sy + dy * reach));
      nearest();
      return groupOf(seen);
    }
    if (outside) return ALWAYS;
    // The cabin face of an exterior wall rises above the covers there. Keep that strip, or the far
    // hull side would show open space over a hidden room.
    if (!inner && top > COVER_HEIGHT_M + INNER_CUT_BAND_M) {
      const beside = [...seen];
      probe(-HULL_REACH_M);
      if (outside) return ALWAYS;
      return groupOf(beside);
    }
    return groupOf(seen);
  };
  const placement = (range: PartRange) => {
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (let t = range.first; t < range.first + range.count; t++) {
      read(t);
      for (let k = 0; k < 9; k += 3) {
        x0 = Math.min(x0, p[k]);
        x1 = Math.max(x1, p[k]);
        z0 = Math.min(z0, p[k + 2]);
        z1 = Math.max(z1, p[k + 2]);
      }
    }
    if (Math.max(x1 - x0, z1 - z0) > WHOLE_PLACEMENT_M) return undefined;
    return groupOfRoom(map.indexAt((x0 + x1) / 2, -(z0 + z1) / 2));
  };
  for (const range of ranges) {
    if (!range.count) continue;
    const loose =
      range.role === "equipment" ||
      range.role === "cargo" ||
      range.role === "effect" ||
      range.role === "floor";
    const whole = range.placed && loose && range.role !== "floor";
    const group = whole ? placement(range) : undefined;
    if (group !== undefined) {
      add(range.first, range.count, group);
      continue;
    }
    for (let t = range.first; t < range.first + range.count; t++) {
      read(t);
      add(t, 1, loose ? flat() : structure(t, range.role, range.inner));
    }
  }
  return { groups, runs };
}

/** Which groups are drawn while exactly these rooms are. */
export function drawnGroups(
  rooms: TriangleRooms,
  drawn: (room: number) => boolean,
): boolean[] {
  return rooms.groups.map((group, i) => i === ALWAYS || group.some(drawn));
}

/** Copy the drawn triangles to the front of `out`; returns the number of indices written. */
export function packIndices(
  source: ArrayLike<number>,
  runs: readonly TriangleRun[],
  drawn: readonly boolean[],
  out: Uint16Array | Uint32Array,
): number {
  let cursor = 0;
  for (const run of runs) {
    if (!drawn[run.group]) continue;
    const from = run.first * 3,
      count = run.count * 3;
    if (ArrayBuffer.isView(source))
      out.set((source as Uint32Array).subarray(from, from + count), cursor);
    else for (let i = 0; i < count; i++) out[cursor + i] = source[from + i];
    cursor += count;
  }
  out.fill(0, cursor);
  return cursor;
}
