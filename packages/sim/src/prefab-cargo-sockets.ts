import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import {
  effectiveWayfarerObjects,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  isWayfarerGameplay,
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
import type { FaceNormal } from "@sidereal/content/construction-grammar";
import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import { SHIP_MAGAZINE_DESIGNS } from "./ship-magazine";

/** Deck-object designs that can hold an operator-bound cargo container. */
export const PREFAB_STORAGE_DESIGNS: readonly string[] = [
  "cargo.standard.medium",
  "shipyard.equipment.wall-locker",
  ...CABIN_FURNITURE.filter((piece) => piece.storage).map(({ id }) => id),
];

export interface PrefabCargoSocket {
  /** `<room>/<designId>` plus `#<n>` for the second and later socket of a design in a room. */
  sourceId?: string;
  key: string;
  designId: string;
  room: string;
  /** Footprint centre in the ship-local frame (m). */
  centreM: [number, number];
  facing: FaceNormal;
  /** Approach points (ship-local m), front first, nearest first. */
  approachesM: [number, number][];
}

/** The design of the storage a container is bound to, by its place `<instance>:<deck>:<socket key>`. */
export function storagePlaceDesign(placedObjectId: string): string | undefined {
  const key = placedObjectId.slice(placedObjectId.lastIndexOf(":") + 1);
  if (WAYFARER_STORAGE_OBJECTS.some((id) => id === key))
    return wayfarerStorageDesign(key);
  const design = /^[^/]+\/([^#]+)(?:#\d+)?$/.exec(key)?.[1];
  return design &&
    (PREFAB_STORAGE_DESIGNS.includes(design) ||
      SHIP_MAGAZINE_DESIGNS.includes(design))
    ? design
    : undefined;
}

const PLAN_NORMAL: Record<FaceNormal, [number, number]> = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
};
const APPROACH_GAPS_M = [0.45, 0.6, 0.8];
const FACES = ["fore", "aft", "port", "starboard"] as const;
/** Where one can stand to reach a box on the plan: in front of it first, and close to it. */
export function plansBeside(
  [cx, cy]: readonly [number, number],
  [w, h]: readonly [number, number],
  facing: FaceNormal,
): [number, number][] {
  return [facing, ...FACES.filter((f) => f !== facing)].flatMap((side) => {
    const [nx, ny] = PLAN_NORMAL[side],
      half = Math.abs(nx) * (w / 2) + Math.abs(ny) * (h / 2);
    return APPROACH_GAPS_M.map((gap): [number, number] => [
      cx + nx * (half + gap),
      cy + ny * (half + gap),
    ]);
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

export function prefabCargoSockets(
  doc: ShipPrefabDocumentV1,
  deck: number,
  catalog?: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
): PrefabCargoSocket[] {
  const local = planToShip(doc);
  if (isWayfarerGameplay(doc))
    return deck === 0
      ? WAYFARER_STORAGE_OBJECTS.filter((id) => !furnishings[id]?.deleted).map(
          (id) => {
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
          },
        )
      : [];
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
    const cx = s.at[0] + s.size[0] / 2 + (offset?.dx ?? 0),
      cy = s.at[1] + s.size[1] / 2 + (offset?.dy ?? 0);
    out.push({
      sourceId,
      key: n ? `${base}#${n}` : base,
      designId: s.designId,
      room: s.room,
      centreM: local(cx, cy),
      facing: s.facing,
      approachesM: plansBeside([cx, cy], s.size, s.facing).map((at) =>
        local(...at),
      ),
    });
  }
  return out;
}
