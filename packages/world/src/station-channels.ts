/**
 * The channels under the hangar floors (issue #903): the lower hull of a ship hangs in one, and the
 * covers round it are open. `@sidereal/sim/station-channel` has the rules; here are the ships, and
 * people and dropped things on a cover that slides away are moved along with its edge.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type { StationPlan } from "@sidereal/content/station-plan";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";
import {
  STATION_CHANNEL,
  channelStand,
  channelState,
  shipsOverChannel,
  type DeepShip,
  type ShipOverChannel,
} from "@sidereal/sim/station-channel";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { motionInStation } from "@sidereal/sim/station-docking";
import {
  STATION_BODY_RADIUS_M,
  stationDeckId,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import {
  neighboringSpatialCells,
  spatialCell,
} from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { saveCharacter } from "./character-place";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsAt } from "./ship-motion";
import { berthClaimOf } from "./station-berths";
import {
  stationPeople,
  stationStructureOf,
  type StationReadContext,
} from "./station-visit";

type Schema = InferSchema<typeof world>;
type Db = ViewCtx<Schema>["db"];
/** Small databases of older tests have only some of the tables. */
type SomeDb = Partial<
  Pick<
    Db,
    | "stationPlanHost"
    | "shipWorldMotion"
    | "constructionInstance"
    | "stationBerthClaim"
  >
>;

/** Ships with the deeper hull at a station. Until a ship wears it nothing here costs anything. */
function* deepShips(
  db: SomeDb,
  stationId: string,
  now: bigint | undefined,
): Iterable<DeepShip> {
  const host = db.stationPlanHost?.stationId.find(stationId);
  const { shipWorldMotion, constructionInstance } = db;
  if (!host || !shipWorldMotion?.by_cell || !constructionInstance) return;
  for (const cell of neighboringSpatialCells(spatialCell(host)))
    for (const motion of shipMotionsAt(db as Db, [
      host.systemId,
      BigInt(cell.cellX),
      BigInt(cell.cellY),
    ])) {
      const binding = shipPrefabBinding(
        { constructionInstance },
        motion.shipId,
      );
      if (!binding || !shipWearsStructure(binding.doc.id)) continue;
      const claim = berthClaimOf(db, motion.shipId);
      yield {
        pose: motionInStation(host, motion),
        model: binding.eva,
        berth:
          claim?.stationId === stationId
            ? {
                id: claim.berthId,
                phase: claim.phase,
                // Views have no clock: there the covers have come to rest.
                seconds: now ? Number(now - claim.phaseMicros) / 1e6 : Infinity,
              }
            : undefined,
      };
    }
}

let latest: { key: string; ships: ShipOverChannel[] } | undefined;
/** The ships in the channels of a station now. One answer serves a whole world step. */
export function deepShipsOf(
  ctx: StationReadContext,
  stationId: string,
  plan: StationPlan,
): ShipOverChannel[] {
  const now = (ctx as { timestamp?: { microsSinceUnixEpoch: bigint } })
      .timestamp?.microsSinceUnixEpoch,
    key = `${stationId}@${now}`;
  if (now && latest?.key === key) return latest.ships;
  const ships = shipsOverChannel(
    plan,
    deepShips(ctx.db as SomeDb, stationId, now),
  );
  if (now) latest = { key, ships };
  return ships;
}

/** Before anybody walks: whoever stands where the covers have just opened stands beside the gap. */
export function stepStationChannels(
  ctx: ReducerCtx<Schema>,
  stationId: string,
) {
  const plan = stationStructureOf(ctx, stationId)?.plan;
  if (!plan) return;
  // The ships have moved since the last answer.
  latest = undefined;
  const states = deepShipsOf(ctx, stationId, plan).flatMap(
    (ship) => channelState(plan, ship) ?? [],
  );
  if (!states.length) return;
  const deck = stationDockDeck(plan),
    aside = (row: { localX: number; localY: number }) => {
      let at = [row.localX, row.localY] as [number, number];
      for (const state of states)
        at = channelStand(plan, state, at, STATION_BODY_RADIUS_M) as typeof at;
      return at[0] === row.localX && at[1] === row.localY
        ? undefined
        : { localX: at[0], localY: at[1] };
    };
  for (const { body, visit } of [...stationPeople(ctx, stationId)]) {
    // Nobody is moved off a stair or out of a lift.
    const to = visit.deck === deck && !visit.linkId && aside(body);
    if (to) saveCharacter(ctx, { ...body, ...to });
  }
  // Things lie still, so only covers that move reach them.
  if (!states.some(({ ship }) => ship.ahead > 0 || ship.bridge < 1)) return;
  const deckId = stationDeckId(stationId, deck);
  for (const thing of [
    ...ctx.db.inventoryContainer.by_ship.filter(stationId),
  ]) {
    if (thing.carried || thing.parentItemId) continue;
    const to = aside(thing),
      lies = to && ctx.db.storageBinding.containerId.find(thing.id),
      placement = lies && readGroundPlacement(lies.placementId);
    if (to && placement?.version === 2 && placement.deckId === deckId)
      ctx.db.inventoryContainer.id.update({ ...thing, ...to });
  }
}
