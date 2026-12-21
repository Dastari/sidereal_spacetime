import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { AMMO_ITEM_IDS } from "@sidereal/content/weapon-ammunition";
import {
  INVENTORY_DEFINITIONS,
  REPAIR_STOCK_ITEM_IDS,
} from "@sidereal/content/inventory";
import {
  createGroundItems,
  groundItemMeshUrl,
  type GroundItem,
} from "./ground-items";

const runtime = fileURLToPath(
  new URL("../../../assets/runtime/", import.meta.url),
);
const file = (url: string) =>
  runtime + url.replace(/^\/assets\//, "").replace(/\?.*$/, "");

describe("ground item meshes", () => {
  it("every dropped item resolves to a published runtime GLB or is label-only", () => {
    const missing = INVENTORY_DEFINITIONS.flatMap((d) => {
      const url = groundItemMeshUrl(d);
      return url && !existsSync(file(url)) ? [`${d.id} -> ${url}`] : [];
    });
    expect(missing).toEqual([]);
  });

  it("r001 handhelds and the legacy items upgraded to them show their in-hand art", () => {
    const byId = (id: string) =>
      groundItemMeshUrl(INVENTORY_DEFINITIONS.find((d) => d.id === id)!);
    expect(byId("carbine")).toBe(
      "/assets/crew/items/r001/compact-carbine.lod1.glb",
    );
    expect(byId("flashlight")).toBe(
      "/assets/crew/items/r001/flashlight.lod1.glb",
    );
    for (const id of [...AMMO_ITEM_IDS, ...REPAIR_STOCK_ITEM_IDS])
      expect(byId(id)).toBe("/assets/equipment/supply-crate.glb");
    expect(byId("power-cell")).toBe("/assets/equipment/power-cell.glb");
  });

  afterEach(() => vi.restoreAllMocks());

  it("reconciles ground items linearly and skips redundant transform and visibility writes", () => {
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      () => new Promise(() => {}),
    );
    const engine = new NullEngine(),
      scene = new Scene(engine),
      ship = new TransformNode("ship", scene);
    const ground = createGroundItems(scene, ship);
    try {
      const makeRow = (
        id: string,
        localX: number,
        localY: number,
        elevationM?: number,
      ): GroundItem => ({
        id,
        definitionId: "power-cell",
        localX,
        localY,
        reachable: true,
        elevationM,
      });

      const initial = [makeRow("a", 1, 2), makeRow("b", 3, 4, 0.5)];
      ground.update(initial, true);

      const nodeA = scene.getTransformNodeByName("ground-item:a")!;
      const nodeB = scene.getTransformNodeByName("ground-item:b")!;
      expect(nodeA).toBeDefined();
      expect(nodeB).toBeDefined();
      expect(nodeA.position.asArray()).toEqual([1, 0.16, -2]);
      expect(nodeB.position.asArray()).toEqual([3, 0.5, -4]);
      expect(nodeA.isEnabled(false)).toBe(true);
      expect(nodeB.isEnabled(false)).toBe(true);

      const posSpyA = vi.spyOn(nodeA.position, "set");
      const enableSpyA = vi.spyOn(nodeA, "setEnabled");
      const posSpyB = vi.spyOn(nodeB.position, "set");
      const enableSpyB = vi.spyOn(nodeB, "setEnabled");

      // Unchanged pose and visibility must skip redundant writes.
      ground.update([makeRow("a", 1, 2), makeRow("b", 3, 4, 0.5)], true);
      expect(posSpyA).not.toHaveBeenCalled();
      expect(enableSpyA).not.toHaveBeenCalled();
      expect(posSpyB).not.toHaveBeenCalled();
      expect(enableSpyB).not.toHaveBeenCalled();

      // Updating pose of "a" and hiding all items applies only the actual changes.
      ground.update(
        [makeRow("a", 1.5, 2, 0.25), makeRow("b", 3, 4, 0.5)],
        false,
      );
      expect(posSpyA).toHaveBeenCalledTimes(1);
      expect(nodeA.position.asArray()).toEqual([1.5, 0.25, -2]);
      expect(posSpyB).not.toHaveBeenCalled();
      expect(enableSpyA).toHaveBeenCalledTimes(1);
      expect(enableSpyB).toHaveBeenCalledTimes(1);
      expect(nodeA.isEnabled(false)).toBe(false);
      expect(nodeB.isEnabled(false)).toBe(false);

      // Removing "a" and adding "c" disposes "a" and keeps "b".
      ground.update([makeRow("b", 3, 4, 0.5), makeRow("c", -2, 5)], true);
      expect(nodeA.isDisposed()).toBe(true);
      expect(nodeB.isDisposed()).toBe(false);
      const nodeC = scene.getTransformNodeByName("ground-item:c")!;
      expect(nodeC).toBeDefined();
      expect(nodeC.position.asArray()).toEqual([-2, 0.16, -5]);

      // Emptying removes all remaining items.
      ground.update([], true);
      expect(nodeB.isDisposed()).toBe(true);
      expect(nodeC.isDisposed()).toBe(true);
    } finally {
      ground.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
