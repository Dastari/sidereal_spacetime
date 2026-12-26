import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { markFlightDirty } from "./construction-flight-compilation";
import { shipPart } from "./ship-parts-kept";
import { shipRestOf, wakeShipFlight, wakeShipPower } from "./ship-rest";
import type { FlightMassContribution } from "@sidereal/sim/flight-definition";
type Context = ReducerCtx<InferSchema<typeof world>>;
interface Actor {
  id: string;
  shipId: string;
  localX: number;
  localY: number;
}
/** Physical mutation marker only; it never grants admission or a control lease. */
export function markShipFlightDirty(ctx: Context, shipId: string) {
  if (shipId) wakeShipFlight(ctx.db, shipId);
  // New goods aboard may be what a repair bay waits for (#1241).
  if (
    shipId &&
    ctx.db.shipRepairBay &&
    !ctx.db.shipRepairBay.by_ship.filter(shipId)[Symbol.iterator]().next().done
  )
    wakeShipPower(ctx.db, shipId);
  if (shipId && ctx.db.constructionFlightBinding.shipId.find(shipId))
    markFlightDirty(ctx.db, shipId, ctx.timestamp.microsSinceUnixEpoch);
}
export function markCharacterFlightDirty(ctx: Context, characterId: string) {
  const actor = ctx.db.character.id.find(characterId);
  if (actor) markShipFlightDirty(ctx, actor.shipId);
}
/** Preserve the existing validated write and mark both ships on a frame change.
 * Disconnect and sprint-only changes do not change physical mass or placement. */
export function commitFlightCharacter<T extends { id: string }>(
  ctx: Context,
  row: T,
  commit: (row: T) => unknown,
  countsInShip: (after: Actor) => boolean = () => true,
) {
  const before = ctx.db.character.id.find(row.id);
  const result = commit(row);
  const after = ctx.db.character.id.find(row.id);
  if (
    after &&
    (!before ||
      before.shipId !== after.shipId ||
      ((before.localX !== after.localX || before.localY !== after.localY) &&
        countsInShip(after)))
  ) {
    if (before) markShipFlightDirty(ctx, before.shipId);
    markShipFlightDirty(ctx, after.shipId);
  }
  return result;
}
/** A walking step inside one ship. It moves the ship's centre of mass by a fraction of a
 * millimetre, yet compiling the ship again rewrites a row of about 19 kB. So steps wait
 * until together they move that centre by a centimetre (#501). Taking a seat, using a
 * stair, moving cargo and changing ship are not walking and still compile at once, with
 * everyone's exact place. */
export function commitWalkingCharacter<T extends { id: string }>(
  ctx: Context,
  row: T,
  commit: (row: T) => unknown,
) {
  return commitFlightCharacter(ctx, row, commit, (after) =>
    walkShiftsShip(ctx, after),
  );
}
const WALK_SHIFT_METERS = 0.01;
/** For a ship that lies still with nobody at the helm: its centre steers nothing until somebody sits down,
 * and that weighs it again. People who walked about kept two ships compiling at every step (#616). */
const WALK_SHIFT_AT_REST_METERS = 0.1;
/** Where the people aboard stood when the ship was last weighed: read once from each row (#616). */
const crewWeighed = new WeakMap<object, readonly FlightMassContribution[]>();
/** True when the compiled centre of mass would be wrong by more than the limit. */
function walkShiftsShip(ctx: Context, actor: Actor) {
  const limitM = shipRestOf(ctx.db, actor.shipId)?.flight
    ? WALK_SHIFT_AT_REST_METERS
    : WALK_SHIFT_METERS;
  const compiled = shipPart(ctx.db, "constructionFlightCompiled", actor.shipId);
  if (compiled?.status !== "ready") return true;
  let crew = crewWeighed.get(compiled);
  if (!crew) {
    crew = (
      JSON.parse(compiled.contributionsJson) as FlightMassContribution[]
    ).filter((part) => part.source === "crew");
    crewWeighed.set(compiled, crew);
  }
  const place = crew.find((part) => part.sourceId === actor.id);
  return (
    !place ||
    place.massKg * Math.hypot(actor.localX - place.x, actor.localY - place.y) >
      limitM * compiled.massKg
  );
}
