/**
 * Building parts onto a station that is in use, and taking parts away (landing pads on Keystone).
 * Ships at their berths, people, things on the floor and production lines stay where they are, because
 * the parts they are in do not change. What goes must be empty, and where something is built no ship or
 * person may be in the way.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { worldToStation } from "@sidereal/sim/station-docking";
import { stationPartsChange } from "@sidereal/sim/station-parts-change";
import {
  readStationDeckId,
  stationToWing,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsIn } from "./ship-motion";
import { stationStructureFor } from "./station-plans";
import { ALL_HANGARS, stationPeople } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
type Placed = Omit<Host, "revision" | "updatedMicros">;
type Point = [number, number];
const fail = (message: string): never => {
  throw new SenderError(message);
};
/** Room for a person in a suit (m). */
const BODY_M = 1;

function distanceToRoom(
  { plan }: CompiledStation,
  room: { wing: string; rect: readonly number[] },
  at: Point,
) {
  const [x, y] = stationToWing(
      plan.wings.find(({ id }) => id === room.wing)!,
      at,
    ),
    [x0, y0, x1, y1] = room.rect as [number, number, number, number];
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
}

/**
 * True when a station gets another plan in which every part that stays is the same: then it may change
 * while it is in use. False when it is another kind of change. Fails when something is in the way.
 */
export function partsMayChange(ctx: Context, old: Placed, next: Placed) {
  if (
    old.planId !== next.planId ||
    old.planRevision === next.planRevision ||
    old.systemId !== next.systemId ||
    old.x !== next.x ||
    old.y !== next.y ||
    old.heading !== next.heading
  )
    return false;
  const { db } = ctx,
    { stationId } = old,
    before = stationStructureFor(db, old),
    after = stationStructureFor(db, next),
    change = before && after && stationPartsChange(before, after);
  if (!change) return false;
  const { built, gone } = change,
    lost = new Map(gone.rooms.map((room) => [room.id, room])),
    links = new Set(gone.links.map(({ id }) => id)),
    berths = new Set(gone.berths.map(({ id }) => id)),
    lostAt = (deck: number, x: number, y: number) =>
      lost.get(before.roomAt(deck, x, y)?.id ?? "");

  for (const claim of db.stationBerthClaim?.by_station.filter(stationId) ?? [])
    if (berths.has(claim.berthId) || berths.has(claim.wantedBerthId))
      fail(
        `${db.ship.id.find(claim.shipId)?.name ?? "A ship"} is at berth ${claim.berthId || claim.wantedBerthId} or on its way there`,
      );
  for (const { body, visit, deck, x, y } of stationPeople(
    ctx,
    stationId,
    ALL_HANGARS,
  )) {
    const room = lostAt(deck, x, y);
    if (room || links.has(visit.linkId))
      fail(`${body.name} is in ${room?.name ?? "a lift or on stairs"}`);
  }
  if (lost.size) {
    const things = (deckId: string, x: number, y: number) => {
      const place = readStationDeckId(deckId),
        room = place && lostAt(place.deck, x, y);
      if (room) fail(`Something still lies in ${room.name}`);
    };
    for (const box of db.inventoryContainer.by_ship.filter(stationId)) {
      const binding = db.storageBinding.containerId.find(box.id),
        lies = binding && readGroundPlacement(binding.placementId);
      if (lies?.version === 2) things(lies.deckId, box.localX, box.localY);
    }
    for (const pile of db.salvageContainer?.by_ship.filter(stationId) ?? [])
      things(pile.deckId, pile.x, pile.y);
    for (const line of db.factoryLine?.by_instance.filter(stationId) ?? [])
      // Its corner is on the edge of a tile.
      things(line.deckId, line.x + 0.5, line.y + 0.5);
  }

  if (built.length) {
    const near = (at: { x: number; y: number }, clearM: number) => {
      const point = worldToStation(next, [at.x, at.y]);
      return built.find((room) => distanceToRoom(after, room, point) < clearM);
    };
    const held = new Set(
      [...(db.stationBerthClaim?.by_station.filter(stationId) ?? [])]
        .filter(
          ({ phase }) => !["hold", "assigned", "departing"].includes(phase),
        )
        .map(({ shipId }) => shipId),
    );
    for (const motion of shipMotionsIn(db, next.systemId)) {
      // The clamps hold these, and their berth has not changed.
      if (held.has(motion.shipId)) continue;
      const room = near(
        motion,
        shipPrefabBinding(db, motion.shipId)?.eva.radiusM ?? 0,
      );
      if (room)
        fail(
          `${db.ship.id.find(motion.shipId)?.name ?? "A ship"} is where ${room.name} will be`,
        );
    }
    for (const body of db.evaBody.iter()) {
      const room =
        body.systemId === next.systemId ? near(body, BODY_M) : undefined;
      if (room)
        fail(
          `${db.character.id.find(body.characterId)?.name ?? "Somebody"} is where ${room.name} will be`,
        );
    }
  }
  return true;
}
