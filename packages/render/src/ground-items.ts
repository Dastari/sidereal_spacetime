import { FACTORY_GOODS_IDS } from "@sidereal/content/factory-goods";
import { AMMO_ITEM_IDS } from "@sidereal/content/weapon-ammunition";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import {
  type InventoryDefinition,
  REPAIR_STOCK_ITEM_IDS,
} from "@sidereal/content/inventory";
import { crewArmorAssetUrl, crewArmorPart } from "@sidereal/content/crew-armor";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import { CREW_ITEMS, CREW_ITEM_CATALOG } from "@sidereal/content/crew-items";
export type GroundItem = {
  id: string;
  definitionId: string;
  localX: number;
  localY: number;
  reachable: boolean;
  /** Native instance identity; presentation never resolves access from this. */
  instanceId?: string;
  /** Server-qualified deck; empty only for the legacy lab. */
  deckId?: string;
  /** Accepted support height at the item's stored location, in meters. */
  elevationM?: number;
};
export type GroundItemLabel = GroundItem & { x: number; y: number };
/** Runtime GLB drawn for a dropped item, or undefined for a label-only item. */
export function groundItemMeshUrl(d: InventoryDefinition): string | undefined {
  // Sealed refills and repair materials share the authored supply case. Their labels carry the exact inventory identity.
  if (
    AMMO_ITEM_IDS.includes(d.id) ||
    REPAIR_STOCK_ITEM_IDS.includes(d.id) ||
    FACTORY_GOODS_IDS.includes(d.id)
  )
    return "/assets/equipment/supply-crate.glb";
  // Wardrobe armour shows its armour-v1 part; a folded uniform has no ground mesh (label only).
  if (d.wardrobeId) {
    const part = crewArmorPart(crewWardrobeItem(d.wardrobeId)?.part ?? "");
    return part ? crewArmorAssetUrl(part) : undefined;
  }
  // Owned r008 armour items keep their published component mesh.
  if (d.characterComponentId) return d.iconUrl!.replace(".png", ".glb");
  // r001 handhelds (and the legacy definitions upgraded to them) show the same art as in hand.
  const handheld = d.crewItemId
    ? CREW_ITEMS.find((item) => item.id === d.crewItemId)
    : undefined;
  if (handheld) return CREW_ITEM_CATALOG.assetBase + handheld.files.lod1;
  return "/assets/equipment/" + d.assetId + ".glb";
}
const LABEL_OFFSET = new Vector3(0, 0.75, 0);

/** Presentation only. Ground positions and item discovery are supplied by authority. */
export function createGroundItems(scene: Scene, ship: TransformNode) {
  const entries = new Map<
    string,
    {
      row: GroundItem;
      root: TransformNode;
      asset?: AssetContainer;
      x: number;
      y: number;
      z: number;
      enabled: boolean;
      seenStamp: number;
    }
  >();
  const labelWorld = new Vector3();
  let disposed = false,
    visible = false,
    updateStamp = 0;
  const remove = (id: string) => {
    const entry = entries.get(id);
    if (entry) {
      entries.delete(id);
      entry.asset?.dispose();
      entry.root.dispose();
    }
  };
  function update(rows: readonly GroundItem[], shown: boolean) {
    visible = shown;
    const stamp = ++updateStamp;
    const previousSize = entries.size;
    let matchedExisting = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let entry = entries.get(row.id);
      if (!entry) {
        const d = itemDefinitionOf(row);
        if (!d) continue;
        const root = new TransformNode("ground-item:" + row.id, scene);
        root.parent = ship;
        entry = {
          row,
          root,
          x: Number.NaN,
          y: Number.NaN,
          z: Number.NaN,
          enabled: !shown,
          seenStamp: stamp,
        };
        entries.set(row.id, entry);
        const url = groundItemMeshUrl(d);
        const owned = entry;
        void (
          url
            ? SceneLoader.LoadAssetContainerAsync(
                "",
                url,
                scene,
                undefined,
                ".glb",
              )
            : Promise.reject(new Error("no ground mesh"))
        )
          .then((asset) => {
            if (disposed || entries.get(row.id) !== owned) {
              asset.dispose();
              return;
            }
            owned.asset = asset;
            asset.addAllToScene();
            const placement = new TransformNode(
              "ground-surface:" + row.id,
              scene,
            );
            for (const node of asset.rootNodes) node.parent = placement;
            // Fit the sealed case to the one- or two-cell inventory pack before grounding it.
            if (AMMO_ITEM_IDS.includes(d.id))
              placement.scaling.setAll(d.height > 1 ? 0.4 : 0.28);
            if (d.pose) placement.rotation.x = Math.PI / 2;
            for (const mesh of placement.getChildMeshes())
              mesh.computeWorldMatrix(true);
            const bounds = placement.getHierarchyBoundingVectors(true);
            placement.position.set(
              -(bounds.min.x + bounds.max.x) / 2,
              -bounds.min.y,
              -(bounds.min.z + bounds.max.z) / 2,
            );
            placement.parent = owned.root;
            for (const mesh of placement.getChildMeshes())
              mesh.metadata = {
                ...mesh.metadata,
                partId: "ground:" + row.id,
                role: "equipment",
              };
          })
          .catch(() => {});
      } else if (entry.seenStamp !== stamp) {
        entry.seenStamp = stamp;
        matchedExisting++;
      }
      entry.row = row;
      const x = row.localX;
      const y = row.elevationM ?? 0.16;
      const z = -row.localY;
      if (entry.x !== x || entry.y !== y || entry.z !== z) {
        entry.x = x;
        entry.y = y;
        entry.z = z;
        entry.root.position.set(x, y, z);
      }
      if (entry.enabled !== shown) {
        entry.enabled = shown;
        entry.root.setEnabled(shown);
      }
    }
    if (matchedExisting < previousSize) {
      for (const [id, entry] of entries) {
        if (entry.seenStamp !== stamp) remove(id);
      }
    }
  }
  return {
    update,
    labels(): GroundItemLabel[] {
      const camera = scene.activeCamera,
        canvas = scene.getEngine().getRenderingCanvas();
      if (!visible || !camera || !canvas) return [];
      const viewport = camera.viewport.toGlobal(
        canvas.clientWidth,
        canvas.clientHeight,
      );
      const transform = scene.getTransformMatrix();
      const out: GroundItemLabel[] = [];
      for (const { row, root } of entries.values()) {
        root.computeWorldMatrix(true);
        Vector3.TransformCoordinatesToRef(
          LABEL_OFFSET,
          root.getWorldMatrix(),
          labelWorld,
        );
        const point = Vector3.Project(
          labelWorld,
          Matrix.IdentityReadOnly,
          transform,
          viewport,
        );
        if (point.z >= 0 && point.z <= 1)
          out.push({ ...row, x: point.x, y: point.y });
      }
      return out;
    },
    dispose() {
      disposed = true;
      for (const id of [...entries.keys()]) remove(id);
    },
  };
}
