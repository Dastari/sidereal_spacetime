/**
 * Refill a suit's thruster propellant from a finite tank aboard (#186).
 *
 * The client names a tank and the revisions it saw. Ownership or crew access, reach, clear line
 * of sight, stock and the amount are all decided here, and the litres leave the tank in the same
 * transaction that adds them to the suit. Oxygen, power and the seal are untouched.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { SUIT_PROPELLANT_LIQUID } from "@sidereal/content/cargo-containers";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { isDead } from "./combat-damage";
import {
  assertPhysicalContainerReachable,
  bumpContainerRevision,
  connectedActor,
  resolveContainerAccess,
} from "./cargo-containers";
import {
  checkSuitReceipt,
  defaultSuitRow,
  normalizeSuit,
  writeSuit,
  writeSuitReceipt,
} from "./eva";
import { markShipFlightDirty } from "./construction-flight-dirty";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Ignore float dust, so a full suit or a drained tank reads as such. */
const MIN_REFILL_KG = 1e-6;

export interface RefillSuitPropellantArgs {
  containerId: string;
  expectedContainerRevision: bigint;
  expectedSuitRevision: bigint;
  operationId: string;
}

export function refillSuitPropellant(
  ctx: Context,
  args: RefillSuitPropellantArgs,
) {
  const actor = connectedActor(ctx);
  if (isDead(ctx, actor.id)) throw new SenderError("Character is dead");
  const receipt = checkSuitReceipt(ctx, actor, args.operationId, {
    kind: "refill-suit-propellant",
    containerId: args.containerId,
    expectedContainerRevision: args.expectedContainerRevision,
    expectedSuitRevision: args.expectedSuitRevision,
  });
  if (receipt.replay) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const tank = resolveContainerAccess(ctx, actor, args.containerId, now);
  if (
    tank.kind !== "cargo" ||
    tank.cargoRow?.sizeClass !== "suit-propellant-tank" ||
    tank.container.kind !== "liquid" ||
    tank.container.liquidType !== SUIT_PROPELLANT_LIQUID
  )
    throw new SenderError("A suit propellant tank is required");
  assertPhysicalContainerReachable(ctx, actor, tank);
  if (tank.revision !== args.expectedContainerRevision)
    throw new SenderError("Propellant tank changed: check it and try again");

  const stored = ctx.db.evaSuit.characterId.find(actor.id);
  const suit = stored
    ? normalizeSuit(stored)
    : defaultSuitRow(ctx, actor.id, actor.owner, 0);
  if (suit.revision !== args.expectedSuitRevision)
    throw new SenderError("Suit revision conflict");

  const needKg = EVA_SUIT_RESOURCES.maxPropellantKg - suit.propellantKg;
  if (needKg <= MIN_REFILL_KG)
    throw new SenderError("Suit propellant is already full");
  const density = LIQUID_DENSITY_KG_PER_LITRE[SUIT_PROPELLANT_LIQUID]!;
  const stockKg = tank.container.amountLitres * density;
  if (stockKg <= MIN_REFILL_KG)
    throw new SenderError("Suit propellant tank is empty");
  const movedKg = Math.min(needKg, stockKg);

  ctx.db.inventoryContainer.id.update({
    ...tank.container,
    amountLitres: Math.max(0, tank.container.amountLitres - movedKg / density),
  });
  bumpContainerRevision(ctx, tank, now, new Set());
  writeSuit(ctx, {
    ...suit,
    propellantKg: Math.min(
      EVA_SUIT_RESOURCES.maxPropellantKg,
      suit.propellantKg + movedKg,
    ),
    revision: suit.revision + 1n,
  });
  markShipFlightDirty(ctx, tank.shipId);
  writeSuitReceipt(ctx, actor, receipt.id, receipt.request);
}
