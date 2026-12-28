/**
 * What somebody inside a ship notices of a fight outside: the floor jumps away from a hit, dust comes down
 * and sparks jump from the wall it struck, and where a room is open to space its air rushes out of the hole.
 * It lends the pools of the weapon effects, so nothing is built when the first shot lands.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { WallQuery } from "./hit-surface";
import type { Blow } from "./ship-activation";
import { Shape } from "./weapon-feel/batch";
import { Fade, type EffectKit } from "./weapon-feel/player";

type XY = readonly [x: number, y: number];
/** A hole that air goes through now, in the frame of the ship. */
export interface Leak {
  at: XY;
  /** The middle of the room that loses it. */
  from: XY;
  /** 1 as much as an open hatch. */
  strong: number;
}

/** The floor swings this often a second, and loses most of it with each swing. */
const SWING = 2 * Math.PI * 4.6,
  LOSS = 0.34,
  STEP_S = 0.004,
  /** Metres of a medium shell, and no more than this whatever comes together. */
  PUSH_M = 0.13,
  MOST_M = 0.24,
  /** What a shield lets through. */
  THROUGH_SHIELD = 0.28;
/** Dust and air are seen from this near. */
const DUST_M = 11,
  AIR_M = 13,
  MOST_LEAKS = 3,
  CEILING_M = 2.25;
const DUST = Color3.FromHexString("#b9b1a2"),
  ARC = Color3.FromHexString("#ffc069"),
  AIR = Color3.FromHexString("#dcecf5");

export function createCabinBlows(kit: EffectKit, wall?: WallQuery) {
  const { add, some, spread, random } = kit;
  let x = 0,
    y = 0,
    vx = 0,
    vy = 0,
    air = 0;
  const offset = { x: 0, y: 0 };

  function push({ dx, dy, strong, shield }: Blow) {
    const l = Math.hypot(dx, dy);
    if (!l) return;
    const v = PUSH_M * SWING * 1.5 * strong * (shield ? THROUGH_SHIELD : 1),
      most = MOST_M * SWING * 1.5;
    vx += (dx / l) * v;
    vy += (dy / l) * v;
    const now = Math.hypot(vx, vy);
    if (now > most) {
      vx *= most / now;
      vy *= most / now;
    }
  }
  function swing(dt: number) {
    if (!x && !y && !vx && !vy) return false;
    for (let left = Math.min(dt, 0.25); left > 0; left -= STEP_S) {
      const t = Math.min(STEP_S, left);
      vx -= (SWING * SWING * x + 2 * LOSS * SWING * vx) * t;
      vy -= (SWING * SWING * y + 2 * LOSS * SWING * vy) * t;
      x += vx * t;
      y += vy * t;
    }
    if (Math.hypot(x, y) < 5e-4 && Math.hypot(vx, vy) < 5e-3)
      x = y = vx = vy = 0;
    return true;
  }
  /** From a gap in the ceiling. */
  function crumbs(px: number, py: number, count: number) {
    const big = kit.seen({ x: px, y: 1, z: -py });
    for (let i = some(count); i > 0; i--)
      add(Shape.Mote, DUST, {
        ...{ x: px + spread(0.35), y: CEILING_M, z: -py + spread(0.35) },
        ...{ vx: spread(0.25), vy: -random() * 0.4, vz: spread(0.25) },
        ...{ gravity: 5, drag: 0.8, floor: 0.03 },
        ...{ size: (0.016 + random() * 0.022) * big, roll: random() * 3 },
        ...{ life: 0.9 + random() * 0.6, delay: random() * 0.18 },
      });
    add(
      Shape.Smoke,
      DUST,
      {
        ...{ fade: Fade.Puff, x: px, y: CEILING_M - 0.2, z: -py },
        ...{ vx: spread(0.15), vy: -0.7, vz: spread(0.15), drag: 0.9 },
        ...{ size: 0.26 * big, grow: 2.6, life: 1.5, power: 0.6 },
        ...{ roll: random() * 6.28, spin: spread(0.4) },
      },
      true,
    );
  }
  function dust(blow: Blow, eye: XY) {
    const dx = blow.x - eye[0],
      dy = blow.y - eye[1],
      far = Math.hypot(dx, dy) || 1,
      way = [dx / far, dy / far] as const,
      // The inner side of the hull there, or the wall before it.
      to = Math.min(far, wall?.(eye, way, far) ?? far),
      here = far - to < 1.6,
      strong = Math.min(1.6, blow.strong) * (here ? 1 : 0.5);
    if (strong < 0.2) return;
    if (to < DUST_M) {
      const px = eye[0] + way[0] * Math.max(0, to - 0.25),
        py = eye[1] + way[1] * Math.max(0, to - 0.25),
        big = kit.seen({ x: px, y: 1, z: -py });
      crumbs(px, py, 14 * strong);
      // Along the wall to both sides, not only at one point of it.
      for (const aside of [-1, 1])
        crumbs(
          px - way[1] * aside * (0.7 + random()),
          py + way[0] * aside * (0.7 + random()),
          6 * strong,
        );
      if (here)
        for (let i = some(20 * strong); i > 0; i--)
          add(Shape.Spark, ARC, {
            ...{ hot: 1, x: px, y: 0.7 + random() * 0.9, z: -py },
            vx: -way[0] * (1 + random() * 2.4) + spread(1.1),
            vz: way[1] * (1 + random() * 2.4) + spread(1.1),
            ...{ vy: 0.5 + random() * 1.6, gravity: 8.5, drag: 0.6 },
            ...{ floor: 0.03, streak: 0.03 * big, size: 0.013 * big },
            life: 0.35 + random() * 0.4,
          });
    }
    // Everything overhead was shaken, not only that wall.
    for (let i = strong > 0.7 ? 2 : 1; i > 0; i--) {
      const a = random() * 6.283,
        way = [Math.cos(a), Math.sin(a)] as const,
        to = Math.min(3, (wall?.(eye, way, 3) ?? 3) - 0.3) * random();
      if (to > 0) crumbs(eye[0] + way[0] * to, eye[1] + way[1] * to, 5);
    }
  }
  /** One streak of air, there after `life` whatever the way. */
  function draught({ at, from, strong }: Leak) {
    const dx = from[0] - at[0],
      dy = from[1] - at[1],
      a = Math.atan2(dy, dx) + spread(1.1),
      far = 0.7 + random() * Math.min(3.4, Math.max(1, Math.hypot(dx, dy))),
      life = 0.34 + 0.09 * far,
      k = 4,
      v = (far * k) / (Math.exp(k * life) - 1),
      height = 0.3 + random() * 1.7,
      puff = random() < 0.14,
      big = kit.seen({ x: at[0], y: 1, z: -at[1] });
    add(
      puff ? Shape.Smoke : Shape.Spark,
      AIR,
      {
        ...{ x: at[0] + Math.cos(a) * far, z: -(at[1] + Math.sin(a) * far) },
        ...{ y: height, vx: -Math.cos(a) * v, vz: Math.sin(a) * v },
        ...{ vy: ((1.2 - height) / far) * v, drag: -k, life },
        ...(puff
          ? { fade: Fade.Puff, size: 0.34 * big, grow: 0.25, power: 0.3 }
          : { streak: 0.17, size: 0.013 * big, power: 0.85 }),
        ...{ roll: random() * 6.28, delay: random() * 0.05 },
      },
      true,
    );
    if (strong > 0.7 && random() < 0.05)
      add(Shape.Mote, DUST, {
        ...{ x: at[0] + Math.cos(a) * far, z: -(at[1] + Math.sin(a) * far) },
        ...{ y: 0.1, vx: -Math.cos(a) * v, vz: Math.sin(a) * v },
        ...{ vy: (1.1 / far) * v, drag: -k, life, size: 0.035 * big },
        spin: 9,
      });
  }

  /** `eye` is where the player stands. How far the picture stands aside now, in the frame of the ship. */
  return function step(
    dt: number,
    eye: XY | undefined,
    blows: readonly Blow[],
    leaks: readonly Leak[] = [],
    still = false,
  ): Readonly<{ x: number; y: number }> | undefined {
    if (eye)
      for (const blow of blows) {
        if (!still) push(blow);
        if (!blow.shield) dust(blow, eye);
      }
    if (eye && leaks.length) {
      air += Math.min(dt, 0.1) * (kit.reduced() ? 16 : 64);
      const near = leaks
        .map((leak) => {
          const dx = leak.at[0] - eye[0],
            dy = leak.at[1] - eye[1],
            far = Math.hypot(dx, dy) || 1;
          return { leak, far, way: [dx / far, dy / far] as const };
        })
        .filter(
          ({ far, way }) =>
            far < AIR_M && (wall?.(eye, way, far) ?? far) > far - 0.9,
        )
        .sort((a, b) => a.far - b.far)
        .slice(0, MOST_LEAKS);
      for (; air >= 1; air--)
        for (const { leak } of near) if (random() < leak.strong) draught(leak);
    } else air = 0;
    if (still) x = y = vx = vy = 0;
    if (!swing(dt)) return;
    offset.x = x;
    offset.y = y;
    return offset;
  };
}
