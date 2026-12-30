/** Local radio. Position, bearing and ship name come from the same permitted
 * contact the helm already has. No second stream of motions or manifests. */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { CREDITS } from "@sidereal/content/currencies";
import { ENCOUNTERS as rules } from "@sidereal/content/economy-private";
import { CAPTAIN_RULES } from "@sidereal/content/shop-economy";
import { scannerMarks } from "./scanner-marks";
import { ownScannerPlot } from "./ship-mount-activation";
import { activeCharacterFor } from "./active-character";
import { visibleShipIds } from "./shared-world-views";
import { shipIdentifies } from "./space-witness";
import { isDead } from "./combat-damage";
import { isShipClamped } from "./station-berths";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import { prefabPowerReady } from "./ship-power";
import { recordInput } from "./input-control";
import { changeMoney } from "./wallet";
import { captured } from "./pirate-loot";
import { memory, remember } from "./captain-memory";
import { lendParts } from "./flight-help";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = { id: string; shipId: string };

export const flightCall = t.row("FlightCall", {
  shipId: t.string().primaryKey(),
  kind: t.string(),
  since: t.i64(),
  credits: t.u64(),
  reachM: t.u32(),
  seconds: t.u32(),
});

function aboard(ctx: Read) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (
    !actor?.connected ||
    !actor.shipId ||
    db.evaBody.characterId.find(actor.id) ||
    db.stationVisit.characterId.find(actor.id) ||
    db.worldAdmission.characterId.find(actor.id)?.shipId !== actor.shipId
  )
    return;
  return actor;
}

function signal(ctx: Read, actor: Actor, shipId: string) {
  const { db } = ctx;
  const call = (
    kind: string,
    since: bigint,
    credits = 0n,
    reachM = 0,
    seconds = 0,
  ) => ({ shipId, kind, since, credits, reachM, seconds });
  const pirate = db.pirateShip.shipId.find(shipId);
  if (pirate) {
    const { stage, stageMicros: since, targetShipId } = pirate;
    if (stage === "beaten") return call("wreck", since);
    if (!prefabPowerReady({ db }, shipId)) return;
    if (stage === "warning" && targetShipId === actor.shipId)
      return call("toll", since, BigInt(rules.toll));
    if (stage === "attack" || stage === "warning") return call("pirate", since);
    return;
  }
  const patrol = db.patrolShip.shipId.find(shipId);
  if (patrol) {
    if (patrol.stage === "beaten") return call("wreck", patrol.stageMicros);
    if (!prefabPowerReady({ db }, shipId)) return;
    if (patrol.stage !== "home") return call("patrol", patrol.stageMicros);
    return;
  }
  const row = db.freighter.shipId.find(shipId);
  if (!row) return;
  const { stage, stageMicros: since, deliveryId } = row;
  if (stage === "beaten") return call("wreck", since);
  if (!prefabPowerReady({ db }, shipId)) return;
  const attacked = [...db.pirateShip.by_target.filter(shipId)].some(
    (p) => p.stage === "attack" || p.stage === "warning",
  );
  if (attacked) return call("raid", since);
  const captain = db.merchantCaptain.id.find(deliveryId);
  if (captain?.stage === "flight") {
    const old = memory({ db }, captain.id, actor.id);
    if (
      stage === "adrift" &&
      old?.event !== "attacker" &&
      row.threatShipId !== actor.shipId &&
      captain.credits >= captain.fee + BigInt(rules.repair)
    )
      return call("repair", since, BigInt(rules.repair), rules.reach);
    if (
      stage === "hauling" &&
      captain.fee &&
      !captain.covered &&
      old?.event !== "attacker"
    )
      return call(
        old?.volunteer ? "cover" : "escort",
        since,
        captain.fee,
        0,
        CAPTAIN_RULES.cover,
      );
  }
  return call(stage === "fleeing" ? "fleeing" : "freight", since);
}
export function ownFlightCalls(ctx: Read) {
  const { db } = ctx;
  if (!db.pirateShip.count() && !db.freighter.count() && !db.patrolShip.count())
    return [];
  const actor = aboard(ctx);
  if (!actor) return [];
  const receiverOnline = prefabPowerReady({ db }, actor.shipId);
  const calls = [],
    local = new Set(visibleShipIds(ctx));
  for (const id of local) {
    const heard = signal(ctx, actor, id);
    if (heard && (heard.kind === "wreck" || receiverOnline)) calls.push(heard);
  }
  if (!receiverOnline) return calls;
  // A distant call decorates a current anonymous scanner echo only. Never
  // give that echo a hull identity, a precise location or a way to act on it.
  const broadcasting = [...db.freighter.iter(), ...db.patrolShip.iter()].filter(
    (r) =>
      !local.has(r.shipId) &&
      r.stage !== "beaten" &&
      r.stage !== "home" &&
      r.stage !== "leaving",
  );
  if (!broadcasting.length) return calls;
  const mark = scannerMarks(db, actor.id, actor.shipId);
  const plot = mark && ownScannerPlot(ctx)[0];
  if (mark && plot)
    for (const { shipId } of broadcasting) {
      const id = mark(shipId);
      if (!plot.echoes.some((e) => e.contactId === id)) continue;
      const heard = signal(ctx, actor, shipId);
      if (heard && heard.kind !== "freight")
        calls.push({
          ...heard,
          shipId: "echo:" + id,
          since: 0n,
          credits: 0n,
          reachM: 0,
          seconds: 0,
        });
    }
  return calls;
}

/** Reply to precisely the offer on screen. The stage change consumes a
 * payment or repair, even for two pilots answering in the same step. */
export function answerFlightCall(
  ctx: Context,
  {
    shipId,
    kind,
    since,
    credits,
    sequence,
  }: {
    shipId: string;
    kind: string;
    since: bigint;
    credits: bigint;
    sequence: bigint;
  },
) {
  const { db } = ctx,
    actor = aboard(ctx),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !actor ||
    !recordInput(ctx, actor.id, sequence) ||
    isDead(ctx, actor.id) ||
    !pilotHoldsHelm(ctx, actor.id, actor.shipId) ||
    isShipClamped(db, actor.shipId)
  )
    throw new SenderError("Take the helm in open space first");
  const stale = () => new SenderError("That call has ended or changed");
  if (
    !visibleShipIds(ctx).includes(shipId) ||
    !shipIdentifies(ctx, actor.shipId, shipId)
  )
    throw stale();
  const call = signal(ctx, actor, shipId);
  if (
    !call ||
    call.kind !== kind ||
    call.since !== since ||
    call.credits !== credits ||
    credits <= 0n
  )
    throw stale();
  const operationId = "radio:" + shipId + ":" + since;
  if (kind === "toll") {
    const pirate = db.pirateShip.shipId.find(shipId)!,
      base = db.pirateBase.id.find(pirate.baseId);
    // Even between two steering steps, a late reply cannot buy passage.
    if (!base?.on || now >= since + BigInt(pirate.warningS) * 1_000_000n)
      throw stale();
    changeMoney(ctx, actor, {
      currency: CREDITS,
      delta: -credits,
      reason: "passage",
      ref: shipId,
      operationId,
    });
    const paid = captured(base, now, Number(credits));
    if (paid.loot !== base.loot || paid.stock !== base.stock)
      db.pirateBase.id.update(paid);
    db.pirateShip.shipId.update({
      ...pirate,
      stage: "leaving",
      stageMicros: now,
      aimAt: "",
    });
    return;
  }
  const ship = db.freighter.shipId.find(shipId);
  const captain = ship && db.merchantCaptain.id.find(ship.deliveryId);
  if (!ship || !captain || !shipIdentifies(ctx, shipId, actor.shipId))
    throw stale();
  if (kind === "escort") return remember(ctx, captain.id, actor.id, "offer");
  if (kind !== "repair") throw stale();
  lendParts(ctx, actor, shipId);
  db.freighter.shipId.update({
    ...ship,
    stage: "hauling",
    stageMicros: now,
    threatShipId: "",
    stuckMicros: 0n,
  });
  db.merchantCaptain.id.update({
    ...captain,
    credits: captain.credits - credits,
  });
  changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: credits,
    reason: "rescue",
    ref: captain.id,
    operationId,
  });
  remember(ctx, captain.id, actor.id, "rescue");
}
