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
  type DroneType,
} from "@sidereal/sim/drones";
import {
  bearing,
  compileArena,
  type ArenaModel,
} from "@sidereal/sim/station-arena";
import {
  stationDeckId,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { damageCharacter, isDead } from "./combat-damage";
import {
  stationPeople,
  stationPlaceOf,
  stationSight,
  stationStructureOf,
  type StationPlace,
  type StationReadContext,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row<T extends "droneGroup" | "stationDrone" | "droneScore"> = NonNullable<
  ReturnType<Context["db"][T]["id"]["find"]>
>;
type DroneRow = Row<"stationDrone">;
type GroupRow = Row<"droneGroup">;

/** Drones go home when nobody has been near for this long. */
const IDLE_MS = 60_000;
/** Hits further apart than this start a new count of damage per second. */
const RUN_GAP_MS = 3_000;
const KEPT_DEATHS = 12;
/** The rooms the arena is run from: the console stands in both. */
const CONSOLE_ROOMS: readonly string[] = ["ready", "dcontrol"];
const fail = (message: string): never => {
  throw new SenderError(message);
};
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

// -------------------------------------------------------------------- arenas

interface Arena {
  model: ArenaModel;
  wing: StationWing;
}
const arenas = new Map<string, Arena | null>();
/** The arena of a station: its room with drone pads. */
export function arenaOf(station: CompiledStation): Arena | null {
  const key = `${station.plan.id}@${station.plan.revision}`;
  let arena = arenas.get(key);
  if (arena === undefined) {
    const pad = station.plan.fixtures.find((f) => f.kind === "drone-pad"),
      wing = pad && station.plan.wings.find((w) => w.id === pad.wing);
    arena =
      pad && wing
        ? { model: compileArena(station.plan, pad.room), wing }
        : null;
    arenas.set(key, arena);
  }
  return arena;
}
const arenaKey = (stationId: string, arena: Arena) =>
  `${stationId}/${arena.model.roomId}`;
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

function stateOf(row: DroneRow, arena: Arena): DroneState {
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
function fieldsOf(d: DroneState, arena: Arena) {
  const [x, y] = wingToStation(arena.wing, [d.x, d.y]),
    [goalX, goalY] = wingToStation(arena.wing, [d.goalX, d.goalY]),
    [spotX, spotY] = wingToStation(arena.wing, [d.spotX, d.spotY]),
    turn = turned(arena);
  const { type, ...rest } = d;
  return {
    ...rest,
    droneType: type as string,
    x: mm(x),
    y: mm(y),
    goalX: mm(goalX),
    goalY: mm(goalY),
    spotX: mm(spotX),
    spotY: mm(spotY),
    yaw: d.yaw - turn,
    aim: d.aim - turn,
  };
}
const changed = <T extends object>(a: T, b: T) =>
  (Object.keys(b) as (keyof T)[]).some((k) => a[k] !== b[k]);

// ------------------------------------------------------------------- spawning

/** Fighting level of a character. Levels arrive with the RPG lane; until then 1. */
export const fighterLevel = (_ctx: Context, _characterId: string) => 1;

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

function consoleOf(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const place = stationPlaceOf(ctx, actor!.id),
    arena = place && arenaOf(place.station);
  if (!place || !arena || !CONSOLE_ROOMS.includes(place.room ?? ""))
    throw new SenderError("Use the drone console in the ready room");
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
  },
) {
  const { actor, place, arena, arenaId } = consoleOf(ctx);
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
  if (!standing.length && !groups.some((g) => g.returns !== "never"))
    wipeBoard(ctx, arenaId);
  if (open)
    ctx.db.droneArena.arenaId.update({
      ...open,
      usedMs: now,
      revision: open.revision + 1n,
    });
  else
    ctx.db.droneArena.insert({
      arenaId,
      stationId: place.stationId,
      roomId: arena.model.roomId,
      steppedMs: now,
      usedMs: now,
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
  };
  ctx.db.droneGroup.insert(group);
  addDrones(ctx, place.stationId, arena, group, args.count, now);
}

function living(ctx: { db: ReadContext["db"] }, arenaId: string) {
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
      bornMs: now,
      woundedMs: 0,
      raysJson: "[]",
      hitSequence: 0,
    });
  }
}

export function clearDrones(ctx: Context) {
  const { arenaId } = consoleOf(ctx);
  closeArena(ctx, arenaId);
}
export function setArenaAmmo(ctx: Context, args: { endless: boolean }) {
  const { actor, arenaId } = consoleOf(ctx);
  const old = ctx.db.arenaFighter.characterId.find(actor.id);
  const row = { characterId: actor.id, arenaId, endlessAmmo: args.endless };
  if (old) ctx.db.arenaFighter.characterId.update(row);
  else ctx.db.arenaFighter.insert(row);
}
function wipeBoard(ctx: Context, arenaId: string) {
  for (const s of [...ctx.db.droneScore.by_arena.filter(arenaId)])
    ctx.db.droneScore.id.delete(s.id);
  for (const s of [...ctx.db.droneDeath.by_arena.filter(arenaId)])
    ctx.db.droneDeath.id.delete(s.id);
}
/** Remove every drone and group. The board keeps the numbers of the fight. */
function closeArena(ctx: Context, arenaId: string) {
  for (const d of [...ctx.db.stationDrone.by_arena.filter(arenaId)])
    ctx.db.stationDrone.id.delete(d.id);
  for (const g of [...ctx.db.droneGroup.by_arena.filter(arenaId)])
    ctx.db.droneGroup.id.delete(g.id);
  ctx.db.droneArena.arenaId.delete(arenaId);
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
    .map((p) => ({ id: p.body.id, name: p.body.name, x: p.x, y: p.y }));
}

/** Once per world step for a station with people on it (`beforeStationWalk`). */
export function stepStationDrones(ctx: Context, stationId: string) {
  const station = stationStructureOf(ctx, stationId),
    arena = station && arenaOf(station);
  if (!station || !arena) return;
  const arenaId = arenaKey(stationId, arena),
    open = ctx.db.droneArena.arenaId.find(arenaId);
  if (!open) return;
  const now = nowMs(ctx),
    since = now - open.steppedMs;
  // The world steps twice as often as drones do.
  if (since < DRONE_STEP_MS - 5) return;
  const near = [...stationPeople(ctx, stationId)].some((p) => {
    const room = station.roomAt(p.deck, p.x, p.y)?.id ?? "";
    return room === arena.model.roomId || CONSOLE_ROOMS.includes(room);
  });
  const usedMs = near ? now : open.usedMs;
  if (now - usedMs > IDLE_MS) return closeArena(ctx, arenaId);
  ctx.db.droneArena.arenaId.update({ ...open, steppedMs: now, usedMs });

  const rows = [...ctx.db.stationDrone.by_arena.filter(arenaId)];
  if (rows.length) {
    const people = fighters(ctx, stationId, arena);
    const targets = people.map((p) => {
      const [x, y] = stationToWing(arena.wing, [p.x, p.y]);
      return { id: p.id, x, y };
    });
    // After a pause of the server a drone still moves one ordinary step.
    const step = stepDrones(
      arena.model,
      rows.map((r) => stateOf(r, arena)),
      targets,
      now,
      Math.min(since, 2 * DRONE_STEP_MS),
    );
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
    for (const shot of step.shots)
      if (shot.targetId) wound(ctx, arenaId, rows, shot);
  }
  bringBack(ctx, stationId, arena, arenaId, now);
}

/** A drone's shot goes through the same armour and death rules as a player's. */
function wound(
  ctx: Context,
  arenaId: string,
  rows: readonly DroneRow[],
  shot: DroneShot,
) {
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
  const result = damageCharacter(
    ctx,
    shot.targetId,
    damage,
    { causationId: `drone:${shot.droneId}:${shot.sequence}` },
    {
      armorPenetration: calibreBallisticsForWeapon(
        DRONES[drone.droneType as DroneType].weaponId,
      )?.characterArmorPenetration,
    },
  );
  scoreFor(ctx, arenaId, shot.targetId, (s) => ({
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
      if (!group.waveAtMs)
        ctx.db.droneGroup.id.update({
          ...group,
          waveAtMs: now + DRONE_WAVE_PAUSE_MS,
        });
      else if (now >= group.waveAtMs) {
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
  const station = stationStructureOf(ctx, visit.stationId),
    arena = station && arenaOf(station);
  if (!arena || arena.model.deck !== visit.deck) return undefined;
  const drones = [
    ...ctx.db.stationDrone.by_arena.filter(arenaKey(visit.stationId, arena)),
  ].map((d) => ({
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
  const station = stationStructureOf(ctx, charge.shipId),
    arena = station && arenaOf(station);
  return arena &&
    charge.deckId === stationDeckId(charge.shipId, arena.model.deck)
    ? living(ctx, arenaKey(charge.shipId, arena))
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
    arena = station && arenaOf(station);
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
    const old = [...ctx.db.droneDeath.by_arena.filter(row.arenaId)].sort(
      (a, b) => a.atMs - b.atMs,
    );
    for (const d of old.slice(0, Math.max(0, old.length - KEPT_DEATHS + 1)))
      ctx.db.droneDeath.id.delete(d.id);
    ctx.db.droneDeath.insert({
      id: row.id,
      arenaId: row.arenaId,
      characterId: hit.characterId,
      name: ctx.db.character.id.find(hit.characterId)?.name ?? "",
      droneType: row.droneType,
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

function viewer(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor?.connected ? stationPlaceOf(ctx, actor.id) : undefined,
    arena = place && arenaOf(place.station);
  return actor && place && arena
    ? { actor, place, arena, arenaId: arenaKey(place.stationId, arena) }
    : undefined;
}
const seesArena = (
  ctx: ReadContext,
  place: StationPlace,
  arena: Arena,
): boolean =>
  place.room === arena.model.roomId ||
  stationSight(ctx, place).seesRoom(arena.model.roomId);

/** Drones, only for who can see into the arena from where they stand. */
export function visibleDrones(ctx: ReadContext) {
  const v = viewer(ctx);
  if (!v) return [];
  const rows = [...ctx.db.stationDrone.by_arena.filter(v.arenaId)];
  if (!rows.length || !seesArena(ctx, v.place, v.arena)) return [];
  return rows.map((d) => {
    const type = d.droneType as DroneType;
    return {
      id: d.id,
      droneType: d.droneType,
      level: d.level,
      x: d.x,
      y: d.y,
      deck: v.arena.model.deck,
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
    };
  });
}
/** The board hangs in the arena; both console rooms repeat it. */
const readsBoard = (
  ctx: ReadContext,
  v: NonNullable<ReturnType<typeof viewer>>,
) =>
  CONSOLE_ROOMS.includes(v.place.room ?? "") ||
  seesArena(ctx, v.place, v.arena);

export function droneScores(ctx: ReadContext) {
  const v = viewer(ctx);
  if (!v || !readsBoard(ctx, v)) return [];
  return [...ctx.db.droneScore.by_arena.filter(v.arenaId)].map((s) => ({
    id: s.id,
    own: s.characterId === v.actor.id,
    name: s.name,
    damage: s.damage,
    blocked: s.blocked,
    taken: s.taken,
    shots: s.shots,
    hits: s.hits,
    kills: s.kills,
    falls: s.falls,
    farthestM: s.farthestM,
    dps: perSecond(s.runDamage, s.runStartMs, s.runEndMs),
    bestDps: s.bestDps,
  }));
}
export function droneDeaths(ctx: ReadContext) {
  const v = viewer(ctx);
  if (!v || !readsBoard(ctx, v)) return [];
  return [...ctx.db.droneDeath.by_arena.filter(v.arenaId)].map(
    ({ arenaId: _arena, characterId: _character, ...row }) => row,
  );
}
export function droneConsoleStatus(ctx: ReadContext) {
  const v = viewer(ctx);
  if (!v || !readsBoard(ctx, v)) return [];
  const standing = living(ctx, v.arenaId).length;
  return [
    {
      arenaId: v.arenaId,
      usable: CONSOLE_ROOMS.includes(v.place.room ?? ""),
      endlessAmmo:
        ctx.db.arenaFighter.characterId.find(v.actor.id)?.endlessAmmo ?? false,
      standing,
      room: MAX_DRONES - standing,
      wave: Math.max(
        0,
        ...[...ctx.db.droneGroup.by_arena.filter(v.arenaId)]
          .filter((g) => g.returns === "waves")
          .map((g) => g.wave),
      ),
    },
  ];
}
