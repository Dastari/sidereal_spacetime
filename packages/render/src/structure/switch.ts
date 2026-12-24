/** Which ships wear the structure built from layers (issue #509), and what of
 * today's kit it replaces. Small, because every ship asks; the rules load later. */
import type { Scene } from "@babylonjs/core/scene";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { StructureInput } from "@sidereal/sim/structure/build";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";

/** Walls are cut 1.81 m above the floor while walking, texels above the datum. */
export const STRUCTURE_CUT = 32;

type CockpitKind = NonNullable<StructureInput["cockpit"]>;
const chosen = new WeakMap<Scene, boolean>(),
  bellies = new WeakMap<Scene, number>(),
  cockpits = new WeakMap<Scene, CockpitKind>();
/** A trial: how far the hull hangs under its deck, texels. */
export const structureBelly = (scene: Scene) => bellies.get(scene);
/** A trial: glass on the bow or on the roof. */
export const structureCockpit = (scene: Scene) => cockpits.get(scene);
/** `?shipStructure=new` shows every ship that has layers in them, `old` shows none. */
export function configureShipStructure(scene: Scene, params?: URLSearchParams) {
  const wish = params?.get("shipStructure");
  const belly = Number(params?.get("shipBelly"));
  if (belly) bellies.set(scene, belly);
  const cockpit = params?.get("shipCockpit");
  if (cockpit) cockpits.set(scene, cockpit as CockpitKind);
  if (wish === "new" || wish === "old") chosen.set(scene, wish === "new");
}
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
