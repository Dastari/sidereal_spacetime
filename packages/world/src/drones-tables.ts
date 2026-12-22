/**
 * Combat drones of a station's arena (#490). All private: players see them only
 * through the filtered views in drones.ts. Times are server milliseconds.
 */
import { table, t } from "spacetimedb/server";

/** One row per arena with drones in it. */
export const droneArena = table(
  { name: "drone_arena", public: false },
  {
    /** `<stationId>/<roomId>` */
    arenaId: t.string().primaryKey(),
    stationId: t.string(),
    roomId: t.string(),
    steppedMs: t.f64(),
    /** Last time somebody was in the arena; drones go home when nobody comes. */
    usedMs: t.f64(),
    revision: t.u64(),
  },
);
/** What one press of SPAWN asked for, and what still has to come back. */
export const droneGroup = table(
  {
    name: "drone_group",
    public: false,
    indexes: [
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    arenaId: t.string(),
    characterId: t.string(),
    droneType: t.string(),
    count: t.u32(),
    level: t.u32(),
    behaviour: t.string(),
    armourId: t.string(),
    fire: t.string(),
    returns: t.string(),
    wave: t.u32(),
    /** Next wave, or 0 while one is fighting. */
    waveAtMs: t.f64(),
    createdMs: t.f64(),
  },
);
export const stationDrone = table(
  {
    name: "station_drone",
    public: false,
    indexes: [
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
      { accessor: "by_group", algorithm: "btree", columns: ["groupId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    arenaId: t.string(),
    groupId: t.string(),
    droneType: t.string(),
    level: t.u32(),
    behaviour: t.string(),
    fire: t.string(),
    armour: t.f64(),
    /** Station frame, metres. */
    x: t.f64(),
    y: t.f64(),
    yaw: t.f64(),
    health: t.f64(),
    guard: t.f64(),
    intent: t.string(),
    intentUntil: t.f64(),
    ducked: t.bool(),
    targetId: t.string(),
    aim: t.f64(),
    shotsLeft: t.u32(),
    nextShot: t.f64(),
    shotSequence: t.u32(),
    goalX: t.f64(),
    goalY: t.f64(),
    stance: t.string(),
    stanceUntil: t.f64(),
    spotX: t.f64(),
    spotY: t.f64(),
    side: t.i32(),
    nextThink: t.f64(),
    random: t.u32(),
    bornMs: t.f64(),
    /** First hit it took, or 0. */
    woundedMs: t.f64(),
    /** Rays of the latest step it fired in: `[[x, y, struck], ...]`. */
    raysJson: t.string(),
    hitSequence: t.u32(),
  },
);
/** One player's fight in an arena: the numbers on the damage board. */
export const droneScore = table(
  {
    name: "drone_score",
    public: false,
    indexes: [
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
    ],
  },
  {
    /** `<arenaId>|<characterId>` */
    id: t.string().primaryKey(),
    arenaId: t.string(),
    characterId: t.string(),
    name: t.string(),
    damage: t.f64(),
    blocked: t.f64(),
    taken: t.f64(),
    shots: t.u32(),
    hits: t.u32(),
    kills: t.u32(),
    falls: t.u32(),
    farthestM: t.f64(),
    /** The latest unbroken run of hits, for damage per second. */
    runDamage: t.f64(),
    runStartMs: t.f64(),
    runEndMs: t.f64(),
    bestDps: t.f64(),
  },
);
/** The last drones that went down in an arena, and how. */
export const droneDeath = table(
  {
    name: "drone_death",
    public: false,
    indexes: [
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    arenaId: t.string(),
    characterId: t.string(),
    name: t.string(),
    droneType: t.string(),
    level: t.u32(),
    weaponId: t.string(),
    /** shot | blast | melee */
    how: t.string(),
    distanceM: t.f64(),
    /** From its first wound to its end. */
    seconds: t.f64(),
    atMs: t.f64(),
  },
);
/** A player's own arena choices. */
export const arenaFighter = table(
  { name: "arena_fighter", public: false },
  {
    characterId: t.string().primaryKey(),
    arenaId: t.string(),
    endlessAmmo: t.bool(),
  },
);
export const droneProjection = t.row("VisibleDrone", {
  id: t.string().primaryKey(),
  droneType: t.string(),
  level: t.u32(),
  /** Station frame. */
  x: t.f64(),
  y: t.f64(),
  deck: t.i32(),
  yaw: t.f64(),
  aim: t.f64(),
  ducked: t.bool(),
  intent: t.string(),
  /** Server milliseconds at which the intent ends. */
  intentUntil: t.f64(),
  health: t.f64(),
  maxHealth: t.f64(),
  guard: t.f64(),
  maxGuard: t.f64(),
  shotSequence: t.u32(),
  raysJson: t.string(),
  hitSequence: t.u32(),
});
export const droneScoreProjection = t.row("DroneScoreStatus", {
  id: t.string().primaryKey(),
  own: t.bool(),
  name: t.string(),
  damage: t.f64(),
  blocked: t.f64(),
  taken: t.f64(),
  shots: t.u32(),
  hits: t.u32(),
  kills: t.u32(),
  falls: t.u32(),
  farthestM: t.f64(),
  dps: t.f64(),
  bestDps: t.f64(),
});
export const droneDeathProjection = t.row("DroneDeathStatus", {
  id: t.string().primaryKey(),
  name: t.string(),
  droneType: t.string(),
  level: t.u32(),
  weaponId: t.string(),
  how: t.string(),
  distanceM: t.f64(),
  seconds: t.f64(),
  atMs: t.f64(),
});
export const droneConsoleProjection = t.row("DroneConsoleStatus", {
  arenaId: t.string().primaryKey(),
  /** The caller is in a console room and may use it. */
  usable: t.bool(),
  endlessAmmo: t.bool(),
  standing: t.u32(),
  /** Drones that can still be added. */
  room: t.u32(),
  wave: t.u32(),
});
