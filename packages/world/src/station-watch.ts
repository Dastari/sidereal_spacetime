/**
 * The Common Watch on stations (server side of `@sidereal/sim/station-watch`):
 * who attacked somebody, who is warned, who sees the patrol, and the patrol's
 * own step. Its drones are `station_drone` rows on a floor of their own; shots
 * at them and what players see of them go through drones.ts.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  stationBeats,
  WEAPON_ROOMS,
  type WatchBeat,
} from "@sidereal/content/station-watch";
import {
  DRONE_STEP_MS,
  DRONE_WRECK_MS,
  newDrone,
  type DroneType,
} from "@sidereal/sim/drones";
import {
  compileBeat,
  NO_CASE,
  stepPatrol,
  WATCH_DEFENCE_MS,
  WATCH_RETURN_MS,
  watchCalms,
  watchHarm,
  watchWarns,
  type WatchCase,
  type WatchStage,
} from "@sidereal/sim/station-watch";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { stationPosts } from "@sidereal/sim/station-posts";
import { postNow } from "@sidereal/sim/station-visitors";
import { bearing, inArena } from "@sidereal/sim/station-arena";
import {
  stationToWing,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import {
  inView,
  knowsWhere,
  MEMORY,
  noticeLevel,
  noticeStage,
  type Watcher,
} from "@sidereal/sim/watch-sight";
import { isDead } from "./combat-damage";
import {
  arenaAround,
  changed,
  fieldsOf,
  stateOf,
  writeStep,
  type Arena,
  type DroneRow,
} from "./drones";
import {
  bodyInSight,
  conductOf,
  deckBeam,
  droneWatcher,
  eyeLine,
  followWithCameras,
  groupLooks,
  hitCamera,
  isDark,
  repairCameras,
  SECURITY,
  SIGHT_BEAT_MS,
  startleGroup,
  workingCameras,
} from "./station-sight";
import { checkAreas } from "./station-trespass";
import { readsSecretly } from "./rules/knowledge";
import { raiseAlarm } from "./station-alarm";
import {
  bangAt,
  bangsOn,
  forgetBangs,
  heardAt,
  hears,
} from "./station-hearing";
import {
  stationPeople,
  stationPlaceOf,
  stationSight,
  stationStructureOf,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type PersonRow = NonNullable<
  ReturnType<Context["db"]["watchPerson"]["characterId"]["find"]>
>;
interface Floor extends Arena {
  beat: WatchBeat;
}

const MARK = "/watch:";
/** The noise of a camera that breaks. */
const CAMERA_CARRIES_M = 12;
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
/** Who sees the patrol is looked up this often. The time of the last look is not
 * a row, so that a hall nobody looks at costs no writes. If it is lost, the next
 * step looks again. */
const LOOK_MS = 300;
const looked = new Map<string, number>();

const floors = new WeakMap<CompiledStation, Floor[]>();
function floorsOf(station: CompiledStation) {
  let list = floors.get(station);
  if (!list) {
    list = stationBeats(station.plan)
      // A plan may have changed since the beat was written.
      .filter((b) =>
        b.rooms.every((id) => station.rooms.get(id)?.deck === b.deck),
      )
      .map((beat) => ({
        beat,
        model: compileBeat(station, beat),
        wing: station.plan.wings.find(({ id }) => id === beat.wing)!,
      }));
    floors.set(station, list);
  }
  return list;
}
const keyOf = (stationId: string, beat: WatchBeat) =>
  stationId + MARK + beat.id;
export const isWatch = (arenaId: string) => arenaId.includes(MARK);
export const watchFloor = (station: CompiledStation, arenaId: string) =>
  floorsOf(station).find((f) => arenaId.endsWith(MARK + f.beat.id));
export const watchFloors = (
  station: CompiledStation,
  stationId: string,
  deck: number,
) =>
  floorsOf(station)
    .filter((f) => f.beat.deck === deck)
    .map((f) => keyOf(stationId, f.beat));

// ------------------------------------------------------------------- incidents

const caseOf = (row: PersonRow): WatchCase => ({
  stage: row.stage as WatchStage,
  sinceMs: row.sinceMs,
  harmMs: row.harmMs,
});
/** Every drone watcher needs the same lamp signal. Rebuild it once per
 * station when a case opens or closes, including a departure mid-warning. */
function alarmAt(db: ReadContext["db"], stationId: string) {
  for (const person of db.watchPerson.by_station.filter(stationId))
    if (person.stage) return true;
  return false;
}
function refreshSignal(ctx: Context, stationId: string) {
  const table = ctx.db.watchSignalState;
  if (!table || !ctx.db.crewPassSwitch?.id.find(0)) return;
  const old = table.stationId.find(stationId),
    alarm = alarmAt(ctx.db, stationId);
  if (!old) table.insert({ stationId, alarm });
  else if (old.alarm !== alarm) table.stationId.update({ stationId, alarm });
}
function savePerson(
  ctx: Context,
  characterId: string,
  stationId: string,
  patch: Partial<PersonRow>,
) {
  const old = ctx.db.watchPerson.characterId.find(characterId),
    body = ctx.db.character.id.find(characterId);
  if (!body) return;
  const base: PersonRow =
    old?.stationId === stationId
      ? old
      : {
          characterId,
          owner: body.owner,
          stationId,
          sees: "",
          ...NO_CASE,
          hurtBy: "",
          hurtMs: 0,
        };
  const row = { ...base, owner: body.owner, ...patch };
  if (!old) ctx.db.watchPerson.insert(row);
  else if (
    old.stationId !== stationId ||
    !old.owner.isEqual(body.owner) ||
    changed(old, { ...row, owner: old.owner })
  )
    ctx.db.watchPerson.characterId.update(row);
  if (old?.stage && old.stationId !== stationId)
    refreshSignal(ctx, old.stationId);
  if (!!base.stage !== !!row.stage) refreshSignal(ctx, stationId);
}
/** A patrol hears everything loud in its rooms. */
function onBeat(ctx: Context, characterId: string) {
  const place = stationPlaceOf(ctx, characterId);
  return place?.room &&
    floorsOf(place.station).some(
      (f) => f.beat.deck === place.deck && f.beat.rooms.includes(place.room!),
    )
    ? place
    : undefined;
}
/** So does a guard with ears, with what is near. */
function overheard(ctx: Context, characterId: string) {
  const patrol = onBeat(ctx, characterId),
    place = patrol ? undefined : stationPlaceOf(ctx, characterId);
  if (!place) return patrol;
  const ears = guardsOn(place.station, place.deck, nowMs(ctx)).filter(
    ({ hearsM }) => hearsM > 0,
  );
  if (!ears.length) return undefined;
  const hear = hears(ctx, place.stationId);
  return ears.some((guard) =>
    hear({ ...place, atMs: 0, metres: guard.hearsM }, guard),
  )
    ? place
    : undefined;
}
export const securityOf = (stationId: string) => ({
  id: stationId + SECURITY,
  stationId,
  memory: MEMORY.security,
});
/** People behind counters, who tell the Watch what they see. */
const keepers = new WeakMap<
  CompiledStation,
  readonly (Watcher & { deck: number })[]
>();
function keepersOf(station: CompiledStation) {
  let list = keepers.get(station);
  if (!list) {
    list = [...npcPlaces(station).values()].flatMap((npc) => {
      // Guards and dock staff only look the part (station-posts).
      if (!npc.shopId) return [];
      const [fx, fy] = npc.faces;
      return {
        id: npc.pieceId,
        kind: "keeper",
        deck: npc.deck,
        // They look over their counter. The eye is in front of their own body,
        // which is solid.
        x: (npc.x + fx) / 2,
        y: (npc.y + fy) / 2,
        yaw: bearing(fx - npc.x, fy - npc.y),
      };
    });
    keepers.set(station, list);
  }
  return list;
}
/** People of the station whom its plan gave eyes and ears, where they are now (#876). */
const guardsOn = (station: CompiledStation, deck: number, now: number) =>
  stationPosts(station.plan).flatMap((post) => {
    const at = post.watches && postNow(station, post, now);
    return at?.deck === deck ? [{ ...at, id: post.id, ...post.watches! }] : [];
  });
const guardWatcher = (guard: ReturnType<typeof guardsOn>[number]): Watcher => ({
  ...{ id: `post:${guard.id}`, kind: "guard", x: guard.x, y: guard.y },
  yaw: -guard.facing,
  own: {
    rangeM: guard.seesM,
    halfAngle: (guard.angleDeg * Math.PI) / 360,
  },
});
/** The eyes of security on a deck: its patrols, guards with eyes, and the cameras near a place. */
function eyesOn(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
  places: readonly { x: number; y: number }[],
  now: number,
): Watcher[] {
  return [
    ...floorsOf(station)
      .filter(({ beat }) => beat.deck === deck)
      .flatMap(({ beat }) => [
        ...ctx.db.stationDrone.by_arena.filter(keyOf(stationId, beat)),
      ])
      .flatMap((d) => droneWatcher(d, "patrol")),
    ...guardsOn(station, deck, now).map(guardWatcher),
    ...workingCameras(ctx, stationId, station, deck, places, now),
  ];
}
/**
 * The drones and cameras of a station's security that see this person now. With
 * `counters` also people behind them. For everything that needs a witness: a
 * scan, a warning, a crime. Costs a few lines of sight: ask when it matters, not
 * in every step.
 */
export function securitySees(
  ctx: Context,
  characterId: string,
  counters = false,
): Watcher[] {
  const place = stationPlaceOf(ctx, characterId),
    body = ctx.db.character.id.find(characterId);
  if (!place || !body?.connected) return [];
  const { station, stationId, deck, x, y, room } = place,
    beam = deckBeam(ctx, stationId, station, deck);
  if (!beam) return [];
  const seen = bodyInSight(
      { x, y },
      conductOf(ctx, body, !!room && isDark(ctx, stationId, room)),
    ),
    line = eyeLine(beam);
  return [
    ...eyesOn(ctx, stationId, station, deck, [{ x, y }], nowMs(ctx)),
    ...(counters ? keepersOf(station).filter((k) => k.deck === deck) : []),
  ].filter((w) => inView(w, seen) > 0 && line(w, seen));
}
/** Harm that somebody of the station saw. Whoever was hurt can tell who did it,
 * if the patrol or a guard hears that something happened; a camera cannot. */
function noticedHarm(
  ctx: Context,
  attackerId: string,
  victimId?: string,
  quiet = false,
) {
  const told =
    !quiet &&
    !!victimId &&
    (overheard(ctx, attackerId) ?? overheard(ctx, victimId));
  if (told) return told;
  return securitySees(ctx, attackerId, true).length ||
    (victimId && securitySees(ctx, victimId, true).length)
    ? stationPlaceOf(ctx, attackerId)
    : undefined;
}
/** A shot met a camera. Returns what is left of it. */
export function shotAtCamera(
  ctx: Context,
  characterId: string,
  cameraId: string,
  damage: number,
) {
  if (!ctx.db.watchPerson) return undefined;
  // Asked first: the camera itself may have seen it.
  const seen = () => noticedHarm(ctx, characterId);
  const hit = hitCamera(ctx, characterId, cameraId, damage, seen);
  if (hit?.seen) charge(ctx, characterId, hit.stationId, "drone");
  if (hit?.broken) {
    const place = stationPlaceOf(ctx, characterId),
      eye = place && cameraEyes(place.station).get(cameraId);
    // Glass and sparks: heard in the room, and not much further.
    if (eye) bangAt(ctx, hit.stationId, eye, CAMERA_CARRIES_M);
  }
  return hit;
}
/** A shot hit station property (such as a station production machine, #700). The first one is only
 * answered with the warning; the alarm is for whoever goes on. */
export function shotAtStationProperty(ctx: Context, characterId: string) {
  if (!ctx.db.watchPerson || arenaAround(ctx, characterId)) return false;
  const place = noticedHarm(ctx, characterId);
  if (!place) return false;
  charge(ctx, characterId, place.stationId, "property");
  return true;
}
function charge(
  ctx: Context,
  characterId: string,
  stationId: string,
  against: "person" | "drone" | "property",
) {
  const row = ctx.db.watchPerson.characterId.find(characterId);
  startleGroup(ctx, securityOf(stationId), characterId);
  const place = stationPlaceOf(ctx, characterId),
    next = watchHarm(
      row?.stationId === stationId ? caseOf(row) : NO_CASE,
      against === "person" ? "person" : "drone",
      nowMs(ctx),
    );
  if (
    place?.stationId === stationId &&
    (against !== "property" || next.stage === "answered")
  )
    raiseAlarm(ctx, stationId, place);
  savePerson(ctx, characterId, stationId, next);
}
/** Whom the Watch holds an attack against here, and whoever was attacked a moment ago. */
export function watchCaseOf(
  ctx: Context,
  characterId: string,
  stationId: string,
) {
  const row = ctx.db.watchPerson.characterId.find(characterId);
  if (row?.stationId !== stationId) return undefined;
  return {
    attacked: !!row.stage && row.harmMs > 0,
    defends: !!row.hurtBy && nowMs(ctx) - row.hurtMs < WATCH_DEFENCE_MS,
  };
}
/** Warn somebody who has hurt nobody (#879). The patrol turns to them and stays near. */
export function warnByWatch(
  ctx: Context,
  characterId: string,
  stationId: string,
) {
  const row = ctx.db.watchPerson.characterId.find(characterId);
  savePerson(
    ctx,
    characterId,
    stationId,
    watchWarns(
      row?.stationId === stationId ? caseOf(row) : NO_CASE,
      nowMs(ctx),
    ),
  );
}
/** A drone of the Watch was hit. */
export function attackedWatch(ctx: Context, characterId: string) {
  const place = stationPlaceOf(ctx, characterId);
  if (place) charge(ctx, characterId, place.stationId, "drone");
}
/** One person did damage to another. Call it for every hit that hurt. */
export function attackedPerson(
  ctx: Context,
  attackerId: string,
  victimId: string,
  /** A blade, a fist or a silenced gun: nobody hears it. */
  quiet = false,
) {
  if (attackerId === victimId || !ctx.db.watchPerson) return;
  // The arena has rules of its own.
  if (arenaAround(ctx, attackerId)) return;
  const place = noticedHarm(ctx, attackerId, victimId, quiet);
  if (!place) return;
  const now = nowMs(ctx),
    { stationId } = place;
  const recent = (id: string, by: string) => {
    const row = ctx.db.watchPerson.characterId.find(id);
    return row?.stationId === stationId &&
      row.hurtBy === by &&
      now - row.hurtMs < WATCH_DEFENCE_MS
      ? row
      : undefined;
  };
  // Whoever was hit first is defending themselves.
  if (recent(attackerId, victimId)) return;
  const running = recent(victimId, attackerId);
  if (!running || now - running.hurtMs > 1_000)
    savePerson(ctx, victimId, stationId, { hurtBy: attackerId, hurtMs: now });
  charge(ctx, attackerId, stationId, "person");
}
export function leaveWatch(ctx: Context, characterId: string) {
  const old = ctx.db.watchPerson?.characterId.find(characterId);
  ctx.db.watchPerson?.characterId.delete(characterId);
  if (old?.stage) refreshSignal(ctx, old.stationId);
}

// ------------------------------------------------------------------------ step

/** Once per world step for a station with people on it. */
export function stepStationWatch(ctx: Context, stationId: string) {
  const station = stationStructureOf(ctx, stationId);
  if (!station || !ctx.db.watchPerson) return;
  if (!ctx.db.watchSignalState?.stationId.find(stationId))
    refreshSignal(ctx, stationId);
  securityLooks(ctx, stationId, station);
  for (const floor of floorsOf(station))
    stepFloor(ctx, stationId, station, floor);
}
/** The plan of the station has changed, and these patrols are not in it any more. */
function dismissPatrols(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
) {
  const { db } = ctx;
  for (const { arenaId } of [...db.droneArena.iter()]) {
    if (!arenaId.startsWith(stationId + MARK) || watchFloor(station, arenaId))
      continue;
    for (const { id } of [...db.stationDrone.by_arena.filter(arenaId)])
      db.stationDrone.id.delete(id);
    db.droneArena.arenaId.delete(arenaId);
    const mark = `,${arenaId.slice((stationId + MARK).length)},`;
    for (const { characterId, sees } of [
      ...db.watchPerson.by_station.filter(stationId),
    ])
      if (sees.includes(mark))
        savePerson(ctx, characterId, stationId, {
          sees: sees.replace(mark, ""),
        });
  }
}
/** Whether this drone is still one of its patrol, after a change of the plan. */
function belongs(row: DroneRow, floor: Floor) {
  const { beat, model } = floor,
    i = beat.drones.findIndex((_, n) => row.groupId === `${row.arenaId}#${n}`),
    { x, y } = stateOf(row, floor);
  return (
    row.droneType === beat.drones[i] &&
    row.level === beat.level &&
    inArena(model, x, y)
  );
}
const sighted = new Map<string, number>();
/** Everybody there is a reason to watch. Whoever just walks by costs nothing. */
function securityLooks(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
) {
  const now = nowMs(ctx),
    last = sighted.get(stationId) ?? 0;
  if (now >= last && now < last + SIGHT_BEAT_MS) return;
  sighted.set(stationId, now);
  checkAreas(ctx, stationId);
  repairCameras(ctx, stationId, now);
  dismissPatrols(ctx, stationId, station);
  const weapons = Object.hasOwn(WEAPON_ROOMS, station.plan.id)
    ? WEAPON_ROOMS[station.plan.id]!
    : [];
  const people = [...stationPeople(ctx, stationId)].flatMap((p) => {
    const { body, deck } = p;
    if (!body.connected || isDead(ctx, body.id)) return [];
    const room = station.roomAt(deck, p.x, p.y),
      person = ctx.db.watchPerson.characterId.find(body.id),
      conduct = conductOf(ctx, body, !!room && isDark(ctx, stationId, room.id));
    const reason =
      person?.stationId === stationId && person.stage && person.harmMs
        ? "wanted"
        : room && weapons.includes(room.id)
          ? ""
          : !room?.area &&
              room?.access === "staff" &&
              !ctx.db.stationTester?.owner.find(body.owner)
            ? "staff"
            : conduct.armed || conduct.fired
              ? "armed"
              : readsSecretly(ctx, body.id)
                ? "reading"
                : conduct.crouched
                  ? "sneaking"
                  : "";
    if (!reason) return [];
    const at = { x: p.x, y: p.y };
    return [{ body, deck, at, reason, seen: bodyInSight(at, conduct) }];
  });
  const group = securityOf(stationId),
    bangs = bangsOn(ctx, stationId);
  forgetBangs(ctx, stationId);
  if (
    !people.length &&
    !bangs.length &&
    ![...ctx.db.stationNotice.by_group.filter(group.id)].length &&
    ![...(ctx.db.stationCameraWatch?.by_station.filter(stationId) ?? [])].length
  )
    return;
  const decks = new Map(
    [...new Set(people.map(({ deck }) => deck))].map((deck) => {
      const beam = deckBeam(ctx, stationId, station, deck),
        places = people.filter((p) => p.deck === deck).map(({ at }) => at);
      return [
        deck,
        {
          watchers: beam
            ? eyesOn(ctx, stationId, station, deck, places, now)
            : [],
          line: beam ? eyeLine(beam) : () => false,
        },
      ];
    }),
  );
  groupLooks(
    ctx,
    group,
    people.map(({ body, deck, at, reason, seen }) => ({
      characterId: body.id,
      owner: body.owner,
      body: seen,
      at,
      reason,
      ...decks.get(deck)!,
    })),
    now,
    (id) => {
      const body = ctx.db.character.id.find(id);
      return !body?.connected || isDead(ctx, id);
    },
  );
  const stages = new Map(
    [...ctx.db.stationNotice.by_group.filter(group.id)].map((n) => [
      n.characterId,
      noticeStage(n, group.memory, now),
    ]),
  );
  const hear = hears(ctx, stationId);
  followWithCameras(
    ctx,
    stationId,
    station,
    people.map(({ body, deck, reason, seen }) => {
      const stage = stages.get(body.id);
      return {
        characterId: body.id,
        deck,
        body: seen,
        // Whoever only sneaks can still slip away until security is sure.
        caught:
          stage === "alerted" ||
          (stage === "suspicious" && reason !== "sneaking"),
      };
    }),
    (deck) => decks.get(deck),
    now,
    bangs.map((bang) => ({ ...bang, reaches: (at) => hear(bang, at) })),
  );
}
function stepFloor(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  floor: Floor,
) {
  const { beat, model, wing } = floor,
    arenaId = keyOf(stationId, beat),
    now = nowMs(ctx);
  let open = ctx.db.droneArena.arenaId.find(arenaId);
  if (!open)
    open = ctx.db.droneArena.insert({
      arenaId,
      stationId,
      roomId: beat.rooms[0]!,
      deck: beat.deck,
      steppedMs: 0,
      usedMs: now,
      sent: 0,
      revision: 1n,
    });
  const since = now - open.steppedMs;
  // The world steps twice as often as drones do.
  if (since < DRONE_STEP_MS - 5) return;
  const last = looked.get(arenaId) ?? 0;
  if (now >= last + LOOK_MS || now < last) {
    looked.set(arenaId, now);
    look(ctx, stationId, station, beat);
  }

  const people = [...ctx.db.watchPerson.by_station.filter(stationId)];
  // Nobody looks and nobody is wanted: the patrol waits where it is.
  const quiet = !people.some((p) => p.stage || p.sees.includes(`,${beat.id},`));
  const rows = [...ctx.db.stationDrone.by_arena.filter(arenaId)].filter(
    (row) => {
      if (belongs(row, floor)) return true;
      ctx.db.stationDrone.id.delete(row.id);
      return false;
    },
  );
  if (quiet && rows.length >= beat.drones.length) return;
  const sent = replace(ctx, arenaId, floor, rows, open.sent, now);
  ctx.db.droneArena.arenaId.update({ ...open, steppedMs: now, sent });

  const warned: { id: string; x: number; y: number }[] = [],
    answered: typeof warned = [],
    noticed: typeof warned = [];
  let seek: { x: number; y: number } | undefined;
  const { id: security, memory } = securityOf(stationId),
    notices = new Map(
      [...ctx.db.stationNotice.by_group.filter(security)].map((n) => [
        n.characterId,
        n,
      ]),
    ),
    knows = (id: string) => {
      const n = notices.get(id);
      return !!n && knowsWhere(n, memory, now);
    };
  for (const row of people) {
    if (!row.stage) continue;
    const next = isDead(ctx, row.characterId)
      ? NO_CASE
      : watchCalms(caseOf(row), now);
    savePerson(ctx, row.characterId, stationId, next);
    const place = next.stage && onBeat(ctx, row.characterId);
    if (
      !place ||
      place.stationId !== stationId ||
      !ctx.db.character.id.find(row.characterId)?.connected ||
      !beat.rooms.includes(place.room!)
    )
      continue;
    if (!knows(row.characterId)) {
      // Lost from sight: look where they were, never through the wall.
      const n = notices.get(row.characterId),
        room = n && station.roomAt(beat.deck, n.x, n.y)?.id;
      if (
        next.stage === "answered" &&
        room &&
        beat.rooms.includes(room) &&
        noticeLevel(n, memory, now) > 0
      ) {
        const [x, y] = stationToWing(wing, [n.x, n.y]);
        seek = { x, y };
      }
      continue;
    }
    const [x, y] = stationToWing(wing, [place.x, place.y]);
    (next.stage === "answered" ? answered : warned).push({
      id: row.characterId,
      x,
      y,
    });
  }
  for (const n of notices.values()) {
    if (
      n.reason === "wanted" ||
      !knows(n.characterId) ||
      warned.some(({ id }) => id === n.characterId)
    )
      continue;
    const place = onBeat(ctx, n.characterId);
    if (!place?.room || !beat.rooms.includes(place.room)) continue;
    const [x, y] = stationToWing(wing, [place.x, place.y]);
    noticed.push({ id: n.characterId, x, y });
  }
  // Restricted targets are local and expire on stepping back over the line.
  for (const row of ctx.db.areaWarning?.by_station.filter(stationId) ?? []) {
    if (
      !["attack", "caught"].includes(row.stage) ||
      !beat.rooms.includes(row.room) ||
      row.forget <= now
    )
      continue;
    const place = stationPlaceOf(ctx, row.characterId);
    if (
      place?.room !== row.room ||
      place.stationId !== stationId ||
      isDead(ctx, row.characterId)
    )
      continue;
    const [x, y] = stationToWing(wing, [place.x, place.y]);
    const targets = row.stage === "attack" ? answered : warned;
    if (!targets.some((t) => t.id === row.characterId))
      targets.push({ id: row.characterId, x, y });
  }
  // One of them flies to a shot in its rooms, or looks towards one outside.
  let heard: { x: number; y: number } | undefined;
  for (const { x, y, intent } of rows) {
    const bang =
      intent !== "dead" && heardAt(ctx, stationId, { deck: beat.deck, x, y });
    if (!bang) continue;
    const [bx, by] = stationToWing(wing, [bang.x, bang.y]),
      room = station.roomAt(bang.deck, bang.x, bang.y)?.id;
    if (bang.deck === beat.deck && room && beat.rooms.includes(room))
      heard = { x: bx, y: by };
    else noticed.push({ id: "", x: bx, y: by });
    break;
  }
  const step = stepPatrol(
    model,
    beat,
    rows.map((r) => stateOf(r, floor)),
    { warned, answered, noticed, seek, heard },
    now,
    // After a pause a drone still moves one ordinary step.
    Math.min(since, 2 * DRONE_STEP_MS),
  );
  writeStep(ctx, rows, step, floor);
}
/** Who can see into the rooms of a beat, and who has gone. */
function look(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  beat: WatchBeat,
) {
  const mark = `,${beat.id},`;
  for (const p of stationPeople(ctx, stationId)) {
    const old = ctx.db.watchPerson.characterId.find(p.body.id),
      had = old?.stationId === stationId ? old.sees : "";
    let now = false;
    if (p.body.connected) {
      const room = station.roomAt(p.deck, p.x, p.y)?.id;
      now = !!room && beat.rooms.includes(room);
      if (!now) {
        const place = stationPlaceOf(ctx, p.body.id),
          sight = place && stationSight(ctx, place);
        now = !!sight && beat.rooms.some((id) => sight.seesRoom(id));
      }
    }
    if (now === had.includes(mark)) continue;
    savePerson(ctx, p.body.id, stationId, {
      sees: now ? had + mark : had.replace(mark, ""),
    });
  }
}
/** Bring in the patrol, and a new drone for each one that was destroyed. */
function replace(
  ctx: Context,
  arenaId: string,
  floor: Floor,
  rows: DroneRow[],
  sent: number,
  now: number,
) {
  const { beat, model } = floor;
  for (const [i, type] of beat.drones.entries()) {
    const groupId = `${arenaId}#${i}`,
      at = rows.findIndex((r) => r.groupId === groupId),
      old = rows[at];
    if (
      old &&
      (old.intent !== "dead" ||
        now < old.intentUntil - DRONE_WRECK_MS + WATCH_RETURN_MS)
    )
      continue;
    const id = ctx.newUuidV4().toString(),
      [x, y] = model.pads[i]!;
    const drone = newDrone(
      id,
      type as DroneType,
      beat.level,
      { x, y },
      { behaviour: "strafe", fire: "off", armour: 0 },
      now,
      parseInt(id.replace(/-/g, "").slice(0, 8), 16),
    );
    const row: DroneRow = {
      ...fieldsOf(drone, floor),
      arenaId,
      groupId,
      number: ++sent,
      bornMs: now,
      woundedMs: 0,
      raysJson: "[]",
      hitSequence: 0,
    };
    if (old) ctx.db.stationDrone.id.delete(old.id);
    ctx.db.stationDrone.insert(row);
    if (old) rows[at] = row;
    else rows.push(row);
  }
  return sent;
}

// ------------------------------------------------------------------------ view

/** What the caller may know of the Watch from where they stand. */
export function watchSees(ctx: ReadContext) {
  const own = [...(ctx.db.watchPerson?.by_owner.filter(ctx.sender) ?? [])].find(
    (p) => p.sees,
  );
  if (!own) return undefined;
  return {
    floors: own.sees
      .split(",")
      .filter(Boolean)
      .map((id) => own.stationId + MARK + id),
    // Told to behave is not the warning before fire.
    notice: own.stage && !own.harmMs ? "wary" : own.stage,
    alarm:
      ctx.db.watchSignalState?.stationId.find(own.stationId)?.alarm ??
      alarmAt(ctx.db, own.stationId),
  };
}
