/**
 * Whole garments (#490): they lie folded on a shelf, one of the station's own
 * small goods in the colours of the garment.
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import type { InventoryDefinition } from "@sidereal/content/inventory";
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

/** The meshes of a folded garment; none when the station's goods
 * cannot be had. */
export async function standIn(
  scene: Scene,
  d: InventoryDefinition,
): Promise<Mesh[]> {
  const name = `shop-stand-in:${d.id}`;
  const [body, second] = foldedColors(d) ?? PLAIN;
  const kit = await stationFurnishKit().catch(() => undefined);
  const parts = kit?.piece("good.fold")?.lods[0]?.solid ?? [];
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
