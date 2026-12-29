import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  stationDeckElevation,
  stationDeckId,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { stationHolders } from "@sidereal/sim/station-holders";
import {
  EXTINGUISHER,
  FIRE_HOLDER,
  type FireSceneRow,
} from "@sidereal/sim/ship-fire";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import { insertShipStock } from "./ship-cargo-operator";
import { itemDefinitions } from "./item-definitions";
import { stationSight, type StationPlace } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
const key = (stationId: string, index: number) =>
  `wall:${stationId}:${index}/${FIRE_HOLDER}`;
/** A real shared stock. Leaving and coming back never fills it. */
export function fitStationHolders(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
) {
  const { db } = ctx;
  for (const [index, spot] of stationHolders(station).entries()) {
    const containerId = key(stationId, index);
    if (db.inventoryContainer.id.find(containerId)) continue;
    const { width, height, maxMassKg, policy } = FITTED_STORAGE[FIRE_HOLDER]!;
    const root = db.inventoryContainer.insert({
      id: containerId,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Fire extinguisher",
      width,
      height,
      maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: stationId,
      localX: spot.x,
      localY: spot.y,
      carried: false,
    });
    const scope = db.inventoryContainerScope.insert({
      containerId,
      rootContainerId: containerId,
      revision: 1n,
      rootKind: "instance",
      rootCharacterId: "",
      instanceId: stationId,
      deckId: stationDeckId(stationId, spot.deck),
      placedObjectId: containerId,
      instanceRevision: 1n,
      definitionRevision: FIRE_HOLDER,
      accessX: spot.x + spot.dx * 0.75,
      accessY: spot.y + spot.dy * 0.75,
      accessZ: stationDeckElevation(station.plan, spot.deck),
      lifecycle: "active",
    });
    db.inventoryContainerSlotPolicy.insert({
      containerId,
      instanceId: stationId,
      fixtureKind: policy.fixtureKind,
      policyJson: JSON.stringify(policy),
      revision: 1n,
    });
    db.stationContainerPolicy.insert({
      containerId,
      stationId,
      roomId: spot.roomId,
      transferPolicy: "free",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      revision: 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    insertShipStock(ctx, itemDefinitions(ctx), root, scope, [
      { definitionId: EXTINGUISHER, x: 0, y: 0, rotated: false, quantity: 1 },
    ]);
  }
}
export function visibleStationHolders(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
  place: StationPlace,
): Required<FireSceneRow>[] {
  const { station, stationId, deckId } = place,
    sight = stationSight(ctx, place),
    rows: Required<FireSceneRow>[] = [];
  for (const [index, spot] of stationHolders(station).entries()) {
    const { deck, roomId, x, y, dx, dy } = spot;
    if (deck !== place.deck || !sight.seesRoom(roomId)) continue;
    const id = key(stationId, index);
    if (!ctx.db.inventoryContainer.id.find(id)) continue;
    const bottle = [...ctx.db.inventoryItem.by_container.filter(id)][0];
    rows.push({
      variant: station.plan.id === "nelcynda" ? "old" : "",
      amount: bottle
        ? (ctx.db.weaponEnergy.itemId.find(bottle.id)?.energy ?? 1)
        : 0,
      id,
      stationId,
      shipId: "",
      deckId,
      roomId,
      x,
      y,
      dx,
      dy,
      kind: "holder",
      strength: bottle ? 1 : 0,
      characterId: "",
    });
  }
  return rows;
}
