/**
 * What a shot does where it ends, in the flight view. Every kind of weapon leaves its own picture and
 * every kind of target answers in its own way: plates fly off a hull in its own colours, stone off a rock,
 * and a shield throws the shot aside. A burnt place stays on the hull and cools.
 *
 * Everything is worked out from the age of the hit, so a hit is one small record and there is nothing to
 * clean up. All of it goes into the one draw of the ship weapons (ship-activation-batch.ts).
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Share } from "./fight-budget";
import type { Struck } from "./struck-surface";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import { shipFrame } from "./ship-frame";

export type ImpactKind =
  | "gun"
  | "point"
  | "shell"
  | "flak"
  | "rail"
  | "laser"
  | "plasma"
  | "blast"
  | "cluster"
  | "emp"
  | "downed";
interface Look {
  /** The light of the hit itself. */
  colour: number;
  /** Seconds until the last piece is gone. */
  lasts: number;
  /** Metres of the fireball; 0 has none. */
  fire: number;
  fireS: number;
  flash: number;
  sparks: number;
  /** Metres a spark flies, and how wide they spread, in radians to each side. */
  reach: number;
  spread: number;
  chips: number;
  chipM: number;
  smoke: number;
  /** Metres of the burnt place and seconds that it glows. */
  burn: number;
  burnS: number;
}
const GOLD = 0xff8a1f,
  AMBER = 0xffb04a,
  RAIL = 0x86bcff,
  LASER = 0x2fdcff,
  PLASMA = 0xff3fd0,
  EMP = 0x2f8bff;
const LOOKS: Record<ImpactKind, Look> = {
  gun: {
    ...{ colour: AMBER, lasts: 1.5, fire: 0.75, fireS: 0.34, flash: 1.1 },
    ...{ sparks: 7, reach: 3.6, spread: 0.95, chips: 4, chipM: 0.2 },
    ...{ smoke: 1, burn: 0.5, burnS: 1.6 },
  },
  point: {
    ...{ colour: AMBER, lasts: 0.8, fire: 0, fireS: 0, flash: 0.55 },
    ...{ sparks: 5, reach: 2.3, spread: 1.15, chips: 2, chipM: 0.13 },
    ...{ smoke: 0, burn: 0.26, burnS: 0.9 },
  },
  shell: {
    ...{ colour: GOLD, lasts: 2.8, fire: 2.1, fireS: 0.72, flash: 2.6 },
    ...{ sparks: 16, reach: 9, spread: 1.05, chips: 13, chipM: 0.36 },
    ...{ smoke: 5, burn: 1.25, burnS: 4.2 },
  },
  flak: {
    ...{ colour: GOLD, lasts: 1.7, fire: 1.5, fireS: 0.42, flash: 1.9 },
    ...{ sparks: 22, reach: 6, spread: Math.PI, chips: 4, chipM: 0.18 },
    ...{ smoke: 6, burn: 0.55, burnS: 1.2 },
  },
  rail: {
    ...{ colour: RAIL, lasts: 2.6, fire: 1.25, fireS: 0.4, flash: 2.9 },
    ...{ sparks: 20, reach: 13, spread: 0.42, chips: 9, chipM: 0.3 },
    ...{ smoke: 2, burn: 1.05, burnS: 5.5 },
  },
  laser: {
    ...{ colour: LASER, lasts: 2.2, fire: 0, fireS: 0, flash: 1.75 },
    ...{ sparks: 22, reach: 5.6, spread: 1.15, chips: 4, chipM: 0.17 },
    ...{ smoke: 4, burn: 1.05, burnS: 4.2 },
  },
  plasma: {
    ...{ colour: PLASMA, lasts: 2, fire: 1.35, fireS: 0.85, flash: 1.9 },
    ...{ sparks: 11, reach: 4.4, spread: 1.35, chips: 3, chipM: 0.22 },
    ...{ smoke: 2, burn: 1.35, burnS: 3.6 },
  },
  blast: {
    ...{ colour: GOLD, lasts: 3.4, fire: 3.1, fireS: 1.05, flash: 3.6 },
    ...{ sparks: 22, reach: 12, spread: Math.PI, chips: 16, chipM: 0.4 },
    ...{ smoke: 9, burn: 1.9, burnS: 5 },
  },
  cluster: {
    ...{ colour: GOLD, lasts: 2.4, fire: 1.5, fireS: 0.6, flash: 2.2 },
    ...{ sparks: 18, reach: 11, spread: Math.PI, chips: 9, chipM: 0.26 },
    ...{ smoke: 5, burn: 1, burnS: 3 },
  },
  emp: {
    ...{ colour: EMP, lasts: 2.4, fire: 0, fireS: 0, flash: 2.6 },
    ...{ sparks: 14, reach: 6, spread: Math.PI, chips: 0, chipM: 0 },
    ...{ smoke: 0, burn: 0, burnS: 0 },
  },
  // A missile that was shot down: its fuel burns off, and its pieces fly on the way that it flew.
  downed: {
    ...{ colour: GOLD, lasts: 2.6, fire: 1.3, fireS: 0.42, flash: 1.5 },
    ...{ sparks: 14, reach: 9, spread: 0.55, chips: 18, chipM: 0.26 },
    ...{ smoke: 6, burn: 0, burnS: 0 },
  },
};
/** The burst of a missile that is not on a hull still has pieces of its own. */
const CASING = [0x8d8f98, 0x4b4d56, 0xc9ccd4] as const;
/** A larger gun of the same kind hits harder. */
export const SIZE_GAIN: Readonly<Record<string, number>> = {
  sm: 0.72,
  md: 1,
  lg: 1.4,
  xl: 1.9,
};

export interface Hit {
  kind: ImpactKind;
  /** Metres of the star system, as in the batch: x, and minus y. */
  x: number;
  z: number;
  /** Height of the shot. */
  y: number;
  /** Where the shot flew. */
  dx: number;
  dz: number;
  /** 1 for a medium gun. Of a missile the metres of its blast. */
  size: number;
  struck?: Struck;
  /** Colour of the shield that stopped it; nothing of the hull is hit then. */
  shield?: number;
  /** The ship of that shield. */
  shieldOf?: string;
}
interface Live extends Hit {
  look: Look;
  start: number;
  seed: number;
  /** In the frame of what was hit. */
  lx: number;
  lz: number;
  gain: number;
  /** What the limit of strong flashes leaves of its light. */
  bright?: number;
  /** Share of its pieces, told when it is first drawn. */
  many?: number;
  /** Where the lightning of an EMP goes over the hull, from the hit. */
  arcs?: readonly Arc[];
}
interface Arc {
  starts: number;
  lasts: number;
  /** Joints of the bolt, in the frame of what was hit. */
  way: readonly { x: number; z: number; y: number }[];
}
interface Mark {
  root?: TransformNode;
  lx: number;
  lz: number;
  y: number;
  size: number;
  start: number;
  lastsMs: number;
  colour: number;
  seed: number;
  angle: number;
}
const MOST_HITS = 56,
  MOST_MARKS = 96,
  /** A new hit this near makes the old mark hot again, in shares of its size. */
  SAME = 0.55;
/** The char is there for longer than its glow: milliseconds for each second of `burnS`. */
const CHAR_MS = 3500;
/** No more strong flashes than this in one second, whatever explodes (photosensitive players). */
export const STRONG_FLASHES = 3;
const STRONG_M = 2;
/** Bolts of an EMP one after the other, the joints of each, and how long it keeps its shape. */
const BOLTS = 20,
  /** A shield keeps them for a moment only. */
  SHIELD_BOLTS = 7,
  JOINTS = 8,
  BOLT_MS = 75;

/** The same dice on every machine. */
export const dice = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const mix = (a: number, b: number, t: number) => {
  const at = (shift: number) =>
    Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return (at(16) << 16) | (at(8) << 8) | at(0);
};
const shade = (colour: number, gain: number) => mix(0, colour, gain);

/** Tells how bright a flash of this many metres may be now, 0 to 1. One for all effects of a scene. */
export function createFlashLimit() {
  const strong: number[] = [];
  return (now: number, metres: number) => {
    if (metres < STRONG_M) return 1;
    while (strong.length && now - strong[0]! > 1000) strong.shift();
    if (strong.length >= STRONG_FLASHES) return 0.3;
    // What bursts in the same moment is one flash.
    if (!strong.length || now - strong.at(-1)! > 60) strong.push(now);
    return 1;
  };
}

export function createShipImpacts(flashLimit = createFlashLimit()) {
  const hits: Live[] = [],
    marks: Mark[] = [];
  let serial = 0;
  const local = (root: TransformNode, x: number, z: number) => {
    const { cos: c, sin: s, ...at } = shipFrame(root),
      dx = x - at.x,
      dz = z - at.z;
    return [c * dx - s * dz, s * dx + c * dz] as const;
  };
  const place = { x: 0, z: 0 };
  /** Where something fixed to a ship or to space is in the scene now. False: its ship is gone. */
  function find(
    of: { root?: TransformNode; lx: number; lz: number },
    frame: { x: number; y: number },
  ) {
    const { root, lx, lz } = of;
    if (!root) {
      place.x = lx - frame.x;
      place.z = lz + frame.y;
      return true;
    }
    if (root.isDisposed()) return false;
    const { x, z, cos: c, sin: s } = shipFrame(root);
    place.x = x + c * lx + s * lz;
    place.z = z - s * lx + c * lz;
    return true;
  }
  function mark(hit: Live, now: number) {
    const { look, struck, gain } = hit;
    if (!look.burn || hit.shield !== undefined || !struck) return;
    const size = look.burn * gain,
      ax = hit.lx + in2(hit, 0) * size * 0.55,
      az = hit.lz + in2(hit, 1) * size * 0.55,
      root = struck.root,
      // On the hull, not half beside it.
      on =
        root && struck.onto
          ? struck.onto(ax, az, size * 0.6)
          : { x: ax, z: az, top: struck.top };
    if (!on) return;
    const { x: lx, z: lz } = on,
      near = marks.find(
        (m) =>
          m.root === root &&
          Math.hypot(m.lx - lx, m.lz - lz) < SAME * Math.max(size, m.size),
      );
    if (near) {
      near.start = now;
      near.size = Math.min(near.size * 1.12, Math.max(near.size, size * 1.6));
      near.lastsMs = Math.max(near.lastsMs, look.burnS * CHAR_MS);
      return;
    }
    if (marks.length >= MOST_MARKS) marks.shift();
    marks.push({
      ...{
        root,
        lx,
        lz,
        size,
        start: now,
        colour: hit.kind === "laser" ? GOLD : look.colour,
      },
      ...{ y: Math.max(on.top + 0.06, hit.y - 0.3), seed: hit.seed },
      ...{ lastsMs: look.burnS * CHAR_MS, angle: hit.seed * 6.283 },
    });
  }
  /** Bolts run from the hit over the hull, further out each time. They follow its edge and its decks. */
  function boltsOf(hit: Live) {
    const onto = hit.struck?.root && hit.struck.onto,
      ahead = Math.atan2(in2(hit, 0), in2(hit, 1));
    return Array.from(
      { length: hit.shield === undefined ? BOLTS : SHIELD_BOLTS },
      (_, i): Arc => {
        const h = dice(hit.seed * 61 + i),
          // Over a hull mostly the way the missile flew, in the open to all sides.
          a = ahead + (h - 0.5) * (onto ? 3.6 : 6.28),
          reach =
            (onto ? 2.6 + 0.42 * i : 1.6 + 0.2 * i) *
            Math.max(0.8, hit.gain) *
            (0.7 + 0.6 * dice(hit.seed * 19 + i)),
          bow = (dice(hit.seed * 43 + i) - 0.5) * reach * 0.7,
          way: { x: number; z: number; y: number }[] = [];
        for (let j = 0; j < JOINTS; j++) {
          const u = j / (JOINTS - 1),
            d = reach * u,
            off = bow * Math.sin(u * Math.PI),
            x = hit.lx + Math.sin(a) * d + Math.cos(a) * off,
            z = hit.lz + Math.cos(a) * d - Math.sin(a) * off,
            on = onto ? onto(x, z, 0.35) : { x, z, top: hit.y };
          if (on)
            way.push({
              ...{ x: on.x - hit.lx, z: on.z - hit.lz },
              y: Math.max(on.top + 0.12, hit.y - 0.3),
            });
        }
        return { starts: 0.02 + 0.085 * i, lasts: 0.34 + 0.32 * h, way };
      },
    );
  }
  function drawBolts(batch: CombatBatch, hit: Live, t: number, s: number) {
    const { x, z } = place,
      root = hit.struck?.root,
      { cos: c, sin: n } = root ? shipFrame(root) : { cos: 1, sin: 0 },
      colour = hit.shield ?? hit.look.colour,
      step = Math.floor((t * 1000) / BOLT_MS);
    hit.arcs ??= boltsOf(hit);
    hit.arcs.forEach(({ starts, lasts, way }, i) => {
      const v = (t - starts) / lasts;
      if (v <= 0 || v >= 1 || way.length < 2) return;
      // It reaches its end at once, and its root lets go first.
      const from = Math.floor(Math.max(0, v - 0.45) * 1.8 * (way.length - 1)),
        to = Math.ceil(Math.min(1, v * 6) * (way.length - 1)),
        power = (0.75 + 0.5 * dice(step * 7 + i)) * Math.min(1, (1 - v) * 3);
      let ax = 0,
        az = 0;
      for (let j = from; j <= to; j++) {
        const at = way[j]!,
          free = j && j < way.length - 1 ? 0.55 : 0.12,
          px = at.x + (dice(step * 31 + i * 7 + j) - 0.5) * free,
          pz = at.z + (dice(step * 17 + i * 11 + j) - 0.5) * free,
          bx = x + c * px + n * pz,
          bz = z - n * px + c * pz;
        if (j > from) {
          const long = Math.hypot(bx - ax, bz - az) || 1e-3,
            way2 = [(bx - ax) / long, (bz - az) / long] as const;
          for (const [wide, tint, energy] of [
            [0.5, colour, 1.05],
            [0.13, mix(colour, 0xffffff, 0.75), 1.7],
          ] as const)
            batch.strip(
              ...([Shape.Wake, ax, at.y, az, ...way2] as const),
              ...([long, wide * s, tint, energy * power] as const),
            );
        }
        ax = bx;
        az = bz;
      }
      // Where it bites into the metal.
      batch.flash(ax, way[to]!.y, az, 0.8 * s, colour, 1.3 * power);
    });
  }
  /** The way of the shot in the frame that `lx` and `lz` count in. */
  function in2(hit: Live, axis: 0 | 1) {
    const root = hit.struck?.root;
    if (!root) return axis ? hit.dz : hit.dx;
    const { cos: c, sin: s } = shipFrame(root);
    return axis ? s * hit.dx + c * hit.dz : c * hit.dx - s * hit.dz;
  }

  function add(hit: Hit, now: number, frame: { x: number; y: number }) {
    const look = LOOKS[hit.kind],
      root = hit.shield === undefined ? hit.struck?.root : undefined;
    const [lx, lz] = root
      ? local(root, hit.x - frame.x, hit.z + frame.y)
      : [hit.x, hit.z];
    const blast =
      hit.kind === "blast" || hit.kind === "cluster" || hit.kind === "emp";
    const live: Live = {
      ...hit,
      ...{ look, start: now, lx, lz, seed: dice(++serial) },
      // Larger blasts are larger, but a small one is still a blast.
      gain: blast ? (hit.size / 6) ** 0.85 : hit.size,
    };
    if (!root && live.struck) live.struck = { ...live.struck, root: undefined };
    if (hits.length >= MOST_HITS) hits.shift();
    hits.push(live);
    mark(live, now);
  }

  function shieldHit(
    batch: CombatBatch,
    hit: Live,
    t: number,
    s: number,
    many: number,
    bright: number,
  ) {
    // It eats at the field for a while.
    if (hit.kind === "emp") drawBolts(batch, hit, t, s);
    const { look, dx, dz, y, seed, gain } = hit,
      { x, z } = place,
      tint = hit.shield!,
      wide = (0.9 + 0.5 * look.flash) * gain * s,
      u = t / 0.55;
    if (u < 1) {
      const fade = (1 - u) ** 1.6;
      // The shot is pressed flat: the light runs along the field, not into it.
      for (const [grow, energy] of [
        [1.15, 1.3],
        [0.68, 0.9],
      ] as const) {
        const r = wide * grow * (0.35 + 0.95 * Math.sqrt(u)),
          flat = r * 0.36;
        batch.strip(
          Shape.Shock,
          ...([x - dx * flat, y, z - dz * flat, dx, dz] as const),
          ...([flat * 2, r, tint, energy * fade * bright] as const),
        );
      }
      batch.flash(x, y, z, wide * 0.75, tint, 1.7 * fade * fade * bright);
      batch.flash(x, y, z, wide * 0.3, 0xffffff, 1.6 * fade ** 3 * bright);
    }
    // Sparks run to both sides along the field.
    const n = Math.round((4 + look.sparks * 0.5) * many);
    for (let i = 0; i < n; i++) {
      const h = dice(seed * 97 + i),
        lasts = 0.3 + 0.4 * dice(seed * 31 + i),
        v = t / lasts;
      if (v >= 1) continue;
      const side = i % 2 ? 1 : -1,
        lean = 0.12 + 0.55 * h,
        a = Math.atan2(-dx, -dz) + side * (Math.PI / 2 - lean),
        sx = Math.sin(a),
        sz = Math.cos(a),
        far = (1.2 + look.reach * 0.55 * (0.4 + h)) * gain * s,
        d = far * (1 - (1 - v) ** 2),
        tail = Math.min(d, 0.3 * far * (1 - v));
      batch.strip(
        Shape.Tracer,
        ...([x + sx * (d - tail), y, z + sz * (d - tail), sx, sz] as const),
        ...([tail, 0.075 * s * gain, tint, 1.5 * (1 - v)] as const),
      );
    }
  }

  function draw(
    batch: CombatBatch,
    hit: Live,
    now: number,
    scale: number,
    many: number,
  ) {
    const { look, seed, gain, y, dx, dz, struck, kind } = hit,
      t = (now - hit.start) / 1000,
      // Seen from far away it is drawn a little larger, or nobody would see it.
      s = scale ** 0.55,
      { x, z } = place,
      size = gain * s;
    const limit = (hit.bright ??= flashLimit(now, look.flash * gain));
    if (hit.shield !== undefined)
      return shieldHit(batch, hit, t, s, many, limit);
    const stone = struck?.kind === "rock",
      colour = look.colour,
      back = Math.atan2(-dx, -dz),
      hot = stone && kind !== "laser" && kind !== "plasma" ? 0.6 : 1;
    // The light: a hard first moment, then a wide soft one that lies on everything around.
    const f = t / (0.1 + 0.05 * gain);
    if (f < 1) {
      batch.flash(
        ...([x, y + 0.4, z, look.flash * size * (0.8 + 0.5 * f)] as const),
        ...([colour, 2.1 * (1 - f) * limit * hot] as const),
      );
      batch.flash(
        ...([x, y + 0.4, z, look.flash * size * 0.42] as const),
        ...([0xffffff, 1.9 * (1 - f) ** 2 * limit] as const),
      );
    }
    const spill = t / (0.35 + 0.25 * gain);
    if (spill < 1)
      batch.piece(
        Shape.Wash,
        ...([x, y + 0.2, z, look.flash * size * 3.1, 0, colour] as const),
        ...([0.34 * (1 - spill) ** 2 * limit * hot, 0] as const),
      );
    // Fire. A big one has several balls that do not burst in the same moment.
    if (look.fire && !stone) {
      const balls = look.fire * gain > 1.6 ? (many < 1 ? 2 : 4) : 1;
      for (let i = 0; i < balls; i++) {
        const h = dice(seed * 53 + i),
          late = i * 0.055 * gain ** 0.5,
          age = (t - late) / (look.fireS * gain ** 0.4 * (0.8 + 0.4 * h));
        if (age < 0 || age >= 1) continue;
        const a = back + (h - 0.5) * 4,
          off = i ? look.fire * size * 0.55 * (0.5 + age * 0.6) : 0,
          r =
            look.fire *
            size *
            (i ? 0.62 : 1) *
            (0.45 + 0.85 * (1 - (1 - age) ** 3));
        batch.piece(
          Shape.Fire,
          x + Math.sin(a) * off,
          y + 0.3 + i * 0.02,
          z + Math.cos(a) * off,
          r,
          h * 6.283,
          colour,
          Math.max(0.001, age),
          h,
        );
      }
    }
    // Smoke spreads and is gone soon: there is no air to hold it.
    const smoke = Math.round((stone ? look.smoke + 3 : look.smoke) * many);
    for (let i = 0; i < smoke; i++) {
      const h = dice(seed * 211 + i),
        g = dice(seed * 17 + i * 3),
        lasts = (0.9 + 1.1 * h) * Math.min(1.6, 0.6 + 0.4 * gain),
        v = (t - 0.05 - 0.05 * i) / lasts;
      if (v <= 0 || v >= 1) continue;
      const a = back + (g - 0.5) * 2 * Math.min(Math.PI, look.spread * 1.3),
        base = (look.fire || look.burn) * size,
        d = base * (0.4 + 2.1 * h) * (1 - (1 - v) ** 2);
      batch.piece(
        Shape.Billow,
        x + Math.sin(a) * d,
        y + 0.2,
        z + Math.cos(a) * d,
        base * (0.4 + 0.95 * v) * (stone ? 1.2 : 0.9),
        g * 6.283 + v * (h - 0.5),
        stone
          ? struck!.paint[i % struck!.paint.length]!
          : mix(0x3a3640, colour, 0.25 * (1 - v) ** 3),
        (stone ? 0.5 : 0.42) * (1 - v) ** 1.5 * Math.min(1, v * 9),
        h,
      );
    }
    // Pieces of what was hit. They tumble and do not slow down.
    const paint = struck?.paint ?? (look.fire > 1 ? CASING : undefined);
    if (paint) {
      const n = Math.round(
        look.chips * (stone ? 1.7 : struck ? 1 : 0.4) * many * gain ** 0.4,
      );
      for (let i = 0; i < n; i++) {
        const h = dice(seed * 401 + i),
          g = dice(seed * 77 + i * 5),
          k = dice(seed * 13 + i * 7),
          lasts = look.lasts * (0.55 + 0.45 * h),
          v = t / lasts;
        if (v >= 1) continue;
        const a = back + (g - 0.5) * 2 * Math.min(2.2, look.spread * 1.15),
          far = look.reach * (0.25 + 0.75 * h) * size ** 0.6 * 0.9 * t,
          // They come out of the fire; most are splinters and a few are plates.
          out = Math.min(1, 0.15 + t * 5),
          // What is larger than a plate comes off as a real piece of the ship (wreck-pieces.ts).
          r =
            Math.min(
              stone ? 1.8 : 0.85,
              look.chipM * size * (0.35 + 1.05 * k ** 2.2),
            ) * out,
          spin = (h - 0.5) * 14 * t,
          flip = 0.35 + 0.65 * Math.abs(Math.cos(t * (3 + 6 * k) + h * 6)),
          base = paint[i % paint.length]!,
          // Torn metal glows for a moment.
          glow = stone ? 0 : Math.max(0, 1 - t / (0.25 + 0.5 * k));
        batch.piece(
          Shape.Chip,
          x + Math.sin(a) * far,
          y + 0.35,
          z + Math.cos(a) * far,
          r,
          a + spin,
          mix(shade(base, 0.45 + 0.55 * flip), 0xffa04a, 0.75 * glow),
          Math.min(1, (1 - v) * 3),
          h,
          r * flip * 0.8,
        );
      }
    }
    // Sparks out of the wound, against the shot. A rail slug also leaves on the far side.
    const sparks = Math.round(
      look.sparks * (stone ? 0.45 : 1) * many * gain ** 0.3,
    );
    for (let i = 0; i < sparks; i++) {
      const h = dice(seed * 151 + i),
        g = dice(seed * 29 + i * 3),
        lasts =
          (0.22 + 0.55 * h) *
          Math.min(1.7, 0.6 + 0.4 * gain) *
          (kind === "laser" ? 1.8 : 1),
        // A laser throws drops all the time it burns.
        v = (t - (kind === "laser" ? 0.02 * i : 0)) / lasts;
      if (v <= 0 || v >= 1) continue;
      const through = kind === "rail" && i % 3 === 0,
        a =
          (through ? back + Math.PI : back) +
          (g - 0.5) * 2 * look.spread * (through ? 0.45 : 1),
        sx = Math.sin(a),
        sz = Math.cos(a),
        far = look.reach * (0.35 + 0.65 * h) * size ** 0.75,
        d = far * (1 - (1 - v) ** 1.7),
        tail = Math.min(d, far * 0.34 * (1 - v));
      batch.strip(
        Shape.Tracer,
        ...([x + sx * (d - tail), y + 0.35, z + sz * (d - tail)] as const),
        ...([sx, sz, tail, 0.08 * s * (0.8 + 0.4 * gain)] as const),
        kind === "laser" ? GOLD : i % 4 ? colour : 0xffe2a8,
        2.1 * (1 - v) ** 1.3,
      );
    }
    if (kind === "emp") drawBolts(batch, hit, t, s);
    if (kind === "plasma") {
      // It splashes and burns on where the drops land.
      const n = Math.round(6 * many);
      for (let i = 0; i < n; i++) {
        const h = dice(seed * 67 + i),
          age = (t - 0.05) / (0.7 + 0.7 * h);
        if (age <= 0 || age >= 1) continue;
        const a = back + (dice(seed * 5 + i) - 0.5) * 4.4,
          d = 2.1 * size * (0.4 + h) * (1 - (1 - Math.min(1, age * 3)) ** 2);
        batch.flash(
          x + Math.sin(a) * d,
          y + 0.3,
          z + Math.cos(a) * d,
          (0.24 + 0.3 * h) * size * (1 - 0.6 * age),
          colour,
          1.6 * (1 - age),
        );
      }
    }
  }

  return {
    add,
    get size() {
      return hits.length + marks.length;
    },
    draw(
      batch: CombatBatch,
      frame: { x: number; y: number },
      now: number,
      scale: number,
      share: Share,
      reduced: boolean,
    ) {
      // Burnt places lie under everything else.
      for (let i = marks.length - 1; i >= 0; i--) {
        const m = marks[i]!,
          age = (now - m.start) / m.lastsMs;
        if (age >= 1 || !find(m, frame)) {
          marks.splice(i, 1);
          continue;
        }
        batch.piece(
          Shape.Burn,
          ...([place.x, m.y, place.z, m.size, m.angle, m.colour] as const),
          ...([Math.max(0.001, age), m.seed] as const),
        );
      }
      for (let i = hits.length - 1; i >= 0; i--) {
        const hit = hits[i]!,
          t = (now - hit.start) / 1000;
        if (
          t >= (reduced ? 0.25 : hit.look.lasts) ||
          !find({ lx: hit.lx, lz: hit.lz, root: hit.struck?.root }, frame)
        ) {
          hits.splice(i, 1);
          continue;
        }
        if (reduced)
          batch.flash(
            ...([place.x, hit.y, place.z] as const),
            ...([0.55 * scale * Math.min(1.6, hit.gain)] as const),
            ...([
              hit.shield ?? hit.look.colour,
              0.75 * (1 - t / 0.25),
            ] as const),
          );
        // It keeps its pieces for as long as it lasts, or they would jump.
        else
          draw(
            ...([batch, hit, now, scale] as const),
            (hit.many ??= share(place.x, place.z)),
          );
      }
    },
  };
}
export type ShipImpacts = ReturnType<typeof createShipImpacts>;
