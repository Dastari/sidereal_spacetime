/** The frames round a glass that stands free (#2588): worn yellow in mines, dark and clean at the
 * Federation, mended at the pirates. One small kit of corners and edges fits every glass
 * (`scripts/art_library/screen_frames`). */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import "../gltf2-loader";

export type FrameParts = ReadonlyMap<string, VertexData>;
interface FrameLook {
  name: string;
  /** From the lower left against the clock. */
  corners: readonly [string, string, string, string];
  /** What lies once on the lower edge: how far from the middle, as a share of the width. */
  extra: string;
  aside?: number;
  /** It runs along the whole edge. */
  long?: boolean;
}
const SAME = ["corner", "corner", "corner", "corner"] as const;
const PIRATE: FrameLook = {
  ...{ name: "pirate", extra: "patch", aside: 0.05 },
  corners: ["corner.a", "corner.b", "corner.c", "corner.d"],
};
const FRAMES: Partial<Record<ScreenTheme, FrameLook>> = {
  industrial: { name: "mine", corners: SAME, extra: "plate" },
  federation: {
    ...{ name: "federation", corners: SAME, extra: "line", long: true },
  },
  riftjack: PIRATE,
  corsair: PIRATE,
};
export const hasFrame = (theme: ScreenTheme) => !!FRAMES[theme];
/** A corner is so long, and so is an edge before it is pulled. */
const ARM_M = 0.1;
const EXTRA_M = 0.16;

const FILE = "/assets/station/screen-frames-r001/frames.glb";
let kit: Promise<FrameParts | undefined> | undefined;
/** Read once, when the first glass with such a frame is near. */
export const loadScreenFrames = (scene: Scene) =>
  (kit ??= LoadAssetContainerAsync(FILE, scene).then(
    (file) => {
      const parts = framePartsOf(file.meshes as Mesh[]);
      file.dispose();
      return parts;
    },
    () => (kit = undefined),
  ));
export function framePartsOf(meshes: readonly Mesh[]): FrameParts {
  const parts = new Map<string, VertexData>();
  for (const mesh of meshes) {
    const count = mesh.getTotalVertices();
    if (!count) continue;
    const from = VertexData.ExtractFromMesh(mesh),
      part = new VertexData(),
      colors = from.colors!,
      each = colors.length / count;
    part.positions = from.positions;
    part.normals = from.normals;
    // A file counts its faces the other way round than the boxes with the same material.
    part.indices = [...from.indices!].reverse();
    part.colors = Array.from({ length: count * 4 }, (_, i) =>
      i % 4 === 3 ? 1 : colors[Math.floor(i / 4) * each + (i % 4)]!,
    );
    parts.set(mesh.name, part);
  }
  return parts;
}
/** The whole frame round a glass in the middle of the origin, seen from +Z. */
export function frameData(
  parts: FrameParts,
  theme: ScreenTheme,
  widthM: number,
  heightM: number,
): VertexData | undefined {
  const look = FRAMES[theme];
  if (!look) return undefined;
  const set: VertexData[] = [],
    lay = (kind: string, to: Matrix) => {
      const part = parts.get(`frame.${look.name}.${kind}`);
      if (part) set.push(part.clone().transform(to));
    };
  look.corners.forEach((corner, i) => {
    const edge = i % 2 ? heightM : widthM,
      right = i === 1 || i === 2,
      turn = Matrix.RotationZ((i * Math.PI) / 2).multiply(
        Matrix.Translation(
          ((right ? 1 : -1) * widthM) / 2,
          ((i > 1 ? 1 : -1) * heightM) / 2,
          0,
        ),
      );
    lay(corner, turn);
    lay(
      "straight",
      Matrix.Scaling((edge - 2 * ARM_M) / ARM_M, 1, 1)
        .multiply(Matrix.Translation(ARM_M, 0, 0))
        .multiply(turn),
    );
  });
  lay(
    look.extra,
    Matrix.Scaling(
      look.long ? (widthM - 2 * ARM_M) / EXTRA_M : 1,
      1,
      1,
    ).multiply(Matrix.Translation(widthM * (look.aside ?? 0), -heightM / 2, 0)),
  );
  return set[0]?.merge(set.slice(1));
}
/** Boxes that become one mesh with a frame have the same kinds of data. */
export const withoutPicture = (mesh: Mesh) => {
  mesh.removeVerticesData(VertexBuffer.UVKind);
  return mesh;
};
