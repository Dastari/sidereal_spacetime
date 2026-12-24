/** Which ships wear the structure built from layers (issue #509), and what of
 * today's kit it replaces. Small, because every ship asks; the rules load later. */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import { componentGlow } from "@sidereal/content/ship-component-paint";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { StructureInput } from "@sidereal/sim/structure/build";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";

/** Walls are cut 1.81 m above the floor while walking, texels above the datum. */
export const STRUCTURE_CUT = 32;

type CockpitKind = NonNullable<StructureInput["cockpit"]>;
const chosen = new WeakMap<Scene, boolean>(),
  cockpits = new WeakMap<Scene, CockpitKind>();
/** For reviews: another cockpit than the one of the ship. */
export const structureCockpit = (scene: Scene) => cockpits.get(scene);
/** `?shipStructure=new` shows every ship that has layers in them, `old` shows none. */
export function configureShipStructure(scene: Scene, params?: URLSearchParams) {
  const wish = params?.get("shipStructure");
  const cockpit = params?.get("shipCockpit");
  if (cockpit) cockpits.set(scene, cockpit as CockpitKind);
  const parts = params?.get("shipParts");
  if (parts === "old") plainParts.add(scene);
  if (parts === "paint") plainShapes.add(scene);
  if (wish === "new" || wish === "old") chosen.set(scene, wish === "new");
}
const plainParts = new WeakSet<Scene>(),
  plainShapes = new WeakSet<Scene>();
/** For before and after: `?shipParts=old` keeps the old paint on outside parts. */
export const usesPartsPaint = (scene: Scene) => !plainParts.has(scene);
/** The colour of engine light and plumes on this ship. Undefined: the usual blue. */
export const engineGlow = (
  scene: Scene,
  doc: Pick<ShipPrefabDocumentV1, "id" | "theme">,
) => {
  const glow =
    usesShipStructure(scene, doc) &&
    usesPartsPaint(scene) &&
    componentGlow(doc.theme);
  return glow ? Color3.FromArray(glow) : undefined;
};
/** `?shipParts=paint` keeps today's shapes and changes only the paint. */
export const usesPartLooks = (scene: Scene) =>
  usesPartsPaint(scene) && !plainShapes.has(scene);
/** The authored Wayfarer keeps its own model; every other ship can be built. */
export const shipHasStructure = ({ id }: Pick<ShipPrefabDocumentV1, "id">) =>
  id !== "fed.m.wayfarer";
export const usesShipStructure = (
  scene: Scene,
  doc: Pick<ShipPrefabDocumentV1, "id">,
) => shipHasStructure(doc) && (chosen.get(scene) ?? shipWearsStructure(doc.id));

/** Placed parts of today's kit that the layers replace. */
const REPLACED = new Set(["floor", "glass", "hull", "post", "roof", "wall"]);
export const replacedByStructure = (row: {
  role: string;
  object: string;
  piece: string;
}) =>
  REPLACED.has(row.role) || /airlock|access/.test(`${row.object} ${row.piece}`);
