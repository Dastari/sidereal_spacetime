import { LEVELS } from "@sidereal/content/progression";
/**
 * Combat drones of a station's arena (#490): the world side of
 * `@sidereal/sim/drones`. Rows are read, the pure step decides, rows are
 * written and the shots go through `damageCharacter` like every other shot.
 *
 * Live rows are in the station frame. The rules work on the arena's own wing
 * grid, so positions and angles are turned on the way in and out.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { levelProgress } from "@sidereal/sim/progression";
import type world from "./index";
import { GEAR_SETS } from "@sidereal/content/gear-sets";
import type { StationWing } from "@sidereal/content/station-plan";
import {
  calibreBallisticsForWeapon,
  characterArmorMitigation,
} from "@sidereal/sim/combat-damage";
import {
  castDrones,
  damageDrone,
  DRONE_BEHAVIOURS,
  DRONE_FIRE,
  DRONE_RETURN_MS,
  DRONE_RETURNS,
  DRONE_STEP_MS,
  DRONE_TYPES,
  DRONE_WAVE_PAUSE_MS,
  DRONE_WRECK_MS,
  DRONES,
  droneMaxGuard,
  droneMaxHealth,
  MAX_DRONE_LEVEL,
  MAX_DRONES,
  newDrone,
  spawnPlaces,
  stepDrones,
  type DroneIntent,
  type DroneShot,
  type DroneState,
  type DroneStep,
  type DroneType,
} from "@sidereal/sim/drones";
import { isArenaSide } from "@sidereal/content/arena-prizes";
import {
  bearing,
  compileArena,
  type ArenaModel,
} from "@sidereal/sim/station-arena";
import { watchSignal } from "@sidereal/sim/station-watch";
import {
  clearLine,
  knowsWhere,
  MEMORY,
  noticeLevel,
  SIGHT,
} from "@sidereal/sim/watch-sight";
import {
  readStationDeckId,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { winArenaPrize } from "./arena-prizes";
import { isScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import { bodyInStance } from "./crew-stance";
import { sharedCrew } from "./crew-passes";
import { damageCharacter, isDead } from "./combat-damage";
import {
  stationPeople,
  stationPlace,
  stationPlaceOf,
  stationSight,
  stationStructureOf,
  type StationReadContext,
} from "./station-visit";

import {
  bodyInSight,
  conductOf,
  droneWatcher,
  groupLooks,
  isDark,
  looksNow,
  startleGroup,
} from "./station-sight";
import { questDeed } from "./rules/quests";
import {
  attackedWatch,
  isWatch,
  watchAlarm,
  watchBeats,
  watchFloor,
  watchFloors,
  watchSees,
} from "./station-watch";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row<T extends "droneGroup" | "stationDrone" | "droneScore"> = NonNullable<
  ReturnType<Context["db"][T]["id"]["find"]>
>;
export type DroneRow = Row<"stationDrone">;
type GroupRow = Row<"droneGroup">;
type FighterRow = NonNullable<
  ReturnType<Context["db"]["arenaFighter"]["characterId"]["find"]>
>;
type BoardRow = NonNullable<
  ReturnType<Context["db"]["droneBoard"]["arenaId"]["find"]>
>;

/** Drones go home when nobody has been near for this long. */
const IDLE_MS = 60_000;
/** Hits further apart than this start a new count of damage per second. */
const RUN_GAP_MS = 3_000;
/** An arena without drones notes this often that somebody is still near (#501). */
const EMPTY_NOTE_MS = 10_000;
const KEPT_DEATHS = 12;
/** The board on the wall is this old at most while numbers run. */
const BOARD_MS = 1_000;
/** The rooms the arena is run from: the console stands in both. */
const CONSOLE_ROOMS: readonly string[] = ["ready", "dcontrol"];
const fail = (message: string): never => {
  throw new SenderError(message);
};
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
export const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

// -------------------------------------------------------------------- arenas

export interface Arena {
  model: ArenaModel;
  wing: StationWing;
  station: CompiledStation;
  /** The rooms its drones go through. */
  rooms: readonly string[];
  /** Decks containing the arena or its control consoles. */
  decks?: ReadonlySet<number>;
}
const arenas = new WeakMap<CompiledStation, Arena | null>();
/** The arena of a station: its room with drone pads. */
export function arenaOf(station: CompiledStation): Arena | null {
  let arena = arenas.get(station);
  if (arena === undefined) {
    const pad = station.plan.fixtures.find((f) => f.kind === "drone-pad"),
      wing = pad && station.plan.wings.find((w) => w.id === pad.wing);
    const model = pad && wing ? compileArena(station.plan, pad.room) : null;
    if (pad && wing && model) {
      const decks = new Set<number>([model.deck]);
      for (const roomId of CONSOLE_ROOMS) {
        const room = station.rooms.get(roomId);
        if (room) decks.add(room.deck);
      }
      arena = {
        model,
        wing,
        station,
        rooms: [pad.room],
        decks,
      };
    } else arena = null;
    arenas.set(station, arena);
  }
  return arena;
}
const arenaKey = (stationId: string, arena: Arena) =>
  `${stationId}/${arena.model.roomId}`;
/** The floor a drone belongs to: an arena, or the rooms of a Watch patrol. */
const floorOf = (station: CompiledStation, arenaId: string) =>
  isWatch(arenaId) ? watchFloor(station, arenaId) : arenaOf(station);
/** The floors on one deck of a station that may have drones on them. */
function floorsOn(ctx: Context, stationId: string, deck: number) {
  const station = stationStructureOf(ctx, stationId),
    arena = station && arenaOf(station);
  if (!station || !ctx.db.stationDrone) return [];
  return [
    ...(arena?.model.deck === deck ? [arenaKey(stationId, arena)] : []),
    ...watchFloors(station, stationId, deck),
  ];
}
const turned = (arena: Arena) => (arena.wing.angleDeg * Math.PI) / 180;

/** The arena a character fights in, or undefined outside one. */
export function arenaAround(ctx: StationReadContext, characterId: string) {
  const place = stationPlaceOf(ctx, characterId),
    arena = place && arenaOf(place.station);
  return place && arena && place.room === arena.model.roomId
    ? { place, arena, arenaId: arenaKey(place.stationId, arena) }
    : undefined;
}
/** Nothing used in the arena is lost: ammunition, medkits, the body's things. */
export const nothingIsLost = (ctx: StationReadContext, characterId: string) =>
  !!arenaAround(ctx, characterId);
/** Shots cost nothing for who chose "never runs out" and stands in the arena. */
export function shotsAreFree(ctx: Context, characterId: string) {
  const fighter = ctx.db.arenaFighter?.characterId.find(characterId);
  return !!fighter?.endlessAmmo && nothingIsLost(ctx, characterId);
}

// -------------------------------------------------------------- rows to rules

export function stateOf(row: DroneRow, arena: Arena): DroneState {
  const [x, y] = stationToWing(arena.wing, [row.x, row.y]),
    [goalX, goalY] = stationToWing(arena.wing, [row.goalX, row.goalY]),
    [spotX, spotY] = stationToWing(arena.wing, [row.spotX, row.spotY]),
    // Aim angles run clockwise, a wing turns counter-clockwise.
    turn = turned(arena);
  return {
    id: row.id,
    type: row.droneType as DroneType,
    level: row.level,
    behaviour: row.behaviour as DroneState["behaviour"],
    fire: row.fire as DroneState["fire"],
    armour: row.armour,
    x,
    y,
    yaw: row.yaw + turn,
    health: row.health,
    guard: row.guard,
    intent: row.intent as DroneIntent,
    intentUntil: row.intentUntil,
    ducked: row.ducked,
    targetId: row.targetId,
    aim: row.aim + turn,
    shotsLeft: row.shotsLeft,
    nextShot: row.nextShot,
    shotSequence: row.shotSequence,
    goalX,
    goalY,
    stance: row.stance as DroneState["stance"],
    stanceUntil: row.stanceUntil,
    spotX,
    spotY,
    side: row.side,
    nextThink: row.nextThink,
    random: row.random,
  };
}
export function fieldsOf(d: DroneState, arena: Arena) {
  const [x, y] = wingToStation(arena.wing, [d.x, d.y]),
    [goalX, goalY] = wingToStation(arena.wing, [d.goalX, d.goalY]),
    [spotX, spotY] = wingToStation(arena.wing, [d.spotX, d.spotY]),
    turn = turned(arena),
    at = [mm(x), mm(y)] as const,
    room = arena.station.roomAt(arena.model.deck, ...at)?.id ?? "";
  const { type, ...rest } = d;
  return {
    ...rest,
    droneType: type as string,
    x: at[0],
    y: at[1],
    goalX: mm(goalX),
    goalY: mm(goalY),
    spotX: mm(spotX),
    spotY: mm(spotY),
    yaw: d.yaw - turn,
    aim: d.aim - turn,
    room: arena.rooms.includes(room) ? room : "",
  };
}
export const changed = <T extends object>(a: T, b: T) =>
  (Object.keys(b) as (keyof T)[]).some((k) => a[k] !== b[k]);

// ------------------------------------------------------------------- spawning

/** The character's own level, for "match mine". */
export const fighterLevel = (ctx: Context, characterId: string) =>
  Math.min(
    MAX_DRONE_LEVEL,
    levelProgress(
      Number(
        ctx.db.characterProgress?.characterId.find(characterId)?.experience ??
          0n,
      ),
      LEVELS,
    ).level,
  );

/** Share of a hit the chosen armour takes. The sets are the game's own. */
export function droneArmour(armourId: string): number | undefined {
  if (armourId === "none") return 0;
  const set =
    armourId === "light"
      ? "wardrobe-t1"
      : armourId === "heavy"
        ? "crew-marine"
        : armourId;
  const gear = GEAR_SETS.find(({ id }) => id === set);
  return (
    gear &&
    characterArmorMitigation(
      gear.items.map((d) => ({
        definitionId: d.id,
        equipmentSlot: d.equipSlot ?? "",
      })),
    ).mitigation
  );
}

function droneConsoleBroken(
  db: ReadContext["db"],
  place: NonNullable<ReturnType<typeof stationPlaceOf>>,
): boolean {
  const consoles = place.station.plan.fixtures.filter(
    (f) =>
      f.kind === "drone-console" &&
      f.deck === place.deck &&
      f.room === place.room,
  );
  return (
    consoles.length > 0 &&
    consoles.every((f) =>
      isScreenBroken(
        db,
        place.stationId,
        place.deckId,
        f.room,
        "console:" + f.id,
      ),
    )
  );
}
export function consoleOf(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const place = stationPlaceOf(ctx, actor!.id),
    arena = place && arenaOf(place.station);
  if (!place || !arena || !CONSOLE_ROOMS.includes(place.room ?? ""))
    throw new SenderError("Use the drone console in the ready room");
  if (droneConsoleBroken(ctx.db, place))
    throw new SenderError(SCREEN_BROKEN_NOTICE);
  return {
    actor: actor!,
    place,
    arena,
    arenaId: arenaKey(place.stationId, arena),
  };
}
const oneOf = (list: readonly string[], value: string, what: string) => {
  if (!list.includes(value)) fail(`Unknown ${what}`);
};

export function spawnDrones(
  ctx: Context,
  args: {
    droneType: string;
    count: number;
    /** 0 matches the level of who asks. */
    level: number;
    behaviour: string;
    armourId: string;
    fire: string;
    returns: string;
    /** Faction they fight as; empty for the arena's own drones. */
    side?: string;
  },
) {
  const { actor, place, arena, arenaId } = consoleOf(ctx);
  const side = args.side ?? "";
  if (!isArenaSide(side)) fail("Unknown faction");
  oneOf(DRONE_TYPES, args.droneType, "drone");
  oneOf(DRONE_BEHAVIOURS, args.behaviour, "behaviour");
  oneOf(DRONE_FIRE, args.fire, "fire setting");
  oneOf(DRONE_RETURNS, args.returns, "return setting");
  if (droneArmour(args.armourId) === undefined) fail("Unknown armour");
  if (args.count < 1 || args.count > MAX_DRONES)
    fail(`Choose 1 to ${MAX_DRONES} drones`);
  if (args.level > MAX_DRONE_LEVEL)
    fail(`Choose level 1 to ${MAX_DRONE_LEVEL}`);
  const now = nowMs(ctx);
  const open = ctx.db.droneArena.arenaId.find(arenaId);
  const groups = [...ctx.db.droneGroup.by_arena.filter(arenaId)];
  const standing = living(ctx, arenaId);
  if (standing.length + args.count > MAX_DRONES)
    fail(
      standing.length >= MAX_DRONES
        ? "The arena is full"
        : `Room for ${MAX_DRONES - standing.length} more`,
    );
  // A new fight in an empty arena starts a new board.
  const fresh = !standing.length && !groups.some((g) => g.returns !== "never");
  if (fresh) wipeBoard(ctx, arenaId);
  if (open)
    ctx.db.droneArena.arenaId.update({
      ...open,
      // Drones that arrive now have not stood still since the last fight.
      steppedMs: standing.length ? open.steppedMs : now,
      usedMs: now,
      sent: fresh ? 0 : open.sent,
      revision: open.revision + 1n,
    });
  else
    ctx.db.droneArena.insert({
      arenaId,
      stationId: place.stationId,
      roomId: arena.model.roomId,
      deck: arena.model.deck,
      steppedMs: now,
      usedMs: now,
      sent: 0,
      revision: 1n,
    });
  const group: GroupRow = {
    id: ctx.newUuidV4().toString(),
    arenaId,
    characterId: actor.id,
    droneType: args.droneType,
    count: args.count,
    level: args.level || fighterLevel(ctx, actor.id),
    behaviour: args.behaviour,
    armourId: args.armourId,
    fire: args.fire,
    returns: args.returns,
    wave: 1,
    waveAtMs: 0,
    createdMs: now,
    side,
  };
  ctx.db.droneGroup.insert(group);
  addDrones(ctx, place.stationId, arena, group, args.count, now);
  writeBoard(ctx, arenaId, now);
}

export function living(ctx: { db: ReadContext["db"] }, arenaId: string) {
  return [...ctx.db.stationDrone.by_arena.filter(arenaId)].filter(
    (d) => d.intent !== "dead",
  );
}
function addDrones(
  ctx: Context,
  stationId: string,
  arena: Arena,
  group: GroupRow,
  count: number,
  now: number,
) {
  const inWing = (p: { x: number; y: number }) => {
    const [x, y] = stationToWing(arena.wing, [p.x, p.y]);
    return { x, y };
  };
  const standing = living(ctx, group.arenaId);
  const type = group.droneType as DroneType;
  const places = spawnPlaces(
    arena.model,
    Math.min(count, MAX_DRONES - standing.length),
    standing.map(inWing),
    fighters(ctx, stationId, arena).map(inWing),
    DRONES[type].radiusM > 0.5,
  );
  // They are told where people stand now. After that they must see for themselves.
  for (const { id } of fighters(ctx, stationId, arena))
    startleGroup(ctx, { id: group.arenaId, stationId }, id);
  let number = ctx.db.droneArena.arenaId.find(group.arenaId)?.sent ?? 0;
  for (const at of places) {
    const id = ctx.newUuidV4().toString();
    const state = newDrone(
      id,
      type,
      group.level,
      at,
      {
        behaviour: group.behaviour as DroneState["behaviour"],
        fire: group.fire as DroneState["fire"],
        armour: droneArmour(group.armourId) ?? 0,
      },
      now,
      parseInt(id.replace(/-/g, "").slice(0, 8), 16),
    );
    ctx.db.stationDrone.insert({
      ...fieldsOf(state, arena),
      arenaId: group.arenaId,
      groupId: group.id,
      number: ++number,
      bornMs: now,
      woundedMs: 0,
      raysJson: "[]",
      hitSequence: 0,
    });
  }
  // The step holds an older copy of this row, so it is read again here.
  const open = ctx.db.droneArena.arenaId.find(group.arenaId);
  if (open) ctx.db.droneArena.arenaId.update({ ...open, sent: number });
}

export function clearDrones(ctx: Context) {
  const { arenaId } = consoleOf(ctx);
  closeArena(ctx, arenaId);
}
export function setArenaAmmo(ctx: Context, args: { endless: boolean }) {
  const { actor, arenaId } = consoleOf(ctx);
  setFighter(ctx, {
    characterId: actor.id,
    owner: actor.owner,
    arenaId,
    atConsole: true,
    sees: ctx.db.arenaFighter.characterId.find(actor.id)?.sees ?? false,
    endlessAmmo: args.endless,
  });
}
function setFighter(
  ctx: Context,
  row: FighterRow,
  old = ctx.db.arenaFighter.characterId.find(row.characterId),
) {
  if (!old) ctx.db.arenaFighter.insert(row);
  else if (
    old.arenaId !== row.arenaId ||
    old.atConsole !== row.atConsole ||
    old.sees !== row.sees ||
    old.endlessAmmo !== row.endlessAmmo ||
    !old.owner.isEqual(row.owner)
  )
    ctx.db.arenaFighter.characterId.update(row);
}
/** Note who stands at a console or looks into the arena. Says if anybody does. */
function lookAround(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  arena: Arena,
  fighting: boolean,
) {
  let near = false;
  const hasFighters =
    typeof ctx.db.arenaFighter.count === "function"
      ? ctx.db.arenaFighter.count() > 0n
      : true;
  const decks = !fighting && !hasFighters ? arena.decks : undefined;
  for (const p of stationPeople(
    ctx,
    stationId,
    "",
    decks ? (visit) => decks.has(visit.deck) : undefined,
  )) {
    const room = station.roomAt(p.deck, p.x, p.y)?.id ?? "",
      here = p.body.connected && room === arena.model.roomId,
      atConsole = p.body.connected && CONSOLE_ROOMS.includes(room);
    near ||= here || atConsole;
    const place =
      fighting && p.body.connected && !here
        ? stationPlaceOf(ctx, p.body.id)
        : undefined;
    const sees =
      here ||
      (!!place && stationSight(ctx, place).seesRoom(arena.model.roomId));
    if (!hasFighters && !atConsole && !sees) continue;
    const old = ctx.db.arenaFighter.characterId.find(p.body.id);
    if (!old && !atConsole && !sees) continue;
    setFighter(
      ctx,
      {
        characterId: p.body.id,
        owner: p.body.owner,
        arenaId: arenaKey(stationId, arena),
        atConsole,
        sees,
        endlessAmmo: old?.endlessAmmo ?? false,
      },
      old,
    );
  }
  return near;
}
function wipeBoard(ctx: Context, arenaId: string) {
  for (const s of [...ctx.db.droneScore.by_arena.filter(arenaId)])
    ctx.db.droneScore.id.delete(s.id);
  ctx.db.droneBoard.arenaId.delete(arenaId);
}
/** Bring the board up to date, with a fallen drone if one just fell. */
function writeBoard(
  ctx: Context,
  arenaId: string,
  now: number,
  death?: BoardRow["deaths"][number],
) {
  const old = ctx.db.droneBoard.arenaId.find(arenaId);
  const next: BoardRow = {
    arenaId,
    standing: living(ctx, arenaId).length,
    wave: Math.max(
      0,
      ...[...ctx.db.droneGroup.by_arena.filter(arenaId)]
        .filter((g) => g.returns === "waves")
        .map((g) => g.wave),
    ),
    scores: [...ctx.db.droneScore.by_arena.filter(arenaId)].map(
      ({
        arenaId: _arena,
        characterId: _character,
        runDamage,
        runStartMs,
        runEndMs,
        ...line
      }) => ({
        ...line,
        own: false,
        dps: perSecond(runDamage, runStartMs, runEndMs),
      }),
    ),
    deaths: [...(old?.deaths ?? []), ...(death ? [death] : [])].slice(
      -KEPT_DEATHS,
    ),
    writtenMs: now,
  };
  if (!old) ctx.db.droneBoard.insert(next);
  else if (
    JSON.stringify({ ...old, writtenMs: 0 }) !==
    JSON.stringify({ ...next, writtenMs: 0 })
  )
    ctx.db.droneBoard.arenaId.update(next);
}
/** Remove every drone and group. The board keeps the numbers of the fight. */
function closeArena(ctx: Context, arenaId: string) {
  for (const d of [...ctx.db.stationDrone.by_arena.filter(arenaId)])
    ctx.db.stationDrone.id.delete(d.id);
  for (const g of [...ctx.db.droneGroup.by_arena.filter(arenaId)])
    ctx.db.droneGroup.id.delete(g.id);
  ctx.db.droneArena.arenaId.delete(arenaId);
  for (const n of [...ctx.db.stationNotice.by_group.filter(arenaId)])
    ctx.db.stationNotice.id.delete(n.id);
  writeBoard(ctx, arenaId, nowMs(ctx));
}
/** A visit ends: the player's arena choice ends with it. */
export function leaveArena(ctx: Context, characterId: string) {
  ctx.db.arenaFighter?.characterId.delete(characterId);
}

// ---------------------------------------------------------------------- step

/** Players the drones may fight: standing in the arena, alive and connected. */
function fighters(ctx: Context, stationId: string, arena: Arena) {
  const station = stationStructureOf(ctx, stationId);
  return [...stationPeople(ctx, stationId)]
    .filter(
      (p) =>
        p.deck === arena.model.deck &&
        p.body.connected &&
        !isDead(ctx, p.body.id) &&
        station?.roomAt(p.deck, p.x, p.y)?.id === arena.model.roomId,
    )
    .map((p) => ({
      id: p.body.id,
      name: p.body.name,
      ...bodyInStance(ctx.db, p.body, ctx.timestamp.microsSinceUnixEpoch),
    }));
}

/** Once per world step for a station with people on it (`beforeStationWalk`). */
export function stepStationDrones(ctx: Context, stationId: string) {
  const station = stationStructureOf(ctx, stationId),
    arena = station && arenaOf(station);
  if (!station || !arena) return;
  const arenaId = arenaKey(stationId, arena),
    open = ctx.db.droneArena.arenaId.find(arenaId);
  if (!open) {
    lookAround(ctx, stationId, station, arena, false);
    return;
  }
  const now = nowMs(ctx),
    since = now - open.steppedMs;
  // The world steps twice as often as drones do.
  if (since < DRONE_STEP_MS - 5) return;
  const near = lookAround(ctx, stationId, station, arena, true);
  const usedMs = near ? now : open.usedMs;
  if (now - usedMs > IDLE_MS) return closeArena(ctx, arenaId);
  const rows = [...ctx.db.stationDrone.by_arena.filter(arenaId)];
  if (
    rows.length ||
    [...ctx.db.droneGroup.by_arena.filter(arenaId)].length ||
    usedMs - open.usedMs >= EMPTY_NOTE_MS
  )
    ctx.db.droneArena.arenaId.update({ ...open, steppedMs: now, usedMs });

  if (rows.length) {
    const people = fighters(ctx, stationId, arena);
    const bodies = people.map((p) => {
      const [x, y] = stationToWing(arena.wing, [p.x, p.y]);
      return { id: p.id, x, y, crouched: p.crouched };
    });
    const { targets, seek } = noticedIn(
      ctx,
      { id: arenaId, stationId, memory: MEMORY.arena },
      arena,
      rows,
      bodies,
      now,
      since,
    );
    // After a pause of the server a drone still moves one ordinary step.
    const step = stepDrones(
      arena.model,
      rows.map((r) => stateOf(r, arena)),
      targets,
      now,
      Math.min(since, 2 * DRONE_STEP_MS),
      { bodies, seek },
    );
    writeStep(ctx, rows, step, arena);
  }
  bringBack(ctx, stationId, arena, arenaId, now);
  const board = ctx.db.droneBoard.arenaId.find(arenaId);
  if (
    !board ||
    now - board.writtenMs >= BOARD_MS ||
    board.standing !== living(ctx, arenaId).length
  )
    writeBoard(ctx, arenaId, now);
}

/** Whom the drones of an arena know of, and where they lost somebody. They tell
 * each other: what one sees, all know. */
function noticedIn(
  ctx: Context,
  group: Parameters<typeof groupLooks>[1],
  arena: Arena,
  rows: readonly DroneRow[],
  bodies: readonly { id: string; x: number; y: number }[],
  now: number,
  since: number,
) {
  if (looksNow(now, since)) {
    const watchers = rows.flatMap((r) =>
      droneWatcher(stateOf(r, arena), r.droneType as DroneType),
    );
    const dark = isDark(ctx, group.stationId, arena.model.roomId);
    groupLooks(
      ctx,
      group,
      bodies.map((b) => {
        const body = ctx.db.character.id.find(b.id)!;
        return {
          characterId: b.id,
          owner: body.owner,
          body: bodyInSight(b, conductOf(ctx, body, dark)),
          at: { x: body.localX, y: body.localY },
          reason: "",
          watchers,
          line: (w, seen) =>
            clearLine(
              arena.model.beam,
              w,
              SIGHT[w.kind].eyeM,
              seen,
              seen.heightM,
            ),
        };
      }),
      now,
      // Whoever fell or walked out is out of the fight.
      () => true,
    );
  }
  const notices = [...ctx.db.stationNotice.by_group.filter(group.id)];
  const lost = notices
    .filter((n) => n.alerted && !knowsWhere(n, group.memory, now))
    .sort(
      (a, b) =>
        noticeLevel(b, group.memory, now) - noticeLevel(a, group.memory, now),
    )[0];
  const at = lost && stationToWing(arena.wing, [lost.x, lost.y]);
  return {
    targets: bodies.filter(({ id }) =>
      notices.some(
        (n) => n.characterId === id && knowsWhere(n, group.memory, now),
      ),
    ),
    seek: at && { x: at[0], y: at[1] },
  };
}

/** Write what one step decided: moved drones, their shots and the wounds. */
export function writeStep(
  ctx: Context,
  rows: readonly DroneRow[],
  step: DroneStep,
  arena: Arena,
) {
  const fired = new Map<string, DroneShot[]>();
  for (const shot of step.shots)
    fired.set(shot.droneId, [...(fired.get(shot.droneId) ?? []), shot]);
  step.drones.forEach((d, i) => {
    const row = rows[i]!,
      shots = fired.get(d.id);
    const next: DroneRow = { ...row, ...fieldsOf(d, arena) };
    if (shots)
      next.raysJson = JSON.stringify(
        shots.map((s) => [
          ...wingToStation(arena.wing, [s.x, s.y]).map(mm),
          s.struck ? 1 : 0,
        ]),
      );
    if (changed(row, next)) ctx.db.stationDrone.id.update(next);
  });
  for (const shot of step.shots) if (shot.targetId) wound(ctx, rows, shot);
}

/** A drone's shot goes through the same armour and death rules as a player's. */
function wound(ctx: Context, rows: readonly DroneRow[], shot: DroneShot) {
  const drone = rows.find((r) => r.id === shot.droneId)!;
  if (isDead(ctx, shot.targetId)) return;
  let damage = shot.damage;
  if (drone.fire === "training") {
    // Training hurts but never kills. A missing row means full health.
    const health =
      ctx.db.characterVitals.characterId.find(shot.targetId)?.health ?? 100;
    damage = Math.min(damage, health - 1);
    if (!(damage > 0)) return;
  }
  const target = ctx.db.character.id.find(shot.targetId);
  const result = damageCharacter(
    ctx,
    shot.targetId,
    damage,
    { causationId: `drone:${shot.droneId}:${shot.sequence}` },
    {
      // A drone warns before it fires and stands in the open: the side only.
      strike: target
        ? {
            angle: Math.atan2(drone.x - target.localX, drone.y - target.localY),
            space: false,
            hidden: false,
          }
        : undefined,
      armorPenetration: calibreBallisticsForWeapon(
        DRONES[drone.droneType as DroneType].weaponId,
      )?.characterArmorPenetration,
    },
  );
  if (!isWatch(drone.arenaId))
    scoreFor(ctx, drone.arenaId, shot.targetId, (s) => ({
      ...s,
      taken: s.taken + result.damage,
    }));
}

/** Clear wrecks; bring single drones and waves back. */
function bringBack(
  ctx: Context,
  stationId: string,
  arena: Arena,
  arenaId: string,
  now: number,
) {
  for (const group of [...ctx.db.droneGroup.by_arena.filter(arenaId)]) {
    const rows = [...ctx.db.stationDrone.by_group.filter(group.id)];
    let left = rows.length;
    for (const d of rows) {
      if (d.intent !== "dead") continue;
      const diedMs = d.intentUntil - DRONE_WRECK_MS;
      const due =
        group.returns === "after5" ? diedMs + DRONE_RETURN_MS : d.intentUntil;
      if (now < due) continue;
      ctx.db.stationDrone.id.delete(d.id);
      left--;
      if (group.returns === "after5") {
        addDrones(ctx, stationId, arena, group, 1, now);
        left++;
      }
    }
    if (group.returns === "waves") {
      if (rows.some((d) => d.intent !== "dead")) continue;
      if (!group.waveAtMs) {
        ctx.db.droneGroup.id.update({
          ...group,
          waveAtMs: now + DRONE_WAVE_PAUSE_MS,
        });
        for (const { id } of fighters(ctx, stationId, arena)) {
          const kills =
            ctx.db.droneScore.id.find(`${arenaId}|${id}`)?.kills ?? 0;
          if (
            kills >= group.wave &&
            !ctx.db.arenaFighter.characterId.find(id)?.endlessAmmo
          ) {
            questDeed(ctx, id, "gunnery");
            winArenaPrize(ctx, id, group);
          }
        }
      } else if (now >= group.waveAtMs) {
        // Each wave is one stronger and one more.
        const next = {
          ...group,
          wave: group.wave + 1,
          count: Math.min(MAX_DRONES, group.count + 1),
          level: Math.min(MAX_DRONE_LEVEL, group.level + 1),
          waveAtMs: 0,
        };
        ctx.db.droneGroup.id.update(next);
        addDrones(ctx, stationId, arena, next, next.count, now);
      }
    } else if (left <= 0) ctx.db.droneGroup.id.delete(group.id);
  }
}

// --------------------------------------------------------- players' own shots

/** The nearest drone on a ray over a station deck, for `resolveShotImpact`. */
export function droneInRay(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  angle: number,
  maxDistanceM: number,
  slope: number,
) {
  const visit = ctx.db.stationVisit?.characterId.find(actor.id);
  if (!visit || visit.stationId !== actor.shipId) return undefined;
  const drones = [...floorsOn(ctx, visit.stationId, visit.deck)]
    .flatMap((id) => [...ctx.db.stationDrone.by_arena.filter(id)])
    .map((d) => ({
      id: d.id,
      type: d.droneType as DroneType,
      x: d.x,
      y: d.y,
      ducked: d.ducked,
      intent: d.intent as DroneIntent,
    }));
  return castDrones(
    [actor.localX, actor.localY],
    angle,
    maxDistanceM,
    drones,
    slope,
  );
}
/** Living drones on the deck a thrown charge lies on. */
export function dronesNear(
  ctx: Context,
  charge: { shipId: string; deckId: string },
) {
  const deck = readStationDeckId(charge.deckId);
  return deck && deck.stationId === charge.shipId
    ? [...floorsOn(ctx, charge.shipId, deck.deck)].flatMap((id) =>
        living(ctx, id),
      )
    : [];
}

/** Damage from a player to a drone. Returns the health it took. */
export function hitDrone(
  ctx: Context,
  hit: {
    droneId: string;
    characterId: string;
    /** Where the shot or blast came from. */
    from: { x: number; y: number };
    damage: number;
    distanceM: number;
    weaponId: string;
    how: "shot" | "melee" | "blast";
    stunMs?: number;
  },
): number {
  const row = ctx.db.stationDrone.id.find(hit.droneId),
    open = row && ctx.db.droneArena.arenaId.find(row.arenaId),
    station = open && stationStructureOf(ctx, open.stationId),
    arena = station && floorOf(station, open.arenaId);
  if (!row || !arena) return 0;
  const now = nowMs(ctx),
    state = stateOf(row, arena),
    from = bearing(hit.from.x - row.x, hit.from.y - row.y) + turned(arena);
  const result = damageDrone(
    state,
    hit.damage,
    from,
    calibreBallisticsForWeapon(hit.weaponId)?.characterArmorPenetration ?? 0,
    now,
  );
  if (hit.stunMs && !result.killed && state.intent !== "dead") {
    state.intent = "wake";
    state.intentUntil = Math.max(state.intentUntil, now + hit.stunMs);
    state.shotsLeft = 0;
  }
  if (!result.applied && !result.blocked && !hit.stunMs) return 0;
  const woundedMs = row.woundedMs || now;
  ctx.db.stationDrone.id.update({
    ...row,
    ...fieldsOf(state, arena),
    woundedMs,
    hitSequence: row.hitSequence + 1,
  });
  if (isWatch(row.arenaId)) {
    attackedWatch(ctx, hit.characterId);
    return result.applied;
  }
  startleGroup(
    ctx,
    { id: row.arenaId, stationId: open.stationId },
    hit.characterId,
  );
  scoreFor(ctx, row.arenaId, hit.characterId, (s) => {
    const fresh = now - s.runEndMs > RUN_GAP_MS,
      runStartMs = fresh ? now : s.runStartMs,
      runDamage = (fresh ? 0 : s.runDamage) + result.applied;
    return {
      ...s,
      damage: s.damage + result.applied,
      blocked: s.blocked + result.blocked,
      kills: s.kills + (result.killed ? 1 : 0),
      farthestM: Math.max(s.farthestM, hit.distanceM),
      runDamage,
      runStartMs,
      runEndMs: now,
      bestDps: Math.max(s.bestDps, perSecond(runDamage, runStartMs, now)),
    };
  });
  if (result.killed) {
    questDeed(ctx, hit.characterId, "arena-drone");
    writeBoard(ctx, row.arenaId, now, {
      id: row.id,
      name: ctx.db.character.id.find(hit.characterId)?.name ?? "",
      droneType: row.droneType,
      number: row.number,
      level: row.level,
      weaponId: hit.weaponId,
      how: hit.how,
      distanceM: hit.distanceM,
      seconds: (now - woundedMs) / 1000,
      atMs: now,
    });
  }
  return result.applied;
}
/** A burst shorter than a second counts as a second, so one hit is no record. */
const perSecond = (damage: number, start: number, end: number) =>
  damage / Math.max(1, (end - start) / 1000);

/** Count pulls of the trigger in the arena and those that reached a drone. A
 * thrown charge counts when it leaves the hand and again when it goes off. */
export function countShot(
  ctx: Context,
  characterId: string,
  shots: number,
  hit: boolean,
) {
  if (!ctx.db.droneArena) return;
  const here = arenaAround(ctx, characterId);
  if (!here || !ctx.db.droneArena.arenaId.find(here.arenaId)) return;
  scoreFor(ctx, here.arenaId, characterId, (s) => ({
    ...s,
    shots: s.shots + shots,
    hits: s.hits + (hit ? 1 : 0),
  }));
}
export function countFall(ctx: Context, characterId: string) {
  const here = arenaAround(ctx, characterId);
  if (here && ctx.db.droneArena?.arenaId.find(here.arenaId))
    scoreFor(ctx, here.arenaId, characterId, (s) => ({
      ...s,
      falls: s.falls + 1,
    }));
}
function scoreFor(
  ctx: Context,
  arenaId: string,
  characterId: string,
  change: (s: Row<"droneScore">) => Row<"droneScore">,
) {
  const id = `${arenaId}|${characterId}`,
    old = ctx.db.droneScore.id.find(id);
  const next = change(
    old ?? {
      id,
      arenaId,
      characterId,
      name: ctx.db.character.id.find(characterId)?.name ?? "",
      damage: 0,
      blocked: 0,
      taken: 0,
      shots: 0,
      hits: 0,
      kills: 0,
      falls: 0,
      farthestM: 0,
      runDamage: 0,
      runStartMs: 0,
      runEndMs: 0,
      bestDps: 0,
    },
  );
  if (old) ctx.db.droneScore.id.update(next);
  else ctx.db.droneScore.insert(next);
}

// --------------------------------------------------------------------- views

/** The caller's place towards an arena, as the last step saw it. */
const viewer = (ctx: ReadContext) =>
  [...ctx.db.arenaFighter.by_owner.filter(ctx.sender)].find(
    (f) => f.sees || f.atConsole,
  );

/** The arenas whose drones the viewer sees. It reads no drone. */
export function arenasInSight(ctx: ReadContext) {
  const v = viewer(ctx);
  return [...(v?.sees ? [v.arenaId] : []), ...(watchSees(ctx)?.floors ?? [])];
}
function told(
  d: DroneRow,
  deck: number,
  extra: { paint: string; signal: string; notice: string },
) {
  const type = d.droneType as DroneType;
  return {
    id: d.id,
    droneType: d.droneType,
    level: d.level,
    x: d.x,
    y: d.y,
    deck,
    yaw: d.yaw,
    aim: d.aim,
    ducked: d.ducked,
    intent: d.intent,
    intentUntil: d.intentUntil,
    health: d.health,
    maxHealth: droneMaxHealth(type, d.level),
    guard: d.guard,
    maxGuard: droneMaxGuard(type, d.level),
    shotSequence: d.shotSequence,
    raysJson: d.raysJson,
    hitSequence: d.hitSequence,
    ...extra,
  };
}
/** The drones of the Watch in these rooms, as everybody is told of them whom it has not warned. */
export function guardsIn(
  ctx: Pick<ReadContext, "db">,
  stationId: string,
  rooms: ReadonlySet<string>,
) {
  const station = stationStructureOf(ctx, stationId);
  if (!station) return [];
  const alarm = watchAlarm(ctx, stationId);
  return watchBeats(station, stationId).flatMap(({ arenaId, beat }) =>
    beat.rooms
      .filter((room) => rooms.has(room))
      .flatMap((room) =>
        [...ctx.db.stationDrone.by_room.filter([arenaId, room])].map((d) =>
          told(d, beat.deck, {
            paint: "security",
            signal: watchSignal(d.intent, alarm),
            notice: "",
          }),
        ),
      ),
  );
}
/** Drones, only for who can see into the arena from where they stand. */
export function visibleDrones(ctx: ReadContext) {
  const v = viewer(ctx),
    watch = watchSees(ctx);
  const open = v?.sees && ctx.db.droneArena.arenaId.find(v.arenaId),
    out = open
      ? [...ctx.db.stationDrone.by_arena.filter(open.arenaId)].map((d) =>
          told(d, open.deck, {
            paint: ctx.db.droneGroup.id.find(d.groupId)?.side ?? "",
            signal: "",
            notice: "",
          }),
        )
      : [];
  // A beat of the Watch goes through several rooms: only its drones in those in sight (#1786). Neither
  // the row of the beat nor drones elsewhere are read: they change ten times a second for everybody.
  const actor = watch && activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlace(ctx, actor),
    sight = place && stationSight(ctx, place);
  if (!sight) return out;
  // A warning is for one person, so nobody who has one takes the shared list.
  const shared = watch!.notice ? undefined : sharedCrew(ctx, true);
  for (const arenaId of watch!.floors) {
    const beat = watchFloor(place.station, arenaId)?.beat;
    if (!beat) continue;
    const { deck } = beat;
    const seen = beat.rooms.filter(
      (room) => !shared?.has(room) && sight.seesRoom(room),
    );
    for (const room of ["", ...seen])
      for (const d of ctx.db.stationDrone.by_room.filter([arenaId, room]))
        if (sight.seesThing({ deck, x: d.x, y: d.y }))
          out.push(
            told(d, deck, {
              paint: "security",
              signal: watchSignal(d.intent, watch!.alarm),
              notice: watch!.notice,
            }),
          );
  }
  return out;
}
/** The board hangs in the arena; both console rooms repeat it. */
export function arenaBoard(ctx: ReadContext) {
  const v = viewer(ctx);
  if (!v) return [];
  const place = stationPlaceOf(ctx, v.characterId);
  let usable = v.atConsole;
  if (place) {
    if (v.atConsole && droneConsoleBroken(ctx.db, place)) usable = false;
    else if (!v.atConsole) {
      const boards = place.station.plan.fixtures.filter(
        (f) => f.kind === "damage-board" && f.deck === place.deck,
      );
      if (
        boards.length > 0 &&
        boards.every((f) =>
          isScreenBroken(ctx.db, place.stationId, place.deckId, f.room, f.id),
        )
      )
        return [];
    }
  }
  const board = ctx.db.droneBoard.arenaId.find(v.arenaId),
    standing = board?.standing ?? 0;
  return [
    {
      arenaId: v.arenaId,
      usable,
      endlessAmmo: v.endlessAmmo,
      standing,
      room: MAX_DRONES - standing,
      wave: board?.wave ?? 0,
      scores: (board?.scores ?? []).map((line, i) => ({
        ...line,
        // The id of the row holds that of the person (#1786).
        id: String(i),
        own: line.id === `${v.arenaId}|${v.characterId}`,
      })),
      deaths: board?.deaths ?? [],
    },
  ];
}
