/**
 * Goods that have no model of their own (#490): food, drink and folded clothes
 * are the station's own small goods in the colours of the product, and a ship
 * part without a published file is a plain body of its size.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { provision } from "@sidereal/content/provisions";
import { shipPart } from "@sidereal/content/ship-part-items";
import { stationFurnishKit } from "../station-furnish/game-furnish";

const wardrobe = (d: InventoryDefinition) =>
  d.wardrobeId ? crewWardrobeItem(d.wardrobeId) : undefined;

/** The worn model that shows a garment on a shelf: a helmet, a pair of boots,
 * a backpack. */
export function wornPart(d: InventoryDefinition): string | undefined {
  // The field pack has no clothes entry; it is worn all the same.
  const id = d.id === "field-pack" ? "back.engineer" : wardrobe(d)?.study?.id;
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

/** What is no product colour: paper of a label, steel. */
const PAPER = "#f3ead8",
  STEEL = "#aab0bc";

/** A mesh in one colour, darker where `shades` says so. */
function painted(
  scene: Scene,
  name: string,
  data: VertexData,
  hex: string,
  shades?: readonly number[],
) {
  const { r, g, b } = Color3.FromHexString(hex).toLinearSpace();
  const count = data.positions!.length / 3;
  data.colors = Array.from({ length: count }, (_, i) => {
    const shade = shades?.[i] ?? 1;
    return [r * shade, g * shade, b * shade, 1];
  }).flat();
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  return mesh;
}

/** The meshes of a good without its own model; none when the station's goods
 * cannot be had. */
export async function standIn(
  scene: Scene,
  d: InventoryDefinition,
): Promise<Mesh[]> {
  const name = `shop-stand-in:${d.id}`;
  const part = shipPart(d.id);
  if (part) {
    const [low, high] = part.mount.envelopeM;
    const [w, h, deep] = [high[0] - low[0], high[2] - low[2], high[1] - low[1]];
    const brick = (y: number, size: readonly number[], hex: string) => {
      const [width, height, depth] = size as [number, number, number];
      const mesh = painted(
        scene,
        name,
        CreateBoxVertexData({ width, height, depth }),
        hex,
      );
      mesh.position.y = y + height / 2;
      return mesh;
    };
    // A dark foot and a pale body, so it reads as a thing and not as a block.
    return [
      brick(0, [w, h * 0.2, deep], PLAIN[1]),
      brick(h * 0.2, [w * 0.92, h * 0.8, deep * 0.92], PLAIN[0]),
    ];
  }
  const cloth = foldedColors(d);
  const [body, second] = cloth ?? FOOD_COLORS[d.id] ?? PLAIN;
  const shape = cloth ? "fold" : (provision(d.id)?.shape ?? "box");
  const kit = await stationFurnishKit().catch(() => undefined);
  // Clear glass would hide the drink: goods share one solid material.
  const parts = kit?.piece(`good.${shape}`)?.lods[0]?.solid ?? [];
  const coloured = parts.filter(
    (p) => !p.paint && p.slot !== "metal" && p.slot !== "dark",
  );
  const main = coloured.reduce<(typeof parts)[number] | undefined>(
    (most, p) => (most && most.shades.length >= p.shades.length ? most : p),
    undefined,
  );
  return parts.map((p) => {
    // The station's frame has Z up; the good looks at the customer.
    const upright = (from: readonly number[]) =>
      from.flatMap((_, i) =>
        i % 3 ? [] : [from[i]!, from[i + 2]!, -from[i + 1]!],
      );
    const data = new VertexData();
    data.positions = upright(p.positions);
    data.normals = upright(p.normals);
    data.indices = p.indices;
    const hex =
      p === main ? body : p.paint ? PAPER : p.slot === "metal" ? STEEL : second;
    return painted(scene, name, data, hex, p.shades);
  });
}
