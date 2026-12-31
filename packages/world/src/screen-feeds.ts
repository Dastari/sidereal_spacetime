/**
 * Live pictures of security cameras on screens (#1761): who may watch what. Only
 * somebody who stands at a screen that works learns what its cameras see, only
 * for as long, and only the people in the room of the camera. The rules are on
 * the wiki: Design/Features/Proposed/Screens in the World.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  canChoose,
  SCREEN_HOLD_MS,
  SCREEN_REACH_M,
  screenCameras,
  slotCamera,
  stationScreens,
  type StationScreen,
} from "@sidereal/content/station-screens";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { stationAlertRooms } from "@sidereal/sim/station-escape";
import { stationAlarmReach } from "@sidereal/sim/station-alarm-rooms";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import {
  stationDeckId,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import {
  isScreenBroken,
  onScreensBroken,
  onScreensMended,
  SCREEN_BROKEN_NOTICE,
} from "./broken-screens";
import { isDead } from "./combat-damage";
import { bodyPresentation } from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";
import { visitOf, worksNow } from "./station-sight";
import { stationPower } from "./station-power";
import {
  stationPeople,
  stationPlaceOf,
  stationStructureOf,
} from "./station-visit";
import { watchFloors } from "./station-watch";
import { stationPersonRooms } from "./station-ways";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = ViewCtx<InferSchema<typeof world>>;
type WatchRow = NonNullable<
  ReturnType<Context["db"]["stationScreenWatch"]["characterId"]["find"]>
>;
type Person =
  ReturnType<typeof stationPeople> extends Generator<infer P> ? P : never;
interface Patrol {
  droneType: string;
  x: number;
  y: number;
  yaw: number;
}
interface Feed {
  room?: string;
  screenId: string;
  slot: number;
  cameraId: string;
  state: "live" | "no-signal";
}

/** Who watches what is worked out this often. */
export const SCREEN_BEAT_MS = 200;
const stepped = new Map<string, number>();
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const pickKey = (stationId: string, screenId: string, slot: number) =>
  `${stationId}/${screenId}/${slot}`;
const screenBroken = (
  db: Context["db"],
  stationId: string,
  screen: Pick<StationScreen, "id" | "deck" | "room">,
) =>
  isScreenBroken(
    db,
    stationId,
    stationDeckId(stationId, screen.deck),
    screen.room,
    screen.id,
  );

onScreensBroken((ctx, stationId, _deckId, brokenIds) => {
  if (!ctx.db.stationScreenWatch) return;
  let dropped = false;
  for (const row of [...ctx.db.stationScreenWatch.iter()]) {
    if (row.stationId !== stationId) continue;
    const feeds = JSON.parse(row.feedsJson) as Feed[];
    if (feeds.some((f) => isScreenIdBroken(brokenIds, f.screenId))) {
      ctx.db.stationScreenWatch.characterId.delete(row.characterId);
      dropped = true;
    }
  }
  if (dropped) stepped.delete(stationId);
});
onScreensMended((_ctx, stationId) => {
  stepped.delete(stationId);
});

/** The cameras a screen may show: all of them for security, those of public
 * rooms for everybody. */
const allowed = new WeakMap<
  CompiledStation,
  Map<string, ReadonlySet<string>>
>();
export function mayShow(station: CompiledStation, screen: StationScreen) {
  let list = allowed.get(station);
  if (!list) allowed.set(station, (list = new Map()));
  let ids = list.get(screen.access);
  if (!ids) {
    const { plan } = station,
      eyes = cameraEyes(station);
    ids = new Set(
      screenCameras(
        plan.id,
        plan.revision,
        screen,
        (room) => station.rooms.get(room)?.access === "public",
      )
        .map(({ id }) => id)
        .filter((id) => eyes.has(id)),
    );
    list.set(screen.access, ids);
  }
  return ids;
}
/**
 * The right to a screen is to stand before it: in its room, near enough. For a
 * security screen the door of that room is the guard, so whoever broke in sees
 * what the staff sees. Nobody watches through a window or a door from outside.
 */
const standsAt = (
  screen: StationScreen,
  person: {
    deck: number;
    x: number;
    y: number;
    visit: { linkId: string; hangarId?: string };
  },
  room: string | undefined,
  withinM = screen.seeM,
) =>
  !person.visit.linkId &&
  !person.visit.hangarId &&
  person.deck === screen.deck &&
  room === screen.room &&
  Math.hypot(person.x - screen.at[0], person.y - screen.at[1]) <= withinM;

/** Only public pictures yield to the station warning. Cache the reach of an
 * alarm across watchers and steps, until the alarm moves or ends. */
const alerts = new WeakMap<
  CompiledStation,
  { key: string; rooms: ReadonlySet<string> }
>();
function warningOn(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  screen: StationScreen,
) {
  if (screen.access !== "public") return false;
  const state = ctx.db.stationState?.stationId.find(stationId);
  if (state?.level === "evacuation") return true;
  const alarm = ctx.db.stationAlarm?.stationId.find(stationId);
  if (!alarm && state?.level !== "alert") return false;
  const key = JSON.stringify(
    alarm ? [alarm.deck, alarm.x, alarm.y] : state!.danger,
  );
  let alert = alerts.get(station);
  if (alert?.key !== key) {
    const rooms = alarm
      ? stationAlarmReach(station, alarm).rooms
      : stationAlertRooms(station.plan, new Set(state!.danger));
    alerts.set(station, (alert = { key, rooms }));
  }
  return alert.rooms.has(screen.room);
}

/** Whom cameras see at all. Everything that hides a person from others has to be
 * asked here. The hangar a ship has for itself is no room of the station. */
const canBeOnFeed = ({ visit }: { visit: { hangarId?: string } }) =>
  !visit.hangarId;
/** One of a camera's room, as the picture shows them. */
interface OnFeed {
  characterId: string;
  x: number;
  y: number;
  elevationM: number;
  sprinting: boolean;
  crouched: boolean;
}
const roomKey = (stationId: string, room: string) => `${stationId}/${room}`;

/** What somebody chose, or else what it shows by itself. */
function shownCamera(
  { db }: Context,
  stationId: string,
  screen: StationScreen,
  slot: number,
  now: number,
) {
  const part = screen.slots[slot]!,
    pick =
      canChoose(part) &&
      db.stationScreenPick.id.find(pickKey(stationId, screen.id, slot));
  return pick &&
    (!part.cycle || now < Number(pick.chosenMicros) / 1000 + SCREEN_HOLD_MS)
    ? pick.cameraId
    : slotCamera(part, now);
}

/** Part of the world step for each station with people on it. */
export function stepScreenFeeds(ctx: Context, stationId: string) {
  const watches = ctx.db.stationScreenWatch;
  if (!watches) return;
  const now = nowMs(ctx),
    last = stepped.get(stationId) ?? 0;
  if (now >= last && now < last + SCREEN_BEAT_MS) return;
  stepped.set(stationId, now);
  const station = stationStructureOf(ctx, stationId),
    screens = station ? stationScreens(station.plan.id) : [];
  if (!station || !screens.length) return;
  const people = [...stationPeople(ctx, stationId)],
    /** Worked out once for all who watch, and only while somebody does. */
    onFeeds = new Map<string, Person[]>();
  let power: ReturnType<typeof stationPower> | undefined,
    works: ReturnType<typeof worksNow> | undefined,
    roomsOf: (readonly [Person, string[]])[] | undefined;
  /** Who is in the room of a camera. */
  function inRoom(room: string) {
    roomsOf ??= people.filter(canBeOnFeed).map(
      (person) =>
        [
          person,
          stationPersonRooms(ctx, {
            ...placed(person),
            station: station!,
            stationId,
          }),
        ] as const,
    );
    let list = onFeeds.get(room);
    if (!list)
      onFeeds.set(
        room,
        (list = roomsOf
          .filter(([, at]) => at.includes(room))
          .map(([person]) => person)),
      );
    return list;
  }
  for (const person of people) {
    const { body } = person,
      room =
        body.connected && screens.some(({ deck }) => deck === person.deck)
          ? station.roomAt(person.deck, person.x, person.y)?.id
          : undefined,
      feeds: Feed[] = [],
      rooms = new Set<string>();
    if (room)
      for (const screen of screens) {
        if (!standsAt(screen, person, room) || isDead(ctx, body.id)) continue;
        if (screenBroken(ctx.db, stationId, screen)) continue;
        if (warningOn(ctx, stationId, station, screen)) continue;
        power ??= stationPower(ctx, stationId);
        if (power.room(screen.room).level === "emergency") continue;
        works ??= worksNow(ctx, stationId, now);
        for (const [slot, part] of screen.slots.entries()) {
          const cameraId = shownCamera(ctx, stationId, screen, slot, now),
            eye =
              mayShow(station, screen).has(cameraId) &&
              cameraEyes(station).get(cameraId);
          if (!eye) continue;
          const live = works(eye);
          if (live) rooms.add(eye.room);
          feeds.push({
            screenId: screen.id,
            slot,
            cameraId,
            room: live ? eye.room : undefined,
            state: live ? "live" : "no-signal",
          });
        }
      }
    const old = watches.characterId.find(body.id);
    if (!feeds.length) {
      if (old) watches.characterId.delete(body.id);
      continue;
    }
    const seen = new Set(
      [...rooms].flatMap((room) => inRoom(room).map((other) => other.body.id)),
    );
    seen.delete(body.id);
    const row: WatchRow = {
      characterId: body.id,
      owner: body.owner,
      stationId,
      feedsJson: JSON.stringify(feeds),
      rooms: [...rooms].sort(),
      people: [...seen].sort(),
    };
    if (!old) watches.insert(row);
    else if (!same(old, row)) watches.characterId.update(row);
  }
  keepRooms(ctx, stationId, station, onFeeds);
}
/** What the cameras see now, for everybody who watches. A room that nobody watches has
 * no row. */
function keepRooms(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  onFeeds: ReadonlyMap<string, readonly Person[]>,
) {
  const rows = ctx.db.stationScreenRoom,
    kept = new Set([...onFeeds.keys()].map((room) => roomKey(stationId, room)));
  for (const { id } of [...rows.by_station.filter(stationId)])
    if (!kept.has(id)) rows.id.delete(id);
  // Share one sample per watched room. Read each patrol on a watched deck once.
  const patrols = new Map<string, Patrol[]>(),
    decks = new Set(
      [...onFeeds.keys()].map((id) => station.rooms.get(id)!.deck),
    );
  for (const deck of decks)
    for (const arena of watchFloors(station, stationId, deck))
      // By id: the picture tells two drones apart by their place in this list.
      for (const { x, y, yaw, droneType, health } of [
        ...ctx.db.stationDrone.by_arena.filter(arena),
      ].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        if (health <= 0) continue;
        const room = station.roomAt(deck, x, y)?.id;
        if (!room || !onFeeds.has(room)) continue;
        const list = patrols.get(room) ?? [];
        list.push({ x, y, yaw, droneType });
        patrols.set(room, list);
      }
  for (const [room, people] of onFeeds) {
    const id = roomKey(stationId, room),
      old = rows.id.find(id),
      row = {
        id,
        stationId,
        dronesJson: JSON.stringify(patrols.get(room) ?? []),
        peopleJson: JSON.stringify(
          people
            .map(({ body, visit, x, y }): OnFeed => ({
              ...{ characterId: body.id, x, y, elevationM: visit.z },
              sprinting: !!body.sprinting,
              crouched: !!ctx.db.crewStance.characterId.find(body.id)?.crouched,
            }))
            .sort((a, b) => (a.characterId < b.characterId ? -1 : 1)),
        ),
      };
    if (!old) rows.insert(row);
    else if (
      old.peopleJson !== row.peopleJson ||
      old.dronesJson !== row.dronesJson
    )
      rows.id.update(row);
  }
}
/** Positions are read on use; here they are used. */
const placed = ({ deck, x, y, visit }: Person) => ({ deck, x, y, visit });
const same = (a: WatchRow, b: WatchRow) =>
  a.stationId === b.stationId &&
  a.feedsJson === b.feedsJson &&
  a.owner.isEqual(b.owner) &&
  a.rooms.join() === b.rooms.join() &&
  a.people.join() === b.people.join();
/** Finding who watches may wait for a beat, taking it away may not: whoever left the
 * screen, died or lost its light has no pictures from this moment on. */
export function checkScreenWatcher(ctx: Context, characterId: string) {
  const row = ctx.db.stationScreenWatch?.characterId.find(characterId);
  if (!row || stillWatches(ctx, row)) return;
  ctx.db.stationScreenWatch.characterId.delete(characterId);
  // Another screen may be in reach where they stand now.
  stepped.delete(row.stationId);
}
/** At the end of each world step, when everybody has walked. */
export function checkScreenWatchers(ctx: Context) {
  if (!ctx.db.stationScreenWatch) return;
  for (const { characterId } of [...ctx.db.stationScreenWatch.iter()])
    checkScreenWatcher(ctx, characterId);
}
function stillWatches(ctx: Context, row: WatchRow) {
  const place = stationPlaceOf(ctx, row.characterId);
  if (
    place?.stationId !== row.stationId ||
    !ctx.db.character.id.find(row.characterId)?.connected ||
    isDead(ctx, row.characterId)
  )
    return false;
  const power = stationPower(ctx, row.stationId),
    watched = new Set(
      (JSON.parse(row.feedsJson) as Feed[]).map(({ screenId }) => screenId),
    );
  return stationScreens(place.station.plan.id).every(
    (screen) =>
      !watched.has(screen.id) ||
      (standsAt(screen, place, place.room) &&
        !screenBroken(ctx.db, row.stationId, screen) &&
        !warningOn(ctx, row.stationId, place.station, screen) &&
        power.room(screen.room).level !== "emergency"),
  );
}
/** Just before a visit ends. */
export function leaveScreens(ctx: Context, characterId: string) {
  ctx.db.stationScreenWatch?.characterId.delete(characterId);
}

/** Puts another camera on a part of a screen, for everybody who looks at it. */
export function switchScreenCamera(
  ctx: Context,
  {
    screenId,
    slot,
    cameraId,
  }: { screenId: string; slot: number; cameraId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor?.connected && stationPlaceOf(ctx, actor.id);
  if (!place || isDead(ctx, actor.id))
    throw new SenderError("Not possible now");
  const { station, stationId } = place,
    screen = stationScreens(station.plan.id).find(({ id }) => id === screenId),
    part = screen?.slots[slot];
  if (!screen || !part || !canChoose(part))
    throw new SenderError("This screen cannot be switched");
  if (!standsAt(screen, place, place.room, SCREEN_REACH_M))
    throw new SenderError("Go to the screen first");
  if (screenBroken(ctx.db, stationId, screen))
    throw new SenderError(SCREEN_BROKEN_NOTICE);
  if (stationPower(ctx, stationId).room(screen.room).level === "emergency")
    throw new SenderError("The screen has no power");
  if (!mayShow(station, screen).has(cameraId))
    throw new SenderError("This screen does not show that camera");
  const picks = ctx.db.stationScreenPick,
    id = pickKey(stationId, screenId, slot),
    old = picks.id.find(id);
  if (!part.cycle && (old?.cameraId ?? part.camera) === cameraId) return;
  // The one it came with needs no row, when it stays with it.
  if (!part.cycle && cameraId === part.camera) picks.id.delete(id);
  else {
    const row = {
      ...{ id, stationId, screenId, slot, cameraId },
      chosenMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
    if (old) picks.id.update(row);
    else picks.insert(row);
  }
  // Seen in the next step, not a beat later.
  stepped.delete(stationId);
}

// ----------------------------------------------------------------------- views

/** What the caller watches now, where they are now. */
function watchOf(ctx: ReadContext) {
  const visit = visitOf(ctx),
    row =
      visit && ctx.db.stationScreenWatch.characterId.find(visit.characterId);
  return row?.stationId === visit?.stationId && row?.owner.isEqual(ctx.sender)
    ? row
    : undefined;
}
export function ownScreenFeeds(ctx: ReadContext) {
  const row = watchOf(ctx);
  if (!row) return [];
  return (JSON.parse(row.feedsJson) as Feed[]).map(({ room, ...feed }) => {
    const sample =
      room && feed.state === "live" && row.rooms.includes(room)
        ? ctx.db.stationScreenRoom.id.find(roomKey(row.stationId, room))
        : undefined;
    return {
      id: `${feed.screenId}/${feed.slot}`,
      ...feed,
      drones: JSON.parse(sample?.dronesJson ?? "[]") as Patrol[],
    };
  });
}
/** Where the people on the pictures stood when the camera last looked, five times a
 * second: always a place in a room the caller watches. */
export function visibleScreenPeople(ctx: ReadContext) {
  const row = watchOf(ctx),
    seen = new Map<string, OnFeed>();
  for (const room of row?.rooms ?? []) {
    const at = ctx.db.stationScreenRoom.id.find(roomKey(row!.stationId, room));
    for (const person of at ? (JSON.parse(at.peopleJson) as OnFeed[]) : [])
      if (person.characterId !== row!.characterId)
        seen.set(person.characterId, person);
  }
  return [...seen.values()];
}
/** How they look and what they hold, as anybody in that room sees it. */
export function visibleScreenLooks(ctx: ReadContext) {
  const row = watchOf(ctx);
  if (!row?.people.length) return [];
  const defs = itemDefinitions(ctx);
  // The row says who is there. Their own rows change with every step they walk.
  return row.people.map((id) => ({
    deckId: "",
    ...bodyPresentation(ctx, { id, shipId: row.stationId }, defs),
  }));
}
