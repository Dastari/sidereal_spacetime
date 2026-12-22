/**
 * Simple shapes for goods that have no model of their own: food, drink, folded
 * clothes and ship parts without a published file (#490). An item model that
 * arrives later takes the place of its shape here.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { provision } from "@sidereal/content/provisions";
import { shipPart } from "@sidereal/content/ship-part-items";

const wardrobe = (d: InventoryDefinition) =>
  d.wardrobeId ? crewWardrobeItem(d.wardrobeId) : undefined;

/** The worn model that shows a garment on a shelf: a helmet, a pair of boots. */
export function wornPart(d: InventoryDefinition): string | undefined {
  const id = wardrobe(d)?.study?.id;
  return id && CREW_STUDY.parts[id] ? id : undefined;
}
/** Main and second colour of a whole garment, which lies folded on a shelf. */
export function foldedColors(
  d: InventoryDefinition,
): readonly [string, string] | undefined {
  const item = wardrobe(d);
  if (item?.suit) return [item.suit.primary, item.suit.accent];
  const part = wornPart(d);
  if (!part?.startsWith("uniform.")) return undefined;
  const { suit_primary, suit_secondary, accent } =
    CREW_STUDY.parts[part]!.palette ?? {};
  return [suit_primary ?? "#4a4d63", suit_secondary ?? accent ?? "#c9cbd8"];
}

/** Body and trim of what a kitchen sells. */
const FOOD_COLORS: Readonly<Record<string, readonly [string, string]>> = {
  "food-noodle-bowl": ["#d8483a", "#f3ead8"],
  "food-dumplings": ["#c98f4a", "#f3ead8"],
  "food-bean-stew": ["#7c4a2c", "#e8b44a"],
  "food-garden-wrap": ["#d9b77c", "#5f9a45"],
  "food-ration-bar": ["#3f74c4", "#e9b060"],
  "drink-coffee": ["#f1ebe0", "#3a2a22"],
  "drink-tea": ["#e4efd8", "#4f8a4a"],
  "drink-water": ["#8fd0f2", "#2f6fc0"],
  "drink-citrus-fizz": ["#f2a52e", "#e8edf2"],
  "drink-ring-tonic": ["#9a5fd0", "#e8edf2"],
};
const PLAIN = ["#8d93a3", "#4a5064"] as const;

export function standIn(scene: Scene, d: InventoryDefinition): Mesh[] {
  const name = `shop-stand-in:${d.id}`;
  const paint = (mesh: Mesh, hex: string, y: number) => {
    const { r, g, b } = Color3.FromHexString(hex).toLinearSpace();
    const colors = new Float32Array(mesh.getTotalVertices() * 4);
    for (let i = 0; i < colors.length; i += 4) colors.set([r, g, b, 1], i);
    mesh.setVerticesData(VertexBuffer.ColorKind, colors);
    mesh.position.y = y + mesh.getBoundingInfo().boundingBox.extendSize.y;
    return mesh;
  };
  const round = (height: number, bottom: number, top: number) =>
    MeshBuilder.CreateCylinder(
      name,
      { height, diameterBottom: bottom, diameterTop: top, tessellation: 12 },
      scene,
    );
  const brick = (width: number, height: number, depth: number) =>
    MeshBuilder.CreateBox(name, { width, height, depth }, scene);

  const part = shipPart(d.id);
  if (part) {
    const [low, high] = part.mount.envelopeM;
    const [w, h, deep] = [high[0] - low[0], high[2] - low[2], high[1] - low[1]];
    // A dark foot and a pale body, so it reads as a thing and not as a block.
    return [
      paint(brick(w, h * 0.2, deep), PLAIN[1], 0),
      paint(brick(w * 0.92, h * 0.8, deep * 0.92), PLAIN[0], h * 0.2),
    ];
  }
  const cloth = foldedColors(d);
  if (cloth)
    // Two folds and a band in the second colour.
    return [
      paint(brick(0.34, 0.055, 0.28), cloth[0], 0),
      paint(brick(0.345, 0.012, 0.285), cloth[1], 0.055),
      paint(brick(0.33, 0.05, 0.27), cloth[0], 0.067),
    ];
  const [body, trim] = FOOD_COLORS[d.id] ?? PLAIN;
  switch (provision(d.id)?.shape) {
    case "bowl":
      return [
        paint(round(0.075, 0.1, 0.17), body, 0),
        paint(round(0.018, 0.175, 0.16), trim, 0.075),
      ];
    case "cup":
      return [
        paint(round(0.115, 0.065, 0.09), body, 0),
        paint(round(0.018, 0.096, 0.08), trim, 0.115),
      ];
    case "glass":
      return [
        paint(round(0.09, 0.06, 0.08), body, 0),
        paint(round(0.015, 0.084, 0.084), trim, 0.09),
      ];
    case "bottle":
      return [
        paint(round(0.17, 0.075, 0.075), body, 0),
        paint(round(0.05, 0.05, 0.035), trim, 0.17),
      ];
    case "can":
      return [
        paint(round(0.108, 0.065, 0.065), body, 0),
        paint(round(0.012, 0.062, 0.055), trim, 0.108),
      ];
    case "box":
      return [
        paint(brick(0.16, 0.06, 0.12), body, 0),
        paint(brick(0.165, 0.02, 0.125), trim, 0.06),
      ];
    case "wrap":
      return [
        paint(brick(0.11, 0.06, 0.07), body, 0),
        paint(brick(0.06, 0.05, 0.06), trim, 0.06),
      ];
    case "bar":
      return [
        paint(brick(0.12, 0.024, 0.05), body, 0),
        paint(brick(0.05, 0.008, 0.052), trim, 0.024),
      ];
    default:
      return [
        paint(brick(0.3, 0.09, 0.26), body, 0),
        paint(brick(0.31, 0.03, 0.27), trim, 0.09),
      ];
  }
}
