import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import { FEDERATION_FLEET_ACCESS } from "@sidereal/content/prefabs";
import { WAYFARER_ACCESS_DOORS } from "@sidereal/content/wayfarer-access-profile";
import type { ShipAccessDoorPiece } from "@sidereal/content/ship-access-doors";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  loadAuthoredAccessDoors,
  accessDoorPlacements,
} from "./authored-access-doors";
import { createPrefabDoors, prefabDoorSpecs, type DoorUpdate } from "./doors";
import { createDoorFields } from "./door-fields";
import { usesFleetAccessDoors } from "@sidereal/sim/authored-template-plan";
export { usesFleetAccessDoors };

export const isFederationFleet = (doc: Pick<ShipPrefabDocumentV1, "id">) =>
  Object.prototype.hasOwnProperty.call(FEDERATION_FLEET_ACCESS, doc.id);

/** Native exact-size outer leaves; pressure isolators keep the ordinary two-metre family. */
export async function createFederationFleetAccessDoors(
  scene: Scene,
  root: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  fetchBytes: (piece: ShipAccessDoorPiece) => Promise<Uint8Array>,
  options: { exteriorOnly?: boolean; theme?: ShipThemeId } = {},
) {
  if (!usesFleetAccessDoors(doc))
    throw Error("Unregistered fleet access document");
  const specs = prefabDoorSpecs(doc, catalog);
  const airlocks = new Set(specs.filter((s) => s.airlock).map((s) => s.id));
  // The native personnel leaf extends 0.395 m inboard from its
  // authored origin. Seat that face on the simulated hull boundary,
  // keeping its jamb, membrane and outside view on the same transform.
  const placements = accessDoorPlacements(specs).map((p) => {
    if (
      isFederationFleet(doc) ||
      p.variant !== "personnel" ||
      !airlocks.has(p.id)
    )
      return p;
    return {
      ...p,
      center: [
        p.center[0] + p.normal[0] * 0.395,
        p.center[1] + p.normal[1] * 0.395,
      ] as const,
    };
  });
  const inboardFinish = !options.exteriorOnly && !isFederationFleet(doc);
  const authored = await loadAuthoredAccessDoors(scene, root, placements, {
    pack: WAYFARER_ACCESS_DOORS,
    theme: options.theme ?? doc.theme,
    fetchBytes,
    instanceMeshes: options.exteriorOnly,
    inboardFinish,
  });
  const fields = createDoorFields(
    scene,
    root,
    placements,
    WAYFARER_ACCESS_DOORS,
  );
  const ordinary = options.exteriorOnly
    ? undefined
    : createPrefabDoors(
        scene,
        root,
        doc,
        catalog,
        options.theme ?? doc.theme,
        true,
        new Set(placements.map((p) => p.id)),
      );
  // Static navy housing backs follow the room cutaway; front trim, controls and
  // moving leaves retain the exact authored dimensions. Clones isolate siblings.
  const backers: Material[] = [];
  for (const mesh of authored.meshes()) {
    if (
      inboardFinish ||
      options.exteriorOnly ||
      mesh.metadata?.authoredAccessDoor?.part !== "frame" ||
      mesh.material?.name !== "access.navy"
    )
      continue;
    const material = mesh.material.clone(
      `${mesh.material.name}:${doc.id}:cutaway`,
    );
    if (!material) continue;
    mesh.material = material;
    backers.push(material);
  }
  let deck = false;
  let lastDeck: boolean | undefined;
  let lastMatrix: Float32Array | undefined;
  const localOrigin = new Vector3(0, 1.8, 0);
  const localUp = Vector3.Up();
  const worldOrigin = new Vector3();
  const worldNormal = new Vector3();
  const cutawayPlane = new Plane(0, 1, 0, 0);
  const updateCutaway = () => {
    if (!deck) {
      if (lastDeck !== false) {
        lastDeck = false;
        lastMatrix = undefined;
        for (let i = 0; i < backers.length; i++) backers[i].clipPlane = null;
      }
      return;
    }
    const matrix = root.computeWorldMatrix(true);
    const m = matrix.m;
    if (lastDeck === true && lastMatrix) {
      let same = true;
      for (let i = 0; i < 16; i++) {
        if (m[i] !== lastMatrix[i]) {
          same = false;
          break;
        }
      }
      if (same) return;
    }
    if (!lastMatrix) lastMatrix = new Float32Array(16);
    lastMatrix.set(m);
    lastDeck = true;
    Vector3.TransformCoordinatesToRef(localOrigin, matrix, worldOrigin);
    Vector3.TransformNormalToRef(localUp, matrix, worldNormal);
    worldNormal.normalize();
    cutawayPlane.normal.copyFrom(worldNormal);
    cutawayPlane.d = -Vector3.Dot(worldOrigin, worldNormal);
    for (let i = 0; i < backers.length; i++)
      backers[i].clipPlane = cutawayPlane;
  };
  const cutawayObserver = !backers.length
    ? null
    : scene.onBeforeRenderObservable.add(updateCutaway);
  return {
    setView(view: "deck" | "flight") {
      deck = !options.exteriorOnly && view === "deck";
      authored.setInboardVisible(deck);
      if (backers.length) updateCutaway();
      ordinary?.setView(view);
      authored.setEnabled(true);
    },
    setShown: (shown: ((x: number, y: number) => boolean) | undefined) =>
      ordinary?.setShown(shown),
    update(input: DoorUpdate) {
      ordinary?.update(input);
      authored.update(
        input.logic === undefined
          ? undefined
          : new Map([...input.logic].map(([id, open]) => [id, { open }])),
        input.dt,
      );
      fields.update(input.fields?.size ? authored.states() : [], input.fields);
    },
    fields: () => fields.states(),
    doors: () => [
      ...(ordinary?.doors() ?? []),
      ...authored.states().map((s) => ({ ...s, airlock: airlocks.has(s.id) })),
    ],
    meshes: () => authored.meshes(),
    dispose() {
      scene.onBeforeRenderObservable.remove(cutawayObserver);
      fields.dispose();
      ordinary?.dispose();
      authored.dispose();
      backers.forEach((material) => material.dispose());
    },
  };
}
