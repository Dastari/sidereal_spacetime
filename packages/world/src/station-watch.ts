/**
 * The Common Watch on stations (server side of `@sidereal/sim/station-watch`):
 * who attacked somebody, who is warned, who sees the patrol, and the patrol's
 * own step. Its drones are `station_drone` rows on a floor of their own; shots
 * at them and what players see of them go through drones.ts.
 */
import { stationStaff } from "./station-staff";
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
  type DroneTarget,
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
import { lockRules } from "@sidereal/content/station-panels";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { inArena } from "@sidereal/sim/station-arena";
import {
  stationToWing,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { MEMORY, noticeStage } from "@sidereal/sim/watch-sight";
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
  eyeLine,
  followWithCameras,
  groupLooks,
  hitCamera,
  isDark,
  repairCameras,
  SECURITY,
  SIGHT_BEAT_MS,
} from "./station-sight";
import {
  investigate,
  report,
  reportOf,
  receive,
  witnesses,
  eyesOn,
  type Report,
} from "./station-witness";
import { finishScan } from "./law";
import { recordTaking } from "./station-lockers";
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
  upOnGantryM,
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
/** Last time a quiet beat was verified to stay quiet, so quiet beats check at DRONE_STEP_MS instead of 20 Hz. */
const quietCheckedMs = new Map<string, number>();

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
        station,
        rooms: beat.rooms,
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
export const watchBeats = (station: CompiledStation, stationId: string) =>
  floorsOf(station).map(({ beat }) => ({
    arenaId: keyOf(stationId, beat),
    beat,
  }));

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
  if (!table) return;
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
export const securityOf = (stationId: string) => ({
  id: stationId + SECURITY,
  stationId,
  memory: MEMORY.security,
});
function noticedHarm(
  ctx: Context,
  characterId: string,
  kind: "property" | "drone" | "person",
  victim = "",
) {
  const place = stationPlaceOf(ctx, characterId);
  if (!place) return false;
  const eyes = witnesses(ctx, characterId);
  if (!eyes.length) return false;
  report(ctx, place, characterId, kind, eyes, victim);
  return true;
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
  const seen = () => noticedHarm(ctx, characterId, "drone");
  const hit = hitCamera(ctx, characterId, cameraId, damage, seen);
  if (hit?.broken) {
    const place = stationPlaceOf(ctx, characterId),
      eye = place && cameraEyes(place.station).get(cameraId);
    // Glass and sparks: heard in the room, and not much further.
    if (eye && place) {
      bangAt(ctx, hit.stationId, eye, CAMERA_CARRIES_M);
      investigate(
        ctx,
        hit.stationId,
        place.station,
        eye,
        "camera",
        CAMERA_CARRIES_M,
      );
    }
  }
  return hit;
}
/** A shot hit station property (such as a station production machine, #700). The first one is only
 * answered with the warning; the alarm is for whoever goes on. */
export function shotAtStationProperty(ctx: Context, characterId: string) {
  if (!ctx.db.watchPerson || arenaAround(ctx, characterId)) return false;
  return noticedHarm(ctx, characterId, "property");
}
function charge(ctx: Context, place: Report) {
  const { stationId, characterId, kind: against } = place;
  const row = ctx.db.watchPerson.characterId.find(characterId);
  const next = watchHarm(
    row?.stationId === stationId ? caseOf(row) : NO_CASE,
    against === "person" ? "person" : "drone",
    nowMs(ctx),
  );
  if (against !== "property" || next.stage === "answered")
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
  noticedHarm(ctx, characterId, "drone");
}
/** One person did damage to another. Call it for every hit that hurt. */
export function attackedPerson(
  ctx: Context,
  attackerId: string,
  victimId: string,
  /** A blade, a fist or a silenced gun: nobody hears it. */
  _quiet = false,
) {
  if (attackerId === victimId || !ctx.db.watchPerson) return;
  // The arena has rules of its own.
  if (arenaAround(ctx, attackerId)) return;
  const place = stationPlaceOf(ctx, attackerId);
  if (!place) return;
  // Self-defence can start during the call. Nobody else knows of it yet.
  const row = ctx.db.watchPerson.characterId.find(attackerId);
  if (
    (row?.stationId === place.stationId &&
      row.hurtBy === victimId &&
      nowMs(ctx) - row.hurtMs < WATCH_DEFENCE_MS) ||
    reportOf(ctx, place.stationId, victimId, "person")?.detail === attackerId
  )
    return;
  noticedHarm(ctx, attackerId, "person", victimId);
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
  const now = nowMs(ctx),
    last = looked.get(stationId) ?? 0;
  let lookedNow = false;
  if (now >= last + LOOK_MS || now < last) {
    looked.set(stationId, now);
    look(ctx, stationId, station);
    lookedNow = true;
  }
  const hasReports =
    typeof ctx.db.witnessReport?.count === "function"
      ? ctx.db.witnessReport.count() > 0n
      : true;
  const alarm = watchAlarm(ctx, stationId);
  const floors = floorsOf(station);
  const dueFloors: {
    floor: Floor;
    arenaId: string;
    open: NonNullable<
      ReturnType<Context["db"]["droneArena"]["arenaId"]["find"]>
    >;
    since: number;
  }[] = [];
  for (const floor of floors) {
    const arenaId = keyOf(stationId, floor.beat);
    let open = ctx.db.droneArena.arenaId.find(arenaId);
    if (!open)
      open = ctx.db.droneArena.insert({
        arenaId,
        stationId,
        roomId: floor.beat.rooms[0]!,
        deck: floor.beat.deck,
        steppedMs: 0,
        usedMs: now,
        sent: 0,
        revision: 1n,
      });
    const since = now - open.steppedMs;
    const quietAt = quietCheckedMs.get(arenaId);
    const quietWait =
      !lookedNow &&
      !hasReports &&
      !alarm &&
      quietAt !== undefined &&
      now >= quietAt &&
      now - quietAt < DRONE_STEP_MS - 5;
    // The world steps twice as often as drones do.
    if (since >= DRONE_STEP_MS - 5 && !quietWait)
      dueFloors.push({ floor, arenaId, open, since });
  }
  if (!dueFloors.length && !alarm) return;
  const people = [...ctx.db.watchPerson.by_station.filter(stationId)].map(
    (row) => {
      if (!row.stage) return row;
      const next = isDead(ctx, row.characterId)
        ? NO_CASE
        : watchCalms(caseOf(row), now);
      if (next.stage === row.stage) return row;
      savePerson(ctx, row.characterId, stationId, next);
      return { ...row, ...next };
    },
  );
  if (!dueFloors.length) return;
  const calls = hasReports
    ? [...(ctx.db.witnessReport?.by_station.filter(stationId) ?? [])].filter(
        (r) => r.sent && r.until > now,
      )
    : [];
  let activeWarnings:
    | NonNullable<
        ReturnType<Context["db"]["areaWarning"]["characterId"]["find"]>
      >[]
    | undefined;
  const getActiveWarnings = () => {
    if (activeWarnings !== undefined) return activeWarnings;
    if (
      !ctx.db.areaWarning ||
      (typeof ctx.db.areaWarning.count === "function" &&
        ctx.db.areaWarning.count() === 0n)
    )
      return (activeWarnings = []);
    return (activeWarnings = [
      ...ctx.db.areaWarning.by_station.filter(stationId),
    ].filter(
      (row) => row.forget > now && !!row.message && row.stage !== "escorted",
    ));
  };
  for (const { floor, arenaId, open, since } of dueFloors)
    stepFloor(
      ctx,
      stationId,
      station,
      floor,
      arenaId,
      open,
      since,
      calls,
      people,
      getActiveWarnings,
    );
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
  receive(ctx, stationId, station, (r) => {
    if (r.kind === "scan") {
      finishScan(ctx, r);
      return false;
    }
    if (r.kind.startsWith("take:")) {
      recordTaking(ctx, r);
      return false;
    }
    if (["person", "property", "drone"].includes(r.kind)) {
      if (
        r.kind === "person" &&
        ctx.db.character.id.find(r.detail)?.shipId === stationId
      )
        savePerson(ctx, r.detail, stationId, {
          hurtBy: r.characterId,
          hurtMs: now,
        });
      charge(ctx, r);
      investigate(ctx, stationId, station, r, "report");
      return false;
    }
    return true;
  });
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
              !stationStaff(ctx.db, body.owner)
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
    return [
      {
        body,
        deck,
        at,
        reason,
        seen: bodyInSight(
          at,
          conduct,
          Math.max(0, upOnGantryM({ station, deck, visit: p.visit })),
        ),
      },
    ];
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
  // A notice drives the player's eye meter. It is never itself permission to
  // move a patrol, interrupt a reader or spread a warning.
  for (const n of ctx.db.stationNotice.by_group.filter(group.id)) {
    if (
      !n.seen ||
      !n.alerted ||
      !["armed", "reading", "staff", "sneaking", "wanted"].includes(n.reason)
    )
      continue;
    const place = stationPlaceOf(ctx, n.characterId);
    if (place)
      report(ctx, place, n.characterId, n.reason, [
        { id: n.watcherId, kind: n.watcherKind },
      ]);
  }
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
  arenaId: string,
  open: NonNullable<ReturnType<Context["db"]["droneArena"]["arenaId"]["find"]>>,
  since: number,
  calls: Report[],
  people: PersonRow[],
  getActiveWarnings: () => readonly NonNullable<
    ReturnType<Context["db"]["areaWarning"]["characterId"]["find"]>
  >[],
) {
  const { beat, model, wing } = floor,
    now = nowMs(ctx);

  // Nobody looks and nobody is wanted: the patrol waits where it is.
  const call = calls.find(
    (r) => beat.deck === r.deck && beat.rooms.includes(r.room),
  );
  const quiet = !call && !people.some((p) => p.sees.includes(`,${beat.id},`));
  const rows = [...ctx.db.stationDrone.by_arena.filter(arenaId)].filter(
    (row) => {
      if (belongs(row, floor)) return true;
      ctx.db.stationDrone.id.delete(row.id);
      return false;
    },
  );
  if (quiet && rows.length >= beat.drones.length) {
    quietCheckedMs.set(arenaId, now);
    return;
  }
  quietCheckedMs.delete(arenaId);
  const sent = replace(ctx, arenaId, floor, rows, open.sent, now);
  ctx.db.droneArena.arenaId.update({ ...open, steppedMs: now, sent });

  const warned: DroneTarget[] = [],
    answered: DroneTarget[] = [],
    noticed: DroneTarget[] = [];
  let seek: { x: number; y: number; reach?: number } | undefined;
  // A call gives a place, never live coordinates. Only a patrol member
  // that sees the target itself can aim or follow.
  if (call) {
    const [x, y] = stationToWing(wing, [call.x, call.y]);
    seek = { x, y };
  }
  function local(id: string, room?: string) {
    const place = stationPlaceOf(ctx, id);
    if (
      place?.stationId !== stationId ||
      !place.room ||
      !beat.rooms.includes(place.room) ||
      (room && place.room !== room) ||
      isDead(ctx, id)
    )
      return;
    const eyes = witnesses(ctx, id, false, rows);
    if (!eyes.length) return;
    const [x, y] = stationToWing(wing, [place.x, place.y]);
    return { id, x, y, witnesses: new Set(eyes.map((e) => e.id)) };
  }
  for (const row of people) {
    if (!row.stage) continue;
    const target = local(row.characterId);
    if (target) (row.stage === "answered" ? answered : warned).push(target);
  }
  for (const row of getActiveWarnings()) {
    if (!beat.rooms.includes(row.room)) continue;
    const target = local(row.characterId, row.room);
    if (!target) continue;
    if (row.stage === "attack") answered.push(target);
    else if (!seek || call?.characterId === row.characterId)
      seek = { x: target.x, y: target.y, reach: lockRules.escortM * 0.8 };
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
function look(ctx: Context, stationId: string, station: CompiledStation) {
  const floors = floorsOf(station);
  for (const { body } of stationPeople(ctx, stationId)) {
    const old = ctx.db.watchPerson.characterId.find(body.id);
    const place = body.connected && stationPlaceOf(ctx, body.id);
    const sight = place && stationSight(ctx, place);
    const room = place && place.room;
    const sees = sight
      ? floors
          .filter(({ beat }) =>
            beat.rooms.some((id) => room === id || sight.seesRoom(id)),
          )
          .map(({ beat }) => "," + beat.id + ",")
          .join("")
      : "";
    if ((old?.stationId === stationId ? old.sees : "") !== sees)
      savePerson(ctx, body.id, stationId, { sees });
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
    alarm: watchAlarm(ctx, own.stationId),
  };
}
export const watchAlarm = (ctx: Pick<ReadContext, "db">, stationId: string) =>
  ctx.db.watchSignalState?.stationId.find(stationId)?.alarm ??
  alarmAt(ctx.db, stationId);
