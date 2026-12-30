import {
  advanceIntake,
  deliverFreight,
  dropIntake,
  releaseIntake,
  startIntake,
  routePile,
  unavailable,
} from "./salvage-intake";
import { isDead } from "./combat-damage";
import { fittedDevices } from "./ship-running";
import { atShipConsole, mayAboard } from "./ship-crew-access";
/**
 * The tractor projector of a ship brings a pile into its hold (#981). The way takes a few seconds,
 * by the distance. Nothing is written while it lasts: the pile stays where it is until it arrives,
 * and the picture shows it on its way. Goods are moved by `collectPile`, as for everybody else.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import {
  projectorsForPickup,
  salvageProjectors,
} from "@sidereal/sim/salvage-projector";
import { shipToWorld } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { canAccessShipCargo } from "./cargo-containers";
import { isShipDestroyed } from "./combat-damage";
import { hullBetween } from "./eva";
import {
  collectPileDetailed,
  deleteEmptySalvageContainer,
  holdRefusal,
} from "./salvage";
import {
  recordSalvageAbortReceipt,
  recordSalvageTransferReceipt,
} from "./salvage-receipt";
import { outsideHull } from "./scrap";
import { openExteriorDoors, shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { spaceObserver } from "./shared-world-views";
import {
  mountWithoutPower,
  pilot,
  readShipArmament,
} from "./ship-mount-activation";
import { isShipLockedInTransit } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;

const SPEED_MS = 12;
/** To take hold of it, and to lift it in. */
const EXTRA_S = 1.5;
/** A beam that has it holds on a little farther than it reaches out. */
const HOLD_MARGIN = 1.1;
const ITEMS_PER_STEP = 24;

/** Throw a Line (#1465) pulls the same way: from an open door, without power, at its own speed. */
const LINE = "line:";
/** Where the pull of this row comes from. */
function pullsFrom(
  ctx: Context,
  binding: NonNullable<ReturnType<typeof shipPrefabBinding>>,
  mountId: string,
) {
  if (!mountId.startsWith(LINE)) {
    const rig = readShipArmament(ctx, binding.shipId);
    return (
      rig &&
      salvageProjectors(rig.doc, rig.catalog, rig.installed).find(
        (p) => p.mountId === mountId,
      )
    );
  }
  const id = mountId.slice(LINE.length),
    door =
      openExteriorDoors(ctx.db, binding).has(id) &&
      binding.eva.entries.find((entry) => entry.id === id);
  return door
    ? { mountId, at: door.hatch, rangeM: ABILITY_RULES.lineReachM }
    : undefined;
}

const fail = (message: string): never => {
  throw new SenderError(message);
};

/** Why this projector does not work now, if it does not. */
function idle(ctx: Context, shipId: string, mountId: string) {
  if (mountId.startsWith(LINE)) return undefined;
  const key = "mount:" + mountId;
  const damage = ctx.db.shipComponentDamage.id.find(`${shipId}|${key}`);
  if (damage?.state === "destroyed" || damage?.state === "detached")
    return "The tractor projector is destroyed";
  // A switch can open between the last power solve and this command.
  const device = fittedDevices(ctx.db, shipId).find((d) => d.mountId === key);
  if (
    !device ||
    ctx.db.shipDeviceSwitch.deviceId.find(device.id)?.enabled === false
  )
    return "The tractor projector is switched off";
  return mountWithoutPower(ctx, shipId, mountId, "tractor projector");
}

const taken = (ctx: Context, salvageId: string) =>
  !!ctx.db.shipSalvageBeam.salvageId.find(salvageId) ||
  !!ctx.db.shipSalvageDrone?.salvageId.find(salvageId) ||
  !!ctx.db.tractorBeamLink.by_target
    .filter(["salvage_container", salvageId])
    [Symbol.iterator]()
    .next().value?.active;

/** Pull a pile to an open door of the ship with a thrown line. */
export function linePile(
  ctx: Context,
  characterId: string,
  shipId: string,
  doorId: string,
  salvageId: string,
  apartM: number,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    pile = ctx.db.salvageContainer.id.find(salvageId)!;
  if (taken(ctx, salvageId)) fail("Another beam has it");
  const refusal = holdRefusal(ctx, pile, shipId);
  if (refusal) fail(refusal);
  const seconds = EXTRA_S + apartM / ABILITY_RULES.lineReelMs;
  ctx.db.shipSalvageBeam.insert({
    salvageId,
    shipId,
    mountId: LINE + doorId,
    characterId,
    startMicros: now,
    endMicros: now + BigInt(Math.round(seconds * 1e6)),
  });
  return seconds;
}

export function collectSalvage(
  ctx: Context,
  { shipId, salvageId }: { shipId: string; salvageId: string },
) {
  const actor = pilot(ctx, shipId, "cargo"),
    now = ctx.timestamp.microsSinceUnixEpoch,
    beams = ctx.db.shipSalvageBeam,
    binding = shipPrefabBinding(ctx.db, shipId),
    pose = shipMotionOf(ctx.db, shipId),
    pile = ctx.db.salvageContainer.id.find(salvageId);
  if (!canAccessShipCargo(ctx, shipId, actor, now))
    fail("You may not use the hold of this ship");
  if (
    !binding ||
    !pose ||
    !pile ||
    pile.shipId ||
    pile.expiresMicros <= now ||
    pile.systemId !== pose.systemId
  )
    return fail("It is no longer there");
  const held = beams.salvageId.find(salvageId);
  if (held?.shipId === shipId) return;
  if (taken(ctx, salvageId)) fail("Another beam has it");
  if (unavailable(ctx, shipId, binding)) fail("Ship unavailable for salvage");
  if (!spaceObserver(ctx)?.sees(pile)) fail("Pickup out of sight");
  const rig = readShipArmament(ctx, shipId);
  const all = rig ? salvageProjectors(rig.doc, rig.catalog, rig.installed) : [];
  if (!all.length) fail("This ship has no tractor projector");
  const refusal = holdRefusal(ctx, pile, shipId);
  if (refusal) fail(refusal);
  // A pile keeps its world position during the tow. Check the sector only
  // when adding a load, never retarget or shed a valid pull as the ship turns.
  const loads = new Map<string, ({ x: number; y: number } | null)[]>();
  for (const beam of beams.by_ship.filter(shipId)) {
    if (beam.mountId.startsWith(LINE)) continue;
    const load = ctx.db.salvageContainer.id.find(beam.salvageId);
    // Even a vanished pile occupies its channel until the step releases it.
    const group = loads.get(beam.mountId) ?? [];
    group.push(load ?? null);
    loads.set(beam.mountId, group);
  }
  let busy = false;
  let why = "Too far away";
  for (const { mountId: id, at, x, y, apart, available } of projectorsForPickup(
    all,
    pose,
    pile,
    loads,
  )) {
    const no = idle(ctx, shipId, id);
    if (no) why = no;
    else if (!available) busy = true;
    else if (
      !routePile(salvageId) &&
      hullBetween(ctx, pose.systemId, { x, y }, pile, shipId)
    )
      why = "A hull is in the way";
    else {
      const micros = Math.round((EXTRA_S + apart / SPEED_MS) * 1e6);
      const endMicros = routePile(salvageId)
        ? startIntake(
            ctx,
            { shipId, salvageId, mountId: id, characterId: actor.id },
            binding,
            pose,
            pile,
            at,
          )
        : now + BigInt(micros);
      // A roof intake can be obstructed on just one side of the hull.
      // startIntake commits a route only on success.
      if (typeof endMicros === "string") {
        why = endMicros;
        continue;
      }
      beams.insert({
        salvageId,
        shipId,
        mountId: id,
        characterId: actor.id,
        startMicros: now,
        endMicros,
      });
      return;
    }
  }
  fail(busy ? "The beam still has something" : why);
}

/** Each world step: beams that broke, and piles that have arrived. */
export function stepShipSalvageBeams(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    beams = ctx.db.shipSalvageBeam;
  let left = ITEMS_PER_STEP - deliverFreight(ctx, ITEMS_PER_STEP);
  for (const beam of [...beams.iter()]) {
    const { salvageId, shipId, mountId } = beam,
      end = (early = false) => {
        if (early) releaseIntake(ctx, salvageId);
        else dropIntake(ctx, salvageId);
        beams.salvageId.delete(salvageId);
      },
      binding = shipPrefabBinding(ctx.db, shipId),
      pose = shipMotionOf(ctx.db, shipId),
      pile = ctx.db.salvageContainer.id.find(salvageId),
      projector = binding && pullsFrom(ctx, binding, mountId);
    const operator = ctx.db.character.id.find(beam.characterId);
    const shipDestroyed = isShipDestroyed(ctx, shipId);
    const operatorAuthorized =
      !!operator?.connected &&
      operator.shipId === shipId &&
      mayAboard(
        { db: ctx.db, sender: operator.owner },
        operator.id,
        shipId,
        "cargo",
        now,
      );
    if (
      !operatorAuthorized ||
      !pose ||
      !pile ||
      !projector ||
      (!mountId.startsWith(LINE) &&
        (pile.shipId || pile.expiresMicros <= now)) ||
      pile.systemId !== pose.systemId ||
      shipDestroyed ||
      isShipLockedInTransit(ctx.db, shipId)
    ) {
      if (!shipDestroyed) {
        const reason =
          !pile || (pose && pile.systemId !== pose.systemId)
            ? "Salvage no longer in space"
            : !operator?.connected || operator.shipId !== shipId
              ? "Operator left the ship"
              : !operatorAuthorized
                ? "Cargo access lost"
                : !projector
                  ? "This ship has no tractor projector"
                  : "Ship unavailable for salvage";
        recordSalvageAbortReceipt(ctx, {
          shipId,
          salvageId,
          method: "beam",
          sourceName: pile?.sourceName ?? "Salvage",
          reason,
          now,
        });
      }
      end(true);
      continue;
    }
    const [x, y] = shipToWorld(pose, projector.at);
    const beamProblem = idle(ctx, shipId, mountId);
    if (
      Math.hypot(pile.x - x, pile.y - y) > projector.rangeM * HOLD_MARGIN ||
      beamProblem
    ) {
      recordSalvageAbortReceipt(ctx, {
        shipId,
        salvageId,
        method: "beam",
        sourceName: pile.sourceName,
        reason: beamProblem ?? "Moved out of tractor beam range",
        now,
      });
      end(true);
      continue;
    }
    const route = ctx.db.salvageIntake?.salvageId.find(salvageId);
    // Routed jobs recheck the station and ship inside advanceIntake. Direct
    // loads (including whole freight) need the same check at consumption.
    if (!route && !mountId.startsWith(LINE)) {
      const seat = ctx.db.station.shipId.find(shipId);
      if (
        !seat?.operational ||
        isDead(ctx, operator.id) ||
        ctx.db.evaBody.characterId.find(operator.id) ||
        (seat.occupantId !== operator.id &&
          !atShipConsole(
            { db: ctx.db, sender: operator.owner },
            operator.id,
            shipId,
            "cargo",
            now,
          )) ||
        unavailable(ctx, shipId, binding)
      ) {
        end(true);
        continue;
      }
    }
    let crateId: string | undefined;
    if (route) {
      const result = advanceIntake(ctx, route, binding, pose);
      if (result === "drop") {
        recordSalvageAbortReceipt(ctx, {
          shipId,
          salvageId,
          method: "beam",
          sourceName: pile.sourceName,
          reason: route.notice || "Beam lost the path to the hold",
          now,
        });
        end(true);
      } else if (result === "landed") end(false);
      if (typeof result === "object") crateId = result.crateId;
      else if (result !== "ready") continue;
    }
    if (beam.endMicros > now || left <= 0) continue;
    const sourceName = pile.sourceName;
    const delivery = collectPileDetailed(
      ctx,
      salvageId,
      shipId,
      {
        causationId: `ship-beam:${salvageId}`,
        actorId: beam.characterId,
      },
      left,
      crateId,
    );
    left -= delivery.moved;
    deleteEmptySalvageContainer(ctx, salvageId);
    if (!delivery.done) {
      if (delivery.moved > 0)
        recordSalvageTransferReceipt(ctx, {
          shipId,
          salvageId,
          method: "beam",
          sourceName,
          delivery,
          continuing: true,
          now,
        });
      continue;
    }
    end();
    // What did not fit now floats beside the ship.
    const rest = ctx.db.salvageContainer.id.find(salvageId);
    recordSalvageTransferReceipt(ctx, {
      shipId,
      salvageId,
      method: "beam",
      sourceName,
      delivery,
      stopReason: rest
        ? (holdRefusal(ctx, rest, shipId) ?? "Could not store salvage")
        : undefined,
      continuing: false,
      now,
    });
    if (!rest) continue;
    const [restX, restY] = shipToWorld(
        pose,
        outsideHull(binding.eva, projector.at),
      ),
      { cellX, cellY } = spatialCell({ x: restX, y: restY });
    ctx.db.salvageContainer.id.update({
      ...rest,
      x: restX,
      y: restY,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  }
}
