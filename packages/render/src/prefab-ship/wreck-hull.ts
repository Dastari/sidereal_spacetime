/**
 * The hull of a lost ship: bites out of its edge, a crack across its back, holes where the large pieces broke
 * off, bent frames inside of them, and burnt paint. So a wreck reads as one from near and from far, also for
 * somebody who comes an hour later.
 *
 * Only a picture: the plan of the ship and all that stops people and shots stay as they are. Each mesh of a
 * design is torn once, in small steps, and every wreck of that design shows it. The torn mesh hangs below the
 * whole one, as in `remote-dark.ts`, and follows its detail levels.
 */
import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexBuffer as Buffers } from "@babylonjs/core/Buffers/buffer";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  hullEdgeDistance,
  hullSurfaceAt,
  type EvaShipModel,
  type P2,
} from "@sidereal/sim/eva";
import { canAppear } from "../appear-fade";
import { moldedLightRig } from "../molded-plastic";
import { A_STEP, unpacked, type Corner } from "./cut-piece";
import { cloneShipMaterial, finishRow, hasShipFinishes } from "./ship-finishes";
import { addBar, noise, Shape, tornPlate, type Paint } from "./torn-metal";
import { TORN_OUTLINE } from "./wreck-pieces";

/** A hole through the whole hull. Places are x and minus y of the ship, metres. */
export interface Tear {
  readonly at: P2;
  /** Convex, all round. */
  readonly outline: readonly P2[];
  /** Beyond each side: x * p[0] + z * p[1] > p[2]. */
  readonly sides: readonly (readonly [number, number, number])[];
  readonly reach: number;
}
function tear(at: P2, outline: readonly P2[]): Tear {
  return {
    ...{ at, outline },
    reach: Math.max(
      ...outline.map(([x, z]) => Math.hypot(x - at[0], z - at[1])),
    ),
    sides: outline.map(([x, z], i) => {
      const [p, q] = outline[(i + 1) % outline.length]!,
        l = Math.hypot(p - x, q - z) || 1;
      let nx = (q - z) / l,
        nz = -(p - x) / l;
      if (nx * (at[0] - x) + nz * (at[1] - z) > 0) [nx, nz] = [-nx, -nz];
      return [nx, nz, nx * x + nz * z] as const;
    }),
  };
}
const inTear = ({ sides }: Tear, x: number, z: number, more = 0) =>
  sides.every(([p, q, d]) => x * p + z * q <= d + more);

/** The holes of one design, always the same: where pieces broke off, the crack, and bites out of the edge. */
export function tearsOf(
  hull: EvaShipModel,
  pieces: readonly { at: P2; half: P2; angle: number }[],
  /** Nothing that moves by itself may stand here: a gun, a dish. */
  clear: (x: number, y: number, reach: number) => boolean,
): readonly Tear[] {
  // The hull holds round its outer doors: they are the way into the wreck, and would hang in the air.
  const free = (x: number, y: number, reach: number) =>
    clear(x, y, reach) &&
    !hull.entries.some(
      ({ hatch }) => Math.hypot(hatch[0] - x, hatch[1] - y) < reach + 0.9,
    );
  const R = hull.radiusM,
    tears = pieces.map(({ at: [x, y], half, angle }) => {
      const c = Math.cos(angle),
        s = Math.sin(angle);
      return tear(
        [x, -y],
        TORN_OUTLINE.map(
          ([u, v]) =>
            [
              x + u * half[0] * c - v * half[1] * s,
              -y + u * half[0] * s + v * half[1] * c,
            ] as const,
        ),
      );
    });
  // The crack: from side to side, in short pieces that do not follow each other straight.
  const back = [0.16, -0.1, 0.27, -0.24, 0.05]
    .map((share) => {
      const y = share * R,
        inside = Array.from(
          { length: 81 },
          (_, i) => ((i - 40) / 40) * R,
        ).filter((x) => hullSurfaceAt(hull, [x, y]) !== undefined);
      return { y, from: inside[0] ?? 0, to: inside.at(-1) ?? 0 };
    })
    .filter(({ from, to }) => to > from);
  const line =
    back.find(({ y, from, to }) =>
      [0.15, 0.4, 0.6, 0.85].every((u) => free(from + (to - from) * u, y, 0.4)),
    ) ?? back[0];
  if (line) {
    const wide = Math.min(1.25, 0.34 + R * 0.032),
      from = line.from - 0.8,
      to = line.to + 0.8,
      count = Math.max(
        4,
        Math.round((to - from) / Math.min(2.6, 1.1 + R * 0.06)),
      ),
      joint = (i: number) => [
        from + ((to - from) * i) / count,
        -line.y + (noise(i + 511) - 0.5) * wide * 3.4,
        // Narrow here and there, wide at the ends.
        wide * (0.28 + 0.75 * noise(i + 523)) * (i < 1 || i >= count ? 1.5 : 1),
      ];
    // What still holds the two halves together.
    const holds = 1 + Math.floor(noise(R) * (count - 2));
    for (let i = 0; i < count; i++) {
      if (i === holds) continue;
      const [ax, az, a] = joint(i) as [number, number, number],
        [bx, bz, b] = joint(i + 1) as [number, number, number];
      if (!free((ax + bx) / 2, -(az + bz) / 2, wide)) continue;
      tears.push(
        tear(
          [(ax + bx) / 2, (az + bz) / 2],
          [
            [ax - 0.02, az - a / 2],
            [bx + 0.02, bz - b / 2],
            [bx + 0.02, bz + b / 2],
            [ax - 0.02, az + a / 2],
          ],
        ),
      );
    }
  }
  // Bites, which change the outline of the ship.
  const bites = R < 9 ? 3 : R < 20 ? 4 : 6,
    found: Tear[] = [];
  for (let i = 0; i < 240 && found.length < bites; i++) {
    const way = noise(i + 601) * Math.PI * 2,
      far = hullEdgeDistance(hull, [
        Math.sin(way) * R * 1.4,
        Math.cos(way) * R * 1.4,
      ]);
    if (!far) break;
    const [x, y] = far.point,
      size =
        Math.min(3.4, Math.max(0.85, R * 0.15)) * (0.75 + 0.6 * noise(i + 613));
    if (
      !free(x, y, size * (i < 120 ? 1.1 : 0.7)) ||
      [...found, ...tears].some(
        (o) => Math.hypot(o.at[0] - x, o.at[1] + y) < (o.reach + size) * 0.95,
      )
    )
      continue;
    const turn = noise(i + 631) * Math.PI;
    found.push(
      tear(
        [x, -y],
        Array.from({ length: 7 }, (_, k) => {
          const a = turn + (k / 7) * Math.PI * 2,
            r = size * (0.86 + 0.14 * noise(i * 7 + k));
          return [x + Math.sin(a) * r, -y + Math.cos(a) * r] as const;
        }),
      ),
    );
  }
  return [...tears, ...found];
}

/** Smooth noise over the plan, 0 to 1. */
function cloud(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    ease = (t: number) => t * t * (3 - 2 * t),
    u = ease(x - i),
    v = ease(z - j),
    at = (a: number, b: number) => noise(a * 7.31 + b * 57.7),
    low = at(i, j) + (at(i + 1, j) - at(i, j)) * u,
    high = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
  return low + (high - low) * v;
}
/** How burnt the paint is here, 0 to 1. */
export function charAt(
  tears: readonly Tear[],
  radiusM: number,
  x: number,
  z: number,
  engines: readonly P2[] = [],
) {
  let gap = Infinity;
  for (const { at, reach } of tears)
    gap = Math.min(gap, Math.hypot(x - at[0], z - at[1]) - reach * 0.7);
  const near = Math.max(0, 1 - gap / (0.08 * radiusM + 0.9)),
    patches = cloud(x / 2.6, z / 2.6) * 0.65 + cloud(x / 0.9, z / 0.9) * 0.35;
  // What was in the engines burnt out through them.
  const drive = engines.some(([ex, ey]) => Math.hypot(x - ex, z + ey) < 2.4);
  return Math.min(
    1,
    Math.max(0, near * 0.95 + (patches - (drive ? 0.12 : 0.36)) * 1.7),
  );
}

const MATT = 1 - finishRow("rubber") / 16;
interface TornMesh {
  positions: Float32Array;
  data: Map<string, { values: Float32Array; size: number }>;
  indices: Uint32Array;
}
/** One mesh without what lies in the holes. `place` brings it into the frame of the ship. */
export function* tornMesh(
  from: Mesh,
  place: Matrix,
  tears: readonly Tear[],
  burn?: (x: number, z: number) => number,
  /** The colours name the finish of the surface in their fourth number: nothing of a wreck is polished. */
  finishes = false,
  /** How bright its paint still is. */
  tone = 1,
): Generator<void, TornMesh | undefined> {
  const count = from.getTotalVertices(),
    indices = from.getIndices(),
    data: TornMesh["data"] = new Map();
  if (!indices) return;
  for (const kind of from.getVerticesDataKinds()) {
    const buffer = from.getVertexBuffer(kind) as VertexBuffer | null,
      raw = buffer?.getData();
    // What is told for each copy is not of a corner.
    if (!buffer || !raw || buffer.getIsInstanced()) continue;
    const size = buffer.getSize();
    data.set(kind, {
      values: yield* unpacked(buffer, raw, count, size),
      size,
    });
    yield;
  }
  const positions = data.get(Buffers.PositionKind)?.values;
  if (!positions) return;
  const plan = new Float32Array(count * 2),
    { m } = place;
  for (let i = 0; i < count; i++) {
    if (i && i % (4 * A_STEP) === 0) yield;
    const x = positions[i * 3]!,
      y = positions[i * 3 + 1]!,
      z = positions[i * 3 + 2]!;
    plan[i * 2] = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!;
    plan[i * 2 + 1] = x * m[2]! + y * m[6]! + z * m[10]! + m[14]!;
  }
  const kept: number[] = [],
    made: Corner[] = [];
  const corner = (one: Corner) => {
    const n = one.indexOf(1, 3);
    return n < 0 ? count + made.push(one) - 1 : one[n - 3]!;
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    if (t && t % (3 * A_STEP) === 0) yield;
    const a = indices[t]!,
      b = indices[t + 1]!,
      c = indices[t + 2]!,
      ax = plan[a * 2]!,
      az = plan[a * 2 + 1]!,
      bx = plan[b * 2]!,
      bz = plan[b * 2 + 1]!,
      cx = plan[c * 2]!,
      cz = plan[c * 2 + 1]!;
    let shapes: Corner[][] | undefined;
    for (const { at, reach, sides } of tears) {
      if (
        Math.min(ax, bx, cx) > at[0] + reach ||
        Math.max(ax, bx, cx) < at[0] - reach ||
        Math.min(az, bz, cz) > at[1] + reach ||
        Math.max(az, bz, cz) < at[1] - reach
      )
        continue;
      const next: Corner[][] = [];
      for (const shape of shapes ?? [
        [
          [a, b, c, 1, 0, 0],
          [a, b, c, 0, 1, 0],
          [a, b, c, 0, 0, 1],
        ] as Corner[],
      ]) {
        let rest = shape;
        const outside: Corner[][] = [];
        for (const [p, q, d] of sides) {
          const away = (k: Corner) =>
              k[3] * (ax * p + az * q) +
              k[4] * (bx * p + bz * q) +
              k[5] * (cx * p + cz * q) -
              d,
            inner: Corner[] = [],
            outer: Corner[] = [];
          rest.forEach((one, i) => {
            const to = rest[(i + 1) % rest.length]!,
              f = away(one),
              g = away(to);
            (f <= 0 ? inner : outer).push(one);
            if (f <= 0 === g <= 0) return;
            const k = f / (f - g),
              mix = (n: 3 | 4 | 5) => one[n] + (to[n] - one[n]) * k,
              cut: Corner = [a, b, c, mix(3), mix(4), mix(5)];
            inner.push(cut);
            outer.push(cut);
          });
          if (outer.length > 2) outside.push(outer);
          rest = inner;
          if (rest.length < 3) break;
        }
        // Beside the hole after all: it stays in one piece.
        if (rest.length < 3) next.push(shape);
        else next.push(...outside);
      }
      shapes = next;
      if (!shapes.length) break;
    }
    if (!shapes) kept.push(a, b, c);
    else
      for (const shape of shapes) {
        const at = shape.map(corner);
        for (let i = 2; i < at.length; i++)
          kept.push(at[0]!, at[i - 1]!, at[i]!);
      }
  }
  yield;
  const total = count + made.length;
  for (const [kind, one] of data) {
    const { values, size } = one,
      all = new Float32Array(total * size);
    all.set(
      values.length > count * size ? values.subarray(0, count * size) : values,
    );
    yield;
    for (const [i, [a, b, c, u, v, w]] of made.entries()) {
      if (i && i % A_STEP === 0) yield;
      for (let k = 0; k < size; k++)
        all[(count + i) * size + k] =
          values[a * size + k]! * u +
          values[b * size + k]! * v +
          values[c * size + k]! * w;
    }
    data.set(kind, { values: all, size });
    yield;
  }
  // A part of one colour has it in its material, and burns as well.
  if (burn && !data.has(Buffers.ColorKind)) {
    data.set(Buffers.ColorKind, {
      values: new Float32Array(total * 4).fill(1),
      size: 4,
    });
    yield;
  }
  const paint = burn && data.get(Buffers.ColorKind);
  if (paint)
    for (let i = 0; i < total; i++) {
      if (i && i % 500 === 0) yield;
      let x = plan[i * 2]!,
        z = plan[i * 2 + 1]!;
      if (i >= count) {
        const [a, b, c, u, v, w] = made[i - count]!;
        x = plan[a * 2]! * u + plan[b * 2]! * v + plan[c * 2]! * w;
        z = plan[a * 2 + 1]! * u + plan[b * 2 + 1]! * v + plan[c * 2 + 1]! * w;
      }
      const { values, size } = paint,
        at = i * size,
        black = burn(x, z) * 0.93,
        [r, g, b] = [values[at]!, values[at + 1]!, values[at + 2]!],
        grey = (r + g + b) / 3;
      // The rest of the paint is dull, but tells whose ship it was.
      values[at] =
        (r * 0.72 + grey * 0.28) * 0.58 * tone * (1 - black) + 0.02 * black;
      values[at + 1] =
        (g * 0.72 + grey * 0.28) * 0.56 * tone * (1 - black) + 0.0175 * black;
      values[at + 2] =
        (b * 0.72 + grey * 0.28) * 0.56 * tone * (1 - black) + 0.018 * black;
      if (finishes) values[at + 3] = MATT;
    }
  return {
    ...{ data, indices: Uint32Array.from(kept) },
    positions: data.get(Buffers.PositionKind)!.values,
  };
}

const DECK: readonly Paint[] = [
    [0.03, 0.031, 0.037, 1],
    [0.045, 0.045, 0.052, 1],
    [0.022, 0.022, 0.027, 1],
  ],
  WALL_LOW: Paint = [0.022, 0.022, 0.028, 1],
  WALL_HIGH: Paint = [0.15, 0.145, 0.15, 1],
  CABLES: readonly Paint[] = [
    [0.75, 0.32, 0.03, 1],
    [0.05, 0.2, 0.75, 1],
    [0.62, 0.05, 0.04, 1],
  ];
/** What the holes lay open: the deck, its frames, the cut walls with loose cables, and plates that drift
 * beside them. */
export function* wreckBones(
  hull: EvaShipModel,
  tears: readonly Tear[],
  paint: readonly Paint[],
): Generator<void, Shape> {
  const s = new Shape(),
    v = (x: number, y: number, z: number) => new Vector3(x, y, z),
    roofAt = (x: number, z: number) => hullSurfaceAt(hull, [x, -z]),
    quad = (p: readonly Vector3[], c: readonly Paint[]) => {
      const [a, b, d, e] = p.map(({ x, y, z }, i) => s.point(x, y, z, c[i]!));
      s.tri(a!, b!, d!);
      s.tri(a!, d!, e!);
    };
  for (const [n, one] of tears.entries()) {
    const { at, outline, reach } = one,
      CELL = 0.5,
      cells = Math.ceil(reach / CELL) + 1;
    for (let i = -cells; i <= cells; i++) {
      yield;
      for (let j = -cells; j <= cells; j++) {
        // One lattice for the whole ship, so that the frames of two holes meet.
        const x = (Math.round(at[0] / CELL) + i) * CELL,
          z = (Math.round(at[1] / CELL) + j) * CELL,
          roof = roofAt(x, z);
        if (roof === undefined || !inTear(one, x, z, 0.35)) continue;
        const h = noise(x * 3.7 + z * 11.3),
          edge = hullEdgeDistance(hull, [x, -z])?.distance ?? 9;
        // At the edge of the ship the deck went too, and only its beams are left.
        if (edge > 0.9 ? h > 0.06 : h > 0.72)
          quad(
            [
              v(x - 0.25, 0.1, z - 0.25),
              v(x + 0.25, 0.1, z - 0.25),
              v(x + 0.25, 0.1, z + 0.25),
              v(x - 0.25, 0.1, z + 0.25),
            ],
            Array(4).fill(DECK[Math.floor(h * 97) % 3]!) as Paint[],
          );
        const line = Math.round(x / CELL) % 2 === 0,
          row = Math.round(z / CELL) % 2 === 0;
        if (line)
          addBar(
            s,
            v(x, 0.22, z - 0.25),
            v(x, 0.22, z + 0.25),
            0.05,
            0.09,
            0.24,
          );
        if (row)
          addBar(s, v(x - 0.25, 0.2, z), v(x + 0.25, 0.2, z), 0.04, 0.07, 0.19);
        // Frames of the roof, broken off here and there and bent down.
        const k = noise(x * 5.1 - z * 2.9);
        if (row && roof > 1 && k > 0.42)
          addBar(
            s,
            v(x - 0.25, roof - 0.32, z),
            v(
              x + 0.27,
              roof - 0.32 - (k > 0.7 ? 0.45 * k : 0),
              z + (k - 0.6) * 0.3,
            ),
            ...([0.055, 0.1, 0.34] as const),
          );
      }
    }
    for (const [i, [ax, az]] of outline.entries()) {
      yield;
      const [bx, bz] = outline[(i + 1) % outline.length]!,
        l = Math.hypot(bx - ax, bz - az),
        parts = Math.max(1, Math.round(l / 0.45)),
        [nx, nz] = one.sides[i]!;
      for (let k = 0; k < parts; k++) {
        const point = (u: number) =>
            [ax + (bx - ax) * u, az + (bz - az) * u] as const,
          [px, pz] = point(k / parts),
          [qx, qz] = point((k + 1) / parts),
          mx = (px + qx) / 2,
          mz = (pz + qz) / 2,
          roof = roofAt(mx, mz);
        // Another hole is there already.
        if (
          roof === undefined ||
          tears.some((o) => o !== one && inTear(o, mx, mz, -0.04))
        )
          continue;
        const h = noise(n * 31 + i * 7 + k),
          top = roof + 0.12,
          out = 0.02;
        quad(
          [
            v(px + nx * out, 0.1, pz + nz * out),
            v(qx + nx * out, 0.1, qz + nz * out),
            v(qx + nx * out, top, qz + nz * out),
            v(px + nx * out, top, pz + nz * out),
          ],
          [WALL_LOW, WALL_LOW, WALL_HIGH, WALL_HIGH],
        );
        // The end of a frame in the wall, and the deck above it.
        addBar(
          s,
          v(px, 0.1, pz),
          v(px - nx * 0.05, top - 0.1, pz - nz * 0.05),
          0.05,
          0.05,
          0.3,
        );
        if (roof > 1.6)
          addBar(
            ...([s, v(px, roof * 0.55, pz), v(qx, roof * 0.55, qz)] as const),
            ...([0.05, 0.04, 0.22] as const),
          );
        // Armour bent up along the tear.
        if (h > 0.45) {
          const rise = 0.12 + 0.34 * h,
            lean = (h - 0.7) * 0.7,
            c = paint[Math.floor(h * 53) % paint.length]!;
          quad(
            [
              v(px, roof + 0.3, pz),
              v(qx, roof + 0.3, qz),
              v(qx - nx * lean, roof + 0.3 + rise * 0.6, qz - nz * lean),
              v(px - nx * lean, roof + 0.3 + rise, pz - nz * lean),
            ],
            [WALL_LOW, WALL_LOW, c, [0.3, 0.29, 0.3, 1]],
          );
        }
        // A cable that hangs out of the wall.
        if (noise(n * 17 + i * 5 + k * 3) > 0.86) {
          const c = CABLES[(n + i + k) % CABLES.length]!,
            long = 0.5 + 0.9 * h;
          let from = v(px, roof * 0.7, pz);
          for (let j = 1; j < 5; j++) {
            const u = j / 4,
              to = v(
                px - nx * long * u + (noise(j + n * 3) - 0.5) * 0.3,
                roof * 0.7 - 0.5 * Math.sin(u * 2.6) * h,
                pz - nz * long * u + (noise(j + n * 5) - 0.5) * 0.3,
              ),
              side = v(nz, 0, -nx).scale(0.035);
            quad(
              [
                from.subtract(side),
                from.add(side),
                to.add(side),
                to.subtract(side),
              ],
              [c, c, c, c],
            );
            from = to;
          }
        }
      }
    }
    // Plates that came off and never got far.
    const [ox, oz] = [at[0] / hull.radiusM, at[1] / hull.radiusM],
      away = Math.hypot(ox, oz) || 1,
      loose =
        roofAt(...at) === undefined ||
        (hullEdgeDistance(hull, [at[0], -at[1]])?.distance ?? 9) < 0.6
          ? 4
          : 1;
    for (let i = 0; i < loose; i++) {
      const h = noise(n * 13 + i + 71),
        g = noise(n * 5 + i * 3 + 83),
        size = Math.min(0.9, reach * 0.4) * (0.35 + 0.65 * h),
        far = reach * (0.35 + 0.8 * g) + (loose > 1 ? 0.4 + i * 0.5 : 0),
        a = Math.atan2(ox / away, oz / away) + (h - 0.5) * 1.8,
        middle = v(
          at[0] + Math.sin(a) * far,
          (hull.hull[0]?.roofM ?? 2.4) * (0.4 + 0.9 * g) +
            (loose > 1 ? 0 : 1.2),
          at[1] + Math.cos(a) * far,
        ),
        turn = Quaternion.RotationYawPitchRoll(
          h * 6.3,
          (g - 0.5) * 1.6,
          (h - 0.5) * 1.6,
        );
      tornPlate(middle, turn, size, n * 7 + i).add(
        s,
        paint[(n + i) % paint.length]!,
        0.8,
      );
    }
  }
  return s;
}

/** Parts of one material each are polished metal or glossy plastic. On a wreck they are matt: the same material
 * with other numbers, so that no shader has to be built for it. */
const mattOf = new WeakMap<PBRMaterial, PBRMaterial>();
function matt(material: PBRMaterial) {
  if (
    hasShipFinishes(material) ||
    /glass|decal|relief|^remote-dark/.test(material.name)
  )
    return material;
  let made = mattOf.get(material);
  if (!made) {
    made = cloneShipMaterial(material);
    made.metadata = null;
    made.metallic = 0;
    made.roughness = made.metallicTexture ? 1 : 0.8;
    made.specularIntensity = 0.4;
    made.environmentIntensity = material.environmentIntensity * 0.6;
    made.clearCoat.intensity = 0;
    mattOf.set(material, made);
    const own = made;
    material.onDisposeObservable.addOnce(() => own.dispose(false, false));
  }
  return made;
}

interface Kept {
  mesh?: Mesh;
  /** What it was made of. The far version of a ship gets its shape and its paint some time after it is seen. */
  material: Material | null;
  corners: number;
  /** There is nothing left of it. */
  gone?: boolean;
}
/** Torn meshes by whole mesh and its place in the ship. */
const torn = new WeakMap<Mesh, Map<string, Kept>>();
const placeKey = ({ m }: Matrix) => Array.from(m, (n) => n.toFixed(2)).join();

/** Shows the torn hull of one ship instead of its whole one. */
export function createWreckHull(
  root: TransformNode,
  skip: TransformNode,
  tears: () => readonly Tear[],
  { radiusM, engines = [] }: Pick<EvaShipModel, "radiusM" | "engines">,
) {
  const drives = engines.map(({ at: [x, y], lengthM }): P2 => [
    x,
    y - lengthM / 2,
  ]);
  const twins = new Map<
    AbstractMesh,
    { twin?: InstancedMesh; kept?: Kept; mask: number; on: boolean }
  >();
  const ours = new WeakSet<AbstractMesh>();
  let work: Generator<void, void> | undefined;
  const scene = root.getScene();
  const wanted = () =>
    root
      .getChildMeshes()
      .filter(
        (mesh): mesh is InstancedMesh =>
          mesh instanceof InstancedMesh &&
          !ours.has(mesh) &&
          !mesh.isDescendantOf(skip) &&
          (mesh.layerMask !== 0 || !!twins.get(mesh)?.on) &&
          !!mesh.sourceMesh.material &&
          mesh.sourceMesh.getTotalIndices() > 0,
      );
  const jointOf = (mesh: AbstractMesh): boolean =>
    !!mesh.metadata?.orbitalJoint ||
    (mesh.parent !== root &&
      !!(mesh.parent as AbstractMesh | null)?.metadata?.orbitalJoint);
  /** Where the machine stands that a moving part belongs to, in the ship. */
  const standOf = ({ metadata, parent }: AbstractMesh): Vector3 | undefined =>
    (
      (metadata?.orbitalFrame ?? parent?.metadata?.orbitalFrame) as
        Matrix | undefined
    )?.getTranslation();
  const sizeOf = (mesh: InstancedMesh) =>
    mesh.getBoundingInfo().boundingSphere.radiusWorld;
  const keys = new WeakMap<AbstractMesh, string>();
  function keyOf(mesh: InstancedMesh) {
    let key = keys.get(mesh);
    if (key) return key;
    key = jointOf(mesh)
      ? "joint"
      : placeKey(
          mesh
            .computeWorldMatrix(true)
            .multiply(root.computeWorldMatrix(true).clone().invert()),
        );
    keys.set(mesh, key);
    return key;
  }
  const keptOf = (mesh: InstancedMesh) => {
    const from = mesh.sourceMesh,
      kept = torn.get(from)?.get(keyOf(mesh));
    return kept?.material === from.material &&
      kept?.corners === from.getTotalVertices()
      ? kept
      : undefined;
  };
  /** The outer doors are the ship's own, each in the colour of its board: only their paint burns. */
  const doors = new Map<PBRMaterial, Color3>();
  function burnDoors() {
    for (const { name, material } of root.getChildMeshes())
      if (
        name.startsWith("prefab-doors:") &&
        material instanceof PBRMaterial &&
        !doors.has(material)
      ) {
        doors.set(material, material.albedoColor.clone());
        material.albedoColor.scaleInPlace(0.3);
      }
  }
  function* make(mesh: InstancedMesh): Generator<void, void> {
    const from = mesh.sourceMesh,
      key = keyOf(mesh);
    let known = torn.get(from);
    if (!known) torn.set(from, (known = new Map()));
    if (keptOf(mesh)) return;
    const { material } = from,
      of = { material, corners: from.getTotalVertices() };
    const joint = key === "joint",
      stand = joint && standOf(mesh),
      holes = joint ? [] : tears(),
      place = mesh
        .getWorldMatrix()
        .multiply(root.getWorldMatrix().clone().invert());
    // The simple version has few corners: soot at one of them darkens a whole side, and from far away the
    // ship would be lost in the dark.
    const far = /relief|^proxy/.test(material?.name ?? "");
    let found = yield* tornMesh(
      ...([from, place, holes] as const),
      // A part that moves is burnt all over, whichever way it looks.
      joint
        ? (x, z) => 0.3 + 0.5 * cloud(x * 1.7, z * 1.7)
        : (x, z) => charAt(holes, radiusM, x, z, drives) * (far ? 0.3 : 1),
      material instanceof PBRMaterial && hasShipFinishes(material),
      far ? 1.25 : 1,
    );
    // What carried it is torn away: it does not hang there on its own.
    if (stand && tears().some((one) => inTear(one, stand.x, stand.z)))
      found = undefined;
    // Somebody else was quicker, or the ship is gone.
    if (keptOf(mesh) || from.isDisposed()) return;
    const before = known.get(key)?.mesh;
    if (!found?.indices.length) {
      known.set(key, { ...of, gone: true });
      return void before?.dispose(false, false);
    }
    const made = canAppear(new Mesh(`${from.name}:torn`, scene));
    for (const [kind, { values, size }] of found.data) {
      made.setVerticesData(kind, values, false, size);
      yield;
    }
    made.setIndices(found.indices);
    made.parent = from.parent;
    made.material = material instanceof PBRMaterial ? matt(material) : material;
    made.sideOrientation = from.sideOrientation;
    made.hasVertexAlpha = from.hasVertexAlpha;
    made.receiveShadows = from.receiveShadows;
    made.isVisible = made.isPickable = false;
    // The simple version of a ship names the paint it wears without its lights.
    made.metadata = { role: "remote", unlit: from.metadata?.unlit };
    moldedLightRig(scene).include([made]);
    from.onDisposeObservable.addOnce(() => {
      if (known.get(key)?.mesh === made) known.delete(key);
      made.dispose(false, false);
    });
    known.set(key, { ...of, mesh: made });
    before?.dispose(false, false);
  }
  return {
    /** Only ships that are copies of one design can be torn: not the own one, which is made of single meshes. */
    can: () => wanted().length > 0,
    /** The next steps of tearing it. Undefined when all that is drawn now is there. */
    work() {
      if (work) return work;
      // The largest first: the hull before its lamps.
      const [next] = wanted()
        .filter((mesh) => !keptOf(mesh))
        .sort((a, b) => sizeOf(b) - sizeOf(a));
      if (!next) return;
      return (work = (function* () {
        yield* make(next);
        work = undefined;
      })());
    },
    /** Call in each picture from the moment it breaks. What is not torn yet is not shown. */
    show() {
      burnDoors();
      for (const mesh of wanted()) {
        const kept = keptOf(mesh);
        let row = twins.get(mesh);
        if (!row) {
          row = { mask: mesh.layerMask, on: false };
          twins.set(mesh, row);
          mesh.onDisposeObservable.addOnce(() => twins.delete(mesh));
          // A lamp or a pane is hidden by its dark twin in this picture, which then is what is torn.
          if (!kept) continue;
        }
        if (kept && row.kept !== kept) {
          row.kept = kept;
          row.twin?.dispose();
          row.twin = undefined;
          const twin = kept.mesh?.createInstance(`${mesh.name}:torn`);
          if (twin) {
            ours.add(twin);
            twin.parent = mesh;
            twin.isPickable = false;
            twin.metadata = { ...mesh.metadata, torn: true };
            const stand = jointOf(mesh) && standOf(mesh);
            if (stand) {
              // Out of its bearing, all parts of one machine together.
              const h = noise(stand.x * 3.1 + stand.z * 7.7),
                now = mesh
                  .computeWorldMatrix(true)
                  .multiply(root.computeWorldMatrix(true).clone().invert()),
                lean = Matrix.Translation(-stand.x, -stand.y, -stand.z)
                  .multiply(
                    Matrix.RotationYawPitchRoll(
                      (h - 0.5) * 0.9,
                      0.08 + 0.14 * h,
                      (h - 0.5) * 0.5,
                    ),
                  )
                  .multiply(Matrix.Translation(stand.x, stand.y, stand.z));
              twin.rotationQuaternion = new Quaternion();
              now
                .multiply(lean)
                .multiply(Matrix.Invert(now))
                .decompose(
                  twin.scaling,
                  twin.rotationQuaternion,
                  twin.position,
                );
            }
            twin.layerMask = row.mask;
            row.twin = twin;
          }
        }
        if (!row.on) {
          row.on = true;
          row.mask = mesh.layerMask;
          mesh.layerMask = 0;
          if (row.twin) row.twin.layerMask = row.mask;
        }
        if (row.twin && row.twin.isVisible !== mesh.isVisible)
          row.twin.isVisible = mesh.isVisible;
      }
    },
    /** Whole again. */
    hide() {
      work?.return();
      work = undefined;
      for (const [mesh, row] of twins) {
        if (row.on) mesh.layerMask = row.mask;
        row.twin?.dispose();
      }
      twins.clear();
      for (const [paint, colour] of doors) paint.albedoColor.copyFrom(colour);
      doors.clear();
    },
  };
}
export type WreckHull = ReturnType<typeof createWreckHull>;
