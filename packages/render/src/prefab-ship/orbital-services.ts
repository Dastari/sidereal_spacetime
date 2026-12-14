import {
  NORMAL_VECTOR,
  placedTileSize,
} from "@sidereal/content/construction-grammar";
import type {
  DerivedInterior,
  ShipPrefabDocumentV1 as Doc,
} from "@sidereal/content/ship-prefab";
import type { DressedShip } from "@sidereal/sim/ship-dresser";
import {
  validateShipServicePipes,
  type ShipServicePipe,
} from "@sidereal/sim/ship-draft-ops";
import type { TemplateObjectInstance } from "./authored-template-objects";

// The Blender units are centred on (.5,.5), +Y north. Each port carries the
// complete mirrored bundle (red power, blue data, yellow air, silver coolant).
const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
const E = 1,
  N = 2,
  W = 4,
  S = 8;
const variants = new Map<number, { piece: string; turn: number }>();
for (const [name, ports] of [
  ["hub", 0],
  ["terminal", W],
  ["straight", W | E],
  ["elbow", W | N],
  ["branch", W | E | N],
  ["junction", E | N | W | S],
] as const) {
  for (let turn = 0; turn < 4; turn++) {
    const mask = ((ports << turn) | (ports >>> (4 - turn))) & 15;
    if (!variants.has(mask))
      variants.set(mask, { piece: "utility." + name, turn });
  }
}

type Channel = "power" | "data" | "air" | "coolant";
type Port = { id: string; channels: Channel[] };
type Opening = readonly [number, number];
export interface ServiceTile {
  x: number;
  y: number;
  room: string;
  /** Counterclockwise E, N, W, S bits. Each set bit has a reciprocal neighbour. */
  mask: number;
  ports: Port[];
}

const key = (x: number, y: number) => x + "," + y;
const order = (a: ServiceTile, b: ServiceTile) => a.x - b.x || a.y - b.y;

/** Connect all taps in each continuous section of underfloor space. A single
 * shortest-path tree per section favours the corridor spine. Integer edge
 * costs allow a bucket queue, and pruning unused branches avoids filling
 * whole rooms with pipe. This is a routing preview, with no flow allocation. */
function route(
  cells: ServiceTile[],
  corridors: Set<string>,
  sources: Set<ServiceTile>,
) {
  const index = new Map(cells.map((c) => [key(c.x, c.y), c]));
  const distance = new Map<ServiceTile, number>();
  const parent = new Map<
    ServiceTile,
    { cell: ServiceTile; direction: number }
  >();
  const taps = cells.filter((c) => c.ports.length);
  // Power sources come first, otherwise start in the passage. Preserve coordinate order on ties.
  const priority = (c: ServiceTile) =>
    sources.has(c) ? 0 : corridors.has(c.room) ? 1 : 2;
  taps.sort((a, b) => priority(a) - priority(b));
  for (const root of taps) {
    if (distance.has(root)) continue;
    distance.set(root, 0);
    const queue: ServiceTile[][] = [[root]];
    for (let cost = 0; cost < queue.length; cost++) {
      for (const c of queue[cost] ?? []) {
        if (distance.get(c) !== cost) continue;
        for (let i = 0; i < 4; i++) {
          const [dx, dy] = directions[i];
          const next = index.get(key(c.x + dx, c.y + dy));
          if (!next) continue;
          const step = corridors.has(next.room) ? 1 : 2;
          const proposed = cost + step + (c.room === next.room ? 0 : 2);
          if (proposed >= (distance.get(next) ?? Infinity)) continue;
          distance.set(next, proposed);
          parent.set(next, { cell: c, direction: i });
          (queue[proposed] ??= []).push(next);
        }
      }
    }
  }
  const connected = new Set<ServiceTile>();
  for (let tap of taps) {
    while (!connected.has(tap)) {
      connected.add(tap);
      const link = parent.get(tap);
      if (!link) break;
      link.cell.mask |= 1 << link.direction;
      tap.mask |= 1 << ((link.direction + 2) % 4);
      tap = link.cell;
    }
  }
  return cells.filter((cell) => connected.has(cell));
}

/** Map the projected document's real deck sockets, mounted equipment, door
 * motors and wall controls to supported, level one-metre utility cells. */
export function orbitalServiceGrid(
  doc: Doc,
  dressed: DressedShip,
  interior: DerivedInterior,
  stairOpening?: Opening,
): { cells: ServiceTile[]; automatic: ServiceTile[] } {
  if (doc.authoredGameplay) return { cells: [], automatic: [] };
  const pitched = new Set<string>();
  const hull = doc.volumes.find((v) => v.id === interior.volume);
  for (const tile of hull?.tiles ?? []) {
    if (!tile.bow) continue;
    const [w, h] = placedTileSize(tile);
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) pitched.add(key(tile.x + i, tile.y + j));
  }
  const cells: ServiceTile[] = [];
  for (const {
    cell: [x, y],
    room,
    partial,
    extentM,
  } of interior.floors) {
    if (partial || extentM || pitched.has(key(x, y))) continue;
    if (
      stairOpening &&
      x >= stairOpening[0] &&
      x < stairOpening[0] + 4 &&
      y >= stairOpening[1] &&
      y < stairOpening[1] + 2
    )
      continue;
    cells.push({ x, y, room, mask: 0, ports: [] });
  }
  cells.sort(order);
  const corridors = new Set<string>();
  const sources = new Set<ServiceTile>();
  const tap = (
    id: string,
    channels: Channel[],
    x: number,
    y: number,
    room?: string,
  ) => {
    let best: ServiceTile | undefined;
    // Room labels may span a clipped floor. External sockets must be close to
    // support, never teleporting a detached wing's services to a remote hull.
    let score = room ? Infinity : 1.5 ** 2;
    for (const c of cells) {
      if (room && room !== c.room) continue;
      const d = (c.x + 0.5 - x) ** 2 + (c.y + 0.5 - y) ** 2;
      if (d < score) {
        score = d;
        best = c;
      }
    }
    best?.ports.push({ id, channels });
    return best;
  };
  for (const r of doc.rooms) {
    if (r.type === "corridor") corridors.add(r.id);
    const [x, y, x1, y1] = r.rect;
    const channels: Channel[] = ["air", "power"];
    if (!["corridor", "cargo", "quarters"].includes(r.type))
      channels.push("data");
    if (
      ["engineering", "workshop", "hydro", "galley", "medbay"].includes(r.type)
    )
      channels.push("coolant");
    tap("room:" + r.id, channels, (x + x1) / 2, (y + y1) / 2, r.id);
  }
  for (const c of dressed.components) {
    const { spec, mount, anchor } = c.placement;
    const side = mount.attach === "face" || mount.attach === "edge";
    const [nx, ny] = side ? NORMAL_VECTOR[mount.normal ?? "aft"] : [0, 0];
    const channels: Channel[] = [];
    if (spec?.powerGenerationW || spec?.powerDrawW) channels.push("power");
    if (spec?.dataPort) channels.push("data");
    if (
      spec?.heatRejectionW ||
      (spec?.heatW ?? 0) > 5000 ||
      c.component.startsWith("coolant-pump.")
    )
      channels.push("coolant");
    if (c.component.startsWith("life-support.")) channels.push("air");
    if (!channels.length) continue;
    const port = tap(
      "mount:" + c.mount,
      channels,
      anchor[0] - 0.5 * nx,
      anchor[1] - 0.5 * ny,
    );
    if (port && spec?.powerGenerationW) sources.add(port);
  }
  for (const o of dressed.objects) {
    if (
      !o.control &&
      !/console|reactor|hydroponics|medical|bridge-bank/.test(o.designId)
    )
      continue;
    const port = tap(
      "socket:" + o.room + ":" + o.designId + ":" + o.at.join(),
      ["power", "data"],
      o.at[0] + o.size[0] / 2,
      o.at[1] + o.size[1] / 2,
      o.room,
    );
    if (port && o.designId.endsWith(".reactor")) sources.add(port);
  }
  for (const { a, b, id } of interior.doors)
    tap("door:" + id, ["power", "data"], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  for (const device of doc.logic?.devices ?? []) {
    if (device.kind === "button" && device.at)
      tap("button:" + device.id, ["power", "data"], ...device.at);
  }
  return { cells, automatic: route(cells, corridors, sources) };
}

/** Overlay only the cells the operator changed. Untouched parallel runs keep
 * their original connections. New tiles snap to each occupied neighbour,
 * and removing one caps the remaining runs on both sides of the gap. */
export function orbitalServicePlan(
  doc: Doc,
  dressed: DressedShip,
  interior: DerivedInterior,
  stairOpening?: Opening,
  edits?: ReadonlyMap<string, boolean>,
): ServiceTile[] {
  const { cells, automatic } = orbitalServiceGrid(
    doc,
    dressed,
    interior,
    stairOpening,
  );
  if (!edits?.size) return automatic;
  const occupied = new Set(automatic);
  const selected = cells.filter(
    (c) => edits.get(key(c.x, c.y)) ?? occupied.has(c),
  );
  const index = new Map(selected.map((c) => [key(c.x, c.y), c]));
  for (const c of selected) {
    for (let i = 0; i < directions.length; i++) {
      const [dx, dy] = directions[i];
      const next = index.get(key(c.x + dx, c.y + dy));
      if (!next) c.mask &= ~(1 << i);
      else if (edits.get(key(c.x, c.y)) || edits.get(key(next.x, next.y)))
        c.mask |= 1 << i;
    }
  }
  return selected;
}

export function orbitalServices(
  doc: Doc,
  dressed: DressedShip,
  interior: DerivedInterior,
  stairOpening?: Opening,
  edits?: ReadonlyMap<string, boolean>,
): TemplateObjectInstance[] {
  return orbitalServicePlan(doc, dressed, interior, stairOpening, edits).map(
    ({ x, y, room, mask }) => {
      const { piece, turn } = variants.get(mask)!;
      const [c, s] = directions[turn];
      return {
        object: `service:${x},${y}`,
        piece,
        role: "equipment",
        view: "deck",
        region: room,
        matrix: [
          [c, -s, 0, x + 0.5 - (c - s) / 2],
          [s, c, 0, y + 0.5 - (s + c) / 2],
          [0, 0, 1, 0.005],
          [0, 0, 0, 1],
        ],
      };
    },
  );
}

type RouteNode = { x: number; y: number; mask: number };

/** Persisted waypoints are lattice points, not the centres of the automatic
 * routing cells. Only edges actually traversed by this pipe contribute ports.
 * Returning to a point within one run can form a tee, a cross or a closed loop. */
function routeNodes(pipe: ShipServicePipe) {
  const nodes = new Map<string, RouteNode>();
  function pin(x: number, y: number, port: number) {
    const id = key(x, y);
    const node = nodes.get(id);
    if (node) node.mask |= port;
    else nodes.set(id, { x, y, mask: port });
  }
  for (let i = 1; i < pipe.waypoints.length; i++) {
    let [x, y] = pipe.waypoints[i - 1];
    const [u, v] = pipe.waypoints[i];
    const dx = Math.sign(u - x),
      dy = Math.sign(v - y);
    const direction = dx > 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3;
    while (x !== u || y !== v) {
      pin(x, y, 1 << direction);
      x += dx;
      y += dy;
      pin(x, y, 1 << ((direction + 2) % 4));
    }
  }
  return nodes;
}

/** The Blender sleeves carry the complete colour bundle. Channel and run
 * identity stay in the placement name for inspection, never inferred from the
 * sleeve colours (there is no separate fuel mesh). No automatic feeds here.
 *
 * Pass the active deck's document and its original index when the workshop
 * projects an upper deck to zero. Validate against that projected hull before
 * expanding any segments, including the authority's length and overlap limits.
 */
export function orbitalServiceRoutes(
  doc: Doc,
  routes: readonly ShipServicePipe[],
  pieces: ReadonlyMap<string, unknown>,
  deckIndex = 0,
): TemplateObjectInstance[] {
  if (doc.authoredGameplay || !pieces.size || !routes.length) return [];
  const local = doc.decks.length === 1 ? doc.decks[0].index : deckIndex;
  let pipes: ShipServicePipe[];
  try {
    pipes = validateShipServicePipes(
      doc,
      routes
        .filter((p) => p.deckIndex === deckIndex)
        .map((p) => (local === deckIndex ? p : { ...p, deckIndex: local })),
    );
  } catch {
    // A footprint edit may leave a stored route outside the draft hull.
    // Never display a partially connected circuit in place of an invalid one.
    return [];
  }

  // Assign a constant elevation to each run so a shared waypoint or segment
  // never welds two distinct pipes, even when they carry the same service.
  // The validator sorts by ID. Keep the lowest available lane on every build.
  const occupied = new Map<string, Set<number>>();
  let layers = 1;
  const runs = pipes.map((pipe) => {
    const nodes = routeNodes(pipe);
    const conflicts = new Set<number>();
    for (const id of nodes.keys())
      for (const layer of occupied.get(id) ?? []) conflicts.add(layer);
    let layer = 0;
    while (conflicts.has(layer)) layer++;
    for (const id of nodes.keys()) {
      const at = occupied.get(id);
      if (at) at.add(layer);
      else occupied.set(id, new Set([layer]));
    }
    layers = Math.max(layers, layer + 1);
    return { pipe, nodes, layer };
  });

  const rows: TemplateObjectInstance[] = [];
  for (const { pipe, nodes, layer } of runs) {
    const ordered = [...nodes.values()].sort((a, b) => a.x - b.x || a.y - b.y);
    for (const { x, y, mask } of ordered) {
      if (!nodes.has(key(x, y))) continue;
      const { piece, turn } = variants.get(mask)!;
      if (!pieces.has(piece)) return [];
      const [c, s] = directions[turn];
      // Collapse long collinear runs without stretching bends or terminals.
      // Up to four metres per sleeve keeps regular retaining clips visible.
      let length = 1;
      if (piece === "utility.straight") {
        while (length < 4) {
          const next = key(x + c * length, y + s * length);
          if (nodes.get(next)?.mask !== mask) break;
          nodes.delete(next);
          length++;
        }
      }
      rows.push({
        object: `service:${deckIndex}:${pipe.channel}:${pipe.id}:${x},${y}`,
        piece,
        role: "equipment",
        view: "deck",
        region: `services:${deckIndex}`,
        matrix: [
          [c * length, -s, 0, x - (c - s) / 2],
          [s * length, c, 0, y - (s + c) / 2],
          [0, 0, 1 / layers, 0.005 + (layer * 0.17) / layers],
          [0, 0, 0, 1],
        ],
      });
    }
  }
  return rows;
}
