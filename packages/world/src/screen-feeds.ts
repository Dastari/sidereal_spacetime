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
import { cameraEyes } from "@sidereal/sim/station-cameras";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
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
import { stationPersonRooms } from "./station-ways";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = ViewCtx<InferSchema<typeof world>>;
type WatchRow = NonNullable<
  ReturnType<Context["db"]["stationScreenWatch"]["characterId"]["find"]>
>;
type Person =
  ReturnType<typeof stationPeople> extends Generator<infer P> ? P : never;
interface Feed {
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

/** Whom a camera shows to somebody who watches its picture. Everything that hides
 * a person from others has to be asked here. */
export const mayBeOnFeed = (
  viewerId: string,
  person: { body: { id: string }; visit: { hangarId?: string } },
  personRooms: readonly string[],
  watched: ReadonlySet<string>,
) =>
  person.body.id !== viewerId &&
  // The hangar a ship has for itself is no room of the station.
  !person.visit.hangarId &&
  personRooms.some((room) => watched.has(room));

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
    /** Asked once for each person, and only while somebody watches. */
    roomsOf = new Map<Person, string[]>();
  let power: ReturnType<typeof stationPower> | undefined,
    works: ReturnType<typeof worksNow> | undefined;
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
            state: live ? "live" : "no-signal",
          });
        }
      }
    const old = watches.characterId.find(body.id);
    if (!feeds.length) {
      if (old) watches.characterId.delete(body.id);
      continue;
    }
    const seen = rooms.size
      ? people
          .filter((other) => {
            let at = roomsOf.get(other);
            if (!at)
              roomsOf.set(
                other,
                (at = stationPersonRooms(ctx, {
                  ...placed(other),
                  station,
                  stationId,
                })),
              );
            return mayBeOnFeed(body.id, other, at, rooms);
          })
          .map((other) => other.body.id)
          .sort()
      : [];
    const row: WatchRow = {
      characterId: body.id,
      owner: body.owner,
      stationId,
      feedsJson: JSON.stringify(feeds),
      rooms: [...rooms].sort(),
      people: seen,
    };
    if (!old) watches.insert(row);
    else if (!same(old, row)) watches.characterId.update(row);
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
  return row
    ? (JSON.parse(row.feedsJson) as Feed[]).map((feed) => ({
        id: `${feed.screenId}/${feed.slot}`,
        ...feed,
      }))
    : [];
}
/** Where the people on the pictures stand. The room is asked again: between two
 * beats somebody may have left it. */
export function visibleScreenPeople(ctx: ReadContext) {
  const row = watchOf(ctx),
    station = row?.people.length && stationStructureOf(ctx, row.stationId);
  if (!row || !station) return [];
  const rooms = new Set(row.rooms);
  return row.people.flatMap((id) => {
    const body = ctx.db.character.id.find(id),
      visit = ctx.db.stationVisit.characterId.find(id);
    if (
      !body ||
      body.shipId !== row.stationId ||
      visit?.stationId !== row.stationId
    )
      return [];
    const { localX: x, localY: y, sprinting } = body,
      { deck, z: elevationM } = visit,
      at = { station, stationId: row.stationId, deck, x, y, visit };
    return mayBeOnFeed(
      row.characterId,
      { body, visit },
      stationPersonRooms(ctx, at),
      rooms,
    )
      ? [
          {
            ...{ characterId: id, x, y, elevationM, sprinting },
            crouched: !!ctx.db.crewStance.characterId.find(id)?.crouched,
          },
        ]
      : [];
  });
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
