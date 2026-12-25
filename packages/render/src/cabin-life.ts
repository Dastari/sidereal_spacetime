/**
 * What moves on the furniture of a ship (#907): water runs while somebody stands at a tap or at the
 * shower, the pot on the stove steams and the plates under it glow. Looks only. All of it aboard is
 * one draw, and nothing is made for a ship without a kitchen and a washroom.
 */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  createFeelBatch,
  packDirection,
  Shape,
  type FeelBatch,
} from "./weapon-feel/batch";

/** On a piece, metres: right of its middle, over the floor, to the front. */
type Spot = readonly [x: number, y: number, z: number];
interface Fittings {
  /** Where water leaves, and how high the water below stands. */
  water?: { from: readonly Spot[]; to: number };
  /** The top of a pot that boils. */
  pots?: readonly Spot[];
  /** Plates that are on, with their radius. */
  plates?: readonly (readonly [...Spot, number])[];
}
/** Nine jets of the shower head. */
const RAIN: Spot[] = [[0, 1.76, -0.03]];
for (let i = 0; i < 8; i++)
  RAIN.push([
    0.075 * Math.cos((i * Math.PI) / 4),
    1.76,
    -0.03 + 0.075 * Math.sin((i * Math.PI) / 4),
  ]);
/** From the drawings (`scripts/art_library/station_furnish/cabin.py`). */
export const FITTINGS: Readonly<Record<string, Fittings>> = {
  "cabin.basin": { water: { from: [[0, 0.905, -0.025]], to: 0.745 } },
  "cabin.sink": { water: { from: [[-0.22, 1.035, -0.045]], to: 0.835 } },
  "cabin.galley": {
    water: { from: [[-0.28, 1.025, -0.045]], to: 0.835 },
    pots: [[0.11, 1.0, -0.085]],
    plates: [[0.11, 0.918, -0.085, 0.08]],
  },
  "cabin.cell.toilet": { water: { from: [[0, 0.99, -0.18]], to: 0.88 } },
  "cabin.shower": { water: { from: RAIN, to: 0.12 } },
  "cabin.stove": {
    pots: [[-0.31, 1.02, -0.07]],
    plates: [
      [-0.31, 0.918, -0.07, 0.085],
      [-0.02, 0.918, 0.12, 0.085],
    ],
  },
};
/** The model looks to +z; the bow of the ship is at -z and port at -x. */
const TURN = {
  aft: 0,
  starboard: Math.PI / 2,
  fore: Math.PI,
  port: -Math.PI / 2,
};
/** How near somebody stands who uses a piece, metres from its front and past its sides. */
const REACH_M = 0.75,
  BESIDE_M = 0.1;
/** Seconds until the water runs and until it has stopped. */
const TURN_ON_S = 0.35;

export interface CabinFitting {
  design: string;
  fittings: Fittings;
  matrix: Matrix;
  /** Half of its width, and its front, on the piece. */
  half: number;
  front: number;
}
/** The pieces of a ship with something on them that moves. */
export function cabinFittings(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): CabinFitting[] {
  const local = prefabToShipMetres(doc);
  return prefabShipObjects(doc, catalog).flatMap(
    ({ designId, front = "fore", min, max }) => {
      const fittings = designId && FITTINGS[designId];
      if (!fittings) return [];
      const [x, y] = local([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]),
        along = front === "fore" || front === "aft",
        [deep, wide] = [max[0] - min[0], max[1] - min[1]];
      return [
        {
          design: designId,
          fittings,
          matrix: Matrix.RotationY(TURN[front]).multiply(
            Matrix.Translation(x, 0, -y),
          ),
          half: (along ? wide : deep) / 2,
          front: (along ? deep : wide) / 2,
        },
      ];
    },
  );
}
/** Somebody stands in front of the piece. Ship metres. */
export function standsAt(
  { matrix, half, front }: CabinFitting,
  { x, y }: { x: number; y: number },
) {
  const m = matrix.m,
    dx = x - m[12]!,
    dz = -y - m[14]!,
    side = dx * m[0]! + dz * m[2]!,
    ahead = dx * m[8]! + dz * m[10]!;
  return (
    Math.abs(side) < half + BESIDE_M && ahead > front && ahead < front + REACH_M
  );
}

const DOWN = packDirection({ x: 0, y: -1, z: 0 });
const WATER = [0.42, 0.78, 1] as const,
  EMBER = [1, 0.3, 0.04] as const,
  STEAM = [0.8, 0.86, 0.95] as const;
/** Puffs over one pot, and how long one rises. */
const PUFFS = 4,
  PUFF_S = 2.6;

export function createCabinLife(
  scene: Scene,
  vessel: TransformNode,
  deck: {
    shipId: string;
    floor: number;
    doc: ShipPrefabDocumentV1;
    catalog: PrefabComponentCatalog;
  },
) {
  const pieces = cabinFittings(deck.doc, deck.catalog).map((piece) => ({
    ...piece,
    runs: 0,
  }));
  const at = new Vector3();
  let root: TransformNode | undefined,
    batch: FeelBatch | undefined,
    time = 0,
    drew = false;
  const place = ({ matrix }: CabinFitting, [x, y, z]: Spot) =>
    Vector3.TransformCoordinatesFromFloatsToRef(x, y, z, matrix, at);
  return {
    /** True when it begins or ends to draw something. */
    update(
      input: {
        /** Everybody on this deck, or undefined when nobody sees the rooms. */
        bodies?: Iterable<{ x: number; y: number }>;
        /** Whether a visitor sees the room at this place of the ship. */
        shows?: (x: number, y: number) => boolean;
        /** The ship has power. */
        power: boolean;
        /** For players who want less motion: the light stays, nothing moves. */
        still: boolean;
      },
      dt: number,
    ): boolean {
      const { bodies, shows, power, still } = input;
      if (!pieces.length || (!bodies && !drew)) return false;
      if (bodies) {
        batch ??= createFeelBatch(
          scene,
          (root ??= new TransformNode(`cabin-life:${deck.shipId}`, scene)),
          { soft: 320, solid: 1 },
        );
        root!.parent = vessel;
        root!.position.y = deck.floor;
        time += Math.min(0.1, Math.max(0, dt));
        const people = [...bodies];
        for (const [n, piece] of pieces.entries()) {
          const { water, pots, plates } = piece.fittings,
            m = piece.matrix.m;
          if (shows && !shows(m[12]!, -m[14]!)) {
            piece.runs = 0;
            continue;
          }
          const on = !!water && people.some((body) => standsAt(piece, body));
          piece.runs = still
            ? Number(on)
            : Math.min(
                1,
                Math.max(0, piece.runs + ((on ? 1 : -1) * dt) / TURN_ON_S),
              );
          if (water && piece.runs > 0) pour(batch, piece, water, n, still);
          if (!power) continue;
          for (const [x, y, z, r] of plates ?? []) {
            place(piece, [x, y, z]);
            const swell = still ? 0 : 0.16 * Math.sin(time * 1.9 + n * 2.1 + x);
            batch.soft(
              Shape.Pool,
              ...([0, at.x, at.y, at.z, 0, 1, 0, 0] as const),
              ...EMBER,
              0.75 + swell,
              ...([r * 1.9, r * 1.9, 0, 0] as const),
            );
          }
          if (!still) for (const pot of pots ?? []) steam(batch, piece, pot, n);
        }
      }
      const drawn = !!batch?.flush(time).soft,
        other = drawn !== drew;
      drew = drawn;
      return other;
    },
    dispose() {
      batch?.dispose();
      root?.dispose();
    },
  };

  function pour(
    fx: FeelBatch,
    piece: (typeof pieces)[number],
    { from, to }: NonNullable<Fittings["water"]>,
    n: number,
    still: boolean,
  ) {
    const tap = from.length === 1,
      wide = tap ? 0.021 : 0.011;
    for (const [i, spot] of from.entries()) {
      place(piece, spot);
      const { x, y, z } = at,
        deep = y - to,
        seed = (n * 0.37 + i * 0.619) % 1;
      // The thread of water, and beads in it that fall.
      fx.soft(
        Shape.Ribbon,
        0.25,
        ...([x, y, z, 0, -deep * piece.runs, 0, 0.8] as const),
        ...WATER,
        (tap ? 0.62 : 0.3) * piece.runs,
        ...([wide, wide * 0.8, DOWN, DOWN] as const),
      );
      if (!still)
        for (let k = 0; k < 2; k++) {
          const fall = (time * (tap ? 3.1 : 1.35) + seed + k / 2) % 1;
          fx.soft(
            Shape.Mote,
            0.8,
            ...([x, y - deep * fall * fall, z, 0, 0, 0, 0] as const),
            ...WATER,
            0.8 * piece.runs * Math.min(1, 4 * fall),
            ...([wide * 1.2, wide * 2.6, 0, seed] as const),
          );
        }
      // Rings where it lands.
      const ring = still ? 0.5 : (time * 1.7 + seed) % 1,
        r = (tap ? 0.075 : 0.06) * (0.35 + 0.65 * ring);
      fx.soft(
        Shape.Pool,
        0,
        ...([x, to + 0.006, z, 0, 1, 0, 0] as const),
        ...WATER,
        (tap ? 0.85 : 0.5) * piece.runs * (1 - 0.7 * ring),
        ...([r, r, 0, seed] as const),
      );
    }
  }
  function steam(fx: FeelBatch, piece: CabinFitting, pot: Spot, n: number) {
    place(piece, pot);
    for (let k = 0; k < PUFFS; k++) {
      const seed = (n * 0.31 + k * 0.27) % 1,
        age = (time / PUFF_S + k / PUFFS + seed * 0.1) % 1,
        r = 0.035 + 0.075 * age;
      fx.soft(
        Shape.Smoke,
        0,
        at.x + 0.035 * Math.sin(5 * age + seed * 9),
        at.y + 0.03 + 0.36 * age,
        at.z + 0.025 * Math.cos(4 * age + seed * 7),
        ...([0, 0, 0, seed * 6] as const),
        ...STEAM,
        0.4 * Math.min(1, 5 * age) * (1 - age),
        ...([r, r, age, seed] as const),
      );
    }
  }
}
export type CabinLife = ReturnType<typeof createCabinLife>;
