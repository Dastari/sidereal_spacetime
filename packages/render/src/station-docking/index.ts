/**
 * What ships see of a station's docks (issue #490): rows of lamps to the large cargo bays, status lamps
 * in the frame of every berth, gates, hold rings, berth numbers, collars, clamps, force curtains, and the guns. Everything is
 * placed from the station plan. Rules for signals and brightness: `@sidereal/sim/station-lanes`.
 */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import {
  berthOpensToSpace,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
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
import {
  enginesInMouth,
  stationChannel,
  type ShipOverChannel,
} from "@sidereal/sim/station-channel";
import { stationToWing } from "@sidereal/sim/station-structure";
import { buildShadersAhead, framePassed } from "../mesh-readiness";
import { setMeshRole } from "../mesh-roles";
import type { StationMounts } from "../ship-activation";
import type { StationField } from "../ship-shield-wave";
import { stationThingId } from "@sidereal/content/station-things";
import { stationGunOrigins } from "../station-gun-origins";
import { stationShieldFields } from "../station-shield-field";
import { padMotion } from "@sidereal/sim/station-pad";
import { stationStructure } from "@sidereal/sim/station-structure";
import type { StationInside } from "../station/surround";
import type { StationKit } from "../station-kit/kit-file";
import { stationKitOrNone } from "../station-kit/game-kit";
import {
  berthNode,
  clampHand,
  createBerthKit,
  createCollar,
} from "./berth-kit";
import { createChannel } from "./channel";
import { createStationCargo, type StationCargoRow } from "./cargo";
import { bayLeft, createPad, type PadNow } from "./pad";
import { GlowShape, createGlowMesh, type GlowQuad } from "./glow";
import { createStationGuns } from "./guns";
import { createHatch, type HatchNow } from "./hatch";
import {
  CODE_FONT_PX,
  CODE_ROW_PX,
  stationBerthSigns,
  stationRoofCodes,
} from "./roof-codes";
import { solidBuilder, solidMaterial } from "./solids";

export type { PadNow } from "./pad";
/** A ship on a landing pad, on its way down or up, or below. */
export interface LandedShip {
  shipId: string;
  berthId: string;
  /** How far it hangs under the plane that ships fly in (m). */
  dropM: number;
  /** 0 in, 1 out. */
  struts: number;
  stairs: number;
  /** The door with the stairs. */
  entryId: string;
  /** The viewer is aboard: the station rises round the ship. */
  aboard: boolean;
  /** Height of its stairs over the floor at a point of the station, while they are down (m). */
  stairM?: (at: readonly [number, number]) => number;
}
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
  /** Whose colours the berths and the guns wear. */
  factionId?: string;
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
  /** Ships whose lower hull is in the channel of a bay or comes near to one: its covers make way. */
  deep?: readonly ShipOverChannel[];
  /** False when the viewer knows that no gun of the station can shoot. */
  gunsPowered?: boolean;
  /** Is the floor of this room drawn now? The covers of a berth show only then. */
  floorSeen?: (room: string) => boolean;
  pads?: readonly PadNow[];
  landed?: readonly LandedShip[];
  /** For the walker on the station; the same object while nothing changes. */
  berths?: BerthPassages;
}

/** What there is to see of the docks: all from space; from the rooms of the
 * station only collars and the field in the mouth of a hangar that is drawn; or nothing. */
export type DockSight = "all" | "docked" | "none";

/** A hangar opens its roof to the pilot who has it, from here on (m), */
const ROOF_OPENS_M = 90,
  /** and to everybody this near to it while another ship flies in or out. */
  ROOF_SEEN_M = 250;
/** The hangars whose roofs are taken off, with the beam over the mouth: guns and dishes stand higher
 * than both (#931). So the pilot sees the way in, and their own ship inside. */
export function openHangars(
  { plan, pose, viewer, deep = [], pads = [] }: StationDockingState,
  from: { x: number; y: number },
): ReadonlySet<string> {
  const [x, y] = worldToStation(pose, [from.x, from.y]),
    own = viewer?.phase === "hold" ? undefined : viewer?.berthId,
    open = new Set<string>();
  for (const { id, kind, room, at } of plan.berths) {
    if (kind !== "bay" && kind !== "pad") continue;
    const away = Math.hypot(x - at[0], y - at[1]);
    if (
      (id === own && away < ROOF_OPENS_M) ||
      (away < ROOF_SEEN_M &&
        (deep.some(({ berthId, ship }) => berthId === id && ship.ahead > 0) ||
          pads.some(
            ({ berthId, motion }) => berthId === id && motion.hatch > 0,
          )))
    )
      open.add(room);
  }
  return open;
}
/** Ships at rest under a closed roof: nobody sees them from space, and their guns would stick out. */
export function shipsUnderRoof(
  { plan, inside, deep = [] }: StationDockingState,
  open: ReadonlySet<string>,
): ReadonlySet<string> {
  const stowed = new Set<string>();
  if (inside) return stowed;
  for (const { berthId, heldId, ship } of deep) {
    const room = plan.berths.find(({ id }) => id === berthId)?.room;
    if (heldId && ship.ahead <= 0 && room && !open.has(room))
      stowed.add(heldId);
  }
  return stowed;
}

/** Without the ship in an own hangar that the viewer does not see from where they walk. */
export function withoutUnseenHangar(
  state: StationDockingState,
  visible: ReadonlySet<string>,
): StationDockingState {
  const unseen = (berthId: string) => {
    const hangar = state.plan.berths.find(({ id }) => id === berthId)?.hangar;
    return !!hangar && !visible.has(hangar);
  };
  const pads = state.pads?.filter((p) => !p.below || !unseen(p.berthId));
  return pads?.length === state.pads?.length
    ? state
    : {
        ...state,
        pads,
        landed: state.landed?.filter(
          (ship) =>
            ship.aboard ||
            pads!.some(({ berthId }) => berthId === ship.berthId),
        ),
      };
}
/** 1, or less while the bay goes out of the picture of a viewer aboard a ship on its way down. */
function leftForAboard({ landed, pads }: StationDockingState) {
  const own = landed?.find(({ aboard }) => aboard),
    pad = own && pads?.find(({ berthId }) => berthId === own.berthId);
  return pad ? bayLeft(pad.motion.hatch) : 1;
}
/** While everything above the hangar goes, the opening grows to this (m). */
const ALL_OPEN_M = 70;
const HANGARS = new WeakMap<StationPlan, Map<string, ReadonlySet<string>>>();
const NOTHING: ReadonlySet<string> = new Set();
/** What a landing pad with a ship on its way, or the hangar round the viewer's own ship, changes in
 * the picture. Undefined when nothing goes down or up here. */
export function landingPadSeen(state: StationDockingState | undefined):
  | {
      /** How far the station has risen round the viewer's ship (m). */
      liftM: number;
      /** So much more than their ship is open to them (m). */
      openM: number;
      hangar: { room: string; liftM: number; alone: boolean; dark: boolean };
      /** For somebody aboard under the closing hatch, once the bay is gone: the hangar is all there is. */
      inside?: StationInside;
    }
  | undefined {
  if (!state) return undefined;
  const { plan, landed = [], pads = [] } = state,
    own = landed.find(({ aboard }) => aboard),
    pad = pads.find(({ berthId, motion }) =>
      own ? berthId === own.berthId : motion.down > 0,
    ),
    room = plan.berths.find(({ id }) => id === pad?.berthId)?.hangar;
  if (!pad || !room || !pad.motion.down) return undefined;
  const liftM = own?.dropM ?? 0,
    alone = !!own && pad.motion.hatch === 0,
    // The black round the hangar comes while the last of the station still stands behind it.
    gone = !!own && leftForAboard(state) === 0;
  let sets = HANGARS.get(plan);
  if (!sets) HANGARS.set(plan, (sets = new Map()));
  let visible = sets.get(room);
  if (!visible) sets.set(room, (visible = new Set([room])));
  const station = gone && stationStructure(plan.id, plan.revision);
  return {
    liftM,
    openM: own ? (1 - pad.motion.hatch) * ALL_OPEN_M : 0,
    hangar: { room, liftM, alone, dark: leftForAboard(state) < 0.7 },
    inside: station ? { station, visible, open: NOTHING } : undefined,
  };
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
  | { kind: "steady"; mouth?: string }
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
      flat(GlowShape.Lamp, lamp.at, lamp.big ? 4.4 : 2.8, LANE_UP_M + 0.9),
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
      add(
        flat(GlowShape.Chevron, at, 4.2, LANE_UP_M + 0.2, dir),
        colorOf(lane.id),
        0.55,
        {
          kind: "lamp",
          lamp: { at, s, big: true, laneId: lane.id, berthId: "" },
          oneWay: lane.oneWay,
        },
      );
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
      flat(GlowShape.Chevron, at, 3, LANE_UP_M + 0.2, dir),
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
    add(
      flat(GlowShape.Ring, ring.at, 17, LANE_UP_M + 0.3),
      colorOf(ring.lane ?? ""),
      0.8,
      {
        kind: "ring",
        laneId: ring.lane ?? "",
      },
    );
  for (const berth of shipBerths(plan)) {
    // The mouth of a cargo bay has the field of the station's own pieces.
    if (berth.kind !== "bay" && berth.kind !== "pad") continue;
    const f = berthFrame(plan, berth),
      half = berthHalfM(plan, berth),
      { storeys } = plan.rooms.find(({ id }) => id === berth.room)!,
      high = (storeys - 1) * plan.deckPitchM + plan.clearHeightM;
    const steady = { kind: "steady", mouth: berth.room } as const;
    add(
      {
        shape: GlowShape.Curtain,
        at: [f.at[0], f.at[1], high / 2],
        right: [f.along[0] * half, f.along[1] * half, 0],
        up: [0, 0, high / 2],
        span: [half * 1.4, high * 0.7],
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
  /** Lamps, arrows and rings of a lane lie below the keel of a ship that flies
   * or waits over them; at the height of the deck they shone in its rooms. */
  LANE_UP_M = -3,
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

const DARK = "#2b3547",
  PALE = "#dfe6f0";

function placeSolids(plan: StationPlan, scene: Scene, root: TransformNode) {
  const material = solidMaterial(scene);
  const s = solidBuilder();
  for (const { at, up, berthId } of berthLamps(plan))
    if (plan.berths.find(({ id }) => id === berthId)!.kind === "cargo")
      s.drum([at[0], at[1], up - 0.2], 0.55, 0.3, DARK, 8, 0.45);
  for (const { at, big } of laneLamps(plan))
    s.drum(
      [at[0], at[1], LANE_UP_M],
      big ? 0.9 : 0.6,
      0.7,
      DARK,
      6,
      big ? 0.7 : 0.45,
    );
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
  const mesh = s.build("station-dock-solids", scene, material);
  mesh.parent = root;
  return { mesh, material };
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
  for (const { berth, text, at, roofAt, height } of stationBerthSigns(plan))
    add(
      { text, at, up: roofHeight(plan, roofAt) + 0.6, height },
      district(berth.lane)?.color ?? PALE,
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
      { text: "HOLD", at: ring.at, up: LANE_UP_M + 0.3, height: 6.5 },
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
  /** Collars, gates and hatches, once the kit's pieces are there. */
  let berths: ReturnType<typeof createBerths> | undefined;
  const createBerths = (pieces: StationKit) => {
    const kit = createBerthKit(scene, outside, pieces, plan, factionId);
    const collars = shipBerths(plan)
        .filter(({ kind }) => !berthOpensToSpace(kind))
        .map((berth) => ({
          berth,
          view: createCollar(
            scene,
            outside,
            kit,
            berthFrame(plan, berth),
            berth.id,
          ),
        })),
      channels = shipBerths(plan).flatMap((berth) => {
        const channel = stationChannel(plan, berth);
        return channel
          ? [
              {
                berth,
                view: createChannel(scene, root, kit, plan, berth, channel),
              },
            ]
          : [];
      }),
      pads = shipBerths(plan)
        .filter(({ kind }) => kind === "pad")
        .map((berth) => ({
          berth,
          view: createPad(scene, root, kit, plan, berth),
        })),
      hatches = stationHatches(plan).map((berth) => ({
        berth,
        view: createHatch(scene, outside, kit, berthFrame(plan, berth), berth),
      }));
    // What the lamps beside collars, gates and hangars stand on.
    const lamps = new TransformNode("station-berth-lamps", scene);
    lamps.parent = outside;
    const posts = berthLamps(plan).flatMap(({ berthId, at }, i) => {
      const berth = plan.berths.find(({ id }) => id === berthId)!,
        { along, out } = berthFrame(plan, berth);
      if (berth.kind === "cargo") return [];
      const back: StationPoint = [at[0] - out[0] * 0.3, at[1] - out[1] * 0.3],
        node = berthNode(`berth-lamp-${i}`, scene, lamps, {
          at: back,
          along,
          out,
        });
      return [kit.part(`berth-lamp-post-${i}`, node, "hand", "far", clampHand)];
    });
    return {
      collars,
      channels,
      pads,
      hatches,
      lamps,
      dispose() {
        for (const { view } of [...collars, ...channels, ...pads, ...hatches])
          view.dispose();
        for (const post of posts) post.dispose();
        lamps.dispose();
        kit.dispose();
      },
    };
  };
  let clock: number | undefined;
  // The clock of each berth's phase starts when this client first sees it. A phase that was already
  // there when the station came into view counts as finished.
  const seen = new Map<string, { phase: string; since: number }>();
  let revision: string | undefined,
    opened = "[]";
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
    /** The station was updated out of view: what it shows next counts as seen for the first time. */
    arrive() {
      seen.clear();
      revision = clock = undefined;
    },
    /** True when draws were added or removed. */
    update(
      state: StationDockingState,
      seconds: number,
      reduced: boolean,
      sight: DockSight,
      pieces: StationKit | undefined,
    ) {
      let changed = false;
      if (pieces) berths ??= createBerths(pieces);
      // From space the same version as the rest of the hull.
      const detail = state.inside ? "near" : "far",
        left = leftForAboard(state);
      for (const [node, on] of [
        [outside, sight !== "none"],
        [solids.mesh, sight === "all" && left > 0],
        [berths?.lamps, sight === "all" && left > 0],
      ] as const)
        if (node && node.isEnabled(false) !== on) {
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
        // The hangars beside the one where somebody stands are not drawn: no field hangs there.
        const seen =
          sight === "all" ||
          (light.kind === "steady" &&
            !!light.mouth &&
            !!state.floorSeen?.(light.mouth));
        glow.set(light.quad, color, seen ? level * light.gain * left : 0);
      }
      // The field of a hangar opens round engines that are longer than the room (#1305).
      // From space a ship at rest is not drawn (`shipsUnderRoof`), and its field is whole.
      const hidden = shipsUnderRoof(state, new Set()),
        holes = (state.deep ?? []).flatMap(({ berthId, heldId, ship }) => {
          const berth = plan.berths.find(({ id }) => id === berthId);
          if (berth?.kind !== "bay" || (heldId && hidden.has(heldId)))
            return [];
          const { at, along } = berthFrame(plan, berth);
          return enginesInMouth(plan, berth, ship).map(
            ({ u, upM, halfWidthM, halfHeightM }) => ({
              at: [at[0] + along[0] * u, at[1] + along[1] * u, upM] as const,
              half: [halfWidthM + 0.1, halfHeightM + 0.1] as const,
            }),
          );
        }),
        cut = JSON.stringify(holes);
      if (cut !== opened) glow.open(holes);
      opened = cut;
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
      for (const { berth, view } of berths?.collars ?? []) {
        const berthId = berth.id,
          ship = state.ships.find((s) => s.berthId === berthId),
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
          view.set(
            ship,
            reach,
            ship ? collarExtension(ship.phase, t) : 0,
            !state.inside && !phases.has(berthId),
            phases.has(berthId),
            detail,
          )
        )
          changed = true;
      }
      for (const { berth, view } of berths?.channels ?? [])
        if (
          view.set(
            state.floorSeen?.(berth.room) ?? false,
            state.deep?.find(({ berthId }) => berthId === berth.id)?.ship,
            dt,
            detail,
          )
        )
          changed = true;
      for (const { berth, view } of berths?.pads ?? [])
        if (
          view.set(
            state.pads?.find(({ berthId }) => berthId === berth.id) ?? {
              berthId: berth.id,
              motion: padMotion("", 0),
              below: false,
            },
            dt,
            seconds,
            state.floorSeen?.(berth.room) ?? false,
            reduced,
            state.landed?.some((s) => s.aboard && s.berthId === berth.id)
              ? left
              : 1,
          )
        )
          changed = true;
      for (const { berth, view } of berths?.hatches ?? []) {
        const ship = state.ships.some((held) => held.berthId === berth.id);
        if (
          view.set(
            ship ? undefined : phases.get(berth.id),
            sight === "all",
            dt,
            detail,
          )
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
      berths?.dispose();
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
export function createStationDockingView(
  scene: Scene,
  /** Asked for at the first station in view; the berths appear when it is there. */
  loadKit: () => Promise<StationKit | undefined> = stationKitOrNone,
) {
  let kit: StationKit | undefined,
    station: ReturnType<typeof createStation> | undefined,
    stationId = "",
    clock = 0,
    lastSight: DockSight = "all",
    /** False while the docks are only prepared: too far away to be drawn. */
    shown = false,
    /** The station whose shaders were asked for. */
    prepared: typeof station;
  const drawn = () => (shown ? station : undefined);
  const fetchKit = async () => (kit ??= await loadKit());
  /** Builds the docks and their shaders before they come into view, also those of a near station that
   * the camera has not looked at; else the picture stops for them (#1694). */
  async function prepare(
    made: NonNullable<typeof station>,
    state: StationDockingState,
    seconds: number,
  ) {
    const current = () => station === made;
    await Promise.all([fetchKit(), made.guns.loaded]);
    if (!current()) return;
    if (shown) await framePassed(scene);
    else made.update(state, seconds, true, "all", kit);
    // Copies of one mesh are drawn with one shader.
    const meshes = new Map(
      made.root
        .getChildMeshes()
        .map((mesh) => [
          mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh,
          mesh,
        ]),
    );
    await buildShadersAhead(
      [...meshes.values()],
      () => framePassed(scene),
      current,
    );
  }
  return {
    /** `origin` is the world point at the scene's origin. True when draws were added or removed. */
    update(
      state: StationDockingState | undefined,
      origin: { x: number; y: number },
      seconds: number,
      reducedMotion = false,
      sight: DockSight = "all",
      /** How far the station has risen round the viewer's ship on its pad (m). */
      liftM = 0,
      /** There is time to prepare the docks of a station that is still far away. */
      quiet = false,
    ): boolean {
      const near =
        state &&
        Math.hypot(state.pose.x - origin.x, state.pose.y - origin.y) <
          VISIBLE_M;
      let changed = false;
      if (
        station &&
        (!state ||
          station.plan !== state.plan ||
          station.factionId !== state.factionId)
      ) {
        station.dispose();
        station = undefined;
        changed = shown;
        shown = false;
      }
      if (!near) {
        if (station && shown) {
          station.root.setEnabled(false);
          shown = false;
          changed = true;
        } else if (!station && state && quiet) {
          station = createStation(scene, state);
          station.root.setEnabled(false);
        }
      }
      if (quiet && state && station && prepared !== station) {
        prepared = station;
        void prepare(station, state, seconds);
      }
      if (!near) return changed;
      stationId = state.stationId;
      clock = seconds;
      lastSight = sight;
      station ??= createStation(scene, state);
      if (!shown) {
        void fetchKit();
        station.arrive();
        station.root.setEnabled(true);
        shown = changed = true;
      }
      station.root.position.set(
        state.pose.x - origin.x,
        liftM,
        origin.y - state.pose.y,
      );
      station.root.rotation.y = state.pose.heading;
      return (
        station.update(state, seconds, reducedMotion, sight, kit) || changed
      );
    },
    levels: () => drawn()?.levels() ?? [],
    /** For shield impacts: `station:<id>/<wing>`, while the station is drawn. */
    field(id: string): StationField | undefined {
      const station = drawn();
      if (!station || !id.startsWith(`station:${stationId}/`)) return;
      const field = stationShieldFields(station.plan).get(
        id.slice(id.indexOf("/") + 1),
      );
      return field && { root: station.root, field };
    },
    /** For shots of `station:<id>`, while the station is drawn. */
    mounts(id: string): StationMounts | undefined {
      const station = drawn();
      if (!station || id !== `station:${stationId}`) return;
      const { root, plan, guns } = station;
      return {
        root,
        mounts: stationGunOrigins(plan),
        activeMounts: (active, headings) => guns.aim(active, headings, clock),
      };
    },
    /** Outside guns and shield pylons for space/EVA inspect picking (#742).
     * Returns nothing while walking inside a station (where exterior mounts are not drawn). */
    outsideTargets(): {
      id: string;
      x: number;
      y: number;
      z: number;
      radius: number;
    }[] {
      const station = drawn();
      if (!station || lastSight !== "all" || !stationId) return [];
      const world = station.root.computeWorldMatrix(true);
      const out: {
        id: string;
        x: number;
        y: number;
        z: number;
        radius: number;
      }[] = [];
      const pt = new Vector3();
      for (const [mountId, origin] of stationGunOrigins(station.plan)) {
        Vector3.TransformCoordinatesToRef(
          new Vector3(origin.x, origin.y, origin.z),
          world,
          pt,
        );
        out.push({
          id: stationThingId("gun", `${stationId}/${mountId}`),
          x: pt.x,
          y: pt.y,
          z: pt.z,
          radius: 2.5,
        });
      }
      for (const item of station.plan.outside ?? []) {
        if (item.kind !== "shield-pylon") continue;
        Vector3.TransformCoordinatesToRef(
          new Vector3(item.at[0], 3.5, -item.at[1]),
          world,
          pt,
        );
        out.push({
          id: stationThingId("pylon", `${stationId}/${item.id}`),
          x: pt.x,
          y: pt.y,
          z: pt.z,
          radius: 3.5,
        });
      }
      return out;
    },
    dispose() {
      station?.dispose();
      station = prepared = undefined;
    },
  };
}
export type StationDockingView = ReturnType<typeof createStationDockingView>;
