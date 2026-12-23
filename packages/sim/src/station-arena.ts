/**
 * The fighting floor of a station's arena, compiled from the plan's fixtures:
 * cover and platforms to walk round, the beam model shots use, drone pads,
 * places to hide and the way finding grid. Pure and cached by the caller.
 *
 * Positions are metres on the arena's own wing grid (+X east, +Y north), so
 * every wall and cover piece is a plain rectangle whatever angle the wing has.
 */
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import {
  castPrefabBeam,
  FLOOR_TOP_M,
  type PrefabBeamModel,
} from "./prefab-beam";

export interface ArenaObstacle {
  id: string;
  kind: "cover" | "platform";
  rect: StationRect;
  heightM: number;
  material: string;
}
/** A free cell beside an obstacle. `low` cover protects only a ducked body. */
export interface CoverSpot {
  x: number;
  y: number;
  low: boolean;
  /** Free cells next to the spot, to lean out from. */
  peeks: StationPoint[];
}
export interface ArenaModel {
  id: string;
  wing: string;
  deck: number;
  roomId: string;
  rect: StationRect;
  obstacles: readonly ArenaObstacle[];
  pads: readonly StationPoint[];
  beam: PrefabBeamModel;
  covers: readonly CoverSpot[];
  cols: number;
  rows: number;
  /** One byte per 1 m cell: 0 free, 1 too tight for a big drone, 2 blocked. */
  cells: Uint8Array;
}
/** A body behind this height is hidden from a standing shooter. */
export const FULL_COVER_M = 1.4;
/** Bodies wider than this keep a cell away from walls and cover. */
export const WIDE_BODY_M = 0.5;

const distanceToRect = (x: number, y: number, r: StationRect) =>
  Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - y, 0, y - r[3]));

export function compileArena(plan: StationPlan, roomId: string): ArenaModel {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) throw new Error(`Arena room ${roomId} is not in the plan`);
  const inRoom = plan.fixtures.filter((f) => f.room === roomId);
  const obstacles = inRoom.flatMap((f): ArenaObstacle[] => {
    if ((f.kind !== "cover" && f.kind !== "platform") || !f.size) return [];
    const turn = ((f.rotationDeg % 180) + 180) % 180;
    if (turn !== 0 && turn !== 90)
      throw new Error(`Arena fixture ${f.id} is off the grid`);
    const w = f.size[turn ? 1 : 0] / 2,
      d = f.size[turn ? 0 : 1] / 2;
    return [
      {
        id: f.id,
        kind: f.kind,
        rect: [f.at[0] - w, f.at[1] - d, f.at[0] + w, f.at[1] + d],
        heightM: f.size[2],
        material: f.material ?? "metal",
      },
    ];
  });
  const pads = inRoom
    .filter((f) => f.kind === "drone-pad")
    .map((f): StationPoint => [...f.at]);
  if (!pads.length) throw new Error(`Arena ${roomId} has no drone pad`);
  return droneFloor(
    {
      id: `${plan.id}@${plan.revision}:${roomId}`,
      wing: room.wing,
      deck: room.deck,
      roomId,
      rect: room.rect,
    },
    obstacles,
    pads,
  );
}

/** A floor drones can fly and shoot over: a rectangle with solid things in it. */
export function droneFloor(
  place: Pick<ArenaModel, "id" | "wing" | "deck" | "roomId" | "rect">,
  obstacles: readonly ArenaObstacle[],
  pads: readonly StationPoint[],
): ArenaModel {
  const [x0, y0, x1, y1] = place.rect;
  const corners: StationPoint[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const beam: PrefabBeamModel = {
    prefabId: place.id,
    segments: corners.map((a, i) => ({
      id: `${place.roomId}:${i}`,
      kind: "wall",
      a,
      b: corners[(i + 1) % 4]!,
      halfM: 0.125,
    })),
    objects: obstacles.map(({ id, rect: r, heightM }) => ({
      id,
      polygon: [
        [r[0], r[1]],
        [r[2], r[1]],
        [r[2], r[3]],
        [r[0], r[3]],
      ],
      z: [0, FLOOR_TOP_M + heightM],
    })),
    hull: [],
    bow: [],
    bounds: [x0, y0, x1, y1],
  };
  const cols = x1 - x0,
    rows = y1 - y0,
    cells = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const x = x0 + col + 0.5,
        y = y0 + row + 0.5;
      const gap = Math.min(
        ...obstacles.map((o) => distanceToRect(x, y, o.rect)),
        x - x0,
        x1 - x,
        y - y0,
        y1 - y,
      );
      cells[row * cols + col] = gap < 0.4 ? 2 : gap < 0.9 ? 1 : 0;
    }
  const free = (col: number, row: number) =>
    col >= 0 &&
    row >= 0 &&
    col < cols &&
    row < rows &&
    cells[row * cols + col]! < 2;
  const covers: CoverSpot[] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      if (!free(col, row)) continue;
      const x = x0 + col + 0.5,
        y = y0 + row + 0.5;
      const beside = obstacles.filter(
        (o) => distanceToRect(x, y, o.rect) < 0.7,
      );
      if (!beside.length) continue;
      const peeks: StationPoint[] = [];
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ] as const)
        if (
          free(col + dc, row + dr) &&
          free(col + Math.sign(dc), row + Math.sign(dr))
        )
          peeks.push([x + dc, y + dr]);
      covers.push({
        x,
        y,
        low: beside.every((o) => o.heightM < FULL_COVER_M),
        peeks,
      });
    }
  return {
    ...place,
    obstacles,
    pads,
    beam,
    covers,
    cols,
    rows,
    cells,
  };
}

export const inArena = (model: ArenaModel, x: number, y: number) =>
  x >= model.rect[0] &&
  y >= model.rect[1] &&
  x <= model.rect[2] &&
  y <= model.rect[3];

/** The aim angle players use: 0 looks north, clockwise. */
export const bearing = (dx: number, dy: number) => Math.atan2(dx, dy);

/** Nothing solid between two points at the given heights. */
export function arenaSight(
  model: ArenaModel,
  ax: number,
  ay: number,
  aHeightM: number,
  bx: number,
  by: number,
  bHeightM: number,
) {
  const d = Math.hypot(bx - ax, by - ay);
  if (d < 0.05) return true;
  return (
    castPrefabBeam(
      model.beam,
      [ax, ay],
      bearing(bx - ax, by - ay),
      d,
      aHeightM,
      (bHeightM - aHeightM) / d,
    ).kind === "none"
  );
}

/** Push a round body out of walls and cover, wherever it ended up. */
export function settleBody(
  model: ArenaModel,
  x: number,
  y: number,
  radius: number,
): StationPoint {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const { rect: r } of model.obstacles) {
      const nx = Math.max(r[0], Math.min(r[2], x)),
        ny = Math.max(r[1], Math.min(r[3], y));
      const d = Math.hypot(x - nx, y - ny);
      if (d >= radius) continue;
      moved = true;
      if (d > 1e-6) {
        x = nx + ((x - nx) / d) * radius;
        y = ny + ((y - ny) / d) * radius;
        continue;
      }
      const out = [x - r[0], r[2] - x, y - r[1], r[3] - y],
        side = out.indexOf(Math.min(...out));
      if (side === 0) x = r[0] - radius;
      else if (side === 1) x = r[2] + radius;
      else if (side === 2) y = r[1] - radius;
      else y = r[3] + radius;
    }
    const [x0, y0, x1, y1] = model.rect;
    x = Math.max(x0 + radius, Math.min(x1 - radius, x));
    y = Math.max(y0 + radius, Math.min(y1 - radius, y));
    if (!moved) break;
  }
  return [x, y];
}

/** A round body can go straight from a to b. */
export function clearWalk(
  model: ArenaModel,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
) {
  const d = Math.hypot(bx - ax, by - ay),
    steps = Math.ceil(d / 0.4);
  for (let i = 1; i <= steps; i++) {
    const x = ax + ((bx - ax) * i) / steps,
      y = ay + ((by - ay) * i) / steps;
    if (!inArena(model, x, y)) return false;
    for (const o of model.obstacles)
      if (distanceToRect(x, y, o.rect) < radius - 0.02) return false;
  }
  return true;
}

const cellOf = (model: ArenaModel, x: number, y: number) =>
  Math.max(0, Math.min(model.rows - 1, Math.floor(y - model.rect[1]))) *
    model.cols +
  Math.max(0, Math.min(model.cols - 1, Math.floor(x - model.rect[0])));
export const UNREACHABLE = 0xffff;
const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** Steps from every cell to the goal's cell. One flood of the grid. */
export function distanceField(
  model: ArenaModel,
  goalX: number,
  goalY: number,
  wide: boolean,
): Uint16Array {
  const { cols, rows, cells } = model,
    limit = wide ? 1 : 2;
  const field = new Uint16Array(cols * rows).fill(UNREACHABLE);
  const start = cellOf(model, goalX, goalY),
    queue = new Uint16Array(cols * rows);
  let head = 0,
    tail = 0;
  field[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const at = queue[head++]!,
      col = at % cols,
      next = field[at]! + 1;
    for (const to of [
      col + 1 < cols ? at + 1 : -1,
      col > 0 ? at - 1 : -1,
      at + cols,
      at - cols,
    ])
      if (
        to >= 0 &&
        to < cells.length &&
        cells[to]! < limit &&
        field[to] === UNREACHABLE
      ) {
        field[to] = next;
        queue[tail++] = to;
      }
  }
  return field;
}
/** Centre of the neighbouring cell that is nearest to the field's goal. */
export function downhill(
  model: ArenaModel,
  field: Uint16Array,
  x: number,
  y: number,
): StationPoint | undefined {
  const { cols, rows } = model,
    at = cellOf(model, x, y),
    col = at % cols,
    row = (at - col) / cols;
  let best = field[at]!,
    found: StationPoint | undefined;
  for (const [dc, dr] of STEPS) {
    const c = col + dc,
      r = row + dr;
    if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
    // Never cut a corner.
    if (
      dc &&
      dr &&
      (field[row * cols + c] === UNREACHABLE ||
        field[r * cols + col] === UNREACHABLE)
    )
      continue;
    const value = field[r * cols + c]!;
    if (value < best) {
      best = value;
      found = [model.rect[0] + c + 0.5, model.rect[1] + r + 0.5];
    }
  }
  return found;
}
