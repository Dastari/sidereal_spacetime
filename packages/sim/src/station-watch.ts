/**
 * The Common Watch on a station: pure rules. The world adapter reads rows, asks
 * these functions and writes rows.
 *
 * Hold fire is the basic rule (owner decision 2026-12-23): nobody is shot for
 * walking somewhere, for a drawn weapon or for the colours they wear. The first
 * attack brings a warning. Only somebody who attacks again after the warning, or
 * keeps shooting at a person, is answered with fire. Provisional numbers.
 */
import type { StationRect } from "@sidereal/content/station-plan";
import type { WatchBeat } from "@sidereal/content/station-watch";
import { DRONES, stepDrones, turnTo } from "./drones";
import type { DroneState, DroneStep, DroneTarget } from "./drones";
import {
  bearing,
  clearWalk,
  droneFloor,
  type ArenaModel,
  type ArenaObstacle,
} from "./station-arena";
import {
  rectsWithout,
  stationToWing,
  STATION_WALL_HALF_M,
  type CompiledStation,
} from "./station-structure";

/** How long the warning stands before an attack on a drone is answered. */
export const WATCH_WARN_MS = 4_000;
/** Shots this soon after the first belong to it: nobody can stop faster. */
export const WATCH_BURST_MS = 1_000;
/** Without any harm for this long, fire stops and the warning comes back. */
export const WATCH_CALM_MS = 10_000;
/** Whoever was hit first in this time defends themselves and is no attacker. */
export const WATCH_DEFENCE_MS = 20_000;
/** A new drone takes over from a destroyed one after this long. */
export const WATCH_RETURN_MS = 45_000;
const PATROL_SPEED = 1.3;
/** A drone that warns stops this far from the person. */
const WARN_RANGE_M = 4.5;

export type WatchStage = "" | "warned" | "answered";
/** What the Watch holds against one person. "" is nothing. */
export interface WatchCase {
  stage: WatchStage;
  /** When this stage began. */
  sinceMs: number;
  /** The last harm. 0 when they are only warned to behave: nobody was hurt. */
  harmMs: number;
}
export const NO_CASE: WatchCase = { stage: "", sinceMs: 0, harmMs: 0 };

/** Somebody did damage that was not self-defence. */
export function watchHarm(
  old: WatchCase,
  against: "person" | "drone",
  now: number,
): WatchCase {
  // A warning for something else does not make a first attack the second one.
  if (!old.stage || !old.harmMs)
    return { stage: "warned", sinceMs: now, harmMs: now };
  const wait = against === "person" ? WATCH_BURST_MS : WATCH_WARN_MS;
  if (old.stage === "warned" && now - old.sinceMs >= wait)
    return { stage: "answered", sinceMs: now, harmMs: now };
  return { ...old, harmMs: now };
}
/** A warning without any harm, for a weapon that stays raised. It never brings fire nearer, and
 * a case with harm stays as it is. */
export const watchWarns = (old: WatchCase, now: number): WatchCase =>
  old.harmMs ? old : { stage: "warned", sinceMs: now, harmMs: 0 };
/** Time passes: fire turns back into a warning and the warning into nothing. */
export function watchCalms(old: WatchCase, now: number): WatchCase {
  if (old.stage === "answered" && now - old.harmMs >= WATCH_CALM_MS)
    return { ...old, stage: "warned", sinceMs: now };
  if (
    old.stage === "warned" &&
    now - Math.max(old.sinceMs, old.harmMs) >= WATCH_CALM_MS
  )
    return NO_CASE;
  return old;
}

/** The rooms of a beat as one floor for drones. Doors out of it are walls to
 * them, open or not, so they never leave and never shoot into another room. */
export function compileBeat(
  station: CompiledStation,
  beat: WatchBeat,
): ArenaModel {
  const rooms = beat.rooms.map((id) => station.rooms.get(id)!),
    deck = station.decks.get(beat.deck)!,
    wing = station.plan.wings.find(({ id }) => id === beat.wing)!;
  const rects = rooms.map(({ rect }) => rect);
  const bounds: StationRect = [
    // The grid of the floor is one of whole metres.
    Math.floor(Math.min(...rects.map((r) => r[0]))),
    Math.floor(Math.min(...rects.map((r) => r[1]))),
    Math.ceil(Math.max(...rects.map((r) => r[2]))),
    Math.ceil(Math.max(...rects.map((r) => r[3]))),
  ];
  const box = (points: readonly (readonly [number, number])[], grow = 0) => {
    const at = points.map((p) => stationToWing(wing, [p[0], p[1]])),
      xs = at.map(([x]) => x),
      ys = at.map(([, y]) => y);
    return [
      Math.min(...xs) - grow,
      Math.min(...ys) - grow,
      Math.max(...xs) + grow,
      Math.max(...ys) + grow,
    ] as StationRect;
  };
  const solid = (
    id: string,
    rect: StationRect,
    heightM = 3,
  ): ArenaObstacle => ({
    id,
    kind: "cover",
    rect,
    heightM,
    material: "metal",
  });
  const obstacles = [
    ...rectsWithout(bounds, rects).map((rect, i) => solid(`beyond:${i}`, rect)),
    ...deck.walls
      .filter(
        (w) =>
          w.wing === wing.id && w.rooms.every((r) => beat.rooms.includes(r!)),
      )
      .map((w) => solid(w.id, box([w.a, w.b], STATION_WALL_HALF_M))),
    ...deck.blockers
      .filter((b) => beat.rooms.includes(b.room))
      .map((b) => solid(b.id, box(b.polygon), b.heightM)),
  ];
  return droneFloor(
    {
      id: `${station.plan.id}@${station.plan.revision}:watch:${beat.id}`,
      wing: wing.id,
      deck: beat.deck,
      roomId: beat.rooms[0]!,
      rect: bounds,
    },
    obstacles,
    // New drones start on the round, as far apart as it allows.
    beat.drones.map(
      (_, i) =>
        beat.round[Math.floor((i * beat.round.length) / beat.drones.length)]!,
    ),
  );
}

/**
 * One step of a patrol. Everybody it is told of is on its floor, alive, and known
 * to the Watch right now (`watch-sight.ts`); people who are down are never in a
 * list. Being noticed alone only makes a drone stop and look.
 */
export function stepPatrol(
  model: ArenaModel,
  beat: WatchBeat,
  before: readonly DroneState[],
  people: {
    warned: readonly DroneTarget[];
    answered: readonly DroneTarget[];
    /** Noticed, and nothing is held against them. */
    noticed?: readonly DroneTarget[];
    /** Where somebody wanted was last seen. */
    seek?: { x: number; y: number; reach?: number };
    /** Where a shot was heard in its rooms. */
    heard?: { x: number; y: number };
  },
  now: number,
  dtMs: number,
): DroneStep {
  const { warned, answered } = people;
  if (answered.length)
    return stepDrones(
      model,
      before.map((d) => ({
        ...d,
        behaviour: "strafe",
        fire: "full",
        nextThink: Math.min(d.nextThink, now + 400),
      })),
      answered,
      now,
      dtMs,
    );
  const facing = new Map<string, number>();
  const { noticed = [], seek, heard } = people;
  // One drone looks at each of them, the other goes on with its round.
  const looks = new Map<string, DroneTarget>();
  for (const person of noticed) {
    const free = before.filter((o) => o.intent !== "dead" && !looks.has(o.id)),
      one = nearest(person, free);
    if (one) looks.set(one.id, person);
  }
  // One goes there. The other goes on with its round.
  const goes =
    heard &&
    nearest(
      heard,
      before.filter((o) => o.intent !== "dead" && !looks.has(o.id)),
    )?.id;
  const drones = before.map((old): DroneState => {
    if (old.intent === "dead" || old.intent === "wake") return old;
    const d: DroneState = {
      ...old,
      // Whatever it was about to do, it stops.
      intent: "calm",
      targetId: "",
      shotsLeft: 0,
      ducked: false,
      stance: "",
      fire: "off",
      // Nobody to fight, so `stepDrones` only flies it to its goal.
      nextThink: now + 1e6,
    };
    const person = nearest(d, warned);
    if (person) {
      const range = Math.hypot(person.x - d.x, person.y - d.y),
        // One drone comes and warns, the other looks on from where it is.
        comes = nearest(
          person,
          before.filter((o) => o.intent !== "dead"),
        );
      facing.set(d.id, bearing(person.x - d.x, person.y - d.y));
      const near = comes?.id !== d.id || range <= WARN_RANGE_M;
      d.goalX = near ? d.x : person.x;
      d.goalY = near ? d.y : person.y;
      return d;
    }
    const seen = looks.get(d.id);
    if (seen && !seek) {
      facing.set(d.id, bearing(seen.x - d.x, seen.y - d.y));
      d.goalX = d.x;
      d.goalY = d.y;
      return d;
    }
    const there = seek ?? (d.id === goes ? heard : undefined);
    if (there) {
      const near =
        Math.hypot(there.x - d.x, there.y - d.y) < (seek?.reach ?? 2.5);
      d.goalX = near ? d.x : there.x;
      d.goalY = near ? d.y : there.y;
      // There, it looks round on the spot.
      if (near) facing.set(d.id, d.yaw + 1);
      return d;
    }
    const { round } = beat;
    let at = round.findIndex(
      ([x, y]) => Math.abs(x - d.spotX) < 0.1 && Math.abs(y - d.spotY) < 0.1,
    );
    if (at < 0)
      at = round.reduce(
        (best, [x, y], i) =>
          Math.hypot(x - d.x, y - d.y) <
          Math.hypot(round[best]![0] - d.x, round[best]![1] - d.y)
            ? i
            : best,
        0,
      );
    if (Math.hypot(round[at]![0] - d.x, round[at]![1] - d.y) < 0.4)
      at = (at + 1) % round.length;
    [d.spotX, d.spotY] = round[at]!;
    const dx = d.spotX - d.x,
      dy = d.spotY - d.y,
      gap = Math.hypot(dx, dy),
      step = Math.min(gap, (PATROL_SPEED * dtMs) / 1000);
    // Slowly along the round; back to it round obstacles at full speed.
    const free = clearWalk(
      model,
      d.x,
      d.y,
      d.spotX,
      d.spotY,
      DRONES[d.type].radiusM,
    );
    d.goalX = free ? d.x + (dx / gap) * step : d.spotX;
    d.goalY = free ? d.y + (dy / gap) * step : d.spotY;
    return d;
  });
  const step = stepDrones(model, drones, [], now, dtMs);
  for (const d of step.drones) {
    const toward = facing.get(d.id),
      old = before.find(({ id }) => id === d.id)!;
    if (toward !== undefined)
      d.yaw = turnTo(old.yaw, toward, (DRONES[d.type].turnRate * dtMs) / 1000);
  }
  return step;
}
const nearest = <T extends { x: number; y: number }>(
  from: { x: number; y: number },
  list: readonly T[],
) =>
  list.reduce<T | undefined>(
    (best, p) =>
      !best ||
      Math.hypot(p.x - from.x, p.y - from.y) <
        Math.hypot(best.x - from.x, best.y - from.y)
        ? p
        : best,
    undefined,
  );

/** What the lamps on a drone's back say. While it aims they are steady blue, so
 * that red on a drone always and only means that it fires. */
export const watchSignal = (
  intent: string,
  alarm: boolean,
): "off" | "patrol" | "alarm" | "aim" =>
  intent === "dead"
    ? "off"
    : intent === "aim" || intent === "lock" || intent === "fire"
      ? "aim"
      : alarm
        ? "alarm"
        : "patrol";
