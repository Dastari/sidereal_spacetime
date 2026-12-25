/**
 * Places that nobody is told about (#248): stations and the solid parts of gates of stage "found". The
 * long-range scanner has something there without a name, whoever comes near sees it, and some people talk
 * about it. Whoever knows one gate of a pair knows where the other one is.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import { gateLook } from "@sidereal/content/jump-gates";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import { WILD_GATES } from "@sidereal/content/wild-gates";
import type { HiddenPlace } from "@sidereal/scripting/rules";
import { gateParts } from "@sidereal/sim/jump-gate";
import type world from "./index";
import { shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { foundKey, stationKnownTo } from "./station-near";
import { planMapGates } from "./system-gates";
import { liveSystemMap } from "./system-map";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadDb = Pick<
  ViewCtx<InferSchema<typeof world>>["db"],
  "stationPlanHost" | "stationTester" | "stationFound"
>;
type At = { x: number; y: number };

/** The light of a wild gate is seen from here. */
export const FIND_M = 20_000;
/** The scanner has it this many times farther than its rated range, but not exactly where. */
export const HIDDEN_SIGNAL = 100;

/** The parts of a gate are one place. */
const placeOf = (stationId: string) => stationId.replace(/-\d+$/, "");
const partsOfWildGate = (gate: (typeof WILD_GATES)[number]) =>
  gateParts(gate.id, gateLook("wild")!, gate).map((p) => p.stationId);

/** What is hidden in this system and new to this player, one of each place. */
export function hiddenFrom(db: ReadDb, systemId: string, owner: Identity) {
  const places = new Map<string, { id: string } & At>();
  for (const host of db.stationPlanHost.by_system.filter(systemId))
    if (host.stage === "found" && !stationKnownTo(db, host, owner)) {
      const id = placeOf(host.stationId);
      if (!places.has(id)) places.set(id, { id, x: host.x, y: host.y });
    }
  return [...places.values()];
}
/** Where the scanner says that something is: the nearer the ship, the better it knows. */
export function roughly(place: At, ship: At): At {
  const away = Math.hypot(place.x - ship.x, place.y - ship.y),
    step = Math.max(100, 2 ** Math.ceil(Math.log2(Math.max(1, away / 10)))),
    round = (v: number) => Math.round(v / step) * step || 0;
  return { x: round(place.x), y: round(place.y) };
}

function learn(ctx: Context, owner: Identity, stationIds: readonly string[]) {
  const { stationFound } = ctx.db;
  for (const stationId of stationIds) {
    const key = foundKey(owner, stationId);
    if (!stationFound.key.find(key))
      stationFound.insert({
        ...{ key, stationId },
        foundMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  }
}
/** The parts of a place, and of the gate that it leads to. */
function wholePlace({ db }: Context, place: string) {
  const other = db.transitGateStructure.gateId.find(place)?.destinationGateId,
    ids = new Set([place, ...(other ? [other] : [])]);
  return [...db.stationPlanHost.iter()]
    .filter((h) => h.stage === "found" && ids.has(placeOf(h.stationId)))
    .map((h) => h.stationId);
}

/** World step, once a second: whoever flies near a hidden place has found it. */
export function findPlaces(ctx: Context) {
  const { db } = ctx,
    systems = new Set<string>();
  for (const host of db.stationPlanHost?.iter() ?? [])
    if (host.stage === "found") systems.add(host.systemId);
  for (const systemId of systems)
    for (const ship of shipMotionsIn<ShipMotionRow>(db, systemId))
      for (const person of db.character.by_ship.filter(ship.shipId)) {
        if (!person.connected) continue;
        for (const place of hiddenFrom(db, systemId, person.owner))
          if (Math.hypot(place.x - ship.x, place.y - ship.y) < FIND_M)
            learn(ctx, person.owner, wholePlace(ctx, place.id));
      }
}

// ------------------------------------------------------------------- rumours

const PLACES: Record<HiddenPlace, () => string[]> = {
  "wild-gates": () => WILD_GATES.flatMap(partsOfWildGate),
};
/** Is it in the world, and has this player not found it? */
export const isUnknownPlace = (
  db: ReadDb,
  owner: Identity,
  place: HiddenPlace,
) =>
  PLACES[place]().some((id) => {
    const host = db.stationPlanHost.stationId.find(id);
    return host?.stage === "found" && !stationKnownTo(db, host, owner);
  });
/** Somebody talks about it: from now on it is on the map of this player. */
export function tellPlace(
  ctx: Context,
  characterId: string,
  place: HiddenPlace,
) {
  const owner = ctx.db.character.id.find(characterId)?.owner;
  if (owner && isUnknownPlace(ctx.db, owner, place))
    learn(ctx, owner, PLACES[place]());
}

// ------------------------------------------------------------------ operator

/** Puts the pair of wild gates into the world for whoever finds them, or takes both away again. */
export function setWildGates(
  ctx: Context,
  args: { operationId: string; on: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-wild-gates",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const ids = new Set(WILD_GATES.map(({ id }) => id)),
    stand = [...db.transitGateStructure.iter()].filter((g) =>
      ids.has(g.gateId),
    );
  if (args.on === stand.length > 0)
    throw new SenderError(
      args.on ? "The wild gates stand already" : "There are no wild gates",
    );
  // It does not vanish before anybody's eyes. An empty ship that was left there does not mind.
  for (const gate of args.on ? [] : WILD_GATES)
    for (const ship of shipMotionsIn<ShipMotionRow>(db, gate.systemId))
      if (
        Math.hypot(ship.x - gate.x, ship.y - gate.y) < 500 &&
        [...db.character.by_ship.filter(ship.shipId)].some((c) => c.connected)
      )
        throw new SenderError(`A ship is at ${gate.name}`);
  for (const [i, gate] of WILD_GATES.entries()) {
    if (!db.worldSystem.id.find(gate.systemId))
      throw new SenderError("The second system is not open yet");
    const doc = JSON.parse(
        liveSystemMap(ctx, gate.systemId).documentJson,
      ) as SystemMapDocument,
      others = (doc.gates ?? []).filter(({ id }) => id !== gate.id),
      { id, name, x, y, heading } = gate;
    planMapGates(ctx, {
      ...doc,
      gates: args.on
        ? [
            ...others,
            {
              ...{ id, name, x, y, heading, look: "wild" },
              // The second one leads to the first, and the first one then leads back.
              ...(i > 0 && { destinationGateId: WILD_GATES[0].id }),
            },
          ]
        : others,
    })?.();
  }
  for (const stationId of WILD_GATES.flatMap(partsOfWildGate)) {
    const host = db.stationPlanHost.stationId.find(stationId);
    if (host) db.stationPlanHost.stationId.update({ ...host, stage: "found" });
    else
      for (const { key } of [...db.stationFound.by_station.filter(stationId)])
        db.stationFound.key.delete(key);
  }
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ on: args.on, gates: WILD_GATES }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
