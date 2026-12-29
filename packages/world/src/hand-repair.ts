import { surfaceWork } from "./surface-damage";
import { visitedDeck } from "./interior-visibility";
import { BATTLE_MARKS } from "@sidereal/content/battle-marks";
/**
 * Server side of repairs by hand (#422). `start_hand_repair` only begins the work; the world step
 * ends it, and only then is the part repaired and are the patch kits gone. Whoever moves away, dies
 * or leaves has done nothing and paid nothing. Rules and reasons: sim `hand-repair`.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { REPAIRS } from "@sidereal/content/industry-core";
import {
  HAND_REPAIR_ENDS,
  HAND_REPAIR_REACH_M,
  HAND_REPAIR_SLACK_M,
  boxDistanceM,
  holePatchPlan,
  partRepairPlan,
  type HandRepairOutcome,
  type HandRepairPlan,
} from "@sidereal/sim/hand-repair";
import { holeMark } from "@sidereal/sim/hull-holes";
import { millisToMicros } from "@sidereal/sim/medkit-use";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import {
  isVoxelBreached,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { touchShipAtmosphere } from "./airlock-field";
import {
  canAccessShipCargo,
  canCharacterAccessShipCargo,
} from "./cargo-containers";
import { CANNIBALISE, hasTalent } from "./ability-state";
import { STRIPPED, damageComponent, isDead } from "./combat-damage";
import { invalidateShipVoxelBreaches } from "./compartment-pressure";
import { requireFreeArms } from "./crew-carry";
import { beginCrewWork, endCrewWork } from "./crew-work";
import { recordLifecycleEvent } from "./lifecycle";
import { consumePatchKits } from "./patch-kits";
import { noteMountRepair } from "./scrap";
import { shipPrefabBinding } from "./ship-logic";
import { repairMount } from "./ship-mount-repair";
import { wakeShipPower } from "./ship-rest";
import { guestSight } from "./visitor-ship";
import { hiddenFromGuest, repairStand } from "./ship-voxel-damage";
import { noteShipWounds } from "./ship-wounds";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Work = NonNullable<
  ReturnType<Context["db"]["handRepair"]["characterId"]["find"]>
>;
type Point = readonly [number, number];
/** Where the hands of a mender are shown, over the floor. */
const WORK_HEIGHT_M = 0.8;

function fail(message: string): never {
  throw new SenderError(message);
}

// Use the worker's identity, also when called from the scheduled world step.
function maySee(ctx: ReadContext, shipId: string, targetId: string) {
  if (targetId.startsWith("pane:") || targetId.startsWith("mark:")) {
    const work = surfaceWork(ctx.db, shipId, targetId);
    if (!work) return false;
    if (work.row.side) {
      const actor = activeCharacterFor(ctx.db, ctx.sender);
      return (
        !!actor?.connected &&
        ctx.db.evaBody.characterId.find(actor.id)?.anchorShipId === shipId
      );
    }
    const visit = visitedDeck(ctx);
    return (
      visit?.instance.id === shipId &&
      work.row.deckId === visit.deck.id &&
      visit.visibility().isRoomVisible(work.row.roomId)
    );
  }
  if (targetId.startsWith("mount:"))
    return guestSight(ctx, shipId)?.mount(targetId) ?? true;
  const row = ctx.db.shipVoxelDamage.id.find(targetId);
  return row?.shipId === shipId && !hiddenFromGuest(ctx, shipId)?.(row);
}

/** The damage, how far it is from a point in the ship, and what mends it. */
function targetOf(ctx: Context, targetId: string, shipId: string) {
  const work = surfaceWork(ctx.db, shipId, targetId);
  if (work) {
    const { x, y } = work.hit;
    return {
      blocked: work.blocked,
      // The order identifies one hit. The permanent repair history belongs to the surface.
      row: {
        id: work.pane
          ? JSON.stringify(["pane", shipId, work.row.deckId, work.hit.targetId])
          : "marks:" + work.row.id,
      },
      distanceM: ([a, b]: Point) => Math.hypot(a - x, b - y),
      nearest: (): Point => [x, y],
      plan: () => ({
        kits: work.pane ? BATTLE_MARKS.glass : BATTLE_MARKS.kits,
        ms: REPAIRS.patchPart * 1000,
      }),
      finish() {
        work.finish(ctx);
      },
    };
  }
  if (targetId.startsWith("mount:")) {
    const row = ctx.db.shipComponentDamage.id.find(`${shipId}|${targetId}`),
      binding = shipPrefabBinding(ctx.db, shipId);
    const part =
      binding &&
      prefabShipObjects(binding.doc, binding.catalog).find(
        ({ id }) => id === targetId,
      );
    if (!row || !part || row.state === "detached") return;
    const [min, , max] = planRectToShip(binding.doc, [
      part.min[0],
      part.min[1],
      part.max[0],
      part.max[1],
    ]) as unknown as [Point, Point, Point, Point];
    return {
      row,
      distanceM: (from: Point) => boxDistanceM(from, min, max),
      nearest: ([x, y]: Point): Point => [
        Math.max(min[0], Math.min(max[0], x)),
        Math.max(min[1], Math.min(max[1], y)),
      ],
      plan: (withKits: boolean) =>
        partRepairPlan(row.hp, row.maxHp, withKits, REPAIRS),
      finish(kits: number) {
        if (!kits) return repairMount(ctx, row, row.maxHp * REPAIRS.partShare);
        repairMount(ctx, row);
        noteMountRepair(ctx, shipId, targetId, kits);
      },
    };
  }
  const row = ctx.db.shipVoxelDamage.id.find(targetId);
  if (!row || row.shipId !== shipId || !isVoxelBreached(row.integrity)) return;
  const [x, y] = voxelToMetresCenter(row);
  return {
    row,
    distanceM: (from: Point) => Math.hypot(x - from[0], y - from[1]),
    nearest: (): Point => [x, y],
    plan: (withKits: boolean): HandRepairPlan | string =>
      withKits ? "Use patch kits on the hull directly" : holePatchPlan(REPAIRS),
    finish() {
      const hole = holeMark(row);
      for (const cell of [...ctx.db.shipVoxelDamage.by_ship.filter(shipId)])
        if (isVoxelBreached(cell.integrity) && holeMark(cell) === hole)
          ctx.db.shipVoxelDamage.id.update({
            ...cell,
            integrity: REPAIRS.holeShare,
            revision: cell.revision + 1n,
            updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
          });
      invalidateShipVoxelBreaches(shipId);
      touchShipAtmosphere(ctx, shipId);
      noteShipWounds(ctx, shipId);
      wakeShipPower(ctx.db, shipId);
    },
  };
}

/** The ship somebody can work on: the one they are aboard, or hold on to from outside. */
function shipAt(ctx: Context, actor: { id: string; shipId: string }) {
  const body = ctx.db.evaBody.characterId.find(actor.id);
  return body?.anchorShipId || actor.shipId;
}

export function startHandRepair(
  ctx: Context,
  { targetId, withKits }: { targetId: string; withKits: boolean },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  if (ctx.db.handRepair.characterId.find(actor.id))
    fail("Finish this repair first");
  if (ctx.db.medkitUse?.characterId.find(actor.id))
    fail("Finish using the medkit first");
  requireFreeArms(ctx.db, actor.id, false);
  const shipId = shipAt(ctx, actor),
    stand = repairStand(ctx, actor, shipId),
    target = maySee(ctx, shipId, targetId)
      ? targetOf(ctx, targetId, shipId)
      : undefined;
  if (!target) fail("There is nothing to repair here");
  if (target.distanceM([stand.x, stand.y]) > HAND_REPAIR_REACH_M)
    fail(`Move within ${HAND_REPAIR_REACH_M} m of the damage`);
  if (target.blocked?.()) fail(HAND_REPAIR_ENDS.blocked);
  const plan = target.plan(withKits);
  if (typeof plan === "string") fail(plan);
  const now = ctx.timestamp.microsSinceUnixEpoch,
    shipStock = stand.ownsShip || canAccessShipCargo(ctx, shipId, actor, now);
  const work = {
    characterId: actor.id,
    shipId,
    targetId,
    kits: plan.kits,
    shipStock,
    startedMicros: now,
    finishMicros: now + millisToMicros(plan.ms),
    x: stand.x,
    y: stand.y,
  };
  takeKits(ctx, work, true);
  ctx.db.handRepair.insert(work);
  // Its place is one of that ship: on another one than the own the hands have nowhere to go.
  if (shipId === actor.shipId)
    beginCrewWork(
      ctx,
      actor,
      "mend",
      target.nearest([stand.x, stand.y]),
      WORK_HEIGHT_M,
    );
}

/** Cannibalise (#1465): the health of one part goes into another of the same kind on the own ship.
 * Nothing is made: what the mended part cannot take is lost. */
export function stripPart(
  ctx: Context,
  { targetId, donorId }: { targetId: string; donorId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  if (!hasTalent(ctx.db, actor.id, CANNIBALISE))
    fail("Learn Cannibalise first");
  if (ctx.db.handRepair.characterId.find(actor.id))
    fail("Finish this repair first");
  const { shipId } = actor,
    stand = repairStand(ctx, actor, shipId),
    target = targetOf(ctx, targetId, shipId),
    row = ctx.db.shipComponentDamage.id.find(`${shipId}|${targetId}`),
    binding = shipPrefabBinding(ctx.db, shipId),
    mounts = binding?.doc.mounts ?? [],
    componentOf = (id: string) =>
      mounts.find((m) => "mount:" + m.id === id)?.component;
  if (!stand.ownsShip) fail("Only the owner strips parts of this ship");
  if (!target || !row || row.hp >= row.maxHp)
    fail("There is nothing to repair here");
  if (target.distanceM([stand.x, stand.y]) > HAND_REPAIR_REACH_M)
    fail(`Move within ${HAND_REPAIR_REACH_M} m of the damage`);
  if (
    donorId === targetId ||
    !componentOf(donorId) ||
    componentOf(donorId) !== componentOf(targetId)
  )
    fail("Strip a part of the same kind");
  const health =
    ctx.db.shipComponentDamage.id.find(`${shipId}|${donorId}`)?.hp ?? row.maxHp;
  if (!(health > 0)) fail("That part has nothing left");
  // The mended part first: a ship never has neither of them.
  repairMount(ctx, row, row.hp + health);
  damageComponent(
    ctx,
    shipId,
    donorId,
    health,
    false,
    {
      causationId: `${STRIPPED}${row.id}@${row.revision}`,
      actorId: actor.id,
    },
    0,
  );
}

function takeKits(ctx: Context, work: Work, checkOnly = false) {
  const actor = ctx.db.character.id.find(work.characterId)!;
  consumePatchKits(ctx, {
    actor,
    count: work.kits,
    material: work.targetId.startsWith("pane:") ? "glass" : undefined,
    reason: "part-repair",
    causationId: `hand-repair:${work.characterId}@${work.startedMicros}`,
    shipId: work.shipId,
    allowShipStock:
      work.shipStock &&
      canCharacterAccessShipCargo(
        ctx,
        work.shipId,
        actor,
        ctx.timestamp.microsSinceUnixEpoch,
      ),
    checkOnly,
  });
}

function end(ctx: Context, work: Work, outcome: HandRepairOutcome) {
  const { characterId, targetId, kits } = work,
    old = ctx.db.handRepairEnd.characterId.find(characterId);
  ctx.db.handRepair.characterId.delete(characterId);
  endCrewWork(ctx, characterId);
  const row = {
    characterId,
    sequence: (old?.sequence ?? 0n) + 1n,
    endedMicros: ctx.timestamp.microsSinceUnixEpoch,
    outcome,
    targetId,
    kits,
  };
  if (old) ctx.db.handRepairEnd.characterId.update(row);
  else ctx.db.handRepairEnd.insert(row);
}

/** Safe to repeat. */
export function cancelHandRepair(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    work = actor && ctx.db.handRepair.characterId.find(actor.id);
  if (work) end(ctx, work, "cancelled");
}

/** Why the work cannot go on, or nothing. */
function interruption(ctx: Context, work: Work): HandRepairOutcome | undefined {
  const actor = ctx.db.character.id.find(work.characterId);
  if (!actor?.connected) return "left";
  if (
    isDead(ctx, actor.id) ||
    (ctx.db.combatAction.characterId.find(actor.id)?.stunnedUntilMicros ?? 0n) >
      ctx.timestamp.microsSinceUnixEpoch
  )
    return "hurt";
  if (
    shipAt(ctx, actor) !== work.shipId ||
    !maySee({ db: ctx.db, sender: actor.owner }, work.shipId, work.targetId)
  )
    return "left";
  try {
    const { x, y } = repairStand(ctx, actor, work.shipId);
    if (Math.hypot(x - work.x, y - work.y) > HAND_REPAIR_SLACK_M)
      return "moved";
  } catch (error) {
    if (error instanceof SenderError) return "left";
    throw error;
  }
}

/** World step. Rows are there only while somebody works, so this is nearly always empty. */
export function stepHandRepairs(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const work of [...ctx.db.handRepair.iter()]) {
    const stop = interruption(ctx, work);
    if (stop) {
      end(ctx, work, stop);
      continue;
    }
    if (now < work.finishMicros) continue;
    const target = targetOf(ctx, work.targetId, work.shipId),
      plan = target?.plan(work.kits > 0);
    if (!target || typeof plan !== "object") {
      end(ctx, work, "gone");
      continue;
    }
    if (target.blocked?.()) {
      end(ctx, work, "blocked");
      continue;
    }
    // Hit again in the meantime: the work costs what the damage is now.
    const paid = { ...work, kits: plan.kits };
    try {
      takeKits(ctx, paid);
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      end(ctx, work, "kits");
      continue;
    }
    target.finish(plan.kits);
    end(ctx, paid, "done");
    recordLifecycleEvent(
      ctx,
      {
        objectId: target.row.id,
        objectKind: "component",
        frameId: work.shipId,
        ownerId: work.shipId,
        adoptAs: "active",
      },
      "object.updated",
      {
        causationId: `hand-repair:${work.characterId}@${work.startedMicros}`,
        actorId: work.characterId,
      },
      {
        event: plan.kits ? "part.repaired" : "damage.patched",
        kits: plan.kits,
      },
    );
  }
}

export const handRepairProjection = t.row("OwnHandRepairRow", {
  characterId: t.string().primaryKey(),
  /** What is worked on, "" when nothing is. */
  targetId: t.string(),
  kits: t.u32(),
  startedMicros: t.u64(),
  finishMicros: t.u64(),
  /** Rises with each end; then the outcome is that of the last work. */
  sequence: t.u64(),
  endedMicros: t.u64(),
  outcome: t.string(),
});
export function ownHandRepairView(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const current = ctx.db.handRepair.characterId.find(actor.id),
    work =
      current && maySee(ctx, current.shipId, current.targetId)
        ? current
        : undefined,
    last = ctx.db.handRepairEnd.characterId.find(actor.id);
  if (!work && !last) return [];
  return [
    {
      characterId: actor.id,
      targetId: work?.targetId ?? "",
      kits: work?.kits ?? 0,
      startedMicros: work?.startedMicros ?? 0n,
      finishMicros: work?.finishMicros ?? 0n,
      sequence: last?.sequence ?? 0n,
      endedMicros: last?.endedMicros ?? 0n,
      outcome: last?.outcome ?? "",
    },
  ];
}
