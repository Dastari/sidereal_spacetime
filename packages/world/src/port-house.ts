/** The port's own people react only to what somebody saw. No radio to the Watch. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { castCharacterBeam } from "@sidereal/sim/combat-damage";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { bearing } from "@sidereal/sim/station-arena";
import type { Watcher } from "@sidereal/sim/watch-sight";
import type { ShotHit } from "./combat-impact";
import type world from "./index";
import { stationPlaceOf, type StationPlace } from "./station-visit";
import { forgetBangs, heardAt } from "./station-hearing";
import { crewOn, nowMs, witnesses } from "./station-witness";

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
  seen?: Watcher,
) {
  // Other stations answer in their own way: ask nobody there.
  if (place.hangarId || place.station.plan.id !== "nelcynda") return;
  const eye =
    seen ??
    witnesses(ctx, characterId).find(
      (e) => e.kind === "keeper" || e.kind === "guard",
    );
  if (!eye) return;
  if (shooting)
    say(ctx, characterId, place, eye, "barred", {
      text: "You fired on our turf. The heavies are after you. Get out.",
      tone: "danger",
    });
  else
    say(ctx, characterId, place, eye, "shout", {
      text: "Hands off that lock! I saw you.",
      tone: "warning",
    });
}
function say(
  ctx: Context,
  characterId: string,
  place: StationPlace,
  { id: speakerId }: Pick<Watcher, "id">,
  state: "barred" | "shout",
  words: { text: string; tone: string },
) {
  const rows = ctx.db.ruleState,
    id = key(characterId),
    old = rows?.id.find(id),
    now = nowMs(ctx);
  if (
    !rows ||
    // A dispute is not forgotten over a lesser matter.
    (state === "shout" && old && old.state !== "shout") ||
    (old?.state === state && now - old.lineMs < SIGHT_BEAT_MS)
  )
    return;
  const row = {
    ...{ id, characterId, state, speakerId, ...words },
    ...{ behaviourId: HOUSE, ref: HOUSE, speakerKind: "house" },
    owner: ctx.db.character.id.find(characterId)!.owner,
    stationId: place.stationId,
    ...{ sinceMs: now, lineMs: now, untilMs: 0 },
  };
  if (old) rows.id.update(row);
  else rows.insert(row);
}
export function seenAtLock(ctx: Context, characterId: string) {
  const place = stationPlaceOf(ctx, characterId);
  if (place) answer(ctx, characterId, place, false);
}
const facing = (w: Watcher, at: { x: number; y: number }): Watcher => ({
  ...w,
  yaw: bearing(at.x - w.x, at.y - w.y),
});
/** Which of these the shot goes through before it ends. Bars before a counter may stop it `cageM` earlier. */
const struck = <T extends { id: string; x: number; y: number }>(
  { x, y }: { x: number; y: number },
  { point, distanceM }: Pick<ShotHit, "point" | "distanceM">,
  bodies: readonly T[],
  cageM = 0,
) =>
  castCharacterBeam(
    [x, y],
    bearing(point[0] - x, point[1] - y),
    distanceM + cageM,
    bodies,
  );
/** Bars and glass of a counter stand within this distance before the person behind it (m). */
const CAGE_M = 3;
/** A shot on a pad, or at somebody who works here: a keeper, also through the cage of the counter, or
 * somebody at a post. A wall or a customer can stop it first. */
export function houseShot(
  ctx: Context,
  characterId: string,
  hits: readonly Pick<ShotHit, "targetId" | "point" | "distanceM">[],
) {
  const place = stationPlaceOf(ctx, characterId);
  if (!place || place.hangarId || place.station.plan.id !== "nelcynda") return;
  const { station, deck } = place,
    pad = station.plan.berths.some(
      (b) => b.kind === "pad" && b.room === place.room,
    ),
    crew = crewOn(station, deck, nowMs(ctx)),
    keepers = [...npcPlaces(station).values()]
      .filter((n) => n.shopId && n.deck === deck)
      .map(({ pieceId, x, y }) => ({ id: "shop:" + pieceId, x, y }));
  // Whoever is hit looks where it came from, and may still see nobody there.
  const hurt = crew.find((w) =>
    hits.some((hit) => struck(place, hit, crew)?.id === w.id),
  );
  if (hurt) {
    const [eye] = witnesses(ctx, characterId, false, undefined, [
      facing(hurt, place),
    ]);
    if (eye) return answer(ctx, characterId, place, true, eye);
  }
  if (
    hurt ||
    pad ||
    hits.some(
      (hit) =>
        keepers.some(({ id }) => id === hit.targetId) ||
        struck(place, hit, keepers, CAGE_M),
    )
  )
    answer(ctx, characterId, place, true);
  if (hurt)
    say(ctx, characterId, place, hurt, "shout", {
      text: "Who fired that? Show yourself!",
      tone: "warning",
    });
}
/** Heavies who hear a shot look there for a while. The first to actually see the shooter in reach
 * disarms them with the usual stun. They can walk out. Firing again invites another response. */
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
  forgetBangs(ctx, stationId);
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
    const heavies = crewOn(place.station, place.deck, now).flatMap((w) => {
      if (w.kind !== "guard") return [];
      const bang = heardAt(ctx, stationId, { ...w, deck: place.deck });
      return bang ? [facing(w, bang)] : [w];
    });
    const heavy = witnesses(
      ...([ctx, row.characterId, false, undefined, heavies] as const),
    ).find((w) => Math.hypot(place.x - w.x, place.y - w.y) <= gun.rangeMeters);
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
