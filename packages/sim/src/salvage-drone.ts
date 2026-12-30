/**
 * Ship drone bays collecting scrap and wreck piles in space (#1034, #940, #986).
 * Pure rules: bay capability from the ship prefab, unified drone-rules trip timings
 * (level/quality set carry and speed; ship tractor beam stays clearly faster),
 * deterministic position in flight, and ray-hit check for shots in space.
 */
import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  droneSpecFor,
  unifiedSalvageSchedule,
  type DroneSpec,
} from "./drone-rules";
import type { P2 } from "./eva";
import {
  planToShipMetres,
  prefabComponentDefinition,
} from "./prefab-deck-objects";

const DEFAULT_SALVAGE_DRONE = droneSpecFor("common", 1);

/** Baseline flight speed of a common Lv 1 salvage drone in open space, metres per second. */
export const SALVAGE_DRONE_SPEED_MS = DEFAULT_SALVAGE_DRONE.speedMs;
/** Hover time over the pile while loading, seconds. */
export const SALVAGE_DRONE_GATHER_S = DEFAULT_SALVAGE_DRONE.gatherSeconds;
/** Baseline items carried per trip by a common Lv 1 salvage drone. */
export const SALVAGE_DRONE_ITEMS_PER_SLOT = DEFAULT_SALVAGE_DRONE.carryItems;
/** No drone launches while a hostile ship is within this distance of the ship or pile. */
export const SALVAGE_DRONE_ENEMY_RADIUS_M = 400;
/** Margin beyond launch range before an in-flight drone aborts. */
export const SALVAGE_DRONE_HOLD_MARGIN = 1.1;
/** Hit radius of a flying salvage drone against shots in space, metres. */
export const SALVAGE_DRONE_HIT_RADIUS_M = 1.2;
/** Altitude above deck plane while cruising vs hovering over a pile. */
const CRUISE_Z_M = 1.8;
const GATHER_Z_M = 1.2;
/** Vertical launch lift time (seconds) before horizontal outbound flight begins, clearing open bay doors. */
export const SALVAGE_DRONE_LAUNCH_LIFT_S = 0.4;
export const salvageDroneLaunchLiftS = (outboundS: number) =>
  Math.min(SALVAGE_DRONE_LAUNCH_LIFT_S, Math.max(0, outboundS) / 6);

export interface SalvageDroneBay {
  mountId: string;
  /** Fitted mount centre in ship-local XY metres (aligned with `placeMount`). */
  at: P2;
  /** Fitted roof/host base elevation in metres (`placed.anchorZ / 16`). */
  anchorZM?: number;
  /** Drone bay lift seat elevation in metres above deck (`anchorZM + 1.55` LG / `+ 1.10` MD). */
  bayH?: number;
  /**
   * Ship-local XY offsets from `at` to each physical lift opening in `bays.py`,
   * transformed by `placed.quarterTurns` (LG: ±0.8 m local X; MD: centred `[0, 0]`).
   */
  liftOffsets?: readonly P2[];
  rangeM: number;
  slots: number;
  /** Baseline carry per trip when no higher quality/level drone is loaded in the bay. */
  loadItems: number;
}

/** Local transverse opening X offsets matching `scripts/art_library/ship_look/bays.py` `LIFTS`. */
const LG_LIFT_LOCAL_X = [-0.8, 0.8] as const;

/** Transform a component-local XY offset `(lx, ly)` into ship-local XY metres for `quarterTurns`. */
function componentOffsetToShipXY(
  lx: number,
  ly: number,
  quarterTurns: number,
): P2 {
  const q = ((quarterTurns % 4) + 4) % 4;
  // Component -> prefab: (lx, ly) -> (ly, -lx), then CCW by 90*q in prefab, then ship = (-dPlanY, +dPlanX).
  if (q === 0) return [lx, ly];
  if (q === 1) return [-ly, lx];
  if (q === 2) return [-lx, -ly];
  return [ly, -lx];
}

/**
 * Ship-local XY coordinates of the physical lift opening assigned to `slot`
 * (LG alternates its two ±0.8 m openings rotated by mount orientation; MD stays centred).
 */
export function salvageDroneBaySlotAt(
  bay: Pick<SalvageDroneBay, "at" | "liftOffsets">,
  slot: number,
): P2 {
  const lifts = bay.liftOffsets;
  if (!lifts?.length) return bay.at;
  const idx = ((Math.trunc(slot) % lifts.length) + lifts.length) % lifts.length;
  const off = lifts[idx]!;
  return [bay.at[0] + off[0], bay.at[1] + off[1]];
}

const bayCache = new WeakMap<
  ShipPrefabDocumentV1,
  Map<PrefabComponentCatalog, SalvageDroneBay[]>
>();

export const salvageDroneBays = (
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): SalvageDroneBay[] => {
  const cat = catalog ?? defaultPrefabComponentCatalog();
  let byCat = bayCache.get(doc);
  const cached = byCat?.get(cat);
  if (cached) return cached;
  const geoms = doc.volumes.map(volumeGeometry);
  const local = planToShipMetres(doc);
  const bays = doc.mounts.flatMap((mount) => {
    const tool = prefabComponentDefinition(mount.component)?.tool;
    if (tool?.kind !== "drone-bay" || tool.drones <= 0 || tool.rangeM <= 0)
      return [];
    const spec = cat.get(mount.component);
    const placed = placeMount(mount, spec, geoms, doc);
    const anchorZM = placed.anchorZ / 16;
    const isLg =
      spec?.sizeClass === "LG" ||
      spec?.sizeClass === "XL" ||
      spec?.sizeClass === "XXL" ||
      mount.component.endsWith(".lg") ||
      mount.component.endsWith(".xl");
    const bayH = anchorZM + (isLg ? 1.55 : 1.1);
    const liftOffsets: readonly P2[] = isLg
      ? LG_LIFT_LOCAL_X.map((lx) =>
          componentOffsetToShipXY(lx, 0, placed.quarterTurns),
        )
      : [[0, 0]];
    return [
      {
        mountId: mount.id,
        at: [...local(placed.anchor)] as P2,
        anchorZM,
        bayH,
        liftOffsets,
        rangeM: tool.rangeM,
        slots: tool.drones,
        loadItems: SALVAGE_DRONE_ITEMS_PER_SLOT,
      },
    ];
  });
  if (!byCat) bayCache.set(doc, (byCat = new Map()));
  byCat.set(cat, bays);
  return bays;
};

export interface SalvageDroneTimings {
  startMicros: bigint;
  arriveMicros: bigint;
  departMicros: bigint;
  returnMicros: bigint;
}

/** Deterministic outbound + gather + return schedule using the unified drone rules (`drone-rules.ts`). */
export function salvageDroneSchedule(
  nowMicros: bigint,
  distanceM: number,
  droneOrSpeed: DroneSpec | number = DEFAULT_SALVAGE_DRONE,
  gatherS = SALVAGE_DRONE_GATHER_S,
): SalvageDroneTimings {
  if (typeof droneOrSpeed !== "number") {
    const u = unifiedSalvageSchedule(nowMicros, distanceM, droneOrSpeed);
    return {
      startMicros: u.startMicros,
      arriveMicros: u.arriveMicros,
      departMicros: u.departMicros,
      returnMicros: u.returnMicros,
    };
  }
  const legS = Math.max(0.5, distanceM / Math.max(0.5, droneOrSpeed));
  const legMicros = BigInt(Math.round(legS * 1e6));
  const gatherMicros = BigInt(Math.round(Math.max(0.1, gatherS) * 1e6));
  const arriveMicros = nowMicros + legMicros;
  const departMicros = arriveMicros + gatherMicros;
  return {
    startMicros: nowMicros,
    arriveMicros,
    departMicros,
    returnMicros: departMicros + legMicros,
  };
}

export interface SalvageDroneFlight extends SalvageDroneTimings {
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
}

export type SalvageDronePhase = "outbound" | "gathering" | "returning";

export interface SalvageDronePose {
  phase: SalvageDronePhase;
  x: number;
  y: number;
  z: number;
  heading: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Authoritative position of a salvage drone at `nowMicros`, computed purely from
 * its schedule and the ship bay's current world position (zero per-step writes).
 */
export function salvageDronePosition(
  flight: SalvageDroneFlight,
  bayWorld: P2,
  nowMicros: bigint,
): SalvageDronePose {
  if (nowMicros < flight.arriveMicros) {
    const span = Number(flight.arriveMicros - flight.startMicros);
    const elapsed = Math.max(0, Number(nowMicros - flight.startMicros));
    const liftMicros = salvageDroneLaunchLiftS(span / 1e6) * 1e6;
    const travelSpan = span - liftMicros;
    const t =
      elapsed <= liftMicros
        ? 0
        : travelSpan > 0
          ? clamp01((elapsed - liftMicros) / travelSpan)
          : 1;
    const dx = flight.targetX - flight.fromX;
    const dy = flight.targetY - flight.fromY;
    return {
      phase: "outbound",
      x: lerp(flight.fromX, flight.targetX, t),
      y: lerp(flight.fromY, flight.targetY, t),
      z: CRUISE_Z_M,
      heading: Math.atan2(dx, dy),
    };
  }
  if (nowMicros < flight.departMicros) {
    const dx = flight.targetX - flight.fromX;
    const dy = flight.targetY - flight.fromY;
    return {
      phase: "gathering",
      x: flight.targetX,
      y: flight.targetY,
      z: GATHER_Z_M,
      heading: Math.atan2(dx, dy),
    };
  }
  const span = Number(flight.returnMicros - flight.departMicros);
  const t =
    span > 0 ? clamp01(Number(nowMicros - flight.departMicros) / span) : 1;
  const dx = bayWorld[0] - flight.targetX;
  const dy = bayWorld[1] - flight.targetY;
  return {
    phase: "returning",
    x: lerp(flight.targetX, bayWorld[0], t),
    y: lerp(flight.targetY, bayWorld[1], t),
    z: CRUISE_Z_M,
    heading: Math.atan2(dx, dy),
  };
}

/**
 * Distance along a weapon ray (world heading: 0 = +Y, pi/2 = +X) where it
 * hits a drone circle, or undefined on miss.
 */
export function rayHitsSalvageDrone(
  origin: P2,
  worldHeading: number,
  maxDistanceM: number,
  drone: P2,
  radiusM = SALVAGE_DRONE_HIT_RADIUS_M,
): number | undefined {
  const ux = Math.sin(worldHeading);
  const uy = Math.cos(worldHeading);
  const rx = drone[0] - origin[0];
  const ry = drone[1] - origin[1];
  const along = rx * ux + ry * uy;
  if (along < 0 || along > maxDistanceM) return undefined;
  const perp = Math.abs(rx * uy - ry * ux);
  return perp <= radiusM ? along : undefined;
}
