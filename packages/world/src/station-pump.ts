/**
 * Stations of players that were set down before their core brought a coolant pump. Without one the
 * radiator cools nothing, so no machine could ever be set up. The release tool that brings every ship
 * to its newest plan (`ships-newest.ts`) gives them the pump of the core of today, once and for free.
 *
 * It is one more order in the history of the station: everything the owner built, stored or
 * connected stays as it is. A station that has a pump of any size is left alone.
 */
import {
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";
import { newBuildProblem } from "@sidereal/sim/ship-build-check";
import { crateInTheWay } from "@sidereal/sim/ship-crates-aboard";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import {
  editVessel,
  PLAYER_PROFILE,
  type Turn,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import { SenderError } from "spacetimedb/server";
import { shipPrefabBinding } from "./ship-logic";
import {
  matchStorage,
  moveStorage,
  nextRevision,
  rebuild,
  settleStorage,
  shipInBerth,
  type Berthed,
} from "./ship-build";
import { cratesAboard } from "./ship-build-queue";
import { shipBuildId } from "./ship-feature-qualification";
import { shipMotionOf } from "./ship-motion";

type Context = Parameters<typeof shipInBerth>[0];

const PUMP = prefabById("ind.s.station-core")!.mounts.find(
  ({ id }) => id === "pump",
)!;
/** Stands for the plan of the tool and of its receipt: this step, whatever the station looks like. */
export const STATION_PUMP = "station-pump";
const HOME: readonly [number, number] = [PUMP.at[0]!, PUMP.at[1]!];
const TURNS: readonly Turn[] = ["starboard", "port", "fore", "aft"];

/** It has radiators, but nothing that brings them any heat. */
export function lacksPump(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const { heatDissipationW, heatUsableW } = prefabStats(doc, catalog);
  return heatDissipationW > 0 && heatUsableW === 0;
}

/** Every place of the deck, those nearest to where a new core has it first. */
function* places({ design, instance }: Berthed): Generator<VesselCommand> {
  const taken = new Set(design.mounts.map(({ id }) => id));
  const id = taken.has("pump") ? `pump-${instance.revision}` : "pump";
  const [x0, y0, x1, y1] = vesselPlan(design).rect;
  const spots: [number, number][] = [];
  for (let x = Math.floor(x0); x < x1; x++)
    for (let y = Math.floor(y0); y < y1; y++) spots.push([x, y]);
  const far = ([x, y]: [number, number]) =>
    Math.hypot(x - HOME[0], y - HOME[1]);
  for (const at of spots.sort((a, b) => far(a) - far(b)))
    for (const turn of TURNS)
      yield { do: "place", id, what: PUMP.component, at, turn };
}

function fits(ctx: Context, berthed: Berthed, command: VesselCommand) {
  const { design, catalog, ship } = berthed;
  const edit = editVessel(design, [command], {
    catalog,
    profile: PLAYER_PROFILE,
  });
  if (
    !edit.ok ||
    lacksPump(edit.document, catalog) ||
    newBuildProblem(design, edit.document, catalog) ||
    crateInTheWay(cratesAboard(ctx.db, ship.id), design, edit.document, catalog)
  )
    return undefined;
  try {
    // Belts, pipes, storage and the way out of everybody aboard have to stay.
    const storage = matchStorage(ctx, berthed, edit.document);
    return { command, after: edit.document, storage };
  } catch (error) {
    if (error instanceof SenderError) return undefined;
    throw error;
  }
}

export function needsStationPump(db: Context["db"], shipId: string) {
  const plan = shipPrefabBinding(db, shipId);
  return !!plan && lacksPump(plan.doc, plan.catalog);
}

/** The station with its pump, without changing anything; nothing when no place is free. */
export function planStationPump(ctx: Context, shipId: string) {
  const { db } = ctx,
    owner = db.ownStation.shipId.find(shipId),
    actor = owner && db.character.id.find(owner.characterId);
  if (!actor) throw new SenderError("This station has no owner");
  const berthed = shipInBerth(ctx, actor, "", shipId, {
    requireStation: false,
    allowDamage: true,
  });
  for (const command of places(berthed)) {
    const fit = fits(ctx, berthed, command);
    if (fit) return { ...fit, actor, berthed };
  }
  return undefined;
}

export function addStationPump(
  ctx: Context,
  shipId: string,
  operationId: string,
) {
  const plan = planStationPump(ctx, shipId);
  if (!plan) throw new SenderError("No free place for a coolant pump");
  const { actor, berthed, after, storage, command } = plan;
  const { db } = ctx,
    { ship, deck, instance } = berthed,
    motion = shipMotionOf(db, ship.id)!;
  const pose = {
    systemId: motion.systemId,
    x: motion.x,
    y: motion.y,
    heading: motion.heading,
  };
  const revision = nextRevision(instance, operationId);
  moveStorage(ctx, berthed, storage);
  const built = rebuild(ctx, actor, berthed, after, revision);
  settleStorage(ctx, berthed, storage);
  db.shipBuild.insert({
    id: shipBuildId(ship.id, revision),
    shipId: ship.id,
    blueprintSha256: built.blueprintSha256,
    stationId: "field",
    characterId: actor.id,
    operationId,
    commands: JSON.stringify([command]),
    parts: JSON.stringify({ own: {}, bought: [], back: {} }),
    materialsRevision: SHIP_MATERIALS_REVISION,
    credits: 0n,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  // The words that `scripts/ships_newest.py` checks after every upgrade.
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind: "upgrade-prefab",
    request: JSON.stringify({ shipId: ship.id, target: STATION_PUMP }),
    summaryJson: JSON.stringify({
      mode: STATION_PUMP,
      shipId: ship.id,
      deckId: deck.id,
      familyPin: STATION_PUMP,
      source: { blueprintSha256: instance.blueprintSha256 },
      target: { blueprintSha256: built.blueprintSha256 },
      pose,
      overflow: [],
      sockets: [],
      firstCrate: null,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
