/**
 * Things a player sets down with a skill (#1465). They stand on a deck where everybody sees them,
 * stop a shot like a body does, and are gone when their time or their health is over.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { blastDamage } from "@sidereal/sim/combat";
import {
  castCharacterBeam,
  conditionOf,
  healCharacter,
  settledVitals,
} from "@sidereal/sim/combat-damage";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { RALLY, TRIAGE } from "./ability-state";
import { vitalsOf } from "./character-death";
import { deckOf } from "./cover";
import { stationPlaceOf, stationSight } from "./station-visit";
import { guestSight } from "./visitor-ship";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type AnyDb = Context["db"] | ReadContext["db"];
type Body = { id: string; shipId: string; localX: number; localY: number };
export type GearRow = NonNullable<
  ReturnType<Context["db"]["placedGear"]["id"]["find"]>
>;

const listOf = (ids: string) => (ids ? ids.split(",") : []);
const joined = (ids: string, id: string) =>
  listOf(ids).includes(id) ? ids : [...listOf(ids), id].join(",");
/** Older fixtures and tools run without this table. */
const anyGear = (db: Partial<Pick<AnyDb, "placedGear">>) =>
  !!db.placedGear?.count();

/** Reducers at the same microsecond can draw identical UUID streams (#3019, #3022).
 * Probe the global key before removing even the gear this placement replaces. */
function freshGearId(ctx: Context) {
  const gear = ctx.db.placedGear;
  let id = ctx.newUuidV4().toString();
  if (!gear.id.find(id)) return id;
  for (let left = gear.count(); left > 0n; left--) {
    id = ctx.newUuidV4().toString();
    if (!gear.id.find(id)) return id;
  }
  throw new SenderError("Could not place gear. Try again");
}

/** Set one down. The one of the same kind that its owner has already is gone. */
export function placeGear(
  ctx: Context,
  owner: Body,
  kind: string,
  at: { x: number; y: number },
  lastsMs: number,
) {
  const id = freshGearId(ctx);
  for (const old of [...ctx.db.placedGear.by_character.filter(owner.id)])
    if (old.kind === kind) ctx.db.placedGear.id.delete(old.id);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  return ctx.db.placedGear.insert({
    id,
    characterId: owner.id,
    kind,
    shipId: owner.shipId,
    deckId: deckOf(ctx, owner.id),
    localX: at.x,
    localY: at.y,
    health: ABILITY_RULES.gearHealth,
    startedMicros: now,
    untilMicros: now + BigInt(Math.round(lastsMs)) * 1000n,
    chosenBy: "",
    foes: "",
  });
}

const onDeck = (ctx: Pick<Context, "db">, shipId: string, deckId: string) =>
  [...ctx.db.placedGear.by_ship.filter(shipId)].filter(
    (gear) => gear.deckId === deckId,
  );
/** What a shot reaches before anything else within `rangeM`. */
export function gearInRay(
  ctx: Context,
  from: Body,
  angle: number,
  rangeM: number,
  slope: number,
) {
  if (!anyGear(ctx.db)) return undefined;
  return castCharacterBeam(
    [from.localX, from.localY],
    angle,
    rangeM,
    onDeck(ctx, from.shipId, deckOf(ctx, from.id)).map((gear) => ({
      id: gear.id,
      x: gear.localX,
      y: gear.localY,
      topM: ABILITY_RULES.gearTopM[gear.kind],
    })),
    ABILITY_RULES.gearRadiusM,
    slope,
  );
}
export function hitGear(
  ctx: Context,
  gearId: string,
  damage: number,
  byId: string,
) {
  const gear = ctx.db.placedGear.id.find(gearId);
  if (!gear || !(damage > 0)) return undefined;
  const health = Math.max(0, gear.health - damage);
  if (health > 0)
    ctx.db.placedGear.id.update({
      ...gear,
      health,
      foes: byId === gear.characterId ? gear.foes : joined(gear.foes, byId),
    });
  else ctx.db.placedGear.id.delete(gear.id);
  return {
    damage: gear.health - health,
    targetState: health > 0 ? "damaged" : "destroyed",
    targetHp: health,
    targetMaxHp: ABILITY_RULES.gearHealth,
  };
}
/** What a blast does to the things that stand round it. `clear` says whether a wall is between. */
export function blastGear(
  ctx: Context,
  at: { shipId: string; deckId: string; x: number; y: number },
  blast: { damage: number; radiusM: number; edge: number },
  byId: string,
  clear: (toward: number, metres: number) => boolean,
) {
  if (!anyGear(ctx.db)) return [];
  return onDeck(ctx, at.shipId, at.deckId).flatMap((gear) => {
    const dx = gear.localX - at.x,
      dy = gear.localY - at.y,
      far = Math.hypot(dx, dy),
      damage = blastDamage(blast.damage, far, blast.radiusM, blast.edge);
    return damage > 0 && (far < 0.05 || clear(Math.atan2(dx, dy), far))
      ? (hitGear(ctx, gear.id, damage, byId) ?? [])
      : [];
  });
}

/** Two people who fight each other do not help each other up. */
export function noteFoes(ctx: Context, a: string, b: string) {
  if (a === b || !anyGear(ctx.db)) return;
  for (const [owner, foe] of [
    [a, b],
    [b, a],
  ] as const)
    for (const gear of [...ctx.db.placedGear.by_character.filter(owner)]) {
      const foes = joined(gear.foes, foe);
      if (foes !== gear.foes) ctx.db.placedGear.id.update({ ...gear, foes });
    }
}

/** May somebody who died here come back at this beacon? Views have no clock, so they leave out the
 * time; a beacon is taken away as soon as it is over. */
const helps = (gear: GearRow, dead: Body) =>
  gear.kind === RALLY &&
  gear.shipId === dead.shipId &&
  gear.characterId !== dead.id &&
  !listOf(gear.foes).includes(dead.id);
/** The fallen decide where they come back, for as long as they lie there. */
export function comeBackAt(
  ctx: Context,
  args: { gearId: string; yes: boolean },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    state = actor && ctx.db.characterVitals.characterId.find(actor.id)?.state;
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (state !== "dead" && state !== "downed")
    throw new SenderError("You are not dead");
  const gear = ctx.db.placedGear.id.find(args.gearId);
  if (
    !gear ||
    gear.untilMicros <= ctx.timestamp.microsSinceUnixEpoch ||
    !helps(gear, actor) ||
    ctx.db.evaBody.characterId.find(actor.id)
  )
    throw new SenderError("This beacon is not there any more");
  forget(ctx, actor.id);
  if (args.yes) {
    const row = ctx.db.placedGear.id.find(gear.id)!;
    ctx.db.placedGear.id.update({
      ...row,
      chosenBy: joined(row.chosenBy, actor.id),
    });
  }
}
function forget(ctx: Context, characterId: string) {
  for (const gear of [...ctx.db.placedGear.iter()])
    if (listOf(gear.chosenBy).includes(characterId))
      ctx.db.placedGear.id.update({
        ...gear,
        chosenBy: listOf(gear.chosenBy)
          .filter((id) => id !== characterId)
          .join(","),
      });
}
/** The beacon that somebody who comes back now has chosen. The choice is used up. */
export function takeRally(ctx: Context, dead: Body): GearRow | undefined {
  if (!anyGear(ctx.db)) return undefined;
  const gear = [...ctx.db.placedGear.by_ship.filter(dead.shipId)].find(
    (row) => listOf(row.chosenBy).includes(dead.id) && helps(row, dead),
  );
  forget(ctx, dead.id);
  return gear;
}

/** World tick: what has run out. */
export function stepGear(ctx: Context) {
  if (!anyGear(ctx.db)) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const gear of [...ctx.db.placedGear.iter()])
    if (gear.untilMicros <= now) ctx.db.placedGear.id.delete(gear.id);
    else if (gear.kind === TRIAGE) healAround(ctx, gear, now);
}
/** Triage Field: the same for everybody inside, friend or not, twice a second. */
function healAround(ctx: Context, gear: GearRow, now: bigint) {
  if (!stepStarts(now, 500_000n)) return;
  const { triageReachM, triagePerSecond } = ABILITY_RULES;
  for (const body of ctx.db.character.by_ship.filter(gear.shipId)) {
    const row = ctx.db.characterVitals.characterId.find(body.id);
    if (
      !row ||
      !body.connected ||
      row.health >= row.maxHealth ||
      conditionOf(row.state) === "dead" ||
      Math.hypot(body.localX - gear.localX, body.localY - gear.localY) >
        triageReachM ||
      deckOf(ctx, body.id) !== gear.deckId ||
      ctx.db.evaBody.characterId.find(body.id)
    )
      continue;
    ctx.db.characterVitals.characterId.update({
      ...row,
      ...healCharacter(
        settledVitals(vitalsOf(row), now),
        triagePerSecond / 2,
        now,
      ).vitals,
    });
  }
}

export const gearProjection = t.row("VisiblePlacedGearRow", {
  id: t.string().primaryKey(),
  kind: t.string(),
  /** Whose it is. */
  name: t.string(),
  own: t.bool(),
  /** On the viewer's deck and in view; otherwise the place is left out. */
  shown: t.bool(),
  localX: t.f64(),
  localY: t.f64(),
  health: t.f64(),
  startedMicros: t.u64(),
  untilMicros: t.u64(),
  /** Rally Point: the viewer may come back here when they die, and has chosen to. */
  open: t.bool(),
  chosen: t.bool(),
});
export function visibleGearView(ctx: ReadContext) {
  const me = activeCharacterFor(ctx.db, ctx.sender);
  if (!me?.shipId || !anyGear(ctx.db)) return [];
  const outside = !!ctx.db.evaBody.characterId.find(me.id),
    deck = outside ? "" : deckOf(ctx, me.id),
    station = deck ? stationPlaceOf(ctx, me.id) : undefined,
    sight = station && stationSight(ctx, station),
    // Aboard a ship its owner and crew see all of the deck, a guest the rooms in sight (#1786).
    guest = deck && !station ? guestSight(ctx, me.shipId) : undefined;
  return [...ctx.db.placedGear.by_ship.filter(me.shipId)].flatMap((gear) => {
    const { id, kind, localX, localY, health, startedMicros, untilMicros } =
        gear,
      own = gear.characterId === me.id,
      shown =
        !!deck &&
        gear.deckId === deck &&
        (!sight ||
          sight.sees({
            deck: readStationDeckId(deck)!.deck,
            x: localX,
            y: localY,
          })) &&
        (!guest ||
          (own && !!guest.deck) ||
          guest.room(localX, localY) !== false),
      open = !outside && helps(gear, me);
    if (!shown && !open) return [];
    return [
      {
        ...{ id, kind, health, startedMicros, untilMicros, shown, open },
        name: ctx.db.character.id.find(gear.characterId)?.name ?? "",
        own,
        localX: shown ? localX : 0,
        localY: shown ? localY : 0,
        chosen: listOf(gear.chosenBy).includes(me.id),
      },
    ];
  });
}
