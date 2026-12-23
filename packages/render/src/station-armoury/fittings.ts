/**
 * What the armoury adds to its own furniture (#490): a shining back in each
 * case and rack that holds a gun, so its outline shows from the game camera,
 * and a small plate where nothing stands yet. The furniture itself puts out the
 * lamps of a free place, see `free` in the station's pieces.
 */
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { neonStrokes } from "@sidereal/content/station-neon-strokes";

type Rgb = readonly [number, number, number];
type Corner = readonly [number, number, number];
/** Flat four-sided faces, corners against the clock as seen from in front. */
function faces(
  list: readonly { corners: readonly Corner[]; colors: readonly Rgb[] }[],
): VertexData {
  const data = new VertexData(),
    positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  for (const { corners, colors: tones } of list) {
    const first = positions.length / 3,
      [a, b, c] = corners.map(([x, y, z]) => new Vector3(x, y, z)),
      out = Vector3.Cross(b!.subtract(a!), c!.subtract(a!)).normalize();
    corners.forEach((corner, i) => {
      positions.push(...corner);
      normals.push(out.x, out.y, out.z);
      colors.push(...(tones[i] ?? tones[0]!), 1);
    });
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return Object.assign(data, { positions, normals, colors, indices });
}
/** Bright at the lamp above, softer below: no gun is as pale or as dark. */
const HIGH: Rgb = [0.5, 0.6, 0.68],
  LOW: Rgb = [0.24, 0.31, 0.37];
/** From the middle of the piece: x along it, y up, z out to the visitor. */
const back = (w: number, low: readonly number[], high: readonly number[]) =>
  faces([
    {
      corners: [
        [-w, low[0]!, low[1]!],
        [w, low[0]!, low[1]!],
        [w, high[0]!, high[1]!],
        [-w, high[0]!, high[1]!],
      ],
      colors: [LOW, LOW, HIGH, HIGH],
    },
  ]);

const PLATE = [0.62, 0.17] as const,
  LETTERS_M = 0.075,
  STROKE_M = 0.012;
function plate() {
  const [w, h] = [PLATE[0] / 2, PLATE[1] / 2];
  const board = (x: number, y: number, z: number, tone: Rgb) => ({
    corners: [
      [-x, -y, z],
      [x, -y, z],
      [x, y, z],
      [-x, y, z],
    ] as Corner[],
    colors: [tone],
  });
  const text = neonStrokes("RESERVED"),
    ink: Rgb = [0.62, 0.68, 0.72];
  const letters = text.strokes.flatMap(({ points }) =>
    points.slice(1).map((to, i) => {
      const from = points[i]!,
        [dx, dy] = [to[0] - from[0], to[1] - from[1]],
        long = Math.hypot(dx, dy) || 1,
        at = ([x, y]: readonly number[], side: number): Corner => [
          (x! - text.width / 2) * LETTERS_M - (dy / long) * side,
          (y! - 0.5) * LETTERS_M + (dx / long) * side,
          0.006,
        ];
      return {
        corners: [
          at(from, -STROKE_M / 2),
          at(to, -STROKE_M / 2),
          at(to, STROKE_M / 2),
          at(from, STROKE_M / 2),
        ],
        colors: [ink],
      };
    }),
  );
  return {
    lit: faces([
      board(w, h, 0, [0.3, 0.33, 0.36]),
      board(w - 0.012, h - 0.012, 0.003, [0.025, 0.032, 0.04]),
    ]),
    glow: faces(letters),
  };
}

interface Fitting {
  lit?: VertexData;
  glow?: VertexData;
}
export const FITTINGS: ReadonlyMap<string, Fitting> = new Map<string, Fitting>([
  ["back:wall-case", { glow: back(0.43, [0.55, -0.224], [2.09, -0.224]) }],
  ["back:rack", { glow: back(0.93, [0.7, 0.024], [2.25, -0.088]) }],
  ["reserved", plate()],
]);
/** Where the plate goes on a free piece, by its kind. */
export const PLATE_AT: Readonly<Record<string, Matrix>> = {
  "wall-case": Matrix.Translation(0, 1.32, 0.19),
  rack: Matrix.Translation(0, 1.4, 0.16),
  island: Matrix.RotationX(-0.35).multiply(
    Matrix.Translation(-0.55, 0.84, 0.52),
  ),
  mannequin: Matrix.RotationX(-0.6).multiply(Matrix.Translation(0, 0.4, 0.2)),
};
