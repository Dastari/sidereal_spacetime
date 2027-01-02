/** The map of a plan station (#490, #1808): what this character knows of it, in the hand, at a kiosk or a
 * computer, and from space. The way it lights on the floor is known only to this player's client; the
 * server is never told. */
import { planOf } from "./station-plan";
import type { StationSpot } from "./station-arena";
import {
  createStationMap,
  type StationMapPlaces,
  type StationMapQuestPin,
  type StationMapRoomState,
  type StationMapState,
} from "@sidereal/canvas-ui/station-map";
import type { DbConnection } from "@sidereal/net";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  berthRoom,
  shipGuide,
  stationGuide,
  stationWays,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { stationDoorstep } from "@sidereal/sim/station-doorstep";
import { knownWays } from "@sidereal/sim/station-map";
import {
  hostedStation,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";

const known = new WeakMap<StationPlan, StationWays>();
export function waysOf(plan: StationPlan) {
  let ways = known.get(plan);
  if (!ways) known.set(plan, (ways = stationWays(plan)));
  return ways;
}
const inside = new WeakMap<StationPlan, StationWays>();
/** The ways out of a room that is not for everybody, for whoever stands in it. */
export function waysFrom(plan: StationPlan, room: string) {
  const open = waysOf(plan);
  if (open.rooms.has(room)) return open;
  let ways = inside.get(plan);
  if (!ways)
    inside.set(
      plan,
      (ways = knownWays(
        plan,
        new Set(plan.rooms.filter((r) => !r.secret).map(({ id }) => id)),
        "staff",
      )),
    );
  return ways;
}
/** The room that the lift somebody stands in opens to on this deck. Up there it hangs in a void. */
function liftRoom(plan: StationPlan, deck: number, spot: StationPoint) {
  for (const { wing: id, rect, stops } of plan.links) {
    const stop = stops.find((s) => s.deck === deck && s.side),
      wing = stop && plan.wings.find((w) => w.id === id);
    if (!stop || !wing) continue;
    const [x, y] = stationToWing(wing, spot);
    if (x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3])
      return plan.rooms.find((r) => r.id === stop.room);
  }
}
function placeOf({ station: row, deck, foot, ...person }: StationSpot) {
  const [x, y] = foot ?? [person.x, person.y],
    station = hostedStation(row),
    inside = station?.roomAt(deck, x, y),
    // On the gangway from their ship: as if at its end.
    step =
      station && !inside ? stationDoorstep(station, deck, [x, y]) : undefined,
    room =
      (station && liftRoom(station.plan, deck, [x, y])) ??
      (step ? station?.roomAt(deck, ...step) : inside),
    wing = station?.plan.wings.find(({ id }) => id === room?.wing);
  if (!station || !room || !wing) return undefined;
  const at = stationToWing(wing, step ?? [x, y]);
  const here: WayPlace = { wing: wing.id, deck, room: room.id, at };
  return { plan: station.plan, here };
}

/** The room a character stands in. */
export const stationRoomHere = (spot: StationSpot | undefined) =>
  spot && placeOf(spot)?.here.room;

/** The way from a spot to a room, for the lit line on the floor. With `seen`, only through places that the
 * character knows; to one they have only read about, or know no way to, the way that the signs show. */
export function stationWayTo(
  spot: StationSpot,
  room: string,
  seen?: ReadonlySet<string>,
): StationGuide | undefined {
  const place = placeOf(spot);
  if (!place) return;
  const { plan, here } = place,
    staff = plan.rooms.find(({ id }) => id === room)?.access === "staff";
  return (
    (seen?.has(room)
      ? stationGuide(
          knownWays(plan, seen, staff ? "staff" : "public"),
          here,
          room,
        )
      : undefined) ?? stationGuide(waysOf(plan), here, room)
  );
}

/** The way from a spot to the own ship at this berth, up to its hatch. */
export function shipWayTo(
  spot: StationSpot,
  berthId: string,
  seen: ReadonlySet<string>,
): StationGuide | undefined {
  const place = placeOf(spot),
    berth = place?.plan.berths.find(({ id }) => id === berthId);
  return (
    berth &&
    ((seen.has(berthRoom(berth))
      ? shipGuide(knownWays(place!.plan, seen, "staff"), place!.here, berthId)
      : undefined) ??
      shipGuide(waysOf(place!.plan), place!.here, berthId))
  );
}
/** Somebody who has come into this room needs the lit way no more. The one to a ship goes on through the
 * room to its hatch, but in its own hangar the ship stands before them. */
export const wayIsDone = (
  plan: StationPlan | undefined,
  way: StationGuide | undefined,
  room: string,
) =>
  way?.to === room &&
  !plan?.berths.some(({ id, hangar }) => id === way.berth && !hangar);

const ABOVE = "sidereal.stationMapAbove";
/** Whether they look at stations from above, kept in this browser. */
const above = {
  get() {
    try {
      return localStorage.getItem(ABOVE) === "1";
    } catch {
      return false;
    }
  },
  set(on: boolean) {
    try {
      localStorage.setItem(ABOVE, on ? "1" : "0");
    } catch {
      // Storage is blocked: the open map still remembers.
    }
  },
};

const MAP_PANEL = "station-map";
/** The panel of the station map: in the hand, at a kiosk or a computer, or of a station far away. */
export const stationMapPanel = (
  from?: { fixture: string } | { station: string },
) =>
  !from
    ? MAP_PANEL
    : "fixture" in from
      ? `${MAP_PANEL}:fixture:${from.fixture}`
      : `${MAP_PANEL}:station:${from.station}`;
export function stationMapOfPanel(panel: string) {
  if (panel === MAP_PANEL) return {};
  const [kind, from, ...id] = panel.split(":");
  if (kind !== MAP_PANEL || !id.length) return undefined;
  return from === "fixture"
    ? { fixture: id.join(":") }
    : { station: id.join(":") };
}
type MapDb = Pick<DbConnection["db"], "ownStationMaps">;
const rowOf = (db: MapDb | undefined, stationId: string | undefined) =>
  stationId === undefined
    ? undefined
    : db?.ownStationMaps.stationId.find(stationId);
/** The character has been there, and the plan of that time is in the game. */
export const remembersStation = (db: MapDb | undefined, stationId: string) => {
  const row = rowOf(db, stationId);
  return !!row && !!planOf(row);
};
export const roomsSeen = (db: MapDb | undefined, stationId: string) =>
  new Set(rowOf(db, stationId)?.seen);
const EMPTY = new Set<string>();
const sets = new WeakMap<
  object,
  { seen: ReadonlySet<string>; told: ReadonlySet<string> }
>();
/** Sets of a row, made once: the map asks each frame. */
function knownOf(db: MapDb | undefined, stationId: string) {
  const row = rowOf(db, stationId);
  if (!row) return { seen: EMPTY, told: EMPTY };
  let known = sets.get(row);
  if (!known)
    sets.set(
      row,
      (known = { seen: new Set(row.seen), told: new Set(row.told) }),
    );
  return known;
}
/** How each map was left, until the page closes. */
const places: StationMapPlaces = new Map();

/** The next door, stair or lift on the way to a room, for the marker of a quest: straight at a far
 * room it would point through walls and away from the lit line. The distance is that of the whole way.
 * With `lit`, along that way for as long as they are on it. */
export function stationNextStep(
  spot: StationSpot,
  room: string,
  lit?: StationGuide,
) {
  const here = lit && placeOf(spot)?.here,
    at = here
      ? lit.legs
          .map(({ room, deck }) => deck === here.deck && room)
          .lastIndexOf(here.room)
      : -1,
    way =
      lit && at >= 0
        ? { ...lit, legs: lit.legs.slice(at) }
        : stationWayTo(spot, room);
  const plan = planOf(spot.station);
  if (!way || !plan) return;
  for (const [i, leg] of way.legs.entries()) {
    const wing = plan.wings.find(({ id }) => id === leg.wing),
      end = leg.points.at(-1);
    if (!wing || !end) return;
    const link = leg.link;
    const direction = link && {
      kind: link.kind,
      deck: link.toDeck,
      inside:
        link.kind === "lift" &&
        !!liftRoom(
          plan,
          spot.deck,
          spot.foot ? [...spot.foot] : [spot.x, spot.y],
        ),
    };
    // The near door of an airlock, not the far one on the other side of it.
    if (leg.lock) {
      const [x, y] = wingToStation(wing, leg.lock);
      return { x, y, deck: leg.deck, distance: way.distance, direction };
    }
    // In the middle of a cabin: from the threshold its doors would not shut.
    const cabin =
        leg.link?.kind === "lift" &&
        plan.links.find(({ id }) => id === leg.link!.id)?.rect,
      [x, y] = wingToStation(
        wing,
        cabin ? [(cabin[0] + cabin[2]) / 2, (cabin[1] + cabin[3]) / 2] : end,
      );
    // In a doorway the next one counts already, not before: from there it lies behind the wall.
    if (
      i < way.legs.length - 1 &&
      !leg.link &&
      Math.hypot(x - spot.x, y - spot.y) < DOORWAY_M
    )
      continue;
    return { x, y, deck: leg.deck, distance: way.distance, direction };
  }
}
const DOORWAY_M = 1.2;

export function openStationMap(host: {
  db: () => MapDb | undefined;
  spot: () => StationSpot | undefined;
  /** Opened at this kiosk or computer: the server adds what it shows. */
  fixture?: string;
  take: (fixtureId: string) => Promise<unknown>;
  /** A station to look at from far away. */
  station?: string;
  /** The lit way, if there is one. */
  guiding: () => StationGuide | undefined;
  questPins?: () => readonly StationMapQuestPin[];
  ownShip?: () => StationMapState["ownShip"];
  states?: () => ReadonlyMap<string, StationMapRoomState> | undefined;
  /** `ship`: on through that room to the own ship. */
  guide: (room: string | undefined, ship?: boolean) => void;
  space?: () => void;
  close: () => void;
  reducedMotion: () => boolean;
}) {
  const options = {
    guide: host.guide,
    close: host.close,
    space: host.space,
    reducedMotion: host.reducedMotion,
    places,
    above,
  };
  if (host.station !== undefined) {
    const id = host.station,
      row = rowOf(host.db(), id),
      plan = row && planOf(row);
    if (!plan) return undefined;
    return {
      display: createStationMap(
        () => ({ plan, id, known: knownOf(host.db(), id) }),
        options,
      ),
      dispose() {},
    };
  }
  // The last good place, for the frame between leaving and closing.
  const first = host.spot();
  let last = first && placeOf(first);
  if (!first || !last) return undefined;
  const { stationId } = first.station,
    size = () => knownOf(host.db(), stationId).seen.size,
    before = size();
  const display = createStationMap(
    () => {
      const spot = host.spot();
      last = (spot && placeOf(spot)) || last;
      const way = host.guiding();
      return {
        ...last!,
        id: stationId,
        known: knownOf(host.db(), stationId),
        guiding: way?.to,
        guidingShip: !!way?.berth,
        questPins: host.questPins?.(),
        ownShip: host.ownShip?.(),
        states: host.states?.(),
      };
    },
    { ...options, whole: host.fixture !== undefined },
  );
  if (host.fixture !== undefined)
    void host.take(host.fixture).then(
      () => size() > before && display.note("Station map added"),
      // Too far by now, or the connection is gone: the map shows what they know.
      () => {},
    );
  return { display, dispose() {} };
}
