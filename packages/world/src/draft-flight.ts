import { ScheduleAt } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type Infer,
} from "spacetimedb/server";
import { economyFactors } from "@sidereal/content/economy-factors";
import { trialPlaces, trialSeconds } from "@sidereal/content/economy-private";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { cannotFlyYet } from "@sidereal/sim/ship-new";
import {
  compileDraftFlight,
  atDraftHelm,
  stepDraftFlight,
  type DraftControls,
  type DraftState,
  type DraftModel,
} from "@sidereal/sim/draft-flight";
import type world from "./index";
import type { draftFlight } from "./ship-build-tables";
import { requireGame } from "./auth";
import { connectedActor } from "./cargo-containers";
import { isDead } from "./combat-damage";
import { activeCharacterFor } from "./active-character";
import { servedAt, requireOpen } from "./station-shops";
import { checkedNewDesign } from "./ship-build-new";
import { shipBuildMode } from "./ship-build-queue";
import {
  checkedRefitDesign,
  shipInBerth,
  matchStorage,
  nextRevision,
} from "./ship-build";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Trial = Infer<typeof draftFlight.rowType>;
interface Start {
  shipId: string;
  startId: string;
  expectedInstanceRevision: bigint;
  commandsJson: string;
  trialId: string;
}
function checkedCopy(
  ctx: Context,
  actor: ReturnType<typeof connectedActor>,
  stationId: string,
  args: Start,
) {
  const { shipId, startId, commandsJson, expectedInstanceRevision } = args;
  if (startId)
    return checkedNewDesign(ctx, actor, stationId, startId, commandsJson);
  if (ctx.db.shipBuildQueue.shipId.find(shipId))
    throw new SenderError("The drones are still building this ship");
  const berthed = shipInBerth(ctx, actor, stationId, shipId, {
    allowDamage: shipBuildMode(ctx.db) === "queue",
  });
  const { instance, catalog, catalogPin: pin } = berthed;
  if (instance.revision !== expectedInstanceRevision)
    throw new SenderError("Your ship has changed since. Open it again");
  if (commandsJson === "[]") return { ship: berthed.design, pin, catalog };
  const request = JSON.stringify([
    shipId,
    String(expectedInstanceRevision),
    commandsJson,
  ]);
  const { after: ship } = checkedRefitDesign(
    ctx,
    actor,
    berthed,
    commandsJson,
    nextRevision(instance, request),
  );
  matchStorage(ctx, berthed, ship);
  return { ship, pin, catalog };
}

export function startDraftFlight(ctx: Context, args: Start) {
  const { db, sender } = ctx,
    actor = connectedActor(ctx);
  if (
    !ctx.connectionId ||
    !args.trialId ||
    args.trialId.length > 96 ||
    !!args.shipId === !!args.startId
  )
    throw new SenderError("Choose one design to fly");
  if (db.draftFlight.owner.find(sender))
    throw new SenderError("Leave your other flight first");
  const settings = economyFactors(),
    seconds = trialSeconds.read(settings);
  if (db.draftFlight.count() >= BigInt(trialPlaces.read(settings)))
    throw new SenderError("All practice spaces are full. Try again shortly");
  const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
  requireOpen(ctx, place, shop);
  const { ship, catalog, pin } = checkedCopy(ctx, actor, place.stationId, args);
  const missing = cannotFlyYet(ship, catalog);
  if (missing) throw new SenderError(missing);
  let model: DraftModel;
  try {
    model = compileDraftFlight(ship, pin);
  } catch (e) {
    throw new SenderError(
      e instanceof Error ? e.message : "Check the ship's engines and power",
    );
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const { scheduledId } = db.draftFlight.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.interval(5_000_000n),
    owner: sender,
    connection: ctx.connectionId.toHexString(),
    characterId: actor.id,
    stationId: place.stationId,
    trialId: args.trialId,
    expires: now + BigInt(seconds) * 1_000_000n,
    modelJson: JSON.stringify(model),
  });
  db.draftFlightState.insert({
    id: scheduledId,
    stepped: now,
    stateJson: JSON.stringify(atDraftHelm(model, seconds)),
  });
}

function remove({ db }: Context, row: Trial) {
  db.draftFlightState.id.delete(row.scheduledId);
  db.draftFlight.scheduledId.delete(row.scheduledId);
}
function own(ctx: Context) {
  const row =
    ctx.connectionId &&
    ctx.db.draftFlight.connection.find(ctx.connectionId.toHexString());
  return row?.owner.isEqual(ctx.sender) ? row : undefined;
}
export function dropDraftFlight(ctx: Context, trialId?: string) {
  const row = own(ctx);
  if (row && (trialId === undefined || trialId === row.trialId))
    remove(ctx, row);
}
const STEP = 50_000n,
  STALE = 10_000_000n;
function ended(ctx: Context, row: Trial, stepped: bigint) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (now >= row.expires) return "Time is up";
  if (
    now - stepped > STALE ||
    !ctx.db.authSession.connectionId.find(row.connection)
  )
    return "Connection lost";
  const actor = activeCharacterFor(ctx.db, row.owner);
  if (
    !actor?.connected ||
    actor.id !== row.characterId ||
    actor.shipId !== row.stationId ||
    isDead(ctx, actor.id)
  )
    return "You left the shipyard";
}
/** Also after a server restart with no disconnect callback. No global step hook or empty sweep. */
export function expireDraftFlight(ctx: Context, { wake }: { wake: Trial }) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw new SenderError("Scheduled check only");
  const row = ctx.db.draftFlight.scheduledId.find(wake.scheduledId);
  if (!row) return;
  const state = ctx.db.draftFlightState.id.find(row.scheduledId);
  if (!state || ended(ctx, row, state.stepped)) remove(ctx, row);
}

/** Only the socket holding the virtual helm gets a frame, even for two windows of the same account.
 * Elapsed time comes from the transaction. A client can neither advance time nor report hits. */
export function flyDraft(
  ctx: Context,
  args: DraftControls & { trialId: string },
) {
  requireGame(ctx);
  const row = own(ctx);
  if (!row || row.trialId !== args.trialId)
    return JSON.stringify({ end: "Flight ended" });
  if (
    ![args.throttle, args.turn, args.aimX, args.aimY].every(Number.isFinite) ||
    Math.abs(args.throttle) > 1 ||
    Math.abs(args.turn) > 1
  )
    throw new SenderError("Invalid flight controls");
  const current = ctx.db.draftFlightState.id.find(row.scheduledId);
  const finish = (end: string, frame?: DraftState["frame"]) => {
    remove(ctx, row);
    return JSON.stringify({ end, frame });
  };
  if (!current) return finish("Flight ended");
  const reason = ended(ctx, row, current.stepped);
  if (reason) return finish(reason);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const state = JSON.parse(current.stateJson) as DraftState;
  const elapsed = (now - current.stepped) / STEP;
  if (elapsed > 0n) {
    const model = JSON.parse(row.modelJson) as DraftModel;
    const end = stepDraftFlight(
      model,
      state,
      args,
      Math.min(5, Number(elapsed)),
    );
    if (end) return finish(end, state.frame);
    ctx.db.draftFlightState.id.update({
      ...current,
      stepped: current.stepped + elapsed * STEP,
      stateJson: JSON.stringify(state),
    });
  }
  state.frame.seconds = Math.ceil(Number(row.expires - now) / 1e6);
  return JSON.stringify(state.frame);
}
