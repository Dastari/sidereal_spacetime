import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF/2.0";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { shipPart } from "@sidereal/content/ship-part-items";
import { fleetModel } from "../prefab-ship/fleet-components";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";
import { createShopGoods } from "./goods";

vi.mock("./keeper", () => ({
  createShopKeepers: () => ({ wear: async () => undefined, dispose() {} }),
}));
const SHIP_SHOPS = new Set([
  "engines",
  "power",
  "guns-and-shields",
  "ship-hall",
  "hull-and-paint",
]);
const station = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const bytes = (url: string) =>
    new Uint8Array(
      readFileSync(
        decodeURIComponent(
          url.replace("/assets/", "assets/runtime/").split("?")[0]!,
        ),
      ),
    );
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...rest) =>
      load(root, typeof file === "string" ? bytes(file) : file, ...rest),
  );
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/fleet/") ? fleetAsset(url) : new Response(bytes(url)),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  scene.dispose();
  engine.dispose();
});

// Real files: a good whose model does not load leaves an empty shelf.
it.each(STATION_SHOPS.filter((s) => s.kind !== "kiosk"))(
  "has a model for everything $id shows",
  async (shop) => {
    const layout = shopLayout(station, shop)!;
    const goods = createShopGoods(scene).show(
      layout,
      new TransformNode("wing", scene),
    );
    // A hall is wider than the reach of one look.
    for (const { at } of layout.displays) {
      goods.look(at, true);
      await goods.ready();
    }
    const bare = layout.displays.filter(
      (d) =>
        d.hold !== "worn" &&
        !scene.meshes.some((m) => m.name === `shop-good:${d.id}`),
    );
    expect(bare.map((d) => d.definitionId)).toEqual([]);
    // Nothing of a ship is shown smaller than it is (#917).
    const small = layout.displays.filter(
      (d) =>
        (shipPart(d.definitionId) || SHIP_SHOPS.has(shop.id)) &&
        scene.meshes.some(
          (m) => m.name === `shop-good:${d.id}` && m.scaling.x < 0.999,
        ),
    );
    expect([...new Set(small.map((d) => d.definitionId))]).toEqual([]);
  },
);

it("finds every ship part for sale among the models of the ships", () => {
  const parts = INVENTORY_DEFINITIONS.flatMap((d) => shipPart(d.id) ?? []);
  expect(parts.length).toBeGreaterThan(40);
  expect(parts.filter((p) => !fleetModel(p.id)).map((p) => p.id)).toEqual([]);
});
