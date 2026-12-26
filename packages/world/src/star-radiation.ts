/** What the radiation of a star does to ships (#1716). The rules are in `stellar-radiation.ts` of the sim.
 * A ship is only told and harmed while a connected pilot is at its helm; computer ships never are. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { scenicBody } from "@sidereal/content/shared-system";
import { starRadiation, type StarTraits } from "@sidereal/content/stars";
import {
  radiationNews,
  radiationStep,
  STAR_RADIATION,
  type RadiatingStar,
} from "@sidereal/sim/stellar-radiation";
import { wearComponent } from "./combat-damage";
import type world from "./index";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import type { ShipMotionRow } from "./shared-world";
import { ownWorldAdmission } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsIn } from "./ship-motion";
import { drainShipShields } from "./ship-shields";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const TELL_MICROS = BigInt(STAR_RADIATION.tellS * 1e6),
  STEP = BigInt(STAR_RADIATION.stepS * 1e6),
  WEAR = BigInt(STAR_RADIATION.wearS * 1e6);

/** What a star is changes only when its map is published, and ships in supercruise ask in every step. */
const known = new Map<string, ReturnType<typeof starRadiation>>();
function radiationOf(body: Parameters<typeof scenicBody>[0], starJson: string) {
  const key = `${body.id}|${body.appearance}|${starJson}`;
  if (!known.has(key)) {
    if (known.size >= 64) known.clear();
    known.set(
      key,
      starRadiation(
        scenicBody(body).appearance,
        starJson ? (JSON.parse(starJson) as StarTraits) : undefined,
      ),
    );
  }
  return known.get(key);
}

/** The stars of a system that radiate, with the kind that players see. */
export function radiatingStars(
  db: Pick<Context["db"], "systemBody" | "bodyWorldMotion">,
  systemId: string,
): RadiatingStar[] {
  const found: RadiatingStar[] = [];
  for (const body of db.systemBody.by_system.filter(systemId)) {
    if (body.kind !== "star") continue;
    const at = db.bodyWorldMotion.bodyId.find(body.id),
      own = radiationOf(body, body.starJson);
    if (at && own) found.push({ id: body.id, x: at.x, y: at.y, ...own });
  }
  return found;
}

/** One outside part after the other, down to the share that brings every ship home. */
function wearOutside(ctx: Context, shipId: string, share: number, now: bigint) {
  const parts = shipPrefabBinding(ctx.db, shipId)
    ?.doc.mounts.filter(({ attach }) => attach === "top" || attach === "face")
    .filter(({ id }) => {
      const row = ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${id}`);
      return !row || row.hp > row.maxHp * (STAR_RADIATION.leastShare + share);
    });
  if (!parts?.length) return;
  const turn = Number(now / WEAR);
  wearComponent(ctx, shipId, "mount:" + parts[turn % parts.length]!.id, share);
}

/** `previous` is the time of the step before this one: a late server takes as much as one in time. */
export function stepStarRadiation(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previous, now, STEP)) return;
  const wears = periodStarts(previous, now, WEAR);
  for (const { id: systemId } of db.worldSystem.iter()) {
    const stars = radiatingStars(db, systemId);
    if (!stars.length) continue;
    for (const ship of shipMotionsIn<ShipMotionRow>(db, systemId)) {
      const { shipId } = ship,
        news = stars.map((star) => ({ star, is: radiationNews(ship, star) })),
        near = news.find(({ is }) => is === "warn")?.star,
        row =
          near || db.shipRadiation.count()
            ? db.shipRadiation.shipId.find(shipId)
            : undefined;
      if (!near) {
        if (row && news.every(({ is }) => is === "forget"))
          db.shipRadiation.shipId.delete(shipId);
        continue;
      }
      // In supercruise it is past in a moment, and the field ends before the ring.
      if (db.shipTransit.shipId.find(shipId)?.reason === "") continue;
      const pilot = db.station.shipId.find(shipId)?.occupantId;
      if (!pilot || !pilotHoldsHelm(ctx, pilot, shipId)) {
        // Who comes back is told anew, and has the whole time again.
        if (row) db.shipRadiation.shipId.delete(shipId);
        continue;
      }
      if (!row) {
        db.shipRadiation.insert({ shipId, starId: near.id, toldMicros: now });
        continue;
      }
      if (row.starId !== near.id)
        db.shipRadiation.shipId.update({ ...row, starId: near.id });
      const harm = radiationStep(
        ship,
        near,
        Number(now - row.toldMicros) / 1e6,
      );
      if (!harm) continue;
      const left = drainShipShields(ctx, shipId, harm.shieldHp);
      if (left <= 0 && wears && harm.wearShare)
        wearOutside(ctx, shipId, harm.wearShare, now);
    }
  }
}

/** For everybody aboard: the star their ship was told of, and from when on it does harm. */
export function ownShipRadiation(ctx: ReadContext) {
  const shipId = ownWorldAdmission(ctx)[0]?.shipId,
    row = shipId && ctx.db.shipRadiation.shipId.find(shipId);
  return row
    ? [
        {
          ...{ shipId: row.shipId, starId: row.starId },
          harmMicros: row.toldMicros + TELL_MICROS,
        },
      ]
    : [];
}
