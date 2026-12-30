import { deductBrokenGlass, rebindSurfaces } from "./surface-damage";
import { removeItem } from "./ship-ammo-stores";
import { fittedExtinguisher } from "@sidereal/sim/ship-fire";
import { noteShot } from "./ship-shots-told";
import { homePadQuote, padInWay } from "./home-pad";
import {
  atStationBuilder,
  requireStationExit,
  stationThemesFor,
} from "./station-builder";
import { isOwnStation } from "./own-station";
import { followRevision } from "./ship-upgrade-contents";
/**
 * A player changes the inside of their own ship at the counter of the Ship Hall (#985).
 *
 * The client sends what it wants done and the price it saw. Everything is decided here, in one
 * transaction: who stands where, whether the ship lies here at rest and empty, whether the design is
 * allowed, what it costs. Either the whole order is carried out or nothing changes.
 *
 * The ship keeps its ID, its place, its name and every piece that stays: machines, their charge and
 * fuel, storage with all that is in it, and crates. What comes out goes to the Freight exchange.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { CREDITS } from "@sidereal/content/currencies";
import {
  SHIP_MATERIAL_PRICE,
  SHIP_MATERIALS_REVISION,
} from "@sidereal/content/ship-materials";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import { isQuantumTankPart } from "@sidereal/content/jump-parts";
import { shipPart } from "@sidereal/content/ship-part-items";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabOrigin,
  readShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import { goodsInBay } from "@sidereal/sim/repair-drones";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import {
  prefabCargoSockets,
  type PrefabCargoSocket,
} from "@sidereal/sim/prefab-cargo-sockets";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  isPrefabConstruction,
  PREFAB_DECK_ID,
} from "@sidereal/sim/prefab-construction";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import type { ShipLock } from "@sidereal/sim/ship-refit-locks";
import { nameAfterLook, namedShip } from "@sidereal/sim/ship-look";
import {
  shipLeftovers,
  type ShipContents,
} from "@sidereal/sim/ship-build-contents";
import {
  quoteShipOrder,
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import {
  planDesignUpgrade,
  summarizeDesignUpdate,
  ordersForNewPlan,
} from "@sidereal/sim/ship-design-upgrade";
import { parseCargo, planShelves } from "@sidereal/sim/station-economy";
import {
  prefabExteriorAssetId,
  prefabExteriorAssetIdForDocument,
} from "@sidereal/sim/ship-exterior";
import { ammoStore, ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import {
  changesNothing,
  sameRooms,
  shipOrder,
  type ShipOrder,
} from "@sidereal/sim/ship-order";
import {
  editVessel,
  PLAYER_PROFILE,
  readVesselCommands,
  vesselPieces,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import {
  FLOOR_GOODS_WAITING,
  floorGoodsBlockedOnFrame,
  inSomeonesArms,
} from "./cargo-in-beam";
import { rebindFloorIntakes } from "./salvage-intake";
import { requireGame } from "./auth";
import {
  connectedActor,
  standingCrates,
  resolveShipLocalCargoPlacement,
} from "./cargo-containers";
import { builtShipCatalog } from "./component-catalog";
import { constructionCollision } from "./construction-doors";
import {
  linesInDesign,
  linesAboard,
  locksOfLines,
  moveLines,
  settleLines,
} from "./factory-refit";
import { forgetMoments } from "./developer-rows";
import { layPipes, locksOfPipes, pipesInDesign } from "./ship-service-refit";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { GATE_HOLD_TEXT, isShipLockedInTransit } from "./gate-hold";
import { settleBuiltJumpDrive } from "./jump-drive-parts";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { ownersPart } from "./ship-kept-material";
import { issueEmptySocketStorage } from "./ship-cargo-operator";
import { isBuiltFromHull, newShipAtCounter } from "./ship-build-new";
import { shipBuildId } from "./ship-feature-qualification";
import { furnishingState } from "./ship-furnishings-tables";
import { isMigratedCrateTombstonesOnly } from "./migrate-fixed-crates";
import { shipPrefabBinding } from "./ship-logic";
import { settleShipMotion, shipMotionOf } from "./ship-motion";
import { wakeShip } from "./ship-rest";
import {
  ammoBoxes,
  markEmpty,
  roundsIn,
  settleAmmoStores,
} from "./ship-ammo-stores";
import { berthFitAfter, reseatInBerth } from "./ship-berth-seat";
import { devicesOf, settleShip, tanksOf } from "./ship-running";
import {
  UPGRADE_REBUILT_SHIP_TABLES,
  UPGRADE_REFUSED_SHIP_TABLES,
} from "./ship-upgrade";
import { berthClaimOf } from "./station-berths";
import { deliveriesOf, moveStock, shelfRow } from "./station-economy";
import {
  stationShips,
  freightRow,
  keepFreight,
  takeFreight,
} from "./station-freight";
import { assertShipSizeAllowed, hullPlanStatusFor } from "./hull-plans";
import { assertTechnologyAllowed } from "./ship-technology";
import {
  availableMaterialSources,
  reserveAvailableMaterials,
  buildDronesForShip,
  canInstantShipBuild,
  cratesAboard,
  shipBuildMode,
} from "./ship-build-queue";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { requireOpen, requireShelves, servedAt } from "./station-shops";
import { changeMoney } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Actor = ReturnType<typeof connectedActor>;
type Row = Record<string, unknown>;
type Point = readonly [number, number];

const COMMON = "common";
/** The lines under the floor of the largest plan alone take 13,000 letters. */
const COMMANDS_TEXT_MOST = 40_000;
/** Walking support of prefab decks above the deck datum (prefab-ship-authority.ts). */
const STANDING_M = 6 / 32;
const BODY_M = 0.3;

function fail(message: string): never {
  throw new SenderError(message);
}

/** Rows of one ship, by index where the table has one. */
function rowsOf(db: Db, table: keyof Db, column: string, id: string): Row[] {
  const handle = db[table] as unknown as Record<
    string,
    {
      filter?(id: string): Iterable<Row>;
      find?(id: string): Row | null | undefined;
    }
  > & { iter(): Iterable<Row> };
  const index = { shipId: "by_ship", instanceId: "by_instance" }[column];
  const many = index ? handle[index] : undefined;
  if (many?.filter) return [...many.filter(id)];
  if (handle[column]?.find) {
    const row = handle[column].find(id);
    return row ? [row] : [];
  }
  return [...handle.iter()].filter((row) => row[column] === id);
}

// ------------------------------------------------------------------ may it be changed

/** The ship of this player at a berth of this station, at rest and with nobody in it. */
export function shipInBerth(
  ctx: Context,
  actor: Actor,
  stationId: string,
  shipId: string,
  {
    requireStation = true,
    allowDamage = false,
  }: { requireStation?: boolean; allowDamage?: boolean } = {},
) {
  const { db } = ctx,
    ship = db.ship.id.find(shipId),
    access = db.gameShipAccess.shipId.find(shipId),
    instance = db.constructionInstance.id.find(shipId),
    claim = berthClaimOf(db, shipId);
  if (
    !ship?.owner.isEqual(actor.owner) ||
    access?.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    !instance
  )
    return fail("This is not your ship");
  if (
    requireStation &&
    (claim?.stationId !== stationId || claim.phase !== "docked")
  )
    fail(`${ship.name} has to lie at a berth of this station`);
  if (isShipLockedInTransit(db, shipId)) fail(GATE_HOLD_TEXT);
  const document = JSON.parse(instance.documentJson) as unknown;
  const decks = [...db.constructionDeck.by_instance.filter(shipId)];
  if (
    !isPrefabConstruction(document) ||
    decks.length !== 1 ||
    decks[0]!.sourceDeckId !== PREFAB_DECK_ID
  )
    return fail("This ship cannot be changed here");
  if (
    requireStation &&
    ([...db.character.by_ship.filter(shipId)].length ||
      db.station.shipId.find(shipId)?.occupantId)
  )
    fail(`Somebody is aboard ${ship.name}`);
  if (!requireStation && db.station.shipId.find(shipId)?.occupantId)
    fail(`Leave the helm of ${ship.name} first`);
  // Instant credit refit requires an undamaged ship; drone build queue handles damaged pieces via #981 scrap rule.
  if (
    !allowDamage &&
    ([...db.shipComponentDamage.by_ship.filter(shipId)].length ||
      [...db.shipVoxelDamage.by_ship.filter(shipId)].length)
  )
    fail(`Repair ${ship.name} first`);
  const design = namedShip(readShipPrefab(document.prefab.document), ship.name);
  const catalog = shipBuildCatalogFor(document.prefab.catalog);
  // Structure and wiring that no design of a player can have, so nothing here could keep it.
  for (const [table, column] of [
    ...UPGRADE_REFUSED_SHIP_TABLES.filter(
      ([table]) =>
        table !== "shipBuildQueue" &&
        // What a line draws; `matchStorage` decides whether the line can stay.
        table !== "factoryLoad",
    ),
    // Invitations are tied to the ship as it was: whoever may come aboard is asked again.
    ...(
      [
        "constructionPassengerVisit",
        "shipMountSlot",
        "shipFurnishingState",
      ] as const
    ).map((table) => [table, "shipId"] as const),
  ])
    if (
      rowsOf(
        db,
        table,
        column === "deck" ? "deckId" : column,
        column === "deck" ? decks[0]!.id : shipId,
      ).length
    ) {
      if (
        table === "shipFurnishingState" &&
        isMigratedCrateTombstonesOnly(
          design,
          catalog,
          furnishingState(db, shipId).overrides,
        )
      )
        continue;
      if (table === "constructionPassengerVisit" && isOwnStation(db, shipId))
        fail(
          "A guest is aboard. Wait until they leave, or take their pass back",
        );
      fail("This ship cannot be changed here");
    }
  if (design.id === "ind.s.station-core" && isOwnStation(db, shipId))
    design.sizeClass = hullPlanStatusFor(ctx, actor.id).highestPlan;
  return {
    ship,
    instance,
    deck: decks[0]!,
    design,
    catalogPin: document.prefab.catalog,
    /** With the parts that only the ship builder knows: `rebuild` decides whether the ship needs it. */
    catalog,
  };
}
export type Berthed = ReturnType<typeof shipInBerth>;

/** The orders of the client. New pieces get names that this ship never had, so that nothing which
 * the server remembers about an old piece can fall to a new one. */
export function readOrder(
  commandsJson: string,
  revision: bigint,
): VesselCommand[] {
  if (commandsJson.length > COMMANDS_TEXT_MOST) fail("This order is too long");
  let commands: VesselCommand[];
  try {
    commands = readVesselCommands(JSON.parse(commandsJson));
  } catch (error) {
    return fail(
      error instanceof SyntaxError
        ? "This order cannot be read"
        : (error as Error).message,
    );
  }
  const names = new Map<string, string>();
  /** Pieces that come with a room or with a drive are called after it. */
  const prefixes: [string, string][] = [];
  const fresh = (id: string) => {
    if (names.has(id)) fail("This order cannot be read");
    const name = `b${revision}-${names.size + 1}`;
    names.set(id, name);
    return name;
  };
  const known = (id: string) => {
    const exact = names.get(id);
    if (exact) return exact;
    for (const [was, is] of prefixes) {
      if (id.startsWith(`${was}-`)) return `${is}${id.slice(was.length)}`;
    }
    return id;
  };
  /** The end of a line: a machine, or a pipe between decks. */
  const node = (id: string) =>
    id.startsWith("mount:") ? `mount:${known(id.slice(6))}` : id;
  return commands.map((c): VesselCommand => {
    switch (c.do) {
      case "place":
        return { ...c, id: fresh(c.id) };
      case "replace":
        return { ...c, id: known(c.id), newId: fresh(c.newId) };
      case "room-stamp": {
        const id = fresh(c.id);
        prefixes.push([c.id, id]);
        return { ...c, id };
      }
      case "room-move":
      case "room-remove":
        return { ...c, id: known(c.id) };
      case "restore":
      case "room-restore":
      case "walls-restore":
      case "module-restore":
        return fail("This order cannot be read");
      case "module": {
        const id = fresh(c.id);
        prefixes.push([c.id, id]);
        return { ...c, id };
      }
      case "room-part":
        return { ...c, id: known(c.id), newId: fresh(c.newId) };
      case "hull-add":
      case "hull-remove":
      case "look":
      case "wall":
        return c;
      case "under-floor":
        return {
          ...c,
          lines:
            c.lines?.map((line) => ({
              ...{ ...line, from: node(line.from), to: node(line.to) },
            })) ?? null,
        };
      default:
        return { ...c, id: known(c.id) };
    }
  });
}

/** The design after the order, or why it cannot be built, in words for the player. */
export function designAfter(
  { design, catalog }: Berthed,
  commands: readonly VesselCommand[],
): ShipPrefabDocumentV1 {
  const edit = editVessel(design, commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!edit.ok) return fail(edit.problems[0]!.text);
  const worse = newBuildProblem(design, edit.document, catalog);
  if (worse) fail(worse);
  return edit.document;
}

// ------------------------------------------------------------------ storage

interface Kept {
  containerId: string;
  definitionRevision: string;
  to: PrefabCargoSocket;
}
/** Plan metres of the middle of a socket. */
const planOf = (design: ShipPrefabDocumentV1, [x, y]: Point): Point => {
  const [ox, oy] = prefabOrigin(design);
  return [ox + y, oy - x];
};
const near = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

/** Every storage place of a design, with the piece of furniture it belongs to. */
export function socketsOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const all = vesselPieces(doc, catalog),
    furniture = all.filter((p) => p.kind === "furniture");
  return prefabCargoSockets(doc, 0, catalog).map((socket) => {
    const middle = planOf(doc, socket.centreM);
    const piece = socket.mountId
      ? all.find(({ id }) => id === socket.mountId)
      : furniture.find(
          ({ what, rect: [x0, y0, x1, y1] }) =>
            what === socket.designId &&
            near(middle, [(x0 + x1) / 2, (y0 + y1) / 2]),
        );
    return {
      socket,
      name: piece?.name ?? "Storage",
      // One that comes with the room, and not from the list, stands where it stood.
      id:
        socket.designId === "extinguisher-holder"
          ? socket.key
          : (piece?.id ?? `${socket.designId}@${middle.join()}`),
    };
  });
}

/** Which box belongs to which piece of furniture before and after. The key of a socket counts the
 * pieces of a room, so it changes when one of them goes; the piece itself does not. */
export function matchStorage(
  ctx: Context,
  { ship, deck, design, catalog }: Berthed,
  after: ShipPrefabDocumentV1,
) {
  const { db } = ctx;
  if (design.station) padInWay(db, ship.id, after);
  requireStationExit(db, ship.id, design, after, catalog);
  const pieces = (doc: ShipPrefabDocumentV1) => socketsOf(doc, catalog);
  const now = pieces(after),
    prefix = `${ship.id}:${deck.id}:`,
    kept: Kept[] = [],
    gone: string[] = [],
    old = new Set<string>();
  for (const was of pieces(design)) {
    old.add(was.id);
    const bound = db.instanceInventoryBinding.placedObjectId.find(
      prefix + was.socket.key,
    );
    if (!bound) continue;
    const to = now.find(({ id }) => id === was.id);
    if (to)
      kept.push({
        containerId: bound.containerId,
        definitionRevision: bound.definitionRevision,
        to: to.socket,
      });
    else {
      if (
        [...db.inventoryItemMembership.by_root.filter(bound.containerId)].some(
          ({ itemId, containerId }) =>
            containerId !== bound.containerId ||
            !fittedExtinguisher(
              prefix + was.socket.key,
              db.inventoryItem.id.find(itemId)?.definitionId ?? "",
            ),
        )
      )
        fail(`Empty the ${was.name.toUpperCase()} first`);
      gone.push(bound.containerId);
    }
  }
  // Rounds go along with their parts (`settleGuns`).
  const bound = [
    ...db.instanceInventoryBinding.by_instance.filter(ship.id),
  ].filter((b) => !ammoStoreMount(b.placedObjectId));
  if (bound.length !== kept.length + gone.length)
    fail("This ship cannot be changed here");
  return {
    kept,
    gone,
    fresh: now.filter(({ id }) => !old.has(id)),
    lines: linesInDesign(ctx, ship.id, design, after, catalog),
    pipes: pipesInDesign(ctx, ship.id, design, after, catalog),
  };
}
type Storage = ReturnType<typeof matchStorage>;

/** Every box goes to its place in the new design, before the ship stands: its mass counts there. */
export function moveStorage(
  ctx: Context,
  { ship, deck }: Berthed,
  storage: Storage,
) {
  const { db } = ctx;
  // They ran on the power of the ship as it was, up to now.
  settleLines(ctx, storage.lines);
  for (const row of [
    ...db.instanceInventoryBinding.by_instance.filter(ship.id),
  ])
    if (!ammoStoreMount(row.placedObjectId))
      db.instanceInventoryBinding.placedObjectId.delete(row.placedObjectId);
  for (const id of storage.gone) {
    // matchStorage allows only a fitted bottle to go with a removed wall socket.
    for (const item of [...db.inventoryItem.by_container.filter(id)]) {
      const scope = db.inventoryContainerScope.containerId.find(id);
      if (!fittedExtinguisher(scope?.placedObjectId, item.definitionId))
        fail("Empty this storage first");
      db.weaponEnergy.itemId.delete(item.id);
      removeItem(ctx, item.id);
    }
    for (const scope of [...db.inventoryContainerScope.by_root.filter(id)])
      db.inventoryContainerScope.containerId.delete(scope.containerId);
    db.inventoryContainerSlotPolicy.containerId.delete(id);
    db.inventoryContainer.id.delete(id);
  }
  for (const { containerId, definitionRevision, to } of storage.kept) {
    const placedObjectId = `${ship.id}:${deck.id}:${to.key}`;
    db.instanceInventoryBinding.insert({
      placedObjectId,
      containerId,
      instanceId: ship.id,
      deckId: deck.id,
      definitionRevision,
    });
    for (const scope of [
      ...db.inventoryContainerScope.by_root.filter(containerId),
    ])
      db.inventoryContainerScope.containerId.update({
        ...scope,
        placedObjectId,
      });
  }
}

/** Storage and crates stand in the changed ship: same box, same contents, checked again. */
export function settleStorage(
  ctx: Context,
  { ship, deck }: Pick<Berthed, "ship" | "deck">,
  {
    kept,
    fresh,
    lines = [],
    pipes,
  }: Pick<Storage, "kept" | "fresh"> &
    Partial<Pick<Storage, "lines" | "pipes">>,
) {
  // Before the crates, which have to stand beside them.
  const ofLines = moveLines(ctx, ship.id, lines);
  if (pipes) layPipes(ctx, ship.id, pipes);
  const { db } = ctx,
    instance = db.constructionInstance.id.find(ship.id)!,
    { revision } = instance,
    frame = constructionCollision(ctx, instance, deck.id),
    z = deck.elevation + STANDING_M;
  const stand = (
    containerId: string,
    [accessX, accessY, accessZ]: readonly [number, number, number],
    [localX, localY]: Point,
  ) => {
    const root = db.inventoryContainer.id.find(containerId)!;
    db.inventoryContainer.id.update({ ...root, localX, localY });
    for (const scope of [
      ...db.inventoryContainerScope.by_root.filter(containerId),
    ])
      db.inventoryContainerScope.containerId.update({
        ...scope,
        instanceRevision: revision,
        accessX,
        accessY,
        accessZ,
        revision: scope.revision + 1n,
      });
  };
  for (const { containerId, to } of kept) {
    const placedObjectId = `${ship.id}:${deck.id}:${to.key}`;
    const spot = to.approachesM.find(([x, y]) =>
      qualifyCargoAccessPoint(
        {
          kind: "instance",
          instanceId: ship.id,
          deckId: deck.id,
          placedObjectId,
          instanceRevision: revision,
          accessPointM: [x, y, z],
        },
        { instanceRevision: revision, frame, supportHeightAt: () => z },
      ),
    );
    if (!spot)
      return fail(
        `Nobody could reach the ${db.inventoryContainer.id.find(containerId)!.name} there`,
      );
    stand(containerId, [...spot, z], to.centreM);
  }
  const crates = standingCrates(ctx, ship.id);
  for (const crate of crates) {
    const spec = cargoContainerSpec(crate.sizeClass),
      size = spec && cargoFootprintForRotation(spec, crate.quarterTurns);
    if (!spec || !size) return fail("This ship cannot be changed here");
    let place;
    try {
      place = resolveShipLocalCargoPlacement(ctx, {
        containerId: crate.id,
        shipId: ship.id,
        deckId: crate.deckId,
        x: crate.x,
        y: crate.y,
        ...size,
        baseZM: crate.baseZM ?? 0,
        heightM: spec.heightM,
        quarterTurns: crate.quarterTurns,
        existingOnDeck: crates.filter((c) => c.deckId === crate.deckId),
      });
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      return fail(`${crate.label} is in the way. Move it first`);
    }
    stand(crate.id, place.accessPointM, place.centreM);
  }
  if (floorGoodsBlockedOnFrame(db, ship.id, deck.id, frame))
    fail(FLOOR_GOODS_WAITING);
  // What somebody dropped lies where it lay.
  const boxes = new Set(
    [
      ...kept.map((k) => k.containerId),
      ...crates.map((c) => c.id),
      ...ofLines,
    ].flatMap((id) =>
      [...db.inventoryContainerScope.by_root.filter(id)].map(
        (s) => s.containerId,
      ),
    ),
  );
  const rounds = new Set(ammoBoxes(db, ship.id).values());
  for (const box of db.inventoryContainer.by_ship.filter(ship.id))
    if (
      !boxes.has(box.id) &&
      !inSomeonesArms(db, box.id) &&
      !rounds.has(box.id) &&
      !box.carried &&
      !box.parentItemId &&
      !canOccupyDeck(
        frame,
        {
          shipId: ship.id,
          deckId: deck.id,
          position: [box.localX, box.localY],
        },
        BODY_M,
      )
    )
      fail("Something lies on the floor where a piece would stand");
  for (const { socket, name } of fresh)
    issueEmptySocketStorage(ctx, ship.id, socket.key, name);
}

// ------------------------------------------------------------------ building

/** The number of the ship after an order. Some things that the server works out are remembered by
 * ship and revision, also when the order is refused at the last moment. So every other order gets
 * another number, and what was remembered of a refused one is never used. */
export const nextRevision = (instance: { revision: bigint }, order: string) =>
  instance.revision +
  1n +
  BigInt(parseInt(constructionHash(order).slice(0, 5), 16));

/** Canonical exterior-only appearance when the outside differs from the base prefab (#1064). */
export function publishExterior(
  { db }: Context,
  shipId: string,
  after: ShipPrefabDocumentV1,
) {
  const basePrefab = prefabById(after.id, BigInt(after.revision));
  const baseAssetId = prefabExteriorAssetId(after.id);
  const exteriorAssetId = basePrefab
    ? prefabExteriorAssetIdForDocument(basePrefab, after)
    : baseAssetId;
  if (exteriorAssetId !== baseAssetId) {
    db.shipExterior.insert({
      shipId,
      publishedExteriorAssetId: exteriorAssetId,
      appearanceRevision: BigInt(after.revision),
    });
  }
}

/** The same ship again, with the new design. */
export function rebuild(
  ctx: Context,
  actor: Actor,
  { ship, instance, deck, design, catalog, catalogPin }: Berthed,
  after: ShipPrefabDocumentV1,
  revision: bigint,
) {
  const { db } = ctx,
    S = ship.id;
  // Charge, fuel and place go back into the wide rows before the small ones are dropped.
  settleShip(db, S);
  settleShipMotion(db, S);
  wakeShip(db, S);
  const motion = shipMotionOf(db, S);
  if (!motion) return fail("This ship cannot be changed here");
  const identities = new Map(
    [...db.constructionFlightFitting.by_ship.filter(S)].map((row) => [
      row.sourceDeviceId,
      row.id,
    ]),
  );
  const helm = db.station.shipId.find(S);
  if (helm) identities.set("station", helm.id);
  const floorIntakes = [...(db.salvageIntake?.by_ship.filter(S) ?? [])].filter(
    (r) => r.salvageId.startsWith("floor:"),
  );
  forgetMoments(ctx, S);
  for (const [table, column] of [
    ...UPGRADE_REBUILT_SHIP_TABLES,
    ...(isOwnStation(db, S)
      ? []
      : ([
          ["constructionPassengerGrant", "shipId"],
          ["shipInventoryGrant", "shipId"],
        ] as const)),
  ] as const)
    for (const row of rowsOf(db, table, column, S)) {
      if (table === "surfaceDamage") continue;
      (db[table] as unknown as { delete(row: Row): boolean }).delete(row);
    }
  const built = installPrefabShip(
    ctx,
    actor,
    {
      prefabId: after.id,
      name: nameAfterLook(design, after, ship.name),
      pose: {
        kind: "at",
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        heading: motion.heading,
      },
    },
    {
      template: trustedPrefabTemplateFor(
        after,
        builtShipCatalog(ctx, catalogPin, after),
      ),
      reuseIds: [S, deck.id],
      instanceRevision: revision,
      flightIdentityBySource: identities,
      boardActor: false,
      refit: true,
    },
  );
  const next = db.constructionInstance.id.find(S),
    row = db.ship.id.find(S);
  if (
    built.shipId !== S ||
    built.deckId !== deck.id ||
    next?.revision !== revision ||
    !row?.owner.isEqual(ship.owner) ||
    db.constructionFlightBinding.shipId.find(S)?.lifecycle !== "active"
  )
    throw Error("The changed ship is not the same ship");
  rebindSurfaces(ctx, S, design, catalog, sameRooms(design, after));
  if (isOwnStation(db, S)) followRevision(ctx, next);
  settleBuiltJumpDrive(ctx, S, design, after);
  if (row.revision <= ship.revision)
    db.ship.id.update({ ...row, revision: ship.revision + 1n });
  reseatInBerth(ctx, S, design, after, catalog);
  publishExterior(ctx, S, after);
  rebindFloorIntakes(ctx, S, floorIntakes);
  return { ...next, was: instance.revision };
}

/** Ammunition, fuel and charge in the machines of a ship now. */
export function contentsOf({ db }: Context, shipId: string): ShipContents {
  const contents: ShipContents = {},
    add = (id: string, what: ShipContents[string]) =>
      (contents[id] = { ...contents[id], ...what });
  for (const { mountId, definitionId, quantity } of roundsIn({ db }, shipId))
    add(mountId, {
      rounds: { ...contents[mountId]?.rounds, [definitionId]: quantity },
    });
  const tanks = new Map(tanksOf(db, shipId).map((t) => [t.id, t.remainingL]));
  for (const { id, mountId, energyJ } of devicesOf(db, shipId)) {
    const piece = mountId.slice("mount:".length),
      fuelL = tanks.get(id);
    if (energyJ) add(piece, { chargeKwh: energyJ / 3_600_000 });
    if (fuelL) add(piece, { fuelL });
  }
  for (const { mountId, stateJson } of db.shipRepairBay?.by_ship.filter(
    shipId,
  ) ?? [])
    add(mountId.slice("mount:".length), {
      goods: goodsInBay(JSON.parse(stateJson)),
    });
  const quantumL = db.shipJumpDrive?.shipId.find(shipId)?.fuelL,
    tank =
      quantumL &&
      shipPrefabBinding(db, shipId)?.doc.mounts.find((m) =>
        isQuantumTankPart(m.component),
      );
  if (tank) add(tank.id, { quantumL });
  return contents;
}

/** New guns come without a shot in them, one that only got another place or name keeps its own, and
 * nothing stays of the ones that are gone. */
/** What was made in the drone bays of a ship. No shop buys it at the full price (#1081). */
export const madeAboard = (goods: Readonly<Record<string, number>>) =>
  Object.fromEntries(
    Object.entries(goods).filter(([id]) => id in REPAIR_RECIPES),
  );
/** What came out of a ship waits at the Freight exchange, however much it is. */
export function keepFromShip(
  ctx: Context,
  actor: Actor,
  stationId: string,
  goods: Readonly<Record<string, number>>,
  /** Units of them that were crafted. */
  crafted: Readonly<Record<string, number>> = madeAboard(goods),
) {
  for (const [definitionId, quantity] of Object.entries(goods))
    if (quantity > 0)
      keepFreight(
        ctx,
        actor,
        stationId,
        definitionId,
        COMMON,
        quantity,
        Infinity,
        crafted[definitionId],
      );
}
export function settleGuns(
  ctx: Context,
  shipId: string,
  { goesIn, comesOut, renamed }: ShipOrder,
  catalog: PrefabComponentCatalog,
) {
  const { db } = ctx;
  for (const { from, to } of renamed) {
    const slot = mountSlotKey(shipId, from),
      key = mountSlotKey(shipId, to),
      reserve = db.shipReserve.key.find(slot);
    if (reserve) db.shipReserve.insert({ ...reserve, key });
    for (const row of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.insert({
        ...row,
        key: JSON.stringify([key, row.ammoType]),
        slot: key,
      });
  }
  for (const id of [
    ...comesOut.map((piece) => piece.id),
    ...renamed.map(({ from }) => from),
  ]) {
    const slot = mountSlotKey(shipId, id);
    db.shipReserve.key.delete(slot);
    db.shipWeaponCycle.key.delete(slot);
    noteShot(db, slot);
    for (const row of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(row.key);
  }
  for (const { id, what, kind } of goesIn) {
    const part =
      kind === "furniture"
        ? undefined
        : prefabComponentDefinition(what, catalog.revision);
    if (part && ammoStore(part)) markEmpty(db, mountSlotKey(shipId, id));
  }
  settleAmmoStores(ctx, shipId, { renamed, gone: comesOut.map((p) => p.id) });
}

/** Parts and ammunition, and never what a piece is made of. */
const onlyGoods = (goods: Readonly<Record<string, number>>) =>
  Object.fromEntries(
    Object.entries(goods).filter(([id]) => !(id in SHIP_MATERIAL_PRICE)),
  );

export function checkedRefitDesign(
  ctx: Context,
  actor: Actor,
  berthed: Berthed,
  commandsJson: string,
  revision: bigint,
) {
  const { design, catalog, ship } = berthed;
  const commands = readOrder(commandsJson, revision);
  if (design.station && isOwnStation(ctx.db, ship.id)) {
    const known = stationThemesFor(ctx.db, actor.id);
    for (const command of commands)
      if (
        command.do === "look" &&
        command.look.theme !== design.theme &&
        !known.includes(command.look.theme)
      )
        fail("Learn this station pattern at a research desk first");
  }
  const after = designAfter(berthed, commands);
  if (design.station) padInWay(ctx.db, ship.id, after);
  assertShipSizeAllowed(ctx, actor.id, design.sizeClass, after.sizeClass);
  assertTechnologyAllowed(ctx, actor.id, design, after);
  berthFitAfter(ctx.db, ship.id, after, catalog);
  return { commands, after };
}

export interface ChangeShipArgs {
  shipId: string;
  expectedInstanceRevision: bigint;
  /** JSON of `VesselCommand[]`. */
  commandsJson: string;
  /** The most that the player agreed to pay. */
  expectedCredits: bigint;
  operationId: string;
}
export function changeShip(ctx: Context, args: ChangeShipArgs) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { shipId } = args;
  if (!canInstantShipBuild(ctx))
    fail(
      "Instant refit is for developers and testers only. Use the drone build queue",
    );
  const request = JSON.stringify([
    shipId,
    args.expectedInstanceRevision.toString(),
    args.commandsJson,
    args.expectedCredits.toString(),
  ]);
  const operationId = `ship-build:${args.operationId}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const { stationId } = place;

  const berthed = shipInBerth(ctx, actor, stationId, shipId);
  if (db.shipBuildQueue?.shipId.find(shipId))
    fail("A build queue is already running on this ship");
  const { design, catalog, instance } = berthed;
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Your ship has changed since. Open it again");
  const revision = nextRevision(instance, request);
  const { commands, after } = checkedRefitDesign(
    ctx,
    actor,
    berthed,
    args.commandsJson,
    revision,
  );
  const order = shipOrder(design, after, catalog);
  if (changesNothing(order, design, after)) fail("Nothing would change");
  const storage = matchStorage(ctx, berthed, after);

  const quote = quoteShipOrder(order, {
    catalog,
    planId: place.plan.id,
    shelfOf: (shopId, definitionId) =>
      shelfRow(ctx, stationId, shopId, { definitionId, quality: COMMON }),
    ownOf: (definitionId) =>
      freightRow(ctx, actor.id, stationId, definitionId, COMMON)?.quantity ?? 0,
    nowMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const { rounds } = shipLeftovers(
    order,
    after,
    catalog,
    contentsOf(ctx, shipId),
  );
  let back: Record<string, number> = { ...quote.back, ...rounds };
  deductBrokenGlass(db, shipId, design, after, catalog, back);
  const [short] = quote.missing;
  if (short) fail(`The shops do not have enough: ${short.name}`);
  const credits = BigInt(quote.credits);
  if (credits > args.expectedCredits)
    fail("The price has changed. Look at it again");

  for (const [definitionId, quantity] of Object.entries(quote.own))
    takeFreight(
      ctx,
      freightRow(ctx, actor.id, stationId, definitionId, COMMON)!,
      quantity,
    );
  if (credits)
    changeMoney(ctx, actor, {
      currency: CREDITS,
      delta: -credits,
      reason: "ship-build",
      operationId,
      ref: shipId,
    });
  if (quote.bought.length)
    moveStock(ctx, stationId, {
      kind: "ship-build",
      actorId: actor.id,
      ref: receipt.id,
      moves: quote.bought.map(({ definitionId, quantity, shelf }) => ({
        shop: shelf?.shop ?? shop,
        offer: shelf?.offer,
        ware: { definitionId, quality: COMMON },
        change: -quantity,
      })),
      spent: credits,
    });

  moveStorage(ctx, berthed, storage);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  settleGuns(ctx, shipId, order, catalog);
  back = ownersPart(ctx, shipId, back);
  keepFromShip(ctx, actor, stationId, back);

  db.shipBuild.insert({
    id: shipBuildId(shipId, revision),
    shipId,
    blueprintSha256: built.blueprintSha256,
    stationId,
    characterId: actor.id,
    operationId,
    commands: JSON.stringify(commands),
    parts: JSON.stringify({
      own: onlyGoods(quote.own),
      bought: quote.bought
        .filter(({ definitionId }) => !(definitionId in SHIP_MATERIAL_PRICE))
        .map((b) => [b.shelf?.shop.id ?? "", b.definitionId, b.quantity]),
      back: onlyGoods(back),
    }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    credits,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "ship-build",
    request,
    targetId: shipId,
    creditsDelta: -credits,
    resultingRevision: revision,
  });
}

const DESIGN_UPGRADE = "ship-design-upgrade:";
/** All recorded Ship Hall command batches for a ship, in chronological order (#1065). */
export function shipBuildHistory(
  db: Db,
  shipId: string,
  strict = false,
): VesselCommand[][] {
  const rows = [...db.shipBuild.by_ship.filter(shipId)].sort((a, b) =>
    a.createdMicros !== b.createdMicros
      ? a.createdMicros < b.createdMicros
        ? -1
        : 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0,
  );
  // The row of an update holds everything that was ordered before it, so the list starts there.
  const start = rows
    .map(({ operationId }) => operationId.startsWith(DESIGN_UPGRADE))
    .lastIndexOf(true);
  return rows.slice(Math.max(0, start)).flatMap((row) => {
    try {
      return [readVesselCommands(JSON.parse(row.commands))];
    } catch {
      if (strict) fail("Cannot read a recorded Ship Hall order");
      return [];
    }
  });
}

/** During release maintenance replay the actual orders, including paint, weapons and improved
 * parts. A family replacement can have a different id and restart at a lower revision. */
export function replayShipOrders(
  db: Db,
  shipId: string,
  latest: ShipPrefabDocumentV1,
  pin: string,
) {
  if (isBuiltFromHull(db, shipId))
    fail("A bare-hull build has no stock interior to upgrade");
  const catalog = shipBuildCatalogFor(pin),
    recorded = shipBuildHistory(db, shipId, true).flat();
  if (!recorded.length) fail("No recorded Ship Hall orders");
  const commands = ordersForNewPlan(latest, recorded, catalog);
  const changed = editVessel(latest, commands, {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (!changed.ok)
    fail(
      changed.problems[0]?.text ??
        "Ship Hall order conflicts with the new plan",
    );
  const problem = newBuildProblem(latest, changed.document, catalog);
  if (problem) fail(problem);
  return { commands, design: changed.document };
}

/** Plan upgrading a ship to the newest bundled revision of its prefab design, if newer (#1065). */
function designUpgradeFor(
  db: Db,
  shipId: string,
  design: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  latestOverride?: ShipPrefabDocumentV1,
) {
  // One that somebody built from the bare hull has only the hull in common with the plan (#1491).
  if (isBuiltFromHull(db, shipId)) return undefined;
  const latest = latestOverride ?? prefabById(design.id);
  if (!latest || latest.revision <= design.revision) return undefined;
  // The server only has the plan of today at hand. Compared with that one, everything it did away
  // with would count as a wish of the owner (#1603). Then what the owner ordered is asked.
  const known = prefabById(design.id, BigInt(design.revision)),
    base = known?.revision === design.revision ? known : undefined;
  const history = shipBuildHistory(db, shipId);
  return planDesignUpgrade({
    current: design,
    latest,
    catalog,
    base,
    history,
  });
}

export interface UpgradeChangedShipArgs {
  shipId: string;
  expectedInstanceRevision: bigint;
  operationId: string;
}

/**
 * Applies a newer revision of this ship's prefab design, replaying the owner's Ship Hall changes
 * onto it at 0 credits (#1065). Refuses cleanly before changing anything if any player edit
 * conflicts with the newer design.
 */
export function upgradeChangedShip(
  ctx: Context,
  args: UpgradeChangedShipArgs,
  latestOverride?: ShipPrefabDocumentV1,
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { shipId } = args;
  const request = JSON.stringify([
    shipId,
    args.expectedInstanceRevision.toString(),
  ]);
  const operationId = `${DESIGN_UPGRADE}${args.operationId}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  const { stationId } = place;

  const berthed = shipInBerth(ctx, actor, stationId, shipId);
  if (db.shipBuildQueue?.shipId.find(shipId))
    fail("A build queue is already running on this ship");
  const { design, catalog, instance } = berthed;
  if (instance.revision !== args.expectedInstanceRevision)
    fail("Your ship has changed since. Open it again");
  const plan = designUpgradeFor(db, shipId, design, catalog, latestOverride);
  if (!plan) fail("Your ship is already on the latest version");
  if (!plan.canApply) {
    const first = plan.conflicts[0];
    fail(
      first
        ? `Cannot apply the newer design: ${first.label} (${first.reason})`
        : `Cannot apply the newer design: ${plan.buildProblem}`,
    );
  }
  const revision = nextRevision(instance, request);
  const after = plan.merged;
  const order = shipOrder(design, after, catalog);
  const storage = matchStorage(ctx, berthed, after);
  const { rounds } = shipLeftovers(
    order,
    after,
    catalog,
    contentsOf(ctx, shipId),
  );

  moveStorage(ctx, berthed, storage);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  settleGuns(ctx, shipId, order, catalog);
  // Guns, magazines and drone bays that the newer design leaves out had something in them.
  keepFromShip(ctx, actor, stationId, rounds);

  db.shipBuild.insert({
    id: shipBuildId(shipId, revision),
    shipId,
    blueprintSha256: built.blueprintSha256,
    stationId,
    characterId: actor.id,
    operationId,
    commands: JSON.stringify(plan.applied),
    parts: JSON.stringify({ own: {}, bought: [], back: {} }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    credits: 0n,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "ship-design-upgrade",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: revision,
  });
}

/** Only at the Hall, on request. Station freight is accessible even to an empty hull. */
export function bringShipParts(
  ctx: Context,
  args: {
    shipId: string;
    fromShipId: string;
    definitionId: string;
    quantity: number;
    operationId: string;
  },
) {
  const actor = connectedActor(ctx);
  const { shipId, fromShipId, definitionId, quantity } = args;
  const operationId = "bring-parts:" + args.operationId;
  const request = JSON.stringify([shipId, fromShipId, definitionId, quantity]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  requireShelves(ctx, place);
  const { stationId } = place;
  const { ships, selectedShipId } = stationShips(ctx, actor, stationId);
  if (
    !shipId ||
    shipId !== selectedShipId ||
    shipId === fromShipId ||
    !ships.some((s) => s.id === fromShipId)
  )
    fail("Check the ships at this station again");
  if (
    !shipPart(definitionId) ||
    !quantity ||
    (availableMaterialSources(ctx, actor.id, fromShipId, "")[definitionId]
      ?.crates ?? 0) < quantity
  )
    fail("Those parts are no longer on the cargo grid");
  // The grid is drained before any carried goods. Exclude station and ship-bound supplies.
  const { missing, origins } = reserveAvailableMaterials(
    ctx,
    actor,
    fromShipId,
    "",
    { [definitionId]: quantity },
    false,
  );
  if (missing.length) fail("Check the parts again");
  keepFreight(
    ctx,
    actor,
    stationId,
    definitionId,
    COMMON,
    quantity,
    undefined,
    origins.crafted[definitionId],
  );
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "bring-parts",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: 0n,
  });
}

/**
 * What the window needs to start: the ships of this player that lie here, with their design. Asked
 * once when the window opens and after every order; only at the counter.
 */
export function shipsAtCounter(
  ctx: Context,
  latestOverride?: ShipPrefabDocumentV1,
): string {
  requireGame(ctx);
  const { db } = ctx,
    actor = connectedActor(ctx),
    home = atStationBuilder(db, actor.id, actor.shipId),
    place = home ? undefined : servedAt(ctx, actor, SHIP_BUILD_SHOP_ID).place,
    stationId = place?.stationId ?? "";
  if (place) requireShelves(ctx, place);
  const own = home
    ? { ships: [{ id: actor.shipId }], selectedShipId: actor.shipId }
    : stationShips(ctx, actor, stationId);
  const ships = own.ships
    .map(({ id }) => id)
    .map((shipId) => {
      const instance = db.constructionInstance.id.find(shipId)!,
        motion = shipMotionOf(db, shipId)!;
      let pad: ReturnType<typeof homePadQuote>;
      let problem = "";
      let designUpdate: ReturnType<typeof summarizeDesignUpdate> | undefined,
        locks: ShipLock[] = [];
      try {
        const berthed = shipInBerth(ctx, actor, stationId, shipId, {
          requireStation: !home,
          allowDamage: !!home,
        });
        if (home) pad = homePadQuote(ctx, actor.id, shipId, berthed.design);
        locks = [
          ...locksOfLines(db, shipId, berthed.design, berthed.catalog),
          ...locksOfPipes(db, shipId, berthed.design),
        ];
        const plan = home
          ? undefined
          : designUpgradeFor(
              db,
              shipId,
              berthed.design,
              berthed.catalog,
              latestOverride,
            );
        if (plan) designUpdate = summarizeDesignUpdate(plan);
      } catch (error) {
        if (!(error instanceof SenderError)) throw error;
        problem = error.message;
      }
      const drones = buildDronesForShip(ctx, shipId, !home, home),
        crates = cratesAboard(db, shipId),
        lines = linesAboard(db, shipId);
      return {
        shipId,
        name: db.ship.id.find(shipId)!.name,
        revision: instance.revision.toString(),
        documentJson: instance.documentJson,
        ...(home
          ? {
              pad,
              stationPlan: hullPlanStatusFor(ctx, actor.id).highestPlan,
              stationThemes: stationThemesFor(ctx.db, actor.id),
            }
          : {}),
        deckId: instance.spawnDeckId,
        floorM:
          (db.constructionDeck.id.find(instance.spawnDeckId)?.elevation ?? 0) +
          STANDING_M,
        ...{ x: motion.x, y: motion.y, heading: motion.heading },
        contents: contentsOf(ctx, shipId),
        ...(designUpdate ? { designUpdate } : {}),
        materialSources: availableMaterialSources(
          ctx,
          actor.id,
          shipId,
          stationId,
        ),
        ...(db.shipIssue?.shipId.find(shipId) ? { keepsMaterial: true } : {}),
        droneCount: drones.count,
        droneSource: drones.source,
        droneQuality: drones.quality,
        droneLevel: drones.itemLevel,
        ...(locks.length ? { locks } : {}),
        ...(crates.length ? { crates } : {}),
        ...(lines.length ? { lines } : {}),
        problem,
      };
    });
  const planId = place?.plan.id ?? "";
  /** Not only the shelves of this counter: metal is sold elsewhere on the station. */
  const shelves = home
    ? []
    : planShelves(planId).flatMap(({ shop, offer }) => {
        if (offer.quality !== COMMON || shop.faction || !forShips(offer))
          return [];
        const row = shelfRow(ctx, stationId, shop.id, offer);
        return row
          ? [
              {
                shopId: shop.id,
                definitionId: offer.definitionId,
                quantity: row.quantity,
                sinceMicros: row.sinceMicros.toString(),
              },
            ]
          : [];
      });
  const coming = home
    ? []
    : deliveriesOf(ctx, stationId).flatMap((d) =>
        d.loaded
          ? parseCargo(d.goods).flatMap(([, definitionId, quality]) =>
              quality === COMMON && forShips({ definitionId })
                ? [{ definitionId, arrivesMicros: d.arrivesMicros.toString() }]
                : [],
            )
          : [],
      );
  const buildMode = home ? "queue" : shipBuildMode(db);
  const answer: ShipsAtCounter = {
    selectedShipId: own.selectedShipId,
    stationId,
    planId,
    nowMicros: ctx.timestamp.microsSinceUnixEpoch.toString(),
    buildMode,
    canInstantBuild: !home && canInstantShipBuild(ctx),
    hullPlans: hullPlanStatusFor(ctx, actor.id),
    ships,
    shelves,
    coming,
    newShip: home
      ? newShipAtCounter(ctx, actor, { stationId: actor.shipId })
      : place
        ? newShipAtCounter(ctx, actor, place)
        : undefined,
  };
  return JSON.stringify(answer);
}
const forShips = ({ definitionId }: { definitionId: string }) =>
  definitionId in SHIP_MATERIAL_PRICE || !!shipPart(definitionId);
