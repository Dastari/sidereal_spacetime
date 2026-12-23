/**
 * What ships see of a station's docks (issue #490): rows of lamps to the large cargo bays, status lamps
 * in the frame of every berth, gates, hold rings, berth numbers, collars, clamps, force curtains, and the guns. Everything is
 * placed from the station plan. Rules for signals and brightness: `@sidereal/sim/station-lanes`.
 */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  berthOpensToSpace,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { STATION_ARM_TOP_M } from "@sidereal/content/station-services";
import {
  STATION_DOCKING,
  berthFrame,
  collarExtension,
  shipBerths,
  worldToStation,
  type BerthTraffic,
  type StationPose,
} from "@sidereal/sim/station-docking";
import {
  LANE_COLORS,
  berthHalfM,
  berthLamps,
  berthRoute,
  holdRings,
  lampLevel,
  lampSignal,
  laneGates,
  laneLamps,
  laneSignals,
  lineLength,
  litBerths,
  litLanes,
  pointAlong,
  type LaneLamp,
  type LaneSignal,
  type LaneViewer,
} from "@sidereal/sim/station-lanes";
import { stationChamber, stationHatches } from "@sidereal/sim/station-airlock";
import type { BerthPassages } from "@sidereal/sim/station-berth-floor";
import { stationToWing } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import type { StationMounts } from "../ship-activation";
import type { StationField } from "../ship-shield-wave";
import { stationGunOrigins } from "../station-gun-origins";
import { stationShieldFields } from "../station-shield-field";
import { createStationCargo, type StationCargoRow } from "./cargo";
import { GlowShape, createGlowMesh, type GlowQuad } from "./glow";
import { createStationGuns } from "./guns";
import { createHatch, outerDoor, type HatchNow } from "./hatch";
import { CODE_FONT_PX, CODE_ROW_PX, stationRoofCodes } from "./roof-codes";
import { solidBuilder, solidMaterial } from "./solids";

export type { StationCargoRow } from "./cargo";
export interface DockedShipState {
  berthId: string;
  phase: string;
  collarM: number;
  shiftM: number;
}
export interface StationDockingState {
  /** Changes with every change of anything below but the pose. */
  revision: string;
  stationId: string;
  plan: StationPlan;
  pose: StationPose;
  traffic: BerthTraffic;
  viewer?: LaneViewer;
  ships: readonly DockedShipState[];
  /** Hatches that people use as airlocks now. */
  hatches?: readonly HatchNow[];
  /** Crates in the cargo bays, and the server's clock (s). */
  cargo?: { rows: readonly StationCargoRow[]; serverSeconds: number };
  /** The viewer walks on the station or in a ship: roofs and roof signs are away. */
  inside: boolean;
  /** Whose colours its guns wear. */
  factionId?: string;
  /** False when the viewer knows that no gun of the station can shoot. */
  gunsPowered?: boolean;
  /** For the walker on the station; the same object while nothing changes. */
  berths?: BerthPassages;
}

/** What there is to see of the docks: all from space; from the rooms of the
 * station only collars and the fields in its mouths; or nothing. */
export type DockSight = "all" | "docked" | "none";

/** A hangar opens its roof to the pilot who has it, from here on (m). */
const ROOF_OPENS_M = 90;
const CLOSED: ReadonlySet<string> = new Set();
/** The hangar whose roof is taken off, so that the pilot sees the way in and their own ship inside. */
export function openHangar(
  { plan, pose, viewer }: StationDockingState,
  ship: { x: number; y: number },
): ReadonlySet<string> {
  const berth = plan.berths.find(({ id }) => id === viewer?.berthId);
  if (berth?.kind !== "bay" || viewer?.phase === "hold") return CLOSED;
  const [x, y] = worldToStation(pose, [ship.x, ship.y]);
  return Math.hypot(x - berth.at[0], y - berth.at[1]) < ROOF_OPENS_M
    ? new Set([berth.room])
    : CLOSED;
}

/** Farther away the lights are smaller than a pixel (m). */
const VISIBLE_M = 3000;
const linear = (hex: string) => {
  const { r, g, b } = Color3.FromHexString(hex).toLinearSpace();
  return [r, g, b] as const;
};
const SIGNAL = {
  inbound: linear(LANE_COLORS.inbound),
  hold: linear(LANE_COLORS.hold),
  closed: linear(LANE_COLORS.closed),
  outbound: linear(LANE_COLORS.outbound),
};
const CURTAIN = linear("#4ab4ff"),
  PYLON = linear("#46d8ff");

type Light = {
  quad: number;
  idle: readonly number[];
  gain: number;
  signal: LaneSignal;
  run: number;
} & (
  | { kind: "lamp"; lamp: LaneLamp; oneWay: boolean }
  | { kind: "gate" | "ring"; laneId: string }
  | { kind: "berth"; berthId: string }
  | { kind: "hatch"; berthId: string; inside: boolean; eva: boolean }
  | { kind: "steady"; mouth?: true }
);

/** Every light of a plan as quads, with what each belongs to. */
export function stationLights(plan: StationPlan) {
  const quads: GlowQuad[] = [],
    lights: Light[] = [];
  const colorOf = (laneId: string) =>
    linear(
      plan.districts.find(
        ({ id }) => id === plan.lanes.find((l) => l.id === laneId)?.district,
      )?.color ?? "#9fb4d0",
    );
  type Of<T> = T extends unknown
    ? Omit<T, "quad" | "idle" | "gain" | "signal" | "run">
    : never;
  const add = (
    quad: GlowQuad,
    idle: readonly number[],
    gain: number,
    of: Of<Light>,
  ) => {
    lights.push({
      quad: quads.length,
      idle,
      gain,
      signal: "idle",
      run: 0,
      ...of,
    } as Light);
    quads.push(quad);
  };
  const flat = (
    shape: GlowShape,
    at: StationPoint,
    half: number,
    up = 0.6,
    dir: StationPoint = [0, 1],
    length = half,
  ): GlowQuad => ({
    shape,
    at: [at[0], at[1], up],
    right: [dir[1] * half, -dir[0] * half, 0],
    up: [dir[0] * length, dir[1] * length, 0],
  });
  const oneWay = (id: string) => !!plan.lanes.find((l) => l.id === id)?.oneWay;
  for (const lamp of laneLamps(plan))
    add(
      flat(GlowShape.Lamp, lamp.at, lamp.big ? 4.4 : 2.8, 0.9),
      colorOf(lamp.laneId),
      1,
      { kind: "lamp", lamp, oneWay: oneWay(lamp.laneId) },
    );
  // Chevrons say which way a lane runs. On a lane for both ways they point in.
  for (const lane of litLanes(plan)) {
    const total = lineLength(lane.points),
      count = Math.max(1, Math.round((total - 40) / 48));
    for (let i = 0; i < count; i++) {
      const s = 46 + ((total - 60) * i) / count,
        { at, dir } = pointAlong(lane.points, s);
      add(flat(GlowShape.Chevron, at, 4.2, 0.2, dir), colorOf(lane.id), 0.55, {
        kind: "lamp",
        lamp: { at, s, big: true, laneId: lane.id, berthId: "" },
        oneWay: lane.oneWay,
      });
    }
  }
  // One chevron on the way from the lane into each berth.
  for (const { id } of litBerths(plan)) {
    const route = berthRoute(plan, id);
    if (!route) continue;
    const total = lineLength(route.spur),
      s = Math.min(total - 6, route.lane.width / 2 + 7);
    if (s < 4) continue;
    const { at, dir } = pointAlong(route.spur, s);
    add(
      flat(GlowShape.Chevron, at, 3, 0.2, dir),
      colorOf(route.lane.id),
      0.55,
      {
        kind: "lamp",
        lamp: { at, s, big: true, laneId: route.lane.id, berthId: id },
        oneWay: route.lane.oneWay,
      },
    );
  }
  for (const { at, up, laneId, berthId } of berthLamps(plan))
    add(flat(GlowShape.Lamp, at, 3.2, up + 0.2), colorOf(laneId), 1, {
      kind: "berth",
      berthId,
    });
  for (const gate of laneGates(plan)) {
    const across: StationPoint = [-gate.dir[1], gate.dir[0]];
    for (const side of [-1, 1])
      add(
        flat(
          GlowShape.Lamp,
          [
            gate.at[0] + across[0] * gate.halfM * side,
            gate.at[1] + across[1] * gate.halfM * side,
          ],
          8,
          GATE_POST_M + 0.4,
        ),
        colorOf(gate.laneId),
        1.2,
        { kind: "gate", laneId: gate.laneId },
      );
  }
  for (const ring of holdRings(plan))
    add(flat(GlowShape.Ring, ring.at, 17, 0.3), colorOf(ring.lane ?? ""), 0.8, {
      kind: "ring",
      laneId: ring.lane ?? "",
    });
  for (const berth of shipBerths(plan)) {
    // The mouth of a cargo bay has the field of the station's own pieces.
    if (berth.kind !== "bay") continue;
    const f = berthFrame(plan, berth),
      half = berthHalfM(plan, berth);
    const steady = { kind: "steady", mouth: true } as const;
    add(
      {
        shape: GlowShape.Curtain,
        at: [f.at[0], f.at[1], plan.clearHeightM / 2],
        right: [f.along[0] * half, f.along[1] * half, 0],
        up: [0, 0, plan.clearHeightM / 2],
        span: [half * 1.4, plan.clearHeightM * 0.7],
      },
      CURTAIN,
      0.8,
      steady,
    );
    // Seen from above the curtain is a line on the sill.
    add(
      flat(GlowShape.Bar, f.at, 1.4, 0.25, f.along, half),
      CURTAIN,
      0.9,
      steady,
    );
  }
  // Hatches for people: white lamps beside the outer door of a suit lock, seen from far away, and
  // in every chamber two bars of light that say whether there is air.
  for (const hatch of stationHatches(plan)) {
    const f = berthFrame(plan, hatch),
      eva = hatch.kind === "eva",
      { halfM, tubeHalfM, porchM, endM } = stationChamber(hatch.kind),
      at = (side: number, out: number): StationPoint => [
        f.at[0] + f.along[0] * side + f.out[0] * out,
        f.at[1] + f.along[1] * side + f.out[1] * out,
      ];
    const hatchLight = (inside: boolean) =>
      ({ kind: "hatch", berthId: hatch.id, inside, eva }) as const;
    for (const side of [-1, 1]) {
      if (eva)
        add(
          flat(GlowShape.Lamp, at(side * (halfM + 0.2), endM + 0.2), 1, 2.75),
          SIGNAL.outbound,
          1,
          hatchLight(false),
        );
      add(
        flat(
          GlowShape.Bar,
          at(side * (halfM - 0.25), porchM / 2),
          0.35,
          1.9,
          f.out,
          porchM / 2 - 0.4,
        ),
        SIGNAL.outbound,
        0.7,
        hatchLight(true),
      );
    }
    add(
      flat(
        GlowShape.Bar,
        at(0, endM - 0.3),
        0.3,
        0.12,
        f.along,
        tubeHalfM - 0.2,
      ),
      SIGNAL.outbound,
      0.7,
      hatchLight(true),
    );
  }
  for (const item of plan.outside ?? [])
    if (item.kind === "shield-pylon")
      add(flat(GlowShape.Lamp, item.at, 7, PYLON_GLOW_M), PYLON, PYLON_LEVEL, {
        kind: "steady",
      });
  return { quads, lights };
}
const GATE_POST_M = 7,
  /** The light of a shield pylon: its height, and how bright it is. The pylon
   * itself belongs to the outside of the station. */
  PYLON_GLOW_M = 4.75,
  PYLON_LEVEL = 0.9;

/** Height of the roof over a point, above the dock deck. */
export function roofHeight(plan: StationPlan, at: StationPoint) {
  const dock = plan.rooms.find(({ id }) => id === plan.berths[0]?.room)!.deck;
  let top = 0;
  for (const wing of plan.wings) {
    const [x, y] = stationToWing(wing, at);
    for (const { wing: id, rect, deck, storeys } of plan.rooms)
      if (
        id === wing.id &&
        x >= rect[0] &&
        x <= rect[2] &&
        y >= rect[1] &&
        y <= rect[3]
      )
        top = Math.max(top, (deck - dock + (storeys ?? 1)) * plan.deckPitchM);
  }
  return top;
}

const STEEL = "#8d99ad",
  DARK = "#2b3547",
  PALE = "#dfe6f0",
  YELLOW = "#ffcb2e";

function placeSolids(plan: StationPlan, scene: Scene, root: TransformNode) {
  const material = solidMaterial(scene);
  const s = solidBuilder();
  for (const { at, up, berthId } of berthLamps(plan))
    if (plan.berths.find(({ id }) => id === berthId)!.kind === "cargo")
      s.drum([at[0], at[1], up - 0.2], 0.55, 0.3, DARK, 8, 0.45);
    else s.box([at[0], at[1], -1], [1.2, 1.2, up + 1], DARK);
  for (const { at, big } of laneLamps(plan))
    s.drum([at[0], at[1], 0], big ? 0.9 : 0.6, 0.7, DARK, 6, big ? 0.7 : 0.45);
  for (const { at, dir, halfM } of laneGates(plan)) {
    const across: StationPoint = [-dir[1], dir[0]];
    for (const side of [-1, 1])
      s.box(
        [
          at[0] + across[0] * halfM * side,
          at[1] + across[1] * halfM * side,
          -3,
        ],
        [5, 5, GATE_POST_M + 3],
        DARK,
        dir,
        0.15,
      );
    // High above the ships that fly through.
    s.box([at[0], at[1], GATE_POST_M - 1], [0.9, halfM * 2, 0.7], PALE, dir);
  }
  for (const item of plan.outside ?? []) {
    const [x, y] = item.at;
    if (item.kind === "turret") {
      // On the roof a gun stands on its own mounts.
      const { mount } = item;
      if (!mount) continue;
      const dx = mount[0] - x,
        dy = mount[1] - y,
        l = Math.hypot(dx, dy) || 1,
        aim = ((item.rotationDeg ?? 0) * Math.PI) / 180,
        dir: StationPoint = [Math.cos(aim), Math.sin(aim)];
      s.box([(x + mount[0]) / 2, (y + mount[1]) / 2, -1], [l, 2.6, 2], STEEL, [
        dx / l,
        dy / l,
      ]);
      // The platform; its guns are in guns.ts.
      s.drum([x, y, -2], 5.4, STATION_ARM_TOP_M + 1.2, DARK, 8);
      s.drum([x, y, STATION_ARM_TOP_M - 0.8], 5.6, 0.8, PALE, 8, 5.4);
      s.drum([x, y, STATION_ARM_TOP_M - 0.1], 4.9, 0.1, STEEL, 8);
      s.box(
        [x + dir[0] * 4.2, y + dir[1] * 4.2, STATION_ARM_TOP_M],
        [0.5, 2.6, 0.06],
        YELLOW,
        dir,
      );
    }
  }
  const mesh = s.build("station-dock-solids", scene, material);
  mesh.parent = root;
  return { mesh, material };
}

const { porchDepthM, porchHalfM, tubeHalfM, collarMinM } = STATION_DOCKING;
const TUBE_WALL_M = 2.3;

/** One collar at its wall: a fixed porch, a sleeve that comes out, and two clamp arms. */
function createCollar(
  scene: Scene,
  root: TransformNode,
  material: ReturnType<typeof solidMaterial>,
  frame: ReturnType<typeof berthFrame>,
  berthId: string,
) {
  // Local frame: x along the wall, y away from it.
  const node = new TransformNode(`collar-${berthId}`, scene);
  node.parent = root;
  node.position.set(frame.at[0], 0, -frame.at[1]);
  node.rotation.y = Math.atan2(frame.along[1], frame.along[0]);
  let meshes: { base: Mesh; sleeve: Mesh; arms: Mesh; roofs: Mesh[] };
  let key = "shut",
    length: number = collarMinM;
  const span = () => (length - porchDepthM) / 2;
  /** `shut`: the outer door of the empty hatch is part of the porch. */
  function build(collarM: number, shift: number, shut: boolean) {
    length = collarM;
    const lo = Math.min(0, shift) - porchHalfM,
      hi = Math.max(0, shift) + porchHalfM,
      w = tubeHalfM + 0.2,
      seg = span(),
      made = (name: string, s: ReturnType<typeof solidBuilder>) => {
        const mesh = s.build(`collar-${berthId}-${name}`, scene, material);
        mesh.parent = node;
        return mesh;
      };
    const base = solidBuilder();
    base.box(
      [(lo + hi) / 2, porchDepthM / 2, -0.4],
      [hi - lo + 0.5, porchDepthM, 0.36],
      STEEL,
    );
    for (const x of [lo, hi])
      base.box([x, porchDepthM / 2, 0], [0.3, porchDepthM, TUBE_WALL_M], STEEL);
    for (const [a, b] of [
      [lo, shift - w],
      [shift + w, hi],
    ] as const)
      if (b > a)
        base.box(
          [(a + b) / 2, porchDepthM, 0],
          [b - a, 0.3, TUBE_WALL_M],
          STEEL,
        );
    const tube = (
      s: ReturnType<typeof solidBuilder>,
      from: number,
      half: number,
      floor: number,
    ) => {
      s.box([shift, from + seg / 2, floor - 0.3], [half * 2, seg, 0.28], DARK);
      for (const side of [-1, 1])
        s.box(
          [shift + side * half, from + seg / 2, 0],
          [0.18, seg, TUBE_WALL_M],
          STEEL,
        );
      for (const [y, hex] of [
        [from + 0.12, YELLOW],
        [from + seg - 0.12, YELLOW],
      ] as const)
        for (const side of [-1, 1])
          s.box(
            [shift + side * (half + 0.12), y, -0.1],
            [0.2, 0.3, TUBE_WALL_M + 0.2],
            hex,
          );
    };
    tube(base, porchDepthM, w + 0.2, 0);
    if (shut) outerDoor(base, 0, porchDepthM + seg - 0.02, tubeHalfM + 0.1);
    const sleeve = solidBuilder();
    tube(sleeve, porchDepthM, w, 0.02);
    const arms = solidBuilder();
    for (const side of [-1, 1]) {
      const x = shift + side * (w + 1.5);
      arms.box([x, collarM / 2 - 0.4, 0.3], [0.7, collarM - 0.8, 0.7], STEEL);
      arms.box([x, collarM - 0.7, 0], [1.5, 0.6, 1.3], YELLOW);
    }
    const lid = solidBuilder();
    lid.box(
      [(lo + hi) / 2, porchDepthM / 2, TUBE_WALL_M],
      [hi - lo + 0.5, porchDepthM + 0.3, 0.3],
      PALE,
    );
    lid.box(
      [shift, porchDepthM + seg / 2, TUBE_WALL_M],
      [w * 2 + 0.7, seg, 0.25],
      YELLOW,
    );
    const sleeveLid = solidBuilder();
    sleeveLid.box(
      [shift, porchDepthM + seg / 2, TUBE_WALL_M - 0.05],
      [w * 2 + 0.3, seg, 0.22],
      YELLOW,
    );
    const roofs = [made("lid", lid), made("sleeve-lid", sleeveLid)];
    meshes = {
      base: made("base", base),
      sleeve: made("sleeve", sleeve),
      arms: made("arms", arms),
      roofs,
    };
    roofs[1]!.parent = meshes.sleeve;
  }
  const drop = () => {
    for (const mesh of [
      ...meshes.roofs,
      meshes.sleeve,
      meshes.arms,
      meshes.base,
    ])
      mesh.dispose();
  };
  build(length, 0, true);
  return {
    /** `reach`: clamp arms, `out`: sleeve, both 0 to 1. */
    set(
      ship: DockedShipState | undefined,
      reach: number,
      out: number,
      roofs: boolean,
      /** People use it as an airlock: its outer door moves by itself. */
      used = false,
    ): boolean {
      let changed = false;
      const next = ship
        ? `${ship.collarM}:${ship.shiftM}`
        : used
          ? "used"
          : "shut";
      if (next !== key) {
        key = next;
        drop();
        build(ship?.collarM ?? collarMinM, ship?.shiftM ?? 0, next === "shut");
        changed = true;
      }
      // Local y points to render -z.
      meshes.sleeve.position.z = -out * span();
      meshes.arms.scaling.z = Math.max(0.05, reach);
      // An idle collar is only its porch, so that a quiet dock costs little.
      const draws = [
        [meshes.sleeve, out > 0],
        [meshes.arms, reach > 0],
        [meshes.roofs[0]!, roofs],
        [meshes.roofs[1]!, roofs && out > 0],
      ] as const;
      for (const [mesh, on] of draws)
        if (mesh.isEnabled(false) !== on) {
          mesh.setEnabled(on);
          changed = true;
        }
      return changed;
    },
    dispose() {
      drop();
      node.dispose();
    },
  };
}

/** Berth numbers over the collars, gate signs and HOLD marks: one texture, one draw. */
function createNumbers(plan: StationPlan, scene: Scene, root: TransformNode) {
  if (typeof document === "undefined") return;
  type Mark = { text: string; at: StationPoint; up: number; height: number };
  const colors: string[] = [];
  const marks: Mark[] = [];
  const add = (mark: Mark, color: string) => {
    marks.push(mark);
    colors.push(color);
  };
  const district = (laneId?: string) =>
    plan.districts.find(
      ({ id }) => id === plan.lanes.find((l) => l.id === laneId)?.district,
    );
  for (const { berth, text, at, height } of stationRoofCodes(plan))
    add(
      { text, at, up: roofHeight(plan, at) + 0.6, height },
      berth.kind === "eva" ? "#ffffff" : (district(berth.lane)?.color ?? PALE),
    );
  for (const gate of laneGates(plan)) {
    const side = gate.halfM + 9;
    // Above the gate as the sheet has it: north of a lane that runs east or west.
    const north: StationPoint =
      gate.dir[0] >= 0
        ? [-gate.dir[1], gate.dir[0]]
        : [gate.dir[1], -gate.dir[0]];
    add(
      {
        text: `GATE ${gate.letter}`,
        at: [gate.at[0] + north[0] * side, gate.at[1] + north[1] * side],
        up: 1,
        height: 8,
      },
      district(gate.laneId)?.color ?? PALE,
    );
  }
  for (const ring of holdRings(plan))
    add(
      { text: "HOLD", at: ring.at, up: 0.3, height: 6.5 },
      district(ring.lane)?.color ?? PALE,
    );
  const row = CODE_ROW_PX,
    width = 512,
    cols = 2,
    rows = Math.ceil(marks.length / cols);
  const texture = new DynamicTexture(
    "station-berth-numbers",
    { width: width * cols, height: row * rows },
    scene,
    true,
  );
  const ctx = texture.getContext() as CanvasRenderingContext2D;
  const quads: Record<"positions" | "normals" | "uvs" | "indices", number[]> = {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
  };
  const paint = () => {
    ctx.clearRect(0, 0, width * cols, row * rows);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${CODE_FONT_PX}px Rajdhani, "Barlow Condensed", sans-serif`;
    marks.forEach(({ text }, i) => {
      ctx.fillStyle = colors[i]!;
      ctx.fillText(
        text,
        width * ((i % cols) + 0.5),
        row * (Math.floor(i / cols) + 0.54),
      );
    });
    texture.update();
  };
  marks.forEach(({ at, up, height }, i) => {
    const h = height / 2,
      w = (h * width) / row,
      n = quads.positions.length / 3;
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      quads.positions.push(at[0] + u * w, up, -(at[1] + v * h));
      quads.normals.push(0, 1, 0);
      quads.uvs.push(
        ((i % cols) + (u + 1) / 2) / cols,
        1 - (Math.floor(i / cols) + (1 - v) / 2) / rows,
      );
    }
    quads.indices.push(n, n + 2, n + 1, n, n + 3, n + 2);
  });
  const mesh = setMeshRole(new Mesh("station-berth-numbers", scene), "effect");
  const data = new VertexData();
  Object.assign(data, quads);
  data.applyToMesh(mesh);
  const material = new StandardMaterial("station-berth-numbers", scene);
  material.emissiveTexture = texture;
  material.opacityTexture = texture;
  material.disableLighting = true;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.parent = root;
  paint();
  // The game's own typeface may still be loading.
  void document.fonts?.load("700 118px Rajdhani").then(
    () => !mesh.isDisposed() && paint(),
    () => {},
  );
  return {
    mesh,
    dispose() {
      texture.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}

/** Dimmer while the air goes or comes; slow waves unless motion is reduced. */
const hatchLevel = (
  phase: string | undefined,
  seconds: number,
  reduced: boolean,
) =>
  phase === "venting" || phase === "filling"
    ? reduced
      ? 0.7
      : 0.7 + 0.3 * Math.sin(seconds * 5)
    : 1;

function createStation(
  scene: Scene,
  { plan, factionId }: Pick<StationDockingState, "plan" | "factionId">,
) {
  const root = new TransformNode("station-docking", scene);
  // Crates also stand inside, in the cargo hall; the rest is outside.
  const outside = new TransformNode("station-dock-outside", scene);
  outside.parent = root;
  const { quads, lights } = stationLights(plan);
  const glow = createGlowMesh(scene, outside, quads);
  const solids = placeSolids(plan, scene, outside);
  const numbers = createNumbers(plan, scene, outside);
  const cargo = createStationCargo(scene, root);
  const guns = createStationGuns(scene, root, plan, factionId);
  const collars = new Map(
    shipBerths(plan)
      .filter(({ kind }) => !berthOpensToSpace(kind))
      .map((berth) => [
        berth.id,
        createCollar(
          scene,
          outside,
          solids.material,
          berthFrame(plan, berth),
          berth.id,
        ),
      ]),
  );
  const hatches = new Map(
    stationHatches(plan).map((hatch) => [
      hatch.id,
      createHatch(
        scene,
        outside,
        solids.material,
        berthFrame(plan, hatch),
        hatch,
      ),
    ]),
  );
  let clock: number | undefined;
  // The clock of each berth's phase starts when this client first sees it. A phase that was already
  // there when the station came into view counts as finished.
  const seen = new Map<string, { phase: string; since: number }>();
  let revision: string | undefined;
  function signal(state: StationDockingState) {
    const signals = laneSignals(plan, state.traffic, state.viewer);
    for (const light of lights) {
      if (light.kind === "lamp")
        Object.assign(light, lampSignal(light.lamp, signals, light.oneWay));
      else if (light.kind === "berth")
        light.signal = signals.berths.get(light.berthId) ?? "idle";
      else if (light.kind !== "steady" && light.kind !== "hatch") {
        const lane = signals.lanes.get(light.laneId)?.signal ?? "idle";
        light.signal =
          light.kind === "ring" ? (lane === "hold" ? "hold" : "idle") : lane;
      }
    }
  }
  return {
    root,
    plan,
    factionId,
    guns,
    /** True when draws were added or removed. */
    update(
      state: StationDockingState,
      seconds: number,
      reduced: boolean,
      sight: DockSight,
    ) {
      let changed = false;
      for (const [node, on] of [
        [outside, sight !== "none"],
        [solids.mesh, sight === "all"],
      ] as const)
        if (node.isEnabled(false) !== on) {
          node.setEnabled(on);
          changed = true;
        }
      if (state.revision !== revision) {
        const first = revision === undefined;
        revision = state.revision;
        signal(state);
        const now = new Map(state.ships.map((ship) => [ship.berthId, ship]));
        for (const id of [...seen.keys()]) if (!now.has(id)) seen.delete(id);
        for (const { berthId, phase } of state.ships)
          if (seen.get(berthId)?.phase !== phase)
            seen.set(berthId, { phase, since: first ? -Infinity : seconds });
        if (numbers && numbers.mesh.isEnabled(false) === state.inside) {
          numbers.mesh.setEnabled(!state.inside);
          changed = true;
        }
      }
      const phases = new Map(
          state.hatches?.map(({ berthId, phase }) => [berthId, phase]),
        ),
        dt = clock === undefined ? Infinity : Math.max(0, seconds - clock);
      clock = seconds;
      for (const light of lights) {
        if (light.kind === "hatch") {
          const phase = phases.get(light.berthId);
          glow.set(
            light.quad,
            phase === "space"
              ? SIGNAL.closed
              : phase && phase !== "open"
                ? SIGNAL.hold
                : SIGNAL.outbound,
            (light.inside ? !!phase : sight === "all")
              ? light.gain * hatchLevel(phase, seconds, reduced)
              : 0,
          );
          continue;
        }
        const color =
          light.signal === "idle" ? light.idle : SIGNAL[light.signal];
        // Gates and berths show one steady signal: green, amber, red or white.
        const level =
          light.kind === "steady" ||
          (light.kind === "gate" && light.signal !== "hold") ||
          (light.kind === "berth" && light.signal !== "idle")
            ? 1
            : lampLevel(light.signal, light.run, seconds, reduced);
        const seen =
          sight === "all" || (light.kind === "steady" && !!light.mouth);
        glow.set(light.quad, color, seen ? level * light.gain : 0);
      }
      glow.flush();
      const gunsSeen =
        sight !== "all" ? "none" : state.inside ? "struts" : "all";
      if (guns.update(seconds, reduced, state.gunsPowered, gunsSeen))
        changed = true;
      if (
        cargo.update(
          plan,
          state.cargo?.rows ?? [],
          state.cargo?.serverSeconds ?? 0,
        )
      )
        changed = true;
      for (const [berthId, collar] of collars) {
        const ship = state.ships.find((s) => s.berthId === berthId),
          t = ship ? seconds - (seen.get(berthId)?.since ?? 0) : 0;
        const reach = !ship
          ? 0
          : ship.phase === "clamping"
            ? Math.min(1, t / 3)
            : ship.phase === "docked"
              ? 1
              : ship.phase === "releasing"
                ? Math.max(0, 1 - Math.max(0, t - 1.5))
                : 0;
        if (
          collar.set(
            ship,
            reach,
            ship ? collarExtension(ship.phase, t) : 0,
            !state.inside && !phases.has(berthId),
            phases.has(berthId),
          )
        )
          changed = true;
      }
      for (const [berthId, hatch] of hatches) {
        const ship = state.ships.some((held) => held.berthId === berthId);
        if (
          hatch.set(ship ? undefined : phases.get(berthId), sight === "all", dt)
        )
          changed = true;
      }
      return changed;
    },
    levels: () =>
      lights.map(({ quad, signal, kind }) => ({
        kind,
        signal,
        level: glow.level(quad),
      })),
    dispose() {
      for (const collar of collars.values()) collar.dispose();
      for (const hatch of hatches.values()) hatch.dispose();
      numbers?.dispose();
      cargo.dispose();
      guns.dispose();
      glow.dispose();
      solids.mesh.dispose();
      solids.material.dispose();
      outside.dispose();
      root.dispose();
    },
  };
}

/** Keeps the docks of the station near the viewer in the space scene. */
export function createStationDockingView(scene: Scene) {
  let station: ReturnType<typeof createStation> | undefined,
    stationId = "",
    clock = 0;
  return {
    /** `origin` is the world point at the scene's origin. True when draws were added or removed. */
    update(
      state: StationDockingState | undefined,
      origin: { x: number; y: number },
      seconds: number,
      reducedMotion = false,
      sight: DockSight = "all",
    ): boolean {
      const near =
        state &&
        Math.hypot(state.pose.x - origin.x, state.pose.y - origin.y) <
          VISIBLE_M;
      let changed = false;
      if (
        station &&
        (!near ||
          station.plan !== state.plan ||
          station.factionId !== state.factionId)
      ) {
        station.dispose();
        station = undefined;
        changed = true;
      }
      if (!near) return changed;
      stationId = state.stationId;
      clock = seconds;
      if (!station) {
        station = createStation(scene, state);
        changed = true;
      }
      station.root.position.set(
        state.pose.x - origin.x,
        0,
        origin.y - state.pose.y,
      );
      station.root.rotation.y = state.pose.heading;
      return station.update(state, seconds, reducedMotion, sight) || changed;
    },
    levels: () => station?.levels() ?? [],
    /** For shield impacts: `station:<id>/<wing>`, while the station is drawn. */
    field(id: string): StationField | undefined {
      if (!station || !id.startsWith(`station:${stationId}/`)) return;
      const field = stationShieldFields(station.plan).get(
        id.slice(id.indexOf("/") + 1),
      );
      return field && { root: station.root, field };
    },
    /** For shots of `station:<id>`, while the station is drawn. */
    mounts(id: string): StationMounts | undefined {
      if (!station || id !== `station:${stationId}`) return;
      const { root, plan, guns } = station;
      return {
        root,
        mounts: stationGunOrigins(plan),
        activeMounts: (active, headings) => guns.aim(active, headings, clock),
      };
    },
    dispose() {
      station?.dispose();
      station = undefined;
    },
  };
}
export type StationDockingView = ReturnType<typeof createStationDockingView>;
