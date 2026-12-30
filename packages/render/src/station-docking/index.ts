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
import { LANDING_PAD } from "@sidereal/content/landing-pads";
import {
  berthOpensToSpace,
  type StationBerth,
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
  gateSignal,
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
import {
  stationChamber,
  stationHatches,
  hatchOffsets,
  suitBays,
} from "@sidereal/sim/station-airlock";
import type { BerthPassages } from "@sidereal/sim/station-berth-floor";
import { stationToWing } from "@sidereal/sim/station-structure";
import { appearFades, canAppear } from "../appear-fade";
import { shaderBudget } from "../shader-budget";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isFirstMinute,
  isStationBuilding,
} from "../station/build-budget";
import { prepareDrawsAhead } from "../webgpu-pipeline-prewarm";
import { framePassed, renderRootReady } from "../mesh-readiness";
import { setMeshRole } from "../mesh-roles";
import { opensForShip } from "../see-player";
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
  type BerthPart,
} from "./berth-kit";
import { createStationCargo, type StationCargoRow } from "./cargo";
import { bayLeft, padSteps, type PadNow, type PadView } from "./pad";
import { GlowShape, createGlowMesh, type GlowQuad } from "./glow";
import { createStationGuns } from "./guns";
import { createHatch, type HatchNow } from "./hatch";
import {
  CODE_FONT,
  paintRoofCodes,
  CODE_ROW_PX,
  roofHeight,
  stationRoofCodes,
} from "./roof-codes";
import {
  GATE_PRINT,
  GATE_SHAPES,
  LANE_UP_M,
  createLaneGates,
  gatePieces,
  laneLamp,
  gateBoard,
  gateLights,
  holdLabel,
} from "./lane-gates";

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
  cargoPlan?: {
    shipId: string;
    load: boolean;
    targets: readonly import("@sidereal/sim/station-cargo").DockTarget[];
  };
  /** Crates in the cargo bays, and the server's clock (s). */
  cargo?: { rows: readonly StationCargoRow[]; serverSeconds: number };
  /** The viewer walks on the station or in a ship: roofs and roof signs are away. */
  inside: boolean;
  /** False when the viewer knows that no gun of the station can shoot. */
  gunsPowered?: boolean;
  brokenEquipment?: readonly string[];
  detachedGuns?: readonly string[];
  /** Is the floor of this room drawn now? The pad of a bay shows only then. */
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
  { plan, pose, viewer, pads = [] }: StationDockingState,
  from: { x: number; y: number },
  suit?: "free" | "maglocked",
): ReadonlySet<string> {
  const [x, y] = worldToStation(pose, [from.x, from.y]),
    own = viewer?.phase === "hold" ? undefined : viewer?.berthId,
    open = new Set<string>();
  // Show only the fixed public bay the suit stands in. The ship and
  // private hangar below it play no part in this view.
  if (suit) {
    if (suit === "maglocked")
      for (const bay of suitBays(plan)) {
        if (!bay.apronM) continue;
        const { side, out } = hatchOffsets(bay.frame, [x, y]);
        if (
          Math.abs(side) <= bay.halfM + 0.01 &&
          out >= -bay.apronM &&
          out <= 0.01
        )
          open.add(bay.berth.room);
      }
    return open;
  }
  for (const { id, kind, room, at } of plan.berths) {
    if (kind !== "pad") continue;
    const away = Math.hypot(x - at[0], y - at[1]);
    if (
      (id === own && away < ROOF_OPENS_M) ||
      (away < ROOF_SEEN_M &&
        pads.some(({ berthId, motion }) => berthId === id && motion.hatch > 0))
    )
      open.add(room);
  }
  return open;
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
/** In free space the whole bay can fade. In rock the projected opening must
 * stay inside the plate, or it cuts through the hillside and the lift lobby. */
const ALL_OPEN_M = 70;
const HANGARS = new WeakMap<StationPlan, Map<string, ReadonlySet<string>>>();
const NOTHING: ReadonlySet<string> = new Set();
/** What a landing pad with a ship on its way, or the hangar round the viewer's own ship, changes in
 * the picture. Undefined when nothing goes down or up here. */
export function landingPadSeen(
  state: StationDockingState | undefined,
  origin: { x: number; y: number },
):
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
    openM: own
      ? (1 - pad.motion.hatch) * (plan.rock ? LANDING_PAD.clearM : ALL_OPEN_M)
      : 0,
    hangar: { room, liftM, alone, dark: leftForAboard(state) < 0.7 },
    inside: station
      ? {
          station,
          visible,
          open: NOTHING,
          // The exterior can still be loading when the ship first appears.
          hangar: {
            x: state.pose.x - origin.x,
            z: origin.y - state.pose.y,
            heading: state.pose.heading,
            liftM,
          },
        }
      : undefined,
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
  | { kind: "ring"; laneId: string }
  | { kind: "gate"; laneId: string; face: boolean; oneWay: boolean }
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
      flat(GlowShape.Lamp, lamp.at, 2.2, LANE_UP_M + 0.9),
      colorOf(lamp.laneId),
      1,
      { kind: "lamp", lamp, oneWay: oneWay(lamp.laneId) },
    );
  // Chevrons say which way a lane runs. On a two-way lane they turn for departures.
  for (const lane of litLanes(plan)) {
    const total = lineLength(lane.points),
      count = Math.max(1, Math.round((total - 40) / 48));
    for (let i = 0; i < count; i++) {
      const s = 46 + ((total - 60) * i) / count,
        { at, dir } = pointAlong(lane.points, s);
      add(
        flat(GlowShape.Chevron, at, 3, LANE_UP_M + 0.2, dir),
        colorOf(lane.id),
        0.55,
        {
          kind: "lamp",
          lamp: { at, s, laneId: lane.id, berthId: "" },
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
        lamp: { at, s, laneId: route.lane.id, berthId: id },
        oneWay: route.lane.oneWay,
      },
    );
  }
  for (const { at, up, laneId, berthId } of berthLamps(plan))
    add(flat(GlowShape.Lamp, at, 2.4, up + 0.2), colorOf(laneId), 1, {
      kind: "berth",
      berthId,
    });
  for (const gate of laneGates(plan))
    for (const { quad, gain, part } of gateLights(gate))
      add(quad, colorOf(gate.laneId), gain, {
        kind: "gate",
        laneId: gate.laneId,
        face: part === "face",
        oneWay: oneWay(gate.laneId),
      });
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
    if (berth.kind !== "pad") continue;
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
/** The light of a shield pylon: its height, and how bright it is. The pylon
 * itself belongs to the outside of the station. */
const PYLON_GLOW_M = 4.75,
  PYLON_LEVEL = 0.9;

export { roofHeight };

const PALE = "#dfe6f0";

/** Just above the top of an armour plate, which ends 0.36 m over the deck pitch. */
const CODE_UP_M = 0.45;

/** Berth numbers on the roofs, gate signs and HOLD marks: one texture, one draw. */
function createNumbers(plan: StationPlan, scene: Scene, root: TransformNode) {
  if (typeof document === "undefined") return;
  type Mark = {
    text: string;
    at: StationPoint;
    up: number;
    height: number;
    turn?: number;
  };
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
  const gates = laneGates(plan);
  for (const gate of gates)
    add(
      {
        text: `GATE ${gate.letter}`,
        at: gateBoard(gate).at,
        up: GATE_PRINT.upM,
        height: GATE_PRINT.heightM,
      },
      district(gate.laneId)?.color ?? PALE,
    );
  for (const ring of holdRings(plan))
    add(
      {
        text: "HOLD",
        at: holdLabel(
          ring.at,
          gates.find((gate) => gate.laneId === ring.lane),
        ),
        up: LANE_UP_M + 0.3,
        height: 6.5,
      },
      district(ring.lane)?.color ?? PALE,
    );
  const onLanes = marks.length;
  for (const { berth, text, at, height, turn } of stationRoofCodes(plan))
    add(
      { text, at, up: roofHeight(plan, at) + CODE_UP_M, height, turn },
      berth.kind === "eva" ? "#ffffff" : (district(berth.lane)?.color ?? PALE),
    );
  const row = CODE_ROW_PX,
    width = 512,
    cols = 2,
    rows = Math.ceil(marks.length / cols);
  // Choose CPU backing on the very first context request, like the ship
  // decals. Reading a GPU canvas for upload can wait on all prior draws.
  const canvas = scene.getEngine().createCanvas(width * cols, row * rows);
  canvas.getContext("2d", { willReadFrequently: true });
  const texture = new DynamicTexture(
    "station-berth-numbers",
    canvas,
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
    ctx.textBaseline = "alphabetic";
    ctx.font = `${CODE_FONT}, "Barlow Condensed", sans-serif`;
    marks.forEach(({ text }, i) => {
      ctx.fillStyle = colors[i]!;
      // The letters themselves in the middle, not their line of text.
      const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } =
        ctx.measureText(text);
      ctx.fillText(
        text,
        width * ((i % cols) + 0.5),
        row * (Math.floor(i / cols) + 0.5) + (up - down) / 2,
      );
    });
    texture.update();
  };
  marks.forEach(({ at, up, height, turn = 0 }, i) => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)],
      h = height / 2,
      w = (h * width) / row,
      n = quads.positions.length / 3;
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      quads.positions.push(
        at[0] + c * u * w - s * v * h,
        up,
        -(at[1] + s * u * w + c * v * h),
      );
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
  opensForShip(mesh);
  paintRoofCodes(
    document.fonts,
    marks.map(({ text }) => text).join(" "),
    paint,
    () => mesh.isDisposed(),
  );
  let shown = "";
  return {
    mesh,
    /** What is printed on roofs goes with them; the gates keep their names. True when that changed. */
    show(lanes: boolean, roofs: boolean) {
      if (shown === (shown = `${lanes}:${roofs}`)) return false;
      const all = marks.length * 6,
        first = lanes ? 0 : onLanes * 6;
      mesh.setEnabled(lanes || roofs);
      Object.assign(mesh.subMeshes[0]!, {
        indexStart: first,
        indexCount: (roofs ? all : onLanes * 6) - first,
      });
      return true;
    },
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
  const root = canAppear(new TransformNode("station-docking", scene));
  // Crates also stand inside, in the cargo hall; the rest is outside.
  const outside = new TransformNode("station-dock-outside", scene);
  outside.parent = root;
  const { quads, lights } = stationLights(plan);
  const glow = createGlowMesh(scene, outside, quads);
  const cargo = createStationCargo(scene, root, factionId);
  // Separate turns for the gun mounts and the roof atlas. If the station
  // comes into view first, update still has both in its very first draw.
  let numbers: ReturnType<typeof createNumbers> | null = null,
    guns: ReturnType<typeof createStationGuns> | undefined;
  function roofNumbers() {
    if (numbers === null) numbers = createNumbers(plan, scene, outside);
    return numbers;
  }
  const batteries = () =>
    (guns ??= createStationGuns(scene, root, plan, factionId));
  /** Collars, gates and hatches, once the kit's pieces are there. */
  let berths: Berths | undefined,
    making: ReturnType<typeof berthSteps> | undefined,
    kit: ReturnType<typeof createBerthKit> | undefined;
  type Berths =
    ReturnType<typeof berthSteps> extends Generator<unknown, infer T>
      ? T
      : never;
  /** Under these until all of them is there: half a landing pad is not shown. */
  const waiting = [outside, root].map((of) => {
    const node = new TransformNode("station-berths", scene);
    node.parent = of;
    node.setEnabled(false);
    return node;
  }) as [TransformNode, TransformNode];
  /** More than `ms` of it in one go only when a single piece takes that long. True when all is there. */
  function makeBerths(
    pieces: StationKit,
    state: StationDockingState,
    ms: number,
  ) {
    if (berths) return true;
    making ??= berthSteps(pieces, state);
    const since = performance.now();
    for (;;) {
      const step = making.next();
      if (step.done) {
        berths = step.value;
        making = undefined;
        for (const node of waiting) node.setEnabled(true);
        return true;
      }
      if (performance.now() - since >= ms) return false;
    }
  }
  function* berthSteps(pieces: StationKit, state: StationDockingState) {
    const own = (kit = createBerthKit(scene, outside, pieces, plan, factionId));
    const [beside, under] = waiting;
    yield;
    // Build the first visible state under the disabled roots. Otherwise the
    // first set() call pays for every collar and hatch in one frame.
    const detail = state.inside ? "near" : "far";
    const collars: {
      berth: StationBerth;
      view: ReturnType<typeof createCollar>;
    }[] = [];
    for (const berth of shipBerths(plan)) {
      if (berthOpensToSpace(berth.kind)) continue;
      const view = createCollar(
        scene,
        beside,
        own,
        berthFrame(plan, berth),
        berth.id,
      );
      yield* view.prepare(
        state.ships.find((s) => s.berthId === berth.id),
        !!state.hatches?.some((h) => h.berthId === berth.id),
        detail,
      );
      collars.push({ berth, view });
      yield;
    }
    const pads: { berth: StationBerth; view: PadView }[] = [];
    for (const berth of shipBerths(plan))
      if (berth.kind === "pad")
        pads.push({
          berth,
          view: yield* padSteps(scene, under, own, plan, berth),
        });
    const hatches: {
      berth: StationBerth;
      view: ReturnType<typeof createHatch>;
    }[] = [];
    for (const berth of stationHatches(plan)) {
      const view = createHatch(
        scene,
        beside,
        own,
        berthFrame(plan, berth),
        berth,
      );
      yield* view.prepare(detail);
      hatches.push({ berth, view });
      yield;
    }
    // Pad lamps stand on posts. Collar lamps sit on the porch lid.
    const lamps = new TransformNode("station-berth-lamps", scene);
    lamps.parent = beside;
    const posts: BerthPart[] = [];
    for (const [i, { berthId, at }] of berthLamps(plan).entries()) {
      const berth = plan.berths.find(({ id }) => id === berthId)!,
        { along, out } = berthFrame(plan, berth);
      if (berth.kind !== "pad") continue;
      const back: StationPoint = [at[0] - out[0] * 0.3, at[1] - out[1] * 0.3],
        node = berthNode(`berth-lamp-${i}`, scene, lamps, {
          at: back,
          along,
          out,
        });
      yield* own.ahead("hand", "far", clampHand);
      posts.push(
        own.part(`berth-lamp-post-${i}`, node, "hand", "far", clampHand),
      );
      yield;
    }
    yield* own.aheadRow("lane-lamps", "far", laneLamp);
    // From space and from inside: the change between them is no moment to build.
    for (const detail of ["far", "near"] as const)
      yield* own.ahead("lane-gates", detail, gatePieces(laneGates(plan)));
    const gates = createLaneGates(own, lamps, plan);
    return {
      kit,
      collars,
      pads,
      hatches,
      lamps,
      gates,
      dispose() {
        gates.dispose();
        for (const { view } of [...collars, ...pads, ...hatches])
          view.dispose();
        for (const post of posts) post.dispose();
        lamps.dispose();
      },
    };
  }
  let clock: number | undefined;
  // The clock of each berth's phase starts when this client first sees it. A phase that was already
  // there when the station came into view counts as finished.
  const seen = new Map<string, { phase: string; since: number }>();
  let revision: string | undefined;
  function signal(state: StationDockingState) {
    const signals = laneSignals(plan, state.traffic, state.viewer);
    for (const light of lights) {
      if (light.kind === "lamp") {
        Object.assign(light, lampSignal(light.lamp, signals, light.oneWay));
        if (glow.shape(light.quad) === GlowShape.Chevron)
          glow.reshape(
            light.quad,
            GlowShape.Chevron,
            light.signal === "outbound" &&
              (!light.oneWay || !!light.lamp.berthId),
          );
      } else if (light.kind === "berth")
        light.signal = signals.berths.get(light.berthId) ?? "idle";
      else if (light.kind !== "steady" && light.kind !== "hatch") {
        const { laneId } = light,
          lane =
            light.kind === "gate"
              ? gateSignal(
                  { id: laneId, oneWay: light.oneWay },
                  signals,
                  state.viewer,
                )
              : (signals.lanes.get(laneId)?.signal ?? "idle");
        light.signal =
          light.kind === "ring" ? (lane === "hold" ? "hold" : "idle") : lane;
        // Ships leave a lane for both ways through the gate they came in by.
        if (light.kind === "gate" && light.face)
          glow.reshape(light.quad, GATE_SHAPES[lane], lane === "outbound");
      }
    }
  }
  return {
    root,
    plan,
    factionId,
    get guns() {
      return batteries();
    },
    roofNumbers,
    makeBerths,
    /** Collars, gates and hatches are there. */
    get berthed() {
      return !!berths;
    },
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
      /** Milliseconds of this picture for docks that are not built yet. */
      ms = Infinity,
      onlyCollar?: string,
    ) {
      let changed = false;
      if (pieces && !berths && makeBerths(pieces, state, ms)) changed = true;
      // From space the same version as the rest of the hull.
      const detail = state.inside ? "near" : "far",
        left = leftForAboard(state);
      for (const [node, on] of [
        [outside, sight !== "none"],
        [berths?.lamps, sight === "all" && left > 0],
      ] as const)
        if (node && node.isEnabled(false) !== on) {
          node.setEnabled(on);
          changed = true;
        }
      if (berths?.gates.show(detail)) changed = true;
      if (roofNumbers()?.show(sight === "all" && left > 0, !state.inside))
        changed = true;
      if (state.revision !== revision) {
        const first = revision === undefined;
        revision = state.revision;
        signal(state);
        const now = new Map(state.ships.map((ship) => [ship.berthId, ship]));
        for (const id of [...seen.keys()]) if (!now.has(id)) seen.delete(id);
        for (const { berthId, phase } of state.ships)
          if (seen.get(berthId)?.phase !== phase)
            seen.set(berthId, { phase, since: first ? -Infinity : seconds });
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
        // Only a pilot following this route sees its arrows. Keep the unused
        // housings dark and leave stop/wait signals to the heads and rings.
        if (
          light.kind === "lamp" &&
          light.signal !== "inbound" &&
          light.signal !== "outbound"
        ) {
          glow.set(light.quad, color, 0);
          continue;
        }
        // Gates and berths show one steady signal: green, amber, red or white.
        const level =
          light.kind === "steady" ||
          ((light.kind === "gate" || light.kind === "berth") &&
            light.signal !== "idle" &&
            light.signal !== "hold")
            ? 1
            : Math.max(
                lampLevel(light.signal, light.run, seconds, reduced),
                // Gate signs and hold rings stay legible through the pulse.
                light.kind === "gate" || light.kind === "ring" ? 0.4 : 0,
              );
        // The hangars beside the one where somebody stands are not drawn: no field hangs there.
        const seen =
          sight === "all" ||
          (light.kind === "steady" &&
            !!light.mouth &&
            !!state.floorSeen?.(light.mouth));
        glow.set(light.quad, color, seen ? level * light.gain * left : 0);
      }
      glow.flush();
      const gunsSeen =
        sight !== "all" ? "none" : state.inside ? "struts" : "all";
      if (
        batteries().update(
          seconds,
          reduced,
          state.gunsPowered,
          gunsSeen,
          state.brokenEquipment,
          state.detachedGuns,
        )
      )
        changed = true;
      if (
        cargo.update(
          plan,
          state.cargo?.rows ?? [],
          state.cargo?.serverSeconds ?? 0,
          sight === "all" ||
            !!state.floorSeen?.("cargo") ||
            !!state.cargo?.rows.some((row) => row.craneSpeed),
          state.cargoPlan &&
            !state.cargoPlan.load &&
            (sight === "all" || state.floorSeen?.("cargo"))
            ? state.cargoPlan.targets
            : undefined,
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
            !onlyCollar || onlyCollar === berthId,
          )
        )
          changed = true;
      }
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
            detail,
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
      if (berths?.kit.settle(!state.inside)) changed = true;
      return changed;
    },
    levels: () =>
      lights.map(({ quad, signal, kind }) => ({
        kind,
        signal,
        level: glow.level(quad),
        shape: glow.shape(quad),
      })),
    dispose() {
      const wasBlocked = scene.blockfreeActiveMeshesAndRenderingGroups;
      const wasMatBlocked = scene.blockMaterialDirtyMechanism;
      scene.blockfreeActiveMeshesAndRenderingGroups = true;
      scene.blockMaterialDirtyMechanism = true;
      try {
        berths?.dispose();
        making = undefined;
        kit?.dispose();
        numbers?.dispose();
        cargo.dispose();
        guns?.dispose();
        glow.dispose();
        outside.dispose();
        root.dispose();
      } finally {
        scene.blockMaterialDirtyMechanism = wasMatBlocked;
        scene.blockfreeActiveMeshesAndRenderingGroups = wasBlocked;
      }
    },
  };
}

/** Maximum time hidden docking prep waits for another station build before proceeding. */
const MAX_DOCK_PREP_WAIT_MS = 5000;
/** Minimal per-frame berth slice (ms) for a visible near station when another station builds. */
const VISIBLE_BERTH_MIN_MS = 0.5;
/** For docks that are not there yet, in one picture. */
const MAKE_MS = 4;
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
    walkedFrom: string | undefined,
    /** False while the docks are only prepared: too far away to be drawn. */
    shown = false,
    /** The station whose shaders were asked for. */
    prepared: typeof station,
    finished: typeof station;
  /** No longer there for the player: they go dot by dot where they stood (#1841). */
  const going = new Set<{
    made: NonNullable<typeof station>;
    pose: StationPose;
  }>();
  let pose: StationPose | undefined;
  const place = (
    { root }: NonNullable<typeof station>,
    at: StationPose,
    origin: { x: number; y: number },
    liftM = root.position.y,
  ) => {
    const x = at.x - origin.x,
      z = origin.y - at.y;
    if (!root.position.equalsToFloats(x, liftM, z))
      root.position.set(x, liftM, z);
    if (root.rotation.y !== at.heading) root.rotation.y = at.heading;
  };
  /** The docks of the station that is no longer told of. True when they are gone at once. */
  function leave(made: NonNullable<typeof station>) {
    const fades = appearFades(scene),
      old = { made, pose: pose! };
    if (!shown || !fades || lastSight !== "all") {
      made.dispose();
      return true;
    }
    going.add(old);
    fades.leave(made.root, () => {
      going.delete(old);
      made.dispose();
    });
    return !going.has(old);
  }
  /** One that is on its way out turns round. */
  function back({ plan, factionId }: StationDockingState) {
    for (const old of going) {
      const { made } = old;
      if (made.plan !== plan || made.factionId !== factionId) continue;
      going.delete(old);
      appearFades(scene)?.arrive(made.root);
      shown = true;
      return made;
    }
  }
  /** Lamps, guns and berths come together, when all of it is loaded. */
  function arrive(made: NonNullable<typeof station>) {
    let loaded = false;
    const go = () => void (loaded = true);
    Promise.all([fetchKit(), made.guns.loaded]).then(go, go);
    appearFades(scene)?.arrive(
      made.root,
      () =>
        loaded &&
        (!kit || made.berthed) &&
        renderRootReady(made.root, false, true),
    );
  }
  const drawn = () => (shown ? station : undefined);
  const fetchKit = async () => (kit ??= await loadKit());
  /** Builds the docks and their shaders before they come into view, also those of a near station that
   * the camera has not looked at; else the picture stops for them (#1694). */
  async function prepare(
    made: NonNullable<typeof station>,
    state: StationDockingState,
    seconds: number,
    assembling: boolean,
  ) {
    const current = () => station === made;
    async function fittings() {
      const budget = shaderBudget(scene);
      async function next() {
        const waitedSince = performance.now();
        do {
          await framePassed(scene);
        } while (
          current() &&
          !shown &&
          (budget.due("background") ||
            ((isStationBuilding(scene) ||
              backgroundPrepRemainingMs(scene) <= 0) &&
              performance.now() - waitedSince < MAX_DOCK_PREP_WAIT_MS))
        );
        return current();
      }
      if (!shown) {
        // The end of this very draw is still part of the task that built the root.
        await framePassed(scene);
        if (!current() || !(await next())) return;
      }
      const gunStart = performance.now();
      await made.guns.loaded;
      chargeBackgroundPrep(scene, gunStart);
      if (current() && !shown && (await next())) {
        const numStart = performance.now();
        made.roofNumbers();
        chargeBackgroundPrep(scene, numStart);
      }
    }
    async function berths() {
      const pieces = await fetchKit();
      // A few milliseconds in a picture: they are thousands of plates (#1904).
      while (current() && pieces) {
        const waitedSince = performance.now();
        while (
          current() &&
          !shown &&
          (isStationBuilding(scene) || backgroundPrepRemainingMs(scene) <= 0) &&
          performance.now() - waitedSince < MAX_DOCK_PREP_WAIT_MS
        )
          await framePassed(scene);
        if (!current()) return;
        const limit = Math.max(
          VISIBLE_BERTH_MIN_MS,
          Math.min(assembling ? 2 : MAKE_MS, backgroundPrepRemainingMs(scene)),
        );
        const started = performance.now();
        const done = made.makeBerths(pieces, state, limit);
        chargeBackgroundPrep(scene, started);
        if (done) break;
        await framePassed(scene);
      }
    }
    // The destination's pads can keep assembling during the camera hold.
    await Promise.all([berths(), fittings()]);
    if (!current()) return;
    await framePassed(scene);
    if (!current()) return;
    if (!shown) made.update(state, seconds, true, "all", kit);
    // Copies of one mesh are drawn with one shader.
    const meshes = new Map(
      made.root
        .getChildMeshes()
        .map((mesh) => [
          mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh,
          mesh,
        ]),
    );
    await prepareDrawsAhead(
      scene,
      [...meshes.values()],
      current,
      "scene",
      // An arrival waits for them.
      assembling ? "next" : "background",
    );
    if (current()) finished = made;
  }
  return {
    // Prime the same kit as the exterior. Even a cached promise would
    // otherwise leave the first visible shell without its pads and collars.
    fetchKit,
    ready(state: StationDockingState) {
      return (
        !!station &&
        station.plan === state.plan &&
        station.factionId === state.factionId &&
        finished === station
      );
    },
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
      /** Prepare the fittings behind the incomplete exterior without drawing them. */
      assembling = false,
      /** A spacewalker can be kilometres from the ship at the scene origin. */
      observer = origin,
    ): boolean {
      // Returning aboard can start a cold exterior build. Carry only the
      // collar already visible at the same berth across the origin change.
      const held =
        state?.inside && state.viewer?.phase === "docked"
          ? state.viewer.berthId
          : undefined;
      const bridge =
        assembling &&
        sight === "all" &&
        shown &&
        station?.berthed &&
        state &&
        stationId === state.stationId &&
        station.plan === state.plan &&
        station.factionId === state.factionId &&
        held &&
        held === walkedFrom &&
        state.ships.some((s) => s.berthId === held && s.phase === "docked") &&
        state.plan.berths.some(
          (b) => b.id === held && (b.kind === "collar" || b.kind === "gate"),
        )
          ? held
          : undefined;
      const near =
        (!assembling || bridge) &&
        state &&
        Math.hypot(state.pose.x - observer.x, state.pose.y - observer.y) <
          VISIBLE_M;
      let changed = false;
      if (
        station &&
        (!state ||
          station.plan !== state.plan ||
          station.factionId !== state.factionId)
      ) {
        changed = leave(station) && shown;
        station = prepared = finished = undefined;
        shown = false;
      }
      for (const { made, pose } of going) place(made, pose, origin);
      if (state) station ??= back(state);
      if (!near) {
        if (station && shown) {
          station.root.setEnabled(false);
          shown = false;
          changed = true;
        } else if (
          !station &&
          state &&
          quiet &&
          !isStationBuilding(scene) &&
          backgroundPrepRemainingMs(scene) > 0
        ) {
          const started = performance.now();
          station = createStation(scene, state);
          station.root.setEnabled(false);
          chargeBackgroundPrep(scene, started);
        }
      }
      if (
        quiet &&
        state &&
        station &&
        prepared !== station &&
        !isStationBuilding(scene)
      ) {
        prepared = station;
        void prepare(station, state, seconds, assembling);
      }
      if (!near) return changed;
      if (bridge) sight = "docked";
      walkedFrom = sight === "docked" ? held : undefined;
      stationId = state.stationId;
      clock = seconds;
      lastSight = sight;
      station ??= createStation(scene, state);
      if (!shown) {
        void fetchKit();
        station.arrive();
        station.root.setEnabled(true);
        if (sight === "all") arrive(station);
        shown = changed = true;
      }
      ({ pose } = state);
      place(station, pose, origin, liftM);
      // A visible near station with assembling=false must still build its berths even if another station builds.
      const berthSlice = isStationBuilding(scene)
        ? VISIBLE_BERTH_MIN_MS
        : isFirstMinute(scene)
          ? Math.max(VISIBLE_BERTH_MIN_MS, backgroundPrepRemainingMs(scene))
          : quiet
            ? MAKE_MS
            : Infinity;
      const updStart = performance.now();
      const updated = station.update(
        state,
        seconds,
        reducedMotion,
        sight,
        berthSlice > 0 ? kit : undefined,
        // While the game loads nobody sees how long it takes.
        berthSlice,
        bridge,
      );
      if (berthSlice > 0 && isFinite(berthSlice) && !station.berthed)
        chargeBackgroundPrep(scene, updStart);
      return updated || changed;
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
      const world = station.root.computeWorldMatrix(
        !station.root.isSynchronized(),
      );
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
      for (const { made } of going) made.dispose();
      going.clear();
      station = prepared = finished = undefined;
    },
  };
}
export type StationDockingView = ReturnType<typeof createStationDockingView>;
