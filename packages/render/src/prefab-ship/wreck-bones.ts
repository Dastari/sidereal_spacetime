/**
 * What the holes in a lost ship lay open: the rooms under its roof with their broken walls and burnt machines,
 * the torn edge of the armour, frames broken off along it, and plates that still hang by one side. Built once for
 * a design, from its published plan: nothing in it tells what this one ship carried.
 */
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  hullEdgeDistance,
  hullSurfaceAt,
  type EvaShipModel,
} from "@sidereal/sim/eva";
import {
  addBar,
  LIGHT,
  noise,
  Shape,
  tornPlate,
  type Paint,
} from "./torn-metal";
import { cellOf, type OpenRooms } from "./design-rooms";
import { inTear, tearsNear, wholeHoles, type Tear } from "./wreck-tears";

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const STEEL: Paint = [0.2, 0.198, 0.21, 1],
  DARK: Paint = [0.04, 0.04, 0.048, 1],
  WALL: Paint = [0.33, 0.325, 0.33, 1],
  FLOOR: Paint = [0.16, 0.16, 0.175, 1],
  MACHINE: Paint = [0.25, 0.245, 0.255, 1],
  CABLES: readonly Paint[] = [
    [0.55, 0.22, 0.02, 1],
    [0.04, 0.14, 0.5, 1],
    [0.45, 0.04, 0.03, 1],
  ];
const blend = (a: Paint, b: Paint, k: number): Paint => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
  a[2] + (b[2] - a[2]) * k,
  1,
];
const times = ([r, g, b]: Paint, k: number): Paint => [r * k, g * k, b * k, 1];
/** How far the walls of the dark stand back under the roof, so that its torn edge juts out over the room. */
const UNDER_M = 0.4,
  /** The armour lies on the roof of the rooms. */
  ARMOUR_M = 0.36,
  CELL = 0.5;

export function* wreckBones(
  hull: EvaShipModel,
  tears: readonly Tear[],
  paint: readonly Paint[],
  { floors, walls, things }: OpenRooms,
): Generator<void, Shape> {
  const s = new Shape(),
    near = tearsNear(tears, UNDER_M + 0.4),
    roofAt = (x: number, z: number) => hullSurfaceAt(hull, [x, -z]),
    open = (x: number, z: number, more: number, but?: Tear) =>
      near(x, z).some(
        (one) =>
          one !== but &&
          Math.abs(x - one.at[0]) < one.reach + more &&
          Math.abs(z - one.at[1]) < one.reach + more &&
          inTear(one, x, z, more),
      );
  const quad = (p: readonly Vector3[], c: readonly Paint[]) => {
    const [a, b, d, e] = p.map(({ x, y, z }, i) => s.point(x, y, z, c[i]!));
    s.tri(a!, b!, d!);
    s.tri(a!, d!, e!);
  };
  /** One side of a thing, in the light that falls on it. `low` for its first two corners. */
  const face = (p: readonly Vector3[], c: Paint, low = 1) => {
    const n = Vector3.Cross(
        p[1]!.subtract(p[0]!),
        p[2]!.subtract(p[0]!),
      ).normalize(),
      k = 0.32 + 0.68 * Math.abs(Vector3.Dot(n, LIGHT)),
      [dim, lit] = [times(c, k * low), times(c, k)];
    quad(p, [dim, dim, lit, lit]);
  };

  // The deck of the rooms: whole for the most part, gone in some places, where its beams are left.
  const seen = new Set<string>(),
    inFloor = (x: number, z: number) => floors.has(cellOf(x, -z)),
    tileOf = (x: number, z: number) =>
      noise(Math.floor(x) * 3.7 + Math.floor(z) * 11.3),
    bitOf = (x: number, z: number) => noise(x * 5.1 - z * 2.9),
    /** At the edge of the ship the deck went too, and only its beams are left. */
    laid = (x: number, z: number) =>
      roofAt(x, z) !== undefined &&
      ((hullEdgeDistance(hull, [x, -z])?.distance ?? 9) > 0.8
        ? tileOf(x, z) * 0.8 + bitOf(x, z) * 0.2 > 0.12
        : bitOf(x, z) > 0.6);
  for (const { at, reach } of tears) {
    const cells = Math.ceil((reach + UNDER_M) / CELL) + 1;
    for (let i = -cells; i <= cells; i++) {
      yield;
      for (let j = -cells; j <= cells; j++) {
        // One lattice for the whole ship, so that the decks of two holes meet.
        const x = (Math.round(at[0] / CELL) + i + 0.5) * CELL,
          z = (Math.round(at[1] / CELL) + j + 0.5) * CELL,
          key = x + "," + z;
        if (seen.has(key) || !open(x, z, UNDER_M + 0.3)) continue;
        seen.add(key);
        if (roofAt(x, z) === undefined) continue;
        const tile = tileOf(x, z),
          bit = bitOf(x, z),
          room = inFloor(x, z);
        if (laid(x, z)) {
          const c = blend(
              times(room ? FLOOR : DARK, 0.65 + 0.5 * tile + 0.2 * bit),
              // Some rooms had a floor in the colour of the ship.
              times(paint[Math.floor(tile * 37) % paint.length]!, 0.4),
              room && tile > 0.8 ? 0.6 : 0,
            ),
            y = room ? 0.1 : 0.06,
            sides = [
              [-1, 0],
              [0, -1],
              [1, 0],
              [0, 1],
            ].map(([u, w]) => laid(x + u! * CELL, z + w! * CELL)),
            corners: Vector3[] = [];
          // It is torn off slantwise, not in steps: no corner where two of its neighbours are gone.
          for (const [k, [u, w]] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].entries()) {
            const [p, q] = [
              [0, 1],
              [1, 2],
              [2, 3],
              [3, 0],
            ][k]!;
            if (sides[p!] || sides[q!])
              corners.push(v(x + u! * 0.25, y, z + w! * 0.25));
          }
          if (corners.length > 2)
            quad(
              [
                corners[0]!,
                corners[1]!,
                corners[2]!,
                corners.at(3) ?? corners[2]!,
              ],
              [c, times(c, 0.9), c, times(c, 1.12)],
            );
        } else if (bit > 0.25)
          addBar(
            ...([s, v(x, 0, z - 0.25), v(x, 0, z + 0.25)] as const),
            ...([0.05, 0.08, 0.13] as const),
          );
      }
    }
  }

  // Walls between the rooms, broken off at different heights.
  for (const { a, b } of walls) {
    yield;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]),
      count = Math.max(1, Math.round(l / CELL)),
      stretch = 1.5 + 2.6 * noise(a[0] * 3.3 + b[1] * 5.9 + 7);
    if (l < 0.05) continue;
    const [dx, dz] = [(b[0] - a[0]) / l, (a[1] - b[1]) / l],
      height = (i: number) => {
        const x = a[0] + (dx * l * i) / count,
          z = -a[1] + (dz * l * i) / count,
          roof = Math.min(2.6, (roofAt(x, z) ?? 2.2) - 0.1),
          far = (l * i) / count,
          // Whole for a stretch, then down in one slanting tear. No two walls alike.
          part = far / stretch,
          rough = (k: number) => noise(Math.floor(k) * 3.7 + a[0] * 7.7 + a[1]),
          [low, high] = [rough(part), rough(part + 1)],
          h =
            low +
            (high - low) * Math.min(1, (part % 1) * 2.2) +
            (noise(x * 7.7 + z * 3.3) - 0.5) * 0.22;
        // Under the roof that is left it stands as it was.
        return open(x, z, -0.1)
          ? roof * Math.min(1, Math.max(0.16, 0.2 + 0.95 * h * h))
          : roof;
      };
    for (let i = 0; i < count; i++) {
      const at = (k: number, side: number, y: number) =>
          v(
            a[0] + (dx * l * k) / count - dz * side,
            y,
            -a[1] + (dz * l * k) / count + dx * side,
          ),
        m = at(i + 0.5, 0, 0);
      if (!open(m.x, m.z, UNDER_M)) continue;
      const [h, g] = [height(i), height(i + 1)],
        // Panels of a metre, some in the colour of the ship.
        panel = noise(Math.floor(i / 2) * 3.1 + a[0] + a[1] * 5),
        c = blend(
          times(WALL, 0.72 + 0.4 * panel),
          paint[Math.floor(panel * 91) % paint.length]!,
          panel > 0.72 ? 0.45 : 0.1,
        );
      for (const side of [-0.07, 0.07])
        face(
          [
            at(i, side, 0.1),
            at(i + 1, side, 0.1),
            at(i + 1, side, g),
            at(i, side, h),
          ],
          c,
          0.45,
        );
      face(
        [
          at(i, -0.07, h),
          at(i + 1, -0.07, g),
          at(i + 1, 0.07, g),
          at(i, 0.07, h),
        ],
        STEEL,
      );
    }
  }

  // What stood in them, burnt out.
  for (const [n, { corners, topM }] of things.entries()) {
    yield;
    const mx = corners.reduce((t, p) => t + p[0], 0) / corners.length,
      mz = -corners.reduce((t, p) => t + p[1], 0) / corners.length;
    if (
      corners.length < 3 ||
      topM < 0.2 ||
      !(open(mx, mz, 0.2) || corners.some((p) => open(p[0], -p[1], 0.1)))
    )
      continue;
    const h = Math.min(topM, (roofAt(mx, mz) ?? 2.4) - 0.2) * 0.96,
      band = paint[n % paint.length]!,
      // Each third one was in the colour of the ship all over.
      c = blend(
        times(MACHINE, 0.75 + 0.6 * noise(n * 7.1 + topM)),
        band,
        noise(n * 2.3 + topM) > 0.66 ? 0.55 : 0.12,
      ),
      ring = (shrink: number, y: number) =>
        corners.map((p) =>
          v(mx + (p[0] - mx) * shrink, y, mz + (-p[1] - mz) * shrink),
        ),
      sides = (low: Vector3[], high: Vector3[], c: Paint, k = 1) =>
        low.forEach((p, i) => {
          const j = (i + 1) % low.length;
          face([p, low[j]!, high[j]!, high[i]!], c, k);
        }),
      lid = (p: Vector3[], c: Paint) => {
        for (let i = 2; i < p.length; i++)
          face([p[0]!, p[i - 1]!, p[i]!, p[i]!], c);
      };
    sides(ring(0.97, 0.1), ring(0.97, h * 0.62), c, 0.45);
    sides(ring(0.99, h * 0.62), ring(0.99, h * 0.74), times(band, 0.8));
    sides(ring(0.95, h * 0.74), ring(0.86, h), c);
    lid(ring(0.86, h), times(c, 1.15));
    const kind = noise(n * 5.3 + mx);
    if (kind < 0.4) {
      // Its cover is gone, and there is nothing in it any more.
      sides(ring(0.62, h), ring(0.58, h + 0.07), times(c, 0.8));
      lid(ring(0.5, h + 0.075), DARK);
    } else if (kind < 0.75) {
      // A second block on it, knocked over.
      const [dx, dz] = [(kind - 0.57) * 0.6, (noise(n + 3) - 0.5) * 0.3],
        over = (p: Vector3[], k: number) =>
          p.map(({ x, y, z }) =>
            v(x + dx * k, y + (x - mx) * 0.22 * k, z + dz * k),
          );
      sides(
        ring(0.6, h - 0.02),
        over(ring(0.52, h + 0.3), 1),
        times(band, 0.6),
      );
      lid(over(ring(0.52, h + 0.3), 1), times(band, 0.75));
    }
  }

  const roofFrames = new Set<string>();
  for (const [n, one] of tears.entries())
    for (const [i, [ax, az]] of one.outline.entries()) {
      yield;
      const [bx, bz] = one.outline[(i + 1) % one.outline.length]!,
        l = Math.hypot(bx - ax, bz - az),
        parts = Math.max(1, Math.round(l / 0.42)),
        [nx, nz] = one.sides[i]!,
        [tx, tz] = [(bx - ax) / l, (bz - az) / l];
      if (l < 0.06) continue;
      const point = (k: number, out: number, y: number) =>
        v(
          ax + tx * ((l * k) / parts) + nx * out,
          y,
          az + tz * ((l * k) / parts) + nz * out,
        );
      // The dark under the roof, up to where the light still comes. Strips beside each other have one together.
      const step = l / parts,
        more = Math.ceil(UNDER_M / step);
      for (let k = -more; k < parts + more; k++) {
        const m = point(k + 0.5, UNDER_M, 0),
          roof = roofAt(m.x, m.z);
        if (
          (k < 0 && -k * step > UNDER_M + step * 0.6) ||
          roof === undefined ||
          open(m.x, m.z, UNDER_M - 0.03, one)
        )
          continue;
        const [p, q] = [point(k, UNDER_M, 0), point(k + 1, UNDER_M, 0)],
          low = times(DARK, 1.3 + 0.5 * noise(n * 31 + i * 7 + k));
        quad(
          [
            ...[v(p.x, 0.05, p.z), v(q.x, 0.05, q.z)],
            ...[v(q.x, roof + 0.05, q.z), v(p.x, roof + 0.05, p.z)],
          ],
          [low, low, times(DARK, 0.4), times(DARK, 0.4)],
        );
      }
      /** Until here a plate hangs already. */
      let taken = -1;
      for (let k = 0; k < parts; k++) {
        const m = point(k + 0.5, 0, 0),
          roof = roofAt(m.x, m.z);
        // Another strip of this hole goes on there.
        if (roof === undefined || open(m.x, m.z, -0.03, one)) continue;
        const h = noise(n * 31 + i * 7 + k),
          g = noise(n * 17 + i * 5 + k * 3),
          seed = (at: number) => noise(n * 41 + i * 13 + at),
          c = paint[Math.floor(g * 53) % paint.length]!,
          top = roof + ARMOUR_M;
        // The torn edge of the roof: armour, what is under it, and splinters that point into the hole.
        const [p, q] = [k, k + 1],
          deep = (at: number) => roof - 0.02 - 0.26 * seed(at),
          rise = (at: number) => top + 0.07 * (seed(at + 5) - 0.6);
        face(
          [
            point(p, -0.01, deep(p)),
            point(q, -0.01, deep(q)),
            point(q, 0.01, roof + 0.2),
            point(p, 0.01, roof + 0.2),
          ],
          times(STEEL, 0.55),
        );
        face(
          [
            point(p, 0, roof + 0.2),
            point(q, 0, roof + 0.2),
            point(q, 0, rise(q)),
            point(p, 0, rise(p)),
          ],
          times(STEEL, 1.5),
        );
        for (const [u, w] of [
          [p, p + 0.55],
          [p + 0.5, q],
        ] as const) {
          const d = seed(u * 2 + 9);
          if (d < 0.62) continue;
          const a = point(u, 0.02, top - 0.05),
            b = point(w, 0.02, top - 0.05),
            tip = point(
              u + (w - u) * (0.2 + 0.6 * seed(u + 3)),
              -0.05 - 1.1 * (d - 0.6),
              top - 0.16 + 0.5 * (d - 0.8),
            );
          face([a, b, tip, tip], times(d > 0.8 ? c : STEEL, 0.75));
        }
        // A plate that still hangs by this side: bent up by what burst out, or down into the room.
        if (k > taken && h > 0.7 && l > 0.5) {
          const wide = Math.min(parts - k, 1 + Math.floor(g * 3)),
            up = seed(k + 31) > 0.4;
          taken = k + wide - 1;
          hanging(
            point(k + 0.05, 0.03, top),
            point(k + wide - 0.05, 0.03, top),
            v(-nx, 0, -nz),
            ...([up, 0.45 + 0.75 * seed(k + 37), seed(k + 43)] as const),
            c,
          );
        }
        // Frames of the roof, one at each second rib, broken off sooner or later and bent down.
        const alongX = Math.abs(nx) > Math.abs(nz),
          rib = Math.round(alongX ? m.z : m.x),
          off = (alongX ? m.z : m.x) - rib,
          name = [Math.round(m.x * 2), Math.round(m.z * 2), alongX].join();
        if (Math.abs(off) < 0.22 && g > 0.3 && !roofFrames.has(name)) {
          roofFrames.add(name);
          const long = 0.25 + 1.25 * h * h + (g > 0.85 ? 0.5 : 0),
            down = (0.15 + 0.9 * seed(k + 53)) * long,
            aside = (seed(k + 59) - 0.5) * 0.5 * long,
            y = roof - 0.12,
            start = v(m.x + nx * 0.3, y, m.z + nz * 0.3),
            knee = v(
              m.x - nx * long * 0.45,
              y - down * 0.12,
              m.z - nz * long * 0.45,
            ),
            end = v(
              m.x - nx * long - nz * aside,
              y - down,
              m.z - nz * long + nx * aside,
            );
          addBar(s, start, knee, 0.07, 0.11, 0.3);
          addBar(s, knee, end, 0.06, 0.1, 0.34);
        }
        // A cable that hangs down from the edge.
        if (g > 0.84) {
          const colour = CABLES[(n + i + k) % CABLES.length]!,
            long = 0.6 + 1.1 * h;
          let last = point(k + 0.5, -0.02, roof - 0.05);
          for (let j = 1; j < 5; j++) {
            const to = point(
                k + 0.5 + (seed(j + 61) - 0.5) * 0.5,
                -0.05 - 0.09 * j * h,
                roof - 0.05 - (long * j) / 4,
              ),
              side = v(tx, 0, tz).scale(0.045);
            quad(
              [
                last.subtract(side),
                last.add(side),
                to.add(side),
                to.subtract(side),
              ],
              [colour, colour, colour, colour],
            );
            last = to;
          }
        }
      }
    }

  /** Bent three times on the way to its torn end, painted on one side and bare on the other. */
  function hanging(
    a: Vector3,
    b: Vector3,
    into: Vector3,
    up: boolean,
    long: number,
    seed: number,
    c: Paint,
  ) {
    const along = b.subtract(a),
      steps = 3;
    let angle = up ? 0.7 + 0.9 * seed : -0.35 - 0.5 * seed,
      [p, q] = [a, b];
    for (let i = 0; i < steps; i++) {
      const way = into
          .scale(Math.cos(angle))
          .add(v(0, Math.sin(angle), 0))
          .scale(long / steps),
        // Narrower, and torn off slantwise at the end.
        last = i === steps - 1,
        [x, y] = last ? [0.35 * seed, 0.45 * (1 - seed)] : [0.05, 0.06],
        r = p.add(way.scale(last ? 0.6 + 0.8 * seed : 1)).add(along.scale(x)),
        t = q
          .add(way.scale(last ? 1.3 - 0.8 * seed : 1))
          .subtract(along.scale(y)),
        out = Vector3.Cross(along, way).normalize().scale(0.05);
      if (out.y < 0) out.scaleInPlace(-1);
      // Bent over backwards its painted side looks down.
      const flip = angle > Math.PI / 2,
        [paintSide, bare] = [times(c, 0.85), times(STEEL, 0.8)];
      const [pp, qq, rr, tt] = [p, q, r, t].map((k) => k.add(out));
      face([pp!, qq!, tt!, rr!], flip ? bare : paintSide);
      face([p, q, t, r], flip ? paintSide : bare);
      face([p, r, rr!, pp!], times(STEEL, 1.3));
      face([q, t, tt!, qq!], times(STEEL, 1.3));
      if (last) face([r, t, tt!, rr!], times(STEEL, 1.6));
      [p, q] = [r, t];
      angle += up ? 0.35 + 0.5 * seed : -0.25 - 0.4 * seed;
    }
  }

  // Plates that came off and never got far.
  for (const [n, { at, reach, crack }] of wholeHoles(tears).entries()) {
    yield;
    if (crack) continue;
    const [ox, oz] = [at[0] / hull.radiusM, at[1] / hull.radiusM],
      away = Math.hypot(ox, oz) || 1,
      loose =
        roofAt(...at) === undefined ||
        (hullEdgeDistance(hull, [at[0], -at[1]])?.distance ?? 9) < 0.9
          ? 5
          : 2;
    for (let i = 0; i < loose; i++) {
      const h = noise(n * 13 + i + 71),
        g = noise(n * 5 + i * 3 + 83),
        size = Math.min(0.9, reach * 0.4) * (0.35 + 0.65 * h),
        far = reach * (0.35 + 0.8 * g) + (loose > 2 ? 0.4 + i * 0.5 : 0),
        a = Math.atan2(ox / away, oz / away) + (h - 0.5) * 1.8,
        middle = v(
          at[0] + Math.sin(a) * far,
          (hull.hull[0]?.roofM ?? 2.4) * (0.4 + 0.9 * g) +
            (loose > 2 ? 0 : 1.2),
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
