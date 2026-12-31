/**
 * One sight rule for everybody who watches (#728): station drones, the Common
 * Watch, security cameras and people behind counters. Pure: the caller knows who
 * stands where and what is solid. What follows from being noticed is the
 * watcher's own rule and not decided here.
 *
 * A watcher sees a body inside a range and an angle round its look direction, or
 * close by on any side, when nothing solid is in between. Seeing is not yet
 * noticing: that takes a moment, longer far away and for somebody who hides.
 * Watchers who talk to each other are one group and notice together.
 * All numbers are provisional.
 */
import { CROUCHED_AIM_M, MUZZLE_HEIGHT_M } from "./body";
import { castPrefabBeam, type PrefabBeamModel } from "./prefab-beam";
import { bearing } from "./station-arena";

export interface SightProfile {
  rangeM: number;
  /** Half of the angle seen, round the look direction. */
  halfAngle: number;
  /** Seen on every side within this distance. */
  nearM: number;
  /** Nothing is seen closer than this: right below a camera. */
  blindM?: number;
  /** Height of the eye above the floor. */
  eyeM: number;
  /** Seconds to notice somebody who walks upright, close by. */
  noticeS: number;
  /** A thing on a wall: how much damage breaks it, and when a new one hangs. */
  health?: number;
  repairMs?: number;
  /** It turns after somebody this fast (radians a second), this far to each side
   * of its wall, and looks at the place it lost them for this long. */
  turnRate?: number;
  turnLimit?: number;
  holdMs?: number;
}
const deg = Math.PI / 180;
const drone = (
  rangeM: number,
  halfDeg: number,
  eyeM: number,
): SightProfile => ({
  rangeM,
  halfAngle: halfDeg * deg,
  nearM: 3,
  eyeM,
  noticeS: 0.4,
});
export const SIGHT = {
  scout: drone(34, 65, 1.25),
  trooper: drone(34, 55, 1.18),
  shield: drone(28, 50, 1.1),
  sniper: drone(60, 28, 1.28),
  brute: drone(26, 45, 1.22),
  patrol: { ...drone(18, 55, 1.18), nearM: 2.5, noticeS: 1 },
  camera: {
    rangeM: 14,
    halfAngle: 32 * deg,
    nearM: 0,
    blindM: 1.2,
    eyeM: 2.7,
    noticeS: 1.6,
    health: 30,
    repairMs: 10 * 60_000,
    turnRate: 75 * deg,
    turnLimit: 80 * deg,
    holdMs: 4_000,
  },
  /** Somebody of the station whom the plan gave eyes; range and angle are their own. */
  guard: { rangeM: 14, halfAngle: 60 * deg, nearM: 2, eyeM: 1.6, noticeS: 1 },
  keeper: { rangeM: 10, halfAngle: 80 * deg, nearM: 2, eyeM: 1.6, noticeS: 1 },
} satisfies Record<string, SightProfile>;
export type SightKind = keyof typeof SIGHT;
const profile = (kind: SightKind): SightProfile => SIGHT[kind];

/** What a line of sight must reach: the chest, as shots do. */
export const STANDING_M: number = MUZZLE_HEIGHT_M;
export const CROUCHED_M: number = CROUCHED_AIM_M;

export interface Conduct {
  crouched?: boolean;
  running?: boolean;
  /** A weapon raised. */
  armed?: boolean;
  /** Fired in the last second: "loud", or "quiet" with a silenced gun. */
  fired?: "loud" | "quiet";
  dark?: boolean;
  /** A lamp on the helmet or the gun shines. */
  lamp?: boolean;
  /** Share taken off by what they wear, 0..1. */
  hidden?: number;
}
/** How much somebody stands out: 1 walks upright in the light. It scales both
 * the distance they are seen at and the speed they are noticed with. */
export function conspicuous(b: Conduct): number {
  const still =
    (b.crouched ? 0.5 : b.running ? 1.4 : 1) *
    // Whoever carries a light into the dark stands out more there than in a lit room.
    (b.lamp ? (b.dark ? 1.5 : 1.1) : b.dark ? 0.55 : 1) *
    (1 - Math.max(0, Math.min(0.6, b.hidden ?? 0))) *
    (b.armed ? 1.25 : 1);
  // A muzzle flash shows from anywhere the eye reaches, in the dark even better.
  const shot = b.fired === "loud" ? 2.5 : b.fired === "quiet" ? 1.2 : 0;
  return Math.max(still, shot);
}

export interface Watcher {
  id: string;
  kind: SightKind;
  x: number;
  y: number;
  /** Aim angle: 0 north, clockwise. */
  yaw: number;
  /** In place of what this kind of watcher has. */
  own?: Pick<SightProfile, "rangeM" | "halfAngle">;
}
export interface SeenBody {
  x: number;
  y: number;
  heightM: number;
  /** From `conspicuous`. */
  shows: number;
}
export const angleApart = (a: number, b: number) =>
  Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** How far this eye sees somebody who stands out that much. */
export const sightRange = (p: SightProfile, shows: number) =>
  p.rangeM * Math.max(0.3, Math.min(1.25, shows));

/** 0 outside the seen area, else 0.2 at its far end up to 1. No walls yet. */
export function inView(watcher: Watcher, body: SeenBody): number {
  const p = { ...profile(watcher.kind), ...watcher.own },
    dx = body.x - watcher.x,
    dy = body.y - watcher.y,
    d = Math.hypot(dx, dy);
  if (d < (p.blindM ?? 0)) return 0;
  if (d <= p.nearM) return 1;
  const far = sightRange(p, body.shows);
  if (d > far) return 0;
  const off = angleApart(bearing(dx, dy), watcher.yaw);
  if (off > p.halfAngle) return 0;
  // The corner of the eye notices less.
  return (1 - (0.8 * d) / far) * (off > p.halfAngle * 0.75 ? 0.6 : 1);
}
/** Nothing solid between an eye and a body. */
export function clearLine(
  beam: PrefabBeamModel,
  from: { x: number; y: number },
  eyeM: number,
  to: { x: number; y: number },
  bodyM: number,
) {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return (
    (d < 0.05 && (!beam.groups?.length || Math.abs(bodyM - eyeM) < 0.05)) ||
    castPrefabBeam(
      beam,
      [from.x, from.y],
      bearing(to.x - from.x, to.y - from.y),
      Math.max(d, 1e-6),
      eyeM,
      (bodyM - eyeM) / Math.max(d, 1e-6),
      { ignoreGlass: true },
    ).kind === "none"
  );
}

export interface Sighting {
  watcher: Watcher;
  /** Share of full attention a second: 1 notices in a second. */
  rate: number;
}
/** The watcher of a group who sees a body best. Lines are tried from the best
 * eye down, so a body in plain view costs one line. */
export function bestSighting(
  watchers: readonly Watcher[],
  body: SeenBody,
  line: (watcher: Watcher, body: SeenBody) => boolean,
): Sighting | undefined {
  return watchers
    .map((watcher) => ({
      watcher,
      rate: (inView(watcher, body) * body.shows) / SIGHT[watcher.kind].noticeS,
    }))
    .filter(({ rate }) => rate > 0)
    .sort((a, b) => b.rate - a.rate || (a.watcher.id < b.watcher.id ? -1 : 1))
    .find(({ watcher }) => line(watcher, body));
}

// --------------------------------------------------------------------- noticing

export type NoticeStage = "unaware" | "suspicious" | "alerted";
/** What one group knows of one person. Attention runs on from here by itself, so
 * it is only written when its course changes. */
export interface Notice {
  level: number;
  /** Share a second while seen. */
  rate: number;
  atMs: number;
  seen: boolean;
  alerted: boolean;
  /** Where the group last saw them. Live only while `seen`. */
  x: number;
  y: number;
}
export interface Memory {
  /** After losing sight, attention stays for this long and then falls. */
  holdMs: number;
  forgetMs: number;
}
export const MEMORY = {
  /** Drones that fight: they hear you behind your cover for a while. */
  arena: { holdMs: 4_000, forgetMs: 6_000 },
  security: { holdMs: 2_000, forgetMs: 6_000 },
} as const satisfies Record<string, Memory>;
const SUSPICIOUS = 0.25;

export function noticeLevel(n: Notice, memory: Memory, now: number): number {
  const ms = Math.max(0, now - n.atMs);
  return n.seen
    ? Math.min(1, n.level + (n.rate * ms) / 1000)
    : Math.max(0, n.level - Math.max(0, ms - memory.holdMs) / memory.forgetMs);
}
export function noticeStage(
  n: Notice | undefined,
  memory: Memory,
  now: number,
): NoticeStage {
  const level = n ? noticeLevel(n, memory, now) : 0;
  return n?.alerted && level >= 0.5
    ? "alerted"
    : level >= SUSPICIOUS
      ? "suspicious"
      : "unaware";
}
/** The group still knows where the person is, seen or not. */
export const knowsWhere = (n: Notice, memory: Memory, now: number) =>
  n.alerted && (n.seen || now - n.atMs < memory.holdMs);

/** Steps of two, so that a walk through a view changes the course seldom. */
const course = (rate: number) =>
  2 ** Math.max(-3, Math.min(3, Math.round(Math.log2(rate))));

/**
 * One look of a group at one person. Returns the same object while nothing
 * changes its course, and undefined once the person is forgotten.
 */
export function look(
  old: Notice | undefined,
  /** From `bestSighting`; 0 when nobody sees them. */
  rate: number,
  at: { x: number; y: number },
  memory: Memory,
  now: number,
): Notice | undefined {
  const level = old ? noticeLevel(old, memory, now) : 0;
  if (rate > 0) {
    const next = course(rate),
      alerted =
        level >= 1 || (!!old && noticeStage(old, memory, now) === "alerted");
    if (old?.seen && old.alerted === alerted && (alerted || old.rate === next))
      return old;
    return {
      level: alerted ? 1 : level,
      rate: next,
      atMs: now,
      seen: true,
      alerted,
      x: at.x,
      y: at.y,
    };
  }
  if (!old || level <= 0) return undefined;
  if (!old.seen) return old;
  return { ...old, level, atMs: now, seen: false, x: at.x, y: at.y };
}
/** A shot or a blow says at once that somebody is there. */
export const startled = (
  at: { x: number; y: number },
  now: number,
): Notice => ({
  level: 1,
  rate: 1,
  atMs: now,
  seen: false,
  alerted: true,
  x: at.x,
  y: at.y,
});

// --------------------------------------------------------------------- cameras

export interface CameraSwing {
  /** Middle of the swing, aim angle. */
  yaw: number;
  /** Half of the swing. */
  swing: number;
  /** One way and back. */
  periodMs: number;
}
/** Where a camera looks: over to one side, a rest, and back. The same on server
 * and client from the clock alone, so that a camera costs no rows. */
export function cameraYaw(c: CameraSwing, now: number): number {
  const t = (((now % c.periodMs) + c.periodMs) % c.periodMs) / c.periodMs,
    // 0..1..0, with a rest of a tenth of the period at both ends.
    way = Math.min(
      1,
      Math.max(0, (0.5 - Math.abs(t * 2 - 1) / 2 - 0.05) / 0.4),
    );
  return c.yaw + c.swing * (2 * way - 1);
}

// ----------------------------------------------------------------- the seen area

/** What the line of a ray can meet at all: every look along it asks only this. */
function onRay(
  beam: PrefabBeamModel,
  [x, y]: readonly [number, number],
  angle: number,
): PrefabBeamModel {
  const dx = Math.sin(angle),
    dy = Math.cos(angle),
    side = (p: readonly number[]) => (p[0]! - x) * dy - (p[1]! - y) * dx,
    cut = (points: readonly (readonly number[])[]) => {
      const sides = points.map(side);
      return Math.min(...sides) <= 1e-6 && Math.max(...sides) >= -1e-6;
    };
  const groups = beam.groups
    ?.filter(({ bounds: [bx, by, bX, bY] }) =>
      cut([
        [bx, by],
        [bX, by],
        [bX, bY],
        [bx, bY],
      ]),
    )
    .map((group) => ({
      bounds: group.bounds,
      objects: group.objects.filter(({ polygon }) => cut(polygon)),
    }))
    .filter(({ objects }) => objects.length > 0);
  return {
    ...beam,
    segments: beam.segments.filter(({ a, b }) => cut([a, b])),
    objects: beam.objects.filter(({ polygon }) => cut(polygon)),
    groups: groups?.length ? groups : undefined,
  };
}
/**
 * How far an eye sees bodies in a fan, for the picture on the floor: one byte
 * for each step out along each ray, 1 where a body of that height is in view. It
 * asks the same line as the rule, so the picture can never promise other cover.
 */
export function seenFan(
  beam: PrefabBeamModel,
  eye: { x: number; y: number; eyeM: number },
  fan: {
    from: number;
    to: number;
    rays: number;
    steps: number;
    rangeM: number;
  },
  bodyM: number,
): Uint8Array {
  const { rays, steps, from, to, rangeM } = fan,
    out = new Uint8Array(rays * steps);
  for (let r = 0; r < rays; r++) {
    const angle = from + ((to - from) * r) / Math.max(1, rays - 1);
    const near = onRay(beam, [eye.x, eye.y], angle),
      // Only full-height opaque walls/closed doors end a ray for good; low cover,
      // overhead stairs/gantries and broken windows let downward sight lines pass.
      // Use centerline distance (halfM: 0) so grazing rays match clearLine's t < d test.
      wall = castPrefabBeam(
        {
          ...near,
          segments: near.segments
            .filter((s) => !s.brokenWindow)
            .map((s) => ({ ...s, halfM: 0 })),
          objects: [],
          groups: undefined,
        },
        [eye.x, eye.y],
        angle,
        rangeM,
        eye.eyeM,
        0,
        { ignoreGlass: true },
      ).distanceM;
    for (let s = 0; s < steps; s++) {
      const d = ((s + 0.5) * rangeM) / steps;
      if (d > wall + 0.01) break;
      const hit = castPrefabBeam(
        near,
        [eye.x, eye.y],
        angle,
        d,
        eye.eyeM,
        (bodyM - eye.eyeM) / d,
        { ignoreGlass: true },
      );
      if (hit.kind === "none") out[r * steps + s] = 1;
    }
  }
  return out;
}
