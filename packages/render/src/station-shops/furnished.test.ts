import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createShopGoods } from "./goods";

const worn = vi.hoisted((): (readonly string[])[] => []);
vi.mock("./keeper", () => ({
  createShopKeepers: (scene: Scene) => ({
    stand: async () => undefined,
    wear: async (ids: readonly string[]) => {
      worn.push(ids);
      return new TransformNode(`figure:${ids[0]}`, scene);
    },
    dispose() {},
  }),
}));
const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };
let engine: NullEngine, scene: Scene, wing: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  wing = new TransformNode("wing", scene);
  worn.length = 0;
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(readFileSync(url.replace("/assets/", "assets/runtime/"))),
  );
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    async () => {
      const asset = new AssetContainer(scene);
      const body = MeshBuilder.CreateBox("body", { size: 0.2 }, scene);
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
const show = (id: string) => {
  const layout = shopLayout(KEYSTONE, stationShop(id)!)!;
  const shop = createShopGoods(scene).show(layout, wing, { pieces: true });
  shop.look(layout.desks[0]!.at, true);
  return shop;
};
const named = (start: string) =>
  scene.meshes.filter((m) => m.name.startsWith(start));

it("adds no furniture where the station has its own", async () => {
  await show("weapons").ready();
  expect(named("shop-piece:")).toEqual([]);
  expect(named("shop-good:guns/case.wall").length).toBeGreaterThan(5);
});
it("puts goods on the counter of a kiosk", async () => {
  await show("kiosk-1").ready();
  expect(named("shop-good:kiosk-shop-1/").length).toBeGreaterThan(3);
});
it("keeps goods on furniture that stays when its wall is cut", async () => {
  const shop = show("weapons");
  await shop.ready();
  for (const normal of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ] as const)
    shop.setWallLow(normal, true);
  expect(named("shop-good:").every((m) => m.isEnabled())).toBe(true);
});
it("dresses each figure once and clears it when its suit is sold out", async () => {
  const shop = show("eva");
  await shop.ready();
  expect(worn.length).toBeGreaterThan(4);
  const first = worn[0]!;
  expect(first.length).toBeGreaterThan(2);
  const figure = () => scene.getTransformNodeByName(`figure:${first[0]}`)!;
  expect(figure().isEnabled()).toBe(true);
  const dressed = worn.length;
  shop.stock(new Map([[first[0]!, 0]]));
  await shop.ready();
  expect(figure().isEnabled()).toBe(false);
  shop.stock(new Map());
  await shop.ready();
  expect(figure().isEnabled()).toBe(true);
  expect(worn.length).toBe(dressed);
});
