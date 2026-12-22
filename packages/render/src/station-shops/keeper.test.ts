import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { crewWardrobeItem } from "@sidereal/content/crew-wardrobe";
import { afterEach, expect, it, vi } from "vitest";
import { createShopKeepers } from "./keeper";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("dresses every shopkeeper in clothes that exist, the same ones each time", () => {
  for (const shop of STATION_SHOPS) {
    const look = shopKeeperLook(shop.id, shop.fitout);
    expect(shopKeeperLook(shop.id, shop.fitout)).toEqual(look);
    for (const id of Object.values(look.equippedComponents))
      expect(crewWardrobeItem(id), id).toBeDefined();
  }
});

function fitting() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.activeCamera = new FreeCamera("eye", new Vector3(0, 1, -5), scene);
  const bytes = (url: string) =>
    new Uint8Array(
      readFileSync(
        new URL(
          url.replace("/assets/", "../../../../assets/runtime/"),
          import.meta.url,
        ),
      ),
    );
  const load = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  vi.spyOn(SceneLoader, "LoadAssetContainerAsync").mockImplementation(
    (root, file, ...rest) =>
      load(root, typeof file === "string" ? bytes(file) : file, ...rest),
  );
  vi.stubGlobal("fetch", async (url: string) => new Response(bytes(url)));
  const finishes = {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  };
  return { engine, scene, keepers: createShopKeepers(scene, finishes) };
}

it("leaves one still, dressed person of a few draws and no rig", async () => {
  const { engine, scene, keepers } = fitting();
  // It stops the page until the graphics card has drawn all it was given.
  const readBack = vi.spyOn(BaseTexture.prototype, "readPixels");
  const turn = setInterval(() => scene.render(), 5);
  try {
    const person = await keepers.stand("general", "bright");
    const meshes = person!.getChildMeshes();
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.length).toBeLessThanOrEqual(5);
    expect(meshes.every((m) => !m.skeleton && m.layerMask !== 0)).toBe(true);
    const { min, max } = person!.getHierarchyBoundingVectors();
    expect(min.y).toBeGreaterThan(-0.05);
    expect(max.y).toBeGreaterThan(1.5);
    expect(max.y).toBeLessThan(2.1);
    expect(max.x - min.x).toBeLessThan(1);
    // Looks at the customer: the face is in front of the middle of the body.
    const face = meshes.find((m) => m.name === "shop-keeper:face")!;
    expect(face.getBoundingInfo().boundingBox.centerWorld.z).toBeGreaterThan(
      (min.z + max.z) / 2,
    );
    // Only what stands there is left.
    expect(scene.meshes.filter((m) => m.isVisible && m.isEnabled())).toEqual(
      meshes,
    );
    expect(readBack).not.toHaveBeenCalled();
    // A shop figure has the goods on, and no face.
    const figure = await keepers.wear([
      "wardrobe-study-eva-pilot-chest",
      "wardrobe-study-eva-pilot-helmet",
    ]);
    expect(
      figure!.getChildMeshes().some((m) => m.name === "shop-keeper:face"),
    ).toBe(false);
  } finally {
    clearInterval(turn);
    keepers.dispose();
    scene.dispose();
    engine.dispose();
  }
}, 30_000);

it("stops quietly when the scene goes away while people are dressed", async () => {
  const { engine, scene, keepers } = fitting();
  const turn = setInterval(() => !scene.isDisposed && scene.render(), 5);
  try {
    const both = [
      keepers.stand("general", "bright"),
      keepers.stand("weapons", "dark"),
    ];
    await vi.waitFor(
      () =>
        expect(
          scene
            .getTransformNodeByName("shop-keeper-fitting")
            ?.getChildMeshes(false).length,
        ).toBeGreaterThan(0),
      { timeout: 20_000, interval: 1 },
    );
    keepers.dispose();
    scene.dispose();
    expect(await Promise.all(both)).toEqual([undefined, undefined]);
  } finally {
    clearInterval(turn);
    engine.dispose();
  }
}, 30_000);
