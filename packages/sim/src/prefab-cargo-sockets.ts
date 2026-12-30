import { fireHolders } from "./fire-holders";
import { FIRE_HOLDER } from "./ship-fire";
import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import {
  effectiveWayfarerObjects,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  isWayfarerGameplay,
  DRINKS_CABINET_DESIGN,
  KITCHEN_CUPBOARD_DESIGN,
  TOOL_CASE_DESIGN,
  WAYFARER_GAMEPLAY_OBJECTS,
  WAYFARER_STORAGE_OBJECTS,
  wayfarerStorageDesign,
} from "@sidereal/content/wayfarer-authored-gameplay";
/**
 * Storage sockets of a trusted prefab deck (cargo crates, lockers) in the ship-local game frame.
 *
 * Prefab deck objects are derived from the room grammar (`deriveInterior(...).sockets`); they
 * are presentation until an operator binds an authoritative container to one. This pure planner
 * gives each storage socket a stable key and the candidate approach points in front of (then
 * beside) the object. The server still qualifies every candidate against the current collision
 * frame and standing support before it writes a container; nothing here grants access.
 *
 * Frames: prefab plan +X fore / +Y port (m); ship-local x = -(py - oy), y = px - ox (m).
 */
import {
  deriveInterior,
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { CABIN_FURNITURE } from "@sidereal/content/cabin-furniture";
import { isQuantumTankPart } from "@sidereal/content/jump-parts";
import type { FaceNormal } from "@sidereal/content/construction-grammar";
import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import { prefabShipObjects } from "./prefab-deck-objects";

/** The place for a canister at a tank of the ship: a storage like any other piece. */
export const FUEL_TANK_PLACE = "fuel-tank.canister";
export const QUANTUM_TANK_PLACE = "quantum-tank.canister";
export const canisterPlaceOf = (componentId: string | null) =>
  componentId?.startsWith("fuel-tank.")
    ? FUEL_TANK_PLACE
    : componentId && isQuantumTankPart(componentId)
      ? QUANTUM_TANK_PLACE
      : undefined;

/** Deck-object designs that can hold an operator-bound cargo container. */
export const PREFAB_STORAGE_DESIGNS: readonly string[] = [
  "cargo.standard.medium",
  "shipyard.equipment.wall-locker",
  ...CABIN_FURNITURE.filter((piece) => piece.storage).map(({ id }) => id),
  DRINKS_CABINET_DESIGN,
  KITCHEN_CUPBOARD_DESIGN,
  TOOL_CASE_DESIGN,
  FIRE_HOLDER,
  FUEL_TANK_PLACE,
  QUANTUM_TANK_PLACE,
];

export interface PrefabCargoSocket {
  /** `<room>/<designId>` plus `#<n>` for the second and later socket of a design in a room. */
  readonly sourceId?: string;
  /** The part of the ship that it belongs to, for the place at a tank. */
  readonly mountId?: string;
  readonly key: string;
  readonly designId: string;
  readonly room: string;
  /** Footprint centre in the ship-local frame (m). */
  readonly centreM: [number, number];
  readonly facing: FaceNormal;
  /** Approach points (ship-local m), front first, nearest first. */
  readonly approachesM: readonly [number, number][];
}

/** The design of the storage a container is bound to, by its place `<instance>:<deck>:<socket key>`. */
export function storagePlaceDesign(placedObjectId: string): string | undefined {
  const key = placedObjectId.slice(placedObjectId.lastIndexOf(":") + 1);
  if (WAYFARER_STORAGE_OBJECTS.some((id) => id === key))
    return wayfarerStorageDesign(key);
  const design = /^[^/]+\/([^#]+)(?:#\d+)?$/.exec(key)?.[1];
  return design && PREFAB_STORAGE_DESIGNS.includes(design) ? design : undefined;
}

const PLAN_NORMAL: Record<FaceNormal, [number, number]> = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
};
const APPROACH_GAPS_M = [0.45, 0.6, 0.8];
/** In front of a wide piece one may also stand a little to the side of its middle. */
const WIDE_M = 1.2;
const BESIDE_MIDDLE_M = [0, 0.3, -0.3];
const FACES = ["fore", "aft", "port", "starboard"] as const;
/** Where one can stand to reach a box on the plan: in front of it first, and close to it. */
export function plansBeside(
  [cx, cy]: readonly [number, number],
  [w, h]: readonly [number, number],
  facing: FaceNormal,
  /** To the side of the middle, for a part between pipes and walls. */
  along: readonly number[] = [0],
): [number, number][] {
  return [facing, ...FACES.filter((f) => f !== facing)].flatMap((side) => {
    const [nx, ny] = PLAN_NORMAL[side],
      half = Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2);
    return along.flatMap((to) =>
      APPROACH_GAPS_M.map((gap): [number, number] => [
        cx + nx * (half + gap) - ny * to,
        cy + ny * (half + gap) + nx * to,
      ]),
    );
  });
}
/** From the plan to the frame of the ship. Micrometres keep plan decimals exact. */
export function planToShip(doc: ShipPrefabDocumentV1) {
  const [ox, oy] = prefabOrigin(doc),
    round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  return (px: number, py: number): [number, number] => [
    round(-(py - oy)),
    round(px - ox),
  ];
}

const FREEZE_CACHED =
  Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV) ||
  (typeof process !== "undefined" && process.env?.NODE_ENV !== "production");

export function freezeCachedSockets(
  sockets: readonly PrefabCargoSocket[],
): readonly PrefabCargoSocket[] {
  if (!FREEZE_CACHED) return sockets;
  for (let i = 0; i < sockets.length; i++) {
    const s = sockets[i];
    if (Object.isFrozen(s)) continue;
    Object.freeze(s.centreM);
    for (let j = 0; j < s.approachesM.length; j++)
      Object.freeze(s.approachesM[j]);
    Object.freeze(s.approachesM);
    Object.freeze(s);
  }
  return Object.freeze(sockets);
}

const NO_CATALOG = {};
const emptyFurnishingsSocketCache = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<object, Map<number, readonly PrefabCargoSocket[]>>
>();

function isEmptyRecord(record: FurnishingOverrides): boolean {
  for (const _ in record) return false;
  return true;
}

export function prefabCargoSockets(
  doc: ShipPrefabDocumentV1,
  deck: number,
  catalog?: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
): readonly PrefabCargoSocket[] {
  const emptyFurnishings = isEmptyRecord(furnishings);
  let byDeck: Map<number, readonly PrefabCargoSocket[]> | undefined;
  if (emptyFurnishings) {
    let byCatalog = emptyFurnishingsSocketCache.get(doc);
    if (!byCatalog) {
      byCatalog = new WeakMap();
      emptyFurnishingsSocketCache.set(doc, byCatalog);
    }
    const catKey = catalog ?? NO_CATALOG;
    byDeck = byCatalog.get(catKey);
    if (!byDeck) {
      byDeck = new Map();
      byCatalog.set(catKey, byDeck);
    }
    const cached = byDeck.get(deck);
    if (cached) return cached;
  }
  const local = planToShip(doc);
  const holders = catalog && deck === 0 ? fireHolders(doc, catalog) : [];
  if (isWayfarerGameplay(doc)) {
    const result =
      deck === 0
        ? [
            ...WAYFARER_STORAGE_OBJECTS.filter(
              (id) => !furnishings[id]?.deleted,
            ).map((id) => {
              const effective = effectiveWayfarerObjects(furnishings);
              const o = (
                isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc)
                  ? wayfarerAccessObjects(effective)
                  : effective
              ).find((row) => row.object === id)!;
              const cx = (o.min[0] + o.max[0]) / 2,
                cy = (o.min[1] + o.max[1]) / 2;
              const approachesM: [number, number][] = [];
              for (const [nx, ny] of [
                [0, -1],
                [0, 1],
                [-1, 0],
                [1, 0],
              ])
                for (const gap of APPROACH_GAPS_M) {
                  const half =
                    (Math.abs(nx) * (o.max[0] - o.min[0]) +
                      Math.abs(ny) * (o.max[1] - o.min[1])) /
                    2;
                  for (const along of [0, -0.3, 0.3])
                    approachesM.push(
                      local(
                        cx + nx * (half + gap) + ny * along,
                        cy + ny * (half + gap) - nx * along,
                      ),
                    );
                }
              return {
                key: id,
                designId: wayfarerStorageDesign(id),
                room: o.room ?? "hall",
                centreM: local(cx, cy),
                facing: "starboard" as const,
                approachesM,
              };
            }),
            ...holders,
          ]
        : [];
    if (byDeck) {
      const frozen = freezeCachedSockets(result);
      byDeck.set(deck, frozen);
      return frozen;
    }
    return result;
  }
  const seen = new Map<string, number>();
  const out: PrefabCargoSocket[] = [];
  const counts = new Map<string, number>();
  for (const s of deriveInterior(doc, deck, catalog).sockets) {
    const index = counts.get(s.room) ?? 0,
      sourceId = s.room + ":" + index;
    counts.set(s.room, index + 1);
    const offset =
      s.designId === "cargo.standard.medium"
        ? furnishings[sourceId]
        : undefined;
    if (!PREFAB_STORAGE_DESIGNS.includes(s.designId)) continue;
    const base = `${s.room}/${s.designId}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (offset?.deleted) continue;
    const cx = s.at[0] + s.size[0] / 2 + (offset?.dx ?? 0),
      cy = s.at[1] + s.size[1] / 2 + (offset?.dy ?? 0),
      wide = PLAN_NORMAL[s.facing][0] ? s.size[1] : s.size[0];
    out.push({
      sourceId,
      key: n ? `${base}#${n}` : base,
      designId: s.designId,
      room: s.room,
      centreM: local(cx, cy),
      facing: s.facing,
      approachesM: plansBeside(
        [cx, cy],
        s.size,
        s.facing,
        wide < WIDE_M ? undefined : BESIDE_MIDDLE_M,
      ).map((at) => local(...at)),
    });
  }
  if (catalog && deck === 0)
    for (const o of prefabShipObjects(doc, catalog)) {
      const designId =
        o.attach === "interior" ? canisterPlaceOf(o.componentId) : undefined;
      if (!designId) continue;
      const middle: [number, number] = [
          (o.min[0] + o.max[0]) / 2,
          (o.min[1] + o.max[1]) / 2,
        ],
        facing = o.front ?? "fore";
      out.push({
        ...{ key: `${o.sourceId}/${designId}`, mountId: o.sourceId, designId },
        ...{ room: o.room ?? "", centreM: local(...middle), facing },
        approachesM: plansBeside(
          middle,
          [o.max[0] - o.min[0], o.max[1] - o.min[1]],
          facing,
          [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9],
        ).map((at) => local(...at)),
      });
    }
  const result = out.concat(holders);
  if (byDeck) {
    const frozen = freezeCachedSockets(result);
    byDeck.set(deck, frozen);
    return frozen;
  }
  return result;
}
