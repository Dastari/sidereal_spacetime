/**
 * Station doors, stairs, lifts and scanner gates on the server (#490). The rules
 * are pure (`station-door`, `station-lift`, `station-checkpoint`, `station-ways`
 * in sim); this file reads and writes their rows. Every rule asks where a person
 * really stands. Tables may be missing in the small databases of older tests.
 */
import { CHECK_STEPS } from "./ship-parts-kept";
import { syncCrewReader } from "./crew-readers";
import { forgetCrewSpot, syncCrewSpot } from "./crew-spots";
import { sightStamp, stationSeenAt, type Whereabouts } from "./station-seen";
export { stationSeenAt };
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  readGroundPlacement,
  writeGroundPlacement,
} from "@sidereal/sim/ground-placement";
import {
  checkpointReasons,
  OPEN_CHECKPOINT,
  type StationGateState,
} from "@sidereal/sim/station-checkpoint";
import { pointToSegmentDistance2D } from "@sidereal/sim/ship-service-routes";
import { hatchBehind, hatchRoomId } from "@sidereal/sim/station-airlock";
import type { StationDoorState } from "@sidereal/sim/station-door";
import { berthDoorstep } from "@sidereal/sim/station-doorstep";
import {
  callStationLift,
  sendStationLift,
  type StationLiftState,
} from "@sidereal/sim/station-lift";
import {
  readStationDeckId,
  stationDeckElevation,
  stationDeckId,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import {
  STATION_SEND_SIGHT_M,
  visibleStationRooms,
} from "@sidereal/sim/station-visibility";
import {
  joinsDecks,
  liftOf,
  senseStationDoors,
  senseStationGates,
  stationShaftBlocked,
  DOOR_BUTTON_REACH_M,
  LIFT_CALL_REACH_M,
  stationLiftInReach,
  stationPlaceRooms,
  type StationLive,
  type StationPlace as WingPlace,
  type StationDoorway,
  type StationWalker,
} from "@sidereal/sim/station-ways";
import {
  settleStationWalk,
  stationWaysOf,
  stationWaysPassages,
  wingPlace,
} from "@sidereal/sim/station-ways-passages";
import { visitorsWalking } from "@sidereal/sim/station-visitors";
import {
  stationDoorOfRow,
  stationGateOfRow,
  stationLiftOfRow,
  type StationDoorRow,
} from "@sidereal/sim/station-ways-client";
import { stepStationWays } from "@sidereal/sim/station-ways-step";
import { areaRight, lockKey, validPass } from "./station-lock-rights";
import { stationDoorDrive } from "@sidereal/sim/station-sections";
import { activeCharacterFor } from "./active-character";
import { reachNow } from "./seat-reach";
import { changeSight, openForSight } from "./station-sight-changes";
import { stationPower, stationPowered } from "./station-power";
import {
  stationEvacuated,
  doorsHeldOpen,
  noteStationClosed,
} from "./station-state";
import { hangarOf } from "./station-hangars";
import { placeOnStation } from "./station-plan-host";
import {
  ALL_HANGARS,
  stationPeople,
  stationPlace,
  stationPlaceOf,
  stationStructureOf,
  type StationPlace,
  type StationReadContext,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = ViewContext["db"];
type WaysContext = StationReadContext & {
  db: Partial<
    Pick<Db, "stationDoorState" | "stationLiftState" | "stationGateState">
  >;
};
const keyOf = (stationId: string, id: string) => `${stationId}/${id}`;

const doorOf = (row: StationDoorRow & { clearedMicros: bigint }) => ({
  ...stationDoorOfRow(row),
  clearedAt: row.clearedMicros,
});

/** The rows of one station, each read at most once. */
export function stationLive(ctx: WaysContext, stationId: string): StationLive {
  const once = <T>(read: (id: string) => T | undefined) => {
    const known = new Map<string, T | undefined>();
    return (id: string) => {
      if (!known.has(id)) known.set(id, read(id));
      return known.get(id);
    };
  };
  const { db } = ctx;
  return {
    door: once((id) => {
      const row = db.stationDoorState?.id.find(keyOf(stationId, id));
      return row ? doorOf(row) : undefined;
    }),
    lift: once((id) => {
      const row = db.stationLiftState?.id.find(keyOf(stationId, id));
      return row ? stationLiftOfRow(row) : undefined;
    }),
    gate: once((id) => {
      const row = db.stationGateState?.id.find(keyOf(stationId, id));
      return row ? stationGateOfRow(row) : undefined;
    }),
  };
}
const nowOf = (ctx: object): bigint | undefined =>
  (ctx as { timestamp?: { microsSinceUnixEpoch: bigint } }).timestamp
    ?.microsSinceUnixEpoch;

/** What `stationPassages` answers. Views have no clock and ask only for `doors`. */
export function stationWaysNow(
  ctx: WaysContext,
  stationId: string,
  station: CompiledStation,
) {
  const open = [
    ...(ctx.db.stationDoorState?.by_station.filter(stationId) ?? []),
  ].map((row) => row.wayId);
  return stationWaysPassages(
    station,
    stationLive(ctx, stationId),
    open,
    nowOf(ctx),
  );
}
/** What `settleOnStation` answers. In a moving cabin the stored height waits for
 * the arrival: clients work it out from the lift's own row. */
export function settleOnWays(
  ctx: WaysContext,
  place: StationPlace,
  to: { x: number; y: number },
  live: StationLive = stationLive(ctx, place.stationId),
): { deck: number; z: number; linkId: string } {
  const next = settleStationWalk(
    place.station,
    live,
    { deck: place.deck, ...to },
    nowOf(ctx) ?? 0n,
    place.visit.linkId,
  );
  return next.linkId &&
    next.linkId === place.visit.linkId &&
    live.lift(next.linkId)?.phase === "moving"
    ? { ...next, z: place.visit.z }
    : next;
}

/** Where a person of a station is in the wing's own terms. */
const wingPlaceOf = (
  station: CompiledStation,
  at: { deck: number; x: number; y: number; visit: { linkId: string } },
): WingPlace | undefined => wingPlace(station, at, at.visit.linkId);

/** The shut doors near somebody that may open as they walk on. */
function doorsAhead(ctx: SightContext, place: StationPlace, reachM: number) {
  const { station, stationId, deck, x, y } = place,
    locked = ctx.lockedDoors,
    live = locked ? undefined : stationLive(ctx, stationId);
  return (station.decks.get(deck)?.openings ?? []).filter(
    ({ id, kind, a, b }) =>
      kind !== "berth" &&
      pointToSegmentDistance2D(x, y, ...a, ...b) <= reachM &&
      !(locked ? locked.has(id) : live!.door(id)?.locked),
  );
}
/** The row of this person, when it is for this place. */
function rememberedSight(
  ctx: WaysContext,
  at: Whereabouts,
  stamp: "stamp" | "seenStamp" = "stamp",
) {
  const row = ctx.db.stationSight?.characterId.find(at.visit.characterId);
  return row?.stationId === at.stationId &&
    row.deck === at.deck &&
    row[stamp] === sightStamp(at)
    ? row
    : undefined;
}
/** The answers from the exact position take the doors along when somebody has them. */
type SightContext = WaysContext & {
  sightDoors?: ReadonlySet<string>;
  lockedDoors?: ReadonlySet<string>;
};
const roomsJsonCache = new WeakMap<ReadonlySet<string>, string>();
function roomsJsonOf(rooms: ReadonlySet<string>) {
  let json = roomsJsonCache.get(rooms);
  if (json === undefined) {
    json = JSON.stringify([...rooms].sort());
    roomsJsonCache.set(rooms, json);
  }
  return json;
}
const doorsOf = (
  { db, sightDoors }: SightContext,
  { station, stationId }: Pick<StationPlace, "station" | "stationId">,
) => sightDoors ?? openForSight(db, stationId, station);

/** A doorway can have no room. Prefer `station_seen` so door or sight-line changes
 * in adjacent rooms do not wake room-scoped views; only a stair/lift or a missing
 * or stale row falls back to `station_sight` or the exact position. */
export function stationRoomInView(ctx: WaysContext, place: StationPlace) {
  const seen = stationSeenAt(ctx, place);
  if (seen) {
    if (seen.sharedRoom) return seen.sharedRoom;
    if (!joinsDecks(stationWaysOf(place.station), place.visit.linkId)) {
      if (seen.seenRoomsJson === "[]") return undefined;
      const rooms = JSON.parse(seen.seenRoomsJson) as string[];
      return rooms.length === 1 && place.station.rooms.has(rooms[0]!)
        ? rooms[0]
        : undefined;
    }
  }
  const row = rememberedSight(ctx, place);
  return row ? row.roomId : place.room;
}

/** One batch only, while the same doors, hatches and berths remain open. */
export type SightDoors = Map<string, ReadonlySet<string>>;

/** In the same transaction as the position. Never consult the previous answer
 * when computing the new one. */
export function syncStationSight(
  db: Partial<Context["db"]>,
  actor: Parameters<typeof stationPlace>[1],
  /** What `openForSight` says of this station, when many people ask. */
  known?: ReadonlySet<string> | SightDoors,
  /** A walk: the world step brings the position along for others (crew-spots.ts). */
  walking = false,
) {
  const table = db.stationSight;
  if (!table) return;
  const ctx = { db: db as Context["db"] };
  const place = stationPlace(ctx, actor);
  const old = table.characterId.find(actor.id);
  if (!place) {
    if (old) forgetSight(ctx.db, actor.id);
    return;
  }
  const { stationId, deck } = place;
  let sightDoors = known instanceof Map ? known.get(stationId) : known;
  if (!sightDoors) {
    sightDoors = openForSight(db, stationId, place.station);
    if (known instanceof Map) known.set(stationId, sightDoors);
  }
  const seen = { db: ctx.db, sightDoors },
    stamp = sightStamp(place),
    rooms = stationRoomsInView(seen, place),
    seenRooms = stationPersonRooms(seen, place);
  const next = {
    characterId: actor.id,
    stationId,
    deck,
    roomId: place.room,
    stamp,
    roomsJson: roomsJsonOf(rooms),
    seenStamp: stamp,
    seenRoomsJson: JSON.stringify(seenRooms),
  };
  if (!old) table.insert(next);
  else if (
    old.stationId !== stationId ||
    old.deck !== deck ||
    old.roomId !== next.roomId ||
    old.stamp !== next.stamp ||
    old.roomsJson !== next.roomsJson ||
    old.seenStamp !== next.seenStamp ||
    old.seenRoomsJson !== next.seenRoomsJson
  )
    table.characterId.update(next);
  if (!db.stationSeen) return;
  const { characterId, roomId, seenStamp, seenRoomsJson } = next;
  const sharedRoom =
    roomId &&
    !place.visit.linkId &&
    !place.visit.hangarId &&
    rooms.has(roomId) &&
    seenRooms.length === 1 &&
    seenRooms[0] === roomId
      ? roomId
      : "";
  const row = {
    characterId,
    stationId,
    deck,
    seenStamp,
    seenRoomsJson,
    sharedRoom,
  };
  const prev = db.stationSeen.characterId.find(characterId);
  if (!prev) db.stationSeen.insert(row);
  else if (
    prev.stationId !== stationId ||
    prev.deck !== deck ||
    prev.seenStamp !== seenStamp ||
    prev.seenRoomsJson !== seenRoomsJson ||
    prev.sharedRoom !== sharedRoom
  )
    db.stationSeen.characterId.update(row);
  const body =
    db.crewSpot &&
    ("owner" in actor &&
    "connected" in actor &&
    "sprinting" in actor &&
    "name" in actor
      ? (actor as NonNullable<
          ReturnType<Context["db"]["character"]["id"]["find"]>
        >)
      : db.character?.id.find(characterId));
  if (body) syncCrewSpot(db, body, place.visit, sharedRoom, seenRooms, walking);
  if (
    prev?.sharedRoom !== sharedRoom ||
    prev.stationId !== stationId ||
    old?.stamp !== stamp ||
    old.roomsJson !== next.roomsJson
  )
    syncCrewReader(
      ctx,
      characterId,
      stationId,
      sharedRoom,
      place.visit.linkId || place.visit.hangarId ? new Set() : rooms,
    );
}

/** `stationPersonRooms` for a view that shows other people: it reads their exact position only
 * when the remembered answer is missing or old, and so does not run at each step they walk. */
export function stationRoomsOfPerson(
  ctx: WaysContext,
  { station, stationId }: Pick<StationPlace, "station" | "stationId">,
  person: Pick<StationPlace, "deck" | "x" | "y"> & {
    visit: { characterId: string; linkId: string };
  },
): string[] {
  const { deck, visit } = person;
  const at = { station, stationId, deck, visit };
  const row = stationSeenAt(ctx, at) ?? rememberedSight(ctx, at, "seenStamp");
  if (row) return JSON.parse(row.seenRoomsJson) as string[];
  const { x, y } = person;
  return stationPersonRooms(ctx, { station, stationId, deck, x, y, visit });
}

/** Once a second: rows after an upgrade and after an edit by hand. In play it finds nothing to do.
 * When `tick` is passed and row counts match, spreads visitor checks evenly across `CHECK_STEPS` ticks to avoid 1 s spikes. */
export function checkStationSights(db: Context["db"], tick?: number) {
  const doors: SightDoors = new Map();
  const countMismatch =
    typeof db.stationSight.count === "function" &&
    typeof db.stationVisit.count === "function" &&
    db.stationSight.count() !== db.stationVisit.count();
  const slot =
    tick === undefined || countMismatch ? undefined : tick % CHECK_STEPS;
  let index = 0;
  for (const { characterId } of db.stationVisit.iter()) {
    if (slot !== undefined && index++ % CHECK_STEPS !== slot) continue;
    const actor = db.character.id.find(characterId);
    if (actor) syncStationSight(db, actor, doors);
  }
  if (slot !== undefined && slot !== 0) return;
  for (const { characterId } of [...db.stationSight.iter()])
    if (
      !db.stationVisit.characterId.find(characterId) ||
      !db.character.id.find(characterId)
    )
      forgetSight(db, characterId);
}
function forgetSight(db: Context["db"], characterId: string) {
  db.stationSight.characterId.delete(characterId);
  db.stationSeen?.characterId.delete(characterId);
  forgetCrewSpot(db, characterId);
  syncCrewReader({ db }, characterId, "", "", new Set());
}

/** Only ordinary station views share this range. The map and the outlook
 * through windows ask stationRoomsInView directly for their own distances. */
export function stationRoomsToSend(ctx: WaysContext, place: StationPlace) {
  const row = rememberedSight(ctx, place);
  return row
    ? new Set(JSON.parse(row.roomsJson) as string[])
    : stationRoomsInView(ctx, place);
}

/** Rooms a person can see: on a stair those of both decks, in a shut cabin none.
 * A little more than is drawn: also what a few steps would show. */
export function stationRoomsInView(
  ctx: SightContext,
  place: StationPlace,
  /** Shut doors this near count as open. */
  aheadM = 0,
  /** 0: exactly what is in sight. */
  stepsM = STATION_SEND_SIGHT_M,
): ReadonlySet<string> {
  const { station, stationId, x, y } = place;
  // Doors, and the hatches that are open.
  let doors = doorsOf(ctx, place);
  if (aheadM)
    doors = new Set([
      ...doors,
      ...doorsAhead(ctx, place, aheadM).map(({ id }) => id),
    ]);
  const ways = stationWaysOf(station),
    link = place.visit.linkId;
  const stair = ways.stairs.get(link);
  if (stair)
    return new Set(
      stair.link.stops.flatMap(({ deck }) => [
        ...visibleStationRooms(station, deck, x, y, doors, stepsM),
      ]),
    );
  if (ways.shafts.has(link)) {
    const at = wingPlaceOf(station, place);
    if (!at || !stationPlaceRooms(ways, stationLive(ctx, stationId), at).length)
      return new Set();
  }
  const hatch =
    !station.roomAt(place.deck, x, y) &&
    hatchBehind(station.plan, { deck: place.deck, x, y });
  if (hatch) {
    // Behind a shut inner door there is only the chamber. Through an open one they look in.
    const step = doors.has(hatch.id) && berthDoorstep(station, hatch.id);
    return new Set([
      hatchRoomId(hatch.id),
      ...(step
        ? visibleStationRooms(station, place.deck, ...step, doors, stepsM)
        : []),
    ]);
  }
  return visibleStationRooms(station, place.deck, x, y, doors, stepsM);
}
/** Rooms in which a person can be seen. A rider of a shut cabin is in none. */
export function stationPersonRooms(
  ctx: SightContext,
  place: Pick<StationPlace, "station" | "stationId" | "deck" | "x" | "y"> & {
    visit: { linkId: string };
  },
): string[] {
  const { station, stationId } = place;
  if (!joinsDecks(stationWaysOf(station), place.visit.linkId)) {
    const room = station.roomAt(place.deck, place.x, place.y);
    if (room) return [room.id];
    const hatch = hatchBehind(station.plan, place);
    if (!hatch) return [];
    return doorsOf(ctx, place).has(hatch.id)
      ? [hatchRoomId(hatch.id), hatch.room]
      : [hatchRoomId(hatch.id)];
  }
  const at = wingPlaceOf(station, place);
  return at
    ? stationPlaceRooms(stationWaysOf(station), stationLive(ctx, stationId), at)
    : [];
}

// -------------------------------------------------------------------- the step

function walkersOf(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  sweptFrom?: ReadonlyMap<string, readonly [number, number]>,
) {
  const walkers: StationWalker[] = [];
  // The doors open for everybody, also for who comes out of a ship's own hangar.
  for (const person of stationPeople(ctx, stationId, ALL_HANGARS)) {
    // Who has left the game opens no door, holds none and starts no lift (#2489).
    if (!person.body.connected) continue;
    const at = wingPlaceOf(station, person);
    if (!at) continue;
    const prev = sweptFrom?.get(person.body.id);
    const fromPlace =
      prev &&
      wingPlaceOf(station, {
        ...person,
        x: prev[0],
        y: prev[1],
      });
    walkers.push({
      ...at,
      id: person.body.id,
      access: (way) =>
        !!ctx.db.brokenLock?.id.find(lockKey(stationId, "door", way.id)) ||
        !!validPass(ctx, person.body.id, lockKey(stationId, "door", way.id)) ||
        areaRight(
          ctx,
          stationId,
          stationWaysOf(station).rooms.get(way.inner)!,
          person.body.id,
        ),
      staff: stationStaff(ctx.db, person.body.owner),
      hangar: (padId) => !!hangarOf(ctx, person.body.id, stationId, padId),
      from:
        fromPlace && fromPlace.wing === at.wing && fromPlace.deck === at.deck
          ? [fromPlace.x, fromPlace.y]
          : undefined,
    });
  }
  // Visitors walk by the clock (#879). A lock does not stop them: they would be drawn in the door.
  for (const { id, deck, x, y } of visitorsWalking(
    station,
    Number(ctx.timestamp.microsSinceUnixEpoch / 1000n),
  )) {
    const at = wingPlace(station, { deck, x, y });
    if (at) walkers.push({ ...at, id: `visitor:${id}`, staff: true });
  }
  return walkers;
}
/** The rules of a station's checkpoint. Nothing is forbidden on this one. */
const checkpointRules = (_station: CompiledStation) => OPEN_CHECKPOINT;

/** Between steps, a turn on an empty stretch of floor need not move all
 * the doors of the station. Use the real swept sensors, including the place
 * the walker just left. A link or a change of wing takes the full path. */
export function touchesStationWay(
  ctx: Context,
  actor: Parameters<typeof stationPlace>[1],
  from: readonly [number, number],
) {
  const place = stationPlace(ctx, actor);
  if (!place || place.visit.linkId) return true;
  const { station, deck } = place,
    ways = stationWaysOf(station),
    at = wingPlaceOf(station, place),
    prev = wingPlace(station, { deck, x: from[0], y: from[1] });
  if (!at || !prev || at.wing !== prev.wing || at.deck !== prev.deck)
    return true;
  const person = { id: actor.id, staff: false },
    people: StationWalker[] = [
      { ...prev, ...person },
      { ...at, ...person, from: [prev.x, prev.y] },
    ];
  // Only presence matters here. The full step checks access and power.
  if (
    senseStationDoors(ways, people).size ||
    senseStationGates(ways, people, () => true).size
  )
    return true;
  for (const shaft of ways.shafts.values())
    if (stationShaftBlocked(shaft, at.deck, people)) return true;
  return false;
}

/** Doors, lifts and gates of one station look at the people on it. Runs once each
 * world step while anybody is there, at once when somebody presses a button, and
 * along the swept line when a walker moves between late steps (#639). */
export function stepStationWaysFor(
  ctx: Context,
  stationId: string,
  pressed?: ReadonlySet<string>,
  sweptFrom?: ReadonlyMap<string, readonly [number, number]>,
) {
  const station = stationStructureOf(ctx, stationId);
  if (!station) return;
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    ways = stationWaysOf(station);
  const fights = new Set<string>();
  for (const fight of [
    ...(db.stationRoomFight?.by_station.filter(stationId) ?? []),
  ])
    if (fight.untilMicros > now) fights.add(fight.roomId);
    else db.stationRoomFight.id.delete(fight.id);
  const rules = checkpointRules(station),
    power = stationPower(ctx, stationId);
  const held = new Set(doorsHeldOpen(ctx, stationId, station));
  // Only a person leaving can release a staff door during a drill.
  if (stationEvacuated(ctx, stationId))
    for (const person of stationPeople(ctx, stationId)) {
      const inside = station.roomAt(person.deck, person.x, person.y);
      if (!inside?.area || !person.body.connected) continue;
      const at = wingPlaceOf(station, person);
      if (!at) continue;
      for (const way of ways.doorways.values())
        if (
          way.inner === inside.id &&
          !way.pair &&
          !way.pad &&
          !ways.rooms.get(way.door.a)?.secret &&
          !ways.rooms.get(way.door.b)?.secret &&
          Math.hypot(at.x - way.door.at[0], at.y - way.door.at[1]) <=
            DOOR_BUTTON_REACH_M + way.door.width / 2
        )
          held.add(way.id);
    }
  for (const circuit of db.lockCircuit?.by_station.filter(stationId) ?? [])
    if (circuit.kind === "release" && circuit.until > now)
      held.add(circuit.localId);
  const changes = stepStationWays(
    ways,
    stationLive(ctx, stationId),
    {
      people: walkersOf(ctx, stationId, station, sweptFrom),
      doors: [...(db.stationDoorState?.by_station.filter(stationId) ?? [])].map(
        (row) => row.wayId,
      ),
      lifts: [...(db.stationLiftState?.by_station.filter(stationId) ?? [])].map(
        (row) => row.liftId,
      ),
      gates: [...(db.stationGateState?.by_station.filter(stationId) ?? [])].map(
        (row) => row.gateId,
      ),
      mayPass: (person) =>
        !rules.length ||
        !checkpointReasons(rules, {
          weaponDrawn: !!db.combatAim?.characterId.find(person.id)?.active,
          wanted: false,
          permits: [],
        }).length,
      pressed,
      held,
      fights,
      power: {
        door: (id) => stationDoorDrive(power.door(id), now),
        lift: (id) => stationPowered(ctx, stationId, { kind: "lift", id }),
      },
    },
    now,
  );
  if (changes.doors.size || changes.lifts.size || changes.arrivals.length)
    changeSight(
      db,
      stationId,
      () => {
        for (const [wayId, state] of changes.doors)
          if (state) saveDoor(ctx, stationId, wayId, state);
          else db.stationDoorState.id.delete(keyOf(stationId, wayId));
        for (const [liftId, state] of changes.lifts)
          saveLift(ctx, stationId, liftId, state);
        // The riders are on the other deck when their rows are renewed.
        for (const { lift, deck } of changes.arrivals)
          arrive(ctx, stationId, station, lift, deck);
      },
      new Set([
        ...changes.lifts.keys(),
        ...changes.arrivals.map(({ lift }) => lift),
      ]),
    );
  clearShutWays(ctx, stationId, station, changes);
  for (const [gateId, state] of changes.gates)
    if (state) saveGate(ctx, stationId, gateId, state);
    else db.stationGateState.id.delete(keyOf(stationId, gateId));
}
/** Whoever left the game in a door that shuts now, of a room or of a lift, stands a step beside it. */
function clearShutWays(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  changes: ReturnType<typeof stepStationWays>,
) {
  const ways = stationWaysOf(station),
    shut = [...changes.doors].flatMap(([id, state]) =>
      state?.open ? [] : [ways.doorways.get(id)],
    ),
    lifts = [...changes.lifts].flatMap(([id, { phase, from, to }]) =>
      phase === "closing" || phase === "moving"
        ? [from, to].map((deck) => ({ shaft: ways.shafts.get(id)!, deck }))
        : [],
    );
  if (!shut.length && !lifts.length) return;
  for (const person of [...stationPeople(ctx, stationId, ALL_HANGARS)]) {
    const at =
      !person.body.connected &&
      !person.visit.linkId &&
      wingPlaceOf(station, person);
    if (!at) continue;
    const felt = senseStationDoors(ways, [
        { ...at, id: person.body.id, staff: false },
      ]),
      door =
        shut.find((way) => way && felt.get(way.id)?.blocked) ??
        lifts
          .find(({ shaft, deck }) => stationShaftBlocked(shaft, deck, [at]))
          ?.shaft.doors.get(at.deck);
    if (!door) continue;
    const { wing: wingId } = at,
      wing = station.plan.wings.find(({ id }) => id === wingId)!,
      across = door.a[0] === door.b[0] ? 0 : 1,
      here = [at.x, at.y] as [number, number],
      side = here[across] < door.a[across] ? -1 : 1;
    stand: for (const way of [side, -side])
      for (const away of [0.95, 1.2, 1.5]) {
        const to: [number, number] = [...here];
        to[across] = door.a[across] + way * away;
        const [x, y] = wingToStation(wing, to);
        if (
          placeOnStation(ctx, person.body.id, stationId, {
            ...{ deck: person.deck, x, y, exact: true },
            hangarId: person.visit.hangarId,
          })
        )
          break stand;
      }
  }
}
function saveDoor(
  ctx: Context,
  stationId: string,
  wayId: string,
  state: StationDoorState,
) {
  const table = ctx.db.stationDoorState,
    id = keyOf(stationId, wayId);
  const row = {
    id,
    stationId,
    wayId,
    open: state.open,
    fromOpen: state.from,
    sinceMicros: state.since,
    clearedMicros: state.clearedAt,
    locked: state.locked,
    refused: state.refused,
  };
  if (table.id.find(id)) table.id.update(row);
  else table.insert(row);
}
function saveLift(
  ctx: Context,
  stationId: string,
  liftId: string,
  state: StationLiftState,
) {
  const table = ctx.db.stationLiftState,
    id = keyOf(stationId, liftId);
  const row = {
    id,
    stationId,
    liftId,
    phase: state.phase,
    sinceMicros: state.since,
    fromDeck: state.from,
    toDeck: state.to,
    goingUp: state.up,
    calls: state.calls,
  };
  if (table.id.find(id)) table.id.update(row);
  else table.insert(row);
}
/** A button moves a lift outside the step. */
const moveLift = (
  ctx: Context,
  stationId: string,
  liftId: string,
  state: StationLiftState,
) =>
  changeSight(
    ctx.db,
    stationId,
    () => saveLift(ctx, stationId, liftId, state),
    new Set([liftId]),
  );
function saveGate(
  ctx: Context,
  stationId: string,
  gateId: string,
  state: StationGateState,
) {
  const table = ctx.db.stationGateState,
    id = keyOf(stationId, gateId);
  const row = {
    id,
    stationId,
    gateId,
    closed: state.closed,
    shows: state.shows,
    sinceMicros: state.since,
  };
  if (table.id.find(id)) table.id.update(row);
  else table.insert(row);
}
/** The cabin has arrived: everybody and everything in it is on this deck now. */
function arrive(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  liftId: string,
  deck: number,
) {
  const { db } = ctx,
    shaft = stationWaysOf(station).shafts.get(liftId)!,
    z = stationDeckElevation(station.plan, deck);
  for (const visit of [...db.stationVisit.by_station.filter(stationId)])
    if (visit.linkId === liftId && (visit.deck !== deck || visit.z !== z))
      db.stationVisit.characterId.update({
        ...visit,
        deck,
        z,
        revision: visit.revision + 1n,
      });
  // Loose things on the cabin floor. They are few: only what lies on this station.
  if (!db.inventoryContainer?.by_ship || !db.storageBinding?.containerId)
    return;
  const [x0, y0, x1, y1] = shaft.link.rect;
  for (const container of [
    ...db.inventoryContainer.by_ship.filter(stationId),
  ]) {
    if (container.parentItemId || container.carried) continue;
    const binding = db.storageBinding.containerId.find(container.id),
      placement = binding && readGroundPlacement(binding.placementId);
    if (!binding || placement?.version !== 2) continue;
    const from = readStationDeckId(placement.deckId)?.deck;
    if (from === undefined || from === deck) continue;
    const at = wingPlace(
      station,
      { deck: from, x: container.localX, y: container.localY },
      liftId,
    );
    if (
      !at ||
      at.wing !== shaft.link.wing ||
      !shaft.spec.decks.includes(from) ||
      at.x < x0 ||
      at.x > x1 ||
      at.y < y0 ||
      at.y > y1
    )
      continue;
    db.storageBinding.id.update({
      ...binding,
      placementId: writeGroundPlacement({
        ...placement,
        deckId: stationDeckId(stationId, deck),
        elevationM: z,
      }),
    });
  }
}

// ------------------------------------------------------------------- requests

function standing(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor?.connected ? stationPlaceOf(ctx, actor.id) : undefined;
  if (!actor || !place) throw new SenderError("You are not on a station");
  const at = wingPlaceOf(place.station, place);
  if (!at) throw new SenderError("You are not on a station");
  return { actor, place, at, ways: stationWaysOf(place.station) };
}
/** Press the call button of this deck, or a deck on the panel in the cabin. */
export function callLift(
  ctx: Context,
  { liftId, deck }: { liftId: string; deck: number },
) {
  const { actor, place, at, ways } = standing(ctx);
  const shaft = ways.shafts.get(liftId),
    reachM = reachNow(ctx, actor.id, "lift", LIFT_CALL_REACH_M),
    reach =
      shaft && reachM !== undefined && stationLiftInReach(shaft, at, reachM);
  if (!shaft || !reach) throw new SenderError("Go to the lift first");
  if (reach === "landing" && deck !== place.deck)
    throw new SenderError("Choose a deck in the lift");
  if (!shaft.spec.decks.includes(deck))
    throw new SenderError("The lift does not stop there");
  if (stationPower(ctx, place.stationId).link(liftId).level !== "mains")
    throw new SenderError("No power. Use the stairs");
  const state = liftOf(shaft, stationLive(ctx, place.stationId));
  const next = callStationLift(
    shaft.spec,
    state,
    deck,
    reach === "cabin",
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (next !== state) moveLift(ctx, place.stationId, liftId, next);
}
/** For shops, stores and cargo: fetch what lies in a hoist or goods lift on one deck
 * and bring it to another. Whatever is put down in it travels like loose things in a
 * lift. The caller has checked who asks. False when no such lift goes there. */
export function sendGoods(
  ctx: Context,
  stationId: string,
  liftId: string,
  fromDeck: number,
  toDeck: number,
): boolean {
  const station = stationStructureOf(ctx, stationId),
    shaft = station && stationWaysOf(station).shafts.get(liftId);
  if (!shaft || shaft.link.kind === "lift") return false;
  const state = liftOf(shaft, stationLive(ctx, stationId));
  const next = sendStationLift(
    shaft.spec,
    state,
    fromDeck,
    toDeck,
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (!next) return false;
  if (next !== state) moveLift(ctx, stationId, liftId, next);
  return true;
}
/** Current live or resting state of a station lift shaft (#588). */
export function stationLiftStateOf(
  ctx: WaysContext,
  stationId: string,
  liftId: string,
): StationLiftState | undefined {
  const station = stationStructureOf(ctx, stationId),
    shaft = station && stationWaysOf(station).shafts.get(liftId);
  return shaft ? liftOf(shaft, stationLive(ctx, stationId)) : undefined;
}
/** Open a goods lift standing at `deck` so a crate can visibly enter its cabin (#588). */
export function openGoodsLift(
  ctx: Context,
  stationId: string,
  liftId: string,
  deck: number,
): boolean {
  const station = stationStructureOf(ctx, stationId),
    shaft = station && stationWaysOf(station).shafts.get(liftId);
  if (!shaft || shaft.link.kind === "lift") return false;
  const state = liftOf(shaft, stationLive(ctx, stationId));
  if (state.phase === "moving" || state.to !== deck) return false;
  const next = callStationLift(
    shaft.spec,
    state,
    deck,
    false,
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (next !== state) moveLift(ctx, stationId, liftId, next);
  return true;
}
/** The door and how far the person stands from it, whatever side they are on. */
function doorInReach(
  ctx: Context,
  doorId: string,
  reachOf: (actorId: string) => number | undefined,
) {
  const here = standing(ctx),
    reachM = reachOf(here.actor.id) ?? -1,
    way = here.ways.doorways.get(doorId);
  const { at } = here;
  if (way && way.door.wing === at.wing && way.door.deck === at.deck) {
    const along = way.axis === 0 ? at.x : at.y,
      across = way.axis === 0 ? at.y : at.x,
      from = way.a[way.axis],
      to = way.b[way.axis];
    const off = Math.hypot(
      Math.max(from - along, 0, along - to),
      across - way.a[way.axis === 0 ? 1 : 0],
    );
    if (off <= reachM) return { ...here, way };
  }
  throw new SenderError("Go to the door first");
}
/** The button beside a blast door, or the crank of any door without power. */
export function pressDoor(ctx: Context, { doorId }: { doorId: string }) {
  const { actor, place, at, way } = doorInReach(ctx, doorId, (actorId) =>
    reachNow(ctx, actorId, "door", DOOR_BUTTON_REACH_M),
  );
  const drive = stationDoorDrive(
    stationPower(ctx, place.stationId).door(doorId),
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (way.timing.mode !== "button" && drive !== "crank")
    throw new SenderError("This door opens by itself");
  const inner = stationWaysOf(place.station).rooms.get(way.inner)!.rect;
  const leaving =
    at.x >= inner[0] &&
    at.x <= inner[2] &&
    at.y >= inner[1] &&
    at.y <= inner[3];
  const state = stationLive(ctx, place.stationId).door(doorId);
  if (
    !leaving &&
    !stationStaff(ctx.db, actor.owner) &&
    !ctx.db.brokenLock?.id.find(lockKey(place.stationId, "door", way.id)) &&
    !validPass(ctx, actor.id, lockKey(place.stationId, "door", way.id)) &&
    !areaRight(
      ctx,
      place.stationId,
      stationWaysOf(place.station).rooms.get(way.inner)!,
      actor.id,
    ) &&
    (way.staffOnly || state?.locked)
  )
    throw new SenderError(state?.locked ? "Locked" : "Staff only");
  stepStationWaysFor(ctx, place.stationId, new Set([doorId]));
}
/** Staff shut a door for visitors, or give it free. Nobody is ever locked in. */
export function lockDoor(
  ctx: Context,
  { doorId, locked }: { doorId: string; locked: boolean },
) {
  const { actor, place, way } = doorInReach(ctx, doorId, () => 4);
  if (!stationStaff(ctx.db, actor.owner)) throw new SenderError("Staff only");
  ctx.db.lockCircuit?.id.delete(lockKey(place.stationId, "release", way.id));
  ctx.db.lockCircuit?.id.delete(lockKey(place.stationId, "seal", way.id));
  secureDoor(ctx, place.stationId, way, locked);
}
export function secureDoor(
  ctx: Context,
  stationId: string,
  way: StationDoorway,
  locked: boolean,
) {
  const doorId = way.id;
  const live = stationLive(ctx, stationId);
  for (const id of way.pair ? [doorId, way.pair] : [doorId]) {
    const state = live.door(id);
    if (!!state?.locked === locked) continue;
    saveDoor(ctx, stationId, id, {
      open: false,
      from: 0,
      since: ctx.timestamp.microsSinceUnixEpoch,
      clearedAt: 0n,
      refused: false,
      ...state,
      locked,
    });
  }
  noteStationClosed(ctx, stationId);
}
/** Staff close a scanner gate, or open it again. */
export function closeGate(
  ctx: Context,
  { gateId, closed }: { gateId: string; closed: boolean },
) {
  const { actor, place, at, ways } = standing(ctx),
    gate = ways.gates.get(gateId);
  if (
    !gate ||
    gate.wing !== at.wing ||
    gate.deck !== at.deck ||
    Math.hypot(at.x - gate.a[0], at.y - gate.a[1]) > 4
  )
    throw new SenderError("Go to the gate first");
  if (!stationStaff(ctx.db, actor.owner)) throw new SenderError("Staff only");
  const state = stationLive(ctx, place.stationId).gate(gateId);
  if (!!state?.closed === closed) return;
  if (!closed && state?.shows === "ready")
    ctx.db.stationGateState.id.delete(keyOf(place.stationId, gateId));
  else
    saveGate(ctx, place.stationId, gateId, {
      shows: "ready",
      since: ctx.timestamp.microsSinceUnixEpoch,
      ...state,
      closed,
    });
}

/** How long after the last shot a room still counts as a fight. */
export const STATION_FIGHT_MICROS = 15_000_000n;
/** Somebody fired or was hit here: blast doors of this room shut and stay shut. */
export function noteStationFight(ctx: Context, characterId: string) {
  const place = stationPlaceOf(ctx, characterId);
  if (!place?.room) return;
  const table = ctx.db.stationRoomFight,
    id = keyOf(place.stationId, place.room),
    old = table.id.find(id),
    untilMicros = ctx.timestamp.microsSinceUnixEpoch + STATION_FIGHT_MICROS;
  // Automatic fire: a row each shot would tell nothing new.
  if (old && untilMicros - old.untilMicros < 1_000_000n) return;
  const row = {
    id,
    stationId: place.stationId,
    roomId: place.room,
    untilMicros,
  };
  if (old) table.id.update(row);
  else table.insert(row);
}

// --------------------------------------------------------------------- views

function viewer(ctx: ViewContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlaceOf(ctx, actor.id);
  return (
    place && {
      place,
      ways: stationWaysOf(place.station),
      rooms: stationRoomsToSend(ctx, place),
    }
  );
}
/** Each by its own key: a view that looks through all rows of a station runs for every door in it. */
const rowsById = <T>(
  table: { id: { find(id: string): T | null | undefined } },
  stationId: string,
  ids: readonly string[],
): T[] =>
  ids.flatMap((id) => {
    const row = table.id.find(keyOf(stationId, id));
    return row ? [row] : [];
  });
export function visibleStationDoors(ctx: ViewContext) {
  const me = viewer(ctx);
  if (!me) return [];
  return rowsById(
    ctx.db.stationDoorState,
    me.place.stationId,
    [...me.ways.doorways].flatMap(([id, { door }]) =>
      me.rooms.has(door.a) || me.rooms.has(door.b) ? [id] : [],
    ),
  ).map(({ clearedMicros: _, ...row }) => row);
}
/** Lifts with a landing in view, and always the one the person is in. */
export function visibleStationLifts(ctx: ViewContext) {
  const me = viewer(ctx);
  if (!me) return [];
  return rowsById(
    ctx.db.stationLiftState,
    me.place.stationId,
    [...me.ways.shafts].flatMap(([id, { link }]) =>
      id === me.place.visit.linkId ||
      link.stops.some(({ room }) => me.rooms.has(room))
        ? [id]
        : [],
    ),
  );
}
export function visibleStationGates(ctx: ViewContext) {
  const me = viewer(ctx);
  if (!me) return [];
  return rowsById(
    ctx.db.stationGateState,
    me.place.stationId,
    me.place.station.plan.fixtures.flatMap(({ id, room }) =>
      me.ways.gates.has(id) && me.rooms.has(room) ? [id] : [],
    ),
  );
}
