/** The moving parts of the cranes of a station (#1823), each drawn where the clock says it is. A room has one mesh
 * for each kind of part, however many cranes hang there: a bridge with its trolley, ropes, grab and crate is five
 * draw calls, and a second one costs none. */
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { CRANE_RAIL_M, type Crane } from "@sidereal/content/gantry";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  ARM_M,
  armOf,
  CRANE_CRATE_M,
  craneAtRest,
  craneRest,
  jibOf,
  type CranePhase,
  type CranePose,
} from "@sidereal/sim/crane";
import {
  craneNow,
  cranePhase,
  craneTrip,
  type CraneRun,
} from "@sidereal/sim/crane-work";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { StationPlant } from "./station-furnish/plant";
import { stationFurnishRow } from "./station-furnish/furnish";
import { stationFurnishPiece } from "./station-furnish/game-furnish";
import { createStationKit, type StationKitPiece } from "./station-kit/kit-file";
import { damagedCover } from "./machine-damage";
import { dress } from "./station-shops/bake";
import { createStationGeometry } from "./station/geometry";
import { stationRoomRow } from "./station/materials";
import type { StationView } from "./station/station-view";

export interface CraneShown {
  craneId: string;
  phase: CranePhase;
  /** A jam or a power cut alone says nothing about physical damage. */
  damage?: number;
  pose: CranePose;
}
/** A crate that stands in the field of a crane, metres of the wing. */
export interface CraneCrate {
  room: string;
  at: StationPoint;
  z: number;
}
/** What the server says of a crane (`visible_station_cranes`). */
export interface StationCraneRow extends Omit<CraneRun, "stage"> {
  craneId: string;
  stage: string;
  on: boolean;
  powered: boolean;
  /** Why it waits. */
  note: string;
}
/** Every crane of a plan at a moment, and the loads that stand ready or have just arrived. */
export function cranesNow(
  plan: StationPlan,
  rows: readonly StationCraneRow[],
  nowMicros: bigint,
  broken?: readonly string[],
): { shown: CraneShown[]; crates: CraneCrate[] } {
  const crates: CraneCrate[] = [];
  const shown = rows.flatMap((row): CraneShown[] => {
    const crane = plan.cranes?.find(({ id }) => id === row.craneId);
    if (!crane) return [];
    const run = { ...row, stage: row.stage as CraneRun["stage"] },
      { from, to } = craneTrip(run),
      end = run.stage === "fetch" ? from : to;
    // A hook that comes up from the crate it went to brought nothing.
    const empty = from.at[0] === to.at[0] && from.at[1] === to.at[1];
    if (run.stage === "fetch" || (run.stage === "back" && !empty))
      crates.push({ room: crane.room, ...end });
    return [
      {
        craneId: crane.id,
        ...(broken?.includes(crane.id) ? { damage: 1 } : {}),
        phase: cranePhase(row.on, row.powered, run, row.note),
        pose: craneNow(crane, run, nowMicros),
      },
    ];
  });
  return { shown, crates };
}
/** Even light on what moves, as on machines. */
const AMBIENT = 0.7;
const TROLLEY_M = CRANE_RAIL_M + 0.54,
  JIB_M = 3.0;
const PIECES = {
  truck: "crane.truck",
  girder: "crane.girder.1",
  trolley: "crane.trolley",
  grab: "crane.grab",
  rope: "crane.rope",
  jib: "crane.jib.arm",
  "jib-trolley": "crane.jib.trolley",
  turn: "crane.arm.turn",
  lower: "crane.arm.lower",
  upper: "crane.arm.upper",
  hand: "crane.arm.hand",
  crate: "crate.store",
} as const;
type Part =
  | keyof typeof PIECES
  | "winch"
  | "jib-winch"
  | "slew"
  | "jib-grab"
  | "lamp"
  | "ground";
export const BRIDGE_PIECES = [
  PIECES.truck,
  PIECES.girder,
  PIECES.trolley,
  PIECES.grab,
  PIECES.rope,
  PIECES.crate,
];
const PARTS_OF: Record<Crane["kind"], readonly Part[]> = {
  bridge: ["truck", "girder", "trolley", "grab", "rope", "lamp", "ground"],
  jib: ["jib", "jib-trolley", "grab", "rope", "lamp", "ground"],
  arm: ["turn", "lower", "upper", "hand", "lamp"],
  dock: ["trolley", "grab", "rope", "lamp", "ground"],
};

/** How the warning lamp burns: colour and strength. */
export function craneLamp(phase: CranePhase, seconds: number): number {
  switch (phase) {
    case "off":
      return 0;
    case "on":
      return 0.45;
    case "idle":
      return 0.3 + 0.15 * Math.sin(seconds * 1.6);
    case "processing":
      return seconds % 1 < 0.5 ? 1 : 0.15;
    case "error":
      return seconds % 0.4 < 0.2 ? 1 : 0;
  }
}

/** Yellow corners round the place below a load, and its shade between them. */
function groundMesh(scene: Scene) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const quad = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: readonly number[],
    up: number,
  ) => {
    const n = positions.length / 3;
    positions.push(x0, up, -y0, x1, up, -y0, x1, up, -y1, x0, up, -y1);
    for (let i = 0; i < 4; i++) colors.push(...color);
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const h = CRANE_CRATE_M.wide / 2;
  for (let i = 0; i < 4; i++) {
    const m = h * (0.7 + i * 0.14);
    quad(-m, -m, m, m, [0, 0, 0, 0.17], i * 0.002);
  }
  const [out, long, wide] = [h + 0.28, 0.42, 0.1],
    lit = [1, 0.62, 0.05, 1];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const box = (ax: number, ay: number, bx: number, by: number) =>
        quad(
          Math.min(ax, bx) * 1,
          Math.min(ay, by),
          Math.max(ax, bx),
          Math.max(ay, by),
          lit,
          0.01,
        );
      box(sx * out, sy * out, sx * (out - long), sy * (out - wide));
      box(sx * out, sy * out, sx * (out - wide), sy * (out - long));
    }
  const mesh = new Mesh("crane-ground", scene),
    data = new VertexData();
  Object.assign(data, {
    positions,
    colors,
    indices,
    normals: positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
  });
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  return mesh;
}
function lampMesh(scene: Scene) {
  const mesh = new Mesh("crane-lamp", scene),
    data = VertexData.CreateSphere({ diameter: 1, segments: 4 });
  data.applyToMesh(mesh);
  return mesh;
}

export function attachStationCranes(
  scene: Scene,
  view: {
    station: { plan: StationPlan };
    rooms: Pick<StationView["rooms"], "node" | "visible">;
    materials: Pick<StationView["materials"], "solid">;
  },
  read: (id: string) => Promise<StationKitPiece | undefined> = (id) =>
    stationFurnishPiece(id),
  plant?: StationPlant,
  fitted?: ReturnType<typeof createStationKit>,
) {
  const { plan } = view.station,
    rooms = new Map<string, Crane[]>();
  for (const crane of plan.cranes ?? [])
    rooms.set(crane.room, [...(rooms.get(crane.room) ?? []), crane]);
  const kit = fitted ?? createStationKit([], stationFurnishRow);
  let asked = !!fitted,
    loaded = !!fitted,
    seconds = 0;
  const light: Partial<Record<"ground" | "lamp", StandardMaterial>> = {};
  const glowing = (kind: "ground" | "lamp") => {
    let material = light[kind];
    if (material) return material;
    material = light[kind] = new StandardMaterial(`crane-${kind}`, scene);
    material.disableLighting = true;
    material.emissiveColor =
      kind === "ground" ? Color3.White() : new Color3(1, 0.42, 0.04);
    material.backFaceCulling = false;
    if (kind === "ground") material.zOffset = -1;
    return material;
  };
  interface Pool {
    mesh: Mesh;
    list: number[];
    count: number;
  }
  interface Drawn {
    node: TransformNode;
    pools: Map<Part, Pool>;
    /** What was drawn last, to rest when nothing moves. */
    still: string;
  }
  const drawn = new Map<string, Drawn>();

  const bridge = plant?.model("crane.trolley"),
    jib = plant?.model("crane.jib");
  const upgrade: Partial<Record<Part, string>> = plant
    ? {
        trolley: bridge + "carriage",
        grab: bridge + "grab",
        winch: bridge + "winch",
        jib: jib + "boom",
        "jib-trolley": jib + "carriage",
        "jib-grab": jib + "grab",
        "jib-winch": jib + "winch",
        slew: jib + "slew_drive",
      }
    : {};
  function pool(part: Part, room: string, node: TransformNode): Pool {
    const name = `station-cranes:${room}:${part}`;
    let mesh: Mesh;
    if (part === "ground" || part === "lamp") {
      mesh = part === "ground" ? groundMesh(scene) : lampMesh(scene);
      mesh.material = glowing(part);
    } else {
      const geometry = createStationGeometry(
          stationRoomRow(
            plan,
            plan.rooms.find(({ id }) => id === room)!,
          ),
        ),
        id = upgrade[part],
        sink = part === "crate" ? amber(geometry) : geometry;
      if (id && plant?.kit.has(id)) plant.kit.stamp(sink, id);
      else if (part in PIECES)
        kit.stamp(sink, PIECES[part as keyof typeof PIECES]);
      geometry.light([], AMBIENT);
      mesh = geometry.build(name, scene)!;
      mesh.material = view.materials.solid;
    }
    mesh.name = name;
    dress(mesh);
    mesh.parent = node;
    mesh.alwaysSelectAsActiveMesh = false;
    return { mesh, list: [], count: -1 };
  }

  const put = (room: Drawn, part: Part, matrix: Matrix) =>
    room.pools.get(part)?.list.push(...matrix.asArray());
  /** Wing metres and height to the frame of the room. */
  function frame(crane: Pick<Crane, "wing">) {
    const wing = plan.wings.find(({ id }) => id === crane.wing)!,
      base = (wing.angleDeg * Math.PI) / 180;
    return (x: number, y: number, up: number, turn = 0) => {
      const [sx, sy] = wingToStation(wing, [x, y]);
      return Matrix.RotationY(base + turn).multiply(
        Matrix.Translation(sx, up, -sy),
      );
    };
  }
  /** Ropes, grab and what is on the floor below, from a point under the trolley. */
  function hang(
    room: Drawn,
    crane: Crane,
    pose: CranePose,
    fromM: number,
    at: StationPoint,
    turn: number,
  ) {
    const to = frame(crane),
      [x, y] = [at[0] + pose.swing[0], at[1] + pose.swing[1]],
      hook = to(x, y, pose.hookM, turn),
      top = to(at[0], at[1], fromM, turn),
      [h, t] = [hook.getTranslation(), top.getTranslation()],
      low = 0.4;
    put(
      room,
      crane.kind === "jib" && room.pools.has("jib-grab") ? "jib-grab" : "grab",
      hook,
    );
    if (pose.holds)
      put(room, "crate", to(x, y, pose.hookM - CRANE_CRATE_M.high, turn));
    const m = hook.asArray();
    put(
      room,
      "rope",
      Matrix.FromValues(
        m[0]!,
        m[1]!,
        m[2]!,
        0,
        t.x - h.x,
        t.y - h.y - low,
        t.z - h.z,
        0,
        m[8]!,
        m[9]!,
        m[10]!,
        0,
        h.x,
        h.y + low,
        h.z,
        1,
      ),
    );
    if (pose.moving) put(room, "ground", to(x, y, 0.03, 0));
  }
  let coverChanged = false;
  let covers: Map<string, { mesh: Mesh; broken: boolean }> | undefined;
  function motor(
    room: Drawn,
    crane: Crane,
    part: Part,
    at: Matrix,
    damage: number,
  ) {
    put(room, part, at);
    if (!damage && !covers) return;
    let cover = covers?.get(crane.id);
    const broken = damage === 1;
    if (
      cover &&
      (!damage || cover.broken !== broken || cover.mesh.parent !== room.node)
    ) {
      coverChanged = true;
      cover.mesh.dispose();
      covers!.delete(crane.id);
      cover = undefined;
    }
    if (!damage) return;
    if (!cover) {
      const source = room.pools.get(part)!.mesh;
      const mesh = damagedCover(
        room.node,
        [
          {
            positions: source.getVerticesData("position")!,
            indices: source.getIndices()!,
          },
        ],
        broken,
        crane.id,
      );
      if (!mesh) return;
      dress(mesh);
      coverChanged = true;
      cover = { mesh, broken };
      (covers ??= new Map()).set(crane.id, cover);
    }
    cover.mesh.setPreTransformMatrix(at);
  }
  function draw(
    room: Drawn,
    crane: Crane,
    { phase, pose, damage = 0 }: CraneShown,
  ) {
    const to = frame(crane),
      shine = damage === 1 ? 0 : craneLamp(phase, seconds),
      lamp = (x: number, y: number, up: number) =>
        shine > 0 &&
        put(
          room,
          "lamp",
          Matrix.Scaling(
            0.13 + shine * 0.09,
            0.1 + shine * 0.09,
            0.13 + shine * 0.09,
          ).multiply(to(x, y, up)),
        );
    const [x, y] = pose.at;
    if (crane.kind === "bridge") {
      const [x0, y0, x1, y1] = crane.field!,
        across = crane.along === "y",
        [lo, hi] = across ? [x0, x1] : [y0, y1],
        travel = across ? Math.PI / 2 : 0,
        spot = (s: number): StationPoint => (across ? [s, y] : [x, s]);
      for (const s of [lo, hi]) {
        put(room, "truck", to(...spot(s), CRANE_RAIL_M, travel));
        lamp(...spot(s + (s === lo ? 0.05 : -0.05)), CRANE_RAIL_M + 0.56);
      }
      for (let s = lo + 0.5; s < hi; s++)
        put(room, "girder", to(...spot(s), CRANE_RAIL_M, travel + Math.PI / 2));
      motor(
        room,
        crane,
        "trolley",
        to(x, y, TROLLEY_M, travel + Math.PI / 2),
        damage,
      );
      if (room.pools.has("winch"))
        put(
          room,
          "winch",
          Matrix.RotationZ(-pose.hookM / 0.142).multiply(
            to(x, y, TROLLEY_M + 0.299, travel + Math.PI / 2),
          ),
        );
      hang(room, crane, pose, TROLLEY_M + 0.1, pose.at, travel);
    } else if (crane.kind === "jib") {
      const { turn, outM } = jibOf(crane.at!, pose.at),
        [cx, cy] = crane.at!,
        end: StationPoint = [
          cx + Math.cos(turn) * outM,
          cy + Math.sin(turn) * outM,
        ];
      put(room, "jib", to(cx, cy, JIB_M, turn));
      motor(room, crane, "jib-trolley", to(...end, JIB_M + 0.04, turn), damage);
      if (room.pools.has("jib-winch"))
        put(
          room,
          "jib-winch",
          Matrix.RotationZ(-pose.hookM / 0.142).multiply(
            to(...end, JIB_M - 0.216, turn),
          ),
        );
      if (room.pools.has("slew"))
        put(room, "slew", to(cx, cy, JIB_M + 0.533, turn * 2));
      lamp(cx, cy, JIB_M + 0.68);
      hang(room, crane, pose, JIB_M - 0.1, end, turn);
    } else if (crane.kind === "arm") {
      const { turn, outM } = {
          turn: Math.atan2(y - crane.at![1], x - crane.at![0]),
          outM: Math.hypot(x - crane.at![0], y - crane.at![1]),
        },
        { lower, upper } = armOf(outM, pose.hookM + 0.5),
        [cx, cy] = crane.at!,
        /** A link in the upright plane of the arm. */
        link = (out: number, up: number, angle: number) =>
          Matrix.RotationZ(angle).multiply(
            to(cx + Math.cos(turn) * out, cy + Math.sin(turn) * out, up, turn),
          );
      const { shoulder, lower: a, upper: b } = ARM_M,
        [ex, ez] = [Math.cos(lower) * a, shoulder + Math.sin(lower) * a],
        [hx, hz] = [ex + Math.cos(upper) * b, ez + Math.sin(upper) * b];
      motor(room, crane, "turn", to(cx, cy, 0.5, turn), damage);
      put(room, "lower", link(0, shoulder, lower));
      put(room, "upper", link(ex, ez, upper));
      put(room, "hand", link(hx, hz, 0));
      lamp(cx, cy, 0.78);
    }
  }

  return {
    /** True when the picture has to be put together anew. */
    update(
      shown: readonly CraneShown[],
      crates: readonly CraneCrate[],
      dt: number,
    ): boolean {
      if (!rooms.size) return false;
      seconds += dt;
      if (!asked) {
        asked = true;
        void Promise.all(Object.values(PIECES).map(read)).then((pieces) => {
          kit.add(pieces.filter((piece) => !!piece));
          loaded = Object.values(PIECES).every(kit.has);
        });
      }
      if (!loaded) return false;
      let changed = false;
      coverChanged = false;
      for (const [id, own] of rooms) {
        const node = view.rooms.node(id);
        if (!node) continue;
        let room = drawn.get(id);
        if (room?.node !== node) {
          const parts = new Set<Part>(["crate"]);
          for (const { kind } of own) {
            const extra: Part[] =
              kind === "bridge"
                ? ["winch"]
                : kind === "jib"
                  ? ["jib-winch", "jib-grab", "slew"]
                  : [];
            for (const part of extra)
              if (upgrade[part] && plant?.kit.has(upgrade[part]!))
                parts.add(part);
            for (const part of PARTS_OF[kind]) {
              if (kind === "jib" && part === "grab" && parts.has("jib-grab"))
                continue;
              parts.add(part);
            }
          }
          room = {
            node,
            pools: new Map([...parts].map((p) => [p, pool(p, id, node)])),
            still: "",
          };
          drawn.set(id, room);
          changed = true;
        }
        if (!view.rooms.visible.has(id)) continue;
        const here = own.map(
            (crane) =>
              shown.find(({ craneId }) => craneId === crane.id) ?? {
                craneId: crane.id,
                phase: "off" as const,
                pose: craneAtRest(crane, craneRest(crane)),
              },
          ),
          standing = crates.filter((crate) => crate.room === id);
        const still = here.every(
          ({ phase, pose }) =>
            !pose.moving && (phase === "off" || phase === "on"),
        )
          ? JSON.stringify([here, standing])
          : "";
        if (still && still === room.still) continue;
        room.still = still;
        for (const p of room.pools.values()) p.list.length = 0;
        own.forEach((crane, i) => draw(room, crane, here[i]!));
        const to = own[0] && frame(own[0]);
        for (const { at, z } of standing) put(room, "crate", to!(...at, z));
        for (const p of room.pools.values()) {
          const count = p.list.length / 16;
          p.mesh.setEnabled(count > 0);
          if (count) {
            p.mesh.thinInstanceSetBuffer(
              "matrix",
              new Float32Array(p.list),
              16,
              false,
            );
            p.mesh.thinInstanceRefreshBoundingInfo(true);
          }
          if (count !== p.count) changed = true;
          p.count = count;
        }
      }
      return changed || coverChanged;
    },
    dispose() {
      for (const { pools } of drawn.values())
        for (const { mesh } of pools.values()) mesh.dispose();
      covers?.forEach(({ mesh }) => mesh.dispose());
      drawn.clear();
      for (const material of Object.values(light)) material.dispose();
    },
  };
}
type Geometry = ReturnType<typeof createStationGeometry>;
/** Crates of the station are amber, as in its stores. */
const amber = (geometry: Geometry): Geometry => ({
  ...geometry,
  mesh: (part) =>
    geometry.mesh({
      ...part,
      palette:
        part.palette ??
        (part.slot.startsWith("emit")
          ? undefined
          : stationFurnishRow("cargo:amber")),
    }),
  at: (...to) => {
    const sink = geometry.at(...to);
    return {
      ...sink,
      mesh: (part) =>
        sink.mesh({
          ...part,
          palette:
            part.palette ??
            (part.slot.startsWith("emit")
              ? undefined
              : stationFurnishRow("cargo:amber")),
        }),
    };
  },
});
