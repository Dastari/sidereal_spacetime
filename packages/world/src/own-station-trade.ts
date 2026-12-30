import { retireStationPassages } from "./station-sight-changes";
import { homePadId } from "@sidereal/content/home-pad";
import { padInstalled } from "./home-pad-power";
import { stationTank } from "./jump-drive-parts";
import { fitFirstCrate } from "./first-cargo";
import { itemKey, stockId, stockGrade } from "@sidereal/content/material-stock";
/** Deploy one freight core. A yard can take an existing station back for scrap. */
import {
  bumpShipContainerRevision,
  scheduleQueueWake,
} from "./ship-build-queue";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { isShipLockedInTransit } from "./gate-hold";
import type { BuildQueueStep } from "@sidereal/sim/ship-build-queue";
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { CORE_UNFOLDING, OWN_STATION } from "@sidereal/content/own-station";
import { STATION_CORE_PLAN } from "@sidereal/content/prefabs";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import {
  HULL_NAME,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  roundStationPlace,
  stationPlaceProblem,
  type StationBlock,
} from "@sidereal/sim/own-station";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { lookProblem, shipLookOf, withLook } from "@sidereal/sim/ship-look";
import { gateRadiusM } from "@sidereal/sim/jump-gate";
import { stationHullModel } from "@sidereal/sim/station-hull";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_REFUSAL_TEXT,
} from "@sidereal/sim/station-shops";
import { yardIntake } from "@sidereal/sim/station-yard";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { activeCharacterFor } from "./active-character";
import { rockInCircle } from "./asteroid-fields";
import { crateSealed } from "./cargo-in-beam";
import { canAccessShipCargo, connectedActor } from "./cargo-containers";
import { builtShipCatalog, currentComponentCatalog } from "./component-catalog";
import { forgetMoments, shipRows, takeRows } from "./developer-rows";
import { shipsDockedTo } from "./eva-docking";
import { LINE_ABOARD } from "./factory-floor-space";
import { containerName, gridStorageOf, otherStorageOf } from "./grid-storage";

import type world from "./index";
import {
  ownStationKnownTo,
  ownStationsOf,
  ownStationRadiusM,
  ownStationsIn,
} from "./own-station";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { ammoBoxes, removeItem } from "./ship-ammo-stores";
import { keepFromShip, publishExterior } from "./ship-build";
import { issueMissingStorage } from "./ship-cargo-operator";
import { shipBuildId } from "./ship-feature-qualification";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import { keepFreight } from "./station-freight";
import { moveStock, shopPurse, stockedShelves } from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import {
  requireOpen,
  requireShelves,
  servedAt,
  stationOfShopInView,
  type ReadContext,
} from "./station-shops";
import { hasPlaceForShip, SYSTEM_FULL } from "./station-yard";
import { gateKnownTo, lookOf } from "./transit-gate";
import { changeMoney } from "./wallet";
import { ownGoodsOn, used, wipeMounts } from "./yard-sale";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ReadContext, "db">;
type Actor = ReturnType<typeof connectedActor>;

function fail(message: string): never {
  throw new SenderError(message);
}

/** The farthest point of its hull from its middle, rounded up (m). */
const HALF_M = 18;

/** What a station of one's own keeps away from. `secret`: things that this player does not know of. */
function blocksAround(
  { db }: Reader,
  systemId: string,
  owner: ReadContext["sender"],
): { blocks: StationBlock[]; secret: StationBlock[] } {
  const blocks: StationBlock[] = [],
    secret: StationBlock[] = [];
  const add = (
    known: boolean,
    name: string,
    { x, y }: { x: number; y: number },
    radiusM: number,
  ) =>
    (known ? blocks : secret).push({
      ...{ name: known ? name : "something there", x, y },
      radiusM: Math.ceil(radiusM + OWN_STATION.clearM + HALF_M),
    });
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    const station = host.stage !== "off" && stationStructureFor(db, host);
    if (station)
      add(
        stationKnownTo(db, host, owner),
        host.name || "a station",
        host,
        stationHullModel(station).radiusM,
      );
  }
  for (const gate of db.transitGateStructure.by_system.filter(systemId))
    add(
      gateKnownTo(db, gate, lookOf(gate), owner),
      gate.name || "a jump gate",
      gate,
      gateRadiusM(lookOf(gate)),
    );
  for (const { shipId, motion } of ownStationsIn(db, systemId))
    add(
      ownStationKnownTo(db, shipId, owner),
      db.ship.id.find(shipId)?.name ?? "another station",
      motion,
      ownStationRadiusM(db, shipId),
    );
  // A nearby charted station does not reveal an undiscovered platform.
  for (const { shipId, x, y } of db.defensePlatformBerth.iter())
    if (db.shipPlace?.shipId.find(shipId)?.systemId === systemId)
      add(
        false,
        db.ship.id.find(shipId)?.name ?? "a gun platform",
        { x, y },
        20,
      );
  return { blocks, secret };
}

const PLACE_SHIP_CLEAR_M = 60;
/** Why it cannot stand there now, with everything that the server knows. */
function placeProblem(
  ctx: Context,
  host: { systemId: string; x: number; y: number },
  at: { x: number; y: number },
): string | undefined {
  const { db } = ctx,
    { blocks, secret } = blocksAround(ctx, host.systemId, ctx.sender),
    problem = stationPlaceProblem(at, host, blocks);
  if (problem) return problem;
  if (stationPlaceProblem(at, host, secret))
    return "Choose another place for the core";
  for (const ship of shipMotionsIn(db, host.systemId))
    if (Math.hypot(ship.x - at.x, ship.y - at.y) < HALF_M + PLACE_SHIP_CLEAR_M)
      return "Choose another place for the core";
  if (rockInCircle(db, host.systemId, at, HALF_M + 40))
    return "Choose another place for the core";
  return undefined;
}

const NAME_TEXT = "2 to 16 letters, digits, spaces, dots or dashes";
function packedCore({ db }: Reader, shipId: string) {
  for (const { container } of gridStorageOf(db, shipId)) {
    for (const item of db.inventoryItem.by_container.filter(container.id))
      if (
        item.definitionId === "station-core" &&
        item.quantity === 1 &&
        !item.equipmentSlot &&
        !oneOfAKind({ db }, item)
      )
        return item;
  }
}

export function placeStationCore(
  ctx: Context,
  args: {
    shipId: string;
    systemId: string;
    x: number;
    y: number;
    name: string;
    operationId: string;
  },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { shipId, systemId, x, y } = args,
    name = args.name.trim();
  const operationId = "station-core:" + args.operationId,
    request = JSON.stringify([shipId, systemId, x, y, name]),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const seat = db.station.shipId.find(shipId),
    host = shipMotionOf(db, shipId);
  if (
    !shipId ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    seat.occupantId !== actor.id ||
    !host ||
    host.systemId !== systemId ||
    isShipLockedInTransit(db, shipId)
  )
    fail("Take the helm in this system first");
  if (
    !canAccessShipCargo(ctx, shipId, actor, ctx.timestamp.microsSinceUnixEpoch)
  )
    fail("You need cargo access");
  const core = packedCore(ctx, shipId);
  if (!core) fail("Load a station core on the cargo grid first");
  if (!hasPlaceForShip(ctx, systemId)) fail(SYSTEM_FULL);
  if (name.length < 2 || !HULL_NAME.test(name.toUpperCase()))
    fail(`A station needs a name of ${NAME_TEXT}`);
  const at = roundStationPlace({ x, y }),
    wrong = placeProblem(ctx, host, at);
  if (wrong) fail(wrong);
  removeItem(ctx, core.id);
  bumpShipContainerRevision(ctx, core.containerId);
  markShipFlightDirty(ctx, shipId);
  const stationId = installAnchoredStation(
    ctx,
    actor,
    STATION_CORE_PLAN,
    name,
    systemId,
    at,
    operationId,
  );
  const now = ctx.timestamp.microsSinceUnixEpoch,
    seconds = OWN_STATION.unfoldSeconds,
    finish = now + BigInt(Math.round(seconds * 1e6));
  const step: BuildQueueStep = {
    kind: "install",
    label: CORE_UNFOLDING,
    commands: [],
    units: 8,
    workSeconds: seconds,
    durationMicros: String(finish - now),
    materialBill: {},
    backBill: {},
    targetLocal: [0, 0, 1],
  };
  db.shipBuildQueue.insert({
    shipId: stationId,
    characterId: actor.id,
    stationId: "",
    operationId,
    droneTier: "station",
    droneCount: 1,
    targetDocumentJson: "",
    stepsJson: JSON.stringify([step]),
    currentStep: 0,
    stepStartedMicros: now,
    stepFinishesMicros: finish,
    workSecondsUsed: 0,
    reservedJson: "{}",
    spentJson: "{}",
    craftedJson: "[]",
    status: "active",
    statusReason: "",
    materialsRevision: SHIP_MATERIALS_REVISION,
    createdMicros: now,
    revision: 1n,
    heldJson: "",
    newShipJson: "",
    boughtJson: "",
  });
  scheduleQueueWake(ctx, stationId, finish);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "station-core",
    request,
    targetId: stationId,
    creditsDelta: 0n,
    resultingRevision: 1n,
  });
}

/** Install a server-authored station on the same authority path as a prefab ship. */
export function installAnchoredStation(
  ctx: Context,
  actor: Actor,
  plan: ShipPrefabDocumentV1,
  name: string,
  systemId: string,
  at: { x: number; y: number },
  operationId: string,
) {
  const { db } = ctx;
  const pin = currentComponentCatalog(ctx).revision,
    look = {
      ...shipLookOf(plan),
      name: name.toUpperCase(),
    },
    ugly = lookProblem(plan, look, shipBuildCatalogFor(pin));
  if (ugly) fail(ugly);
  const design = withLook(plan, look);

  const { shipId } = installPrefabShip(
    ctx,
    actor,
    {
      ...{ prefabId: plan.id, name },
      pose: { kind: "at", systemId, ...at, heading: 0 },
    },
    {
      template: trustedPrefabTemplateFor(
        design,
        builtShipCatalog(ctx, pin, design),
      ),
      boardActor: false,
    },
  );
  const now = ctx.timestamp.microsSinceUnixEpoch,
    instance = db.constructionInstance.id.find(shipId)!;
  // The server has built it itself: that is what docking and passes ask for (`shipFeatureQualified`).
  db.shipBuild.insert({
    id: shipBuildId(shipId, instance.revision),
    ...{ shipId, blueprintSha256: instance.blueprintSha256, stationId: shipId },
    ...{ characterId: actor.id, operationId, commands: "[]" },
    parts: JSON.stringify({ own: {}, bought: [], back: {} }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    ...{ credits: 0n, createdMicros: now },
  });
  db.ownStation.insert({
    ...{ shipId, characterId: actor.id, ownerName: actor.name },
    ...{ soldBy: "", createdMicros: now, padReserveSpent: false },
  });
  stationTank(ctx, shipId);
  issueMissingStorage(ctx, shipId, true);
  fitFirstCrate(ctx, shipId);
  publishExterior(ctx, shipId, design);

  return shipId;
}

// -------------------------------------------------------------------------- sale

/** Every storage aboard but the rounds in guns and magazines, which `ownGoodsOn` counts. */
export function storagesOn({ db }: Reader, shipId: string) {
  const rounds = new Set(ammoBoxes(db, shipId).values());
  const boxes = new Map(
    [
      ...gridStorageOf(db, shipId).map(({ container }) => container),
      ...otherStorageOf(db, shipId),
      ...[...db.inventoryContainer.by_ship.filter(shipId)].filter(
        ({ carried, parentItemId }) => !carried && !parentItemId,
      ),
    ].map((box) => [box.id, box]),
  );
  return [...boxes.values()].filter(({ id }) => !rounds.has(id));
}
/** Goods are alike and can wait at the Freight exchange. Something that is one of a kind cannot: gear
 * with a roll of its own, what is bound to somebody or lent, and a bag with things in it. */
function oneOfAKind(
  { db }: Reader,
  item: { id: string; definitionId: string },
): boolean {
  return (
    !!db.itemRoll?.itemId.find(item.id) ||
    !!db.itemBinding?.itemId.find(item.id) ||
    !!db.armouryCopy?.itemId.find(item.id) ||
    !!db.inventoryItemPin.itemId.find(item.id)?.source.startsWith("lent:") ||
    [...db.inventoryContainer.by_parent_item.filter(item.id)].some(
      (bag) => [...db.inventoryItem.by_container.filter(bag.id)].length > 0,
    )
  );
}

/** Why the yard does not take the station back now. Undefined: it does. */
function saleProblem(ctx: Reader, shipId: string): string | undefined {
  const { db } = ctx,
    owner = db.ownStation.shipId.find(shipId),
    many = owner ? ownStationsOf(db, owner.characterId).length > 1 : false,
    stationLabel = many
      ? (db.ship.id.find(shipId)?.name ?? "that station")
      : "your station";
  if (
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length ||
    db.station.shipId.find(shipId)?.occupantId ||
    [...db.evaBody.by_anchor.filter(shipId)].length ||
    [...db.evaAirlockCycle.by_ship.filter(shipId)].length ||
    [...db.constructionPassengerVisit.by_ship.filter(shipId)].length
  )
    return `Somebody is still in ${stationLabel}`;
  if (
    [...db.shipCargoContainer.by_ship.filter(shipId)].some(({ id }) =>
      crateSealed(db, id),
    )
  )
    return "A sealed crate that belongs to somebody else is still in it. Deliver it first";
  if (shipsDockedTo(db, shipId)) return "A ship is still docked to it";
  if (padInstalled(db, shipId)) {
    const id = homePadId(shipId);
    if (
      [...db.stationBerthClaim.by_station.filter(id)].length ||
      [...db.stationVisit.by_station.filter(id)].length ||
      [...db.inventoryContainer.by_ship.filter(id)].length ||
      [...db.salvageContainer.by_ship.filter(id)].length ||
      [...db.factoryLine.by_instance.filter(id)].length
    )
      return "Empty the landing bay and hangar first";
  }
  if (
    db.shipBuildQueue?.shipId.find(shipId) ||
    (owner &&
      [...db.shipBuildQueue.by_character.filter(owner.characterId)].some(
        (q) => q.stationId === shipId && q.newShipJson,
      ))
  )
    return "Drones are at work on it. Wait, or stop them first";
  if ([...db.factoryLine.by_instance.filter(shipId)].length)
    return LINE_ABOARD[0]!.toUpperCase() + LINE_ABOARD.slice(1);
  const own = storagesOn(ctx, shipId).flatMap((box) => {
    if (box.amountLitres > 0) return [`liquid in ${containerName(db, box)}`];
    return [...db.inventoryItem.by_container.filter(box.id)]
      .filter((item) => oneOfAKind(ctx, item))
      .map(
        ({ definitionId }) =>
          `${inventoryDefinition(definitionId).name} in ${containerName(db, box)}`,
      );
  });
  if (own.length)
    return `Take along what cannot wait at the Freight exchange: ${own.slice(0, 4).join(", ")}${own.length > 4 ? ` and ${own.length - 4} more` : ""}`;
  return undefined;
}

export function sellOwnStation(
  ctx: Context,
  args: { shipId: string; expectedCredits: bigint; operationId: string },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    own = args.shipId ? db.ownStation.shipId.find(args.shipId) : undefined,
    operationId = `own-station-sell:${args.operationId}`,
    request = JSON.stringify([args.shipId, args.expectedCredits.toString()]),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  if (
    !own ||
    own.characterId !== actor.id ||
    !db.ship.id.find(own.shipId)?.owner.isEqual(actor.owner)
  )
    fail(
      ownStationsOf(db, actor.id).length
        ? "No such station of yours"
        : "You have no station of your own",
    );
  const { shipId } = own,
    { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID),
    { stationId } = place;
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const problem = saleProblem(ctx, shipId);
  if (problem) fail(problem);
  const its = used(ctx, shipId);
  if (!its) fail("The yard cannot take this station apart");
  const { binding, ship } = its,
    credits = pays(ctx, stationId, ship.credits);
  if (credits < args.expectedCredits) fail(SHOP_REFUSAL_TEXT["price-changed"]);
  if (credits < 1n) fail(SHOP_REFUSAL_TEXT["no-purse"]);

  const { goods, crafted } = ownGoodsOn(ctx, shipId, binding);
  keepFromShip(ctx, actor, stationId, goods, crafted);
  keepContents(ctx, actor, stationId, shipId);
  if (padInstalled(db, shipId)) {
    const pad = homePadId(shipId);
    retireStationPassages(db, pad);
    for (const row of [...db.stationBerthState.by_station.filter(pad)])
      db.stationBerthState.key.delete(row.key);
    for (const row of [...db.stationFound.by_station.filter(pad)])
      db.stationFound.key.delete(row.key);
    db.stationPlanHost.stationId.delete(pad);
  }
  const { rows } = shipRows(ctx, shipId);
  forgetMoments(ctx, shipId);
  takeRows(ctx, `own-station-sell:${shipId}`, rows);
  wipeMounts(ctx, shipId, binding);
  // `shipRows` has taken it as well; a row left here would keep the owner from ever buying another.
  if (db.ownStation.shipId.find(shipId)) db.ownStation.shipId.delete(shipId);
  for (const { key } of [...db.stationFound.by_station.filter(shipId)])
    db.stationFound.key.delete(key);

  moveStock(ctx, stationId, {
    ...{ kind: "own-station-sell", actorId: actor.id, ref: receipt.id },
    moves: yardIntake(ship, stockedShelves(ctx, stationId, place.plan.id)).map(
      ({ definitionId, units, shelf }) => ({
        ...{ shop: shelf?.shop ?? shop, offer: shelf?.offer, change: units },
        ware: { definitionId, quality: "common" },
      }),
    ),
    paid: credits,
  });
  const paid = changeMoney(ctx, actor, {
    ...{ currency: CREDITS, delta: credits, reason: "own-station-sell" },
    ...{ operationId, ref: shipId },
  });
  writeStationReceipt(ctx, {
    ...{ id: receipt.id, actorId: actor.id, stationId, operationId },
    ...{ kind: "own-station-sell", request, targetId: shipId },
    ...{ creditsDelta: credits, resultingRevision: paid.revision },
  });
}
/** As much as the shops have: the player sees the sum before they agree. */
function pays(ctx: Context | ReadContext, stationId: string, worth: number) {
  const purse = purseOf(ctx, stationId);
  return purse < BigInt(worth) ? purse : BigInt(worth);
}
const purseOf = (ctx: Context | ReadContext, stationId: string) =>
  "timestamp" in ctx
    ? shopPurse(ctx, stationId, ctx.timestamp.microsSinceUnixEpoch)
    : (ctx.db.stationEconomy.stationId.find(stationId)?.purse ?? 0n);

/** Everything in its lockers, racks and crates waits at the Freight exchange, however much it is. */
function keepContents(
  ctx: Context,
  actor: Actor,
  stationId: string,
  shipId: string,
) {
  const { db } = ctx,
    waiting = new Map<string, { id: string; crafted: number; n: number }>();
  for (const box of storagesOn(ctx, shipId))
    for (const item of [...db.inventoryItem.by_container.filter(box.id)]) {
      const units = item.quantity ?? 1,
        made =
          db.inventoryItemPin.itemId.find(item.id)?.source ===
          CRAFTED_ITEM_SOURCE,
        kind = waiting.get(itemKey(item)) ?? {
          ...{ id: itemKey(item), crafted: 0, n: 0 },
        };
      waiting.set(itemKey(item), {
        ...{ id: kind.id, crafted: kind.crafted + (made ? units : 0) },
        n: kind.n + units,
      });
      for (const bag of [
        ...db.inventoryContainer.by_parent_item.filter(item.id),
      ])
        db.inventoryContainer.id.delete(bag.id);
      removeItem(ctx, item.id);
    }
  for (const { id, crafted, n } of waiting.values())
    keepFreight(
      ...([ctx, actor, stationId, stockId(id), "common", n, Infinity] as const),
      crafted,
      stockGrade(id),
    );
}

// -------------------------------------------------------------------------- view

/** What the helm or yard counter says about placing a new core or selling owned stations. */
export function ownStationOffers(ctx: ReadContext) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor) return [];
  const offers: {
    id: string;
    stationId: string;
    systemId: string;
    x: number;
    y: number;
    blocksJson: string;
    refusal: string;
    ownId: string;
    pays: bigint;
    saleRefusal: string;
  }[] = [];
  const { shipId } = actor,
    seat = shipId && db.station.shipId.find(shipId);
  if (
    seat &&
    seat.operational &&
    seat.occupantId === actor.id &&
    canAccessShipCargo(ctx, shipId, actor) &&
    packedCore(ctx, shipId)
  ) {
    const host = shipMotionOf(db, shipId);
    if (host) {
      const { systemId, x, y } = host;
      offers.push({
        id: `place:${shipId}`,
        stationId: shipId,
        systemId,
        x,
        y,
        blocksJson: JSON.stringify([
          ...blocksAround(ctx, systemId, ctx.sender).blocks,
          { x, y, radiusM: HALF_M + PLACE_SHIP_CLEAR_M, name: "your ship" },
        ]),
        refusal: "",
        ownId: "",
        pays: 0n,
        saleRefusal: "",
      });
    }
  }
  const owned = ownStationsOf(db, actor.id);
  if (owned.length) {
    const stationId = stationOfShopInView(ctx, SHIP_BUILD_SHOP_ID),
      host = stationId && db.stationPlanHost.stationId.find(stationId);
    if (host) {
      for (const own of owned) {
        const its = used(ctx, own.shipId);
        offers.push({
          id: `sell:${host.stationId}:${own.shipId}`,
          stationId: host.stationId,
          systemId: host.systemId,
          x: host.x,
          y: host.y,
          blocksJson: "[]",
          refusal: "",
          ownId: own.shipId,
          pays: its ? pays(ctx, host.stationId, its.ship.credits) : 0n,
          saleRefusal: saleProblem(ctx, own.shipId) ?? "",
        });
      }
    }
  }
  return offers;
}
