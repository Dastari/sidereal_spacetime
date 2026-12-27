/**
 * Work on the drone patrols of a station in developer mode (#876): what a list may say about one, and
 * whether its drones can fly the round on this layout. Pure; client and server run the same rules.
 */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import type { WatchBeat } from "@sidereal/content/station-watch";
import { DRONES, DRONE_TYPES, MAX_DRONE_LEVEL, type DroneType } from "./drones";
import { clearWalk, inArena, type ArenaModel } from "./station-arena";
import { compileBeat } from "./station-watch";
import type { CompiledStation } from "./station-structure";

export const BEAT_LIMITS = {
  /** Patrols of a station, and their drones together. */
  // Leave three custom rounds beside Keystone's eight, with the same drone cap.
  beats: 11,
  together: 16,
  drones: [1, 6],
  level: [1, MAX_DRONE_LEVEL],
  rooms: [1, 8],
  corners: [2, 24],
} as const;

const refuse = (why: string): never => {
  throw new Error(why);
};
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const id = (v: unknown, label: string) =>
  typeof v === "string" && ID_RE.test(v) ? v : refuse(`Invalid ${label}`);
const whole = (
  v: unknown,
  label: string,
  [least, most]: readonly [number, number],
) =>
  Number.isInteger(v) && (v as number) >= least && (v as number) <= most
    ? (v as number)
    : refuse(`${label} must be from ${least} to ${most}`);
function some<T>(
  v: unknown,
  label: string,
  [least, most]: readonly [number, number],
  read: (one: unknown) => T,
): T[] {
  if (!Array.isArray(v) || v.length < least || v.length > most)
    return refuse(`A patrol has ${least} to ${most} ${label}`);
  return (v as unknown[]).map(read);
}
const point = (v: unknown): StationPoint => {
  const [x, y] = Array.isArray(v) && v.length === 2 ? (v as unknown[]) : [];
  return typeof x === "number" &&
    typeof y === "number" &&
    Math.abs(x) < 1e4 &&
    Math.abs(y) < 1e4
    ? [Number(x.toFixed(2)), Number(y.toFixed(2))]
    : refuse("Invalid corner of a round");
};
export function readBeat(v: unknown): WatchBeat {
  const r =
      v && typeof v === "object" && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : refuse("Invalid patrol"),
    rooms = some(r.rooms, "rooms", BEAT_LIMITS.rooms, (one) => id(one, "room"));
  if (new Set(rooms).size < rooms.length)
    refuse("A patrol has every room once");
  return {
    id: id(r.id, "patrol ID"),
    wing: id(r.wing, "wing"),
    deck: whole(r.deck, "The deck", [0, 20]),
    rooms,
    drones: some(
      r.drones,
      "drones",
      BEAT_LIMITS.drones,
      (one) =>
        DRONE_TYPES.find((type) => type === one) ??
        refuse("Unknown type of drone"),
    ),
    level: whole(r.level, "The level", BEAT_LIMITS.level),
    round: some(r.round, "corners", BEAT_LIMITS.corners, point),
  };
}
export function readBeats(v: unknown): WatchBeat[] {
  if (!Array.isArray(v) || v.length > BEAT_LIMITS.beats)
    return refuse(`A station has at most ${BEAT_LIMITS.beats} patrols`);
  return (v as unknown[]).map(readBeat);
}
/** What a patrol is called for whoever designs it: by its first room. */
export const beatName = (
  plan: Pick<StationPlan, "rooms">,
  { rooms }: WatchBeat,
) =>
  `Patrol of ${plan.rooms.find(({ id }) => id === rooms[0])?.name ?? rooms[0]}`;

/** Why these patrols cannot be on one station, or undefined. */
export function beatsRefused(beats: readonly WatchBeat[]): string | undefined {
  if (beats.length > BEAT_LIMITS.beats)
    return `A station has at most ${BEAT_LIMITS.beats} patrols`;
  if (new Set(beats.map(({ id }) => id)).size < beats.length)
    return "Two patrols have the same ID";
  if (beats.flatMap(({ drones }) => drones).length > BEAT_LIMITS.together)
    return `The patrols of a station have at most ${BEAT_LIMITS.together} drones together`;
  return undefined;
}
const reasons = new WeakMap<
  CompiledStation,
  WeakMap<WatchBeat, { why?: string }>
>();
/** Why the drones of this patrol cannot fly their round on this layout, or undefined. The answer for
 * one patrol is kept, because it is asked again for every picture of the editor. */
export function beatBlocked(
  station: CompiledStation,
  beat: WatchBeat,
): string | undefined {
  let known = reasons.get(station);
  if (!known) reasons.set(station, (known = new WeakMap()));
  let found = known.get(beat);
  if (!found) known.set(beat, (found = { why: whyBlocked(station, beat) }));
  return found.why;
}
function whyBlocked(
  station: CompiledStation,
  beat: WatchBeat,
): string | undefined {
  if (!station.plan.wings.some(({ id }) => id === beat.wing))
    return "the wing is not there any more";
  for (const id of beat.rooms) {
    const room = station.rooms.get(id);
    if (!room) return `the room ${id} is not there any more`;
    if (room.deck !== beat.deck || room.wing !== beat.wing)
      return `${room.name} is on another deck or in another wing`;
  }
  const model = compileBeat(station, beat),
    widest = Math.max(
      ...beat.drones.map((type) => DRONES[type as DroneType].radiusM),
    ),
    { round } = beat;
  for (const [i, at] of round.entries())
    if (!stands(model, at, widest))
      return `corner ${i + 1} is outside its rooms or too near something`;
  for (const [i, [x, y]] of round.entries()) {
    const next = (i + 1) % round.length,
      [nx, ny] = round[next]!;
    if (!clearWalk(model, x, y, nx, ny, widest))
      return `something is in the way from corner ${i + 1} to ${next + 1}`;
  }
  return undefined;
}
const stands = (model: ArenaModel, [x, y]: StationPoint, radiusM: number) =>
  inArena(model, x, y) &&
  // A step on the spot asks for the same room as a step anywhere else.
  clearWalk(model, x, y, x + 0.01, y, radiusM);

/** Room on both sides of a new patrol, so that a larger drone can take its place. */
const EASY_M = 0.8;
/** The shortest way that is worth flying. */
const SHORT_M = 3;
/** A first round for a new patrol: from the place that was pointed at straight to the far end of the
 * room and back. Undefined when a drone has no room there. */
export function firstRound(
  station: CompiledStation,
  beat: Omit<WatchBeat, "round">,
  at: StationPoint,
): StationPoint[] | undefined {
  const model = compileBeat(station, { ...beat, round: [at] });
  if (!stands(model, at, EASY_M)) return undefined;
  const [x0, y0, x1, y1] = model.rect;
  let best: StationPoint | undefined,
    far = SHORT_M;
  for (let x = Math.ceil(x0); x <= x1; x++)
    for (let y = Math.ceil(y0); y <= y1; y++) {
      const m = Math.hypot(x - at[0], y - at[1]);
      if (
        m > far &&
        stands(model, [x, y], EASY_M) &&
        clearWalk(model, at[0], at[1], x, y, EASY_M)
      )
        [best, far] = [[x, y], m];
    }
  return best && [at, best];
}
