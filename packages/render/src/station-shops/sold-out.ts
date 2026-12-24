/** The little easel that stands on an empty place of a stand: "SOLD OUT" (#917).
 * Made of the shop's own two materials, so all of them cost two draws. */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { neonStrokes } from "@sidereal/content/station-neon-strokes";
import { dress, type Finishes, type Model } from "./bake";

const WIDE = 0.72,
  HIGH = 0.26,
  LEAN = 0.35,
  TUBE = 0.014;
type Colour = readonly [number, number, number];
const FRAME: Colour = [0.05, 0.055, 0.065],
  LETTERS: Colour = [1, 0.62, 0.16];

function painted(data: VertexData, [r, g, b]: Colour) {
  const colors = new Float32Array((data.positions!.length / 3) * 4);
  for (let i = 0; i < colors.length; i += 4) colors.set([r, g, b, 1], i);
  data.colors = colors;
  data.uvs = null;
  return data;
}

export function soldOutSign(scene: Scene, finishes: Finishes): Model {
  const box = (
    [w, h, d]: readonly [number, number, number],
    at: Matrix,
    colour: Colour,
  ) => {
    const mesh = MeshBuilder.CreateBox(
      "sold-out-part",
      { width: w, height: h, depth: d },
      scene,
    );
    const data = VertexData.ExtractFromMesh(mesh, true, true);
    mesh.dispose();
    data.transform(at);
    return painted(data, colour);
  };
  // The board leans back, its foot stands behind it. Shoppers look along -Z.
  const board = Matrix.Translation(0, HIGH / 2 + 0.05, 0).multiply(
    Matrix.RotationX(-LEAN),
  );
  const on = (x: number, y: number, z: number, turn = 0) =>
    Matrix.RotationZ(turn)
      .multiply(Matrix.Translation(x, y, z))
      .multiply(board);
  const lit = [
    box([WIDE, HIGH, 0.03], on(0, 0, 0), FRAME),
    box([WIDE * 0.7, 0.04, 0.3], Matrix.Translation(0, 0.02, -0.04), FRAME),
  ];
  const { strokes, width } = neonStrokes("SOLD OUT"),
    size = Math.min(HIGH * 0.5, (WIDE - 0.1) / width);
  const glow = strokes.flatMap(({ points }) =>
    points.slice(1).map(([x, y], i) => {
      const [a, b] = points[i]!,
        dx = (x - a) * size,
        dy = (y - b) * size;
      return box(
        [Math.hypot(dx, dy) + TUBE * 0.8, TUBE, 0.012],
        on(
          ((x + a) / 2 - width / 2) * size,
          ((y + b) / 2 - 0.5) * size,
          0.018,
          Math.atan2(dy, dx),
        ),
        LETTERS,
      );
    }),
  );
  const parts = Object.entries({ lit, glow }).map(
    ([kind, [first, ...rest]]) => {
      const mesh = new Mesh(`shop-model:sold-out:${kind}`, scene);
      first!.merge(rest, true).applyToMesh(mesh);
      mesh.material = finishes[kind as keyof Finishes];
      mesh.isVisible = false;
      dress(mesh);
      return mesh;
    },
  );
  return { parts, size: [WIDE, HIGH + 0.1, 0.3] };
}
