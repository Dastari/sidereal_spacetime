/**
 * The jump drive as parts of a ship (#1203): what the plan has decides what `ship_jump_drive` says.
 * A drive that testers fitted without a plan stays as it is.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  isJumpDrivePart,
  isQuantumTankPart,
  quantumTankSize,
} from "@sidereal/content/jump-parts";
import { quantumTankLitres, technologyOf } from "@sidereal/content/technology";
import { QUANTUM_CANISTER_ID } from "@sidereal/content/quantum-canister";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  isJumpDrivePreCommitPhase,
  isQuantumTankSize,
  QUANTUM_FUEL_CANISTER,
  QUANTUM_FUEL_TANKS,
} from "@sidereal/sim/jump-drive";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { isShipCrew } from "./ship-crew-access";
import { bumpShipContainer } from "./hull-plans";
import { transaction } from "./inventory";
import { spendItemUnit } from "./medkit-use";
import { reachableCargoItems } from "./scoped-inventory-authority";
import { shipPrefabBinding } from "./ship-logic";
import { settleLine } from "./factory-lines";
import { ticksBetween } from "@sidereal/sim/factory-line";

import { wakeShipPower } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<
  Context["db"],
  "constructionInstance" | "shipComponentDamage" | "shipJumpDrive"
>;

function fail(message: string): never {
  throw new SenderError(message);
}

const partsOf = (doc: ShipPrefabDocumentV1 | undefined) => ({
  drive: doc?.mounts.find((m) => isJumpDrivePart(m.component)),
  tank: doc?.mounts.find((m) => isQuantumTankPart(m.component)),
});

/** Brings the drive and the tank of a ship in line with its plan, after it was built from `before`. */
export function settleBuiltJumpDrive(
  ctx: Context,
  shipId: string,
  before: ShipPrefabDocumentV1 | undefined,
  after: ShipPrefabDocumentV1,
) {
  const had = partsOf(before),
    has = partsOf(after);
  if (!had.drive && !had.tank && !has.drive && !has.tank) return;
  const table = ctx.db.shipJumpDrive,
    row = table.shipId.find(shipId);
  if (!has.drive && !has.tank) {
    if (row) table.shipId.delete(shipId);
    return;
  }
  const installed = !!has.drive,
    tankSize = has.tank ? quantumTankSize(has.tank.component) : "",
    tankCapacityL =
      has.tank && tankSize
        ? quantumTankLitres(
            QUANTUM_FUEL_TANKS[tankSize].capacityL,
            technologyOf(has.tank.component),
          )
        : 0,
    fuelL = Math.min(row?.fuelL ?? 0, tankCapacityL);
  writeTank(ctx, shipId, installed, tankSize, tankCapacityL, fuelL);
}

/** A core includes the smallest ship tank internally, without a drive or
 * a removable mount. Commission earlier cores once, on first use. */
export function stationTank(ctx: Context, shipId: string) {
  const tank = ctx.db.shipJumpDrive.shipId.find(shipId);
  if (tank) return tank;
  const capacity = QUANTUM_FUEL_TANKS.medium.capacityL;
  writeTank(ctx, shipId, false, "medium", capacity, capacity);
  return ctx.db.shipJumpDrive.shipId.find(shipId)!;
}

function writeTank(
  ctx: Context,
  shipId: string,
  installed: boolean,
  tankSize: string,
  tankCapacityL: number,
  fuelL: number,
) {
  const table = ctx.db.shipJumpDrive,
    row = table.shipId.find(shipId);
  if (
    row?.installed === installed &&
    row.tankSize === tankSize &&
    row.tankCapacityL === tankCapacityL &&
    row.fuelL === fuelL
  )
    return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    stopped = !row || isJumpDrivePreCommitPhase(row.phase);
  const next = {
    ...(row ?? {
      shipId,
      cooldownUntilMicros: 0n,
      sequenceId: 0n,
      originSystemId: "",
      targetSystemId: "",
      targetX: 0,
      targetY: 0,
      targetName: "",
      arrivalX: 0,
      arrivalY: 0,
      arrivalHeading: 0,
      revision: 0n,
    }),
    // A charge does not go on in a drive that was just worked on.
    ...(stopped && {
      phase: "standby",
      phaseStartedAtMicros: now,
      phaseDurationMicros: 0n,
      lastSteppedMicros: now,
      activePilotCharacterId: "",
      energyChargedMJ: 0,
      energyRequiredMJ: 0,
      powerAvailableKw: 0,
      fuelPlannedL: 0,
      reasonCode: "",
    }),
    ...{ installed, tankSize, tankCapacityL, fuelL },
  } as Parameters<typeof table.insert>[0];
  next.revision += 1n;
  if (row) table.shipId.update(next);
  else table.insert(next);
  wakeShipPower(ctx.db, shipId);
}

/** The tank of the plan is shot to pieces; one that testers fitted has nothing that can be hit. */
export function isQuantumTankDestroyed(db: Db, shipId: string) {
  const { tank } = partsOf(shipPrefabBinding(db, shipId)?.doc);
  return (
    !!tank &&
    db.shipComponentDamage.id.find(`${shipId}|mount:${tank.id}`)?.state ===
      "destroyed"
  );
}

export interface FillQuantumTankArgs {
  /** A canister of quantum fuel in reach. */
  itemId: string;
  expectedRevision: bigint;
  operationId: string;
}
/** Pours one canister into the tank of the jump drive. It is sealed: all of it goes in, or nothing. */
export function fillQuantumTank(ctx: Context, args: FillQuantumTankArgs) {
  transaction(ctx, args, "fill-quantum-tank", [args.itemId], (a) => {
    const { db } = ctx,
      { shipId } = a.actor,
      location = db.constructionLocation.characterId.find(a.actor.id);
    if (!shipId || location?.instanceId !== shipId)
      fail("Board a ship to fill its tank");
    const now = ctx.timestamp.microsSinceUnixEpoch;
    if (
      !ownedGameShipAccess(ctx, shipId, location.deckId, now).useObjects &&
      // A friend with the right to the cargo may give it fuel.
      !isShipCrew(ctx, a.actor, shipId, now)
    )
      fail("You cannot fill the tank of this ship");
    const item = db.inventoryItem.id.find(args.itemId);
    // The Freight exchange puts canisters into the storage of the ship, not into a pocket.
    const stored =
      !!item &&
      !a.canItem(item.id) &&
      reachableCargoItems(ctx).some(({ id }) => id === item.id);
    if (!item || !(stored || a.canItem(item.id)))
      fail("The canister is out of reach");
    if (item.definitionId !== QUANTUM_CANISTER_ID)
      fail("Only quantum fuel goes into this tank");
    const station = db.ownStation?.shipId.find(shipId);
    if (station && station.characterId !== a.actor.id)
      fail("Only the owner can fill the station tank");
    const lines = station ? [...db.factoryLine.by_instance.filter(shipId)] : [];
    // Close the time before the pour at the old level, including time asleep.
    for (const { id } of lines) {
      const floor = settleLine(ctx, id);
      const saved = db.factoryRun.lineId.find(id);
      if (!floor || !saved || ticksBetween(saved.savedMicros, now))
        fail("The factory is catching up. Try again in a moment.");
    }
    const row = station
      ? stationTank(ctx, shipId)
      : db.shipJumpDrive.shipId.find(shipId);
    if (!row || !isQuantumTankSize(row.tankSize))
      fail("This ship has no quantum fuel tank");
    if (isQuantumTankDestroyed(db, shipId))
      fail("The quantum fuel tank is destroyed. Repair it first");
    const { litres } = QUANTUM_FUEL_CANISTER;
    if (row.tankCapacityL - row.fuelL < litres)
      fail(
        `The tank is full: a canister of ${litres} l does not go in any more`,
      );
    db.shipJumpDrive.shipId.update({
      ...row,
      fuelL: row.fuelL + litres,
      revision: row.revision + 1n,
    });
    for (const { id } of lines) settleLine(ctx, id, () => {});
    spendItemUnit(ctx, item, {
      causationId: a.causationId ?? `quantum-fuel:${a.actor.id}`,
      actorId: a.actor.id,
    });
    if (stored) {
      db.inventoryItemMembership.itemId.delete(item.id);
      bumpShipContainer(ctx, item.containerId);
      markShipFlightDirty(ctx, shipId);
    }
  });
}
