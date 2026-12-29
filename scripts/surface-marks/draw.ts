/**
 * (#3024) Paints the pictures of the marks that hits leave: every material has its own, seen from the front, 2 by 2 radii.
 * Red and green the slope, blue the height, alpha how much of the skin is gone.
 *   npx tsx scripts/surface-marks/draw.ts OUT.raw [size]; scripts/surface-marks/pack.py makes the files of it.
 */
import { writeFileSync } from "node:fs";
import {
  MARKED,
  MARK_LAYERS,
  NOISE_LAYER,
  SINGLE,
  STEEPEST,
  SURFACE_LEVEL as LEVEL,
  TORN,
  VARIANTS,
  type MarkedMaterial,
} from "../../packages/render/src/surface-marks/looks";

const TAU = 2 * Math.PI;
const hash = (x: number, y: number, s: number) => {
  let h =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 668265263) ^
    Math.imul((s * 7) | 0, 974634777);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 1 below `a`, 0 above `b`. */
const under = (a: number, b: number, x: number) => 1 - smooth(a, b, x);
const bump = (at: number, wide: number, x: number) =>
  Math.exp(-(((x - at) / wide) ** 2));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function noise(x: number, y: number, s: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    u = fx * fx * (3 - 2 * fx),
    v = fy * fy * (3 - 2 * fy);
  return mix(
    mix(hash(ix, iy, s), hash(ix + 1, iy, s), u),
    mix(hash(ix, iy + 1, s), hash(ix + 1, iy + 1, s), u),
    v,
  );
}
const cloud = (x: number, y: number, s: number) =>
  0.55 * noise(x, y, s) +
  0.3 * noise(x * 2.1, y * 2.1, s + 1) +
  0.15 * noise(x * 4.3, y * 4.3, s + 2);
/** Noise round a circle, without a seam. */
const round = (a: number, many: number, s: number) =>
  noise(19 + Math.cos(a) * many, 19 + Math.sin(a) * many, s);
const turnOf = (x: number, y: number) => (Math.atan2(y, x) / TAU + 1) % 1;
/** The same with corners: brittle stuff breaks in straight pieces. */
function corners(turn: number, many: number, s: number) {
  const t = turn * many,
    i = Math.floor(t);
  return mix(hash(i % many, 5, s), hash((i + 1) % many, 5, s), t - i);
}
/** Cells: nearest and second nearest distance, and the number of the cell. */
function cells(x: number, y: number, s: number): [number, number, number] {
  let a = 9,
    b = 9,
    id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = Math.floor(x) + i,
        cy = Math.floor(y) + j,
        d = Math.hypot(cx + hash(cx, cy, s) - x, cy + hash(cx, cy, s + 1) - y);
      if (d < a) [b, a, id] = [a, d, hash(cx, cy, s + 2)];
      else if (d < b) b = d;
    }
  return [a, b, id];
}
/** Cracks that run out from the middle: 0 to 1 on one. */
function rays(
  x: number,
  y: number,
  s: number,
  { many = 6, from = 0.35, to = 0.9, wide = 0.016, crooked = 0.12 } = {},
) {
  const r = Math.hypot(x, y),
    t = turnOf(x, y) * many;
  let out = 0;
  for (let k = -1; k <= 1; k++) {
    const i = (Math.floor(t) + k + many) % many,
      lean =
        Math.floor(t) +
        k +
        0.2 +
        0.6 * hash(i, 1, s) +
        crooked * (noise(r * 7, i * 3, s) - 0.5) * (many / 6),
      side = Math.abs(t - lean) * r * (TAU / many),
      long = from + (to - from) * hash(i, 2, s);
    out = Math.max(
      out,
      under(wide * 0.3, wide * (1.35 - 0.8 * r), side) *
        under(long - 0.12, long, r),
    );
  }
  return out;
}

interface Point {
  h: number;
  gone: number;
}
/** One hit in its middle, in radii; `s` is another one each time. */
type Hit = (x: number, y: number, s: number, r: number, a: number) => Point;

const HITS: Record<MarkedMaterial, Hit> = {
  shell(x, y, s, r, a) {
    const hole = 0.24 + 0.025 * round(a, 1.4, s),
      hair = rays(x, y, s, { many: 6, from: 0.38, to: 0.85, wide: 0.014 });
    return {
      h: mix(
        LEVEL + 0.17 * bump(hole + 0.07, 0.05, r) - 0.14 * hair,
        0.02,
        under(hole - 0.04, hole + 0.02, r),
      ),
      gone: Math.max(0.7 * under(hole + 0.05, hole + 0.16, r), hair * 0.9),
    };
  },
  gloss(x, y, s, r) {
    // The piece that is out has five to seven straight sides; a second one hangs half loose.
    const t = turnOf(x, y),
      n = 5 + Math.floor(hash(2, 2, s) * 3),
      edge = 0.24 + 0.3 * corners((t + hash(3, 3, s)) % 1, n, s),
      out = under(edge - 0.012, edge + 0.012, r),
      step = under(
        edge + 0.05,
        edge + 0.075,
        r * (1 + 0.5 * corners(t, n + 2, s + 1) - 0.25),
      ),
      crack = rays(x, y, s + 3, {
        many: 5,
        from: 0.62,
        to: 0.97,
        wide: 0.022,
        crooked: 0.05,
      });
    return {
      h: mix(
        LEVEL - 0.09 * step - 0.2 * crack,
        0.02 + 0.1 * noise(x * 5, y * 5, s),
        out,
      ),
      gone: Math.max(0.95 * step * (1 - out), crack * 0.95),
    };
  },
  polymer(x, y, s, r, a) {
    const ox = 0.05 * (hash(1, 6, s) - 0.5),
      rr = Math.hypot(x - ox, y),
      hole = 0.15 + 0.03 * round(a, 1.2, s),
      thick = 0.6 + 0.6 * round(a, 1.4, s + 1),
      lip = bump(0.37, 0.095 * thick, rr) * 0.25 * thick,
      twist = 0.03 * Math.sin(a * 2 + r * 26 + hash(1, 1, s) * 6),
      string =
        bump(
          0,
          0.028,
          noise(r * 3, 3, s) * 0.5 -
            0.25 +
            ((turnOf(x, y) * 3 + hash(4, 1, s)) % 1) * r -
            0.2 * r,
        ) *
        smooth(0.42, 0.5, r) *
        under(0.62, 0.8, r);
    return {
      h: mix(
        LEVEL -
          0.62 * under(0.1, 0.36, rr) +
          lip +
          twist * under(0.3, 0.42, rr) +
          0.13 * string,
        0.02,
        under(hole - 0.05, hole + 0.04, rr),
      ),
      gone: 0.35 * lip * 4 + 0.45 * string,
    };
  },
  enamel(x, y, s, r, a) {
    const n = 9 + Math.floor(hash(1, 2, s) * 5),
      edge =
        0.4 +
        0.42 * corners(turnOf(x, y), n, s) ** 1.3 +
        0.05 * noise(x * 9, y * 9, s),
      hole = 0.16 + 0.08 * round(a, 1.8, s + 1),
      stray =
        smooth(0.73, 0.76, noise(x * 7 + 3, y * 7, s + 4)) *
        under(0.7, 0.95, r),
      gone = Math.max(under(edge - 0.014, edge + 0.014, r), stray);
    return {
      h: mix(
        LEVEL -
          0.27 * under(0.08, 0.6, r) -
          0.085 * gone +
          bump(hole + 0.06, 0.05, r) * 0.25 * (0.3 + 0.7 * round(a, 3, s + 2)) +
          0.02 * noise(x * 20, y * 20, s) * gone,
        0.02,
        under(hole - 0.05, hole + 0.03, r),
      ),
      gone,
    };
  },
  steel(x, y, s, r, a) {
    const hole = 0.17 + 0.09 * round(a, 1.6, s),
      lips = 0.35 + 0.65 * round(a, 3.2, s + 1),
      // Splinters of the round scratch outwards.
      dash =
        smooth(0.6, 0.85, noise(turnOf(x, y) * 44, r * 3, s + 2)) *
        under(0.35, 0.8, r);
    return {
      h: mix(
        LEVEL -
          0.36 * under(0.1, 0.82, r) +
          bump(hole + 0.08, 0.06, r) * 0.42 * lips -
          0.03 * dash,
        0.02,
        under(hole - 0.05, hole + 0.03, r),
      ),
      gone: Math.max(
        under(hole + 0.12, hole + 0.2 + 0.14 * lips, r),
        dash * 0.85,
      ),
    };
  },
  casting(x, y, s, r, a) {
    const edge = 0.42 + 0.2 * round(a, 2.6, s) + 0.1 * noise(x * 8, y * 8, s),
      out = under(edge - 0.03, edge + 0.03, r),
      grain = cells(x * 11, y * 11, s),
      coarse = cells(x * 4.5, y * 4.5, s + 5),
      crack = rays(x, y, s, {
        many: 4,
        from: 0.55,
        to: 0.85,
        wide: 0.04,
        crooked: 0.7,
      });
    return {
      h:
        LEVEL -
        out *
          (0.22 +
            0.32 * under(0, 0.45, r) +
            0.2 * coarse[2] -
            0.09 * grain[0]) -
        0.3 * crack * (1 - out),
      gone: out * (0.72 + 0.28 * grain[2]),
    };
  },
  alloy(x, y, s, r, a) {
    // Thin sheet tears in a few pointed tongues that curl outwards; no two are as long or as wide.
    const n = 5 + Math.floor(hash(7, 1, s) * 2),
      warped =
        turnOf(x, y) +
        0.05 * Math.sin(a * 2 + hash(6, 1, s) * 9) +
        0.035 * Math.sin(a * 3 + hash(6, 2, s) * 9),
      t = (((warped % 1) + 1) % 1) * n,
      i = Math.floor(t) % n,
      f = Math.abs(t - Math.floor(t) - 0.35 - 0.3 * hash(i, 3, s)) * 2,
      hole = 0.17 + 0.05 * round(a, 2, s),
      long = 0.3 + 0.3 * hash(i, 4, s),
      tip =
        mix(long, hole + 0.03, Math.min(1, f) ** 0.85) +
        0.025 * noise(x * 14, y * 14, s),
      tongue =
        smooth(hole - 0.01, hole + 0.02, r) *
        under(tip - 0.012, tip + 0.012, r),
      slit =
        under(
          0.012,
          0.03,
          Math.abs(t - Math.floor(t) - (t - Math.floor(t) > 0.5 ? 1 : 0)) *
            r *
            (TAU / n),
        ) * under(0.42, 0.55, r);
    return {
      h: mix(
        LEVEL -
          0.24 * under(0.2, 0.95, r) +
          tongue * (0.1 + 0.3 * smooth(hole, tip, r)) -
          0.25 * slit,
        0.02,
        under(hole - 0.03, hole + 0.02, r),
      ),
      gone: Math.max(tongue, 0.7 * slit),
    };
  },
  copper(x, y, s, r, a) {
    const lobes =
        0.5 +
        0.5 *
          Math.sin(
            a * (7 + Math.floor(hash(1, 9, s) * 3)) + 3 * round(a, 1.5, s),
          ),
      rim = 0.36 + 0.03 * lobes,
      crown = bump(rim, 0.075 + 0.02 * lobes, r) * (0.2 + 0.05 * lobes),
      ball = cells(x * 4.2, y * 4.2, s + 2),
      drop =
        Math.sqrt(Math.max(0, 1 - (ball[0] / 0.2) ** 2)) *
        smooth(0.5, 0.56, r) *
        under(0.8, 0.9, r) *
        (ball[2] > 0.45 ? 1 : 0);
    return {
      h:
        LEVEL -
        0.68 * under(0.05, 0.34, r) +
        crown +
        0.17 * drop +
        0.03 * Math.sin(r * 40) * under(0.25, 0.32, r),
      gone: Math.max(
        under(rim + 0.07, rim + 0.12 + 0.05 * lobes, r),
        drop > 0.05 ? 1 : 0,
      ),
    };
  },
  deckplate(x, y, s) {
    // Comes in from the left, digs in, and leaves a burr on the right.
    const bend = 0.07 * Math.sin(x * 2 + hash(1, 1, s) * 6),
      v = y - bend,
      along = (x + 0.78) / 1.36,
      half =
        0.17 *
        clamp(along) ** 0.7 *
        under(0.9, 1.0, along) *
        (0.85 + 0.3 * noise(x * 9, 1, s)),
      side = Math.abs(v),
      cut = half > 0.004 ? under(half * 0.45, half, side) : 0,
      groove = 0.5 + 0.5 * Math.sin(v * 95 + 5 * noise(x * 3, v * 9, s)),
      burr =
        bump(0.64, 0.075, x) * under(0.1, 0.25, side) +
        bump(half + 0.035, 0.03, side) *
          smooth(0.1, 0.5, along) *
          under(0.92, 1, along) *
          0.6,
      flake = 0.07 + half * 1.25 + 0.16 * (noise(x * 8, y * 8 + 5, s) - 0.35),
      off =
        under(flake - 0.012, flake + 0.012, side) *
        smooth(-0.86, -0.8, x) *
        under(0.72, 0.78, x + 0.1 * noise(y * 9, 2, s)),
      skip =
        under(0.02, 0.03, Math.abs(v + 0.3 - 0.1 * hash(2, 2, s))) *
        smooth(-0.3, -0.25, x) *
        under(0.2, 0.3, x);
    return {
      h:
        LEVEL -
        0.08 * off -
        cut * (0.22 + 0.36 * clamp(along)) +
        0.07 * groove * cut +
        0.25 * burr -
        0.1 * skip,
      gone: Math.max(off, skip),
    };
  },
  grating(x, y, s) {
    // Bars lie across; two of them are cut and bent away, dark below.
    const row = Math.round(y / 0.2),
      cutBar = Math.abs(row) <= 1 && !(row === 1 && hash(1, 1, s) > 0.6),
      left = -0.22 - 0.14 * hash(row, 2, s),
      right = 0.2 + 0.16 * hash(row, 3, s),
      far = cutBar
        ? Math.max(0, x < 0 ? x - (left - 0.32) : right + 0.32 - x)
        : 0,
      bent = far * far * (hash(row, x < 0 ? 4 : 5, s) - 0.5) * 2.4,
      side = Math.abs(y - row * 0.2 - bent),
      there = cutBar ? (x < left || x > right ? 1 : 0) : 1,
      bar = under(0.048, 0.062, side) * there,
      post = under(0.028, 0.04, Math.abs(Math.abs(x) - 0.62)),
      whole = under(0.6, 0.78, Math.hypot(x * 0.95, y * 1.25)),
      stump = cutBar ? smooth(0.12, 0.32, far) : 0,
      solid = Math.max(bar, post);
    return {
      h: mix(
        LEVEL,
        mix(0.03, LEVEL + 0.22 * stump * (hash(row, 7, s) - 0.25), solid),
        whole,
      ),
      gone: whole * solid * stump,
    };
  },
  rubber(x, y, s, r) {
    const bend = 0.05 * Math.sin(x * 4 + hash(1, 1, s) * 6),
      half = 0.06 * Math.max(0, 1 - (x / 0.55) ** 2) ** 0.6,
      side = Math.abs(y - bend),
      deep = half > 0 ? under(half * 0.4, half + 0.015, side) : 0,
      pucker = bump(half + 0.075, 0.065, side) * under(0.45, 0.72, Math.abs(x));
    return {
      h: mix(
        LEVEL -
          0.14 * under(0.05, 0.6, r) +
          0.2 * pucker * (0.75 + 0.25 * Math.sin(x * 34)),
        0.05,
        deep,
      ),
      gone: 0.55 * pucker,
    };
  },
  cloth(x, y, s) {
    // An L or a cross, never round: threads break one by one.
    const thread = (u: number, k: number) => hash(Math.floor(u * 26), k, s),
      arm = (u: number, v: number, k: number) => {
        const long =
          (v > 0 ? 0.36 : 0.3 * hash(9, k, s)) + 0.12 * thread(u, k + 2);
        return (
          under(0.105, 0.13, Math.abs(u) + 0.12 * thread(v, k) - 0.03) *
          under(long - 0.01, long + 0.01, Math.abs(v))
        );
      },
      deep = Math.max(
        arm(x, y * (hash(3, 3, s) > 0.5 ? 1 : -1), 1),
        arm(y, x * (hash(4, 4, s) > 0.5 ? 1 : -1), 4),
      ),
      square = Math.max(Math.abs(x), Math.abs(y)),
      weave = 0.5 + 0.25 * (Math.sin(x * 163) + Math.sin(y * 163)),
      // Loose ends lie across the hole and stand out of its border.
      edge = 0.24 + 0.2 * thread(y, 12),
      edge2 = 0.24 + 0.2 * thread(x, 15),
      loose = Math.max(
        smooth(0.7, 0.72, thread(y, 11)) *
          under(edge, edge + 0.02, Math.abs(x)) *
          under(0.3, 0.34, Math.abs(y)) *
          smooth(0.02, 0.05, Math.abs(x - 0.25 * thread(y, 13))),
        smooth(0.7, 0.72, thread(x, 14)) *
          under(edge2, edge2 + 0.02, Math.abs(y)) *
          under(0.3, 0.34, Math.abs(x)),
      );
    return {
      h: mix(
        LEVEL +
          0.07 *
            under(0.25, 0.75, Math.hypot(x, y) * 0.6 + square * 0.4) *
            weave +
          0.07 * loose,
        0.05,
        deep * (1 - 0.8 * loose),
      ),
      gone: loose * 0.85,
    };
  },
  carpet(x, y, s, r, a) {
    const tuft = cells(turnOf(x, y) * 26 + 0.001, r * 9, s),
      ends = 0.5 + 0.5 * Math.sin(turnOf(x, y) * TAU * 23 + 7 * round(a, 2, s)),
      hole = 0.2 + 0.12 * ends + 0.08 * round(a, 2.2, s),
      deep = under(hole - 0.03, hole + 0.03, r),
      pressed = under(0.45, 0.8, r),
      bead = cells(x * 13, y * 13, s + 3);
    return {
      h: mix(
        LEVEL -
          0.12 * pressed +
          0.26 * pressed * (0.5 - tuft[0]) * (0.4 + ends),
        0.12 + 0.12 * noise(x * 14, y * 14, s),
        deep,
      ),
      gone:
        (1 - deep) *
        under(hole + 0.1, hole + 0.24, r) *
        smooth(0.45, 0.25, bead[0]),
    };
  },
  hide(x, y, s) {
    // Two crooked tears meet in a corner. The flap between them has pulled back, and foam pushes out of the gap.
    const flip = hash(1, 1, s) > 0.5 ? 1 : -1,
      u =
        x * flip +
        0.2 +
        0.07 * Math.sin(y * 5 + hash(1, 2, s) * 6) +
        0.05 * noise(y * 9, 1, s),
      v =
        y +
        0.2 +
        0.07 * Math.sin(x * 5 + hash(1, 3, s) * 6) +
        0.05 * noise(x * 9, 2, s),
      inside = Math.min(u, v),
      along = Math.max(u, v),
      long = (u > v ? 0.62 : 0.5) + 0.12 * hash(u > v ? 1 : 2, 5, s),
      gap =
        0.25 *
        clamp(1 - along / long) ** 0.55 *
        (0.8 + 0.4 * noise(x * 6, y * 6, s + 1)),
      open =
        smooth(-0.012, 0.012, inside) *
        under(gap - 0.015, gap + 0.015, inside) *
        (along < long ? 1 : 0),
      flap =
        bump(gap + 0.06, 0.06, inside) *
        under(long * 0.7, long * 1.05, along) *
        (inside > 0 ? 1 : 0),
      lipped =
        bump(-0.045, 0.035, inside) *
        under(long * 0.7, long, along) *
        smooth(-0.12, -0.02, inside),
      foam = cells(x * 13, y * 13, s + 2),
      wrinkle =
        rays(x + 0.1 * flip, y + 0.1, s, {
          many: 7,
          from: 0.5,
          to: 0.95,
          wide: 0.06,
          crooked: 0.4,
        }) *
        (1 - open);
    return {
      h: mix(
        LEVEL + 0.24 * flap + 0.12 * lipped - 0.08 * wrinkle,
        LEVEL - 0.12 - 0.34 * foam[0] - 0.12 * noise(x * 7, y * 7, s + 4),
        open,
      ),
      gone: open * (0.75 + 0.25 * foam[2]),
    };
  },
  glass(x, y, s, r) {
    // Long straight cracks of very uneven length, some of them forked, and only close to the pit a few rings.
    const n = 9 + Math.floor(hash(4, 4, s) * 4),
      crack = rays(x, y, s, {
        many: n,
        from: 0.3,
        to: 0.99,
        wide: 0.015,
        crooked: 0.035,
      }),
      fork =
        rays(x, y, s + 9, {
          many: 5,
          from: 0.5,
          to: 0.9,
          wide: 0.01,
          crooked: 0.05,
        }) * smooth(0.3, 0.34, r),
      t = turnOf(x, y) * n,
      i = Math.floor(t),
      bent = r * (0.92 + 0.16 * Math.abs(t - i - 0.5)),
      ring = (at: number, k: number, share: number) =>
        under(0.003, 0.011, Math.abs(bent - at - 0.05 * hash(i, k, s))) *
        (hash(i, k + 1, s) < share ? 1 : 0),
      web = Math.max(
        ring(0.15, 3, 0.8),
        ring(0.27, 5, 0.45),
        ring(0.45, 7, 0.2),
      ),
      pit = under(0.035, 0.07, r),
      shell = under(0.08, 0.15 + 0.07 * hash(i, 6, s), r);
    return {
      h:
        LEVEL -
        0.6 * pit -
        0.2 * shell * (0.6 + 0.4 * Math.sin(r * 70)) -
        0.13 * Math.max(crack, web, fork),
      gone: Math.max(crack * 0.85, web * 0.6, fork * 0.6, shell * 0.7, pit),
    };
  },
  lens(x, y, s, r, a) {
    // Small plates that hang together, the middle ones pushed in.
    const reach = 0.62 + 0.22 * round(a, 2, s),
      c = cells(x * 6.5, y * 6.5, s),
      line =
        under(0.02, 0.09, c[1] - c[0]) *
        under(reach - 0.12, reach, r + 0.12 * c[2]),
      pressed = under(0.12, 0.5, r),
      out = r < 0.3 && c[2] > 0.55 ? under(0.2, 0.34, r) : 0,
      long = rays(x, y, s + 4, {
        many: 3,
        from: 0.8,
        to: 0.98,
        wide: 0.012,
        crooked: 0.2,
      });
    return {
      h:
        LEVEL -
        0.25 * pressed * (0.5 + c[2]) -
        0.14 * Math.max(line, long) -
        0.4 * out -
        0.4 * under(0.06, 0.11, r),
      gone: Math.max(line * 0.95, long * 0.8) * (1 - out),
    };
  },
  ceramic(x, y, s, r) {
    // Shells: each breaks out further and shallower than the one before, with straight sides.
    const t = turnOf(x, y),
      ring = (size: number, n: number, k: number) => {
        const edge = size * (0.68 + 0.55 * corners(t, n, s + k));
        return under(edge - 0.012, edge + 0.012, r);
      },
      one = ring(0.62, 6, 1),
      two = ring(0.42, 7, 2),
      three = ring(0.22, 5, 3),
      wave = 0.035 * Math.sin(r * 42) * two,
      crack = rays(x, y, s, {
        many: 3,
        from: 0.85,
        to: 0.99,
        wide: 0.022,
        crooked: 0.1,
      });
    return {
      h:
        LEVEL -
        0.13 * one -
        0.17 * two -
        0.33 * three +
        wave -
        0.02 * noise(x * 25, y * 25, s) * one -
        0.25 * crack * (1 - one),
      gone: Math.max(one, crack * 0.8),
    };
  },
  composite(x, y, s, r) {
    const strand = (u: number, v: number, k: number) => {
        const row = Math.floor(v * 11),
          long = 0.3 + 0.55 * hash(row, k, s) ** 1.4;
        return (
          under(long - 0.08, long, Math.abs(u)) *
          under(0.2, 0.4, Math.abs(v)) *
          (0.55 + 0.45 * Math.sin((v * 11 - row) * Math.PI))
        );
      },
      one = strand(x, y, 1),
      two = strand(y, x, 2),
      torn = Math.max(one, two),
      hole = 0.18 + 0.12 * noise(x * 9 + 20, y * 9 + 20, s);
    return {
      h: mix(
        LEVEL + torn * (one > two ? 0.24 : 0.08) - 0.2 * under(0.15, 0.6, r),
        0.03,
        under(hole - 0.05, hole + 0.03, r),
      ),
      gone: smooth(0.12, 0.34, torn),
    };
  },
  board(x, y, s) {
    const strip = Math.floor(x * 13 + 0.7 * noise(y * 3, 4, s)),
      long =
        (y > 0
          ? 0.25 + 0.6 * hash(strip, 1, s)
          : 0.2 + 0.5 * hash(strip, 2, s)) * under(0.24, 0.42, Math.abs(x)),
      out =
        long > 0.05
          ? under(long - 0.05 * hash(strip, 3, s), long + 0.02, Math.abs(y))
          : 0,
      fibre = noise(x * 46, y * 5, s + 1),
      hole = 0.15 + 0.1 * noise(x * 8 + 9, y * 5, s),
      lift =
        out < 0.5
          ? bump(long + 0.05, 0.05, Math.abs(y)) *
            under(0.3, 0.4, Math.abs(x)) *
            hash(strip, 4, s)
          : 0;
    return {
      h: mix(
        LEVEL +
          0.16 * lift -
          out * (0.12 + 0.13 * hash(strip, 5, s) + 0.12 * fibre),
        0.05 + 0.1 * fibre,
        under(hole - 0.05, hole + 0.05, Math.hypot(x, y * 0.8)),
      ),
      gone: out,
    };
  },
  stone(x, y, s, r, a) {
    const edge =
        0.5 +
        0.28 * corners(turnOf(x, y), 8, s) +
        0.08 * (cloud(x * 6, y * 6, s) - 0.5),
      out = under(edge - 0.05, edge + 0.03, r),
      face = cells(x * 3.4, y * 3.4, s + 2),
      tilt =
        (hash(Math.floor(face[2] * 999), 1, s) - 0.5) * x +
        (hash(Math.floor(face[2] * 999), 2, s) - 0.5) * y,
      crumb = cells(x * 7.5, y * 7.5, s + 5),
      loose =
        crumb[2] > 0.72
          ? under(0.12, 0.26, crumb[0]) *
            smooth(edge, edge + 0.06, r) *
            under(0.85, 0.95, r)
          : 0;
    return {
      h:
        LEVEL -
        out *
          (0.16 +
            0.3 * under(0, 0.5, r) +
            0.17 * face[2] +
            0.4 * tilt +
            0.09 * cloud(x * 14, y * 14, s)) +
        0.16 * loose +
        0 * a,
      gone: Math.max(out, loose),
    };
  },
  crystal(x, y, s, r) {
    // It splits along three directions of planes: steps with straight sides, each a different broken corner.
    const turn = hash(8, 8, s) * TAU,
      dir = (k: number) =>
        x * Math.cos(turn + (k * TAU) / 6) + y * Math.sin(turn + (k * TAU) / 6),
      step = (size: number, seed: number) => {
        let out = -9;
        for (let k = 0; k < 6; k++) {
          const near = hash(k, seed, s);
          // Some sides are missing: there the next one runs through.
          out = Math.max(
            out,
            dir(k) - size * (near < 0.82 ? 0.55 + near : 1.75),
          );
        }
        return under(-0.009, 0.009, out);
      },
      one = step(0.44, 1),
      two = step(0.27, 2) * one,
      three = step(0.12, 3),
      facet = (seed: number) => dir(Math.floor(hash(seed, 9, s) * 6)),
      lines = Math.max(
        ...[0, 1, 2].map(
          (k) =>
            under(
              0.005,
              0.014,
              Math.abs(dir(k) - 0.5 * (hash(k, 7, s) - 0.5)),
            ) * under(0.5 + 0.4 * hash(k, 5, s), 0.92, r),
        ),
      );
    return {
      h:
        LEVEL -
        0.17 * one -
        0.18 * two -
        0.33 * three +
        0.2 * one * facet(1) +
        0.3 * two * facet(2) -
        0.12 * lines * (1 - one),
      gone: Math.max(one * (0.5 + 0.35 * two), lines * 0.75),
    };
  },
  ice(x, y, s, r, a) {
    const edge = 0.32 + 0.14 * round(a, 3, s),
      crushed = under(edge - 0.05, edge + 0.05, r),
      n = 9,
      t = turnOf(x, y) * n,
      i = Math.floor(t),
      main = rays(x, y, s, {
        many: n,
        from: 0.55,
        to: 0.96,
        wide: 0.026,
        crooked: 0.25,
      }),
      // Feathers leave the long cracks at an angle.
      f = Math.abs(t - i - 0.5) * 2,
      feather =
        under(
          0.05,
          0.16,
          Math.abs(((r * 9 + f * 1.6 + hash(i, 3, s)) % 1) - 0.5),
        ) *
        smooth(0.45, 0.9, 1 - f + 0.4 * hash(i, 5, s)) *
        under(0.5, 0.8, r) *
        smooth(edge, edge + 0.08, r),
      snow = cells(x * 10, y * 10, s);
    return {
      h:
        LEVEL -
        crushed * (0.2 + 0.3 * under(0, 0.3, r) + 0.14 * snow[2]) -
        0.14 * main * (1 - crushed) -
        0.05 * feather,
      gone: Math.max(
        crushed * (0.75 + 0.25 * snow[2]),
        main * 0.95,
        feather * 0.45,
      ),
    };
  },
  powder(x, y, s, r, a) {
    // A soft uneven patch of film is gone, and one or two strips of it tore off further.
    const strip = (k: number, wide: number) => {
        const at = (hash(k, 8, s) * 0.45 + k * 0.5) * TAU + 0.5 * (r - 0.4),
          off =
            Math.atan2(Math.sin(a - at), Math.cos(a - at)) * Math.max(r, 0.2);
        return (
          under(wide * 0.75, wide, Math.abs(off)) * (0.25 + 0.2 * hash(k, 7, s))
        );
      },
      lobe = round(a, 1.5, s),
      edge =
        0.25 +
        0.24 * lobe +
        0.05 * round(a, 4, s + 2) +
        Math.max(strip(0, 0.13), hash(3, 7, s) > 0.4 ? strip(1, 0.09) : 0),
      off = under(edge - 0.014, edge + 0.014, r),
      hole = 0.13 + 0.035 * round(a, 1.3, s),
      wrinkle = Math.sin(r * 46 + 3 * noise(x * 3, y * 3, s));
    return {
      h: mix(
        LEVEL -
          0.42 * under(0.04, 0.8, r) -
          0.05 * off +
          0.2 * bump(edge + 0.045, 0.035, r) * (0.35 + 0.65 * lobe) +
          0.009 *
            wrinkle *
            smooth(edge + 0.08, edge + 0.14, r) *
            under(0.6, 0.86, r),
        0.02,
        under(hole - 0.03, hole + 0.03, r),
      ),
      gone: off,
    };
  },
};

/** What light and plasma do: metal melts and runs, plastic sags and blisters, threads and board char, brittle stuff glazes. */
type Way = "run" | "sag" | "char" | "glaze";
const BURNS: Record<MarkedMaterial, readonly [Way, wide: number]> = {
  ...{ shell: ["sag", 0.4], gloss: ["sag", 0.46], polymer: ["sag", 0.34] },
  ...{ enamel: ["run", 0.36], steel: ["run", 0.38], casting: ["run", 0.42] },
  ...{ alloy: ["run", 0.46], copper: ["run", 0.4], deckplate: ["run", 0.3] },
  ...{ grating: ["run", 0.44], rubber: ["sag", 0.3], cloth: ["char", 0.42] },
  ...{ carpet: ["char", 0.48], hide: ["char", 0.36], glass: ["glaze", 0.3] },
  ...{ lens: ["sag", 0.36], ceramic: ["glaze", 0.42], board: ["char", 0.4] },
  ...{ composite: ["char", 0.32], stone: ["glaze", 0.46] },
  ...{ crystal: ["glaze", 0.34], ice: ["glaze", 0.5] },
  ...{ powder: ["sag", 0.42] },
};
function burnt(id: MarkedMaterial, x: number, y: number, s: number): Point {
  const [way, wide] = BURNS[id],
    runs = way === "run" ? 0.6 : way === "sag" ? 0.9 : 0,
    run =
      smooth(0.52, 0.78, noise(x * (way === "sag" ? 3.6 : 5.5) + 30, 3, s)) *
      smooth(0.05, -0.2, y),
    yy = y < 0 ? y / (1 + runs * run) : y,
    r = Math.hypot(x, yy),
    a = Math.atan2(yy, x),
    rim = wide - 0.04 + 0.08 * round(a, 1.8, s),
    // What the bullet does to it stays to be seen round the molten middle, only softer.
    own = HITS[id](x, y, s, Math.hypot(x, y), a),
    edge = smooth(rim + 0.02, rim + 0.14, r);
  let h = LEVEL,
    gone = 0;
  if (way === "run") {
    const crater = under(rim - 0.24, rim, r),
      lip = bump(rim + 0.05, 0.085, r),
      ball = cells(x * 5, y * 5, s + 6),
      drop =
        ball[2] > 0.6
          ? Math.sqrt(Math.max(0, 1 - (ball[0] / 0.24) ** 2)) *
            smooth(rim + 0.1, rim + 0.16, r) *
            under(0.75, 0.88, r)
          : 0;
    h +=
      -0.68 * crater * (0.75 + 0.25 * smooth(0, 0.2, r)) +
      0.24 * lip * (0.6 + 0.4 * round(a, 3, s + 1)) +
      0.035 * Math.sin(r * 34 + 5 * noise(x * 3, y * 3, s)) * crater +
      0.15 * drop;
    gone = Math.max(0.85 * lip, 0.6 * crater, drop > 0.05 ? 0.8 : 0);
  } else if (way === "sag") {
    const crater = under(rim - 0.13, rim, r),
      lip = bump(rim + 0.05, 0.075, r),
      blister = cells(x * 6, y * 6, s + 6),
      bubble =
        Math.sqrt(Math.max(0, 1 - (blister[0] / 0.4) ** 2)) *
        under(rim + 0.14, rim + 0.34, r) *
        smooth(rim, rim + 0.1, r) *
        blister[2];
    h += -0.68 * crater + 0.25 * lip + 0.13 * bubble;
    gone = 0.4 * lip;
  } else if (way === "char") {
    const fray = noise(x * 24, y * 24, s + 3),
      crater = under(rim - 0.1, rim + 0.04 * fray, r),
      scale = cells(x * 9, y * 9, s + 4);
    h +=
      -0.66 * crater +
      (0.14 * scale[0] - 0.08) * under(rim + 0.05, rim + 0.3, r) +
      0.09 * bump(rim + 0.06, 0.06, r);
    gone = 0;
  } else {
    // A smooth pool with fine cracks in it.
    const pool = under(rim - 0.2, rim, r),
      craze = cells(x * 7, y * 7, s + 4);
    h +=
      -0.42 * pool +
      0.09 * bump(rim + 0.03, 0.05, r) -
      0.07 * under(0.02, 0.07, craze[1] - craze[0]) * under(rim, rim + 0.1, r);
    gone =
      0.5 * under(rim, rim + 0.05, r) +
      0.3 * under(0.02, 0.07, craze[1] - craze[0]) * pool;
  }
  return {
    h: h + 0.6 * edge * (Math.max(0.3, own.h) - LEVEL),
    gone: Math.max(gone, 0.75 * edge * own.gone),
  };
}

/** Several hits in one place: the deepest counts, and skin that one of them took is gone. Between holes that
 * lie so close brittle skin is gone too. */
const BRITTLE = new Set<MarkedMaterial>([
  "enamel",
  "gloss",
  "ceramic",
  "casting",
  "stone",
  "board",
]);
function torn(id: MarkedMaterial, x: number, y: number, s: number): Point {
  let high = 0,
    low = 0,
    gone = 0;
  const many = id === "hide" || id === "grating" || id === "deckplate" ? 3 : 5;
  for (let i = 0; i < many; i++) {
    const a = i * 2.4 + hash(i, 1, s) * 1.6,
      far = i ? 0.2 + 0.24 * hash(i, 2, s) : 0.06,
      size = (i ? 0.42 + 0.16 * hash(i, 3, s) : 0.64) * (many === 3 ? 1.3 : 1),
      px = (x - Math.cos(a) * far) / size,
      py = (y - Math.sin(a) * far) / size,
      p = HITS[id](px, py, s * 7 + i, Math.hypot(px, py), Math.atan2(py, px));
    high = Math.max(high, p.h - LEVEL);
    low = Math.min(low, p.h - LEVEL);
    gone = Math.max(gone, p.gone);
  }
  const r = Math.hypot(x, y);
  if (BRITTLE.has(id)) {
    const off = under(
      -0.012,
      0.012,
      r - 0.34 - 0.3 * corners(turnOf(x, y), 11, s + 40),
    );
    gone = Math.max(gone, off * 0.95);
    low = Math.min(low, -0.09 * off - 0.14 * under(0.1, 0.5, r));
  } else if (id === "steel" || id === "alloy" || id === "copper")
    low = Math.min(low, -0.2 * under(0.2, 0.8, r));
  return { h: LEVEL + low + high * mix(1, 0.4, smooth(0, 0.15, -low)), gone };
}

/** One layer, `size` by `size` points of four bytes. */
export function paintMark(layer: number, size: number, out: Uint8Array) {
  if (layer === NOISE_LAYER) {
    // The same on both sides, for this one is laid side by side.
    const wrap = (u: number, v: number, n: number, s: number) => {
      const at = (i: number, j: number) =>
          hash(((i % n) + n) % n, ((j % n) + n) % n, s),
        x = u * n,
        y = v * n,
        i = Math.floor(x),
        j = Math.floor(y),
        p = smooth(0, 1, x - i),
        q = smooth(0, 1, y - j);
      return mix(
        mix(at(i, j), at(i + 1, j), p),
        mix(at(i, j + 1), at(i + 1, j + 1), p),
        q,
      );
    };
    for (let y = 0, o = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        for (let k = 0; k < 4; k++, o++) {
          const n = 4 + 3 * k;
          out[o] = Math.round(
            255 *
              clamp(
                0.5 * wrap(x / size, y / size, n, k) +
                  0.3 * wrap(x / size, y / size, 2 * n + 1, k + 9) +
                  0.2 * wrap(x / size, y / size, 5 * n, k + 5),
              ),
          );
        }
    return out;
  }
  const id = MARKED[Math.floor(layer / VARIANTS)]!,
    variant = layer % VARIANTS,
    // Painted finer than it is kept, so that edges are smooth.
    fine = 3,
    wide = size + 2,
    heights = new Float32Array(wide * wide),
    step = 2 / size;
  for (let j = 0; j < wide; j++)
    for (let i = 0; i < wide; i++) {
      let h = 0,
        gone = 0;
      for (let q = 0; q < fine * fine; q++) {
        const x = (i - 1 + ((q % fine) + 0.5) / fine) * step - 1,
          y = (j - 1 + (Math.floor(q / fine) + 0.5) / fine) * step - 1,
          r = Math.hypot(x, y),
          s = 100 + layer,
          p =
            variant < SINGLE
              ? HITS[id](x, y, s, r, Math.atan2(y, x))
              : variant < SINGLE + TORN
                ? torn(id, x, y, s)
                : burnt(id, x, y, s),
          // Flat before the border, so that no square shows.
          whole = under(0.84, 0.98, r);
        h += mix(LEVEL, clamp(p.h), whole);
        gone += clamp(p.gone) * whole;
      }
      heights[j * wide + i] = h / fine ** 2;
      if (i && j && i <= size && j <= size)
        out[((j - 1) * size + i - 1) * 4 + 3] = Math.round(
          (255 * gone) / fine ** 2,
        );
    }
  for (let j = 1; j <= size; j++)
    for (let i = 1; i <= size; i++) {
      const at = j * wide + i,
        o = ((j - 1) * size + i - 1) * 4,
        slope = (a: number, b: number) =>
          Math.round(
            127.5 *
              (1 +
                Math.max(
                  -1,
                  Math.min(
                    1,
                    (heights[b]! - heights[a]!) / (2 * step) / STEEPEST,
                  ),
                )),
          );
      out[o] = slope(at - 1, at + 1);
      out[o + 1] = slope(at - wide, at + wide);
      out[o + 2] = Math.round(255 * heights[at]!);
    }
  return out;
}

if (process.argv[1]?.endsWith("surface-marks/draw.ts")) {
  const size = Number(process.argv[3] ?? 256),
    bytes = size * size * 4,
    out = new Uint8Array(bytes * MARK_LAYERS),
    [part = 0, parts = 1] = (process.argv[4] ?? "")
      .split("/")
      .filter(Boolean)
      .map(Number);
  // `part/parts`: several of these at once, one file each.
  for (let layer = 0; layer < MARK_LAYERS; layer++)
    if (layer % parts === part)
      paintMark(layer, size, out.subarray(layer * bytes, (layer + 1) * bytes));
  writeFileSync(process.argv[2]!, out);
}
