import { clearSurfaceDamage } from "./surface-damage";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import { updatePart } from "./ship-parts-kept";
import { SHIELD_SECTORS } from "@sidereal/sim/combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { touchShipAtmosphere } from "./airlock-field";
import { invalidateShipVoxelBreaches } from "./compartment-pressure";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { wakeShip } from "./ship-rest";
import { activeCharacterListFor } from "./active-character";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { changeMoney } from "./wallet";
import type world from "./index";
import { serviceStation } from "./ship-service-station";
import {
  ammoBoxes,
  gramsOf,
  loadRounds,
  missingIn,
  settleAmmoStore,
  weaponLoad,
} from "./ship-ammo-stores";
import { gridRoomFor, putGoods } from "./ship-build-queue";
import {
  moveStock,
  shelfRow,
  stockedShelves,
  tradingPlanOf,
} from "./station-economy";
import {
  reserveOf,
  shipSupplies,
  type SupplyRow,
} from "@sidereal/sim/station-economy";
import {
  shipAmmoPrice,
  shipAmmoTypeOf,
} from "@sidereal/content/ship-ammunition";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { keepLastShot } from "./ship-strike";
import { readShipArmament, loadRig, pilot } from "./ship-mount-activation";
import { looseRounds } from "./ship-manifest";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { noteShipWounds } from "./ship-wounds";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Layout = NonNullable<ReturnType<typeof readShipArmament>>;
type Bank = "guns" | "missiles";
function seated(ctx: Reader) {
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (!actor.connected || !actor.shipId) continue;
    const seat = ctx.db.station.shipId.find(actor.shipId);
    if (
      seat?.operational &&
      seat.occupantId === actor.id &&
      ctx.db.ship.id.find(actor.shipId)?.owner.isEqual(actor.owner)
    )
      return actor;
  }
}

// Separate projection: only this small query depends on frame-by-frame motion. For the owner anywhere
// aboard: ammunition is bought at the helm, fuel from any place in the ship.
export function ownRearmStation(ctx: Reader) {
  const actor = activeCharacterListFor(ctx.db, ctx.sender).find(
    (c) => c.connected && ctx.db.ship.id.find(c.shipId)?.owner.isEqual(c.owner),
  );
  const station = actor && serviceStation(ctx.db, actor.shipId);
  if (!station) return [];
  const planId = tradingPlanOf(ctx, station.stationId) ?? "";
  const rows = shipSupplies(planId).flatMap(({ shop, offer }): SupplyRow[] => {
    const row = shelfRow(ctx, station.stationId, shop.id, offer);
    return row
      ? [[offer.definitionId, row.quantity, row.sinceMicros.toString()]]
      : [];
  });
  return [{ ...station, planId, suppliesJson: JSON.stringify(rows) }];
}

/** Rounds that a station adds for each weapon once all of them are full, in loads of the weapon. */
const SPARE_LOADS = 2;
type Fill = { mountId: string; box: string; itemId: string; rounds: number };
const priceOf = (itemId: string, n: number) =>
  n * shipAmmoPrice(shipAmmoTypeOf(itemId));

/** What a bank of weapons has, and what a station adds: first the weapons are filled, and when they
 * are full the spare rounds, as many as there is room for. */
function plan(
  ctx: Pick<Reader, "db">,
  rig: Layout,
  bank: Bank,
  loose = looseRounds(ctx.db, rig.shipId),
) {
  const { db } = ctx,
    { shipId } = rig,
    boxes = ammoBoxes(db, shipId),
    full = new Map<string, number>(),
    weapons: Fill[] = [];
  let left = 0;
  for (const { id: mountId } of rig.mounts) {
    const weapon = rig.installed(mountId)?.weapon,
      load = weaponLoad(db, rig, boxes, mountId);
    if (
      !weapon ||
      !load ||
      (weapon.class === "missile" ? "missiles" : "guns") !== bank
    )
      continue;
    const { itemId, capacity } = load;
    left += load.left;
    full.set(itemId, (full.get(itemId) ?? 0) + capacity);
    if (load.left < capacity)
      weapons.push({
        ...{ mountId, box: boxes.get(mountId)!, itemId },
        rounds: capacity - load.left,
      });
  }
  let spares = 0;
  for (const itemId of full.keys()) spares += loose.get(itemId) ?? 0;
  const sum = (loads: readonly { itemId: string; rounds: number }[]) =>
    loads.reduce((n, l) => n + priceOf(l.itemId, l.rounds), 0);
  const found = {
    left: full.size ? left : -1,
    spares: full.size ? spares : -1,
  };
  if (weapons.length || !full.size)
    return { ...found, price: sum(weapons), weapons, spare: [] };
  const spare = [...full].flatMap(([itemId, n]) => {
    const rounds = SPARE_LOADS * n - (loose.get(itemId) ?? 0);
    return rounds > 0 ? [{ itemId, rounds }] : [];
  });
  const room = roomForSpares(ctx, rig, spare);
  return { ...found, price: sum(room.fits), weapons, spare: room.fits };
}
type Rounds = { itemId: string; rounds: number };
function needJson({ weapons, spare }: ReturnType<typeof plan>) {
  const need: Record<string, number> = {};
  for (const { itemId, rounds } of [...weapons, ...spare])
    need[itemId] = (need[itemId] ?? 0) + rounds;
  return JSON.stringify(need);
}
/** As many of these as go into the magazines that the ship came with and onto its cargo grid. */
function roomForSpares(
  ctx: Pick<Reader, "db">,
  rig: Layout,
  spare: readonly Rounds[],
) {
  const { db } = ctx,
    { shipId } = rig;
  const magazines = [...ammoBoxes(db, shipId)].filter(
      ([mountId]) => rig.installed(mountId)?.magazine,
    ),
    inMagazines = new Map<string, number>();
  for (const [mountId, box] of magazines)
    for (const [id, n] of missingIn(db, rig, mountId, box))
      inMagazines.set(id, (inMagazines.get(id) ?? 0) + n);
  const rest = Object.fromEntries(
      spare.map((s) => [
        s.itemId,
        Math.max(0, s.rounds - (inMagazines.get(s.itemId) ?? 0)),
      ]),
    ),
    grid = gridRoomFor(ctx, shipId, rest);
  return {
    magazines,
    ops: grid.ops,
    fits: spare.flatMap(({ itemId, rounds }): Rounds[] => {
      const n =
        Math.min(rounds, inMagazines.get(itemId) ?? 0) + grid.fits[itemId]!;
      return n ? [{ itemId, rounds: n }] : [];
    }),
  };
}

export function ownShipRearm(ctx: Reader) {
  const actor = seated(ctx);
  if (!actor) return [];
  const { shipId } = actor;
  const rig = readShipArmament(ctx, shipId);
  if (!rig) return [];
  const loose = looseRounds(ctx.db, shipId),
    guns = plan(ctx, rig, "guns", loose),
    missiles = plan(ctx, rig, "missiles", loose);
  const tester = ctx.db.shipAmmoTest.shipId.find(shipId);
  const canTest = tester?.characterId === actor.id;
  const wallet = ctx.db.characterWallet.characterId.find(actor.id);
  return [
    {
      shipId,
      gunsLeft: guns.left,
      missilesLeft: missiles.left,
      gunSpares: guns.spares,
      missileSpares: missiles.spares,
      aboardJson: JSON.stringify(Object.fromEntries(loose)),
      gunPrice: guns.price,
      missilePrice: missiles.price,
      gunNeedJson: needJson(guns),
      missileNeedJson: needJson(missiles),
      credits: wallet?.owner.isEqual(actor.owner) ? wallet.credits : 0n,
      canTest,
      unlimited: canTest && !!tester?.enabled,
    },
  ];
}

/** The ship ammunition in the shops of a station or on the shelves of a depot. A place with neither
 * gives as much as is paid for. */
export function ammoShelves(ctx: Context, stationId: string) {
  const plan = tradingPlanOf(ctx, stationId);
  if (!plan) return undefined;
  const shelves = stockedShelves(ctx, stationId, plan).filter(
    ({ offer }) => offer.goods === "ship-ammo" && offer.quality === "common",
  );
  return {
    stock: new Map(shelves.map((s) => [s.offer.definitionId, s.quantity])),
    /** What the station's own guns may take: the last ones are for the ships that come. */
    spare: new Map(
      shelves.map((s) => [
        s.offer.definitionId,
        Math.max(0, s.quantity - reserveOf(s.offer.full, SHOP_TERMS)),
      ]),
    ),
    sell: (
      sold: ReadonlyMap<string, number>,
      actorId: string,
      ref: string,
      spent: bigint,
      kind = "ship-rearm",
    ) =>
      moveStock(ctx, stationId, {
        ...{ kind, actorId, ref, spent },
        moves: [...sold].map(([definitionId, n]) => {
          const { shop, offer } = shelves.find(
            (s) => s.offer.definitionId === definitionId,
          )!;
          return {
            ...{ shop, offer, change: -n },
            ware: { definitionId, quality: offer.quality },
          };
        }),
      }),
  };
}

type Command = { shipId: string; operationId: string };
function authorize(ctx: Context, args: Command, kind: string) {
  const actor = pilot(ctx, args.shipId);
  if (!ctx.db.ship.id.find(args.shipId)?.owner.isEqual(actor.owner))
    throw new SenderError("Owner at the helm required");
  const request = archiveJson({ kind, ...args });
  const receipt = checkStationReceipt(ctx, actor.id, args.operationId, request);
  return {
    actor,
    replay: receipt.replay,
    commit: (stationId = "", creditsDelta = 0n, resultingRevision = 0n) =>
      writeStationReceipt(ctx, {
        id: receipt.id,
        actorId: actor.id,
        operationId: args.operationId,
        kind,
        request,
        stationId,
        targetId: args.shipId,
        creditsDelta,
        resultingRevision,
      }),
  };
}

export function setShipAmmoTestAccess(
  ctx: Context,
  args: Command & { characterId: string; allowed: boolean },
) {
  requireShipOperator(ctx);
  const kind = "ship-ammo-test-access",
    request = archiveJson(args);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const { characterId, shipId } = args;
  const table = ctx.db.shipAmmoTest;
  const old = table.shipId.find(shipId);
  if (args.allowed) {
    const actor = ctx.db.character.id.find(characterId);
    if (
      !actor ||
      actor.shipId !== shipId ||
      !ctx.db.ship.id.find(shipId)?.owner.isEqual(actor.owner) ||
      ctx.db.gameShipAccess.shipId.find(shipId)?.characterId !== characterId
    )
      throw new SenderError("Current owned ship required");
    const row = { shipId, characterId, enabled: false };
    if (old) table.shipId.update(row);
    else table.insert(row);
  } else if (old?.characterId === characterId) table.shipId.delete(shipId);
  else throw new SenderError("Test access changed");
  ctx.db.shipOperatorOperation.insert({
    kind,
    principal: ctx.sender,
    operationId: args.operationId,
    request,
    summaryJson: request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export function setShipAmmoTest(
  ctx: Context,
  args: Command & { enabled: boolean },
) {
  const auth = authorize(ctx, args, "ship-ammo-test");
  if (auth.replay) return;
  const table = ctx.db.shipAmmoTest;
  const test = table.shipId.find(args.shipId);
  if (test?.characterId !== auth.actor.id)
    throw new SenderError("Ammunition test access required");
  table.shipId.update({ ...test, enabled: args.enabled });
  auth.commit();
}

export function rearmShip(
  ctx: Context,
  args: Command & {
    bank: string;
    source: string;
    stationId: string;
    expectedPrice: number;
  },
) {
  const { shipId, bank, source, stationId, expectedPrice } = args;
  const auth = authorize(ctx, args, "ship-rearm");
  if (auth.replay) return;
  if (bank !== "guns" && bank !== "missiles")
    throw new SenderError("Invalid weapon bank");
  const db = ctx.db;
  if (
    db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    db.input.characterId.find(auth.actor.id)?.sprint
  )
    throw new SenderError("Leave cruise before rearming");
  if (source !== "station") throw new SenderError("Invalid ammunition source");
  const rig = loadRig(ctx, shipId);
  if (!rig) throw new SenderError("Powered equipment required");
  if (serviceStation(db, shipId)?.stationId !== stationId)
    throw new SenderError("Stop within the station service radius");
  for (const box of ammoBoxes(db, shipId).values()) settleAmmoStore(ctx, box);
  const q = plan(ctx, rig, bank);
  if (!q.price) throw new SenderError("Weapons and spare rounds are full");
  if (expectedPrice !== q.price) throw new SenderError("Rearm quote changed");

  // Only what the station has, and only that is paid.
  const shelves = ammoShelves(ctx, stationId),
    sold = new Map<string, number>(),
    take = <T extends Rounds>(load: T): T[] => {
      const already = sold.get(load.itemId) ?? 0,
        has =
          (shelves?.stock.get(load.itemId) ?? (shelves ? 0 : Infinity)) -
          already,
        rounds = Math.min(load.rounds, has);
      if (rounds <= 0) return [];
      sold.set(load.itemId, already + rounds);
      return [{ ...load, rounds }];
    },
    weapons = q.weapons.flatMap(take),
    spare = q.spare.flatMap(take);
  if (!sold.size)
    throw new SenderError("The station has none of these rounds left");
  const cost = BigInt(
    [...sold].reduce((sum, [id, n]) => sum + priceOf(id, n), 0),
  );
  const wallet = db.characterWallet.characterId.find(auth.actor.id);
  if (!wallet?.owner.isEqual(auth.actor.owner) || wallet.credits < cost)
    throw new SenderError("Insufficient station credits");
  shelves?.sell(sold, auth.actor.id, args.operationId, cost);
  const paid = changeMoney(ctx, auth.actor, {
    currency: CREDITS,
    delta: -cost,
    reason: "ship-rearm",
    operationId: args.operationId,
    ref: shipId,
  });
  auth.commit(stationId, -cost, paid.revision);

  for (const { mountId, box, itemId, rounds } of weapons)
    loadRounds(ctx, rig, mountId, box, (id) => (id === itemId ? rounds : 0));
  if (spare.length) {
    const left = new Map(spare.map((s) => [s.itemId, s.rounds]));
    for (const [mountId, box] of roomForSpares(ctx, rig, spare).magazines)
      for (const [id, n] of Object.entries(
        loadRounds(ctx, rig, mountId, box, (item) => left.get(item) ?? 0),
      ))
        left.set(id, left.get(id)! - n);
    const { ops } = gridRoomFor(ctx, shipId, Object.fromEntries(left));
    putGoods(ctx, auth.actor, shipId, ops);
  }
  if (db.shipLastShot.shipId.find(shipId))
    keepLastShot(ctx, shipId, { shotsLeft: plan(ctx, rig, "guns").left });
}

/** Shared by operator-only range maintenance. Callers authorize and record. */
export function restoreHull(ctx: Context, shipId: string, rig: Layout) {
  const { db } = ctx;
  const damage = [...db.shipComponentDamage.by_ship.filter(shipId)];
  const voxels = [...db.shipVoxelDamage.by_ship.filter(shipId)];
  clearSurfaceDamage(db, shipId);
  for (const row of damage) db.shipComponentDamage.id.delete(row.id);
  for (const row of voxels) db.shipVoxelDamage.id.delete(row.id);
  if (voxels.length) {
    invalidateShipVoxelBreaches(shipId);
    touchShipAtmosphere(ctx, shipId);
  }
  for (const row of [...db.shipDisruption.by_ship.filter(shipId)])
    db.shipDisruption.key.delete(row.key);
  noteShipWounds(ctx, shipId);

  // Invalidate queued hits even on fittings still at full availability.
  // The usual damage consumer records their revision mismatch as stale.
  const binding = db.constructionFlightBinding.shipId.find(shipId);
  if (binding) {
    for (const f of [...db.constructionFlightFitting.by_ship.filter(shipId)]) {
      if (
        !f.installed ||
        !f.sourceDeviceId.startsWith("mount-") ||
        (f.kind !== "actuator" && f.kind !== "computer")
      )
        continue;
      updatePart(db, "constructionFlightFitting", {
        ...f,
        availability: 1,
        revision: f.revision + 1n,
      });
    }
    updatePart(db, "constructionFlightBinding", {
      ...binding,
      revision: binding.revision + 1n,
    });
    markShipFlightDirty(ctx, shipId);
  }
  markShipSystemsDirty(ctx, shipId, "damage");
  wakeShip(db, shipId);

  let restoredGrams = 0n;
  let capacity = 0;
  const boxes = ammoBoxes(db, shipId);
  for (const mount of rig.doc.mounts) {
    const item = rig.installed(mount.id);
    if (item?.shield?.role === "generator") capacity += item.shield.capacityHp;
    const box = boxes.get(mount.id);
    if (box)
      for (const [id, n] of Object.entries(
        loadRounds(ctx, rig, mount.id, box, () => Infinity),
      )) {
        const type = shipAmmoTypeOf(id),
          ammo = rig.definitions.ammoTypes.find((a) => a.id === type)!;
        restoredGrams += BigInt(n * gramsOf(ammo));
      }
    const slot = mountSlotKey(shipId, mount.id);
    const reserve = db.shipReserve.key.find(slot);
    if (reserve) {
      restoredGrams += reserve.spentGrams;
      db.shipReserve.key.update({ ...reserve, spentGrams: 0n });
    }
    for (const debt of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(debt.key);
  }
  const guns = plan(ctx, rig, "guns").left;
  const missiles = plan(ctx, rig, "missiles").left;
  if (db.shipLastShot.shipId.find(shipId))
    keepLastShot(ctx, shipId, { shotsLeft: guns });
  const now = ctx.timestamp.microsSinceUnixEpoch;
  // Only the normal power solve can bring the emitters online.
  const capacityHp = capacity / SHIELD_SECTORS;
  for (const bank of [...db.shieldSector.by_ship.filter(shipId)])
    db.shieldSector.key.update({
      ...bank,
      capacityHp,
      chargeHp: capacityHp,
      rechargeAtMicros: 0n,
      rechargePerS: 0,
      updatedMicros: now,
    });
  return {
    components: damage.length,
    voxels: voxels.length,
    restoredGrams: Number(restoredGrams),
    guns,
    missiles,
    shieldCapacityHp: capacity,
  };
}

// Range maintenance deliberately bypasses the helm and power checks. Never
// grant this through a game identity, including unlimited ammunition testers.
export function resetTestShip(
  ctx: Context,
  args: Command & { characterId: string },
) {
  requireShipOperator(ctx);
  const { db } = ctx;
  const { shipId, characterId, operationId } = args;
  const kind = "reset-test-ship";
  const request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const actor = db.character.id.find(characterId);
  if (
    !actor ||
    actor.shipId !== shipId ||
    !db.ship.id.find(shipId)?.owner.isEqual(actor.owner) ||
    db.gameShipAccess.shipId.find(shipId)?.characterId !== characterId
  )
    throw new SenderError("Current owned ship required");
  if (db.shipTransit.shipId.find(shipId)?.reason === "")
    throw new SenderError("Drop out of supercruise before range maintenance");
  const rig = readShipArmament(ctx, shipId);
  if (!rig) throw new SenderError("Installed prefab required");

  const result = restoreHull(ctx, shipId, rig);
  db.shipOperatorOperation.insert({
    kind,
    principal: ctx.sender,
    operationId,
    request,
    summaryJson: archiveJson({
      shipId,
      ...result,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
