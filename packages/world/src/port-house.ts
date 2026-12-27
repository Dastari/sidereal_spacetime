/** The port's own people react only to what somebody saw. No radio to the Watch. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { npcPlaces } from "@sidereal/sim/npc-places";
import type world from "./index";
import { stationPlaceOf, type StationPlace } from "./station-visit";
import { nowMs, witnesses } from "./station-witness";

import { isDead } from "./combat-damage";
import { SIGHT_BEAT_MS } from "./station-sight";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<Context["db"], "ruleState">;
export const HOUSE = "port-house";
const key = (characterId: string) => HOUSE + "|" + characterId;

// Like other spoken reactions, private to this visitor and cleared by leaveReactions.
export function barred(db: Db, characterId: string, stationId: string) {
  const row = db.ruleState?.id.find(key(characterId));
  return row?.stationId === stationId && row.state !== "shout";
}
function answer(
  ctx: Context,
  characterId: string,
  place: StationPlace,
  shooting: boolean,
) {
  if (place.hangarId || place.station.plan.id !== "nelcynda") return;
  const rows = ctx.db.ruleState,
    id = key(characterId),
    old = rows?.id.find(id);
  if (!rows || (!shooting && old && old.state !== "shout")) return;
  const eye = witnesses(ctx, characterId).find(
    (e) => e.kind === "keeper" || e.kind === "guard",
  );
  if (!eye) return;
  const now = nowMs(ctx);
  if (
    old &&
    old.state === (shooting ? "barred" : "shout") &&
    now - old.lineMs < SIGHT_BEAT_MS
  )
    return;
  const row = {
    id,
    behaviourId: HOUSE,
    ref: HOUSE,
    characterId,
    owner: ctx.db.character.id.find(characterId)!.owner,
    stationId: place.stationId,
    state: shooting ? "barred" : "shout",
    sinceMs: now,
    speakerKind: "house",
    speakerId: eye.id,
    text: shooting
      ? "You fired on our turf. The heavies are after you. Get out."
      : "Hands off that lock! I saw you.",
    tone: shooting ? "danger" : "warning",
    lineMs: now,
    untilMs: 0,
  };
  if (old) rows.id.update(row);
  else rows.insert(row);
}
export function seenAtLock(ctx: Context, characterId: string) {
  const place = stationPlaceOf(ctx, characterId);
  if (place) answer(ctx, characterId, place, false);
}
/** Only a real shot on a pad or into a keeper's solid figure. A wall, a customer
 * or the counter itself can stop the ray first. */
export function houseShot(
  ctx: Context,
  characterId: string,
  hits: readonly { targetId: string }[],
) {
  const place = stationPlaceOf(ctx, characterId);
  if (!place || place.hangarId || place.station.plan.id !== "nelcynda") return;
  const pad = place.station.plan.berths.some(
    (b) => b.kind === "pad" && b.room === place.room,
  );
  if (
    pad ||
    [...npcPlaces(place.station).values()].some(
      (n) =>
        n.shopId &&
        n.deck === place.deck &&
        hits.some((h) => h.targetId === "shop:" + n.pieceId),
    )
  )
    answer(ctx, characterId, place, true);
}
/** The first heavy to actually see the shooter in reach disarms them with
 * the usual stun. They can walk out. Firing again invites another response. */
const looked = new Map<string, number>();
export function houseStep(
  ctx: Context,
  stationId: string,
  stun: typeof import("./combat").stun,
) {
  const rows = ctx.db.ruleState;
  if (!rows) return;
  const now = nowMs(ctx),
    last = looked.get(stationId) ?? 0;
  if (now >= last && now < last + SIGHT_BEAT_MS) return;
  looked.set(stationId, now);
  for (const row of [...rows.by_station.filter(stationId)]) {
    if (
      row.behaviourId !== HOUSE ||
      row.state !== "barred" ||
      isDead(ctx, row.characterId)
    )
      continue;
    const place = stationPlaceOf(ctx, row.characterId);
    if (!place || place.stationId !== stationId || place.hangarId) continue;
    const gun = LAB_WEAPONS["stun-gun"]!;
    const heavy = witnesses(ctx, row.characterId, false).find(
      (w) =>
        w.kind === "guard" &&
        Math.hypot(place.x - w.x, place.y - w.y) <= gun.rangeMeters,
    );
    if (!heavy) continue;
    stun(ctx, row.characterId, gun.stunMs!, ctx.timestamp.microsSinceUnixEpoch);
    rows.id.update({
      ...row,
      state: "disarmed",
      speakerId: heavy.id,
      text: "Put it down. No service until you leave.",
      lineMs: now,
    });
  }
}
