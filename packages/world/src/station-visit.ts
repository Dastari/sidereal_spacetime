/**
 * Where people are on plan stations (#490), for every shared rule that asks
 * "who stands on my deck" or "what can I see": crew, shots, items, containers.
 * Reads only. Tables may be missing in the small databases of older tests.
 */
import { stationStaff } from "./station-staff";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  stationDeckElevation,
  stationDeckId,
  type CompiledStation,
  visitDeckId,
} from "@sidereal/sim/station-structure";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import {
  stationHeadroom,
  stationBeamModel,
  stationDeckFrame,
} from "@sidereal/sim/station-walk";
import {
  brokenGlassIds,
  glassOfScreen,
  type BreakableGlass,
} from "@sidereal/sim/breakable-glass";
import { machineScreens } from "@sidereal/sim/machine-screens";
import { beamGlassGroupOf, withStanding } from "@sidereal/sim/prefab-beam";
import { factoryCover } from "./factory-floor-space";
import { stationGantries } from "@sidereal/sim/gantry";
import { CLOSED_PASSAGES } from "@sidereal/sim/station-structure";
import {
  joinsDecks,
  stairLoadOf,
  type StairLoad,
} from "@sidereal/sim/station-ways";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { stationPassages } from "./station-passages";
import {
  stationPersonRooms,
  stationRoomsOfPerson,
  stationRoomsToSend,
  stationSeenAt,
} from "./station-ways";
import { stationStructureFor } from "./station-plans";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
export type StationReadContext = {
  db: Pick<Db, "character"> &
    Partial<
      Pick<
        Db,
        | "surfaceDamage"
        | "stationPlanHost"
        | "stationVisit"
        | "stationSight"
        | "stationSeen"
        | "crewSpot"
        | "crewSpotRoom"
        | "stationBerthClaim"
        | "stationHatch"
        | "constructionInstance"
        | "shipLogicState"
        | "stationDoorState"
        | "stationLiftState"
        | "stationGateState"
        | "factoryLine"
        | "crewCarry"
        | "crewStance"
        | "combatAim"
      >
    >;
};
/** Everybody on a station, also in the hangars that ships have for themselves. */
export const ALL_HANGARS = "*";
export { visitDeckId };
type Actor = { id: string; shipId: string; localX: number; localY: number };

export function stationStructureOf(
  ctx: StationReadContext,
  stationId: string,
): CompiledStation | undefined {
  const host = ctx.db.stationPlanHost?.stationId?.find(stationId);
  return host ? stationStructureFor(ctx.db, host) : undefined;
}
/**
 * The accepted place of a character on a plan station, or undefined. `room`, `x`
 * and `y` are read on use: a view that asks for none of them does not run again
 * when the character walks (character-place.ts). Do not spread this object.
 */
export function stationPlace(ctx: StationReadContext, actor: Actor) {
  const visit = ctx.db.stationVisit?.characterId?.find(actor.id);
  if (!visit || visit.stationId !== actor.shipId) return undefined;
  const station = stationStructureOf(ctx, visit.stationId);
  return (
    station && {
      visit,
      station,
      stationId: visit.stationId,
      deck: visit.deck,
      /** The ship whose own hangar this is, or "". */
      hangarId: visit.hangarId ?? "",
      deckId: visitDeckId(visit),
      elevationM: visit.z,
      /** Where things lie: under the stairs of a ship in its own hangar too. */
      floorM: visit.hangarId
        ? stationDeckElevation(station.plan, visit.deck)
        : visit.z,
      get room() {
        return station.roomAt(visit.deck, actor.localX, actor.localY)?.id;
      },
      get x() {
        return actor.localX;
      },
      get y() {
        return actor.localY;
      },
    }
  );
}
export type StationPlace = NonNullable<ReturnType<typeof stationPlace>>;
/** Where a character stands on a plan station, or undefined when not on one. */
export function stationPlaceOf(ctx: StationReadContext, characterId: string) {
  const actor = ctx.db.character.id.find(characterId);
  return actor ? stationPlace(ctx, actor) : undefined;
}
/** Signed height from the nearest deck on steps or on a gantry. */
export const upOnGantryM = (
  place: Pick<StationPlace, "station" | "deck" | "visit">,
) =>
  place.visit.linkId &&
  (stationGantries(place.station.plan).has(place.visit.linkId) ||
    stationWaysOf(place.station).stairs.has(place.visit.linkId))
    ? place.visit.z - stationDeckElevation(place.station.plan, place.deck)
    : 0;
/** One shared stair-clearance rule from `@sidereal/sim/station-ways` applied to world tables. */
export function stationStairLoad(
  db: Partial<Pick<Db, "crewCarry" | "crewStance" | "combatAim">>,
  characterId: string,
): StairLoad {
  return stairLoadOf({
    carryingCrate:
      db.crewCarry?.characterId.find(characterId)?.kind === "crate",
    crouched: !!db.crewStance?.characterId.find(characterId)?.crouched,
    aiming: !!db.combatAim?.characterId.find(characterId)?.active,
  });
}
/** A stance change, raising a weapon or taking a crate must fit before the row changes. */
export function fitsStationStairs(
  ctx: StationReadContext,
  id: string,
  load: StairLoad,
) {
  if (!ctx.db.stationVisit?.characterId.find(id)) return true;
  const place = stationPlaceOf(ctx, id);
  return (
    !place ||
    !!place.visit.linkId ||
    stationHeadroom(place.station, place, load)
  );
}
/** Lies on the floor of this deck or up on one of its gantries. */
export function sameStorey(
  place: Pick<StationPlace, "station" | "deck">,
  elevationM: number,
) {
  const { plan } = place.station,
    up = elevationM - stationDeckElevation(plan, place.deck);
  return stationGantries(plan).size > 0 && up > -0.05 && up < plan.clearHeightM;
}
/** From higher up nobody reaches what stands on the floor. */
const REACH_DOWN_M = 0.6;
/** Nothing solid between a person and a point on their deck, within reach. */
export const stationReach = (
  ctx: StationReadContext,
  place: StationPlace,
  at: { deck: number; x: number; y: number },
  maximumM: number,
) =>
  at.deck === place.deck &&
  Math.abs(upOnGantryM(place)) <= REACH_DOWN_M &&
  canReachOnDeck(
    stationFrame(ctx, place),
    {
      shipId: place.stationId,
      deckId: place.deckId,
      position: [place.x, place.y],
    },
    {
      shipId: place.stationId,
      deckId: place.deckId,
      position: [at.x, at.y],
    },
    maximumM,
  );

/**
 * Everyone standing in the shared part of a station, connected or not. Positions are read on use.
 * Who is in a ship's own hangar is known only to who names it: with `hangarId` the people of that one
 * come too, with ALL_HANGARS everybody. Never give a player what ALL_HANGARS says.
 */
export function* stationPeople(
  ctx: StationReadContext,
  stationId: string,
  hangarId = "",
  include?: (
    visit: NonNullable<ReturnType<Db["stationVisit"]["characterId"]["find"]>>,
  ) => boolean,
) {
  for (const visit of ctx.db.stationVisit?.by_station?.filter(stationId) ??
    []) {
    if (
      visit.hangarId &&
      visit.hangarId !== hangarId &&
      hangarId !== ALL_HANGARS
    )
      continue;
    if (include && !include(visit)) continue;
    const body = ctx.db.character.id.find(visit.characterId);
    if (body?.shipId === stationId)
      yield {
        body,
        visit,
        deck: visit.deck,
        get x() {
          return body.localX;
        },
        get y() {
          return body.localY;
        },
      };
  }
}
/** The deck a character stands on when that is a plan station's deck. */
export function stationDeckOf(ctx: StationReadContext, characterId: string) {
  const visit = ctx.db.stationVisit?.characterId?.find(characterId);
  return visit ? visitDeckId(visit) : undefined;
}
/**
 * What a visitor may be told about: true for a point in a room they can see.
 * Every filtered view of station things (people, items, drones, stock, shots)
 * must ask this for each row.
 */
export function stationSight(ctx: StationReadContext, place: StationPlace) {
  // People in the same shared room already see one another. Reading
  // the outlook here would repeat every crew view when somebody walks
  // past a window, even if no one is on the other side.
  let seen: ReadonlySet<string> | undefined, shared: string | undefined;
  const rooms = () => (seen ??= stationRoomsToSend(ctx, place));
  const sameRoom = (
    other: Pick<StationPlace, "deck"> & {
      visit: { characterId: string; linkId: string };
    },
  ) => {
    shared ??= stationSeenAt(ctx, place)?.sharedRoom ?? "";
    return (
      !!shared &&
      stationSeenAt(ctx, {
        station: place.station,
        stationId: place.stationId,
        deck: other.deck,
        visit: other.visit,
      })?.sharedRoom === shared
    );
  };
  return {
    get rooms() {
      return rooms();
    },
    seesRoom: (roomId: string) => rooms().has(roomId),
    sees: (at: { deck: number; x: number; y: number }) => {
      const room = place.station.roomAt(at.deck, at.x, at.y);
      return !!room && rooms().has(room.id);
    },
    /** For what may also lie or hang in the hatch to a ship, where no room is. */
    seesThing: (at: { deck: number; x: number; y: number }) =>
      stationPersonRooms(ctx, {
        station: place.station,
        stationId: place.stationId,
        ...{ deck: at.deck, x: at.x, y: at.y, visit: { linkId: "" } },
      }).some((id) => rooms().has(id)),
    /** For people instead of `sees`: on a stair they are seen from both decks, in
     * a lift with shut doors only by who rides with them. */
    seesPerson: (other: {
      deck: number;
      x: number;
      y: number;
      visit: { characterId: string; linkId: string };
    }) =>
      (other.visit.linkId === place.visit.linkId &&
        joinsDecks(stationWaysOf(place.station), place.visit.linkId)) ||
      sameRoom(other) ||
      stationRoomsOfPerson(ctx, place, other).some((id) => rooms().has(id)),
  };
}
/** The place in the shape of a ship's `construction_location` row. */
export const ownLocationOnStation = (place: StationPlace) => ({
  visitId: place.visit.visitId,
  instanceId: place.stationId,
  deckId: place.deckId,
  returnShipId: "",
  returnX: 0,
  returnY: 0,
  revision: place.visit.revision,
});
/**
 * What the shared inventory rules need to know about a character on a plan
 * station. Containers there have `shipId`/`instanceId` = the station id and
 * `deckId` = `stationDeckId`. Access follows `station_container_policy`, whose
 * default is read only. Testers count as staff until stations have staff.
 */
export function stationCargo(
  ctx: StationReadContext & { db: Partial<Pick<Db, "stationTester">> },
  actor: Actor | undefined,
) {
  const place = actor && stationPlace(ctx, actor);
  if (!place || !actor) return undefined;
  const { visit, stationId, deckId } = place;
  let frame: ReturnType<typeof stationFrame> | undefined;
  return {
    place,
    visit: {
      characterId: actor.id,
      visitId: visit.visitId,
      instanceId: stationId,
      deckId,
    },
    admission: {
      stationId,
      constructionInstanceId: stationId,
      visitId: visit.visitId,
      characterId: actor.id,
      owner: visit.owner,
      role: stationStaff(ctx.db, visit.owner)
        ? ("staff" as const)
        : ("visitor" as const),
      admittedVia: "dock" as const,
    },
    station: { stationId, lifecycle: "active" },
    geometry: {
      instanceRevision: 1n,
      get frame() {
        return (frame ??= stationFrame(ctx, place, place));
      },
      supportHeightAt: () => place.floorM,
    },
  };
}
function deckDamageRows(
  table: NonNullable<StationReadContext["db"]["surfaceDamage"]>,
  shipId: string,
  deckId: string,
) {
  if (table.by_visible_frame)
    return table.by_visible_frame.filter(JSON.stringify([shipId, deckId]));
  const rows = [];
  for (const row of table.by_ship?.filter(shipId) ?? [])
    if (row.deckId === deckId) rows.push(row);
  return rows;
}

const lowerStairDecksCache = new WeakMap<
  CompiledStation,
  ReadonlyMap<number, readonly number[]>
>();
function lowerStairDecksOf(station: CompiledStation, deck: number) {
  let byUpper = lowerStairDecksCache.get(station);
  if (!byUpper) {
    const sets = new Map<number, Set<number>>();
    for (const stair of stationWaysOf(station).stairs.values()) {
      if (stair.upper === stair.lower) continue;
      let s = sets.get(stair.upper);
      if (!s) {
        s = new Set();
        sets.set(stair.upper, s);
      }
      s.add(stair.lower);
    }
    byUpper = new Map([...sets].map(([u, s]) => [u, [...s]]));
    lowerStairDecksCache.set(station, byUpper);
  }
  return byUpper.get(deck);
}

/** Shattered glass pane ids on this station deck (plus stair lower deck when a stair arrives here).
 * Returns `undefined` with zero allocations when nothing is broken. */
function brokenStationGlass(
  db: StationReadContext["db"],
  station: CompiledStation,
  stationId: string,
  deck: number,
  hangarId = "",
): ReadonlySet<string> | undefined {
  const table = db.surfaceDamage;
  if (!table || hangarId) return undefined;
  const deckId = stationDeckId(stationId, deck);
  const here = brokenGlassIds(deckDamageRows(table, stationId, deckId));
  // Stairs arriving on `deck` store their pane damage on `stair.lower`.
  const lowerDecks = lowerStairDecksOf(station, deck);
  if (!lowerDecks) return here;
  let merged: Set<string> | undefined;
  for (const low of lowerDecks) {
    const lowId = stationDeckId(stationId, low);
    for (const row of deckDamageRows(table, stationId, lowId)) {
      for (const p of row.panes) {
        if (p.hits < 3 || !p.targetId.startsWith("stair:")) continue;
        if (!merged) merged = new Set(here);
        merged.add(p.targetId);
      }
    }
  }
  return merged ?? here;
}

/** Walls, shut doors, tall cover, breakable glass and production lines for a shot fired on a station deck. */
export function stationShotModel(
  ctx: StationReadContext,
  actor: Pick<Actor, "id" | "shipId">,
) {
  const visit = ctx.db.stationVisit?.characterId?.find(actor.id);
  const station = visit && stationStructureOf(ctx, visit.stationId);
  if (!visit || !station || visit.stationId !== actor.shipId) return undefined;
  const deckElevationM = stationDeckElevation(station.plan, visit.deck);
  const offset = Math.max(0, upOnGantryM({ station, deck: visit.deck, visit }));
  const broken = brokenStationGlass(
    ctx.db,
    station,
    visit.stationId,
    visit.deck,
    visit.hangarId,
  );
  const baseModel = stationBeamModel(
    station,
    visit.deck,
    stationPassages(ctx, visit.stationId, visit.hangarId),
    0,
    broken,
  );
  if (!baseModel) return undefined;
  const deckId = visitDeckId(visit);
  const lines = factoryCover(ctx, visit.stationId, deckId);
  let model = withStanding(baseModel, () => lines);
  if (lines.length && ctx.db.factoryLine) {
    const screens: BreakableGlass[] = machineScreens(
      ctx.db.factoryLine.by_instance.filter(visit.stationId),
      deckId,
      visit.deck,
      station,
    ).map((s) => glassOfScreen(s));
    const mGroup = beamGlassGroupOf(screens, true);
    if (mGroup) {
      model = {
        ...model,
        glassGroups: model.glassGroups
          ? [...model.glassGroups, mGroup]
          : [mGroup],
      };
    }
  }
  return {
    model,
    feetZ: deckElevationM + offset,
    deckElevationM,
  };
}
/** The deck collision around a place, with the doors as they are now. */
export const stationFrame = (
  ctx: StationReadContext,
  place: Pick<StationPlace, "station" | "stationId" | "deck"> & {
    hangarId?: string;
    visit?: { characterId?: string; linkId: string };
  },
  at?: { x: number; y: number },
  passages?: ReturnType<typeof stationPassages>,
  load?: StairLoad,
) => ({
  ...stationDeckFrame(
    place.station,
    place.stationId,
    place.deck,
    // Up on a gantry there are no doors, and nothing that comes and goes.
    stationGantries(place.station.plan).has(place.visit?.linkId ?? "")
      ? CLOSED_PASSAGES
      : (passages ?? stationPassages(ctx, place.stationId, place.hangarId)),
    at,
    place.visit?.linkId,
    load ??
      (place.visit?.characterId
        ? stationStairLoad(ctx.db, place.visit.characterId)
        : undefined),
  )!,
  // Where a body is said to stand; in an own hangar its deck has the ship in its name.
  deckId: stationDeckId(place.stationId, place.deck, place.hangarId),
});
