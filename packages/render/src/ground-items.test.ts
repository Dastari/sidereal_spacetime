import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import {
  INVENTORY_DEFINITIONS,
  REPAIR_STOCK_ITEM_IDS,
} from "@sidereal/content/inventory";
import { PROVISIONS } from "@sidereal/content/provisions";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { CrewAppearance } from "./crew/appearance";
import { loadHandover } from "./load-handover";
import {
  createGroundItems,
  groundItemMeshUrl,
  type GroundItem,
} from "./ground-items";

const runtime = fileURLToPath(
  new URL("../../../assets/runtime/", import.meta.url),
);
const file = (url: string) =>
  runtime +
  decodeURIComponent(url.replace(/^\/assets\//, "").replace(/\?.*$/, ""));

describe("ground item meshes", () => {
  it("every dropped item resolves to a published runtime GLB or is label-only", () => {
    const missing = INVENTORY_DEFINITIONS.flatMap((d) => {
      const url = groundItemMeshUrl(d);
      return url && !existsSync(file(url)) ? [`${d.id} -> ${url}`] : [];
    });
    expect(missing).toEqual([]);
  });

  it("shows a dropped item as the model it has in the hand", () => {
    const byId = (id: string) =>
      groundItemMeshUrl(INVENTORY_DEFINITIONS.find((d) => d.id === id)!);
    expect(byId("carbine")).toBe(
      "/assets/crew/first-guns-r001/items/compact_carbine.lod1.glb",
    );
    expect(byId("medkit")).toBe(
      "/assets/crew/field-items-r001/field/med_kit.lod1.glb",
    );
    expect(byId("ammo-mag-sidearm")).toBe(
      "/assets/crew/field-items-r001/field/mag_sidearm.lod1.glb",
    );
    // Every part of a repair drone can be told apart on the floor.
    expect(REPAIR_STOCK_ITEM_IDS.map(byId)).toEqual(
      REPAIR_STOCK_ITEM_IDS.map(
        (id) =>
          `/assets/crew/field-items-r001/field/part_${id.replace(/-/g, "_")}.lod1.glb`,
      ),
    );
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
      // For a moment, in case that somebody lifts them; then they are gone.
      vi.spyOn(performance, "now").mockReturnValue(performance.now() + 200);
      ground.update([], true);
      expect(nodeB.isDisposed()).toBe(true);
      expect(nodeC.isDisposed()).toBe(true);
    } finally {
      ground.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("keeps a small thing out of sight on the floor until the hand has let go of it", () => {
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      () => new Promise(() => {}),
    );
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const engine = new NullEngine(),
      scene = new Scene(engine),
      ground = createGroundItems(scene, new TransformNode("ship", scene)),
      row = { id: "a", definitionId: "power-cell", localX: 1, localY: 2 };
    try {
      ground.update([], true);
      const hand = loadHandover(scene).bear(
        "item",
        "power-cell",
        () => new Vector3(1, 0.5, -2),
      );
      const drawn = () => {
        ground.update([{ ...row, reachable: true }], true);
        return scene.getTransformNodeByName("ground-item:a")!.isEnabled(false);
      };
      expect(drawn()).toBe(false);
      now += 400;
      expect(drawn()).toBe(false);
      hand.release();
      expect(drawn()).toBe(true);
    } finally {
      ground.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
  it("loads a dropped backpack again when the viewer paints their suit, and nothing else", () => {
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      () => new Promise(() => {}),
    );
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const engine = new NullEngine(),
      scene = new Scene(engine);
    let look: CrewAppearance = { suit: "#ffffff" };
    const ground = createGroundItems(
      scene,
      new TransformNode("ship", scene),
      () => look,
    );
    try {
      const rows = ["field-pack", "wardrobe-armor-back-strider-rare"].map(
        (id) => ({
          id,
          definitionId: id,
          localX: 0,
          localY: 0,
          reachable: true,
        }),
      );
      const nodes = () => {
        ground.update(rows, true);
        return rows.map((r) =>
          scene.getTransformNodeByName("ground-item:" + r.id),
        );
      };
      const [pack, other] = nodes();
      look = { ...look, weapon: "pistol", equippedComponents: {} };
      expect(nodes()).toEqual([pack, other]);
      look = { ...look, suit: "#2f55a8" };
      const [again, same] = nodes();
      expect(again).not.toBe(pack);
      expect(pack!.isDisposed()).toBe(true);
      expect(same).toBe(other);
    } finally {
      ground.dispose();
      scene.dispose();
      engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("shows dropped food and drink as their own small models", async () => {
    const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      (root, url, ...rest) =>
        load(
          root,
          new Uint8Array(readFileSync(file(url as string))) as never,
          ...rest,
        ),
    );
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const onLoaded = vi.fn();
    const ground = createGroundItems(
      scene,
      new TransformNode("ship", scene),
      undefined,
      onLoaded,
    );
    try {
      const rows = PROVISIONS.map(({ id }) => ({
        id,
        definitionId: id,
        localX: 0,
        localY: 0,
        reachable: true,
      }));
      ground.update(rows, true);
      const root = (id: string) =>
        scene.getTransformNodeByName("ground-item:" + id)!;
      const drawn = (id: string) =>
        root(id)
          .getChildMeshes()
          .filter((m) => m.getTotalVertices() > 0);
      await vi.waitFor(() => {
        for (const { id } of rows) expect(drawn(id), id).not.toEqual([]);
      });
      // All of them get the light of the people in the room, in one go.
      ground.update(rows, true);
      ground.update(rows, true);
      expect(onLoaded).toHaveBeenCalledTimes(1);
      for (const { id } of rows)
        expect(ground.meshes()).toEqual(expect.arrayContaining(drawn(id)));
      for (const { id } of rows) {
        const { min, max } = root(id).getHierarchyBoundingVectors();
        // It stands on the floor and fits one square of the bag: 0.25 m, or a handle more.
        expect(min.y, id).toBeCloseTo(root(id).position.y, 2);
        expect(Math.max(...max.subtract(min).asArray()), id).toBeLessThan(0.3);
        expect(Math.max(...max.subtract(min).asArray()), id).toBeGreaterThan(
          0.12,
        );
      }
      ground.update([], true);
      vi.spyOn(performance, "now").mockReturnValue(performance.now() + 200);
      ground.update([], true);
      expect(scene.meshes).toEqual([]);
    } finally {
      ground.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
