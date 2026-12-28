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
    deck: t.i32(),
    steppedMs: t.f64(),
    /** Last time somebody was in the arena; drones go home when nobody comes. */
    usedMs: t.f64(),
    /** Drones sent in during this fight: the number of the latest one. */
    sent: t.u32(),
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
    /** Faction they fight as, or "" for the arena's own drones. */
    side: t.string().default(""),
  },
);
export const stationDrone = table(
  {
    name: "station_drone",
    public: false,
    indexes: [
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
      { accessor: "by_group", algorithm: "btree", columns: ["groupId"] },
      { accessor: "by_room", algorithm: "btree", columns: ["arenaId", "room"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    arenaId: t.string(),
    groupId: t.string(),
    /** Counts up through a fight, so players can tell two Troopers apart. */
    number: t.u32(),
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
    /** The room it is in, or "" when that is none of its rounds. Who sees that room is told of it. */
    room: t.string().default(""),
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
/** One line of the damage board as players read it. */
const scoreLine = t.object("DroneScoreStatus", {
  id: t.string(),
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
/** How one drone went down. */
const deathLine = t.object("DroneDeathStatus", {
  id: t.string(),
  name: t.string(),
  droneType: t.string(),
  number: t.u32(),
  level: t.u32(),
  weaponId: t.string(),
  /** shot | blast | melee */
  how: t.string(),
  distanceM: t.f64(),
  /** From its first wound to its end. */
  seconds: t.f64(),
  atMs: t.f64(),
});
/**
 * The damage board as it hangs in the arena. `drone_score` changes with every
 * shot; the board copies it once a second, so nobody's view runs for each
 * bullet.
 */
export const droneBoard = table(
  { name: "drone_board", public: false },
  {
    arenaId: t.string().primaryKey(),
    standing: t.u32(),
    wave: t.u32(),
    scores: t.array(scoreLine),
    /** The last drones that went down, oldest first. */
    deaths: t.array(deathLine),
    writtenMs: t.f64(),
  },
);
/**
 * Where each person on a station stands towards its arena. The step writes a
 * row only when that changes, so the views do not run for every step somebody
 * walks.
 */
export const arenaFighter = table(
  {
    name: "arena_fighter",
    public: false,
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    arenaId: t.string(),
    /** In a console room: may give orders. */
    atConsole: t.bool(),
    /** Looks into the arena, or stands in it. */
    sees: t.bool(),
    /** The player's own choice. */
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
  /** Faction whose colours it wears; "" for a drone of the arena. */
  paint: t.string(),
  /** Its signal lamps: "" none, or off | patrol | alarm | aim. */
  signal: t.string(),
  /** What the Watch tells the caller: "" nothing, or wary (their weapon is raised) |
   * warned | answered. */
  notice: t.string(),
});
/** Derived lamp state. The per-person notices stay in watch_person. */
export const watchSignalState = table(
  { name: "watch_signal_state" },
  { stationId: t.string().primaryKey(), alarm: t.bool() },
);
/**
 * What the Common Watch of a station knows about a person: a warning, who hit
 * them first, and if they look into the rooms of a patrol. A row is written only
 * when one of these changes. The drones themselves are `station_drone` rows.
 */
export const watchPerson = table(
  {
    name: "watch_person",
    public: false,
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    /** Beats whose rooms they see: `,arrivals,`. */
    sees: t.string(),
    /** "" | warned | answered */
    stage: t.string(),
    sinceMs: t.f64(),
    harmMs: t.f64(),
    /** Who hit them first in the running fight, and when. */
    hurtBy: t.string(),
    hurtMs: t.f64(),
  },
);
/** A prize somebody won against the drones (`@sidereal/content/arena-prizes`). The row stays for good,
 * so each comes once for a character; the item is made when they collect it. */
export const arenaPrize = table(
  {
    name: "arena_prize",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** `<characterId>|<definitionId>` */
    id: t.string().primaryKey(),
    characterId: t.string(),
    definitionId: t.string(),
    level: t.u32(),
    collected: t.bool(),
    wonMicros: t.i64(),
  },
);
export const arenaPrizeProjection = t.row("OwnArenaPrize", {
  definitionId: t.string().primaryKey(),
  level: t.u32(),
  collected: t.bool(),
});
/** The console and the damage board, for who stands at one or sees the arena. */
export const arenaBoardProjection = t.row("ArenaBoardStatus", {
  arenaId: t.string().primaryKey(),
  /** The caller is in a console room and may use it. */
  usable: t.bool(),
  endlessAmmo: t.bool(),
  standing: t.u32(),
  /** Drones that can still be added. */
  room: t.u32(),
  wave: t.u32(),
  scores: t.array(scoreLine),
  deaths: t.array(deathLine),
});
