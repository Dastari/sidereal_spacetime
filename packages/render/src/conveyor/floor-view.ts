/** Draws a running factory floor (#469). It reads the simulation state and never
 * writes it. Each load is drawn between the place it left and the place it holds,
 * along the lane of the piece, so motion is exact at any speed and any pause. */
import type { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  BELT_SPEEDS,
  BELT_Z_M,
  BUFFER_UNITS,
  LEVEL_M,
  TANK,
  lanePose,
  pieceShape,
  type PieceKind,
} from "@sidereal/content/conveyor";
import { batchSeconds } from "@sidereal/content/machine-numbers";
import { stockId } from "@sidereal/content/material-stock";
import {
  FloorIndex,
  tankPort,
  type ConveyorPiece,
  type FloorPort,
  type StoreSpot,
} from "@sidereal/sim/conveyor-layout";
import {
  FROM_BUFFER,
  FROM_PORT,
  pieceState,
  type Load,
  type PieceState,
} from "@sidereal/sim/conveyor-network";
import { laneIds } from "@sidereal/sim/factory";
import {
  lanesLeavingBy,
  MACHINE_MAX_HP,
  recipeOf,
  type FloorState,
  type PlantStatus,
  type Floor,
} from "@sidereal/sim/factory-floor";
import {
  ARMS,
  Batch,
  batchMesh,
  conveyorMaterials,
  isBelt,
  type PartKind,
  crateShape,
  type PieceShapes,
} from "./assets";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { MachineView } from "./machines";
import {
  inspectModelFromVertexData,
  rayHitsTransformedBox,
  type StationInspectModel,
} from "../station/inspect-model";

/** Light per state. Amber waits, red needs a person, dark has no power. */
export const STATE_LIGHT: Record<
  PieceState,
  readonly [number, number, number]
> = {
  running: [0.06, 1.0, 0.42],
  idle: [0.13, 0.3, 0.42],
  blocked: [1.0, 0.46, 0.03],
  unpowered: [0.03, 0.035, 0.045],
  damaged: [1.0, 0.05, 0.04],
  obstructed: [1.0, 0.08, 0.3],
};
const STANDS: Partial<Record<PieceKind, readonly [number, number][]>> = {
  "corner-left": [
    [-0.41, 0.41],
    [-0.36, -0.36],
    [0.36, 0.36],
  ],
  "corner-right": [
    [-0.41, -0.41],
    [-0.36, 0.36],
    [0.36, -0.36],
  ],
  "ramp-up": [
    [0.12, 0.365],
    [0.12, -0.365],
    [1.2, 0.365],
    [1.2, -0.365],
  ],
};
const arms = new Set<PieceKind>(["splitter", "sorter", "merger", "buffer"]);
const CORNERS: readonly [number, number][] = [
  [-0.41, -0.41],
  [-0.41, 0.41],
  [0.41, -0.41],
  [0.41, 0.41],
];
type Spot = { x: number; y: number; z: number; yaw: number; pitch: number };
type SlotPlace = {
  piece: ConveyorPiece;
  /** Lane that starts at, or runs through, this slot. */
  enter: number;
  leave: number;
  u: number;
};
/** Force a look or a state, for a sheet of loose pieces. */
export type FloorViewOverride = {
  look?: (p: ConveyorPiece) => string | undefined;
  state?: (p: ConveyorPiece) => PieceState | undefined;
};
type Ghost = { load: Load; slot: number; port?: FloorPort; age: number };
const metres = (p: ConveyorPiece) =>
  p.kind.startsWith("ramp")
    ? 2
    : p.kind.startsWith("lift")
      ? 1 + (p.rise ?? 1) * LEVEL_M
      : 1;

// One model and one set of lamps for all the lanes. A stroke in progress
// takes precedence, then a fault or a jam, then a lane waiting for input.
const priority: Record<PlantStatus, number> = {
  working: 6,
  completed: 5,
  damaged: 4,
  power: 4,
  cooling: 4,
  fuel: 4,
  blocked: 3,
  starved: 2,
  paused: 1,
  idle: 0,
  off: 0,
};
export function displayedLane(
  { status, plants }: Pick<FloorState, "status" | "plants">,
  lanes: readonly string[],
) {
  let shown = lanes[0]!;
  for (let i = 1; i < lanes.length; i++) {
    const id = lanes[i]!;
    if (!plants[id]) continue;
    if (
      priority[status[id]] > priority[status[shown]] ||
      (status[id] === "working" &&
        status[shown] === "working" &&
        (plants[id].job?.remainingMs ?? Infinity) <
          (plants[shown].job?.remainingMs ?? Infinity))
    )
      shown = id;
  }
  return shown;
}

export function createFloorView(
  scene: Scene,
  shapes: PieceShapes,
  stock: ReadonlyMap<string, VertexData>,
  machines: ReadonlyMap<string, MachineView>,
  /** Colour of a sorter plate per product. */
  colourOf: (product: string) => readonly number[],
) {
  const materials = conveyorMaterials(scene);
  const materialFor = (kind: PartKind, running: boolean) =>
    isBelt(kind)
      ? running
        ? materials.moving
        : materials.still
      : kind === "metal"
        ? materials.metal
        : kind === "lamp" || kind === "swatch" || kind === "gauge"
          ? materials.lamp
          : materials.plastic;
  const batches = new Map<string, Batch>();
  const casters: AbstractMesh[] = [];
  let onMesh: ((mesh: AbstractMesh, casts: boolean) => void) | undefined;
  const batch = (look: string, kind: PartKind, running = false) => {
    const name = look + ":" + kind + (running ? ":run" : "");
    let b = batches.get(name);
    if (b) return b;
    const shape = shapes.get(look)?.find((s) => s.kind === kind);
    if (!shape) return;
    const glow = kind === "lamp" || kind === "swatch" || kind === "gauge";
    b = batchMesh(name, shape.data, scene, materialFor(kind, running), glow);
    b.reset();
    batches.set(name, b);
    if (!glow) casters.push(b.mesh);
    onMesh?.(b.mesh, !glow);
    return b;
  };
  const loads = new Map<string, Batch>();
  const loadBatch = (key: string) => {
    // Every grade of a material travels in the look of the material.
    const product = stockId(key);
    let b = loads.get(product);
    if (b) return b;
    // Goods without a model of their own travel in a plain crate.
    const data = stock.get(product) ?? crateShape();
    b = batchMesh("load " + product, data, scene, materials.stock, false, 64);
    loads.set(product, b);
    casters.push(b.mesh);
    onMesh?.(b.mesh, true);
    return b;
  };

  let floor: Floor;
  let lanes: string[][] = [];
  let force: FloorViewOverride = {};
  let index: FloorIndex;
  let places: SlotPlace[] = [];
  let looks: string[] = [];
  let posts: [number, number, number][] = [];
  let beat = -1;
  let previous: (Load | null)[] = [];
  let ghosts: Ghost[] = [];
  const pointer = new Map<string, number>();
  const gateOpen = new Map<string, number>();
  /** Held open by hands: so many at each. */
  const gateHeld = new Map<string, number>();
  /** Large crates that somebody else draws now, because they stand open. */
  const leftOut = new Set<string>();
  let lastSeconds = 0;
  let lastLoads: {
    slot: number;
    product: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    scale: number;
  }[] = [];

  function spotMatrix(
    x: number,
    y: number,
    z: number,
    yaw = 0,
    pitch = 0,
    scale = 1,
  ) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw),
      cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    return Matrix.FromValues(
      c * cp * scale,
      sp * scale,
      -s * cp * scale,
      0,
      -c * sp * scale,
      cp * scale,
      s * sp * scale,
      0,
      s * scale,
      0,
      c * scale,
      0,
      x,
      z,
      -y,
      1,
    );
  }
  const CRATE_MIN = new Vector3(-0.24, -0.02, -0.24),
    CRATE_MAX = new Vector3(0.24, 0.38, 0.24);
  const pieceBox = (p: ConveyorPiece) => {
    const cells = pieceShape(p.kind).cells,
      rise = p.kind.startsWith("lift") ? (p.rise ?? 1) * LEVEL_M : 0,
      ramp = p.kind.startsWith("ramp") ? LEVEL_M : 0;
    return {
      min: new Vector3(-0.48, -0.24, -0.48),
      max: new Vector3(cells - 0.52, 0.3 + Math.max(rise, ramp), 0.48),
    };
  };

  let storeBox: { min: Vector3; max: Vector3 } | undefined;
  /** A large crate at the end of a line, around its middle on the floor. */
  const boxOfStore = () => {
    if (!storeBox) {
      const min = new Vector3(Infinity, Infinity, Infinity),
        max = min.negate();
      for (const { data } of shapes.get("store") ?? [])
        for (let i = 0; i < (data.positions?.length ?? 0); i += 3) {
          const at = Vector3.FromArray(data.positions!, i);
          min.minimizeInPlace(at);
          max.maximizeInPlace(at);
        }
      storeBox = { min, max };
    }
    return storeBox;
  };
  const storeMatrix = (s: StoreSpot) =>
    spotMatrix(s.x, s.y, 0, (s.turns * Math.PI) / 2);

  const world = (p: ConveyorPiece, s: ReturnType<typeof lanePose>): Spot => {
    const a = (p.turns * Math.PI) / 2,
      c = Math.round(Math.cos(a)),
      n = Math.round(Math.sin(a));
    return {
      x: p.x + 0.5 + s.x * c - s.y * n,
      y: p.y + 0.5 + s.x * n + s.y * c,
      z: BELT_Z_M + p.level * LEVEL_M + s.z,
      yaw: a + s.yaw,
      pitch: s.pitch,
    };
  };
  const on = (slot: number, lane: number, u: number) => {
    const { piece } = places[slot];
    return world(piece, lanePose(piece.kind, lane, u, piece.rise));
  };

  function setFloor(next: Floor, override: FloorViewOverride = {}) {
    floor = next;
    lanes = floor.state.layout.machines.map(laneIds);
    force = override;
    index = new FloorIndex(floor.state.layout);
    const { pieces } = floor.state.layout;
    places = floor.net.slots.map(({ piece, local }) => {
      const p = pieces[piece];
      const shape = pieceShape(p.kind, p.rise);
      const starts = shape.lanes.findIndex((l) => l.slots[0] === local);
      const ends = shape.lanes.findIndex((l) => l.slots.at(-1) === local);
      const any = shape.lanes.findIndex((l) => l.slots.includes(local));
      return {
        piece: p,
        enter: starts < 0 ? any : starts,
        leave: ends < 0 ? any : ends,
        u: shape.slotAt[local],
      };
    });
    looks = pieces.map((p) => force.look?.(p) ?? index.look(p));
    posts = [];
    for (const p of pieces) {
      if (!p.level || index.support(p) !== "posts") continue;
      const spots: readonly (readonly [number, number])[] =
        p.kind === "straight"
          ? // Every other metre is enough on a long straight.
            sharesPosts(p)
            ? []
            : [
                [0, 0.46],
                [0, -0.46],
              ]
          : (STANDS[p.kind === "ramp-down" ? "ramp-up" : p.kind] ?? CORNERS);
      for (const [x, y] of spots) {
        const at = world(p, { x, y, z: 0, yaw: 0, pitch: 0 });
        for (let l = 0; l < p.level; l++) posts.push([at.x, at.y, l * LEVEL_M]);
      }
    }
    beat = floor.state.belts.beat;
    previous = floor.state.belts.loads;
    ghosts = [];
  }
  /** Standing between two others that have posts of their own. */
  const sharesPosts = (p: ConveyorPiece) => {
    if ((p.x + p.y) % 2 === 0) return false;
    const [dx, dy] = [
      [1, 0],
      [0, 1],
    ][p.turns % 2];
    return [1, -1].every((s) => {
      const q = index.piece(p.x + dx * s, p.y + dy * s, p.level);
      return !!q && index.support(q) === "posts";
    });
  };
  const wide = (p: ConveyorPiece) =>
    p.level > 0 && (p.kind === "straight" || p.kind === "buffer");

  function followBeat() {
    const { belts } = floor.state;
    if (belts.beat === beat) return;
    if (belts.beat === beat + 1) {
      const present = new Set(belts.loads.map((l) => l?.id));
      ghosts = ghosts
        .map((g) => ({ ...g, age: g.age + 1 }))
        .filter((g) => g.age < 2 && g.port);
      previous.forEach((load, slot) => {
        if (!load || present.has(load.id)) return;
        const { sink, piece, local } = floor.net.slots[slot];
        if (sink !== undefined)
          ghosts.push({ load, slot, port: floor.net.sinks[sink], age: 0 });
        else if (floor.net.pieces[piece].kind === "buffer" && !local)
          ghosts.push({ load, slot, age: 0 });
      });
    } else ghosts = [];
    // Remember which way each splitter last sent a load.
    belts.from.forEach((from, slot) => {
      const s = floor.net.slots[slot];
      const p = floor.net.pieces[s.piece];
      if (
        from >= 0 &&
        from !== slot &&
        (p.kind === "splitter" || p.kind === "sorter") &&
        s.local
      )
        pointer.set(p.id, [0, 0, Math.PI / 2, -Math.PI / 2][s.local]);
    });
    beat = belts.beat;
    previous = belts.loads;
  }

  /** Where the load of a slot is, `t` 0..1 through the beat. */
  function spotOf(
    slot: number,
    from: number,
    t: number,
  ): Spot & { grow: number } {
    const to = places[slot];
    const length = metres(to.piece);
    if (from === slot) return { ...on(slot, to.enter, to.u), grow: 1 };
    if (from === FROM_PORT) {
      const u = -0.25 + (to.u * length + 0.25) * t;
      return {
        ...on(slot, to.enter, u < 0 ? u : u / length),
        grow: Math.min(1, 0.7 + t * 1.5),
      };
    }
    if (from === FROM_BUFFER)
      return { ...on(slot, 0, 0.5 + 0.25 * t), grow: Math.min(1, 0.6 + t) };
    const a = places[from];
    if (a.piece === to.piece) {
      const lane = pieceShape(a.piece.kind, a.piece.rise).lanes.findIndex(
        (l) =>
          l.slots.includes(floor.net.slots[from].local) &&
          l.slots.includes(floor.net.slots[slot].local),
      );
      return { ...on(slot, lane, a.u + (to.u - a.u) * t), grow: 1 };
    }
    const first = (1 - a.u) * metres(a.piece),
      second = to.u * length;
    const d = (first + second) * t;
    return {
      ...(d < first
        ? on(from, a.leave, a.u + d / metres(a.piece))
        : on(slot, to.enter, (d - first) / length)),
      grow: 1,
    };
  }

  /** `alpha` is the part of the next 50 ms step already passed. */
  function update(alpha: number, blinkSeconds: number) {
    followBeat();
    const { state, net } = floor;
    const ticks = BELT_SPEEDS[state.speed];
    const t = Math.min(1, ((state.tick % ticks) + alpha) / ticks);
    const seconds = (state.tick + alpha) / 20;
    const elapsed = Math.max(0, seconds - lastSeconds);
    lastSeconds = seconds;
    for (const b of batches.values()) b.reset();
    for (const b of loads.values()) b.reset();
    materials.travel(t);
    const { pieces, stores } = state.layout;
    const blink = blinkSeconds % 0.9 < 0.5;

    const place = (
      look: string,
      kinds: readonly PartKind[],
      s: Spot,
      light: readonly number[],
      running: boolean,
    ) => {
      for (const kind of kinds)
        batch(look, kind, isBelt(kind) && running)?.add(
          s.x,
          s.y,
          s.z,
          s.yaw,
          0,
          1,
          1,
          kind === "lamp" ? light : undefined,
        );
    };
    pieces.forEach((p, i) => {
      const fault =
        state.faults[p.id] ?? (state.powered ? undefined : "unpowered");
      const now = force.state?.(p) ?? pieceState(net, state.belts, i, fault);
      const tone = STATE_LIGHT[now];
      const light = now === "damaged" && !blink ? STATE_LIGHT.unpowered : tone;
      const tint = [...light, 1];
      // The chain decides. A belt finishes the beat its loads are in, so
      // nothing ever slides over a resting belt, whatever the light says.
      const { first } = net.pieces[i];
      const moves = (slot: number) =>
        force.state ? now === "running" : !state.belts.still[first + slot];
      const running = moves(0);
      const at = world(p, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
      const look = looks[i];
      if (p.kind.startsWith("lift")) {
        const rise = p.rise ?? 1;
        const parts = ["body", "metal", "belt", "lamp"] as const;
        place(look + ".base", parts, at, tint, running);
        for (let l = 0; l < rise; l++)
          place(
            look + ".shaft",
            parts,
            { ...at, z: at.z + l * LEVEL_M },
            tint,
            running,
          );
        place(
          look + ".top",
          parts,
          { ...at, z: at.z + rise * LEVEL_M },
          tint,
          running,
        );
        return;
      }
      place(look, ["body", "metal", "belt", "lamp"], at, tint, running);
      if (arms.has(p.kind))
        for (let a = 0; a < net.pieces[i].count; a++)
          place(look, [ARMS[a]], at, tint, moves(a));
      if (!p.level || index.support(p) === "posts") {
        const legs = wide(p) ? "straight.wide" : look;
        if (!wide(p) || !sharesPosts(p))
          batch(legs, "legs")?.add(at.x, at.y, at.z, at.yaw);
      }
      batch(look, "table")?.add(
        at.x,
        at.y,
        at.z,
        at.yaw + (pointer.get(p.id) ?? 0),
      );
      if (p.kind === "sorter")
        batch(look, "swatch")?.add(at.x, at.y, at.z, at.yaw, 0, 1, 1, [
          ...colourOf(p.filter?.[0] ?? ""),
          1,
        ]);
      if (p.kind === "buffer") {
        const fill = state.belts.buffers[p.id].length / BUFFER_UNITS;
        gauge(look, at, 0.27, fill, tint);
      }
    });
    for (const s of stores) {
      const bin = state.bins[s.id];
      const at = {
        x: s.x,
        y: s.y,
        z: 0,
        yaw: (s.turns * Math.PI) / 2,
        pitch: 0,
      };
      const tint = [
        ...STATE_LIGHT[
          !state.powered ? "unpowered" : bin.closed ? "blocked" : "running"
        ],
        1,
      ];
      place(
        "store",
        leftOut.has(s.id) ? ["lamp"] : ["body", "metal", "lamp"],
        at,
        tint,
        false,
      );
      const held = Object.values(bin.stock).reduce((a, b) => a + b, 0);
      gauge(
        "store",
        at,
        0.36,
        Math.min(1, held / Math.min(bin.capacity, 600)),
        tint,
      );
    }
    for (const { id, machine, lane } of state.layout.tanks ?? []) {
      const spot = state.layout.machines.find((m) => m.id === machine);
      const port = spot && tankPort(spot, lane);
      if (!port) continue;
      const [nx, ny] = port.normal;
      const at = {
        x: port.position[0] + nx,
        y: port.position[1] + ny,
        z: 0,
        yaw: Math.atan2(ny, nx),
        pitch: 0,
      };
      const { stock } = state.tanks[id];
      const tint = [
        ...STATE_LIGHT[
          !state.powered ? "unpowered" : stock ? "running" : "blocked"
        ],
        1,
      ];
      place("tank", ["body", "metal", "lamp"], at, tint, false);
      gauge("tank", at, 0.17, Math.min(1, stock / TANK.units), tint);
    }
    for (const [x, y, z] of posts) {
      batch("post", "body")?.add(x, y, z);
      batch("post", "metal")?.add(x, y, z);
    }

    lastLoads = [];
    state.belts.loads.forEach((load, slot) => {
      if (!load) return;
      const s = spotOf(slot, state.belts.from[slot], t);
      lastLoads.push({
        slot,
        product: load.product,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        pitch: s.pitch,
        scale: s.grow,
      });
      loadBatch(load.product).add(s.x, s.y, s.z, s.yaw, s.pitch, s.grow);
      // Platforms carry loads up the shaft of a lift.
      const { piece } = places[slot];
      if (piece.kind.startsWith("lift")) {
        const height = (piece.rise ?? 1) * LEVEL_M;
        const base = BELT_Z_M + piece.level * LEVEL_M;
        const cx = piece.x + 0.5,
          cy = piece.y + 0.5;
        if (Math.hypot(s.x - cx, s.y - cy) < 0.3)
          for (const kind of ["body", "metal"] as const)
            batch("lift.plate", kind)?.add(
              cx,
              cy,
              Math.min(base + height, Math.max(base, s.z)),
              (piece.turns * Math.PI) / 2,
            );
      }
    });
    for (const g of ghosts) {
      const { u, piece, leave } = places[g.slot];
      const travelled = g.age + t;
      const s = g.port
        ? on(
            g.slot,
            leave,
            travelled < (1 - u) * 2 * metres(piece)
              ? u + (travelled * 0.5) / metres(piece)
              : 1 + (travelled * 0.5 - (1 - u) * metres(piece)),
          )
        : on(g.slot, 0, u + 0.25 * t);
      loadBatch(g.load.product).add(s.x, s.y, s.z, s.yaw, s.pitch, 1);
    }

    for (const [i, m] of state.layout.machines.entries()) {
      const view = machines.get(m.id);
      if (!view) continue;
      const at = displayedLane(state, lanes[i]!);
      const plant = state.plants[at];
      const recipe = recipeOf(floor.catalog, plant);
      const length = recipe ? batchSeconds(recipe) : 1;
      const working = plant.job && state.status[at] === "working";
      const since = working ? ((state.tick % 20) + alpha) / 20 : 0;
      const done = plant.job
        ? 1 - Math.max(0, plant.job.remainingMs / 1000 - since) / length
        : 0;
      const hp = state.health?.[m.id];
      view.update(
        seconds,
        state.status[at],
        Math.min(done, 0.9999),
        length,
        hp === undefined ? undefined : 1 - hp / MACHINE_MAX_HP[m.size],
      );
    }
    moveGates(t, elapsed);
    for (const b of batches.values()) b.commit();
    for (const b of loads.values()) b.commit();
  }
  function gauge(
    look: string,
    at: Spot,
    half: number,
    fill: number,
    tint: readonly number[],
  ) {
    if (fill <= 0) return;
    // Grow from the left end of the window.
    const shift = -half * (1 - fill);
    batch(look, "gauge")?.add(
      at.x + Math.cos(at.yaw) * shift,
      at.y + Math.sin(at.yaw) * shift,
      at.z,
      at.yaw,
      0,
      1,
      fill,
      tint,
    );
  }
  /** Port gates lift just before a load arrives and drop behind it. */
  function moveGates(t: number, elapsed: number) {
    const { state, net } = floor;
    const wanted = new Set(gateHeld.keys());
    for (const g of ghosts)
      if (g.port?.ownerKind === "machine" && g.age + t < 1.5)
        wanted.add(g.port.owner + " " + g.port.name);
    net.slots.forEach((s, slot) => {
      if (s.source === undefined) return;
      const port = net.sources[s.source];
      if (port.ownerKind !== "machine") return;
      const lanes = lanesLeavingBy(floor, port).map((id) => state.plants[id]!);
      const emerging = state.belts.from[slot] === FROM_PORT && t < 0.8;
      const waiting = lanes.some((p) => Object.keys(p.output).length > 0);
      const soon =
        state.powered &&
        lanes.some(({ job }) => !!job && job.remainingMs <= 1000);
      if (emerging || waiting || soon) wanted.add(port.owner + " " + port.name);
    });
    for (const m of state.layout.machines)
      for (const port of ["solid_in", "solid_out"])
        for (const lane of ["", "_2", "_3", "_4"]) {
          const name = m.id + " " + port + lane;
          const open = gateOpen.get(name) ?? 0;
          const target = wanted.has(name) ? 1 : 0;
          if (open === target && gateOpen.has(name)) continue;
          const step = elapsed / 0.16;
          const next =
            Math.abs(target - open) <= step
              ? target
              : open + Math.sign(target - open) * step;
          gateOpen.set(name, next);
          machines.get(m.id)?.gate(port + lane, next);
        }
  }
  return {
    setFloor,
    update,
    /** Called for each mesh as it is first used, for shadows and lights. */
    track(listener: (mesh: AbstractMesh, casts: boolean) => void) {
      onMesh = listener;
      for (const mesh of casters) listener(mesh, true);
    },
    stats() {
      const drawn = [...batches.values(), ...loads.values()].filter(
        (b) => b.count,
      );
      return {
        batches: drawn.length,
        instances: drawn.reduce((n, b) => n + b.count, 0),
        triangles: drawn.reduce(
          (n, b) => n + (b.count * b.mesh.getTotalIndices()) / 3,
          0,
        ),
      };
    },
    /** A gate by its machine and port. */
    gatePart: (name: string) => gateOpen.get(name) ?? 0,
    holdGate(name: string, by: 1 | -1) {
      const holders = (gateHeld.get(name) ?? 0) + by;
      if (holders > 0) gateHeld.set(name, holders);
      else gateHeld.delete(name);
    },
    storeMatrix,
    /** What a large crate is drawn from: all but its lamps, which stay. */
    storeSources: (world: Matrix) =>
      (["body", "metal"] as const).flatMap((kind) => {
        const mesh = batches.get("store:" + kind)?.mesh;
        return mesh
          ? [
              {
                ...{ mesh, world },
                ranges: [{ indexStart: 0, indexCount: mesh.getTotalIndices() }],
              },
            ]
          : [];
      }),
    leaveOut(id: string, on: boolean) {
      if (on) leftOut.add(id);
      else leftOut.delete(id);
    },
    /** The nearest large crate of this floor (#1732). */
    pickStore(ray: Ray, rootWorld: Matrix, maxAt: number) {
      let best: { index: number; at: number } | undefined;
      floor?.state.layout.stores.forEach((spot, index) => {
        const { min, max } = boxOfStore(),
          at = rayHitsTransformedBox(
            ray,
            storeMatrix(spot).multiply(rootWorld),
            min,
            max,
            best?.at ?? maxAt,
          );
        if (at !== undefined) best = { index, at };
      });
      return best;
    },
    /** Pick the nearest belt piece or carried crate on this floor (#742). */
    pick(
      ray: Ray,
      rootWorld: Matrix,
      maxAt: number,
    ):
      | { sort: "belt" | "crate"; index: number; product?: string; at: number }
      | undefined {
      if (!floor) return undefined;
      let best:
        | {
            sort: "belt" | "crate";
            index: number;
            product?: string;
            at: number;
          }
        | undefined;
      let limit = maxAt;
      for (const load of lastLoads) {
        const world = spotMatrix(
          load.x,
          load.y,
          load.z,
          load.yaw,
          load.pitch,
          load.scale,
        ).multiply(rootWorld);
        const at = rayHitsTransformedBox(
          ray,
          world,
          CRATE_MIN,
          CRATE_MAX,
          limit,
        );
        if (at !== undefined) {
          limit = at;
          best = { sort: "crate", index: load.slot, product: load.product, at };
        }
      }
      floor.state.layout.pieces.forEach((piece, i) => {
        const { min, max } = pieceBox(piece);
        const world = spotMatrix(
          piece.x + 0.5,
          piece.y + 0.5,
          BELT_Z_M + piece.level * LEVEL_M,
          (piece.turns * Math.PI) / 2,
        ).multiply(rootWorld);
        const at = rayHitsTransformedBox(ray, world, min, max, limit);
        if (at !== undefined) {
          limit = at;
          best = { sort: "belt", index: i, at };
        }
      });
      return best;
    },
    /** Outline & portrait geometry for one belt piece, carried crate or large crate. */
    inspectModel(
      sort: "belt" | "crate" | "store",
      index: number,
      product: string | undefined,
      rootWorld: Matrix,
      into: Matrix,
    ): StationInspectModel | undefined {
      if (!floor) return undefined;
      if (sort === "crate") {
        const live =
          lastLoads.find(
            (l) => l.slot === index && (!product || l.product === product),
          ) ?? lastLoads.find((l) => l.product === product);
        if (!live) return undefined;
        const data = stock.get(stockId(live.product)) ?? crateShape();
        const mat = spotMatrix(
          live.x,
          live.y,
          live.z,
          live.yaw,
          live.pitch,
          live.scale,
        )
          .multiply(rootWorld)
          .multiply(into);
        return inspectModelFromVertexData([
          { data, matrix: mat, tint: [0.68, 0.72, 0.76] },
        ]);
      }
      if (sort === "store") {
        const spot = floor.state.layout.stores[index];
        if (!spot) return undefined;
        const matrix = storeMatrix(spot).multiply(rootWorld).multiply(into);
        return inspectModelFromVertexData(
          (shapes.get("store") ?? []).map(({ data, kind }) => ({
            data,
            matrix,
            tint: kind === "metal" ? [0.55, 0.58, 0.62] : [0.78, 0.8, 0.84],
          })),
        );
      }
      const piece = floor.state.layout.pieces[index];
      const look = looks[index];
      if (!piece || !look) return undefined;
      const parts = shapes.get(look);
      if (!parts?.length) return undefined;
      const mat = spotMatrix(
        piece.x + 0.5,
        piece.y + 0.5,
        BELT_Z_M + piece.level * LEVEL_M,
        (piece.turns * Math.PI) / 2,
      )
        .multiply(rootWorld)
        .multiply(into);
      return inspectModelFromVertexData(
        parts.map((part) => ({
          data: part.data,
          matrix: mat,
          tint:
            part.kind === "belt"
              ? [0.16, 0.18, 0.2]
              : part.kind === "metal"
                ? [0.55, 0.58, 0.62]
                : [0.32, 0.36, 0.4],
        })),
      );
    },
    dispose() {
      for (const b of [...batches.values(), ...loads.values()])
        b.mesh.dispose();
      for (const m of Object.values(materials))
        if (typeof m !== "function") m.dispose(false, true);
    },
  };
}
