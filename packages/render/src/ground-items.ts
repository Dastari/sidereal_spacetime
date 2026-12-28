import { AMMO_ITEM_IDS } from "@sidereal/content/weapon-ammunition";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import { looseLook, type CrewAppearance } from "./crew/appearance";
import { loadWornItem } from "./crew/worn-item-view";
import { isBulky } from "@sidereal/sim/carry-load";
import { placeItemModel } from "./item-model-view";
import { loadHandover } from "./load-handover";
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
/** Runtime GLB drawn for a dropped item. */
export function groundItemMeshUrl(d: InventoryDefinition): string {
  const url = wornModel(d)?.url ?? itemModel(d)?.far;
  if (url) return url;
  return "/assets/equipment/" + d.assetId + ".glb";
}
export async function loadGroundItem(
  scene: Scene,
  d: InventoryDefinition,
  own?: CrewAppearance,
) {
  const worn = wornModel(d);
  if (worn) return loadWornItem(scene, d, worn, own);
  const load = (url: string) =>
      SceneLoader.LoadAssetContainerAsync("", url, scene, undefined, ".glb"),
    model = itemModel(d);
  const [asset, silencer] = await Promise.all([
    load(groundItemMeshUrl(d)),
    model?.silencer && load(model.silencer.far),
  ]);
  if (model)
    return {
      asset,
      root: placeItemModel(scene, asset, model, d.crewItemId, silencer),
    };
  asset.addAllToScene();
  const root = new TransformNode("item-model", scene);
  for (const node of asset.rootNodes) node.parent = root;
  return { asset, root };
}
const LAID_DOWN = new Set(["uniform", "chest", "legs"]);
/** Turns the model the way it lies on a floor, with the middle of its underside at the origin. */
export function layDown(placement: TransformNode, d: InventoryDefinition) {
  const magazine = AMMO_ITEM_IDS.includes(d.id);
  // Larger than the one in the gun, so that it can be seen on a deck.
  if (magazine) placement.scaling.setAll(0.55);
  // Anything with a grip lies on its side, and so does a magazine.
  if (magazine || d.equipSlot === "hand") placement.rotation.z = Math.PI / 2;
  // The outer side of a pack and the front of everything else show.
  // Clothes lie on their back; standing up they look like a person.
  if (wornModel(d) && d.equipSlot !== "back") {
    placement.rotation.y = Math.PI;
    if (LAID_DOWN.has(d.equipSlot!)) placement.rotation.x = Math.PI / 2;
  }
  for (const mesh of placement.getChildMeshes()) mesh.computeWorldMatrix(true);
  const bounds = placement.getHierarchyBoundingVectors(true);
  placement.position.set(
    -(bounds.min.x + bounds.max.x) / 2,
    -bounds.min.y,
    -(bounds.min.z + bounds.max.z) / 2,
  );
}
const LABEL_OFFSET = new Vector3(0, 0.75, 0);

/** Presentation only. Ground positions and item discovery are supplied by authority. */
export function createGroundItems(
  scene: Scene,
  ship: TransformNode,
  /** The look of the player at this screen. */
  viewer?: () => CrewAppearance | undefined,
  /** New models are in the scene and not drawn yet. Called once for all of them. */
  onLoaded?: () => void,
) {
  const entries = new Map<
    string,
    {
      row: GroundItem;
      root: TransformNode;
      asset?: AssetContainer;
      /** The look it was loaded in. */
      art?: string;
      x: number;
      y: number;
      z: number;
      enabled: boolean;
      seenStamp: number;
      fresh: boolean;
      /** It still comes down out of somebody's arms. */
      lands?: () => boolean;
    }
  >();
  const handover = loadHandover(scene);
  /** What somebody lifts now, drawn until the arms draw it. */
  let leaving: { stays: () => boolean; gone: () => void }[] = [];
  const load = (row: GroundItem, root: TransformNode) => ({
    kind: "item" as const,
    look: row.definitionId,
    at: root.computeWorldMatrix(true).clone(),
  });
  const labelWorld = new Vector3();
  let own: CrewAppearance | undefined,
    disposed = false,
    visible = false,
    updateStamp = 0,
    loaded = false;
  const remove = (id: string, lifted = false) => {
    const entry = entries.get(id);
    if (entry) {
      entries.delete(id);
      const gone = () => {
        entry.asset?.dispose();
        entry.root.dispose();
      };
      const d = lifted && entry.enabled && itemDefinitionOf(entry.row);
      if (d)
        leaving.push({
          stays: handover.leave(load(entry.row, entry.root)),
          gone,
        });
      else gone();
    }
  };
  function update(
    rows: readonly GroundItem[],
    shown: boolean,
    isVisible?: (row: GroundItem) => boolean,
  ) {
    visible = shown;
    if (leaving.length)
      leaving = leaving.filter(({ stays, gone }) => stays() || gone());
    if (loaded) {
      loaded = false;
      onLoaded?.();
    }
    const look = viewer?.();
    if (look !== own) {
      for (const [id, { row }] of entries) {
        const pack = { id: row.definitionId };
        if (
          JSON.stringify(looseLook(pack, look)) !==
          JSON.stringify(looseLook(pack, own))
        )
          remove(id); // Loaded again below, in the new colours.
      }
      own = look;
    }
    const stamp = ++updateStamp;
    const previousSize = entries.size;
    let matchedExisting = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      let entry = entries.get(row.id);
      const d = itemDefinitionOf(row);
      // What is known about an item can arrive after its place.
      if (entry && d && d.crewItemId !== entry.art) {
        remove(row.id);
        entry = undefined;
      }
      if (!entry) {
        if (!d) continue;
        const root = new TransformNode("ground-item:" + row.id, scene);
        root.parent = ship;
        // Out of sight until it is known that nobody holds it.
        root.setEnabled(false);
        entry = {
          row,
          root,
          art: d.crewItemId,
          x: Number.NaN,
          y: Number.NaN,
          z: Number.NaN,
          enabled: false,
          seenStamp: stamp,
          fresh: true,
        };
        entries.set(row.id, entry);
        const owned = entry;
        void loadGroundItem(scene, d, own)
          .then(({ asset, root: placement }) => {
            if (disposed || entries.get(row.id) !== owned) {
              placement.dispose();
              asset.dispose();
              return;
            }
            owned.asset = asset;
            placement.name = "ground-surface:" + row.id;
            layDown(placement, d);
            placement.parent = owned.root;
            loaded = true;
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
        if (entry.fresh && stamp > 1 && d) {
          const owned = entry;
          entry.lands = handover.arrive(
            load(row, entry.root),
            () => !!owned.asset,
            !isBulky(d),
          );
        }
        entry.fresh = false;
      }
      if (entry.lands && !entry.lands()) entry.lands = undefined;
      const itemShown =
        shown && !entry.lands && (isVisible ? isVisible(row) : true);
      if (entry.enabled !== itemShown) {
        entry.enabled = itemShown;
        entry.root.setEnabled(itemShown);
      }
    }
    if (matchedExisting < previousSize) {
      for (const [id, entry] of entries) {
        if (entry.seenStamp !== stamp) remove(id, true);
      }
    }
  }
  return {
    update,
    meshes: () =>
      [...entries.values()].flatMap(({ root }) => root.getChildMeshes()),
    /** Enabled ground items with their meshes, for station inspect outlines & portraits (#742). */
    items: () =>
      [...entries.values()].flatMap(({ row, root, enabled }) =>
        enabled && !root.isDisposed()
          ? [
              {
                id: row.id,
                root,
                meshes: root
                  .getChildMeshes(false)
                  .filter((m): m is Mesh => m instanceof Mesh),
              },
            ]
          : [],
      ),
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
      for (const { row, root, enabled } of entries.values()) {
        if (!enabled) continue;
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
      for (const { gone } of leaving.splice(0)) gone();
    },
  };
}
