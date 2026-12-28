import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "@babylonjs/loaders/glTF";
import type { TransmissionHelper } from "@babylonjs/loaders/glTF/2.0/Extensions/transmissionHelper";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import headers from "./environment/fixtures/modern-native-planet-headers.json";
import { createReviewedMaterialSet } from "./environment/reviewed-native/material-set";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import { configureShipGlass } from "./prefab-ship/ship-glass";
import { createPrefabShipView } from "./prefab-ship/ship-view";
import { maintainSceneTransmission } from "./transmission-lifecycle";

const runtime = fileURLToPath(
  new URL("../../../assets/runtime/", import.meta.url),
);
let engine: NullEngine;
beforeEach(() => {
  engine = new NullEngine();
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url);
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    const path = runtime + name.replace("/assets/", "");
    if (!name.startsWith("/assets/") || !existsSync(path))
      return new Response(null, { status: 404 });
    return new Response(Uint8Array.from(readFileSync(path)));
  });
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : stub,
    apply: () => stub,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return stub;
      }
    },
  );
});
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});

type Header = Parameters<typeof createReviewedMaterialSet>[1]["header"];
const planets = headers.candidates.map(
    ({ header }) => header as unknown as Header,
  ),
  hasIce = ({ materials }: Header) =>
    materials.some((role) => role.transmissionFactor);

/** Glass loaded with a ship makes Babylon's helper look at each mesh that comes later, a moment after it came,
 * and give its clear paints a copy of the whole scene. */
test.each([
  ["icy", planets.find(hasIce)!],
  ["volcanic", planets.find((it) => it.layout.startsWith("volcanic"))!],
])(
  "no paint asks for a copy of the scene while ships and a planet that is %s come and go",
  async (_, header) => {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    scene.activeCamera = new FreeCamera("eye", new Vector3(0, 60, 0), scene);
    configureShipGlass(scene);
    const transmission = maintainSceneTransmission(scene),
      helper = () =>
        (scene as Scene & { _transmissionHelper?: TransmissionHelper })
          ._transmissionHelper;
    let watched: unknown,
      copies = 0;
    const check = async (when: string) => {
      for (let i = 0; i < 4; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const target = helper()?.getOpaqueTarget() as RenderTargetTexture;
        if (target && watched !== target)
          (watched = target).onBeforeBindObservable.add(() => void copies++);
        scene.render();
      }
      const whole = helper()?.getOpaqueTarget(),
        asking = scene.meshes
          .flatMap(({ material }) =>
            material instanceof MultiMaterial
              ? material.subMaterials
              : [material],
          )
          .filter(
            (paint) =>
              paint instanceof PBRMaterial &&
              paint.subSurface.isRefractionEnabled &&
              paint.subSurface.refractionTexture === whole,
          );
      expect([when, copies, asking.map((paint) => paint!.name)]).toEqual([
        when,
        0,
        [],
      ]);
    };
    const ship = (id: string) =>
      createPrefabShipView(scene, prefabById(id)!, {
        catalog: defaultPrefabComponentCatalog(),
        view: "flight",
        parent: new TransformNode(id, scene),
      });
    const planet = async () => {
      const set = await createReviewedMaterialSet(scene, {
          header,
          textureBaseURL: "/planet/",
        }),
        // Each paint on a mesh for near and one for far, as a planet has them.
        meshes = set.materials.flatMap((paint) =>
          ["near", "far"].map((level) => {
            const mesh = CreateBox(
              `${level} ${paint.name}`,
              { size: 9 },
              scene,
            );
            mesh.metadata = { role: "planet" };
            mesh.material = paint;
            return mesh;
          }),
        );
      return () => {
        for (const mesh of meshes) mesh.dispose();
        set.dispose();
      };
    };
    await ship("fed.m.wayfarer");
    expect(helper()).toBeDefined();
    await check("a ship with glass");
    const leave = await planet();
    await check("then the planet");
    await ship("rj.s.jackal");
    await check("then a second ship");
    leave();
    await check("the planet is gone");
    await planet();
    await check("the planet is back");
    transmission.dispose();
  },
);

test("only the glacial planet has paints that are clear", () => {
  expect(planets.filter(hasIce).map(({ layout }) => layout)).toEqual([
    "single-glacial-cut-diagnostic",
  ]);
});
