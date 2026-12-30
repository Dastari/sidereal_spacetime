/** Ship-local waypoints. A segment is clear only if a swept load clears every solid outline. */
import {
  deriveInterior,
  type PrefabComponentCatalog,
  prefabCargoGrids,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  evaBodyBlocked,
  firstContact,
  shipToWorld,
  worldToShip,
  type EvaShipModel,
  type P2,
  type ShipPose,
} from "./eva";
import { planToShipMetres } from "./prefab-deck-objects";
import type { ShipLogicModel } from "./ship-logic-model";

export type InnerDoor = { id: string; at: P2; toward: P2 };
export type PullPoint = { x: number; y: number; h: number; s: number };
export type PullPhase =
  "approach" | "hold" | "inside" | "exit_hold" | "exit" | "return_bay";
export type PullPath = {
  shipId: string;
  mountId: string;
  kind: "beam" | "drone";
  doorId: string;
  phase: PullPhase;
  points: PullPoint[];
  /** Present on drone paths: true while carrying cargo, false on empty exit/return. */
  carrying?: boolean;
  /** Present on drone paths: bay slot index (0-based). */
  slot?: number;
  /** Present on drone paths: salvage container id being served. */
  salvageId?: string;
};
/** Load base height under a carrying salvage drone (metres above deck; clears 2.4 m gate). */
export const DRONE_LOAD_CARRY_H = 0.45;
/** Salvage drone centre height while carrying or exiting through a cargo door (metres above deck). */
export const DRONE_CENTER_CARRY_H = 1.65;
/** Salvage drone centre height while hovering over a pile during gather (matches GATHER_Z_M). */
export const DRONE_GATHER_CENTER_H = 1.2;
/** Vertical offset from load base to drone centre while carrying (1.65 - 0.45 = 1.2 m). */
const DRONE_CARRY_OFFSET_M = DRONE_CENTER_CARRY_H - DRONE_LOAD_CARRY_H;
/** Drone centre height at cargo drop-off (continuous from inside to exit_hold/exit). */
export const droneDropHeight = (dropLoadH: number, doorId = "door") =>
  doorId
    ? Math.min(2.0, Math.max(DRONE_GATHER_CENTER_H, dropLoadH + 1.0))
    : Math.max(DRONE_GATHER_CENTER_H, dropLoadH + DRONE_CARRY_OFFSET_M);

export const distance = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const xy = (p: PullPoint): P2 => [p.x, p.y];
export function pullPosition(points: PullPoint[], seconds: number): P2 {
  let a = points[0];
  for (const b of points.slice(1)) {
    if (seconds < b.s) {
      const span = b.s - a.s;
      const t = span > 0 ? Math.max(0, seconds - a.s) / span : 1;
      return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
    }
    a = b;
  }
  return xy(a);
}
export function pullPosition3D(
  points: PullPoint[],
  seconds: number,
): [number, number, number] {
  let a = points[0];
  for (const b of points.slice(1)) {
    if (seconds < b.s) {
      const span = b.s - a.s;
      const t = span > 0 ? Math.max(0, seconds - a.s) / span : 1;
      return [
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        a.h + (b.h - a.h) * t,
      ];
    }
    a = b;
  }
  return [a.x, a.y, a.h];
}

/**
 * Derive the timed drone-centre PullPath from a loaded cargo-base PullPath.
 * Ensures zero height jump at gather -> approach (starts at 1.2 m) and keeps
 * both load base (0.45 m) and drone centre (1.65 m) aligned inside the 2.4 m gate.
 * When `holdAt` is given (single-handover indoor hoist delivering beyond inner doors),
 * the drone waits inside the cargo bay at `holdAt` rather than flying through inner doors.
 */
export function dronePathFromLoad(
  loadPath: PullPath,
  slot: number,
  salvageId: string,
  holdAt?: P2,
): PullPath {
  const { doorId, phase } = loadPath;
  if (holdAt) {
    return {
      ...loadPath,
      kind: "drone",
      phase: "inside",
      carrying: false,
      slot,
      salvageId,
      points: [{ x: holdAt[0], y: holdAt[1], h: DRONE_GATHER_CENTER_H, s: 0 }],
    };
  }
  const lastIdx = loadPath.points.length - 1;
  const points = loadPath.points.map((p, i): PullPoint => {
    if (phase === "approach") {
      if (i === 0) return { ...p, h: DRONE_GATHER_CENTER_H };
      return {
        ...p,
        h: doorId ? DRONE_CENTER_CARRY_H : p.h + DRONE_CARRY_OFFSET_M,
      };
    }
    if (phase === "hold") {
      return {
        ...p,
        h: doorId ? DRONE_CENTER_CARRY_H : p.h + DRONE_CARRY_OFFSET_M,
      };
    }
    if (phase === "inside") {
      if (i === lastIdx && lastIdx > 0) {
        return { ...p, h: droneDropHeight(p.h, doorId) };
      }
      return {
        ...p,
        h: doorId
          ? Math.min(2.0, Math.max(DRONE_CENTER_CARRY_H, p.h + 1.0))
          : p.h + DRONE_CARRY_OFFSET_M,
      };
    }
    return p;
  });
  return {
    ...loadPath,
    kind: "drone",
    carrying: phase === "approach" || phase === "hold" || phase === "inside",
    slot,
    salvageId,
    points,
  };
}

/** Prefer a freight door, then a personnel lock. A remote grid is served at
 * the chamber transfer point, never by drawing through a sealed inner door. */
export function receivingDoor(
  doc: ShipPrefabDocumentV1,
  eva: EvaShipModel,
  logic: ShipLogicModel | null,
  crate?: P2,
  catalog?: PrefabComponentCatalog,
  throughDoor?: string,
) {
  const grids = prefabCargoGrids(doc);
  const local = planToShipMetres(doc);
  const grid =
    grids.find(
      ({ rect: [a, b, c, d] }) =>
        crate && crate[0] >= a && crate[0] < c && crate[1] >= b && crate[1] < d,
    ) ?? grids[0];
  if (!grid || !logic) return;
  const [a, b, c, d] = grid.rect;
  const dest = local(crate ?? [(a + c) / 2, (b + d) / 2]);
  // Walk backwards from the crate to find reachable locks.
  const doors = deriveInterior(doc, grid.deck, catalog).doors;
  const ways = new Map<string, InnerDoor[]>([[grid.room, []]]);
  for (const [room, way] of ways)
    for (const door of doors) {
      if (door.exterior || !door.rooms.includes(room)) continue;
      const other = door.rooms.find((id) => id && id !== room);
      if (!other || ways.has(other)) continue;
      const { a, b, id } = door;
      const at = local([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      // deriveInterior puts the positive plan-axis neighbour first.
      // In ship metres +plan Y is port and +plan X is forward.
      const sign = door.rooms[0] === room ? 1 : -1;
      const toward: P2 = a[1] === b[1] ? [-sign, 0] : [0, sign];
      ways.set(other, [{ id, at: [...at], toward }, ...way]);
    }
  const candidates = eva.entries.flatMap((entry) => {
    if (throughDoor && throughDoor !== entry.id) return [];
    const way = entry.room && ways.get(entry.room);
    if (!way) return [];
    const chamber = logic.chambers.find((c) => c.room === entry.room);
    const door = logic.doors.find((d) => d.doorId === entry.id);
    if (
      !chamber ||
      !door ||
      !logic.graph.wires
        .get(chamber.controllerId + ".outer")
        ?.some((w) => w.device === door.deviceId)
    )
      return [];
    const here = grids.find((g) => g.room === entry.room);
    const rect = here?.rect;
    const landing: P2 =
      here?.room === grid.room
        ? [...dest]
        : rect
          ? [...local([(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2])]
          : [
              (chamber.bounds[0] + chamber.bounds[2]) / 2,
              (chamber.bounds[1] + chamber.bounds[3]) / 2,
            ];
    return [
      {
        entry,
        chamber,
        door,
        landing,
        way,
        dest: [...dest] as P2,
        near: distance(entry.hatch, [...dest]),
      },
    ];
  });
  return candidates.sort(
    (a, b) =>
      Number(a.entry.airlock) - Number(b.entry.airlock) ||
      Number(b.entry.room === grid.room) - Number(a.entry.room === grid.room) ||
      a.near - b.near,
  )[0];
}

/** A wall in the collecting ship's frame. Most hauls have just one, the ship itself. */
export type Wall = { model: EvaShipModel; pose: ShipPose };
const closed = new Set<string>();
function blocks(wall: Wall, a: P2, b: P2, clearance: number) {
  const { model, pose } = wall;
  // Most candidates in a crowded system are nowhere near this segment.
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = dx * dx + dy * dy;
  const x = pose.x - a[0],
    y = pose.y - a[1];
  const t = len ? Math.min(1, Math.max(0, (x * dx + y * dy) / len)) : 0;
  if ((x - t * dx) ** 2 + (y - t * dy) ** 2 > (model.radiusM + clearance) ** 2)
    return false;
  const start = worldToShip(pose, a),
    end = worldToShip(pose, b);
  return (
    evaBodyBlocked(model, start, closed, clearance) ||
    !!firstContact(model, start, end, closed, clearance)
  );
}
export const blocked = (walls: Wall[], a: P2, b: P2, r: number) =>
  walls.some((w) => blocks(w, a, b, r));

/** Visibility graph around the bounds of encountered hulls. Corners are in each
 * obstacle's own axes, so rotating either ship doesn't invalidate the detour.
 * Use the real swept outlines for shortcuts and for the final clearance test. */
export function routeAround(
  walls: Wall[],
  start: P2,
  end: P2,
  r: number,
): P2[] | undefined {
  // A blocked endpoint cannot be fixed by adding a corner. Only introduce
  // hulls that actually cut the proposed path, never steer by a bystander.
  if (blocked(walls, start, start, r) || blocked(walls, end, end, r)) return;
  let path: P2[] | undefined = [start, end];
  const active: Wall[] = [];
  for (;;) {
    let changed = false;
    for (const wall of walls) {
      if (active.includes(wall)) continue;
      for (let i = 1; i < path.length; i++) {
        if (!blocks(wall, path[i - 1], path[i], r)) continue;
        if (active.length === 4) return;
        active.push(wall);
        changed = true;
        break;
      }
    }
    if (!changed) return path;
    path = detour(active, start, end, r);
    if (!path) return;
  }
}

function detour(
  walls: Wall[],
  start: P2,
  end: P2,
  r: number,
): P2[] | undefined {
  // Keep the swept circle strictly clear even after local/world rotations.
  const pad = r + 0.001;
  const nodes = [start, end];
  for (const { model, pose } of walls) {
    if (!model.hull.length) continue;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const { outline } of model.hull)
      for (const [x, y] of outline.outer) {
        x0 = Math.min(x0, x - pad);
        x1 = Math.max(x1, x + pad);
        y0 = Math.min(y0, y - pad);
        y1 = Math.max(y1, y + pad);
      }
    const [sx, sy] = worldToShip(pose, start),
      [ex, ey] = worldToShip(pose, end);
    for (const x of [x0, x1]) {
      for (const y of [y0, y1]) nodes.push(shipToWorld(pose, [x, y]));
      for (const y of [sy, ey])
        if (y > y0 && y < y1) nodes.push(shipToWorld(pose, [x, y]));
    }
    for (const y of [y0, y1])
      for (const x of [sx, ex])
        if (x > x0 && x < x1) nodes.push(shipToWorld(pose, [x, y]));
  }
  const done = new Set<number>(),
    cost = nodes.map(() => Infinity),
    via: number[] = [];
  cost[0] = 0;
  // Bound work in crowds. Refuse a blocked route instead of guessing.
  for (let step = 0; step < 64; step++) {
    let best = Infinity,
      i = -1;
    for (let j = 0; j < nodes.length; j++) {
      const estimate = cost[j] + distance(nodes[j], end);
      if (!done.has(j) && estimate < best) {
        best = estimate;
        i = j;
      }
    }
    if (i < 0) return;
    if (i === 1) {
      const path = [end];
      while (i !== 0) {
        i = via[i];
        path.unshift(nodes[i]);
      }
      return path;
    }
    done.add(i);
    for (let j = 1; j < nodes.length; j++) {
      const next = cost[i] + distance(nodes[i], nodes[j]);
      if (
        done.has(j) ||
        next >= cost[j] ||
        blocked(walls, nodes[i], nodes[j], r)
      )
        continue;
      cost[j] = next;
      via[j] = i;
    }
  }
}
