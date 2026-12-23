import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { itemModel } from "@sidereal/content/item-models";
import type { StationLayout } from "@sidereal/content/station-layout";
import { placeItemModel } from "./item-model-view";
import {
  samples,
  rackSocket,
  type Fixture,
  type Displays,
} from "@sidereal/content/station-display";

// One streamed LOD per definition. Copies share geometry and materials. The
// parent transform moves the complete GLB hierarchy, including accessory nodes.
export async function stationStock(
  scene: Scene,
  plan: StationLayout,
  signal: AbortSignal,
) {
  const roots = new Map<string, { root: TransformNode; size: Vector3 }>();
  const mats = new Set<PBRMaterial>();
  const definitions = [...new Set(samples.map((i) => i.definition))];
  await Promise.all(
    definitions.map(async (definition) => {
      const d = inventoryDefinition(definition);
      const look = itemModel(d)!;
      const response = await fetch(look.far, { signal });
      if (!response.ok) throw Error("Missing stock model " + definition);
      const model = await LoadAssetContainerAsync(
        new Uint8Array(await response.arrayBuffer()),
        scene,
        { pluginExtension: ".glb" },
      );
      if (signal.aborted) {
        model.dispose();
        return;
      }
      const holder = placeItemModel(scene, model, look, d.crewItemId);
      holder.name = definition;
      for (const m of model.materials)
        if (m instanceof PBRMaterial) mats.add(m);
      const { min, max } = holder.getHierarchyBoundingVectors(true);
      holder.position.copyFrom(min.add(max).scale(-0.5));
      const origin = new TransformNode("stock-" + definition, scene);
      holder.parent = origin;
      const copies = samples.filter((i) => i.definition === definition);
      for (const [i, item] of copies.entries()) {
        const root = i === 0 ? origin : origin.clone(item.id, null)!;
        root.setEnabled(false);
        roots.set(item.id, { root, size: max.subtract(min) });
      }
    }),
  );
  return {
    mats,
    update(stock: Displays, visible: boolean) {
      for (const { root } of roots.values()) root.setEnabled(false);
      if (!visible) return;
      for (const placement of plan.pieces) {
        if (
          placement.part !== "locker" &&
          placement.part !== "case" &&
          placement.part !== "cubby"
        )
          continue;
        const kind: Fixture = placement.part;
        stock[kind].forEach((id, i) => {
          if (!id) return;
          const { root, size } = roots.get(id)!;
          const socket = rackSocket(kind, i);
          const t = (placement.turn * Math.PI) / 2,
            c = Math.cos(t),
            s = Math.sin(t);
          root.position.set(
            plan.depth / 2 - placement.y - socket.x * s - socket.y * c,
            placement.z + socket.z,
            plan.width / 2 - placement.x - socket.x * c + socket.y * s,
          );
          root.rotation.set(socket.vertical ? Math.PI / 2 : 0, t, 0);
          const scale = Math.min(
            1,
            socket.depth / size.x,
            socket.width / (socket.vertical ? size.y : size.z),
            socket.height / (socket.vertical ? size.z : size.y),
          );
          root.scaling.setAll(scale);
          root.setEnabled(true);
        });
      }
    },
  };
}
