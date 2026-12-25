/**
 * The builder drone as a thing in the bag and on the floor (#986): the plainest build, folded as in its
 * bay. npx tsx scripts/art_library/station_drones/item.ts
 *
 * Afterwards: build_item_icons.py builder_drone and build_inventory_icon_bounds.py.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PAINT_SLOTS } from "../../../packages/render/src/station-drones/model";
import {
  FOLD_TURN,
  STOWED,
} from "../../../packages/render/src/utility-drones/pose";
import {
  withCatalog,
  writeItem,
  type Slot,
  type Soup,
} from "../industry/item_models";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const raw = readFileSync(
    resolve(ROOT, "assets/runtime/station/drones-r001/builder-common.glb"),
  ),
  length = raw.readUInt32LE(12),
  gltf = JSON.parse(raw.subarray(20, 20 + length).toString()),
  data = raw.subarray(28 + length);
const read = (index: number, width: number) => {
  const { bufferView, componentType, count } = gltf.accessors[index],
    at = gltf.bufferViews[bufferView].byteOffset ?? 0;
  return Array.from({ length: count * width }, (_, i) =>
    componentType === 5126
      ? data.readFloatLE(at + i * 4)
      : data.readUInt16LE(at + i * 2),
  );
};
/** Paint slot of the drone to slot of the item kit. */
const SLOT: Record<(typeof PAINT_SLOTS)[number], Slot> = {
  primary: "primary",
  secondary: "secondary",
  trim: "secondary",
  metal: "metal",
  dark: "dark",
  accent: "accent",
  emit_a: "emit",
  emit_b: "emit",
};
const soup: Soup = new Map();
function walk(index: number, above: Matrix) {
  const node = gltf.nodes[index],
    tags: string[] = node.extras?.tags?.split(" ") ?? [],
    pivot = Vector3.FromArray(node.translation ?? [0, 0, 0]),
    yaw =
      (Number(tags.find((t) => t.startsWith("yaw:"))?.slice(4) ?? 0) *
        Math.PI) /
      180;
  // As the game folds it: view.ts, partTurn.
  let turn = Matrix.RotationY(yaw);
  if (tags.includes("fold"))
    turn = turn.multiply(
      Matrix.RotationAxis(new Vector3(0, 0, pivot.x > 0 ? 1 : -1), FOLD_TURN),
    );
  if (tags.includes("arm")) turn = Matrix.RotationX(STOWED[1]);
  if (tags.includes("fore")) turn = Matrix.RotationX(STOWED[2]);
  const at = turn
    .multiply(Matrix.Translation(pivot.x, pivot.y, pivot.z))
    .multiply(above);
  // The model for a camera far away is as fine as things in the hand are.
  if (node.mesh !== undefined && /\.(body|light)1$/.test(node.name))
    for (const p of gltf.meshes[node.mesh].primitives) {
      const points = read(p.attributes.POSITION, 3),
        uv = read(p.attributes.TEXCOORD_0, 2);
      for (const i of read(p.indices, 1)) {
        const slot: Slot = node.name.endsWith("light1")
            ? "emit"
            : SLOT[PAINT_SLOTS[Math.floor(uv[i * 2]! * PAINT_SLOTS.length)]!],
          corners = soup.get(slot) ?? [];
        soup.set(slot, corners);
        corners.push(
          ...Vector3.TransformCoordinates(
            Vector3.FromArray(points, i * 3),
            at,
          ).asArray(),
        );
      }
    }
  for (const child of node.children ?? []) walk(child, at);
}
for (const node of gltf.scenes[0].nodes) walk(node, Matrix.Identity());
// It stands on the floor.
const heights = [...soup.values()].flatMap((c) =>
    c.filter((_, i) => i % 3 === 1),
  ),
  low = heights.reduce((a, b) => Math.min(a, b));
for (const corners of soup.values())
  for (let i = 1; i < corners.length; i += 3) corners[i]! -= low;
await withCatalog((catalog) =>
  writeItem(catalog, "builder_drone", soup, 0.42, {
    colours: {
      dark: "#12151d",
      secondary: "#34406b",
      metal: "#9aa3b5",
      primary: "#eceef4",
      accent: "#ffb400",
      // The blue of a drone at rest (view.ts, CALM).
      emit: "#2fa8ff",
    },
  }),
);
