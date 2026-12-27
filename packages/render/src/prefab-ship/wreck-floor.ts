/**
 * The deck of a lost ship under the places where its hull broke: burnt floor, plates sprung out of it, fallen
 * frames, loose cables and splinters. Only a picture. It lies low and only where a person can stand, so nothing
 * goes through a wall or a machine and nobody has to walk round it.
 */
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import type { P2 } from "@sidereal/sim/eva";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import {
  addBar,
  BLACK,
  CLEAR,
  noise,
  Shape,
  SOOT,
  STEEL,
  STEEL_LIT,
  type Paint,
} from "./torn-metal";
import type { Tear } from "./wreck-hull";

const CABLES: readonly Paint[] = [
  [0.85, 0.36, 0.03, 1],
  [0.05, 0.22, 0.8, 1],
  [0.7, 0.05, 0.04, 1],
];
/** Sprung plates have the grey of the deck. */
const PLATE: Paint = [0.34, 0.345, 0.37, 1],
  PLATE_LOW: Paint = [0.13, 0.13, 0.145, 1];
/** Between two looks at the clock. */
const LOOKS = 6;

export interface WreckFloor {
  /** Lies flat on the deck and lets it shine through. */
  soot: Shape;
  metal: Shape;
  /** Places of the ship where a broken cable spits. */
  sparks: P2[];
}
export function* wreckFloor(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tears: readonly Tear[],
): Generator<void, WreckFloor> {
  const soot = new Shape(),
    metal = new Shape(),
    sparks: P2[] = [];
  const { shipId, deckId, ...frame } = prefabWalkFrame(doc, catalog),
    walk = { shipId, deckId, ...frame };
  yield;
  /** Here x and z of the scene below the ship. */
  const free = (x: number, z: number, bodyM: number) =>
      canOccupyDeck(walk, { shipId, deckId, position: [x, -z] }, bodyM),
    v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  /** A flat ribbon along points of the floor. */
  const ribbon = (
    points: readonly Vector3[],
    wide: number,
    c: Paint,
    into = metal,
  ) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!,
        l = Math.hypot(b.x - a.x, b.z - a.z) || 1,
        x = (-(b.z - a.z) / l) * wide,
        z = ((b.x - a.x) / l) * wide,
        [p, q, r, s] = [
          into.point(a.x - x, a.y, a.z - z, c),
          into.point(a.x + x, a.y, a.z + z, c),
          into.point(b.x + x, b.y, b.z + z, c),
          into.point(b.x - x, b.y, b.z - z, c),
        ];
      into.tri(p, q, r);
      into.tri(p, r, s);
    }
  };
  function blot(x: number, z: number, r: number, seed: number) {
    const n = 13,
      ring = (scale: number, c: Paint) =>
        Array.from({ length: n }, (_, i) => {
          const a = (i / n) * Math.PI * 2,
            far = r * scale * (0.72 + 0.5 * noise(seed * 31 + i));
          return soot.point(
            x + Math.sin(a) * far,
            0.045,
            z + Math.cos(a) * far,
            c,
          );
        }),
      middle = soot.point(x, 0.045, z, [
        ...SOOT.slice(0, 3),
        0.92,
      ] as unknown as Paint),
      dark = ring(0.45, SOOT),
      end = ring(1, CLEAR);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      soot.tri(middle, dark[i]!, dark[j]!);
      soot.tri(dark[i]!, end[i]!, end[j]!);
      soot.tri(dark[i]!, end[j]!, dark[j]!);
    }
  }
  for (const [n, { at, reach, outline }] of tears.entries()) {
    // The crack goes through the deck as well.
    if (outline.length === 4) {
      const [a, b, c, d] = outline as [P2, P2, P2, P2],
        points: Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const u = i / 6,
          k = 0.3 + 0.4 * noise(n * 11 + i),
          x =
            (a[0] + (b[0] - a[0]) * u) * k +
            (d[0] + (c[0] - d[0]) * u) * (1 - k),
          z =
            (a[1] + (b[1] - a[1]) * u) * k +
            (d[1] + (c[1] - d[1]) * u) * (1 - k);
        if (free(x, z, 0.12)) points.push(v(x, 0.055, z));
        else {
          if (points.length > 1) ribbon(points, 0.09, BLACK);
          points.length = 0;
        }
      }
      if (points.length > 1) {
        ribbon(points, 0.09, BLACK);
        // The lip that came up beside it.
        const lip = points
          .map((p) => v(p.x + 0.03, 0.07, p.z + 0.12))
          .filter((p) => free(p.x, p.z, 0.04));
        if (lip.length === points.length) ribbon(lip, 0.025, STEEL_LIT);
      }
    }
    let laid = 0;
    for (let i = 0; i < 150 && laid < 16 + reach * 6; i++) {
      if (i % LOOKS === LOOKS - 1) yield;
      const h = noise(n * 101 + i * 7 + 3),
        g = noise(n * 57 + i * 13 + 11),
        a = noise(n * 37 + i * 3) * Math.PI * 2,
        far = (reach + 0.9) * Math.sqrt(g),
        x = at[0] + Math.sin(a) * far,
        z = at[1] + Math.cos(a) * far;
      if (!free(x, z, 0.24)) continue;
      const kind = laid++ % 6;
      if (kind === 0) blot(x, z, 1.1 + 1.1 * h, n * 9 + i);
      else if (kind === 1 || kind === 4) {
        // A plate of the deck that sprang up on one side.
        // Large where there is room for it.
        const size = (free(x, z, 0.6) ? 0.34 : 0.17) + 0.17 * h,
          turn = Quaternion.RotationYawPitchRoll(
            a,
            (0.16 + 0.3 * g) * Math.min(1, 0.26 / size),
            0.1 * (h - 0.5),
          ),
          corners = [
            [-1, -1],
            [1, -0.9],
            [0.9, 1],
            [-0.85, 0.8],
          ].map(([u, w]) =>
            v(u! * size, 0, w! * size)
              .applyRotationQuaternion(turn)
              .add(v(x, 0.06 + size * 0.4, z)),
          );
        if (corners.some((k) => !free(k.x, k.z, 0.02))) continue;
        blot(x, z, size * 1.9, n * 5 + i);
        const [p, q, r, s] = corners.map((k, j) =>
          metal.point(k.x, Math.max(0.05, k.y), k.z, j % 2 ? PLATE : PLATE_LOW),
        );
        metal.tri(p!, q!, r!);
        metal.tri(p!, r!, s!);
      } else if (kind === 2) {
        // A frame that came down.
        const long = 0.8 + 1.3 * h,
          ex = x + Math.sin(a * 3) * long,
          ez = z + Math.cos(a * 3) * long;
        if (!free(ex, ez, 0.14) || !free((x + ex) / 2, (z + ez) / 2, 0.1))
          continue;
        addBar(
          metal,
          v(x, 0.09, z),
          v(ex, 0.09 + 0.12 * g, ez),
          0.075,
          0.06,
          0.62,
        );
        const [bx, bz] = [x + (ez - z) * 0.35, z - (ex - x) * 0.35];
        if (h > 0.4 && free(bx, bz, 0.1))
          addBar(
            ...([metal, v(x, 0.1, z)] as const),
            v(bx, 0.14, bz),
            ...([0.05, 0.045, 0.5] as const),
          );
      } else if (kind === 3) {
        const points: Vector3[] = [];
        let [cx, cz, way] = [x, z, a];
        for (let j = 0; j < 14; j++) {
          points.push(v(cx, 0.07, cz));
          way += (noise(n * 3 + i + j * 5) - 0.5) * 1.9;
          cx += Math.sin(way) * 0.17;
          cz += Math.cos(way) * 0.17;
          if (!free(cx, cz, 0.05)) break;
        }
        if (points.length < 4) continue;
        ribbon(points, 0.034, CABLES[(n + i) % CABLES.length]!);
        if (sparks.length < 3 && h > 0.35) sparks.push([cx, -cz]);
      } else
        for (let j = 0; j < 6; j++) {
          const k = noise(n * 7 + i * 5 + j),
            far = 0.55 * noise(j * 9 + i),
            t = k * 6.28,
            px = x + Math.sin(t) * far,
            pz = z + Math.cos(t) * far,
            size = 0.05 + 0.1 * k;
          if (!free(px, pz, 0.17)) continue;
          metal.tri(
            metal.point(px - size, 0.06, pz, STEEL),
            metal.point(px + size, 0.07, pz - size * 0.6, STEEL_LIT),
            metal.point(px, 0.09, pz + size, PLATE),
          );
        }
    }
  }
  return { soot, metal, sparks };
}
