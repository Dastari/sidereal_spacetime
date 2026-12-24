import { existsSync } from "node:fs";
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
import { fleetModel, fleetUrl } from "../prefab-ship/fleet-components";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";
import { createShopGoods, goodsCopies } from "./goods";
/** The rule for a station without furniture. */
const KEYSTONE = { plan: KEYSTONE_PLAN };

describe("copies of a good", () => {
  it("shows two of a gun and a full row of cans, front row first", () => {
    const pair = goodsCopies([0.2, 1.1, 0.05], [0.9, 1.45, 0.35], 9, false);
    expect(pair).toEqual([
      [-0.11, 0],
      [0.11, 0],
    ]);
    expect(goodsCopies([0.6, 0.2, 0.05], [0.6, 0.5, 0.4], 9, false)).toEqual([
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
    vi.stubGlobal("fetch", async (url: string) => {
      loads(url);
      return fleetAsset(url);
    });
    vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
      async (_root, url) => {
        // The bytes of a ship part were fetched before.
        if (typeof url === "string") loads(url);
        const asset = new AssetContainer(scene);
        // Long front to back, as the gun models are.
        const body = MeshBuilder.CreateBox(
          "body",
          { width: 0.1, height: 0.2, depth: 1.2 },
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
    vi.unstubAllGlobals();
    scene.dispose();
    engine.dispose();
  });
  /** In the middle of the shop, close to all its goods. */
  const enter = <T extends { look(at: [number, number], own: boolean): void }>(
    layout: ShopLayout,
    shop: T,
  ) => {
    const n = layout.displays.length;
    shop.look(
      layout.displays.reduce<[number, number]>(
        ([x, y], { at }) => [x + at[0] / n, y + at[1] / n],
        [0, 0],
      ),
      true,
    );
    return shop;
  };
  const copies = () =>
    scene.meshes.filter((m) => m instanceof InstancedMesh) as InstancedMesh[];

  it("stands long guns on end in a case and keeps every good in its box", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const shop = enter(layout, createShopGoods(scene).show(layout, wing));
    await shop.ready();
    const upright = layout.displays.filter((d) => d.hold === "upright");
    expect(upright.length).toBeGreaterThan(3);
    for (const display of layout.displays) {
      const mine = copies().filter((m) => m.name.endsWith(`:${display.id}`));
      expect(mine.length, display.id).toBeGreaterThan(0);
      const turned = display.rotationDeg % 180 !== 0;
      for (const mesh of mine) {
        mesh.computeWorldMatrix(true);
        const { minimumWorld: lo, maximumWorld: hi } =
          mesh.getBoundingInfo().boundingBox;
        const [along, up, out] = display.box;
        const half = [
          turned ? out / 2 : along / 2,
          turned ? along / 2 : out / 2,
        ];
        expect(lo.y).toBeCloseTo(display.heightM, 3);
        expect(hi.y).toBeLessThanOrEqual(display.heightM + up + 1e-3);
        expect(lo.x).toBeGreaterThanOrEqual(display.at[0] - half[0]! - 1e-3);
        expect(hi.x).toBeLessThanOrEqual(display.at[0] + half[0]! + 1e-3);
        expect(lo.z).toBeGreaterThanOrEqual(-display.at[1] - half[1]! - 1e-3);
        expect(hi.z).toBeLessThanOrEqual(-display.at[1] + half[1]! + 1e-3);
        if (display.hold === "upright") expect(hi.y - lo.y).toBeGreaterThan(1);
      }
    }
  });
  it("stands ship parts on floor plates, models from the ship's own set", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("power")!)!;
    const shop = enter(
      layout,
      createShopGoods(scene).show(layout, wing, { pieces: true }),
    );
    await shop.ready();
    const plates = layout.displays.filter((d) => d.piece.includes("/plinth-"));
    expect(plates.length).toBeGreaterThan(2);
    for (const display of layout.displays)
      expect(
        copies().some((m) => m.name.endsWith(`:${display.id}`)),
        display.id,
      ).toBe(true);
    for (const { id } of layout.displays.filter((d) => d.floor))
      expect(
        copies().filter((m) => m.name.endsWith(`:${id}`)).length,
        id,
      ).toBeLessThanOrEqual(2); // one part: its paint and its lamps
    const asked = loads.mock.calls.map(([url]) => String(url));
    expect(asked).toContain(fleetUrl(fleetModel("reactor.sm")!.sha256));
    expect(new Set(asked).size).toBe(asked.length);
    const parts = asked.filter((url) => url.includes("/fleet/"));
    expect(parts).toHaveLength(
      new Set(layout.displays.map((d) => d.definitionId)).size,
    );
    for (const url of asked)
      if (!parts.includes(url))
        expect(
          existsSync(url.replace("/assets/", "assets/runtime/")),
          url,
        ).toBe(true);
  });
  it("loads each model once however often it stands there", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const goods = createShopGoods(scene);
    const twice = [0, 1].map(() => enter(layout, goods.show(layout, wing)));
    await Promise.all(twice.map((s) => s.ready()));
    const calls = loads.mock.calls.length;
    const loaded = new Set(layout.displays.map((d) => d.definitionId));
    expect(calls).toBe(loaded.size);
  });
  it("takes the furniture on a cut wall away with its goods", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const shop = enter(
      layout,
      createShopGoods(scene).show(layout, wing, { pieces: true }),
    );
    await shop.ready();
    const drawn = () => copies().filter((m) => m.isEnabled()).length;
    const all = drawn();
    // The back wall of this shop faces the door, to the south.
    shop.setWallLow([0, -1], true);
    const cut = drawn();
    expect(cut).toBeLessThan(all);
    expect(
      copies().some((m) => m.name.includes("/case-") && m.isEnabled()),
    ).toBe(false);
    expect(
      copies().some((m) => m.name.includes("/island-") && m.isEnabled()),
    ).toBe(true);
    shop.setWallLow([0, 1], true);
    expect(drawn()).toBe(cut);
    shop.setWallLow([0, -1], false);
    expect(drawn()).toBe(all);
  });
  it("empties a place that sold out and fills it again", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const shop = enter(layout, createShopGoods(scene).show(layout, wing));
    await shop.ready();
    const full = copies().length;
    const id = layout.displays[0]!.definitionId;
    const places = copies().filter((m) =>
      layout.displays.some(
        (d) => d.definitionId === id && m.name.endsWith(`:${d.id}`),
      ),
    ).length;
    shop.stock(new Map([[id, 0]]));
    await shop.ready();
    expect(copies().length).toBe(full - places);
    shop.stock(new Map());
    await shop.ready();
    expect(copies().length).toBe(full);
  });
  it("puts a sign on a stand that sold out, and never a ghost of the part", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("power")!)!;
    const shop = enter(layout, createShopGoods(scene).show(layout, wing));
    await shop.ready();
    const { id, definitionId } = layout.displays.find((d) => d.floor)!;
    const on = (name: string) =>
      copies().filter((m) => m.name === `${name}:${id}` && m.isEnabled());
    expect(on("shop-good").length).toBeGreaterThan(0);
    expect(on("shop-empty")).toEqual([]);
    shop.stock(new Map([[definitionId, 0]]));
    await shop.ready();
    expect(on("shop-good")).toEqual([]);
    expect(on("shop-empty")).toHaveLength(2);
    shop.stock(new Map([[definitionId, 1]]));
    await shop.ready();
    expect(on("shop-good").length).toBeGreaterThan(0);
    expect(on("shop-empty")).toEqual([]);
  });
  it("shows what stands on a floor from anywhere in its own hall (#917)", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("power")!)!;
    const shop = createShopGoods(scene).show(layout, wing);
    const { id, at } = layout.displays.find((d) => d.floor)!;
    const shown = () =>
      copies().some((m) => m.name === `shop-good:${id}` && m.isEnabled());
    const far: [number, number] = [at[0], at[1] - 45];
    shop.look(far, true);
    await shop.ready();
    expect(shown()).toBe(true);
    // Not through a door, from the next room.
    shop.look(far, false);
    expect(shown()).toBe(false);
  });
  it("shows a neighbour's goods only close by and keeps them for later", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const shop = createShopGoods(scene).show(layout, wing);
    const [x, y] = layout.displays[0]!.at;
    shop.look([x, y - 30], false);
    await shop.ready();
    expect(loads).not.toHaveBeenCalled();
    shop.look([x, y], false);
    await shop.ready();
    const drawn = () => copies().filter((m) => m.isEnabled()).length;
    const some = drawn();
    expect(some).toBeGreaterThan(0);
    enter(layout, shop);
    await shop.ready();
    const all = drawn(),
      calls = loads.mock.calls.length;
    expect(all).toBeGreaterThan(some);
    shop.look([x, y - 60], false);
    expect(drawn()).toBe(0);
    enter(layout, shop);
    await shop.ready();
    expect(drawn()).toBe(all);
    expect(loads.mock.calls.length).toBe(calls);
  });
  it("reads a few models at a time, the nearest first", async () => {
    const layout = shopLayout(KEYSTONE, stationShop("weapons")!)!;
    const read = loads.getMockImplementation()!;
    let now = 0,
      most = 0;
    loads.mockImplementation(async (...args) => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, 1));
      now--;
      return read(...args);
    });
    await enter(layout, createShopGoods(scene).show(layout, wing)).ready();
    expect(loads.mock.calls.length).toBeGreaterThan(10);
    expect(most).toBeLessThanOrEqual(3);
  });
  it("leaves nothing behind when the room is left", async () => {
    const goods = createShopGoods(scene);
    for (const s of STATION_SHOPS) {
      const layout: ShopLayout = shopLayout(KEYSTONE, s)!;
      const shop = enter(layout, goods.show(layout, wing, { pieces: true }));
      await shop.ready();
      shop.dispose();
    }
    goods.dispose();
    await new Promise((done) => setTimeout(done));
    expect(scene.transformNodes).toEqual([wing]);
    expect(scene.meshes).toEqual([]);
    expect(scene.materials).toEqual([]);
  });
});
