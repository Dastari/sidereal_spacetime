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
  loadMagazine,
  magazineBoxes,
  magazineFeed,
  magazineNeeds,
  settleMagazineOf,
} from "./ship-magazines";
import { moveStock, stockedShelves } from "./station-economy";
import {
  shipAmmoItemId,
  shipAmmoPrice,
  shipAmmoTypeOf,
} from "@sidereal/content/ship-ammunition";
import { weaponCycle } from "@sidereal/sim/ship-defense";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { readShipArmament, loadRig, pilot } from "./ship-mount-activation";
import { gridRoots, shipStores, consumeShipStores } from "./ship-manifest";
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
  return station ? [station] : [];
}

type Load = {
  slot: string;
  mountId: string;
  /** Into the places of the magazine, and not off its ledger. */
  boxed?: boolean;
  typeKey?: string;
  itemId: string;
  rounds: number;
  grams: bigint;
};
function stores(db: Reader["db"], shipId: string) {
  const counts = new Map<string, number>();
  const onGrid = gridRoots(db, shipId);
  for (const { definitionId, quantity, rootContainerId } of shipStores(
    db,
    shipId,
  ))
    if (onGrid.has(rootContainerId))
      counts.set(definitionId, (counts.get(definitionId) ?? 0) + quantity);
  return counts;
}

// A magazine may feed several barrels. Count its capacity only once. Each
// debit is typed so e.g. cheap point defence rounds cannot replace flak.
function plan(
  db: Reader["db"],
  rig: Layout,
  bank: Bank,
  stock: Map<string, number> | undefined,
  ready?: (mountId: string) => boolean,
) {
  const supplies = new Map<
    string,
    { grams: number; perShot: number; category: string }
  >();
  for (const arc of rig.arcs) {
    const weapon = rig.installed(arc.mount)?.weapon;
    if (
      arc.category !== "weapon" ||
      !(arc.rangeM > 0) ||
      !weapon?.ammoType ||
      (weapon.class === "missile" ? "missiles" : "guns") !== bank
    )
      continue;
    const round = rig.definitions.ammoTypes.find(
      (a) => a.id === weapon.ammoType,
    );
    if (!round || !(weapon.roundsPerShot > 0) || supplies.has(round.id))
      continue;
    supplies.set(round.id, {
      grams: Math.round(round.massKgPerRound * 1000),
      perShot: weaponCycle(
        rig.installed(arc.mount)!,
        db.shipWeaponCycle.key.find(mountSlotKey(rig.shipId, arc.mount))?.mode,
      ).roundsPerShot,
      category: round.ammoClass,
    });
  }
  let left = 0,
    price = 0,
    spares = 0,
    compatible = false;
  const loads: Load[] = [];
  const boxes = magazineBoxes(db, rig.shipId);
  const counted = new Set<string>();
  const due = new Set<string>();
  const remaining = new Map(stock);
  for (const mount of rig.doc.mounts) {
    const mag = rig.installed(mount.id)?.magazine;
    if (!mag || (ready && !ready(mount.id))) continue;
    const slot = mountSlotKey(rig.shipId, mount.id);
    const types = [...supplies].filter(
      ([id, r]) => mag.ammoClass === r.category && mag.ammoTypes.includes(id),
    );
    if (!types.length) continue;
    compatible = true;
    if (boxes.has(mount.id)) {
      const [[first, { grams, perShot }]] = types,
        ammo = rig.definitions.ammoTypes.find((a) => a.id === first)!,
        feed = magazineFeed(db, rig, boxes, mount.id, ammo);
      left += Math.floor(feed.available / (grams * perShot));
      const needs = magazineNeeds(db, rig, boxes, mount.id);
      for (const [id] of types) {
        counted.add(id);
        const itemId = shipAmmoItemId(id),
          needed = needs.get(itemId) ?? 0;
        if (!needed) continue;
        price += needed * shipAmmoPrice(id);
        due.add(id);
        const has = stock ? (remaining.get(itemId) ?? 0) : needed,
          rounds = Math.min(needed, has);
        if (!rounds) continue;
        remaining.set(itemId, has - rounds);
        loads.push({
          ...{ slot, mountId: mount.id, boxed: true },
          ...{ itemId, rounds, grams: 0n },
        });
      }
      continue;
    }
    const spent = db.shipReserve.key.find(slot)?.spentGrams ?? 0n;
    const available = Math.max(
      0,
      Math.floor(mag.capacityKg * 1000) - Number(spent),
    );
    const primary = types[0][1];
    left += Math.floor(available / (primary.grams * primary.perShot));
    for (const [id] of types) counted.add(id);
    if (!spent) continue;
    const records = [...db.shipAmmoSpent.by_slot.filter(slot)];
    const legacy = spent - records.reduce((n, r) => n + r.grams, 0n);
    // Before typed spending was introduced the only record was mass.
    // Allocate that balance once to the primary compatible feed.
    const debts = records.map((r) => ({
      ammoType: r.ammoType,
      grams: r.grams,
      typeKey: r.key as string | undefined,
    }));
    if (legacy > 0n)
      debts.push({ ammoType: types[0][0], grams: legacy, typeKey: undefined });
    if (legacy < 0n) continue;
    for (const debt of debts) {
      const type = types.find(([id]) => id === debt.ammoType)?.[1];
      if (!type || !debt.grams) continue;
      const itemId = shipAmmoItemId(debt.ammoType);
      const needed = Math.ceil(Number(debt.grams) / type.grams);
      price += needed * shipAmmoPrice(debt.ammoType);
      due.add(debt.ammoType);
      const availableRounds = stock ? (remaining.get(itemId) ?? 0) : needed;
      const rounds = Math.min(needed, availableRounds);
      if (!rounds) continue;
      remaining.set(itemId, availableRounds - rounds);
      loads.push({
        slot,
        mountId: mount.id,
        typeKey: debt.typeKey,
        itemId,
        rounds,
        grams: rounds === needed ? debt.grams : BigInt(rounds * type.grams),
      });
    }
  }
  if (stock)
    for (const id of due.size ? due : counted)
      spares += stock.get(shipAmmoItemId(id)) ?? 0;
  return {
    left: compatible ? left : -1,
    spares: compatible ? spares : -1,
    price,
    loads,
  };
}

export function ownShipRearm(ctx: Reader) {
  const actor = seated(ctx);
  if (!actor) return [];
  const { shipId } = actor;
  const rig = readShipArmament(ctx, shipId);
  if (!rig) return [];
  const stock = stores(ctx.db, shipId);
  const guns = plan(ctx.db, rig, "guns", stock),
    missiles = plan(ctx.db, rig, "missiles", stock);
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
      gunPrice: guns.price,
      missilePrice: missiles.price,
      credits: wallet?.owner.isEqual(actor.owner) ? wallet.credits : 0n,
      canTest,
      unlimited: canTest && !!tester?.enabled,
    },
  ];
}

/** The ship ammunition in the shops of a station. A place without shops, like the shared depot, has no
 * shelves and gives as much as is paid for. */
function ammoShelves(ctx: Context, stationId: string) {
  const plan = ctx.db.stationPlanHost?.stationId.find(stationId)?.planId;
  if (!plan) return undefined;
  const shelves = stockedShelves(ctx, stationId, plan).filter(
    ({ offer }) => offer.goods === "ship-ammo" && offer.quality === "common",
  );
  return {
    stock: new Map(shelves.map((s) => [s.offer.definitionId, s.quantity])),
    sell: (
      sold: ReadonlyMap<string, number>,
      actorId: string,
      ref: string,
      spent: bigint,
    ) =>
      moveStock(ctx, stationId, {
        ...{ kind: "ship-rearm", actorId, ref, spent },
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
  const rig = loadRig(ctx, shipId);
  if (!rig) throw new SenderError("Powered equipment required");
  for (const { containerId } of magazineBoxes(db, shipId).values())
    settleMagazineOf(ctx, containerId);
  const station = source === "station" ? serviceStation(db, shipId) : undefined;
  if (source === "station" && station?.stationId !== stationId)
    throw new SenderError("Stop within the station service radius");
  const shelves = station && ammoShelves(ctx, stationId);
  const q = plan(
    db,
    rig,
    bank,
    source === "cargo" ? stores(db, shipId) : shelves?.stock,
    rig.ready,
  );
  if (!q.price) throw new SenderError("Magazine full or unavailable");
  if (source === "cargo") {
    if (stationId || expectedPrice !== 0)
      throw new SenderError("Invalid cargo request");
    if (!q.loads.length)
      throw new SenderError("No compatible rounds in ship storage");
    const items = new Map<string, number>();
    for (const load of q.loads)
      items.set(load.itemId, (items.get(load.itemId) ?? 0) + load.rounds);
    for (const [id, qty] of items) consumeShipStores(ctx, shipId, id, qty);
    auth.commit();
  } else if (source === "station") {
    if (expectedPrice !== q.price) throw new SenderError("Rearm quote changed");
    if (!q.loads.length)
      throw new SenderError("The station has none of these rounds left");
    // Only what the station has, and only that is paid.
    const sold = new Map<string, number>();
    for (const { itemId, rounds } of q.loads)
      sold.set(itemId, (sold.get(itemId) ?? 0) + rounds);
    const cost = BigInt(
      [...sold].reduce(
        (sum, [id, n]) => sum + n * shipAmmoPrice(shipAmmoTypeOf(id)),
        0,
      ),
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
  } else throw new SenderError("Invalid ammunition source");
  for (const mountId of new Set(
    q.loads.flatMap((l) => (l.boxed ? [l.mountId] : [])),
  ))
    loadMagazine(
      ctx,
      shipId,
      mountId,
      (id) =>
        q.loads.find((l) => l.mountId === mountId && l.itemId === id)?.rounds ??
        0,
    );
  for (const load of q.loads) {
    if (load.boxed) continue;
    const reserve = db.shipReserve.key.find(load.slot)!;
    db.shipReserve.key.update({
      ...reserve,
      spentGrams: reserve.spentGrams - load.grams,
    });
    if (load.typeKey) {
      const debt = db.shipAmmoSpent.key.find(load.typeKey)!;
      db.shipAmmoSpent.key.update({
        ...debt,
        grams: debt.grams - load.grams,
      });
    }
  }
  const state = db.shipDefense.shipId.find(shipId);
  if (state)
    db.shipDefense.shipId.update({
      ...state,
      shotsLeft: plan(db, rig, bank, new Map()).left,
    });
}

/** Shared by operator-only range maintenance. Callers authorize and record. */
export function restoreHull(ctx: Context, shipId: string, rig: Layout) {
  const { db } = ctx;
  const damage = [...db.shipComponentDamage.by_ship.filter(shipId)];
  const voxels = [...db.shipVoxelDamage.by_ship.filter(shipId)];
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
  for (const mount of rig.doc.mounts) {
    const item = rig.installed(mount.id);
    if (item?.shield?.role === "generator") capacity += item.shield.capacityHp;
    if (!item?.magazine) continue;
    const slot = mountSlotKey(shipId, mount.id);
    for (const [id, n] of Object.entries(
      loadMagazine(ctx, shipId, mount.id, () => Infinity),
    )) {
      const type = shipAmmoTypeOf(id),
        ammo = rig.definitions.ammoTypes.find((a) => a.id === type)!;
      restoredGrams += BigInt(n * Math.round(1000 * ammo.massKgPerRound));
    }
    const reserve = db.shipReserve.key.find(slot);
    if (reserve) {
      restoredGrams += reserve.spentGrams;
      db.shipReserve.key.update({ ...reserve, spentGrams: 0n });
    }
    for (const debt of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(debt.key);
  }
  const guns = plan(db, rig, "guns", new Map()).left;
  const missiles = plan(db, rig, "missiles", new Map()).left;
  const defense = db.shipDefense.shipId.find(shipId);
  if (defense) db.shipDefense.shipId.update({ ...defense, shotsLeft: guns });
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
