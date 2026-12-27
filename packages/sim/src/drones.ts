/**
 * Rules of the server-run combat drones (#490). Pure: the world adapter reads
 * rows, calls `stepDrones`, writes rows and applies the shots.
 *
 * A drone uses the same shot rule as a player (`castPrefabBeam` and
 * `castCharacterBeam`), so it can never shoot through cover, and it moves on the
 * arena's grid, so it never leaves the arena. Work per step has a fixed limit:
 * see `DRONE_WORK`. Numbers are provisional test values, not balance.
 */
import { BODY_HEIGHT_M, CROUCHED_AIM_M, MUZZLE_HEIGHT_M } from "./body";
import { castCharacterBeam, mitigateCharacterDamage } from "./combat-damage";
import { beamDirection, castPrefabBeam } from "./prefab-beam";
import {
  arenaSight,
  bearing,
  clearWalk,
  distanceField,
  downhill,
  settleBody,
  WIDE_BODY_M,
  type ArenaModel,
} from "./station-arena";

export const DRONE_TYPES = [
  "scout",
  "trooper",
  "shield",
  "sniper",
  "brute",
] as const;
export type DroneType = (typeof DRONE_TYPES)[number];
export const DRONE_BEHAVIOURS = ["still", "strafe", "cover", "hunt"] as const;
export type DroneBehaviour = (typeof DRONE_BEHAVIOURS)[number];
export const DRONE_FIRE = ["off", "training", "full"] as const;
export type DroneFire = (typeof DRONE_FIRE)[number];
export const DRONE_RETURNS = ["never", "after5", "waves"] as const;
export type DroneReturns = (typeof DRONE_RETURNS)[number];

export const MAX_DRONES = 20;
export const MAX_DRONE_LEVEL = 50;
export const DRONE_STEP_MS = 100;
export const DRONE_RETURN_MS = 5_000;
export const DRONE_WAVE_PAUSE_MS = 3_000;
/** A wreck stays this long on the floor. */
export const DRONE_WRECK_MS = 4_000;
/** Unfolding at the pad: no moving, no firing. */
export const DRONE_WAKE_MS = 900;
/** Training fire: a quarter of the damage, and it never takes the last health. */
export const TRAINING_DAMAGE = 0.25;
/** The most sight lines, grid floods and decisions in one step of one arena. */
export const DRONE_WORK = { rays: 160, floods: 3, thinks: 8 } as const;

export interface DroneDefinition {
  name: string;
  health: number;
  /** Metres per second. */
  speed: number;
  turnRate: number;
  radiusM: number;
  hoverM: number;
  halfHeightM: number;
  /** Inventory definition whose range, calibre and effect the shot uses. */
  weaponId: string;
  rangeM: number;
  damage: number;
  burst: number;
  cadenceMs: number;
  /** Shown before the first shot, and the end part of it with a locked aim. */
  aimMs: number;
  lockMs: number;
  restMs: number;
  spreadRad: number;
  nearM: number;
  farM: number;
  /** Speed while aiming and firing, as a share of `speed`. */
  aimSpeed: number;
  /** Health of the front plates, and half the angle they cover. */
  guardHealth?: number;
  guardHalfAngle?: number;
}
export const DRONES: Readonly<Record<DroneType, DroneDefinition>> = {
  scout: {
    name: "Scout",
    health: 45,
    speed: 5.2,
    turnRate: 7,
    radiusM: 0.34,
    hoverM: 1.25,
    halfHeightM: 0.3,
    weaponId: "smg",
    rangeM: 26,
    damage: 3,
    burst: 5,
    cadenceMs: 100,
    aimMs: 400,
    lockMs: 100,
    restMs: 1100,
    spreadRad: 0.055,
    nearM: 6,
    farM: 13,
    aimSpeed: 0.8,
  },
  trooper: {
    name: "Trooper",
    health: 100,
    speed: 3.1,
    turnRate: 4.5,
    radiusM: 0.42,
    hoverM: 1.18,
    halfHeightM: 0.45,
    weaponId: "rifle",
    rangeM: 45,
    damage: 7,
    burst: 3,
    cadenceMs: 200,
    aimMs: 600,
    lockMs: 200,
    restMs: 1300,
    spreadRad: 0.03,
    nearM: 9,
    farM: 20,
    aimSpeed: 0.35,
  },
  shield: {
    name: "Shield",
    health: 110,
    speed: 2.5,
    turnRate: 3,
    radiusM: 0.48,
    hoverM: 1.1,
    halfHeightM: 0.55,
    weaponId: "pistol",
    rangeM: 30,
    damage: 8,
    burst: 2,
    cadenceMs: 300,
    aimMs: 700,
    lockMs: 250,
    restMs: 1500,
    spreadRad: 0.035,
    nearM: 5,
    farM: 11,
    aimSpeed: 0.5,
    guardHealth: 160,
    guardHalfAngle: 1.05,
  },
  sniper: {
    name: "Sniper",
    health: 70,
    speed: 2.6,
    turnRate: 2.6,
    radiusM: 0.4,
    hoverM: 1.28,
    halfHeightM: 0.35,
    weaponId: "rail-rifle",
    rangeM: 80,
    damage: 45,
    burst: 1,
    cadenceMs: 100,
    aimMs: 1900,
    lockMs: 450,
    restMs: 2600,
    spreadRad: 0,
    nearM: 20,
    farM: 42,
    aimSpeed: 0,
  },
  brute: {
    name: "Brute",
    health: 360,
    speed: 1.7,
    turnRate: 1.7,
    radiusM: 0.78,
    hoverM: 1.22,
    halfHeightM: 0.65,
    weaponId: "heavy-gun",
    rangeM: 36,
    damage: 6,
    burst: 12,
    cadenceMs: 100,
    aimMs: 1100,
    lockMs: 300,
    restMs: 2200,
    spreadRad: 0.07,
    nearM: 6,
    farM: 14,
    aimSpeed: 0.3,
  },
};
/** Share of its speed on a walk with nobody noticed, and how fast it looks round
 * when it stands, radians a second. */
const SEARCH_SPEED = 0.4;
const LOOK_TURN = 0.7;
/** Metres before its cover in which a drone does nothing but hurry. */
const DASH_M = 3.5;
/** Gentle, as the owner asked for levels: 50 is about 2.5 times level 1. */
export const levelHealth = (level: number) => 1 + 0.03 * (level - 1);
export const levelDamage = (level: number) => 1 + 0.015 * (level - 1);
export const droneMaxHealth = (type: DroneType, level: number) =>
  Math.round(DRONES[type].health * levelHealth(level));
export const droneMaxGuard = (type: DroneType, level: number) =>
  Math.round((DRONES[type].guardHealth ?? 0) * levelHealth(level));

/** What a player can see a drone preparing. */
export type DroneIntent = "wake" | "calm" | "aim" | "lock" | "fire" | "dead";

/** One drone. All times are server milliseconds. */
export interface DroneState {
  id: string;
  type: DroneType;
  level: number;
  behaviour: DroneBehaviour;
  fire: DroneFire;
  /** Share of a hit the armour takes, before the calibre goes through it. */
  armour: number;
  x: number;
  y: number;
  /** Aim angle convention: 0 north, clockwise. */
  yaw: number;
  health: number;
  guard: number;
  intent: DroneIntent;
  intentUntil: number;
  ducked: boolean;
  targetId: string;
  /** The line the drone aims along, held still while `lock`ed. */
  aim: number;
  shotsLeft: number;
  nextShot: number;
  shotSequence: number;
  /** Where it is going; the same as x, y when it stays. */
  goalX: number;
  goalY: number;
  /** cover: "go" to a spot, "hide" there, "peek" out of it. */
  stance: "" | "go" | "hide" | "peek";
  stanceUntil: number;
  spotX: number;
  spotY: number;
  side: number;
  nextThink: number;
  random: number;
}
export interface DroneTarget {
  /** On a patrol each member needs its own sight of a target. */
  witnesses?: ReadonlySet<string>;
  id: string;
  x: number;
  y: number;
  /** Low behind cover, not aiming over it. */
  crouched?: boolean;
}
/** What drones do when they fight nobody they know of (`watch-sight.ts`). */
export interface DroneSearch {
  /** Where they last saw somebody who is gone. Without it they walk about. */
  seek?: { x: number; y: number };
  /** Everybody on the floor: a shot also hits who was not noticed. */
  bodies: readonly DroneTarget[];
}
export interface DroneShot {
  droneId: string;
  sequence: number;
  angle: number;
  /** Player hit, or "" when it struck structure, another drone or nothing. */
  targetId: string;
  struck: boolean;
  distanceM: number;
  x: number;
  y: number;
  damage: number;
}
export interface DroneWork {
  rays: number;
  floods: number;
  thinks: number;
}
export interface DroneStep {
  drones: DroneState[];
  shots: DroneShot[];
  work: DroneWork;
}

const TAU = Math.PI * 2;
export const turnTo = (from: number, to: number, most: number) => {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  const next = from + Math.max(-most, Math.min(most, d));
  return Math.atan2(Math.sin(next), Math.cos(next));
};
const apart = (a: number, b: number) =>
  Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
/** A small repeatable random number, kept in the drone's row. */
function roll(d: DroneState) {
  d.random = (Math.imul(d.random ^ (d.random >>> 15), 0x2c1b3c6d) + 1) >>> 0;
  let v = Math.imul(d.random ^ (d.random >>> 12), 0x297a2d39);
  v = (v ^ (v >>> 15)) >>> 0;
  return v / 0x100000000;
}

/** What a drone looks at and shoots at. */
const aimAt = (t: { crouched?: boolean }) =>
  t.crouched ? CROUCHED_AIM_M : MUZZLE_HEIGHT_M;
const heightOf = (d: DroneState) =>
  DRONES[d.type].hoverM * (d.ducked ? 0.45 : 1);

export function newDrone(
  id: string,
  type: DroneType,
  level: number,
  at: { x: number; y: number },
  settings: { behaviour: DroneBehaviour; fire: DroneFire; armour: number },
  now: number,
  seed: number,
): DroneState {
  return {
    id,
    type,
    level,
    ...settings,
    x: at.x,
    y: at.y,
    yaw: 0,
    health: droneMaxHealth(type, level),
    guard: droneMaxGuard(type, level),
    intent: "wake",
    intentUntil: now + DRONE_WAKE_MS,
    ducked: false,
    targetId: "",
    aim: 0,
    shotsLeft: 0,
    nextShot: 0,
    shotSequence: 0,
    goalX: at.x,
    goalY: at.y,
    stance: "",
    stanceUntil: 0,
    spotX: at.x,
    spotY: at.y,
    side: seed & 1 ? 1 : -1,
    nextThink: now + DRONE_WAKE_MS,
    random: seed >>> 0 || 1,
  };
}

/** Free places round the pads, spread out, the pads far from players first. */
export function spawnPlaces(
  model: ArenaModel,
  count: number,
  taken: readonly { x: number; y: number }[],
  players: readonly { x: number; y: number }[],
  wide: boolean,
): { x: number; y: number }[] {
  const pads = model.pads
    .map(([x, y]) => ({
      x,
      y,
      far: Math.min(60, ...players.map((p) => Math.hypot(p.x - x, p.y - y))),
    }))
    .sort((a, b) => b.far - a.far);
  const gap = wide ? 1.9 : 1.2,
    radius = wide ? 0.8 : 0.45;
  const used = [...taken],
    out: { x: number; y: number }[] = [];
  for (let ring = 0; ring <= 7 && out.length < count; ring++)
    for (let n = 0; n < (ring ? ring * 6 : 1) && out.length < count; n++)
      for (const pad of pads) {
        const a = (n / (ring * 6 || 1)) * TAU;
        const x = pad.x + Math.cos(a) * ring * gap,
          y = pad.y + Math.sin(a) * ring * gap;
        const [sx, sy] = settleBody(model, x, y, radius);
        if (
          Math.hypot(sx - x, sy - y) > 1e-6 ||
          used.some((u) => Math.hypot(u.x - x, u.y - y) < gap * 0.95)
        )
          continue;
        used.push({ x, y });
        out.push({ x, y });
        if (out.length >= count) break;
      }
  return out;
}

export interface DroneHit {
  droneId: string;
  distanceM: number;
  point: [number, number];
}
/** First drone a handheld ray reaches. `slope` is rise per metre, as for ships. */
export function castDrones(
  origin: readonly [number, number],
  angle: number,
  maxDistanceM: number,
  drones: readonly Pick<
    DroneState,
    "id" | "type" | "x" | "y" | "ducked" | "intent"
  >[],
  slope = 0,
): DroneHit | undefined {
  let best: DroneHit | undefined;
  for (const d of drones) {
    if (d.intent === "dead") continue;
    const def = DRONES[d.type];
    const hit = castCharacterBeam(
      origin,
      angle,
      best?.distanceM ?? maxDistanceM,
      [{ id: d.id, x: d.x, y: d.y }],
      def.radiusM,
    );
    if (!hit) continue;
    const at = MUZZLE_HEIGHT_M + slope * (hit.distanceM + def.radiusM),
      middle = def.hoverM * (d.ducked ? 0.45 : 1);
    if (Math.abs(at - middle) > def.halfHeightM + 0.1) continue;
    best = { droneId: d.id, distanceM: hit.distanceM, point: hit.point };
  }
  return best;
}

export interface DroneDamage {
  applied: number;
  /** Taken by the front plates instead of the body. */
  blocked: number;
  killed: boolean;
}
/** Hit a drone from `from`, the direction the shot came from (drone to shooter). */
export function damageDrone(
  d: DroneState,
  damage: number,
  from: number,
  penetration: number,
  now: number,
): DroneDamage {
  if (d.intent === "dead" || !(damage > 0))
    return { applied: 0, blocked: 0, killed: false };
  const def = DRONES[d.type];
  // The plates fold away while it fires.
  if (
    d.guard > 0 &&
    d.intent !== "fire" &&
    apart(from, d.yaw) <= (def.guardHalfAngle ?? 0)
  ) {
    const blocked = Math.min(d.guard, damage);
    d.guard -= blocked;
    return { applied: 0, blocked, killed: false };
  }
  const applied = Math.min(
    d.health,
    mitigateCharacterDamage(damage, d.armour, penetration),
  );
  d.health -= applied;
  if (d.health > 1e-6) {
    // Being shot ends a hide early and hurries the next decision.
    d.nextThink = Math.min(d.nextThink, now + 100);
    return { applied, blocked: 0, killed: false };
  }
  d.health = 0;
  d.intent = "dead";
  d.intentUntil = now + DRONE_WRECK_MS;
  d.shotsLeft = 0;
  d.targetId = "";
  return { applied, blocked: 0, killed: true };
}

const floods = new Map<string, Uint16Array>();
/** A flood is kept while it is used; a new one costs from the step's limit. */
function flood(
  model: ArenaModel,
  x: number,
  y: number,
  wide: boolean,
  work: DroneWork,
) {
  const key = `${model.id}:${wide ? "w" : "n"}:${Math.floor(x)},${Math.floor(y)}`;
  const known = floods.get(key);
  if (known) return known;
  if (work.floods >= DRONE_WORK.floods) return undefined;
  work.floods++;
  if (floods.size >= 96) floods.delete(floods.keys().next().value!);
  const made = distanceField(model, x, y, wide);
  floods.set(key, made);
  return made;
}

export function stepDrones(
  model: ArenaModel,
  before: readonly DroneState[],
  targets: readonly DroneTarget[],
  now: number,
  dtMs: number = DRONE_STEP_MS,
  search?: DroneSearch,
): DroneStep {
  const work: DroneWork = { rays: 0, floods: 0, thinks: 0 };
  const shots: DroneShot[] = [];
  const drones = before.map((d) => ({ ...d }));
  const alive = drones.filter((d) => d.intent !== "dead");
  const permitted = (d: DroneState, t: DroneTarget) =>
    !t.witnesses || t.witnesses.has(d.id);
  const current = (d: DroneState) =>
    targets.find((t) => t.id === d.targetId && permitted(d, t));
  const dt = dtMs / 1000;
  /** Undefined once the step's sight lines are used up: decide next time. */
  const sees = (
    ax: number,
    ay: number,
    ah: number,
    t: { x: number; y: number; crouched?: boolean },
    th = aimAt(t),
  ) => {
    if (work.rays >= DRONE_WORK.rays) return undefined;
    work.rays++;
    return arenaSight(model, ax, ay, ah, t.x, t.y, th);
  };
  const goalFree = (d: DroneState, x: number, y: number) =>
    alive.every(
      (o) =>
        o === d ||
        Math.hypot(o.goalX - x, o.goalY - y) >
          DRONES[o.type].radiusM + DRONES[d.type].radiusM + 0.15,
    );

  // Whoever has waited longest decides first, so the limit is fair.
  const waiting = alive
    .filter((d) => d.intent !== "wake" && now >= d.nextThink)
    .sort((a, b) => a.nextThink - b.nextThink || (a.id < b.id ? -1 : 1))
    .slice(0, DRONE_WORK.thinks);
  for (const d of waiting) {
    work.thinks++;
    think(d);
    d.nextThink = now + 250 + Math.floor(roll(d) * 150);
  }
  for (const d of alive) {
    const def = DRONES[d.type],
      target = current(d);
    if (d.intent === "wake") {
      if (now >= d.intentUntil) d.intent = "calm";
      continue;
    }
    fight(d, target);
    move(d, def, target);
  }
  // Bodies do not overlap: 20 drones are 190 cheap pairs.
  for (let i = 0; i < alive.length; i++)
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i]!,
        b = alive[j]!,
        need = DRONES[a.type].radiusM + DRONES[b.type].radiusM + 0.1;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        gap = Math.hypot(dx, dy);
      if (gap >= need) continue;
      const push = Math.min(0.12, (need - gap) / 2),
        ux = gap > 1e-6 ? dx / gap : 1,
        uy = gap > 1e-6 ? dy / gap : 0;
      a.x -= ux * push;
      a.y -= uy * push;
      b.x += ux * push;
      b.y += uy * push;
    }
  for (const d of alive)
    [d.x, d.y] = settleBody(model, d.x, d.y, DRONES[d.type].radiusM);
  return { drones, shots, work };

  function think(d: DroneState) {
    const def = DRONES[d.type];
    const known = current(d);
    // Nearest player, with a little loyalty so it does not flip between two.
    let target: DroneTarget | undefined,
      best = Infinity;
    for (const t of targets) {
      if (!permitted(d, t)) continue;
      const score =
        Math.hypot(t.x - d.x, t.y - d.y) - (t.id === d.targetId ? 4 : 0);
      if (score < best) {
        best = score;
        target = t;
      }
    }
    if (d.intent === "aim" || d.intent === "lock" || d.intent === "fire")
      target = known;
    d.targetId = target?.id ?? "";
    if (!target) {
      d.stance = "";
      d.ducked = false;
      if (search && d.behaviour !== "still")
        return lookFor(d, def, search.seek);
      d.goalX = d.x;
      d.goalY = d.y;
      if (search && roll(d) < 0.15) d.side = -d.side;
      return;
    }
    if (d.behaviour === "still") return;
    if (d.behaviour === "cover") return takeCover(d, def, target);
    const range = Math.hypot(target.x - d.x, target.y - d.y);
    const clear = sees(d.x, d.y, def.hoverM, target);
    if (clear === undefined) return;
    if (!clear || range > def.farM) {
      d.goalX = target.x;
      d.goalY = target.y;
      return;
    }
    const there = Math.hypot(d.goalX - d.x, d.goalY - d.y) < 0.4;
    const chasing = Math.hypot(d.goalX - target.x, d.goalY - target.y) < 1.5;
    if (!there && !chasing && roll(d) > 0.15) return;
    // Side-step across the line of fire, and drift toward the liked range.
    if (roll(d) < 0.35) d.side = -d.side;
    const toward = bearing(target.x - d.x, target.y - d.y);
    const closer =
      d.behaviour === "hunt" ? def.nearM : (def.nearM + def.farM) / 2;
    const step = Math.max(-2, Math.min(2.5, range - closer));
    for (const side of [d.side, -d.side]) {
      const [fx, fy] = beamDirection(toward),
        wide = 1.6 + roll(d) * 2;
      const [x, y] = settleBody(
        model,
        d.x + fy * side * wide + fx * step,
        d.y - fx * side * wide + fy * step,
        def.radiusM + 0.05,
      );
      if (
        goalFree(d, x, y) &&
        clearWalk(model, d.x, d.y, x, y, def.radiusM) &&
        sees(x, y, def.hoverM, target)
      ) {
        d.side = side;
        d.goalX = x;
        d.goalY = y;
        return;
      }
    }
  }

  /** Go to where somebody was last seen, or on a round from cover to cover. */
  function lookFor(
    d: DroneState,
    def: DroneDefinition,
    seek: DroneSearch["seek"],
  ) {
    if (roll(d) < 0.15) d.side = -d.side;
    if (seek) {
      const near = Math.hypot(seek.x - d.x, seek.y - d.y) < 2.5;
      d.goalX = near ? d.x : seek.x;
      d.goalY = near ? d.y : seek.y;
      return;
    }
    const there = Math.hypot(d.goalX - d.x, d.goalY - d.y) < 0.4;
    // It stands and looks round for a while before it walks on.
    if (!there || roll(d) > 0.12) return;
    const near = model.covers.filter(({ x, y }) => {
      const m = Math.hypot(x - d.x, y - d.y);
      return m > 4 && m < 16;
    });
    const to = near[Math.floor(roll(d) * near.length)];
    if (!to) return;
    const [x, y] = settleBody(model, to.x, to.y, def.radiusM + 0.05);
    if (goalFree(d, x, y)) [d.goalX, d.goalY] = [x, y];
  }

  function takeCover(d: DroneState, def: DroneDefinition, target: DroneTarget) {
    const busy =
      d.intent === "aim" || d.intent === "lock" || d.intent === "fire";
    if (busy) return;
    const arrived = Math.hypot(d.goalX - d.x, d.goalY - d.y) < 0.35;
    if (d.stance === "go" && !arrived && now < d.stanceUntil) return;
    if (d.stance === "go" && arrived) {
      d.stance = "hide";
      d.stanceUntil = now + 500 + roll(d) * 900;
    }
    if (d.stance === "hide") {
      const spot = model.covers.find(
        (c) => Math.abs(c.x - d.spotX) < 0.1 && Math.abs(c.y - d.spotY) < 0.1,
      );
      d.ducked = !!spot?.low;
      const open = sees(d.x, d.y, heightOf(d), target);
      if (open === undefined) return;
      if (!open && now < d.stanceUntil) return;
      if (!open && spot) {
        // Rise behind low cover, or lean out past the edge of a high one.
        const from: readonly (readonly [number, number])[] = spot.low
          ? [[spot.x, spot.y], ...spot.peeks]
          : spot.peeks;
        for (const [x, y] of from) {
          if (!goalFree(d, x, y)) continue;
          const view = sees(x, y, def.hoverM, target);
          if (view === undefined) return;
          if (!view) continue;
          d.stance = "peek";
          d.stanceUntil = now + def.aimMs + def.restMs + 900;
          d.ducked = false;
          d.goalX = x;
          d.goalY = y;
          return;
        }
      }
      // The spot no longer hides it, or shows it nothing: find another.
      findCover(d, def, target);
      return;
    }
    if (d.stance === "peek") {
      // Back behind it after the burst (`fight` ends the peek), or if nobody came.
      if (now < d.stanceUntil) return;
      if (roll(d) < 0.55) {
        d.stance = "go";
        d.stanceUntil = now + 4000;
        d.goalX = d.spotX;
        d.goalY = d.spotY;
        return;
      }
    }
    findCover(d, def, target);
  }

  function findCover(d: DroneState, def: DroneDefinition, target: DroneTarget) {
    const wide = def.radiusM > WIDE_BODY_M;
    const ranked = model.covers
      .map((c) => {
        const range = Math.hypot(c.x - target.x, c.y - target.y);
        return {
          c,
          score:
            Math.hypot(c.x - d.x, c.y - d.y) +
            Math.max(0, def.nearM - range) * 2 +
            // From cover to cover, not across the whole floor at once.
            Math.max(0, range - def.farM) * 0.6 +
            (c.x === d.spotX && c.y === d.spotY ? 6 : 0),
        };
      })
      .sort((a, b) => a.score - b.score);
    let tried = 0;
    for (const { c } of ranked) {
      if (++tried > 14) break;
      if (wide && settleBody(model, c.x, c.y, def.radiusM)[0] !== c.x) continue;
      if (!goalFree(d, c.x, c.y)) continue;
      const open = sees(c.x, c.y, def.hoverM * (c.low ? 0.45 : 1), target);
      if (open === undefined) break;
      if (open) continue;
      // It must be able to shoot from there too.
      let useful = false;
      for (const [x, y] of c.low ? [[c.x, c.y] as const, ...c.peeks] : c.peeks)
        if (sees(x, y, def.hoverM, target)) {
          useful = true;
          break;
        }
      if (!useful) continue;
      d.spotX = d.goalX = c.x;
      d.spotY = d.goalY = c.y;
      d.stance = "go";
      d.stanceUntil = now + 7000;
      d.ducked = false;
      return;
    }
    // Nothing near: come closer in the open and look again.
    d.stance = "";
    d.ducked = false;
    d.goalX = target.x;
    d.goalY = target.y;
  }

  function fight(d: DroneState, target: DroneTarget | undefined) {
    const def = DRONES[d.type];
    if (d.intent === "calm") {
      if (
        !target ||
        d.fire === "off" ||
        d.ducked ||
        now < d.nextShot ||
        (d.behaviour === "cover" && d.stance === "hide") ||
        // It shoots back on a long way, and saves the last metres for the dash.
        (d.behaviour === "cover" &&
          d.stance === "go" &&
          Math.hypot(d.goalX - d.x, d.goalY - d.y) < DASH_M)
      )
        return;
      const toward = bearing(target.x - d.x, target.y - d.y);
      if (
        Math.hypot(target.x - d.x, target.y - d.y) > def.rangeM ||
        apart(d.yaw, toward) > 0.4 ||
        !sees(d.x, d.y, def.hoverM, target)
      )
        return;
      d.intent = "aim";
      d.intentUntil = now + def.aimMs - def.lockMs;
      d.aim = d.yaw;
      return;
    }
    if (d.intent === "aim") {
      if (!target || !sees(d.x, d.y, def.hoverM, target)) {
        d.intent = "calm";
        d.nextShot = now + 350;
        return;
      }
      d.aim = turnTo(
        d.aim,
        bearing(target.x - d.x, target.y - d.y),
        def.turnRate * dt,
      );
      if (now >= d.intentUntil) {
        d.intent = "lock";
        d.intentUntil = now + def.lockMs;
      }
      return;
    }
    if (d.intent === "lock") {
      if (now < d.intentUntil) return;
      d.intent = "fire";
      d.shotsLeft = def.burst;
      d.nextShot = now;
    }
    if (d.intent !== "fire") return;
    // At most two shots of one drone in one step.
    for (let n = 0; n < 2 && d.shotsLeft > 0 && now >= d.nextShot; n++) {
      d.shotsLeft--;
      d.nextShot += def.cadenceMs;
      shoot(d, def);
    }
    if (target && d.shotsLeft > 0)
      d.aim = turnTo(
        d.aim,
        bearing(target.x - d.x, target.y - d.y),
        def.turnRate * 0.3 * dt,
      );
    if (d.shotsLeft > 0) return;
    d.intent = "calm";
    d.nextShot = now + def.restMs * (0.8 + roll(d) * 0.4);
    if (d.stance === "peek") {
      d.stanceUntil = now;
      d.nextThink = now;
    }
  }

  function shoot(d: DroneState, def: DroneDefinition) {
    const angle = d.aim + (roll(d) - 0.5) * 2 * def.spreadRad;
    const from: [number, number] = [d.x, d.y];
    work.rays++;
    // Down at somebody crouched, as far as the cover before them lets it.
    const target = current(d),
      rise = target?.crouched
        ? (aimAt(target) - MUZZLE_HEIGHT_M) /
          Math.max(1, Math.hypot(target.x - d.x, target.y - d.y))
        : 0;
    const wall = castPrefabBeam(
      model.beam,
      from,
      angle,
      def.rangeM,
      undefined,
      rise,
    );
    const player = castCharacterBeam(
      from,
      angle,
      wall.distanceM,
      (search?.bodies ?? targets).map((t) => ({
        ...t,
        topM: BODY_HEIGHT_M[t.crouched ? "crouched" : "standing"],
      })),
      undefined,
      rise,
    );
    // Another drone stops the shot and takes nothing.
    const friend = castDrones(
      from,
      angle,
      player?.distanceM ?? wall.distanceM,
      alive.filter((o) => o !== d),
      rise,
    );
    const end = friend ?? player ?? wall;
    const hit = friend ? undefined : player;
    d.shotSequence++;
    shots.push({
      droneId: d.id,
      sequence: d.shotSequence,
      angle,
      targetId: hit?.id ?? "",
      struck: !!friend || !!player || wall.kind !== "none",
      distanceM: end.distanceM,
      x: end.point[0],
      y: end.point[1],
      damage: hit
        ? def.damage *
          levelDamage(d.level) *
          (d.fire === "training" ? TRAINING_DAMAGE : 1)
        : 0,
    });
  }

  function move(
    d: DroneState,
    def: DroneDefinition,
    target: DroneTarget | undefined,
  ) {
    const aiming =
      d.intent === "aim" || d.intent === "lock" || d.intent === "fire";
    const left = Math.hypot(d.goalX - d.x, d.goalY - d.y);
    let toward: number | undefined;
    if (left > 0.05) {
      let x = d.goalX,
        y = d.goalY;
      if (!clearWalk(model, d.x, d.y, x, y, def.radiusM)) {
        const field = flood(model, x, y, def.radiusM > WIDE_BODY_M, work);
        const next = field && downhill(model, field, d.x, d.y);
        if (next) [x, y] = next;
        else x = NaN;
      }
      if (Number.isFinite(x)) {
        const gap = Math.hypot(x - d.x, y - d.y),
          speed =
            def.speed *
            (aiming
              ? def.aimSpeed
              : search && !target && !search.seek
                ? SEARCH_SPEED
                : 1),
          go = Math.min(gap, speed * dt);
        toward = bearing(x - d.x, y - d.y);
        if (gap > 1e-6) {
          d.x += ((x - d.x) / gap) * go;
          d.y += ((y - d.y) / gap) * go;
        }
      }
    }
    // Face the line of fire, then the player, then the way ahead.
    const face = aiming
      ? d.aim
      : target
        ? bearing(target.x - d.x, target.y - d.y)
        : toward;
    if (face !== undefined) d.yaw = turnTo(d.yaw, face, def.turnRate * dt);
    else if (search) d.yaw = turnTo(d.yaw, d.yaw + d.side, LOOK_TURN * dt);
  }
}
