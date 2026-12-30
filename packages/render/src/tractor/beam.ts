import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Shape, type FeelBatch, type RibbonEnd } from "../weapon-feel/batch";

export type Tint = readonly [r: number, g: number, b: number];

const MOST = 48,
  UP = new Vector3(0, 1, 0);
const end = (): RibbonEnd => ({
  at: new Vector3(),
  way: new Vector3(),
  wide: 0,
  strong: 0,
});
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
/** The same number for the same piece every time. */
const chance = (i: number, k = 1) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** What one beam looks like now. Lengths in metres, all shares 0 to 1. */
export interface BeamMoment {
  from: Vector3;
  /** The middle of the load, and how big it is. */
  to: Vector3;
  loadM: number;
  /** How far it has reached out, how firmly it holds, and how much of it is there at all. */
  reach: number;
  grip: number;
  power: number;
  /** 1 is a ship's projector; the second beam at the door and one in the hand are smaller. */
  size: number;
  /** Concurrent beams share the available light at the same lens. */
  lensShare: number;
  /** Which of several: they do not move in step. */
  seed: number;
  tint: Tint;
  /** Metres it arches upwards. */
  arch: number;
  /** Nothing that runs, whirls or flies. */
  plain: boolean;
  /** Fewer pieces of each kind, 0 to 1. */
  detail: number;
  /** The beam itself, and how much of the grip round the load: at the door several beams share one grip. */
  lines: boolean;
  holds: number;
  /** Metres from the lens where nothing is drawn: the roof with the projector is open for a look inside. */
  veil: number;
}

/** Draws beams into one shared batch: nothing is made here, and nothing is kept from picture to picture,
 * so that every player sees the same at the same time. */
export function createTractorBeam(batch: () => FeelBatch) {
  const line = Array.from({ length: MOST }, end),
    /** The middle line of the beam now, with its frame. */
    mid = Array.from({ length: MOST }, () => ({
      at: new Vector3(),
      way: new Vector3(),
      side: new Vector3(),
      over: new Vector3(),
    })),
    arc = new Vector3(),
    side = new Vector3(),
    colour = { r: 0, g: 0, b: 0 };
  let length = 0;

  /** A quarter of the arch at a quarter of the way: a soft bow over the edge of the hull. */
  function middle(m: BeamMoment, t: number, i: number) {
    const p = mid[i]!,
      u = 1 - t;
    arc.set(
      (m.from.x + m.to.x) / 2,
      (m.from.y + m.to.y) / 2 + 2 * m.arch,
      (m.from.z + m.to.z) / 2,
    );
    for (const k of ["x", "y", "z"] as const) {
      p.at[k] = u * u * m.from[k] + 2 * u * t * arc[k] + t * t * m.to[k];
      p.way[k] = 2 * u * (arc[k] - m.from[k]) + 2 * t * (m.to[k] - arc[k]);
    }
    p.way.normalize();
    Vector3.CrossToRef(p.way, UP, p.side);
    if (p.side.lengthSquared() < 1e-6) p.side.set(1, 0, 0);
    p.side.normalize();
    Vector3.CrossToRef(p.side, p.way, p.over);
    return p;
  }
  /** One smooth line of `n` points in `line`. */
  function draw(
    n: number,
    tint: Tint,
    hot: number,
    power: number,
    /** The last point is the first one again. */
    closed = false,
  ) {
    colour.r = tint[0];
    colour.g = tint[1];
    colour.b = tint[2];
    for (let i = 0; i < n; i++) {
      const a = line[closed && !i ? n - 2 : Math.max(0, i - 1)]!.at,
        b = line[closed && i === n - 1 ? 1 : Math.min(n - 1, i + 1)]!.at,
        w = line[i]!.way,
        l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
      w.x = (b.x - a.x) / l;
      w.y = (b.y - a.y) / l;
      w.z = (b.z - a.z) / l;
      line[i]!.strong = Math.max(0.004, line[i]!.strong);
    }
    for (let i = 1; i < n; i++) {
      let a = line[i - 1]!,
        b = line[i]!;
      // The stronger end last: its share is 1, and the other end is never whiter than white.
      if (a.strong > b.strong) [a, b] = [b, a];
      batch().ribbon(a, b, colour, hot, power);
    }
  }
  const put = (
    i: number,
    at: Vector3,
    a: Vector3,
    ka: number,
    b: Vector3,
    kb: number,
    wide: number,
    strong: number,
  ) => {
    const p = line[i]!;
    p.at.x = at.x + a.x * ka + b.x * kb;
    p.at.y = at.y + a.y * ka + b.y * kb;
    p.at.z = at.z + a.z * ka + b.z * kb;
    p.wide = wide;
    p.strong = strong;
  };
  /** A closed ring across the beam, or round the load. */
  function ring(
    at: Vector3,
    a: Vector3,
    b: Vector3,
    radius: number,
    wide: number,
    tint: Tint,
    hot: number,
    power: number,
    pieces: number,
    /** Brighter on one side, which goes round. */
    turn?: number,
  ) {
    for (let i = 0; i <= pieces; i++) {
      const w = (i / pieces) * Math.PI * 2;
      put(
        ...([i, at, a, Math.cos(w) * radius, b, Math.sin(w) * radius] as const),
        wide,
        turn === undefined
          ? 1
          : 0.35 + 0.65 * (0.5 + 0.5 * Math.cos(w - turn)) ** 2,
      );
    }
    draw(pieces + 1, tint, hot, power, true);
  }
  /** Light that runs to the ship: a pattern fixed to the distance from the projector. */
  const runs = (
    m: BeamMoment,
    far: number,
    time: number,
    every: number,
    speed: number,
  ) =>
    m.plain
      ? 0.7
      : 0.24 +
        0.76 *
          (0.5 +
            0.5 *
              Math.cos(
                (Math.PI * 2 * (far + time * speed)) / every + m.seed,
              )) **
            3;

  function light(
    shape: Shape,
    at: Vector3,
    radius: number,
    tint: Tint,
    power: number,
    hot = 0,
    seed = 0,
  ) {
    batch().soft(
      ...([shape, hot, at.x, at.y, at.z, 0, 0, 0, 0] as const),
      ...([...tint, power, radius, radius, 0, seed] as [
        ...Tint,
        ...[number, number, number, number, number],
      ]),
    );
  }

  const seen = (m: BeamMoment, t: number) =>
    m.veil > 0 ? smooth((t * length - m.veil) / 3) : 1;
  /** The middle: a thin white thread in a soft sheath, on a dark bed that keeps it blue over red and
   * white plates. */
  function core(m: BeamMoment, n: number, time: number, scale: number) {
    const reach = m.reach,
      broad = m.size * scale;
    const bed: Tint = [m.tint[0] * 0.12, m.tint[1] * 0.12, m.tint[2] * 0.2];
    for (const [wide, hot, power, tint] of [
      [0.9, 0, 1, bed],
      [1.2, 0, 1, bed],
      [0.62, 0, 0.42, m.tint],
      [0.17, 1, 1.05, m.tint],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1)) * reach,
          p = middle(m, t, i),
          ends =
            Math.min(1, 0.45 + t * 5) * (1 - 0.55 * smooth((t - 0.82) / 0.18));
        put(
          ...([i, p.at, p.side, 0, p.over, 0] as const),
          wide *
            broad *
            (0.85 + 0.35 * m.grip) *
            (hot ? 1 - 0.35 * t : 0.7 + 0.8 * t),
          seen(m, t) *
            ends *
            (hot || tint === bed ? 1 : runs(m, t * length, time, 7, 9)),
        );
      }
      draw(n, tint, hot, power * m.power);
    }
  }
  /** Half the width of the field at this share of the way. */
  const field = (m: BeamMoment, t: number) => {
    const lens = 0.24 * m.size,
      load = m.loadM * (1.28 - 0.2 * m.grip);
    return (
      lens +
      (load - lens) * smooth(0.12 * t + 0.88 * t ** 2.4) +
      0.42 * m.size * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2
    );
  };

  /** Two broad bands that wind round the middle and end in a hand of six fingers. */
  function ribbon(m: BeamMoment, n: number, time: number, scale: number) {
    const turns = Math.max(1.2, length / 13);
    for (let k = 0; m.lines && k < 2; k++) {
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1)) * m.reach,
          p = middle(m, t, i),
          a =
            k * Math.PI +
            t * turns * Math.PI * 2 +
            (m.plain ? 0 : time * 2.1) +
            m.seed,
          r = 0.62 * field(m, t) * smooth((t * length) / 0.7);
        put(
          ...([
            i,
            p.at,
            p.side,
            Math.cos(a) * r,
            p.over,
            Math.sin(a) * r,
          ] as const),
          (0.2 + 0.24 * t) * m.size * scale,
          // The band that is behind the core is darker: it reads as wound round it.
          seen(m, t) *
            Math.min(1, t * 6) *
            (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(a))),
        );
      }
      draw(n, m.tint, 0.55, 0.95 * m.power);
    }
    if (m.reach < 1 || !(m.holds > 0)) return;
    const p = mid[n - 1]!,
      fingers = Math.max(4, Math.round(6 * m.detail)),
      r = m.loadM * 1.22;
    for (let k = 0; k < fingers; k++) {
      const a =
          (k / fingers) * Math.PI * 2 + (m.plain ? 0 : time * 0.35) + m.seed,
        c = Math.cos(a),
        s = Math.sin(a);
      side.set(
        p.side.x * c + p.over.x * s,
        p.side.y * c + p.over.y * s,
        p.side.z * c + p.over.z * s,
      );
      for (let i = 0; i < 9; i++) {
        const u = i / 8,
          // From the wrist in front of the load, over its shoulder, to the far side.
          w = -1.12 + u * (0.95 + 1.25 * m.grip),
          open = 1 + 0.55 * (1 - m.grip) * u;
        put(
          ...([i, p.at, side, Math.cos(w) * r * open] as const),
          ...([p.way, Math.sin(w) * r * 1.05] as const),
          0.27 * m.size * scale * Math.sin(Math.PI * (0.16 + 0.74 * u)),
          0.55 + 0.45 * u,
        );
      }
      draw(9, m.tint, 0.7, 0.95 * m.power * m.holds * (0.4 + 0.6 * m.grip));
    }
  }
  /** Dust and little scraps that the field takes along, always on their way to the ship. */
  function dust(m: BeamMoment, time: number, scale: number) {
    if (m.plain || m.reach < 1 || m.grip <= 0) return;
    const count = Math.round(26 * m.detail * Math.min(1, length / 14));
    for (let i = 0; i < count; i++) {
      const speed = (3.2 + 3.4 * chance(i, 2)) / length,
        u = (chance(i) + time * speed) % 1,
        t = 1.02 - u,
        p = middle(m, Math.min(1, Math.max(0, t)), MOST - 1),
        a = chance(i, 3) * 6.28 + time * (0.6 + chance(i, 4)),
        r = field(m, t) * (0.45 + 0.75 * chance(i, 5)),
        show = Math.min(1, u * 9, (1 - u) * 5) * m.power * m.grip * seen(m, t),
        x = p.at.x + (p.side.x * Math.cos(a) + p.over.x * Math.sin(a)) * r,
        y = p.at.y + (p.side.y * Math.cos(a) + p.over.y * Math.sin(a)) * r,
        z = p.at.z + (p.side.z * Math.cos(a) + p.over.z * Math.sin(a)) * r;
      if (i % 3 === 0) {
        const h = a * 1.7,
          grey = 0.2 + 0.28 * chance(i, 6),
          size =
            (0.07 + 0.09 * chance(i, 7)) * m.size * show * Math.min(1.5, scale);
        batch().solid(
          ...([x, y, z, size, size * 2.6] as const),
          ...([
            Math.sin(h) * 0.7,
            Math.sin(h) * 0.5,
            Math.sin(h) * 0.51,
            Math.cos(h),
          ] as const),
          ...([
            grey + 0.1 * m.tint[0],
            grey + 0.12 * m.tint[1],
            grey + 0.2 * m.tint[2],
          ] as const),
          true,
        );
      } else {
        arc.set(x, y, z);
        light(
          Shape.Mote,
          arc,
          0.13 * m.size * scale,
          m.tint,
          0.9 * show,
          0.8,
          chance(i, 8),
        );
      }
    }
  }
  return {
    draw(m: BeamMoment, time: number, scale: number) {
      if (m.power <= 0.004 || m.reach <= 0.01) return;
      length = Math.max(0.5, Vector3.Distance(m.from, m.to) + m.arch);
      const n = Math.max(
        12,
        Math.min(18, Math.round((6 + length / 2.4) * (0.5 + 0.5 * m.detail))),
      );
      if (m.lines) core(m, n, time, scale);
      else middle(m, 1, n - 1);
      if (m.detail > 0.3) {
        // The wound bands need more points to be round.
        const fine = Math.min(MOST, Math.round(n + length * 1.1));
        middle(m, 1, fine - 1);
        ribbon(m, fine, time, scale);
        if (m.lines) dust(m, time, scale);
      } else if (m.reach >= 1 && m.holds > 0)
        ring(
          ...([mid[n - 1]!.at, mid[n - 1]!.side, mid[n - 1]!.over] as const),
          ...([m.loadM * 1.25, 0.16 * m.size * scale, m.tint, 0.7] as const),
          ...([0.9 * m.power * m.grip * m.holds, 20] as const),
        );
      // The lens, and the head of a beam that still reaches out.
      if (m.lines && !(m.veil > 0)) {
        light(
          ...([Shape.Glow, m.from, 0.85 * m.size * scale, m.tint] as const),
          ...([0.6 * m.power * m.lensShare, 0.8] as const),
        );
        if (!m.plain)
          light(
            ...([Shape.Flare, m.from, 1.7 * m.size * scale, m.tint] as const),
            ...([0.35 * m.power * m.lensShare, 0.8] as const),
          );
      }
      if (m.reach < 1) {
        const p = middle(m, m.reach, MOST - 1);
        light(Shape.Glow, p.at, 1.1 * m.size * scale, m.tint, 1.1 * m.power, 1);
      } else if (m.holds > 0) {
        // Light on the load itself, a little brighter in the moment of the catch.
        const caught = m.plain ? 0 : 4 * m.grip * (1 - m.grip);
        light(
          Shape.Glow,
          m.to,
          m.loadM * 2.3,
          m.tint,
          (0.34 * m.grip + 0.4 * caught) * m.power * m.holds,
        );
      }
    },
    /** A lit patch on a plate: `out` is the way the plate looks. */
    patch(
      at: Vector3,
      out: Vector3,
      radius: number,
      tint: Tint,
      power: number,
    ) {
      batch().soft(
        ...([Shape.Pool, 0, at.x, at.y, at.z, out.x, out.y, out.z, 0] as const),
        ...([...tint, power, radius, radius, 0, 0] as [
          ...Tint,
          number,
          number,
          number,
          number,
          number,
        ]),
      );
    },
    ring,
    light,
  };
}
export type TractorBeam = ReturnType<typeof createTractorBeam>;
