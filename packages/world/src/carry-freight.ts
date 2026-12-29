/** A loose load has one location: a salvage marker outside, a station slot, or a carrier. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { EVA, rightOf } from "@sidereal/sim/eva";
import { CARRY_REACH_M } from "@sidereal/sim/carry-load";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  crateCentre,
  cargoGridHint,
  freeFloorSpot,
  STATION_CARGO,
} from "@sidereal/sim/station-cargo";
import {
  stationDeckId,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { crateInStationBeam } from "./cargo-in-beam";
import { floorCrates, placeAtStation } from "./station-cargo";
import {
  fitsStationStairs,
  stationReach,
  type StationPlace,
} from "./station-visit";
import { spaceObserver } from "./shared-world-views";
import { releaseTractorBeamForCharacter } from "./tractor-beam";
import { counterTakes } from "./station-shops";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Body = NonNullable<
  ReturnType<Context["db"]["evaBody"]["characterId"]["find"]>
>;
type Load = NonNullable<
  ReturnType<Context["db"]["crewCarry"]["characterId"]["find"]>
>;
function fail(reason: string): never {
  throw new SenderError(reason);
}

// Concurrent releases can start with the same sequence of UUIDs (#3022).
function freeMarkerId(ctx: Context, kind: string) {
  const markers = ctx.db.salvageContainer;
  for (let tries = markers.count(); tries >= 0n; tries--) {
    const id = `load:${kind}:${ctx.newUuidV4()}`;
    if (!markers.id.find(id)) return id;
  }
  return fail("Could not release the load");
}

export function floatFreight(ctx: Context, body: Body, row: Load) {
  // Clear the floating suit, still within reach of the same hand.
  const { systemId } = body,
    [dx, dy] = rightOf(body.heading),
    reach = CARRY_REACH_M - EVA.bodyRadiusM,
    x = body.x + dx * reach,
    y = body.y + dy * reach,
    { cellX, cellY } = spatialCell({ x, y });
  // A new marker per release rejects a late catch from an earlier one. The
  // container itself never changes id, even when it is empty. The schedule
  // accounts for every pile, including ones that will never come due.
  const pile = ctx.db.salvageContainer.insert({
    id: freeMarkerId(ctx, row.kind),
    kind: "loot_crate",
    sourceId: "",
    sourceName:
      row.kind === "crate"
        ? cargoContainerSpec(row.look)!.displayName
        : "Freight",
    systemId,
    x,
    y,
    cellX: BigInt(cellX),
    cellY: BigInt(cellY),
    shipId: "",
    deckId: "",
    containerId: row.subjectId,
    revision: 1n,
    expiresMicros: (1n << 64n) - 1n,
    theme: "",
    debris: "",
  });
  ctx.db.salvageExpirySchedule.insert({
    salvageId: pile.id,
    expiresMicros: pile.expiresMicros,
  });
}

export function catchFreight(ctx: Context, body: Body, id: string) {
  const { db } = ctx,
    pile = db.salvageContainer.id.find(id);
  if (
    !pile ||
    !id.startsWith("load:") ||
    pile.systemId !== body.systemId ||
    Math.hypot(pile.x - body.x, pile.y - body.y) > CARRY_REACH_M ||
    !spaceObserver(ctx)?.sees(pile)
  )
    fail("Move closer to the load");
  if (
    db.shipSalvageBeam.salvageId.find(id) ||
    db.shipSalvageDrone.salvageId.find(id)
  )
    fail("A ship has hold of it");
  for (const link of db.tractorBeamLink.by_target.filter([
    "salvage_container",
    id,
  ]))
    if (link.active && link.characterId !== body.characterId)
      fail("Someone else has hold of it");
  releaseTractorBeamForCharacter(ctx, body.characterId);
  db.salvageExpirySchedule.salvageId.delete(id);
  db.salvageContainer.id.delete(id);
  return pile;
}

export function takeStationCrate(
  ctx: Context,
  place: StationPlace,
  id: string,
) {
  if (!fitsStationStairs(ctx, place.visit.characterId, "loaded"))
    fail("Move clear of the steps to lift the crate");
  const { db } = ctx,
    stored = db.stationCrate.containerId.find(id),
    crate = db.shipCargoContainer.id.find(id);
  if (
    place.hangarId ||
    !stored ||
    !stored.owner.isEqual(ctx.sender) ||
    !crate ||
    crate.shipId !== place.stationId ||
    stored.stationId !== place.stationId ||
    stored.place === "lift" ||
    crateInStationBeam(db, id) ||
    db.stationCargoRelease.containerId.find(id) ||
    crate.deckId !== stationDeckId(place.stationId, place.deck)
  )
    fail("Choose your own crate on this deck");
  const rect =
    stored.place === "store" &&
    place.station.plan.cargoBays?.find((b) => b.id === stored.bayId)?.store
      .rect;
  const [x, y] = rect
    ? [
        Math.min(rect[2], Math.max(rect[0], place.x)),
        Math.min(rect[3], Math.max(rect[1], place.y)),
      ]
    : crateCentre(crate);
  if (!stationReach(ctx, place, { deck: place.deck, x, y }, CARRY_REACH_M))
    fail("Move closer to your crate");
  db.stationCrate.containerId.delete(id);
}

export function stationLanding(ctx: Context, place: StationPlace, row: Load) {
  const { plan } = place.station;
  const zones = (plan.cargoBays ?? [])
    .flatMap((bay) =>
      [false, true].map((store) => {
        const rect = store ? bay.store.rect : bay.landing,
          deck = store
            ? plan.rooms.find((r) => r.id === bay.store.room)!.deck
            : stationDockDeck(plan),
          x = Math.max(rect[0], Math.min(rect[2], place.x)),
          y = Math.max(rect[1], Math.min(rect[3], place.y));
        return {
          bay,
          store,
          rect,
          deck,
          x,
          y,
          d: Math.hypot(x - place.x, y - place.y),
        };
      }),
    )
    .sort((a, b) => a.d - b.d);
  const near = zones.find(
    (zone) =>
      !place.hangarId &&
      zone.d <= CARRY_REACH_M &&
      stationReach(ctx, place, zone, CARRY_REACH_M),
  );
  if (near) return { ...near, counter: false };
  // A shop can accept the load for storage, but no sale takes place without a separate order.
  if (counterTakes(ctx, row.characterId, row.subjectId)) {
    const store = zones.find((z) => z.store);
    if (store || row.kind === "item")
      return { ...store, x: place.x, y: place.y, counter: true };
  }
  fail(cargoGridHint(plan, place));
}

export function putStationCrate(
  ctx: Context,
  place: StationPlace,
  id: string,
  zone: ReturnType<typeof stationLanding>,
  turns: number,
) {
  const { stationId } = place,
    { plan } = place.station,
    crate = ctx.db.shipCargoContainer.id.find(id);
  const { bay, store, deck, rect } = zone;
  if (
    !crate ||
    !bay ||
    deck === undefined ||
    !rect ||
    !Number.isInteger(turns) ||
    turns < 0 ||
    turns > 3
  )
    fail("Choose a cargo grid");
  const occupied = [
    ...ctx.db.stationCrate.by_owner.filter(ctx.sender),
    ...ctx.db.stationCargoRelease.by_owner.filter(ctx.sender),
  ].filter((c) => c.stationId === stationId).length;
  if (occupied >= STATION_CARGO.storeLimit)
    fail("Your store at this station is full");
  const spot = freeFloorSpot(
    rect,
    floorCrates(ctx, stationId, plan, deck),
    crate.sizeClass,
    store ? STATION_CARGO.storeGapM : STATION_CARGO.landingGapM,
    [zone.x, zone.y],
    turns,
  );
  if (!spot) fail("That grid is full. Try another cargo bay");
  const slot = { ...spot, sizeClass: crate.sizeClass },
    [x, y] = crateCentre(slot);
  if (!zone.counter && !stationReach(ctx, place, { deck, x, y }, CARRY_REACH_M))
    fail("Move closer to the free part of the cargo grid");
  placeAtStation(ctx, stationId, crate, deck, slot);
  ctx.db.stationCrate.insert({
    containerId: id,
    stationId,
    bayId: bay.id,
    owner: ctx.sender,
    place: store ? "store" : "landing",
    liftId: "",
    down: false,
    readyMicros: ctx.timestamp.microsSinceUnixEpoch + STATION_CARGO.restMicros,
    revision: 1n,
  });
}
