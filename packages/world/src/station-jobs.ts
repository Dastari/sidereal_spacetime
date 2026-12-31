/**
 * Jobs from a counter (#716). The server alone decides where a patrol goes, whether a point counts
 * and what is paid. A job belongs to the character, not to a ship, so docking, another ship or a
 * restart of the server does not end it.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { chitsOf, CREDITS } from "@sidereal/content/currencies";
import { ROUTE_SAFETY } from "@sidereal/content/shop-economy";
import { routeOffer } from "@sidereal/sim/route-danger";
import { DELIVERY_SHIP } from "@sidereal/sim/station-delivery-ship";
import { deliveryId, shopPurse, moveStock } from "./station-economy";
import { isShipClamped } from "./station-berths";
import { isBackdrop } from "@sidereal/content/shared-system";
import { atJobBoard } from "@sidereal/content/station-job-boards";
import { stationJob, type StationJob } from "@sidereal/content/station-jobs";
import { RULE_LIMITS } from "@sidereal/scripting/rules";
import {
  jobOpen,
  jobPay,
  jobReadyMicros,
  patrolRoute,
  pointCounts,
  type JobState,
  type PatrolObstacle,
} from "@sidereal/sim/station-jobs";
import { SHOP_REFUSAL_TEXT } from "@sidereal/sim/station-shops";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { isScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import { isDead } from "./combat-damage";
import { factionDeals } from "./faction-relations";
import { openWork } from "./open-work";
import { rewardStationJob } from "./station-lock-maintenance";
import { payPatrol } from "./progression";
import { knowsStation } from "./rules/work-visibility";
import { refreshStationWork } from "./rules/work";
import { shipMotionOf } from "./ship-motion";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { stationStructureFor } from "./station-plans";
import { requireOpen, servedAt } from "./station-shops";
import { changeMoney, moneyOf } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type JobRow = NonNullable<
  ReturnType<Context["db"]["characterJob"]["id"]["find"]>
>;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const keyOf = (characterId: string, jobId: string) =>
  JSON.stringify([characterId, jobId]);

/** The customer at the counter of this job, checked anew for every request. */
function atCounter(ctx: Context, jobId: string) {
  const job = stationJob(jobId) ?? fail("Unknown job");
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender))
    return fail("Enter the world first");
  let brokenBoard = false;
  let served;
  try {
    served = servedAt(
      ctx,
      actor,
      job.shopId,
      undefined,
      // The board on the wall shows the same jobs (#1775).
      ({ stationId, plan, visitor, spot }) => {
        if (
          !visitor ||
          !spot ||
          !atJobBoard(plan.id, job.shopId, visitor.room, spot)
        )
          return false;
        const deck = plan.rooms.find((r) => r.id === visitor.room)?.deck ?? 0;
        if (
          isScreenBroken(
            ctx.db,
            stationId,
            stationDeckId(stationId, deck),
            visitor.room,
            `page:${job.shopId}:board`,
          )
        ) {
          brokenBoard = true;
          return false;
        }
        return true;
      },
    );
  } catch (err) {
    if (brokenBoard) fail(SCREEN_BROKEN_NOTICE);
    throw err;
  }
  const { place, shop } = served;
  requireOpen(ctx, place, shop);
  if (shop.faction && !factionDeals(ctx, actor.id, job.faction))
    fail(SHOP_REFUSAL_TEXT["at-war"]);
  return { job, actor, place };
}

/** What a patrol point must stay clear of: rocks, other stations and gun platforms. */
function obstacles(
  ctx: Context,
  stationId: string,
  systemId: string,
  { rockClearM, stationClearM }: StationJob["patrol"],
): PatrolObstacle[] {
  const { db } = ctx;
  const out: PatrolObstacle[] = [];
  const add = (at: { x: number; y: number } | undefined, clearM: number) => {
    if (at) out.push({ x: at.x, y: at.y, clearM });
  };
  for (const rock of db.fieldAsteroid.by_system.filter(systemId))
    add(rock, rock.radius + rockClearM);
  for (const body of db.systemBody.by_system.filter(systemId))
    if (!isBackdrop(body.kind))
      add(
        db.bodyWorldMotion.bodyId.find(body.id) ?? undefined,
        body.radius + rockClearM,
      );
  for (const host of db.stationPlanHost.by_system.filter(systemId))
    if (host.stationId !== stationId) add(host, stationClearM);
  for (const station of db.stationInstance.by_system.filter(systemId))
    if (station.lifecycle === "active") add(station, stationClearM);
  for (const platform of db.defensePlatform.iter()) {
    const at = shipMotionOf(db, platform.shipId);
    if (at?.systemId === systemId) add(at, stationClearM);
  }
  return out;
}

type Worker = { id: string; owner: Context["sender"] };
export function takeStationJob(
  ctx: Context,
  args: { jobId: string; operationId: string },
) {
  const { job, actor, place } = atCounter(ctx, args.jobId);
  takeJobFor(ctx, actor, job.id, place.stationId, args.operationId);
}
/** For somebody whose place and right to it the caller has checked: a counter, or a talk. */
export function takeJobFor(
  ctx: Context,
  actor: Worker,
  jobId: string,
  stationId: string,
  request: string,
) {
  const job = stationJob(jobId) ?? fail("Unknown job");
  const operationId = `job-take:${request}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, job.id);
  if (receipt.replay) return;
  const rows = [...ctx.db.characterJob.by_character.filter(actor.id)];
  if (rows.some((r) => jobOpen(r.state)))
    fail("Finish the job you have, or give it up first");
  const open = openWork(ctx, actor.id);
  if (open >= RULE_LIMITS.quests)
    fail(`You have ${open} quests. Finish one, or give one up first`);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const old = rows.find((r) => r.jobId === job.id);
  const ready = old ? jobReadyMicros(job, old.takenMicros) : 0n;
  if (now < ready)
    fail(
      `The next patrol is ready in ${Math.ceil(Number(ready - now) / 60_000_000)} min`,
    );
  const host = ctx.db.stationPlanHost.stationId.find(stationId);
  const plan = host && stationStructureFor(ctx.db, host)?.plan;
  if (!host || !plan || !knowsStation(ctx, actor.owner, stationId))
    return fail("There is no patrol here");
  const route = patrolRoute(
    plan,
    host,
    job.kind === "escort" ? { ...job.patrol, points: 1 } : job.patrol,
    obstacles(ctx, host.stationId, host.systemId, job.patrol),
  );
  if (!route) return fail("There is no safe way for a patrol now");
  let reserved = 0n,
    reason = "";
  if (job.delivery) {
    const delivery = ctx.db.stationDelivery.id.find(
      deliveryId(stationId, job.delivery),
    );
    const offer =
      delivery &&
      routeOffer(
        delivery,
        job.kind === "escort",
        now,
        shopPurse(ctx, stationId, now),
      );
    if (!offer) return fail("This route job is no longer available");
    reserved = BigInt(offer.credits);
    reason = offer.reason;
    moveStock(ctx, stationId, {
      kind: "route-job",
      actorId: actor.id,
      ref: job.id,
      paid: reserved,
      moves: [],
    });
    ctx.db.stationDelivery.id.update({ ...delivery, funded: true });
    // The outer point is followed by close cover at the waiting station.
    if (job.kind === "escort") route.push(route[route.length - 1]!);
  }
  const row: JobRow = {
    reserved,
    reason,
    id: keyOf(actor.id, job.id),
    characterId: actor.id,
    jobId: job.id,
    stationId: host.stationId,
    systemId: host.systemId,
    route: route.flatMap(({ x, y }) => [x, y]),
    pointsDone: 0,
    state: "active" satisfies JobState,
    takenMicros: now,
    updatedMicros: now,
    paidCount: old?.paidCount ?? 0,
  };
  if (old) ctx.db.characterJob.id.update(row);
  else ctx.db.characterJob.insert(row);
  refreshStationWork(ctx, actor.id);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId: host.stationId,
    operationId,
    kind: "job-take",
    request: job.id,
    targetId: job.id,
    creditsDelta: 0n,
    resultingRevision: 0n,
  });
}
/** Give it up, from anywhere. The wait for the next one stays. */
export function dropStationJob(ctx: Context, args: { jobId: string }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const row =
    actor?.owner.isEqual(ctx.sender) &&
    ctx.db.characterJob.id.find(keyOf(actor.id, args.jobId));
  if (!row || !jobOpen(row.state)) return fail("You have no such job");
  const route = stationJob(row.jobId)?.delivery;
  if (row.reserved && route) {
    moveStock(ctx, row.stationId, {
      kind: "route-job-return",
      actorId: row.characterId,
      ref: row.jobId,
      back: row.reserved,
      moves: [],
    });
    const delivery = ctx.db.stationDelivery.id.find(
      deliveryId(row.stationId, route),
    );
    // Never release the pay of a later, unrelated job on this route.
    if (delivery?.funded && delivery.lastRaid <= row.takenMicros)
      ctx.db.stationDelivery.id.update({ ...delivery, funded: false });
  }
  ctx.db.characterJob.id.update({
    ...row,
    reserved: 0n,
    state: "dropped" satisfies JobState,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  refreshStationWork(ctx, row.characterId);
}
export function claimStationJob(
  ctx: Context,
  args: { jobId: string; operationId: string },
) {
  const { job, actor, place } = atCounter(ctx, args.jobId);
  payJobTo(ctx, actor, job.id, place.stationId, args.operationId);
}
/** As `takeJobFor`: the caller has checked where they are. */
export function payJobTo(
  ctx: Context,
  actor: Worker,
  jobId: string,
  stationId: string,
  request: string,
) {
  const job = stationJob(jobId) ?? fail("Unknown job");
  const operationId = `job-pay:${request}`;
  const receipt = checkStationReceipt(ctx, actor.id, operationId, job.id);
  if (receipt.replay) return;
  const row = ctx.db.characterJob.id.find(keyOf(actor.id, job.id));
  if (row?.state !== "done") return fail("This job is not finished");
  if (row.stationId !== stationId || !knowsStation(ctx, actor.owner, stationId))
    fail("The station that gave you this job pays for it");
  // First the job, then the money: together or not at all.
  ctx.db.characterJob.id.update({
    ...row,
    reserved: 0n,
    state: "paid" satisfies JobState,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    paidCount: row.paidCount + 1,
  });
  const currency = chitsOf(job.faction);
  const pay = job.delivery
    ? { credits: row.reserved, chits: 0n, earned: 0n }
    : jobPay(job, moneyOf(ctx.db, actor.id, currency).balance);
  if (job.delivery && !pay.credits) return fail("This job has no reserved pay");
  const why = { reason: "patrol", operationId, ref: job.id };
  const { revision } = changeMoney(ctx, actor, {
    ...why,
    currency: CREDITS,
    delta: pay.credits,
  });
  if (!job.delivery) {
    // Also with nothing to pay in Chits: the work counts towards the shelves.
    changeMoney(ctx, actor, {
      ...why,
      currency,
      delta: pay.chits,
      earned: pay.earned,
    });
    payPatrol(ctx, actor.id, job.name);
    rewardStationJob(ctx, stationId, actor.id);
  }
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    stationId,
    operationId,
    kind: "job-pay",
    request: job.id,
    targetId: job.id,
    creditsDelta: pay.credits,
    resultingRevision: revision,
  });
  refreshStationWork(ctx, actor.id);
}

/** The ship that flies for this character: they are at its helm, or its commander and aboard. */
function patrolShip(ctx: Context, characterId: string) {
  const { db } = ctx;
  const actor = db.character.id.find(characterId);
  if (
    !actor?.connected ||
    isDead(ctx, characterId) ||
    db.evaBody.characterId.find(characterId) ||
    db.constructionLocation.characterId.find(characterId)?.instanceId !==
      actor.shipId
  )
    return;
  const access = db.gameShipAccess.shipId.find(actor.shipId);
  const flies = db.station.shipId.find(actor.shipId)?.occupantId === actor.id,
    commands =
      access?.lifecycle === "active" && access.characterId === actor.id;
  return flies || commands ? shipMotionOf(db, actor.shipId) : undefined;
}
/** Once a second: count the point that a patrol has reached. Writes only then. */
export function stepStationJobs(ctx: Context) {
  // Collected first, because a change of the state moves the row in this index.
  for (const row of [...ctx.db.characterJob.by_state.filter("active")]) {
    const job = stationJob(row.jobId);
    const ship = job && patrolShip(ctx, row.characterId);
    if (!ship || ship.systemId !== row.systemId) continue;
    const [x, y] = row.route.slice(row.pointsDone * 2);
    if (job.kind === "escort" && job.delivery) {
      // Meet the actual incoming visit, then cover the station during its
      // final approach. A missed visit cannot supply half of the next one.
      const now = ctx.timestamp.microsSinceUnixEpoch;
      const incoming = ctx.db.stationDeliveryShip.id.find(
        deliveryId(row.stationId, job.delivery),
      );
      const left = incoming ? Number(incoming.arrivesMicros - now) / 1e6 : 0;
      if (!incoming || left <= 0 || isShipClamped(ctx.db, ship.shipId))
        continue;
      if (row.pointsDone && row.updatedMicros < incoming.sentMicros) {
        ctx.db.characterJob.id.update({
          ...row,
          pointsDone: 0,
          updatedMicros: now,
        });
        continue;
      }
      if (
        row.pointsDone === 0
          ? left <= DELIVERY_SHIP.wayInSeconds
          : left > DELIVERY_SHIP.wayInSeconds
      )
        continue;
    }
    const rules =
      job.kind === "escort" && row.pointsDone
        ? { ...job.patrol, reachM: ROUTE_SAFETY.guardM }
        : job.patrol;
    if (!pointCounts(rules, { x: x!, y: y! }, ship)) continue;
    const pointsDone = row.pointsDone + 1;
    ctx.db.characterJob.id.update({
      ...row,
      pointsDone,
      // The last place of the route is the station.
      state: pointsDone * 2 >= row.route.length - 2 ? "done" : "active",
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
}

export function ownJobs(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  // The route drives the map and autopilot. The quest log keeps the job while aboard.
  if (ctx.db.constructionPassengerVisit?.characterId.find(actor.id)) return [];
  return [...ctx.db.characterJob.by_character.filter(actor.id)].flatMap(
    (row) => {
      const job = stationJob(row.jobId);
      if (!job || !knowsStation(ctx, ctx.sender, row.stationId)) return [];
      const [x, y] = row.route.slice(row.pointsDone * 2);
      return [
        {
          jobId: row.jobId,
          reserved: row.reserved,
          reason: row.reason,
          stationId: row.stationId,
          systemId: row.systemId,
          state: row.state,
          pointsDone: row.pointsDone,
          points: row.route.length / 2 - 1,
          x: x!,
          y: y!,
          readyMicros: jobReadyMicros(job, row.takenMicros),
        },
      ];
    },
  );
}
