import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  shopLayout,
  type ShopLayout,
} from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS, stationShop } from "@sidereal/content/station-shops";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShopGoods, goodsCopies } from "./goods";

describe("copies of a good", () => {
  it("shows one of a gun and a full row of cans, front row first", () => {
    expect(goodsCopies([0.6, 0.2, 0.05], [0.6, 0.55, 0.42], 9, false)).toEqual([
      [0, 0],
    ]);
    const cans = goodsCopies([0.1, 0.1, 0.1], [0.6, 0.55, 0.42], 99, true);
    expect(cans).toHaveLength(12);
    expect(cans[0]![1]).toBeGreaterThan(cans.at(-1)![1]);
    for (const [x, z] of cans) {
      expect(Math.abs(x) + 0.05).toBeLessThanOrEqual(0.301);
      expect(Math.abs(z) + 0.05).toBeLessThanOrEqual(0.211);
    }
  });
  it("shows what is left, and an empty place when it is sold out", () => {
    const n = (left: number) =>
      goodsCopies([0.1, 0.1, 0.1], [0.6, 0.55, 0.42], left, true).length;
    expect([n(3), n(1), n(0)]).toEqual([3, 1, 0]);
    expect(goodsCopies([1, 1, 1], [1, 1, 1], 0, false)).toEqual([]);
  });
});

describe("a shop's goods in the scene", () => {
  let engine: NullEngine, scene: Scene, wing: TransformNode;
  const loads = vi.fn();
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    wing = new TransformNode("wing", scene);
    loads.mockClear();
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      async (_root, url) => {
        loads(url);
        const asset = new AssetContainer(scene);
        // A tall thin thing, like a gun standing on its stock.
        const body = MeshBuilder.CreateBox(
          "body",
          { width: 0.2, height: 1.2, depth: 0.1 },
          scene,
        );
        scene.removeMesh(body);
        asset.meshes.push(body);
        return asset;
      },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    scene.dispose();
    engine.dispose();
  });
  const copies = () =>
    scene.meshes.filter((m) => m instanceof InstancedMesh) as InstancedMesh[];

  it("lays a long gun on its side, inside its place and at its height", async () => {
    const layout = shopLayout(KEYSTONE_PLAN, stationShop("weapons")!)!;
    const shop = createShopGoods(scene).show(layout, wing);
    await shop.ready();
    for (const display of layout.displays) {
      const [mesh, more] = copies().filter((m) => m.name.endsWith(display.id));
      expect(mesh, display.id).toBeDefined();
      if (more) continue; // magazines stand in a row
      mesh!.computeWorldMatrix(true);
      const {
        minimumWorld: lo,
        maximumWorld: hi,
        centerWorld,
      } = mesh!.getBoundingInfo().boundingBox;
      expect(lo.y).toBeCloseTo(display.heightM, 3);
      expect(hi.y - lo.y).toBeLessThan(0.3);
      expect(centerWorld.x).toBeCloseTo(display.at[0], 3);
      expect(centerWorld.z).toBeCloseTo(-display.at[1], 3);
    }
  });
  it("loads each model once however often it stands there", async () => {
    const layout = shopLayout(KEYSTONE_PLAN, stationShop("weapons")!)!;
    const goods = createShopGoods(scene);
    const twice = [goods.show(layout, wing), goods.show(layout, wing)];
    await Promise.all(twice.map((s) => s.ready()));
    const calls = loads.mock.calls.length;
    const kinds = new Set(
      layout.displays.map(
        (d) =>
          `${d.definitionId}:${layout.pieces.find((p) => p.id === d.piece)!.kind}`,
      ),
    );
    expect(calls).toBeLessThanOrEqual(kinds.size);
  });
  it("empties a place that sold out and fills it again", async () => {
    const layout = shopLayout(KEYSTONE_PLAN, stationShop("weapons")!)!;
    const shop = createShopGoods(scene).show(layout, wing);
    await shop.ready();
    const full = copies().length;
    const id = layout.displays[0]!.definitionId;
    const places = layout.displays.filter((d) => d.definitionId === id).length;
    shop.stock(new Map([[id, 0]]));
    await shop.ready();
    expect(copies().length).toBe(full - places);
    shop.stock(new Map());
    await shop.ready();
    expect(copies().length).toBe(full);
  });
  it("leaves nothing behind when the room is left", async () => {
    const goods = createShopGoods(scene);
    for (const s of STATION_SHOPS) {
      const layout: ShopLayout = shopLayout(KEYSTONE_PLAN, s)!;
      const shop = goods.show(layout, wing, { pieces: true });
      await shop.ready();
      shop.dispose();
    }
    goods.dispose();
    await new Promise((done) => setTimeout(done));
    expect(scene.transformNodes).toEqual([wing]);
    expect(scene.meshes).toEqual([]);
  });
});
